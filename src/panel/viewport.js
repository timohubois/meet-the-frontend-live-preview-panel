// Fixed CSS viewport geometry; the surrounding canvas changes only its visual zoom.
export function createPreviewViewport(container, stage, dimensions, saved = {}, onChange = () => {}, deviceLabels = {
    desktop: 'Desktop', tablet: 'Tablet', mobile: 'Phone',
}) {
    const mainWindow = container.ownerDocument.defaultView;
    const canvas = container.querySelector('.mtflpp-canvas');
    const space = container.querySelector('.mtflpp-canvas-space');
    const dimensionText = dimensions.querySelector('.mtflpp-dimensions-text');
    const sizes = { desktop: [1280, 800], tablet: [768, 1024], mobile: [390, 844] };
    const presets = Object.keys(sizes);
    let device = presets.includes(saved.device) ? saved.device : 'desktop';
    const fits = ['automatic', 'window', 'width', 'custom'];
    let fit = fits.includes(saved.fit) ? saved.fit : 'automatic';
    const maxCustomZoom = 400;
    const validZoom = (value) => Number.isInteger(value) && value >= 10 && value <= maxCustomZoom;
    let customZoom = validZoom(saved.customZoom) ? saved.customZoom : 100;
    let zoomPercent = 100;
    let lastDpr;
    const defaultOrientation = (name) => name === 'desktop' ? 'landscape' : 'portrait';
    const orientations = Object.fromEntries(presets.map((name) => [
        name, name !== 'desktop' && ['portrait', 'landscape'].includes(saved[`${name}Orientation`])
            ? saved[`${name}Orientation`] : defaultOrientation(name),
    ]));
    const size = () => orientations[device] === defaultOrientation(device) ? sizes[device] : [...sizes[device]].reverse();
    // Width fitting is explicit; Auto always keeps the whole screen visible.
    const widthFirst = () => fit === 'width';
    let scale;
    let animation;
    let panWatch;
    let removeResolutionListener;
    const motion = mainWindow.matchMedia('(prefers-reduced-motion: no-preference)');

    function pixelRatio() {
        const ratio = container.ownerDocument.defaultView.devicePixelRatio;
        return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
    }

    function scaleFor(width, height) {
        if (fit === 'custom') return customZoom / 100 / pixelRatio();
        const widthScale = canvas.clientWidth / width;
        if (widthFirst()) return widthScale;
        const windowScale = Math.min(widthScale, canvas.clientHeight / height);
        // 100% is one physical screen pixel per viewport CSS pixel, not native CSS zoom.
        return fit === 'automatic' ? Math.min(1 / pixelRatio(), windowScale) : windowScale;
    }

    function paint(value, pan) {
        scale = value;
        const [width, height] = size();
        const left = Math.max(0, (canvas.clientWidth - width * scale) / 2);
        const top = Math.max(0, (canvas.clientHeight - height * scale) / 2);
        // Clip the stage's untransformed layout box so it cannot create phantom scroll ranges.
        Object.assign(space.style, {
            width: `${Math.max(canvas.clientWidth, left + width * scale)}px`,
            height: `${Math.max(canvas.clientHeight, top + height * scale)}px`,
        });
        Object.assign(stage.style, {
            left: `${left}px`, top: `${top}px`, transform: `scale(${scale})`,
        });
        const overflow = width * scale > canvas.clientWidth + 0.01 || height * scale > canvas.clientHeight + 0.01;
        const navigable = fit === 'custom' || widthFirst();
        canvas.tabIndex = navigable && overflow ? 0 : -1;
        canvas.scrollLeft = fit === 'custom' ? pan.x * scale : 0;
        canvas.scrollTop = navigable ? pan.y * scale : 0;
        panWatch?.remember();
    }

    function watchCanvasPan(controller) {
        const { signal } = controller;
        let left = canvas.scrollLeft, top = canvas.scrollTop;
        // A resize can clamp the offsets before ResizeObserver runs. Scroll extents can round fractions.
        const clamped = (offset, expected, limit) => offset < expected && expected >= limit && Math.abs(offset - limit) < 1;
        const unchanged = () => {
            if (signal.aborted) return false;
            const x = canvas.scrollLeft, y = canvas.scrollTop;
            if ((x !== left && !clamped(x, left, canvas.scrollWidth - canvas.clientWidth))
                || (y !== top && !clamped(y, top, canvas.scrollHeight - canvas.clientHeight))) controller.abort();
            return !signal.aborted;
        };
        const watch = { unchanged, remember() { left = canvas.scrollLeft; top = canvas.scrollTop; } };
        panWatch = watch;
        // A native scrollbar can move without a DOM pointer or key event.
        canvas.addEventListener('scroll', unchanged, { passive: true, signal });
        signal.addEventListener('abort', () => { if (panWatch === watch) panWatch = undefined; }, { once: true });
        return unchanged;
    }

    function stopAnimation() {
        if (!animation) return;
        const current = animation;
        animation = null;
        current.window.cancelAnimationFrame(current.frame);
        current.resolve?.();
    }

    // Project the visible part of an iframe target into the canvas scrollport.
    function canvasTarget(frame, bounds, { fitTarget = false } = {}) {
        const origin = frame.getBoundingClientRect();
        const box = canvas.getBoundingClientRect();
        const x = origin.left - box.left - canvas.clientLeft;
        const y = origin.top - box.top - canvas.clientTop;
        const left = panDistance(x + bounds.left * scale, x + bounds.right * scale, canvas.clientWidth, fitTarget);
        const top = panDistance(y + bounds.top * scale, y + bounds.bottom * scale, canvas.clientHeight, fitTarget);
        const visibleLeft = Math.max(bounds.left, -x / scale);
        const visibleRight = Math.min(bounds.right, (canvas.clientWidth - x) / scale);
        return {
            visible: !left && !top,
            visibleCenterX: visibleLeft < visibleRight ? (visibleLeft + visibleRight) / 2 : undefined,
            distance: Math.hypot(left, top),
            reveal(behavior = 'instant') {
                if (left || top) canvas.scrollBy({ left, top, behavior });
            },
        };
    }

    function panDistance(start, end, extent, fitTarget) {
        if (end <= 0 || (fitTarget && start < -1 && end < extent)) return Math.max(start, end - extent);
        if (start >= extent || (fitTarget && start > 0 && end > extent + 1)) return Math.min(start, end - extent);
        return 0;
    }

    function canvasWasPanned() {
        return !!animation && (canvas.scrollLeft !== animation.scrollLeft || canvas.scrollTop !== animation.scrollTop);
    }

    function whenSettled() {
        if (!animation) return;
        // Resolve after the final paint or if a layout supersedes it. Either way,
        // nothing from this animation will overwrite the resulting canvas pan.
        const current = animation;
        current.done ??= new Promise((resolve) => { current.resolve = resolve; });
        return current.done;
    }

    function render(animate = false, resetPan = false) {
        // Check for a user pan before writing a new position, not after the camera has moved.
        panWatch?.unchanged();
        stopAnimation();
        const [width, height] = size();
        // Establish geometry even before the panel is measurable, so a loading page
        // never bootstraps its responsive scripts in an unsized iframe.
        Object.assign(stage.style, { width: `${width}px`, height: `${height}px` });
        if (!container.clientWidth || !container.clientHeight) return;
        const dpr = pixelRatio();
        const label = `${deviceLabels[device]} (${width} × ${height}) · `;
        // Fitting cannot exceed the width scale before scrollbars. This bound doesn’t depend on footer height.
        const maxZoom = Math.max(maxCustomZoom, Math.ceil(container.clientWidth / width * dpr * 100));
        const reserve = `${label}${'0'.repeat(String(maxZoom).length)}%`;
        if (dimensions.dataset.reserve !== reserve) dimensions.dataset.reserve = reserve;
        const pan = resetPan ? { x: 0, y: 0 } : {
            x: (canvas.scrollLeft || 0) / (scale || 1), y: (canvas.scrollTop || 0) / (scale || 1),
        };
        canvas.style.overflowX = 'hidden';
        canvas.style.overflowY = 'hidden';
        if (fit === 'custom') {
            // Fixed zoom must never shrink to fit. Reserve both native gutters before
            // painting; adding either scrollbar can make the other axis overflow too.
            const target = scaleFor(width, height);
            for (let pass = 0; pass < 2; pass++) {
                if (width * target > canvas.clientWidth + 0.01) canvas.style.overflowX = 'scroll';
                if (height * target > canvas.clientHeight + 0.01) canvas.style.overflowY = 'scroll';
            }
        } else if (widthFirst()) {
            // Decide from the unobstructed canvas, before its native gutter narrows the
            // available width. This keeps width-first fitting stable at the height limit.
            if (height * scaleFor(width, height) > container.clientHeight) canvas.style.overflowY = 'scroll';
        }
        if (!canvas.clientWidth || !canvas.clientHeight) return;
        const target = scaleFor(width, height);
        const nextZoom = Math.round(target * dpr * 100);
        const changed = nextZoom !== zoomPercent || dpr !== lastDpr;
        zoomPercent = nextZoom;
        lastDpr = dpr;
        const text = `${label}${fit === 'custom' ? customZoom : zoomPercent}%`;
        if (dimensionText.textContent !== text) dimensionText.textContent = text;
        if (changed) onChange();
        const from = scale ?? target;
        if (!animate || !motion.matches || from === target) {
            paint(target, pan);
            return;
        }
        // Animate only the camera, never the iframe's CSS width, height or aspect ratio.
        const current = { window: container.ownerDocument.defaultView, frame: null };
        const started = current.window.performance.now();
        animation = current;
        const paintFrame = (value) => {
            paint(value, pan);
            current.scrollLeft = canvas.scrollLeft;
            current.scrollTop = canvas.scrollTop;
        };
        paintFrame(from);
        const step = (now) => {
            if (animation !== current) return;
            panWatch?.unchanged();
            const progress = Math.min(1, Math.max(0, (now - started) / 200));
            const eased = 1 - (1 - progress) ** 3;
            paintFrame(from + (target - from) * eased);
            if (progress < 1) current.frame = current.window.requestAnimationFrame(step);
            else stopAnimation();
        };
        current.frame = current.window.requestAnimationFrame(step);
    }

    function layout() { render(); }

    function updatePixelRatio() {
        removeResolutionListener?.();
        const query = container.ownerDocument.defaultView.matchMedia(`(resolution: ${pixelRatio()}dppx)`);
        query.addEventListener('change', updatePixelRatio);
        removeResolutionListener = () => query.removeEventListener('change', updatePixelRatio);
        layout();
    }

    let observer = new mainWindow.ResizeObserver(layout);
    observer.observe(container);
    motion.addEventListener('change', layout);
    mainWindow.addEventListener('resize', updatePixelRatio);
    updatePixelRatio();

    return {
        get device() { return device; },
        get fit() { return fit; },
        get customZoom() { return customZoom; },
        get zoomPercent() { return fit === 'custom' ? customZoom : zoomPercent; },
        get dpr() { return pixelRatio(); },
        get orientation() { return orientations[device]; },
        canvasTarget,
        watchCanvasPan,
        canvasWasPanned,
        whenSettled,
        finishMotion() { if (animation) layout(); },
        select(name, { animate = false, keepPan = false } = {}) {
            if (!presets.includes(name)) return;
            const changed = device !== name;
            device = name;
            if (changed) render(animate, !keepPan);
            else if (!animation) layout();
        },
        rotate({ animate = false, keepPan = false } = {}) {
            if (device === 'desktop') return;
            orientations[device] = orientations[device] === 'portrait' ? 'landscape' : 'portrait';
            render(animate, !keepPan);
        },
        setFit(value) {
            if (!fits.includes(value) || fit === value) return;
            fit = value;
            render(false, true);
        },
        setZoom(value) {
            if (!validZoom(value) || (fit === 'custom' && customZoom === value)) return;
            const changedMode = fit !== 'custom';
            customZoom = value;
            fit = 'custom';
            render(false, changedMode);
        },
        layout,
        beforeMove() {
            stopAnimation();
            observer.disconnect();
            removeResolutionListener?.();
            container.ownerDocument.defaultView.removeEventListener('resize', updatePixelRatio);
        },
        afterMove() {
            observer = new container.ownerDocument.defaultView.ResizeObserver(layout);
            observer.observe(container);
            container.ownerDocument.defaultView.addEventListener('resize', updatePixelRatio);
            updatePixelRatio();
        },
    };
}
