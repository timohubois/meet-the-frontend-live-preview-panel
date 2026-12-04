import { containsEntry, contentSnapshot, entryText, normalizedText, sameRowPosition, sourceDocument, subtreeSnapshot } from './snapshot.js';
import { anchoredRowMove, createRowMoveVerifier, inputRowMove, resolvedRowMove } from './row-move.js';
import { duplicateIds, markRowNavigationEchoes } from './row-navigation.js';

// Comparison state belongs to one preview owner. Visibility is supporting evidence, not scroll presentation.
export function createPreviewComparison(excludedSelectors = [], resolveRenderedRegions) {
    // PHP supplies the complete policy, including an intentional empty list.
    const selectors = Array.isArray(excludedSelectors) ? [...excludedSelectors] : [];
    const snapshots = new WeakMap();
    return {
        capture(doc, values, rowSubmission) {
            try {
                if (snapshots.has(doc)) return;
                const source = sourceDocument(doc);
                const sourceSnapshot = source ? contentSnapshot(source, doc, selectors) : null;
                // Fragment targets must be unique across the document, not just the content root.
                if (sourceSnapshot && !source.querySelector('base[href]')) sourceSnapshot.duplicateIds = duplicateIds(source);
                snapshots.set(doc, {
                    source: sourceSnapshot,
                    dom: contentSnapshot(doc, doc, selectors),
                    values: values && structuredClone(values),
                    rowSubmission: sourceSnapshot && rowSubmission,
                    sourceDocument: rowSubmission || Object.values(values ?? {}).some((hint) => hint?.acfPlainText) ? source : null,
                });
            } catch { /* An unreadable document must not block native output or scroll restoration. */ }
        },
        findChange(previous, next) {
            try {
                const before = snapshots.get(previous);
                const after = snapshots.get(next);
                if (!before || !after) return null;
                const hints = inputChanges(before.values, after.values);
                const edited = valuesChanged(before.values, after.values);
                const captured = !!before.source && !!after.source;
                const transition = !!before.source !== !!after.source;
                const move = inputRowMove(before.values, after.values,
                    captured && !edited && !inputOrderChanged(before.values, after.values));
                if (resolveRenderedRegions && move && before.rowSubmission && after.rowSubmission) {
                    try {
                        const renderedRow = resolvedRowMove(before, after, move, previous, next, resolveRenderedRegions);
                        if (renderedRow) return renderedRow;
                    } catch { /* Optional render evidence cannot replace ordinary comparison when unreadable. */ }
                }
                const sourceChanges = captured ? changedCandidates(before.source, after.source, move, true) : [];
                if (move?.boundaryGroups?.length) {
                    const meaningful = sourceChanges.filter((item) => !item.referenceOnly);
                    if (meaningful.length === 1 && meaningful[0].boundary) {
                        return renderedBoundary(meaningful[0].boundary, after.source?.excluded);
                    }
                }
                if (!transition && !edited && !move) {
                    const region = galleryRegion(before, after);
                    // A confirmed gallery edit with no safe target must not fall back to scrolling a slide.
                    if (region !== undefined) return region;
                }
                const candidates = [
                    ...sourceChanges.map((item) => ({ ...item, source: true })),
                    ...changedCandidates(before.dom, after.dom, move),
                ];
                const rendered = new Map();
                const evidenced = corroborateCandidates(candidates, hints).filter((item) => (!item.referenceOnly || item.input)
                    && (!item.spacing || renderedSpacingChanged(item, rendered, after.dom?.excluded)));
                // When source is available, a field change alone cannot confirm live text or styling.
                // Keep conditional insertions/removals as a fallback when there is no source change.
                const mayFollowConditionalContent = captured && edited && !evidenced.some((item) => item.source);
                const eligible = evidenced.filter((item) => item.source || item.input || (!captured && !transition)
                    || (mayFollowConditionalContent && (item.kind === 'insert' || item.kind === 'delete')));
                const target = selectChange(eligible, {
                    rowMove: !!move, excluded: after.source?.excluded ?? after.dom?.excluded,
                    canFollowLiveReorder: !captured && (edited || inputOrderChanged(before.values, after.values)),
                    canFollowLiveMove: !captured && !transition,
                });
                if (target) return target;
                if (move?.groups.length && before.rowSubmission && after.rowSubmission) {
                    return anchoredRowMove(before, after, move, previous, next, selectors, sourceChanges);
                }
                // A failed alignment may conceal an exact edit, but never override competing input evidence.
                if (captured && !move && !eligible.some((item) => item.input)
                    && !inputOrderChanged(before.values, after.values) && !rowOrderChanged(before, after)) {
                    return exactTextEdit(before, after, previous, next, hints, sourceChanges, selectors);
                }
                return null;
            } catch { return null; } // Optional comparison must never prevent displaying native output.
        },
    };
}

function exactTextEdit(before, after, previous, next, [hint, ...otherHints], changes, selectors) {
    if (!hint?.acfPlainText || otherHints.length || !hint.fullBefore || !hint.fullAfter
        || !changes.some((change) => change.unresolved) || changes.some((change) => change.regionChange === 'reorder')) return null;
    // A narrowed span can survive inside its replacement ("Service" → "Service team").
    // Check exact full values across both pages, but only choose a target inside the same changed range.
    const text = new Map();
    function matches(entry, value) {
        if (!entry) return [];
        const children = entry.children.flatMap((child) => matches(child, value));
        return children.length || normalizedText(entryText(entry, text)) !== value ? children : [entry];
    }
    function witness({ source, dom, sourceDocument }, doc, value, other) {
        if (!dom || !sourceDocument?.body || !doc.body) return null;
        const captured = contentSnapshot(sourceDocument, doc, selectors, sourceDocument.body)?.contentRoot;
        const live = subtreeSnapshot(doc.body, dom.excluded);
        const entries = matches(captured, value), onPage = matches(live, value);
        if (entries.length !== 1 || onPage.length !== 1 || matches(captured, other).length || matches(live, other).length) return null;
        const [entry] = matches(source.contentRoot, value), node = entry?.node;
        return node?.isConnected && node === onPage[0].node && node === entries[0].node ? entry : null;
    }
    const old = witness(before, previous, hint.fullBefore, hint.fullAfter);
    const current = witness(after, next, hint.fullAfter, hint.fullBefore);
    const inRange = (entry, range) => range.some((root) => root === entry || containsEntry(root, entry));
    if (!old || !current || old.tag !== current.tag || !changes.some((change) => change.unresolved
        && inRange(old, change.oldRange) && inRange(current, change.newRange))) return null;
    return current.node;
}

function corroborateCandidates(candidates, hints) {
    const text = new Map();
    const textOf = (entry) => entryText(entry, text);
    const corroborated = [];
    for (const candidate of candidates) {
        if (candidate.unresolved) {
            for (const resolved of resolveRegion(candidate, hints, textOf)) corroborated.push(resolved);
        }
        // Input evidence belongs to a matching inserted sibling, not the entire range.
        // Without literal support, keep the range's existing structural target intact.
        if (candidate.kind === 'insert' && candidate.added.length > 1) {
            const supported = candidate.added.map((entry) => {
                const insertion = { ...candidate, after: entry, added: [entry] };
                const input = inputSupport(insertion, hints, textOf);
                return { ...insertion, input };
            }).filter((item) => item.input);
            if (supported.length) {
                corroborated.push(...supported);
                continue;
            }
        }
        const input = inputSupport(candidate, hints, textOf);
        corroborated.push({ ...candidate, input });
    }
    return corroborated;
}

// Unaligned regions remain evidence, not an early veto. Unique input transitions
// can identify a node inside them without inventing cross-response node identities.
function resolveRegion(candidate, hints, textOf) {
    const resolved = [];
    for (const hint of hints) {
        if (!hint.after || hint.type === 'spacing') continue;
        const oldMatches = matchingEntries(candidate.oldRange, hint.before, textOf, hint, true);
        const newMatches = matchingEntries(candidate.newRange, hint.after, textOf, hint, false);
        if (!oldMatches.length) continue;
        // Merely moving existing old/new values is not an observed transition.
        // Require loss/gain within an unaligned region before using loose value correspondence.
        const wrapping = hint.type === 'markup' && hint.oldTag === hint.newTag;
        if (!wrapping && hint.before
            && (oldMatches.length <= matchingEntries(candidate.newRange, hint.before, textOf, hint, true).length
                || newMatches.length <= matchingEntries(candidate.oldRange, hint.after, textOf, hint, false).length)) continue;
        for (const entry of newMatches) {
            if (wrapping && !oldMatches.some((old) => markupChanged(old, entry, textOf))) continue;
            resolved.push({
                ...candidate, unresolved: false, before: null, after: entry,
                kind: 'content', input: hint.before && hint.after ? 2 : 1, matches: [hint],
            });
        }
    }
    return resolved;
}

function candidateScore({ input, kind }) {
    // Evidence tiers, not votes: paired input (4), one-sided input (3), then output alone.
    // Only uncorroborated output uses the change type as evidence.
    if (input) return 2 + input;
    return kind === 'attributes' ? 1 : 2;
}

function selectChange(eligible, reorder) {
    const best = [];
    let strongest = 0;
    for (const item of eligible) {
        const score = candidateScore(item);
        if (score < strongest) continue;
        if (score > strongest) {
            strongest = score;
            best.length = 0;
        }
        best.push(item);
    }
    if (!best.length) return null;
    const corroborated = !!best[0].input;
    // A verified row move must account for independent source changes even when they score lower.
    if (reorder.rowMove && !corroborated) {
        return identifyRegion(eligible.filter((item) => item.source || candidateScore(item) === strongest), reorder);
    }
    if (best.some((item) => item.unresolved)) return identifyRegion(best, reorder);
    // A wrapper can echo its child's text transition. Keep the precise child and any
    // independent parent evidence, including attributes on the wrapper itself.
    const precise = best.filter((item) => !item.input || item.kind === 'attributes' || item.directInput || !best.some((other) =>
        other !== item && other.kind !== 'attributes' && item.matches?.length
        && item.matches.every((hint) => other.matches?.includes(hint)) && containsEntry(item.after, other.after)));
    // Source and DOM can nominate the same live element. Deletions use their surviving
    // boundary, not the common parent, so separate deletion ranges remain separate.
    const seen = new Map();
    const unique = precise.filter((item) => {
        const { after, boundaryIndex, kind } = item;
        const siblings = after.children;
        const atEnd = kind === 'delete' && boundaryIndex === siblings.length;
        const boundary = kind === 'delete' ? siblings[atEnd ? boundaryIndex - 1 : boundaryIndex] ?? after : after;
        const node = boundary.node;
        if (!node) return true;
        const kinds = seen.get(node) || new Set();
        const key = atEnd ? 'delete-last' : kind;
        if (kinds.has(key)) return false;
        kinds.add(key);
        seen.set(node, kinds);
        return true;
    });
    // Visibility must not turn equally corroborated, different elements into a winner.
    if (corroborated && seen.size > 1) return null;
    return identifyElement(unique);
}

// A local replacement or reorder can identify its container without identifying one edited child.
// Do not combine unrelated changes or follow browser-only movement in a captured page.
function identifyRegion(changes, { rowMove, excluded, canFollowLiveReorder, canFollowLiveMove }) {
    if (rowMove) {
        const move = changes.find((item) => item.moved && (item.source || canFollowLiveMove));
        const [origin, destination] = move?.moved ?? [];
        const target = destination?.node;
        if (!target?.isConnected || !move.after.node?.contains(target)) return null;
        const onlyMove = changes.every((change) => change === move
            || (move.source && (change.rowNavigationEcho || (!change.source && (change.moved || change.regionChange === 'reorder')))));
        if (!onlyMove || sameRowPosition(origin.node, target)) return null;
        if (target.ownerDocument.defaultView.getComputedStyle(target).display !== 'contents') return target;
        // A moved row needs a position inside that row, not an excluded or relocated child.
        return findMappedElement(destination, (node) => target.contains(node)
            && (!excluded || !node.closest(excluded)) && hasRenderedBox(node));
    }
    const region = changes.find((item) => item.unresolved && (item.regionChange === 'replacement'
        || (item.regionChange === 'reorder' && (item.source || canFollowLiveReorder))));
    const node = region?.after.node;
    if (!node?.isConnected) return null;
    for (const change of changes) {
        if (change.unresolved) {
            // A live-only reorder cannot establish a region or veto one confirmed by clean source.
            if (region.source && !change.source && change.regionChange === 'reorder') continue;
            if (!change.regionChange || change.after.node !== node) return null;
        } else {
            const entries = change.kind === 'insert' ? change.added : [change.after];
            if (!entries.every((entry) => node.contains(entry.node))) return null;
        }
    }
    // A boxless container has no position of its own. Do not select an arbitrary child of it.
    return node.ownerDocument.defaultView.getComputedStyle(node).display !== 'contents' ? node : null;
}

// Candidate kinds and snapshot entries never cross the comparison boundary.
// Visibility can disambiguate weak output or a deletion boundary, but no ancestor is revealed here.
function identifyElement(changes) {
    const direct = new Set(), hidden = new Set();
    for (const change of changes) {
        let entry, contextOnly = false;
        if (change.kind === 'delete') {
            contextOnly = !change.removed.some(renderedElement);
            entry = (!contextOnly && (deletionBoundary(change, renderedElement) || deletionBoundary(change, liveElement)))
                || change.after;
        } else if (change.kind === 'insert') {
            entry = change.added.find(renderedElement) || change.added.find(liveElement);
        } else entry = change.after;
        const node = liveElement(entry);
        if (!node) continue;
        const rendered = renderedElement(entry);
        // Preserve the eligible mapped child of a boxless wrapper, inside or moved outside it.
        // Returning the wrapper would let presentation rediscover excluded live descendants.
        const element = rendered || node;
        (rendered && !contextOnly ? direct : hidden).add(element);
    }
    const identified = direct.size ? direct : hidden;
    return identified.size === 1 ? identified.values().next().value : null;
}

function deletionBoundary({ after, boundaryIndex }, eligible) {
    const siblings = after.children;
    for (let i = boundaryIndex; i < siblings.length; i++) if (eligible(siblings[i])) return siblings[i];
    for (let i = boundaryIndex - 1; i >= 0; i--) if (eligible(siblings[i])) return siblings[i];
}

function findMappedElement(entry, eligible) {
    if (entry?.node && eligible(entry.node)) return entry.node;
    for (const child of entry?.children || []) {
        const node = findMappedElement(child, eligible);
        if (node) return node;
    }
    return null;
}

function liveElement(entry) {
    return findMappedElement(entry, () => true);
}

function hasRenderedBox(node) {
    return node.getClientRects().length && node.ownerDocument.defaultView.getComputedStyle(node).visibility === 'visible';
}

function renderedElement(entry) {
    return findMappedElement(entry, hasRenderedBox);
}

function renderedBoundary({ before, after, index }, excluded) {
    for (const range of [before, after]) {
        let previousNode, previousBox;
        for (const { node } of range) {
            if (!node?.isConnected || (previousNode && previousNode.nextElementSibling !== node)) return null;
            const { position, marginTop, marginBottom } = node.ownerDocument.defaultView.getComputedStyle(node);
            if ((excluded && node.closest(excluded)) || !hasRenderedBox(node) || !['static', 'relative'].includes(position)
                || node.closest('[hidden], details:not([open])')
                || node.checkVisibility?.({ opacityProperty: true, contentVisibilityAuto: true }) === false) return null;
            const box = node.getBoundingClientRect();
            // Empty blocks can occupy space through margins alone.
            if (!box.height && !(parseFloat(marginTop) > 0 || parseFloat(marginBottom) > 0)) return null;
            if (previousBox && (previousBox.bottom > box.top
                || Math.max(previousBox.left, box.left) >= Math.min(previousBox.right, box.right))) return null;
            previousNode = node;
            previousBox = box;
        }
    }
    return after[index].node;
}

// Submitted IDs describe the change to look for, not the identity of a frontend URL.
function galleryChange(before, after) {
    if (!before || !after) return;
    const orders = ['row-order', 'gallery-order', 'order'];
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) =>
        (orders.includes(before[key]?.type) || orders.includes(after[key]?.type)) && before[key]?.value !== after[key]?.value);
    if (changed.length !== 1) return;
    const old = before[changed[0]], next = after[changed[0]];
    if (old?.type !== 'gallery-order' || next?.type !== 'gallery-order') return;
    const previous = JSON.parse(old.value), current = JSON.parse(next.value);
    if (new Set(previous).size !== previous.length || new Set(current).size !== current.length) return;
    const positions = new Map(previous.map((id, index) => [id, index]));
    const matches = current.map((id) => positions.get(id));
    // With no surviving item, a nonempty replacement cannot corroborate the owning list.
    if (previous.length && current.length && matches.every((index) => index === undefined)) return;
    return { oldCount: previous.length, matches };
}

function galleryRegion(before, after) {
    const change = galleryChange(before.values, after.values);
    if (!change) return;
    const previous = before.source ?? before.dom, next = after.source ?? after.dom;
    const tracks = galleryTracks(previous, next, change);
    if (!tracks?.length) return;
    const lists = tracks.map((track) => track.after);
    let [region] = lists;
    while (region && !lists.every((list) => list === region || containsEntry(region, list))) region = region.parent;
    const isPageRegion = (entry) => ['main', 'body', 'html'].includes(entry.tag) || entry.attributes.some(([key, value]) => key === 'role' && value === 'main');
    if (!region?.parent || isPageRegion(region) || !localGalleryTracks(region, lists)) return null;
    let target = region.node;
    if (!target?.isConnected || lists.some(({ node }) => !target.contains(node)
        || (next.excluded && node.closest(next.excluded)))) return null;
    if (after.source && (!liveGalleryTracks(before.dom, tracks, 'before', 'original')
        || !liveGalleryTracks(after.dom, tracks, 'after', 'current'))) return null;
    // Follow a local scrollport itself, not a track inside it. Don't promote through page content.
    const win = target.ownerDocument.defaultView;
    for (let child = region, entry = child.parent; entry?.parent && !isPageRegion(entry); child = entry, entry = entry.parent) {
        if (entry.children.some((sibling) => sibling !== child && hasGallerySurroundings(sibling))) break;
        const node = entry.node;
        if (!node?.contains(target)) continue;
        const { overflowX, overflowY } = win.getComputedStyle(node);
        const scrollable = /^(?:auto|scroll|hidden)$/;
        if ((node.scrollWidth > node.clientWidth && scrollable.test(overflowX))
            || (node.scrollHeight > node.clientHeight && scrollable.test(overflowY))) target = node;
    }
    return hasRenderedBox(target) && !target.closest('[hidden], details:not([open])')
        && (!next.excluded || !target.closest(next.excluded)) ? target : null;
}

function galleryControl(entry) {
    return /^(?:button|input|select|textarea)$/.test(entry.tag)
        || entry.attributes.some(([name, value]) => name === 'role' && value === 'button');
}

function galleryMedia(entry) {
    return /^(?:img|video|audio|iframe|canvas|object|embed)$/.test(entry.tag) || entry.media?.some(Boolean);
}

function hasGallerySurroundings(entry) {
    return !galleryControl(entry) && (entry.text || galleryMedia(entry) || entry.tag === 'hr'
        || entry.children.some(hasGallerySurroundings));
}

function localGalleryTracks(region, lists) {
    if (lists.length === 1) return true;
    const tracks = new Set(lists);
    let seen = 0;
    function visit(entry) {
        if (tracks.has(entry)) { seen++; return true; }
        if (galleryControl(entry)) return true;
        if (galleryMedia(entry)) return false; // The shared wrapper also owns unrelated media.
        // Copy before or after a gallery is fine. Content between tracks separates them.
        return (entry.tag !== 'hr' || seen === 0 || seen === tracks.size) && entry.parts.every((part) =>
            typeof part === 'string' ? seen === 0 || seen === tracks.size || !part.trim() : visit(part));
    }
    return visit(region) && seen === tracks.size;
}

function liveGalleryTracks(snapshot, tracks, trackKey, imagesKey) {
    const lists = new Map(tracks.map((track) => [track[trackKey].node, track[imagesKey]]));
    if (!snapshot || lists.has(null) || lists.size !== tracks.length) return false;
    function visit(entry) {
        const expected = lists.get(entry.node);
        if (!expected) return entry.children.every(visit);
        lists.delete(entry.node);
        const marks = new Map(), sources = new Map();
        expected.forEach((image, i) => {
            if (image.marker) marks.set(image.marker, i);
            sources.set(galleryImageKey(image), i);
        });
        const actual = [], counts = new Map();
        function walk(item, cloneHidden = false) {
            cloneHidden ||= item.attributes.some(([key, value]) => key === 'inert' || (key === 'aria-hidden' && value === 'true'));
            if (item.tag !== 'img') return item.children.every((child) => walk(child, cloneHidden));
            const index = marks.get(item.marker) ?? sources.get(galleryImageKey(item));
            if (!expected[index] || !item.media.slice(0, 2).some((value, k) => value && value === expected[index].media[k])) return false;
            actual.push({ index, cloneHidden });
            counts.set(index, (counts.get(index) ?? 0) + 1);
            return true;
        }
        if (!walk(entry)) return false;
        // An inaccessible duplicate is a clone only when another occurrence remains to represent the image.
        const order = actual.filter(({ index, cloneHidden }) => !cloneHidden || counts.get(index) === 1);
        return order.length === expected.length && order.every(({ index }, i) => index === i);
    }
    return visit(snapshot) && !lists.size;
}

function galleryTracks(before, after, { oldCount, matches }) {
    const tracks = [];
    function sameEntry(a, b) {
        return a.signature === b.signature && a.presentation === b.presentation;
    }
    function sameSubtree(a, b) {
        return sameEntry(a, b) && a.rawText === b.rawText && a.children.length === b.children.length
            && a.children.every((child, i) => sameSubtree(child, b.children[i]));
    }
    function matchesChange(a, b) {
        // Template indentation between items can grow or shrink with the number of items.
        if (a.children.length !== oldCount || b.children.length !== matches.length
            || (a.rawText !== b.rawText && (a.text || b.text))) return false;
        const original = galleryImages(a), current = galleryImages(b);
        if (!original || !current) return false;
        const before = original.map(galleryImageKey), after = current.map(galleryImageKey);
        const known = new Set(before);
        if (known.size !== before.length || new Set(after).size !== after.length
            || (before.length === after.length && before.every((key, i) => key === after[i]))
            || !matches.every((from, to) => from === undefined ? !known.has(after[to])
                : before[from] === after[to] && sameSubtree(a.children[from], b.children[to]))) return false;
        tracks.push({ before: a, after: b, original, current });
        return true;
    }
    function compare(a, b) {
        if (!sameEntry(a, b)) return false;
        if (matchesChange(a, b)) return true;
        return a.rawText === b.rawText && a.children.length === b.children.length
            && a.children.every((child, i) => compare(child, b.children[i]));
    }
    // Pair wrappers by position only when the observable changes all agree with the submitted edit.
    return before && after && compare(before, after) ? tracks : null;
}

function galleryImages(list) {
    function images(entry) {
        if (entry.tag === 'img') return [entry];
        return entry.children.flatMap(images);
    }
    const members = list.children.map(images);
    if (members.some((member) => member.length !== 1 || !member[0].media?.slice(0, 2).some(Boolean))) return null;
    return members.map(([image]) => image);
}

function galleryImageKey(image) {
    return JSON.stringify(image.media.slice(0, 2));
}

function replacesFormFields(before, after) {
    function fieldNames(groups) {
        const names = new Set();
        function collect(entry) {
            if (['input', 'select', 'textarea'].includes(entry.tag)) {
                const name = entry.attributes.find(([key]) => key === 'name')?.[1];
                const type = entry.attributes.find(([key]) => key === 'type')?.[1]?.toLowerCase();
                if (!name || (entry.tag === 'input' && type === 'hidden')) return false;
                names.add(name);
                return true;
            }
            let found = false;
            for (const child of entry.children) if (collect(child)) found = true;
            return found;
        }
        // Standalone copy in the range can be independent of the field replacement.
        return groups.every(collect) ? names : null;
    }
    const oldNames = fieldNames(before), newNames = fieldNames(after);
    // A native form provides a boundary for a change in both directions, not for label edits
    // or changes to generated IDs, actions and hidden metadata alone.
    return oldNames && newNames && [...oldNames].some((name) => !newNames.has(name))
        && [...newNames].some((name) => !oldNames.has(name));
}

function couldBeSeparateReplacements(before, after) {
    if (before.length < 2 || after.length < 2) return false;
    const oldSubtrees = before.filter((entry) => entry.children.length).length;
    const newSubtrees = after.filter((entry) => entry.children.length).length;
    // Neither a run of leaves nor several separate subtrees establishes a single replacement.
    if ((!oldSubtrees && !newSubtrees) || (oldSubtrees > 1 && newSubtrees > 1)) return true;
    // Even a mixed range can contain independent edits to siblings with the same element types.
    const counts = new Map();
    for (const { tag } of after) counts.set(tag, (counts.get(tag) || 0) + 1);
    let matches = 0;
    for (const { tag } of before) {
        const available = counts.get(tag);
        if (!available) continue;
        if (++matches === 2) return true;
        counts.set(tag, available - 1);
    }
    return false;
}

function changedCandidates(previous, next, move, cleanSource = false) {
    const identities = new Map(), keys = new Map(), presentationKeys = new Map(), exactKeys = new Map(), candidates = [];
    function intern(value) {
        const signature = JSON.stringify(value);
        if (!identities.has(signature)) identities.set(signature, identities.size + 1);
        return identities.get(signature);
    }
    function identify(entry) {
        if (!entry) return 0;
        const key = intern([entry.signature, entry.children.map(identify)]);
        keys.set(entry, key);
        presentationKeys.set(entry, intern([key, entry.presentation,
            entry.children.map((child) => presentationKeys.get(child))]));
        exactKeys.set(entry, intern([key, entry.presentation, entry.references,
            entry.children.map((child) => exactKeys.get(child))]));
        return key;
    }
    function presentationKey(entry) {
        // Row verification can resample a live subtree after the two snapshots have been indexed.
        if (!presentationKeys.has(entry)) identify(entry);
        return presentationKeys.get(entry);
    }
    identify(previous);
    identify(next);
    const contentKey = (entry) => keys.get(entry);
    const verifyRowMove = createRowMoveVerifier(previous, next, move, { cleanSource, presentationKey });
    function childIdentity(entry) {
        const id = entry.attributes.find(([name]) => name === 'id')?.[1];
        return id ? `${entry.tag} ${id}` : undefined;
    }
    function collectionKey(entry) {
        if (entry.children.length < 2) return;
        // The same members can identify an anonymous sibling collection across a reorder.
        return intern(['collection', entry.signature, entry.children.map(contentKey).sort((a, b) => a - b)]);
    }
    function positions(entries, keyOf) {
        const result = new Map();
        entries.forEach((entry, index) => {
            const key = keyOf(entry);
            if (key !== undefined) result.set(key, result.has(key) ? -1 : index);
        });
        return result;
    }
    function compare(before, after) {
        if (!before || !after) return;
        if (before.signature !== after.signature) candidates.push({ kind: 'content', before, after });
        else if (before.rawText !== after.rawText) candidates.push({ kind: 'content', before, after, spacing: true });
        const referenceOnly = before.presentation === after.presentation;
        if (!referenceOnly || before.references !== after.references) {
            candidates.push({ kind: 'attributes', before, after, referenceOnly });
        }
        // A sole child can only align with its counterpart. Leaves need no sibling indexes.
        if (before.children.length === after.children.length && before.children.length < 2) {
            if (before.children.length) compare(before.children[0], after.children[0]);
        } else align(before.children, after.children, before, after);
    }
    function align(before, after, oldParent, parent) {
        const local = parent.parent && oldParent.parent && parent.tag === oldParent.tag;
        const oldPositions = positions(before, contentKey), newPositions = positions(after, contentKey);
        let oldIds, newIds, oldCollections, newCollections;
        const oldAttributes = new Set(before.flatMap((entry) => [presentationKeys.get(entry), exactKeys.get(entry)]));
        const newAttributes = new Set(after.flatMap((entry) => [presentationKeys.get(entry), exactKeys.get(entry)]));
        function corresponds(old, next, index) {
            const a = index.get(old), b = index.get(next);
            // Equal content cannot establish an attribute transition when either unchanged
            // subtree survives elsewhere among these siblings. Let normal alignment resolve it.
            return a === b || (!newAttributes.has(a) && !oldAttributes.has(b));
        }
        function aligned(old, next) {
            // Reference churn must not mask a presentation permutation; preserved references
            // still matter when the authored change itself concerns an identity or association.
            return keys.get(old) === keys.get(next) && corresponds(old, next, presentationKeys)
                && corresponds(old, next, exactKeys);
        }
        function unresolved(oldStart, oldEnd, newStart, newEnd, reason, row) {
            const oldRange = before.slice(oldStart, oldEnd), newRange = after.slice(newStart, newEnd);
            const replaced = reason === 'replacement' && local
                && oldRange.some((entry) => !newPositions.has(keys.get(entry)))
                && newRange.some((entry) => !oldPositions.has(keys.get(entry)))
                && (!couldBeSeparateReplacements(oldRange, newRange)
                    || (parent.tag === 'form' && replacesFormFields(oldRange, newRange)));
            const regionChange = local && (reason === 'reorder' || replaced) ? reason : undefined;
            candidates.push({ kind: 'region', after: parent, unresolved: true,
                regionChange, oldRange, newRange, moved: row?.moved, boundary: row?.boundary,
                unchangedRows: row?.moved && row.pairs.every(([old, next]) => presentationKey(old) === presentationKey(next)) });
        }
        function repeatedContent(entry) {
            const key = contentKey(entry);
            return oldPositions.get(key) === -1 || newPositions.get(key) === -1;
        }
        function reordered(oldStart, oldEnd, newStart, newEnd) {
            const length = oldEnd - oldStart;
            if (length < 2 || length !== newEnd - newStart) return false;
            const counts = new Map();
            let moved = false;
            for (let index = 0; index < length; index++) {
                const old = keys.get(before[oldStart + index]), next = keys.get(after[newStart + index]);
                moved ||= old !== next;
                counts.set(old, (counts.get(old) || 0) + 1);
                counts.set(next, (counts.get(next) || 0) - 1);
            }
            return moved && [...counts.values()].every((count) => count === 0);
        }
        function findAnchors(oldStart, oldEnd, newStart, newEnd, oldIndex, newIndex, keyOf) {
            const anchors = [];
            for (let index = oldStart; index < oldEnd; index++) {
                const key = keyOf(before[index]), match = newIndex.get(key);
                if (oldIndex.get(key) !== index || match === undefined || match < newStart || match >= newEnd) continue;
                if (anchors.length && match <= anchors[anchors.length - 1][1]) return null;
                anchors.push([index, match]);
            }
            return anchors;
        }
        function range(oldStart, oldEnd, newStart, newEnd) {
            while (oldStart < oldEnd && newStart < newEnd
                && aligned(before[oldStart], after[newStart])) {
                compare(before[oldStart], after[newStart]);
                oldStart++; newStart++;
            }
            while (oldStart < oldEnd && newStart < newEnd
                && aligned(before[oldEnd - 1], after[newEnd - 1])) {
                oldEnd--; newEnd--;
                compare(before[oldEnd], after[newEnd]);
            }
            if (oldStart === oldEnd && newStart === newEnd) return;
            if (oldStart === oldEnd || newStart === newEnd) {
                const deleted = newStart === newEnd;
                const changed = deleted ? before.slice(oldStart, oldEnd) : after.slice(newStart, newEnd);
                const boundary = deleted ? [after[newStart - 1], after[newStart]] : [before[oldStart - 1], before[oldStart]];
                if (changed.some((entry) => boundary.some((neighbor) => neighbor && keys.get(neighbor) === keys.get(entry)))) {
                    unresolved(oldStart, oldEnd, newStart, newEnd);
                } else if (deleted) {
                    candidates.push({ kind: 'delete', after: parent, removed: changed,
                        boundaryIndex: newStart });
                } else candidates.push({ kind: 'insert', after: changed[0], added: changed });
                return;
            }
            if (oldEnd - oldStart === 1 && newEnd - newStart === 1) {
                compare(before[oldStart], after[newStart]);
                return;
            }
            // Compare order before choosing anchors so a move is not split into an insertion and a deletion.
            const row = verifyRowMove?.(before.slice(oldStart, oldEnd), after.slice(newStart, newEnd), aligned, repeatedContent);
            if (row || (local && reordered(oldStart, oldEnd, newStart, newEnd))) {
                if (row?.boundary) for (const [a, b] of row.pairs) compare(a, b);
                unresolved(oldStart, oldEnd, newStart, newEnd, 'reorder', row);
                return;
            }
            let anchors = findAnchors(oldStart, oldEnd, newStart, newEnd, oldPositions, newPositions, contentKey);
            if (anchors?.length === 0) {
                // Stable sibling IDs can separate changed containers with no unchanged content between them.
                oldIds ??= positions(before, childIdentity);
                newIds ??= positions(after, childIdentity);
                anchors = findAnchors(oldStart, oldEnd, newStart, newEnd, oldIds, newIds, childIdentity);
            }
            if (anchors?.length === 0) {
                oldCollections ??= positions(before, collectionKey);
                newCollections ??= positions(after, collectionKey);
                anchors = findAnchors(oldStart, oldEnd, newStart, newEnd, oldCollections, newCollections, collectionKey);
            }
            if (!anchors?.length) {
                unresolved(oldStart, oldEnd, newStart, newEnd, anchors ? 'replacement' : undefined);
                return;
            }
            anchors.push([oldEnd, newEnd]);
            for (const [oldIndex, newIndex] of anchors) {
                range(oldStart, oldIndex, newStart, newIndex);
                if (oldIndex < oldEnd) compare(before[oldIndex], after[newIndex]);
                oldStart = oldIndex + 1;
                newStart = newIndex + 1;
            }
        }
        range(0, before.length, 0, after.length);
    }
    compare(previous, next);
    if (cleanSource) markRowNavigationEchoes(candidates, previous, next);
    return candidates;
}

function spacingOnly(before, after) {
    return before !== after && before.replace(/\s/g, '') === after.replace(/\s/g, '');
}

function renderedSpacingChanged({ before, after }, cache, excluded) {
    const oldFlow = renderedFlowText(before, cache, excluded), newFlow = renderedFlowText(after, cache, excluded);
    return oldFlow && newFlow && oldFlow.omitted === newFlow.omitted && spacingOnly(oldFlow.text, newFlow.text);
}

function renderedFlowText(entry, cache, excluded) {
    // Let native text collection resolve HTML/CSS whitespace across inline boundaries.
    // Only do that work for a raw-text difference the normal comparison could not see.
    while (entry.node?.isConnected && entry.parent?.node) {
        const { display } = entry.node.ownerDocument.defaultView.getComputedStyle(entry.node);
        if (display !== 'inline' && display !== 'contents') break;
        entry = entry.parent;
    }
    if (!cache.has(entry)) {
        const { node } = entry;
        const omitted = [];
        // Validate the same included text as the snapshot. If excluded text changed too,
        // native innerText cannot tell us which part supplied the rendered difference.
        const text = node?.isConnected && liveEntryText(node, excluded, omitted) === rawEntryText(entry) && renderedElement(entry)
            ? node.innerText : undefined;
        cache.set(entry, typeof text === 'string' ? { text, omitted: JSON.stringify(omitted) } : undefined);
    }
    return cache.get(entry);
}

function liveEntryText(node, excluded, omitted) {
    if (!excluded || !node.querySelector(excluded)) return node.textContent;
    function read(child) {
        if (child.nodeType === 3) return child.textContent;
        if (child.nodeType !== 1) return '';
        if (excluded && child.matches(excluded)) {
            omitted.push(child.textContent);
            return '';
        }
        return [...child.childNodes].map(read).join('');
    }
    return [...node.childNodes].map(read).join('');
}

function rawEntryText(entry) {
    return entry.parts.map((part) => typeof part === 'string' ? part : rawEntryText(part)).join('');
}

function entrySpacingTransition({ before, after }) {
    return spacingTransition(before.rawText, after.rawText) || spacingTransition(rawEntryText(before), rawEntryText(after));
}

function spacingTransition(before, after) {
    if (!/\S/.test(before) || !spacingOnly(before, after)) return;
    const old = before.match(/\s+|\S+/g), next = after.match(/\s+|\S+/g);
    let start = 0, end = 0;
    while (start < Math.min(old.length, next.length) && old[start] === next[start]) start++;
    while (end < Math.min(old.length, next.length) - start && old.at(-1 - end) === next.at(-1 - end)) end++;
    // Keep the exact changed whitespace and an adjacent word on either side as context.
    const from = Math.max(0, start - 1), keepSuffix = Math.max(0, end - 1);
    return { type: 'spacing', before: old.slice(from, old.length - keepSuffix).join(''),
        after: next.slice(from, next.length - keepSuffix).join('') };
}

function valuesChanged(before, after) {
    if (!before || !after) return false;
    const differs = (from, to) => Object.entries(from).some(([key, hint]) => ['text', 'html', 'value', 'row-image'].includes(hint?.type)
        && (!Object.hasOwn(to, key) || hint.type !== to[key]?.type || hint.value !== to[key]?.value));
    return differs(before, after) || differs(after, before);
}

function inputOrderChanged(before, after) {
    return !!before && !!after && Object.entries(after).some(([key, next]) => {
        if (!['order', 'gallery-order'].includes(next?.type) || !Object.hasOwn(before, key)) return false;
        const old = before[key];
        return old?.type === next.type && old.members === next.members && old.value !== next.value;
    });
}

// A changed layout order is structural input even when no unique drag can explain it.
function rowOrderChanged(before, after) {
    const a = before.values, b = after.values;
    const differs = (from, to) => Object.entries(from).some(([name, hint]) => hint?.type === 'row-order'
        && (to[name]?.type !== hint.type || to[name].value !== hint.value));
    if (a && b && (differs(a, b) || differs(b, a))) return true;
    if (!before.rowSubmission || !after.rowSubmission) return false;
    // The order hints omit disabled layouts, but a drag can still change their submitted positions.
    const layouts = (entries) => entries.flatMap(([name]) => name.startsWith('acf[') && name.endsWith('[acf_fc_layout]') ? [name] : []);
    const old = layouts(before.rowSubmission), next = layouts(after.rowSubmission);
    return old.length !== next.length || old.some((name, i) => name !== next[i]);
}

function inputChanges(before, after) {
    if (!before || !after) return [];
    const changes = [];
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        const old = Object.hasOwn(before, key) ? before[key] : { type: after[key]?.type, value: '' };
        const next = Object.hasOwn(after, key) ? after[key] : { type: before[key]?.type, value: '' };
        if (old.type !== next.type || !['text', 'html'].includes(next.type)
            || typeof old.value !== 'string' || typeof next.value !== 'string' || old.value === next.value) continue;
        let oldDoc, newDoc;
        try {
            oldDoc = old.type === 'html' ? new DOMParser().parseFromString(old.value, 'text/html') : null;
            newDoc = next.type === 'html' ? new DOMParser().parseFromString(next.value, 'text/html') : null;
        } catch { continue; } // Restrictive Trusted Types must not veto otherwise usable rendered evidence.
        const oldContent = oldDoc ? contentSnapshot(oldDoc, oldDoc, [], oldDoc.body) : null;
        const newContent = newDoc ? contentSnapshot(newDoc, newDoc, [], newDoc.body) : null;
        const oldText = oldDoc ? entryText(oldContent) : old.value;
        const newText = newDoc ? entryText(newContent) : next.value;
        const a = normalizedText(oldText), b = normalizedText(newText);
        if (a !== b) changes.push({ ...textTransition(a, b), type: 'text', fullBefore: a, fullAfter: b,
            acfPlainText: next.type === 'text' && old.acfPlainText && next.acfPlainText });
        if (!oldDoc) {
            const hint = spacingTransition(oldText, newText);
            if (hint) changes.push(hint);
            continue;
        }
        if (!oldContent || !newContent || (a !== b && !spacingOnly(oldText, newText))) continue;
        // Reuse structural comparison for spacing and markup intent rather than searching raw HTML.
        for (const change of changedCandidates(oldContent, newContent)) {
            if (change.spacing) {
                const hint = entrySpacingTransition(change);
                if (hint) changes.push(hint);
                continue;
            }
            if (a !== b) continue;
            if (change.kind === 'attributes') {
                const oldAttributes = new Map(change.before.attributes), newAttributes = new Map(change.after.attributes);
                for (const name of new Set([...oldAttributes.keys(), ...newAttributes.keys()])) {
                    const previous = oldAttributes.get(name) ?? '', value = newAttributes.get(name) ?? '';
                    if (JSON.stringify(previous) !== JSON.stringify(value)) {
                        changes.push({ type: 'attribute', name,
                            before: typeof previous === 'string' ? previous : JSON.stringify(previous),
                            after: typeof value === 'string' ? value : JSON.stringify(value) });
                    }
                }
            } else if (change.kind === 'content') {
                const previous = normalizedText(entryText(change.before)), value = normalizedText(entryText(change.after));
                if (previous === value && markupChanged(change.before, change.after, entryText)) {
                    changes.push({ type: 'markup', before: previous, after: value, oldTag: change.before.tag, newTag: change.after.tag });
                }
                (change.before.media || []).forEach((value, index) => {
                    const current = change.after.media?.[index];
                    if (value && current && value !== current) changes.push({ type: 'media', before: value, after: current });
                });
            }
        }
    }
    return changes;
}

// Narrow whole-field edits to changed words, not single shared characters or an entire post wrapper.
function textTransition(before, after) {
    let start = 0;
    let suffix = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) start++;
    while (suffix < before.length - start && suffix < after.length - start
        && before[before.length - suffix - 1] === after[after.length - suffix - 1]) suffix++;
    let oldEnd = before.length - suffix;
    let newEnd = after.length - suffix;
    while (start > 0 && /\S/.test(before[start - 1])) start--;
    if (oldEnd > start && /\S/.test(before[oldEnd - 1])) {
        while (oldEnd < before.length && /\S/.test(before[oldEnd])) oldEnd++;
    }
    if (newEnd > start && /\S/.test(after[newEnd - 1])) {
        while (newEnd < after.length && /\S/.test(after[newEnd])) newEnd++;
    }
    return { before: before.slice(start, oldEnd).trim(), after: after.slice(start, newEnd).trim() };
}

function matchesValue(text, value) {
    return value ? containsText(text, value) : normalizedText(text) === '';
}

function containsText(text, value) {
    return textOccurrences(text, value, 1) > 0;
}

function textOccurrences(text, value, limit = Infinity) {
    if (!value) return 0;
    text = normalizedText(text);
    // Avoid matching a changed word merely inside a longer, unrelated word.
    let count = 0;
    let start = text.indexOf(value);
    while (start !== -1) {
        const end = start + value.length;
        if (wordBoundary(text, start) && wordBoundary(text, end)) {
            if (++count === limit) break;
        }
        start = text.indexOf(value, start + 1);
    }
    return count;
}

function wordBoundary(text, index) {
    // Inspect complete code points; a combining mark is part of the word, not a boundary.
    return !/[\p{L}\p{M}\p{N}_]$/u.test(text.slice(Math.max(0, index - 2), index))
        || !/^[\p{L}\p{M}\p{N}_]/u.test(text.slice(index, index + 2));
}

function replacesSubmittedText(a, b, before, after) {
    if (!before || !after || a.length - before.length !== b.length - after.length) return false;
    for (let start = a.indexOf(before); start !== -1; start = a.indexOf(before, start + 1)) {
        if (b.startsWith(after, start) && wordBoundary(a, start) && wordBoundary(b, start)
            && wordBoundary(a, start + before.length) && wordBoundary(b, start + after.length)
            && a.slice(0, start) === b.slice(0, start) && a.slice(start + before.length) === b.slice(start + after.length)) return true;
    }
    return false;
}

function matchesTransition(before, after, hint, compareSpan = false) {
    const a = normalizedText(before), b = normalizedText(after);
    if (a === b) return false;
    // A complete value can contain the old value or extend past the narrowed text change.
    if ((a === hint.before && b === hint.after) || (a === hint.fullBefore && b === hint.fullAfter)) return true;
    if (compareSpan) {
        // The same changed words can overlap ("docs" → "docs now") within stable surrounding copy.
        const span = textTransition(a, b);
        if (span.before === hint.before && span.after === hint.after) return true;
        // Punctuation or a suffix may change the narrowed span, but not the exact field substitution.
        if (replacesSubmittedText(a, b, hint.fullBefore, hint.fullAfter)) return true;
    }
    // Otherwise the old value must lose an occurrence and the new value gain one.
    return (hint.before ? textOccurrences(a, hint.before) > textOccurrences(b, hint.before) : !a)
        && (hint.after ? textOccurrences(b, hint.after) > textOccurrences(a, hint.after) : !b);
}

function markupChanged(before, after, textOf) {
    // Same-tag wrapping moves unchanged text into or out of descendants; a media URL or copy edit cannot confirm it.
    return before.tag !== after.tag || ((before.children.length || after.children.length) && before.text !== after.text
        && normalizedText(textOf(before)) === normalizedText(textOf(after)));
}

function matchingEntries(entries = [], value, textOf, hint, before) {
    return entries.flatMap((entry) => {
        const children = matchingEntries(entry.children, value, textOf, hint, before);
        let matches;
        if (hint.type === 'media') matches = entry.media?.includes(value);
        else if (hint.type === 'attribute') matches = entry.attributes.some(([name, current]) =>
            name === hint.name && containsText(typeof current === 'string' ? current : JSON.stringify(current), value));
        else matches = (hint.type !== 'markup' || entry.tag === (before ? hint.oldTag : hint.newTag))
            && matchesValue(textOf(entry), value);
        if (hint.type === 'text' && children.length) return children;
        return [...(matches ? [entry] : []), ...children];
    });
}

function inputSupport(candidate, hints, textOf) {
    if (candidate.unresolved) return 0;
    candidate.matches = [];
    if (candidate.spacing) {
        const authored = hints.filter((hint) => hint.type === 'spacing');
        const transition = authored.length && entrySpacingTransition(candidate);
        candidate.matches = authored.filter((hint) => transition?.before === hint.before && transition?.after === hint.after);
        return candidate.matches.length ? 2 : 0;
    }
    let strength = 0;
    for (const hint of hints) {
        if (hint.type === 'spacing') continue;
        let support = 0;
        if (candidate.kind === 'attributes') {
            if (!['text', 'attribute'].includes(hint.type)) continue;
            const before = new Map(candidate.before.attributes), after = new Map(candidate.after.attributes);
            for (const name of new Set([...before.keys(), ...after.keys()])) {
                if (hint.type === 'attribute' && name !== hint.name) continue;
                const a = before.get(name), b = after.get(name);
                if (JSON.stringify(a) === JSON.stringify(b)) continue;
                // Attribute matching uses the actual value, not its name or another element's text.
                const oldValue = typeof a === 'string' ? a : JSON.stringify(a) || '';
                const newValue = typeof b === 'string' ? b : JSON.stringify(b) || '';
                if (matchesTransition(oldValue, newValue, hint)) {
                    support = hint.type === 'attribute' || (hint.before && hint.after) ? 2 : 1;
                }
            }
        } else if (candidate.kind === 'insert') {
            if (!hint.before && candidate.added.some((entry) => containsText(textOf(entry), hint.after))) support = Math.max(support, 1);
        } else if (candidate.kind === 'delete') {
            if (!hint.after && candidate.removed.some((entry) => containsText(textOf(entry), hint.before))) support = Math.max(support, 1);
        } else if (hint.type === 'media') {
            if ((candidate.before?.media || []).some((value, index) =>
                value === hint.before && candidate.after?.media?.[index] === hint.after)) support = 2;
        } else if (hint.type === 'markup') {
            if (candidate.before?.tag === hint.oldTag && candidate.after?.tag === hint.newTag
                && markupChanged(candidate.before, candidate.after, textOf)
                && matchesValue(textOf(candidate.before), hint.before) && matchesValue(textOf(candidate.after), hint.after)) {
                support = hint.before && hint.after ? 2 : 1;
            }
        } else if (hint.type === 'text') {
            const paired = !!(hint.before && hint.after);
            const direct = paired && matchesTransition(candidate.before?.text || '', candidate.after?.text || '', hint, true);
            // A descendant can change in the opposite direction without canceling the element's own edit.
            if (direct || matchesTransition(textOf(candidate.before), textOf(candidate.after), hint, paired)) {
                support = paired ? 2 : 1;
                if (direct) candidate.directInput = true;
            }
        }
        if (support) candidate.matches.push(hint);
        strength = Math.max(strength, support);
    }
    return strength;
}
