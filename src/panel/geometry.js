// Preferred window geometry only. Viewport fitting is temporary and never rewrites saved dimensions.
export function createPanelGeometry(saved, area, position = 'right', classicSidebar = () => null) {
    const validLayout = saved && !Array.isArray(saved) && saved.bounds
        && ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(saved.bounds[key]))
        && saved.bounds.width > 0 && saved.bounds.height > 0
        && [null, 'left', 'center', 'right', 'drawer'].includes(saved.dock) && typeof saved.expanded === 'boolean'
        && (saved.anchor === undefined || ['left', 'center', 'right'].includes(saved.anchor));
    let expanded = validLayout ? saved.expanded : false;
    // 480 × 300 canvas plus the 44px header and 49px footer.
    const defaultSize = { width: 480, height: 393 };
    // Match WordPress admin's two-column #postbox-container-1, not the open panel's minimum.
    const collapsedWidth = 280;
    const bounds = validLayout ? { ...saved.bounds } : { x: 0, y: 0, ...defaultSize };
    let dock = validLayout ? saved.dock : position;
    // Keep the same collapse/resize corner when dragging away from a dock. Older layouts default to the right.
    let anchor = (dock !== 'drawer' && dock) || (validLayout && saved.anchor) || 'right';
    let drawerHeight = validLayout && Number.isFinite(saved.drawerHeight) && saved.drawerHeight > 0 ? saved.drawerHeight : null;
    function anchorFactor() {
        if (anchor === 'left') return 0;
        if (anchor === 'center') return 0.5;
        return 1;
    }

    function fit(next, available = area(!dock), minimumWidth = 320, minimumHeight = 220) {
        next.width = Math.min(available.width, Math.max(Math.min(minimumWidth, available.width), next.width));
        next.height = Math.min(available.height, Math.max(Math.min(minimumHeight, available.height), next.height));
        next.x = Math.max(available.left, Math.min(available.right - next.width, next.x));
        next.y = Math.max(available.top, Math.min(available.bottom - next.height, next.y));
        return next;
    }

    function dockedRect(rect, available, side = dock) {
        if (!side) return rect;
        if (side === 'left') {
            rect.x = available.left;
        } else if (side === 'center') {
            rect.x = available.left + (available.width - rect.width) / 2;
        } else {
            rect.x = available.right - rect.width;
        }
        rect.y = available.bottom - rect.height;
        return rect;
    }

    // A settled preview needs space for the title, device controls and some content.
    // While dragging, the handle can move continuously down to the header alone.
    const minimumDrawer = 112;
    function drawerSize(requested, available, minimum = minimumDrawer) {
        const maximum = Math.min(available.height, Math.max(220, available.height - 140));
        const height = Math.min(maximum, Math.max(minimum, requested));
        // Like Gutenberg's Meta Boxes separator, report the usable range, not the browser height.
        const percent = maximum > 32 ? Math.round((height - 32) * 100 / (maximum - 32)) : 0;
        return { height, percent };
    }

    function compactRect(collapsed = false, side = dock) {
        if (side === 'drawer') {
            const available = area('drawer');
            const initial = Math.max(220, Math.round(available.height * (available.drawerRatio ?? 0.5)));
            const size = collapsed ? { height: 32, percent: 0 } : drawerSize(drawerHeight ?? initial, available);
            return { x: available.left, y: available.bottom - size.height, width: available.width, ...size };
        }
        if (collapsed) return collapsedRect(side || anchor);
        const available = area(!side, true);
        return dockedRect(fit({ ...bounds }, available), available, side);
    }

    function collapsedRect(side, sidebar = classicSidebar()) {
        const available = area(false, true);
        const width = Math.min(sidebar?.width ?? collapsedWidth, available.width);
        const rect = dockedRect({ width, height: 44 }, available, side);
        if (sidebar && side !== 'center') {
            const edge = sidebar.left < available.left + available.width / 2 ? 'left' : 'right';
            if (side === edge) rect.x = Math.max(0, Math.min(sidebar.left, area(true).right - width));
        }
        return rect;
    }

    // Preview a drop without touching the preferred window until the gesture commits.
    function collapsedDrop(x, y, ratio, dx, dy) {
        const available = area(true);
        const sidebar = classicSidebar();
        const width = Math.min(sidebar?.width ?? collapsedWidth, available.width);
        const bar = fit({ x: x - width * ratio, y: y - 22, width, height: 44 }, available, 1, 1);
        // A compact bar already touches bottom. Require a downward pull rather than
        // edge proximity, with less travel needed when grabbed near the bottom.
        if (dock !== 'drawer' && dy > Math.abs(dx) && (dy >= 12 || y >= available.bottom - 2)) {
            return { bar, side: 'drawer', target: compactRect(true, 'drawer') };
        }
        if (dy > -42) {
            const side = bottomTarget(bar);
            return { bar, side, target: collapsedRect(side, sidebar) };
        }
        const target = fit({ ...bounds }, available);
        target.x = x - target.width * ratio;
        // A short upward pull should visibly detach rather than sit flush like a docked window.
        target.y = Math.min(y - 22, available.bottom - target.height - 16);
        return { bar, side: null, target: fit(target, available) };
    }

    function detach(rect) {
        dock = null;
        expanded = false;
        bounds.x = rect.x;
        bounds.y = rect.y;
    }

    // Snap to the closest preset by panel position, regardless of where the header was grabbed.
    function bottomTarget(rect) {
        const available = area(false, true);
        const travel = available.width - rect.width;
        if (travel <= 0) return anchor;
        const fraction = (rect.x - available.left) / travel;
        if (fraction < 0.25) return 'left';
        return fraction > 0.75 ? 'right' : 'center';
    }

    function launcherRect(size) {
        // Fit the visible launcher, not its hidden panel. Keep their preferred corner shared even
        // when opening the larger panel temporarily fits it away from that corner.
        const available = area(!dock);
        return dockedRect(fit({
            ...size,
            x: bounds.x + (bounds.width - size.width) * anchorFactor(),
            y: bounds.y + bounds.height - size.height,
        }, available, 1, 1), available, dock && anchor);
    }

    function dockTo(side = 'right', resetSize = false) {
        if (resetSize) {
            Object.assign(bounds, defaultSize);
            drawerHeight = null;
        }
        expanded = false;
        dock = side;
        if (side !== 'drawer') anchor = side;
    }

    // Docked edges that cannot move must not advertise a resize cursor or eat pointer input.
    function usableEdge(edge) {
        if (dock === 'drawer') return edge === 'n';
        return !dock || (!edge.includes('s') && !(dock === 'left' && edge.includes('w'))
            && !(dock === 'right' && edge.includes('e')));
    }

    function resizeFactor(edge) {
        if (anchor === 'center') return 0.5;
        return edge.includes('w') ? 1 : 0;
    }

    function availableWidth(available, pinX, factor) {
        if (factor === 0) return available.right - pinX;
        if (factor === 1) return pinX - available.left;
        return 2 * Math.min(pinX - available.left, available.right - pinX);
    }

    // Physical edges are independent of text direction. Center anchoring grows symmetrically.
    function resizeBounds(start, edge, dx, dy) {
        const available = area(!dock, true);
        const horizontal = edge.includes('e') || edge.includes('w');
        const vertical = edge.includes('n') || edge.includes('s');
        const factor = resizeFactor(edge);
        const pinX = start.x + start.width * factor;
        const fromTop = edge.includes('n');
        const pinY = start.y + (fromTop ? start.height : 0);
        const maxWidth = availableWidth(available, pinX, factor);
        const maxHeight = fromTop ? pinY - available.top : available.bottom - pinY;
        const widthDelta = (edge.includes('w') ? -dx : dx) * (factor === 0.5 ? 2 : 1);
        const width = Math.max(Math.min(320, maxWidth), Math.min(maxWidth, start.width + widthDelta));
        const height = Math.max(Math.min(220, maxHeight), Math.min(maxHeight, start.height + (fromTop ? -dy : dy)));
        // A viewport change during the gesture can move the original pin outside the usable area.
        const widthChanged = horizontal && dx !== 0 && maxWidth > 0 && width !== start.width;
        const heightChanged = vertical && dy !== 0 && maxHeight > 0 && height !== start.height;
        const y = fromTop ? pinY - height : pinY;
        // Untouched axes retain preferred coordinates too, not their temporary viewport fit.
        return {
            x: widthChanged ? pinX - width * factor : start.preferredBounds.x,
            y: heightChanged ? y : start.preferredBounds.y,
            width: widthChanged ? width : start.preferredBounds.width,
            height: heightChanged ? height : start.preferredBounds.height,
        };
    }

    function moveBounds(start, dx, dy, launcher = false, pointer) {
        const available = area(true);
        const next = { ...start, x: start.x + dx, y: start.y + dy };
        if (start.drawer && !launcher) {
            next.width = bounds.width;
            next.height = bounds.height;
            next.x += (start.width - bounds.width) * start.grab;
        }
        const rect = fit(next, available, launcher ? 1 : 320, launcher ? 1 : 220);
        // Moving never turns temporary viewport fitting into a new preferred size.
        bounds.x = rect.x + (launcher ? (rect.width - bounds.width) * anchorFactor() : 0);
        bounds.y = rect.y + (launcher ? rect.height - bounds.height : 0);
        dock = null;
        if (launcher || !pointer || available.bottom - rect.y - rect.height > 12) return null;
        // Once the window hits bottom, keep the upper three quarters for compact
        // docks. The last quarter and any overshoot onto Meta Boxes span the editor.
        const { clientX: x, clientY: y } = pointer;
        const drawer = area('drawer');
        if (x >= drawer.left && x <= drawer.right && y >= drawer.bottom - rect.height / 4) return 'drawer';
        return bottomTarget(rect);
    }

    return {
        area,
        compactRect,
        launcherRect,
        usableEdge,
        get anchor() { return anchor; },
        get anchorFactor() { return anchorFactor(); },
        get dock() { return dock; },
        get expanded() { return expanded; },
        get layout() { return { bounds: { ...bounds }, dock, anchor, expanded, ...(drawerHeight && { drawerHeight }) }; },
        toggleExpanded() { expanded = !expanded; },
        dockTo,
        collapsedDrop,
        detach,
        restore(layout) {
            Object.assign(bounds, layout.bounds);
            dock = layout.dock;
            drawerHeight = layout.drawerHeight;
        },
        dragDrawer(start, dy) {
            const available = area('drawer');
            const { height, percent } = drawerSize(start.height - dy, available, 32);
            // Keep the last open size when dragging all the way down, just like the chevron.
            const collapse = height < minimumDrawer;
            drawerHeight = collapse || !dy ? start.layout.drawerHeight : height;
            return { height, top: available.bottom - height, collapse, percent };
        },
        resize(start, edge, dx, dy) {
            if (dock === 'drawer') {
                if (edge === 'n' && dy) drawerHeight = drawerSize(start.height - dy, area('drawer')).height;
                return;
            }
            Object.assign(bounds, resizeBounds(start, edge, dx, dy));
        },
        move: moveBounds,
    };
}
