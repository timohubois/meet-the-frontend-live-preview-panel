// Scroll presentation is independent of comparison state and editor values.
export function createPreviewScroll() {
    let position = { left: 0, top: 0 };
    let restoration = 0;
    let pendingViewport;
    const offset = (win) => ({ left: win.scrollX, top: win.scrollY });
    return {
        remember(doc) {
            try { if (doc) position = offset(doc.defaultView); }
            catch { /* Keep the last HTML offset if its document is no longer readable. */ }
        },
        watchInput(doc, canvas, controller) {
            watchScrollInput(doc.defaultView, canvas, undefined, controller.signal, () => controller.abort());
        },
        async restore(doc, element, canFollow = () => true, { canvasTarget, waitForGeometry } = {}) {
            const version = ++restoration;
            try {
                const frameWindow = doc.defaultView;
                let followed;
                frameWindow.scrollTo({ ...position, behavior: 'instant' });
                if (element?.ownerDocument === doc && canFollow()) {
                    const { scrollX, scrollY } = frameWindow;
                    const eligible = () => version === restoration && element.ownerDocument === doc && canFollow();
                    // Give normal frontend initialization one rendering opportunity before inspecting
                    // native hiding. This is bounded, not a readiness guarantee for lazy widgets.
                    const painted = await presentationFrame(frameWindow);
                    if (!await readyToReveal(() => eligible() && frameWindow.scrollX === scrollX && frameWindow.scrollY === scrollY,
                        waitForGeometry)) return;
                    if (revealAncestors(element, eligible)) {
                        // Flush immediate owner updates (including beforematch microtasks), not arbitrary
                        // transitions or lazy loading. One task, then one scroll; never retry activation.
                        await new Promise((resolve) => frameWindow.setTimeout(resolve, 0));
                        if (!await readyToReveal(eligible, waitForGeometry)) return;
                    }
                    if (!eligible()) return;
                    const target = visibleTarget(element);
                    // A broad ancestor is a fallback for the initial follow, not a breakpoint anchor.
                    if (target && followChange(target, canvasTarget, painted) && element.contains(target)) followed = target;
                }
                position = offset(frameWindow);
                return followed;
            } catch { /* Displaying native output does not depend on HTML enhancements. */ }
        },
        keepInView(target, { canvas, canvasTarget, whenSettled, finishMotion, canvasWasPanned, canFollow }) {
            try {
                // An intermediate layout may already have moved the anchor out of view.
                const continuing = pendingViewport?.target === target && pendingViewport.canFollow();
                pendingViewport?.cancel();
                if (!target.isConnected || !canFollow()) return;
                if (!continuing) {
                    const presentation = viewportTarget(target, canvasTarget);
                    if (!presentation?.band || !canvasFragment(presentation, canvasTarget)?.visible) return;
                }
                const controller = new AbortController();
                const request = {
                    target,
                    canFollow: () => !controller.signal.aborted && canFollow(),
                    cancel() {
                        controller.abort();
                        if (pendingViewport === request) pendingViewport = null;
                    },
                };
                pendingViewport = request;
                watchScrollInput(target.ownerDocument.defaultView, canvas, canvasWasPanned, controller.signal, () => {
                    request.cancel();
                    // The camera also writes the canvas offsets while animating.
                    finishMotion?.();
                });
                // A pending check lets the viewport keep its current pan instead of resetting it.
                return keepTargetInView(target, canvasTarget, whenSettled, request.canFollow).finally(request.cancel);
            } catch { /* Resizing still works if the iframe is no longer readable. */ }
        },
    };
}

const scrollKeys = new Set(['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'PageDown', 'PageUp', 'Home', 'End', ' ']);

function watchScrollInput(frameWindow, canvas, canvasWasPanned, signal, cancel) {
    const interrupt = (event) => {
        if (event.isTrusted && (event.type !== 'keydown' || scrollKeys.has(event.key))) cancel();
    };
    const options = { capture: true, passive: true, signal };
    for (const surface of [frameWindow, canvas]) {
        for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) surface?.addEventListener(type, interrupt, options);
    }
    // Native scrollbar drags may not deliver a DOM pointer event. Ignore the camera's own scrolling.
    if (canvasWasPanned) canvas?.addEventListener('scroll', () => { if (canvasWasPanned()) cancel(); }, options);
}

async function readyToReveal(canFollow, waitForGeometry) {
    while (canFollow()) {
        const waiting = waitForGeometry?.();
        if (!waiting) return true;
        await waiting;
    }
    return false;
}

async function keepTargetInView(target, canvasTarget, whenSettled, canFollow) {
    try {
        // A layout can run several rounds of resize observers. Let the new breakpoint render
        // once before deciding whether its target is still visible or revealable.
        const win = target.ownerDocument.defaultView;
        await presentationFrame(win);
        if (!canFollow()) return;
        const { scrollX, scrollY } = win;
        const settled = whenSettled();
        if (settled) await settled;
        // Also respect new page scroll offsets during the camera wait (e.g. a native scrollbar drag).
        if (!canFollow() || win.scrollX !== scrollX || win.scrollY !== scrollY) return;
        let presentation = viewportTarget(target, canvasTarget);
        if (presentation?.band && !presentation.rects.length) {
            revealChange(target, presentation.band, { behavior: 'instant' });
            presentation = viewportTarget(target, canvasTarget);
        }
        if (presentation?.band) canvasFragment(presentation, canvasTarget)?.reveal();
    } catch { /* The same element or iframe may no longer be available. */ }
}

function canvasFragment(presentation, canvasTarget) {
    let closest;
    for (const rect of presentation?.rects ?? []) {
        const candidate = canvasTarget(rect);
        if (candidate.visible) return candidate;
        if (!closest || candidate.distance < closest.distance) closest = candidate;
    }
    return closest;
}

function presentationFrame(win) {
    return new Promise((resolve) => {
        const finish = (painted) => {
            win.clearTimeout(timeout);
            win.cancelAnimationFrame(frame);
            resolve(painted);
        };
        // A suspended frame cannot advance a smooth scroll either. Keep the single reveal, but make it instant.
        const timeout = win.setTimeout(() => finish(false), 100);
        let frame = win.requestAnimationFrame(() => { frame = win.requestAnimationFrame(() => finish(true)); });
    });
}

// Follow HTML's ancestor-reveal contracts, not inferred widget controls. beforematch is a
// notification: dispatching it does not ask the browser to remove hidden on our behalf.
function revealAncestors(element, canFollow) {
    const doc = element.ownerDocument;
    // Check the whole path before changing state: unreachable native content can otherwise
    // close a visible exclusive peer. until-found itself may use author display:none CSS.
    for (let node = element; node; node = node.parentElement) {
        if (node.getAttribute('hidden')?.toLowerCase() !== 'until-found'
            && (node.hasAttribute('hidden') || doc.defaultView.getComputedStyle(node).display === 'none')) return false;
    }
    let revealed = false;
    for (let node = element; node; node = node.parentElement) {
        if (!element.isConnected || element.ownerDocument !== doc || !canFollow()) break;
        if (node.getAttribute('hidden')?.toLowerCase() === 'until-found') {
            node.dispatchEvent(new doc.defaultView.Event('beforematch', { bubbles: true }));
            if (!element.isConnected || element.ownerDocument !== doc || !node.isConnected
                || node.ownerDocument !== doc || !node.contains(element) || !canFollow()) break;
            if (node.getAttribute('hidden')?.toLowerCase() === 'until-found') node.removeAttribute('hidden');
            revealed = true;
        }
        const parent = node.parentElement;
        if (parent instanceof doc.defaultView.HTMLDetailsElement && !parent.open) {
            const summary = Array.from(parent.children).find((child) => child.localName === 'summary');
            // A disclosure's own box and its first summary are already visible.
            if (node !== summary) {
                parent.open = true;
                revealed = true;
            }
        }
    }
    return revealed;
}

// Resolve only the identified element's presentation, never choose between unrelated changes.
export function visibleTarget(element) {
    if (!element?.isConnected) return null;
    const initial = targetBounds(element, true);
    if (initial?.clipped) return element;
    if (!initial?.boundary) {
        for (const node of element.querySelectorAll('*')) {
            if (targetBounds(node, true)?.clipped) return node;
        }
    }
    for (let node = initial?.boundary || element.parentElement; node; ) {
        const presentation = targetBounds(node, true);
        if (presentation?.clipped) return node;
        // Scroll the clipping container itself, not a child that could move its internal viewport.
        node = presentation?.boundary || node.parentElement;
    }
    return null;
}

function targetBounds(target, forRefresh = false) {
    if (!isVisible(target, { visibilityProperty: true, opacityProperty: true })) return;
    const { left, right, top, bottom, width, height } = target.getBoundingClientRect();
    if (!forRefresh && (!width || !height)) return;
    const doc = target.ownerDocument;
    const { documentElement: root, body, defaultView: win } = doc;
    // The start of an emptied container is still a position. Test a one-pixel strip against the clips.
    const clipped = { left, right: width ? right : left + 1, top, bottom: height ? bottom : top + 1 };
    const reachable = { ...clipped };
    const extent = { x: clipped.right - clipped.left, y: clipped.bottom - clipped.top };
    // Accumulate clips before projecting into the canvas. A hard clip can only be
    // escaped if a scrollport inside it can move the target into the exposed area.
    const bodyOverflowIsViewport = win.getComputedStyle(root).overflow === 'visible';
    const targetStyle = win.getComputedStyle(target);
    for (let node = target; node && node !== root; ) {
        const style = node === target ? targetStyle : win.getComputedStyle(node);
        const { position, display, overflowX, overflowY } = style;
        if (node !== target && (node !== body || !bodyOverflowIsViewport)
            && display !== 'inline' && (overflowX !== 'visible' || overflowY !== 'visible')
            && node.offsetWidth && node.offsetHeight) {
            const { bounds, scaleX, scaleY } = overflowGeometry(node, style);
            for (const [axis, overflow, start, end, scale] of [
                ['x', overflowX, 'left', 'right', scaleX], ['y', overflowY, 'top', 'bottom', scaleY],
            ]) {
                if (overflow === 'visible') continue;
                const travel = overflow === 'clip' ? [0, 0] : scrollTravel(node, style, axis, scale);
                const hidden = forRefresh && overflow === 'hidden';
                const blockAxis = (axis === 'y') === (style.writingMode === 'horizontal-tb');
                // Alignment can pan even overflow:hidden, including when the box fits but its
                // scroll margin or the scrollport's padding would put it outside the alignment area.
                if (hidden && travel.some((amount) => amount)
                    && (blockAxis || clipped[start] < bounds[start] || clipped[end] > bounds[end]
                        || hasScrollInsets(style, targetStyle, axis))) return { boundary: node };
                if (!clipAxis(clipped, reachable, bounds, start, end, hidden ? [0, 0] : travel)) return { boundary: node };
                // Scrolling can move the reachable region, but cannot enlarge the part a clip lets through.
                extent[axis] = Math.min(extent[axis], reachable[end] - reachable[start]);
            }
        }
        // Positioned boxes escape overflow clips between them and their containing block.
        node = position === 'absolute' || position === 'fixed' ? node.offsetParent : node.parentElement;
    }
    return { clipped, extent };
}

function hasScrollInsets(scrollport, target, axis) {
    const edges = axis === 'x' ? ['Left', 'Right'] : ['Top', 'Bottom'];
    // Defer to the container for author insets rather than duplicating native alignment math.
    const nonzero = (value) => value && value !== 'auto' && parseFloat(value) !== 0;
    return edges.some((edge) => nonzero(scrollport[`scrollPadding${edge}`]) || nonzero(target[`scrollMargin${edge}`]));
}

function viewportTarget(target, canvasTarget, forRefresh = false) {
    const bounds = targetBounds(target, forRefresh);
    if (!bounds?.clipped) return;
    const { clipped, extent } = bounds;
    const { ownerDocument: doc } = target;
    const { clientLeft, clientWidth, clientHeight } = doc.documentElement;
    const viewport = { left: clientLeft, right: clientLeft + clientWidth, top: 0, bottom: clientHeight };
    if (!hasArea(viewport)) return;
    // A native modal makes the rest of the document inert, regardless of its backdrop's paint.
    if (doc.defaultView.CSS.supports('selector(:modal)') && doc.querySelector(':modal') && !target.closest(':modal')) return;
    const visible = intersect(clipped, viewport);
    const inViewport = hasArea(visible);
    let rects = inViewport ? [visible] : [];
    if (visible.right <= visible.left) return { rects, extent, band: viewport, inViewport };

    // Probe the portion of the target the canvas shows, even when it is off-screen vertically.
    const projection = canvasTarget?.({ ...visible, top: 0, bottom: clientHeight });
    const x = projection?.visibleCenterX ?? (visible.left + visible.right) / 2;
    const covers = [];
    for (const [node, box] of positionedCoversAt(target, x, clientHeight, inViewport ? visible : null)) {
        const overlap = intersect(visible, box);
        // A surface may hit in an exposed area but be below this target in the stacking order.
        if (hasArea(overlap) && !node.contains(doc.elementFromPoint(x, (overlap.top + overlap.bottom) / 2))) continue;
        covers.push({ node, box });
        if (hasArea(overlap)) rects = rects.flatMap((rect) => subtractRect(rect, box));
    }
    if (!covers.length) return { rects, extent, band: viewport, inViewport };

    // A useful landing area needs at least one line of a tall edit, or the whole of a smaller one.
    // Use the target's typography rather than a fixed percentage of the viewport.
    const { lineHeight, fontSize } = doc.defaultView.getComputedStyle(target);
    const usefulHeight = Math.min(extent.y, parseFloat(lineHeight) || parseFloat(fontSize) || extent.y);
    const bandFor = (surfaces) => chooseBand(surfaces.map(({ box }) => box), clientHeight,
        extent.y, usefulHeight, inViewport ? clipped.top : undefined);
    let band = bandFor(covers);
    if (!band && !inViewport) {
        // A fixed background can fill the current viewport while its own section is on screen.
        // Don't let a section-local layer veto following an edit outside that section.
        band = bandFor(covers.filter(({ node, box }) => !isSectionBackdrop(node, box, target, clipped, viewport)));
    }
    return { rects, extent, band, inViewport };
}

function isSectionBackdrop(node, box, target, targetRect, viewport) {
    const win = node.ownerDocument.defaultView;
    const style = win.getComputedStyle(node);
    if (style.position !== 'fixed' || parseFloat(style.zIndex) > 0) return false;
    // An explicitly modal layer is not a background, even if hosted inside a section.
    if (node.closest('[aria-modal="true"]') || node.querySelector('[aria-modal="true"]')) return false;
    const surface = intersect(box, viewport);
    for (let parent = node.parentElement; parent && !parent.contains(target); parent = parent.parentElement) {
        const { position, overflowX, overflowY, zIndex } = win.getComputedStyle(parent);
        if (position === 'fixed' || position === 'sticky' || parseFloat(zIndex) > 0) return false;
        if (position === 'absolute' || (overflowX === 'visible' && overflowY === 'visible')) continue;
        const section = parent.getBoundingClientRect();
        if ((section.bottom <= targetRect.top || section.top >= targetRect.bottom)
            && section.top <= surface.top && section.bottom >= surface.bottom
            && section.left <= surface.left && section.right >= surface.right) return true;
    }
    return false;
}

function intersect(a, b) {
    return {
        left: Math.max(a.left, b.left), right: Math.min(a.right, b.right),
        top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom),
    };
}

function subtractRect(rect, cover) {
    const overlap = intersect(rect, cover);
    if (!hasArea(overlap)) return [rect];
    return [
        { ...rect, top: overlap.bottom },
        { ...rect, bottom: overlap.top },
        { ...overlap, left: rect.left, right: overlap.left },
        { ...overlap, left: overlap.right, right: rect.right },
    ].filter(hasArea);
}

// Find contiguous vertical space, not a nominal header height. Overlapping and adjacent
// surfaces leave no band between them. Prefer a full fit, then a useful partial view.
function chooseBand(covers, height, targetHeight, usefulHeight, targetTop) {
    const bands = [];
    let top = 0;
    for (const cover of covers.sort((a, b) => a.top - b.top)) {
        const bottom = Math.min(cover.top, height);
        if (bottom > top) bands.push({ top, bottom });
        top = Math.max(top, cover.bottom);
    }
    if (top < height) bands.push({ top, bottom: height });
    const size = ({ top, bottom }) => bottom - top;
    const fits = bands.filter((band) => size(band) >= targetHeight);
    if (fits.length && targetTop !== undefined) {
        const distance = ({ top, bottom }) => Math.max(top - targetTop, targetTop + targetHeight - bottom, 0);
        return fits.reduce((nearest, band) => distance(band) < distance(nearest) ? band : nearest);
    }
    const largest = bands.reduce((best, band) => !best || size(band) > size(best) ? band : best, undefined);
    return largest && size(largest) >= usefulHeight ? largest : undefined;
}

function hasArea({ left, right, top, bottom }) {
    return right > left && bottom > top;
}

function clipAxis(clipped, reachable, bounds, start, end, [minShift, maxShift]) {
    clipped[start] = Math.max(clipped[start], bounds[start]);
    clipped[end] = Math.min(clipped[end], bounds[end]);
    // The outer clip only sees positions the inner scrollports can reach from here.
    reachable[start] = Math.max(bounds[start], reachable[start] + minShift);
    reachable[end] = Math.min(bounds[end], reachable[end] + maxShift);
    return reachable[end] > reachable[start];
}

function scrollTravel(node, style, axis, scale) {
    const horizontal = axis === 'x';
    const range = horizontal ? node.scrollWidth - node.clientWidth : node.scrollHeight - node.clientHeight;
    if (range <= 0) return [0, 0];
    const offset = horizontal ? node.scrollLeft : node.scrollTop;
    const reverseFlex = style.display.endsWith('flex') && style.flexDirection === (horizontal ? 'row-reverse' : 'column-reverse');
    const reverse = (horizontal && style.direction === 'rtl') !== reverseFlex;
    let min = reverse ? -range : 0;
    let max = reverse ? 0 : range;
    // If the origin is ambiguous, do not rule out a potentially reachable target.
    if (style.writingMode !== 'horizontal-tb' || offset < min || offset > max) {
        min = -range;
        max = range;
    }
    return [(offset - max) * scale, (offset - min) * scale];
}

function overflowGeometry(node, style) {
    const box = node.getBoundingClientRect();
    const scaleX = box.width / node.offsetWidth, scaleY = box.height / node.offsetHeight;
    const left = box.left + node.clientLeft * scaleX, top = box.top + node.clientTop * scaleY;
    const bounds = { left, top, right: left + node.clientWidth * scaleX, bottom: top + node.clientHeight * scaleY };
    const margin = style.overflowClipMargin;
    if ((style.overflowX !== 'clip' && style.overflowY !== 'clip') || !margin || margin === '0px') {
        return { bounds, scaleX, scaleY };
    }
    const amount = margin.split(' ').map(parseFloat).find(Number.isFinite) ?? 0;
    const origin = margin.includes('border-box') ? box : bounds;
    const content = margin.includes('content-box');
    return {
        scaleX, scaleY,
        bounds: {
            left: origin.left + ((content ? parseFloat(style.paddingLeft) : 0) - amount) * scaleX,
            right: origin.right - ((content ? parseFloat(style.paddingRight) : 0) - amount) * scaleX,
            top: origin.top + ((content ? parseFloat(style.paddingTop) : 0) - amount) * scaleY,
            bottom: origin.bottom - ((content ? parseFloat(style.paddingBottom) : 0) - amount) * scaleY,
        },
    };
}

function isVisible(node, options = { visibilityProperty: true }) {
    return !!node?.isConnected && !!node.getClientRects().length
        && (!node.checkVisibility || node.checkVisibility(options))
        && node.ownerDocument.defaultView.getComputedStyle(node).visibility === 'visible';
}

function followChange(target, canvasTarget, painted) {
    const win = target.ownerDocument.defaultView;
    const behavior = painted && !win.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant';
    const presentation = viewportTarget(target, canvasTarget, true);
    if (!presentation?.band) return false;
    const { rects, extent, band, inViewport } = presentation;
    const requiredWidth = Math.min(extent.x, target.ownerDocument.documentElement.clientWidth);
    const requiredHeight = Math.min(extent.y, band.bottom - band.top);
    // A large target can already fill the usable viewport. Tolerate subpixel clipping.
    if (rects.some((rect) => rect.right - rect.left >= requiredWidth - 1
        && rect.bottom - rect.top >= requiredHeight - 1)) {
        // In cropped zoom modes the page can already show the edit while the panel still clips it.
        if (canvasTarget) canvasFragment(presentation, canvasTarget)?.reveal(behavior);
    } else revealChange(target, band, { behavior, nearest: inViewport });
    return true;
}

// Decide clearance up front: at most one native scroll, with no delayed adjustment or scroll listeners.
function revealChange(target, band, { behavior, nearest = false }) {
    const { ownerDocument: doc } = target;
    const root = doc.documentElement;
    const viewportHeight = root.clientHeight;
    if (nearest && band.top === 0 && band.bottom === viewportHeight) {
        target.scrollIntoView({ behavior, block: 'nearest', inline: 'nearest' });
        return;
    }
    const win = doc.defaultView;
    const style = win.getComputedStyle(target);
    const { scrollMarginTop, scrollMarginBottom } = style;
    const marginTop = parseFloat(scrollMarginTop), marginBottom = parseFloat(scrollMarginBottom);
    const padding = win.getComputedStyle(root);
    const horizontal = padding.writingMode === 'horizontal-tb';
    const authorTop = scrollPaddingPixels(padding.scrollPaddingTop, viewportHeight);
    const authorBottom = scrollPaddingPixels(padding.scrollPaddingBottom, viewportHeight);
    // Root padding keeps clearance out of nested scrollports. Author margins and padding already contribute.
    const top = horizontal && band.top > 0 && authorTop !== null
        ? Math.max(authorTop, band.top - marginTop) : authorTop;
    const bottom = horizontal && band.bottom < viewportHeight && authorBottom !== null
        ? Math.max(authorBottom, viewportHeight - band.bottom - marginBottom) : authorBottom;
    let originalRoot, originalTarget;
    try {
        let block = nearest ? 'nearest' : 'start';
        let bias = 0;
        if (!nearest) {
            originalTarget = target.getAttribute('style');
            target.style.setProperty('scroll-margin-top', `calc(${scrollMarginTop} + 1lh)`, 'important');
            if (top !== null && bottom !== null) {
                const availableHeight = viewportHeight - top - bottom - parseFloat(style.scrollMarginTop) - marginBottom;
                const freeHeight = availableHeight - target.getBoundingClientRect().height;
                if (freeHeight >= 0) block = 'center';
                if (freeHeight > 0 && horizontal) bias = Math.min(availableHeight / 3, freeHeight);
            }
        }
        if (top > authorTop || bottom > authorBottom || bias > 0) {
            originalRoot = root.getAttribute('style');
            if (top > authorTop) root.style.setProperty('scroll-padding-top', `${top}px`, 'important');
            if (bottom > authorBottom || bias > 0) root.style.setProperty('scroll-padding-bottom', `${bottom + bias}px`, 'important');
        }
        target.scrollIntoView({ behavior, block, inline: 'nearest' });
    } finally {
        if (originalRoot !== undefined) restoreInlineStyle(root, originalRoot);
        if (originalTarget !== undefined) restoreInlineStyle(target, originalTarget);
    }
}

function restoreInlineStyle(element, original) {
    // Flush pending CSSOM changes so they cannot recreate an absent attribute as style="".
    element.setAttribute('style', original ?? '');
    if (original === null) element.removeAttribute('style');
}

function scrollPaddingPixels(value, height) {
    if (value === 'auto') return 0;
    const length = parseFloat(value);
    return Number.isFinite(length) ? length * (value.endsWith('%') ? height / 100 : 1) : null;
}

// Probe the edges, typical landing positions, the visible target and just past any
// discovered surfaces. Bounded hit testing is a layout estimate, not pixel occlusion.
function positionedCoversAt(target, x, height, visible) {
    const probe = new Set([0.5, height - 0.5, height / 3, height / 2, height * 2 / 3]);
    if (visible) probe.add((visible.top + visible.bottom) / 2);
    const surfaces = new Map();
    const clear = [];
    const doc = target.ownerDocument;
    let remaining = 12;
    for (const y of probe) {
        if (y < 0 || y >= height) continue;
        if (remaining-- === 0) break;
        const hit = doc.elementFromPoint(x, y);
        if (!hit) continue;
        let covered = false;
        for (let node = hit; node && !node.contains(target); node = node.parentElement) {
            if (target.contains(node)) break;
            const style = doc.defaultView.getComputedStyle(node);
            if (style.position !== 'fixed' && style.position !== 'sticky') continue;
            if (style.pointerEvents === 'none' || style.opacity === '0'
                || !isVisible(node, { visibilityProperty: true, opacityProperty: true })) continue;
            const { left, right, top, bottom } = node.getBoundingClientRect();
            if (x < left || x >= right || y < top || y >= bottom) continue;
            if (style.position === 'sticky') {
                const topInset = style.top === 'auto' ? null : scrollPaddingPixels(style.top, height);
                const bottomInset = style.bottom === 'auto' ? null : scrollPaddingPixels(style.bottom, height);
                const stuckAtTop = topInset !== null && top <= topInset + 1;
                const stuckAtBottom = bottomInset !== null && bottom >= height - bottomInset - 1;
                if (!stuckAtTop && !stuckAtBottom) continue;
            }
            if (!surfaces.has(node)) {
                surfaces.set(node, { left, right, top, bottom });
                probe.add(top - 0.5);
                probe.add(bottom + 0.5);
            }
            covered = true;
            break;
        }
        if (!covered) clear.push(y);
    }
    // Off-screen, a bounding box alone cannot prove a cover is in front of the page.
    // If ordinary content wins a hit inside it, don't reserve that box as scroll clearance.
    return [...surfaces].filter(([, { top, bottom }]) => visible || !clear.some((y) => y > top + 1 && y < bottom - 1));
}
