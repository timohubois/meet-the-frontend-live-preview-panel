import { entryText, normalizedText } from './snapshot.js';
import { finishWork } from './work.js';

// Align captured entries. Row moves can supply a verifier for live evidence.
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

export function* candidateSteps(previous, next, rowVerifier) {
    const identities = new Map(), keys = new Map(), presentationKeys = new Map(), exactKeys = new Map(), candidates = [];
    const flowText = new Map();
    function intern(value) {
        const signature = JSON.stringify(value);
        let key = identities.get(signature);
        if (key === undefined) identities.set(signature, key = identities.size + 1);
        return key;
    }
    function* identify(entry) {
        yield;
        if (!entry) return 0;
        const children = [];
        for (const child of entry.children) children.push(yield* identify(child));
        const key = intern([entry.signature, children]);
        keys.set(entry, key);
        presentationKeys.set(entry, intern([key, entry.presentation,
            entry.children.map((child) => presentationKeys.get(child))]));
        exactKeys.set(entry, intern([key, entry.presentation, entry.references,
            entry.children.map((child) => exactKeys.get(child))]));
        return key;
    }
    function presentationKey(entry) {
        // Row verification can resample a live subtree after the two snapshots have been indexed.
        if (!presentationKeys.has(entry)) finishWork(identify(entry));
        return presentationKeys.get(entry);
    }
    yield* identify(previous);
    yield* identify(next);
    const contentKey = (entry) => keys.get(entry);
    const verifyRowMove = rowVerifier?.(presentationKey);
    function childIdentity(entry) {
        const id = entry.attributes.find(([name]) => name === 'id')?.[1];
        return id ? `${entry.tag} ${id}` : undefined;
    }
    function collectionKey(entry) {
        if (entry.children.length < 2) return;
        // The same members can identify an anonymous sibling collection across a reorder.
        return intern(['collection', entry.signature, entry.children.map(contentKey).sort((a, b) => a - b)]);
    }
    function* positions(entries, keyOf) {
        const result = new Map();
        for (const [index, entry] of entries.entries()) {
            yield;
            const key = keyOf(entry);
            if (key !== undefined) result.set(key, result.has(key) ? -1 : index);
        }
        return result;
    }
    function* compare(before, after) {
        yield;
        if (!before || !after) return;
        if (before.signature !== after.signature) candidates.push({ kind: 'content', before, after });
        else {
            let spacing = before.rawText !== after.rawText;
            if (before.text && before.children.length && contentKey(before) === contentKey(after)
                && (spacing || before.parts.length !== after.parts.length || before.parts.some((part, i) =>
                    (typeof part === 'string' || typeof after.parts[i] === 'string') && part !== after.parts[i]))) {
                // Direct text and its separating space can move across an unchanged inline child.
                const old = normalizedText(entryText(before, flowText)), next = normalizedText(entryText(after, flowText));
                if (old !== next) spacing = old.replace(/\s/g, '') === next.replace(/\s/g, '');
                if (old !== next && !spacing) candidates.push({ kind: 'content', before, after });
            }
            if (spacing) candidates.push({ kind: 'content', before, after, spacing: true });
        }
        const referenceOnly = before.presentation === after.presentation;
        if (!referenceOnly || before.references !== after.references) {
            candidates.push({ kind: 'attributes', before, after, referenceOnly });
        }
        // A sole child can only align with its counterpart. Leaves need no sibling indexes.
        if (before.children.length === after.children.length && before.children.length < 2) {
            if (before.children.length) yield* compare(before.children[0], after.children[0]);
        } else yield* align(before.children, after.children, before, after);
    }
    function* align(before, after, oldParent, parent) {
        const local = parent.parent && oldParent.parent && parent.tag === oldParent.tag;
        const oldPositions = yield* positions(before, contentKey), newPositions = yield* positions(after, contentKey);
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
        function* findAnchors(oldStart, oldEnd, newStart, newEnd, oldIndex, newIndex, keyOf) {
            const anchors = [];
            for (let index = oldStart; index < oldEnd; index++) {
                yield;
                const key = keyOf(before[index]), match = newIndex.get(key);
                if (oldIndex.get(key) !== index || match === undefined || match < newStart || match >= newEnd) continue;
                if (anchors.length && match <= anchors[anchors.length - 1][1]) return null;
                anchors.push([index, match]);
            }
            return anchors;
        }
        function* range(oldStart, oldEnd, newStart, newEnd) {
            yield;
            while (oldStart < oldEnd && newStart < newEnd
                && aligned(before[oldStart], after[newStart])) {
                yield* compare(before[oldStart], after[newStart]);
                oldStart++; newStart++;
            }
            while (oldStart < oldEnd && newStart < newEnd
                && aligned(before[oldEnd - 1], after[newEnd - 1])) {
                oldEnd--; newEnd--;
                yield* compare(before[oldEnd], after[newEnd]);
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
                yield* compare(before[oldStart], after[newStart]);
                return;
            }
            // Compare order before choosing anchors so a move is not split into an insertion and a deletion.
            const row = verifyRowMove?.(before.slice(oldStart, oldEnd), after.slice(newStart, newEnd), aligned, repeatedContent);
            if (row || (local && reordered(oldStart, oldEnd, newStart, newEnd))) {
                if (row?.boundary) for (const [a, b] of row.pairs) yield* compare(a, b);
                unresolved(oldStart, oldEnd, newStart, newEnd, 'reorder', row);
                return;
            }
            let anchors = yield* findAnchors(oldStart, oldEnd, newStart, newEnd, oldPositions, newPositions, contentKey);
            if (anchors?.length === 0) {
                // Stable sibling IDs can separate changed containers with no unchanged content between them.
                oldIds ??= yield* positions(before, childIdentity);
                newIds ??= yield* positions(after, childIdentity);
                anchors = yield* findAnchors(oldStart, oldEnd, newStart, newEnd, oldIds, newIds, childIdentity);
            }
            if (anchors?.length === 0) {
                oldCollections ??= yield* positions(before, collectionKey);
                newCollections ??= yield* positions(after, collectionKey);
                anchors = yield* findAnchors(oldStart, oldEnd, newStart, newEnd, oldCollections, newCollections, collectionKey);
            }
            if (!anchors?.length) {
                unresolved(oldStart, oldEnd, newStart, newEnd, anchors ? 'replacement' : undefined);
                return;
            }
            anchors.push([oldEnd, newEnd]);
            for (const [oldIndex, newIndex] of anchors) {
                yield* range(oldStart, oldIndex, newStart, newIndex);
                if (oldIndex < oldEnd) yield* compare(before[oldIndex], after[newIndex]);
                oldStart = oldIndex + 1;
                newStart = newIndex + 1;
            }
        }
        yield* range(0, before.length, 0, after.length);
    }
    yield* compare(previous, next);
    return candidates;
}
