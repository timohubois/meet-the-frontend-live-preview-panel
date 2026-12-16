import { select, dispatch } from '@wordpress/data';
import { store as preferencesStore } from '@wordpress/preferences';
import { createPreviewControls, createPreviewLauncher } from './controls.js';
import { createPreviewViewport } from './viewport.js';
import { createPanelGeometry } from './geometry.js';

const scope = 'meet-the-frontend-live-preview-panel';

export function shouldOpenPreviewPanel(preferences = select(preferencesStore)) {
    return preferences.get(scope, 'rememberVisibility') === false || preferences.get(scope, 'panelOpen') !== false;
}

// Bind the PHP-rendered panel. Never capture fields, fetch previews, acquire locks or control native saves.
export function createPreviewPanel(strings, {
    postTitle = '', publicRedirect, inlineLauncher, nativeLauncher,
    onOpen, onClose, onRefresh, onRetry, beforeMove, afterMove, beforeViewportChange, onGeometryBusy,
}) {
    const mainWindow = window;
    const mainDocument = document;
    const preferences = select(preferencesStore);
    const preferenceActions = dispatch(preferencesStore);
    // The old 'window' fit was capped at 100%. A new key distinguishes it from
    // the now-uncapped Fit to window without changing saved users' viewing behavior.
    const defaultFit = preferences.get(scope, 'fit') === 'width' ? 'width' : 'automatic';
    preferenceActions.setDefaults(scope, {
        rememberVisibility: true, rememberPosition: true, panelOpen: true, scrollToChanges: true, viewport: 'desktop',
        fitMode: defaultFit, customZoom: 100, tabletOrientation: 'portrait', mobileOrientation: 'portrait',
    });
    const floatingLauncherAvailable = () => !inlineLauncher && (!nativeLauncher || nativeLauncher.fallbackMedia.matches);
    let rememberVisibility = preferences.get(scope, 'rememberVisibility') !== false;
    let rememberPosition = preferences.get(scope, 'rememberPosition') !== false;
    let followChanges = preferences.get(scope, 'scrollToChanges') !== false;
    const launcherContainer = inlineLauncher?.parentElement ?? mainDocument.getElementById('mtflpp-toggle');
    const panel = mainDocument.getElementById('mtflpp-panel');
    if (!launcherContainer || !panel) throw new Error('Preview panel markup is missing.');
    const launcher = inlineLauncher || createPreviewLauncher(launcherContainer);

    const move = panel.querySelector('.mtflpp-move-control');
    const resize = panel.querySelector('.mtflpp-resize');
    const resizeHelp = panel.querySelector('.mtflpp-resize-help');
    const windowHelp = resizeHelp?.textContent;
    const resizeEdges = panel.querySelectorAll('[data-resize-edge]');
    const header = panel.querySelector('.mtflpp-header');
    const caption = panel.querySelector('.mtflpp-caption');
    const viewport = panel.querySelector('.mtflpp-viewport');
    const canvas = panel.querySelector('.mtflpp-canvas');
    const stage = panel.querySelector('.mtflpp-stage');
    const empty = panel.querySelector('.mtflpp-empty');
    const devicebar = panel.querySelector('.mtflpp-devicebar');
    const dimensions = panel.querySelector('.mtflpp-dimensions');
    const feedback = panel.querySelector('.mtflpp-feedback');
    const status = panel.querySelector('[role="status"]');
    let controls;
    const responsiveViewport = createPreviewViewport(viewport, stage, dimensions, {
        device: preferences.get(scope, 'viewport'), fit: preferences.get(scope, 'fitMode') ?? defaultFit,
        customZoom: preferences.get(scope, 'customZoom'),
        tabletOrientation: preferences.get(scope, 'tabletOrientation'), mobileOrientation: preferences.get(scope, 'mobileOrientation'),
    }, () => syncControls(), strings);

    const editorWrap = mainDocument.querySelector('#wpbody-content > .wrap');
    const classicContent = mainDocument.querySelector('body:is(.post-php, .post-new-php, .revision-php, .term-php):not(.block-editor-page) #wpcontent');
    const adminBar = mainDocument.getElementById('wpadminbar');
    let editorContent;
    let metaBoxes;
    let editorBlocked = false;
    function area(free = false, dockedPanel = false) {
        // Fixed coordinates use the layout viewport, excluding any scrollbar. Read the editor's
        // outer gutter rather than duplicating WordPress's responsive LTR/RTL spacing rules.
        const width = Math.max(1, mainDocument.documentElement.clientWidth);
        const height = Math.max(1, mainDocument.documentElement.clientHeight);
        // RTL scrollbars can shift the fixed-position viewport's physical origin.
        const origin = mainDocument.documentElement.getBoundingClientRect().left + mainWindow.scrollX;
        const wrap = !free && editorWrap?.getBoundingClientRect();
        const gutter = wrap ? Math.max(0, mainWindow.getComputedStyle(editorWrap).direction === 'rtl'
            ? wrap.left - origin : origin + width - wrap.right) : 20;
        // Gutenberg owns its sidebar, footer and resizable Meta Boxes pane. Never resize them.
        const content = editorContent?.getBoundingClientRect();
        const editor = content?.width && content.height ? content : null;
        // The Classic admin menu can fold, move to the right in RTL, or overlay the page on mobile.
        const classic = free === 'drawer' && classicContent?.getBoundingClientRect();
        const region = classic || editor;
        const meta = metaBoxes?.getBoundingClientRect();
        const low = Math.max(0, editor?.top || 0, adminBar?.getBoundingClientRect().bottom || 0);
        // Gutenberg paints the Meta Boxes divider 1px above the pane (a negative drop shadow).
        // A sudden resize can momentarily push the bottom-anchored pane past the canvas.
        // Measure its full height before reserving space for the drawer again.
        const bottomEdge = Math.min(height, editor?.bottom ?? height);
        const high = meta?.height ? Math.min(meta.top, bottomEdge - meta.height) - 1 : bottomEdge;
        const start = Math.max(0, (region?.left ?? origin) - origin);
        const end = Math.min(width, (region?.right ?? origin + width) - origin);
        const horizontalGap = editor ? 16 : gutter;
        const gap = free ? 0 : horizontalGap;
        const inset = Math.min(gap, Math.max(0, end - start - 1) / 2);
        // Gutenberg paints each sidebar divider 1px inside the canvas.
        const left = start + (free && editor && start > 0 ? 1 : inset);
        const right = Math.max(left + 1, end - (free && editor && end < width ? 1 : inset));
        const top = Math.min(low + gap, high - 1);
        const bottom = dockedPanel ? high : high - Math.min(gap, high - top - 1);
        return { left, top, right, bottom, width: right - left, height: bottom - top, drawerRatio: classic ? 0.4 : 0.5 };
    }

    let visible = shouldOpenPreviewPanel(preferences);
    let suspended = false;
    let pipWindow;
    const savedLayout = preferences.get(scope, 'layout');
    // Older layouts retain their last preset in the dock or, after dragging, the shared anchor.
    const savedPosition = preferences.get(scope, 'position') ?? savedLayout?.dock ?? savedLayout?.anchor;
    let position = ['left', 'center', 'right', 'drawer'].includes(savedPosition) ? savedPosition : 'right';
    // At the two-column breakpoint #poststuff can extend past the editor's normal gutter.
    // Once WordPress stacks the Publish box below the editor it is no longer a sidebar.
    function classicSidebar() {
        const sidebar = mainDocument.querySelector('#post-body.columns-2 #postbox-container-1')?.getBoundingClientRect();
        if (!sidebar?.width || sidebar.width >= editorWrap?.getBoundingClientRect().width) return null;
        return sidebar;
    }
    const geometry = createPanelGeometry(rememberPosition ? savedLayout : undefined, area, position, classicSidebar);
    const { compactRect, usableEdge } = geometry;
    let takeOverAction = false;
    let windowNotice = '';
    let checkedPublicRedirect = false;
    let publicRedirectDestination;
    let current = {
        text: strings.loading, state: 'loading', hasPreview: false, canRetry: false, reason: '',
    };
    let launcherDragClick = false;
    let finishDrag;
    let geometryPaint;
    // The sheet is a temporary presentation, independent of saved floating geometry.
    const narrow = mainWindow.matchMedia('(max-width: 600px), (pointer: coarse) and (not (any-pointer: fine))');
    const visual = mainWindow.visualViewport;
    const isSheet = () => narrow.matches && !pipWindow && mainDocument.fullscreenElement !== panel;
    const savedSheet = rememberPosition && preferences.get(scope, 'sheetState');
    let sheetState = ['collapsed', 'expanded'].includes(savedSheet) ? savedSheet : 'open';
    let dockCollapsed = rememberPosition && !geometry.expanded && preferences.get(scope, 'collapsed') === true;
    let tightEditor = false;
    let temporaryCollapse = false;
    let keyboardOpen = false;
    let keyboardCollapse = false;
    const collapsedBar = () => temporaryCollapse || (isSheet() ? keyboardCollapse || sheetState === 'collapsed' : dockCollapsed);
    let collapsedDragClick = false;
    let swipe;

    function setTitle(value) {
        // Plain text, not an editor field or a full-width focus/drag button.
        const title = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
        caption.title = title ? `${strings.preview} — ${title}` : strings.title;
        caption.textContent = isSheet() || (collapsedBar() && !pipWindow) ? strings.title : caption.title;
        if (pipWindow) pipWindow.document.title = caption.textContent;
    }
    setTitle(postTitle);

    function nativeProgress() {
        return current.text === strings.saving || current.text === strings.nativePreview;
    }

    function presentation() {
        const { text, state, hasPreview, reason } = current;
        if (state === 'handover') return { heading: text, description: strings.tabEdits };
        if (state === 'conflict') {
            const description = {
                'other-tab': strings.tabEdits,
                'handed-off': strings.handedOffHelp,
                busy: strings.takeoverTimeoutHelp,
                manual: strings.closeOtherHelp,
                'stale-tab': canReloadTab() ? '' : strings.staleTabHelp,
            }[reason] || '';
            return { heading: text, description };
        }
        if (state === 'input-wait') return { heading: strings.waitingForEditor, description: '' };
        if (state === 'paused') {
            return { heading: reason === 'post-locked' ? strings.postLockedTitle : strings.pausedTitle, description: text };
        }
        if (state === 'error') return errorPresentation();
        if (!hasPreview && !nativeProgress()) return { heading: strings.loading, description: strings.preparing };
        return { heading: text, description: '' };
    }

    function errorPresentation() {
        const { text, hasPreview, canRetry, reason } = current;
        if (reason === 'origin-mismatch') {
            return {
                heading: strings.originMismatchTitle,
                description: hasPreview ? `${text} ${strings.previousPreview}` : text,
            };
        }
        if (reason === 'unavailable' || reason === 'browser') {
            const heading = reason === 'unavailable' ? strings.unavailableTitle : strings.browserTitle;
            return { heading, description: text };
        }
        if (reason === 'reload') {
            return { heading: hasPreview ? strings.stopped : strings.couldNotStart, description: strings.reloadEditor };
        }
        if (reason === 'reload-before-save') return { heading: text, description: strings.nativePreviewAcfReload };
        if (reason === 'unconfirmed') return { heading: strings.pausedTitle, description: `${text} ${strings.reloadEditor}` };
        if (hasPreview) {
            return {
                heading: canRetry || text === strings.failed ? strings.refreshFailed : text,
                description: strings.previousPreview,
            };
        }
        if (canRetry) return { heading: strings.failed, description: strings.failedHelp };
        return { heading: strings.failed, description: text === strings.failed ? '' : text };
    }

    function restoreFocus(focused, wasInside) {
        if (!focused || !wasInside) return;
        if (panel.contains(focused) && !focused.closest('[hidden]') && !focused.disabled
            && (current.hasPreview || !canvas.contains(focused))) return;
        controls.focus(empty.hidden ? 'actions' : 'empty-title');
    }

    function canReloadTab() {
        return current.reason === 'stale-tab' && current.canRetry;
    }

    function retryLabel() {
        if (canReloadTab()) return strings.reloadTakeover;
        if (current.reason === 'manual') return strings.startPreview;
        if (!takeOverAction) return strings.retry;
        return current.state === 'handover' ? strings.takingOver : strings.takeOver;
    }

    function noticeSeverity(problem) {
        if (!problem || ['handover', 'paused'].includes(current.state)) return 'info';
        return current.state === 'error' && !current.canRetry ? 'error' : 'warning';
    }

    function redirectMessage() {
        if (current.redirectDestination) return `${strings.redirected} ${current.redirectDestination}`;
        if (current.hasHtmlPreview && publicRedirectDestination) {
            return `${strings.publicRedirected} ${publicRedirectDestination}`;
        }
        return '';
    }

    async function checkPublicRedirect() {
        if (!publicRedirect || checkedPublicRedirect) return;
        checkedPublicRedirect = true;
        try {
            const endpoint = new URL(publicRedirect.endpoint);
            if (endpoint.origin !== mainWindow.location.origin) return;
            const response = await mainWindow.fetch(endpoint, {
                credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers: { 'X-WP-Nonce': publicRedirect.nonce },
            });
            if (!response.ok) return;
            const { destination } = await response.json();
            if (typeof destination !== 'string' || !destination) return;
            publicRedirectDestination = destination;
            if (!visible) return;
            syncControls();
            if (current.state === 'ready' && current.hasHtmlPreview && !current.redirectDestination && !windowNotice) {
                status.textContent = redirectMessage();
            }
        } catch { /* Public routing is advisory; unavailable checks don't affect the preview. */ }
    }

    function feedbackState() {
        const { state, hasPreview, canRetry, reason } = current;
        const problem = hasPreview && ['error', 'conflict', 'handover', 'paused'].includes(state);
        const redirect = hasPreview && !problem && !windowNotice ? redirectMessage() : '';
        feedback.hidden = !problem && !windowNotice && !redirect;
        feedback.tabIndex = feedback.hidden ? -1 : 0;
        panel.dataset.hasFeedback = String(!feedback.hidden);
        if (feedback.hidden) return null;
        if (redirect) return { heading: redirect, status: 'info', dismissible: false };
        const { heading, description } = presentation();
        return {
            heading: problem ? heading : windowNotice,
            description: problem ? description : strings.windowNoticeHelp,
            status: noticeSeverity(problem),
            dismissible: !problem,
            retry: problem && (takeOverAction || (canRetry && ['error', 'conflict'].includes(state))),
            close: problem && state === 'error' && !canRetry && !['reload', 'reload-before-save', 'unconfirmed'].includes(reason),
            disabled: state === 'handover',
            action: retryLabel(),
        };
    }

    // A failed window operation must not change preview ownership, readiness or refresh controls.
    function showWindowNotice(text) {
        if (!(current.hasPreview && ['error', 'conflict', 'handover', 'paused'].includes(current.state))) {
            windowNotice = text;
            syncControls();
        }
        status.textContent = `${text} ${strings.windowNoticeHelp}`;
    }

    function clearWindowNotice() {
        windowNotice = '';
        syncControls();
    }

    function report(text, state = 'loading', {
        canTakeOver = false, hasPreview = false, hasHtmlPreview = false, redirectDestination,
        canRefresh = false, canRetry = true, reason = '',
    } = {}) {
        const focused = panel.ownerDocument.activeElement;
        const wasInside = panel.contains(focused);
        const resetEmptyScroll = !hasPreview && (current.state !== state || current.text !== text || current.reason !== reason);
        const previewChanged = current.hasPreview !== hasPreview;
        current = { text, state, canTakeOver, hasPreview, hasHtmlPreview, redirectDestination, canRefresh, canRetry, reason };
        if (['error', 'conflict', 'handover', 'paused'].includes(state)) windowNotice = '';
        panel.dataset.state = state;
        panel.dataset.hasPreview = String(hasPreview);
        takeOverAction = canTakeOver && ['conflict', 'handover'].includes(state);
        empty.hidden = hasPreview;
        devicebar.hidden = !hasPreview;
        const { heading, description } = presentation();
        if (resetEmptyScroll) empty.scrollTop = 0;
        const redirect = state === 'ready' && !windowNotice ? redirectMessage() : '';
        // Placeholder announces its instructions; the live region supplies the heading without repeating them.
        const announcement = hasPreview ? [heading, description, redirect].filter(Boolean).join(' ') : heading;
        if (status.textContent !== announcement) status.textContent = announcement;
        syncControls();
        if (previewChanged) responsiveViewport.layout();
        restoreFocus(focused, wasInside);
        if (visible && state === 'ready' && hasHtmlPreview && !redirectDestination) checkPublicRedirect();
    }

    function toggleFollow() {
        followChanges = !followChanges;
        preferenceActions.set(scope, 'scrollToChanges', followChanges);
        syncControls();
        // Seed the baseline now, not with the next edit; existing loads/recovery retain their refresh gate.
        if (followChanges && current.canRefresh) onRefresh(false);
    }

    function rememberPanelVisibility(value) {
        if (rememberVisibility && preferences.get(scope, 'panelOpen') !== value) {
            preferenceActions.set(scope, 'panelOpen', value);
        }
    }

    function toggleRememberVisibility() {
        rememberVisibility = !rememberVisibility;
        preferenceActions.set(scope, 'rememberVisibility', rememberVisibility);
        // Re-enabling adopts the current panel, rather than an older hidden state.
        if (rememberVisibility) rememberPanelVisibility(visible);
        syncControls();
    }

    function rememberLayout() {
        if (rememberPosition) preferenceActions.set(scope, 'layout', geometry.layout);
    }

    function rememberPresentation() {
        if (!rememberPosition) return;
        if (isSheet()) {
            if ((preferences.get(scope, 'sheetState') ?? 'open') !== sheetState) preferenceActions.set(scope, 'sheetState', sheetState);
        } else if ((preferences.get(scope, 'collapsed') === true) !== dockCollapsed) {
            preferenceActions.set(scope, 'collapsed', dockCollapsed);
        }
    }

    function toggleRememberPosition() {
        rememberPosition = !rememberPosition;
        preferenceActions.set(scope, 'rememberPosition', rememberPosition);
        if (rememberPosition) {
            rememberLayout();
            rememberPresentation();
        } else {
            // Keep the chosen preset, including one inherited from an older layout, but discard custom geometry.
            preferenceActions.set(scope, 'position', position);
            preferenceActions.set(scope, 'layout', undefined);
            preferenceActions.set(scope, 'collapsed', undefined);
            preferenceActions.set(scope, 'sheetState', undefined);
        }
        syncControls();
    }

    function launcherRect() {
        // Initial markup and a just-closed panel still hide the launcher. Measure its real label
        // and CSS size synchronously before revealing it at the fitted position.
        const hidden = launcherContainer.hidden;
        launcherContainer.hidden = false;
        launcherContainer.style.maxWidth = `${area(!geometry.dock).width}px`;
        const size = { width: launcherContainer.offsetWidth, height: launcherContainer.offsetHeight };
        launcherContainer.hidden = hidden;
        return geometry.launcherRect(size);
    }

    function setSheet(state) {
        controls.closeMenu();
        keyboardCollapse = false;
        temporaryCollapse = false;
        sheetState = state;
        rememberPresentation();
        draw();
        syncControls();
    }

    function toggleCollapse() {
        if (temporaryCollapse || keyboardCollapse) {
            temporaryCollapse = false;
            keyboardCollapse = false;
            draw();
            syncControls();
            return;
        }
        if (isSheet()) {
            setSheet(sheetState === 'collapsed' ? 'open' : 'collapsed');
            return;
        }
        controls.closeMenu();
        if (geometry.expanded) {
            geometry.toggleExpanded();
            rememberLayout();
        }
        dockCollapsed = !dockCollapsed;
        rememberPresentation();
        draw();
        syncControls();
    }

    function drawSheet() {
        const { clientHeight, clientWidth } = mainDocument.documentElement;
        const height = visual?.height ?? clientHeight;
        const region = area('drawer');
        const bottom = Math.min(region.bottom, (visual?.offsetTop ?? 0) + height);
        const expanded = sheetState === 'expanded';
        const available = bottom - Math.max(region.top, visual?.offsetTop ?? 0);
        const size = Math.max(0, expanded ? available : Math.min(available, Math.max(220, Math.round(height * region.drawerRatio))));
        Object.assign(panel.style, {
            left: `${region.left}px`, width: `${Math.min(clientWidth, region.width)}px`, top: `${bottom}px`,
            height: collapsedBar() ? 'auto' : `${size}px`, transform: 'translateY(-100%)',
        });
    }

    function draw() {
        if (pipWindow || (editorBlocked && mainDocument.fullscreenElement !== panel)) return;
        if (!visible && floatingLauncherAvailable()) {
            const rect = launcherRect();
            const factor = geometry.anchorFactor;
            Object.assign(launcherContainer.style, {
                left: `${rect.x + rect.width * factor}px`, top: `${rect.y + rect.height}px`,
                transform: `translate(${-100 * factor}%, -100%)`,
            });
        }
        if (isSheet()) {
            drawSheet();
            return;
        }
        let rect = compactRect(collapsedBar());
        panel.dataset.anchor = geometry.anchor;
        if (geometry.expanded && !temporaryCollapse) {
            const available = area();
            rect = { x: available.left, y: available.top, width: available.width, height: available.height };
        }
        if (rect.percent !== undefined) resize.setAttribute('aria-valuenow', rect.percent);
        Object.assign(panel.style, {
            left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px`, transform: '',
        });
    }

    function selectDock(side, resetSize) {
        temporaryCollapse = false;
        dockCollapsed = false;
        geometry.dockTo(side, resetSize);
        position = side;
        preferenceActions.set(scope, 'position', position);
    }

    function dockWindow(side, resetSize = false) {
        selectDock(side, resetSize);
        if (resetSize && isSheet()) sheetState = 'open';
        rememberPresentation();
        draw();
        rememberLayout();
        syncControls();
    }

    function supportsPip() {
        return typeof mainWindow.documentPictureInPicture?.requestWindow === 'function';
    }

    function modeLabel(fullscreen, expanded) {
        if (fullscreen) return strings.exitFullscreen;
        return expanded ? strings.compact : strings.expand;
    }

    function syncControls() {
        if (!controls) return;
        const full = panel.ownerDocument.fullscreenElement === panel;
        const inPage = !pipWindow && !full;
        const sheet = isSheet();
        const expanded = !collapsedBar() && (sheet ? sheetState === 'expanded' : geometry.expanded);
        const docked = inPage && !sheet && !expanded && !!geometry.dock;
        const collapsed = inPage && collapsedBar();
        const captionText = sheet || collapsed ? strings.title : caption.title;
        if (caption.textContent !== captionText) caption.textContent = captionText;
        const movable = inPage && !sheet && !expanded && !collapsed;
        const drawer = sheet || (docked && geometry.dock === 'drawer');
        panel.classList.toggle('mtflpp-docked', docked);
        panel.classList.toggle('mtflpp-sheet', sheet);
        panel.classList.toggle('mtflpp-drawer', drawer);
        panel.classList.toggle('mtflpp-collapsed', collapsed);
        viewport.inert = collapsed;
        panel.classList.toggle('mtflpp-expanded', expanded);
        const separator = drawer && !sheet;
        resize.hidden = !movable && !(collapsed && separator);
        if (separator) {
            resize.setAttribute('role', 'separator');
            resize.setAttribute('aria-controls', 'mtflpp-panel');
        } else {
            resize.removeAttribute('role');
            resize.removeAttribute('aria-controls');
            resize.removeAttribute('aria-valuenow');
        }
        const help = separator ? strings.resizeDrawerHelp : windowHelp;
        if (resizeHelp && resizeHelp.textContent !== help) resizeHelp.textContent = help;
        for (const edge of resizeEdges) edge.hidden = !movable || !usableEdge(edge.dataset.resizeEdge);
        const retry = takeOverAction || (current.canRetry && ['error', 'conflict'].includes(current.state));
        const loadingPreview = ['stale', 'loading'].includes(current.state) && !nativeProgress();
        let loadingCopy;
        if (current.state === 'input-wait') loadingCopy = 'editor';
        else if (loadingPreview) loadingCopy = 'preview';
        controls.update({
            inPage, inPip: !!pipWindow, sheet, drawer, docked, collapsed, movable, dock: geometry.dock,
            rememberVisibility, rememberPosition, followChanges, device: responsiveViewport.device,
            busy: loadingPreview || (current.state === 'handover' && !current.hasPreview),
            empty: current.hasPreview ? null : {
                ...presentation(), loadingCopy,
                retry, disabled: current.state === 'handover', close: current.state === 'error' && !retry,
                action: retryLabel(),
            },
            notice: feedbackState(),
            fit: responsiveViewport.fit, orientation: responsiveViewport.orientation,
            customZoom: responsiveViewport.customZoom, zoomPercent: responsiveViewport.zoomPercent, dpr: responsiveViewport.dpr,
            canRefresh: current.canRefresh, hasPreview: current.hasPreview,
            canPip: inPage && supportsPip(),
            canFullscreen: inPage && !!mainDocument.fullscreenEnabled,
            mode: full || expanded ? 'compact' : 'expand',
            modeLabel: modeLabel(full, expanded),
        });
    }

    function toggleMode() {
        controls.closeMenu();
        if (pipWindow) {
            pipWindow.close();
            return;
        }
        if (mainDocument.fullscreenElement === panel) {
            mainDocument.exitFullscreen().then(clearWindowNotice, () => showWindowNotice(strings.fullscreenFailed));
            return;
        }
        if (isSheet()) {
            setSheet(sheetState === 'expanded' ? 'open' : 'expanded');
            return;
        }
        geometry.toggleExpanded();
        draw();
        rememberLayout();
        syncControls();
    }

    header.addEventListener('pointerdown', (event) => {
        if (!isSheet() || swipe || event.button !== 0 || event.target.closest('button, a, [role="button"]')) return;
        swipe = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
        header.setPointerCapture(event.pointerId);
    });
    header.addEventListener('lostpointercapture', () => { swipe = null; });
    header.addEventListener('pointerup', (event) => {
        if (!swipe || event.pointerId !== swipe.pointer) return;
        const dx = event.clientX - swipe.x;
        const dy = event.clientY - swipe.y;
        swipe = null;
        if (!isSheet()) return;
        if (Math.abs(dy) >= 32 && Math.abs(dy) > Math.abs(dx)) {
            if (dy > 0) setSheet('collapsed');
            else setSheet(collapsedBar() ? 'open' : 'expanded');
        } else if (collapsedBar() && Math.hypot(dx, dy) < 8) {
            setSheet('open');
        }
    });
    header.addEventListener('click', (event) => {
        if (!isSheet() && collapsedBar() && !collapsedDragClick && !event.target.closest('button, a')) toggleCollapse();
    });
    header.addEventListener('dblclick', (event) => {
        if (!isSheet() && !collapsedBar() && !pipWindow && !event.target.closest('button, a')) toggleMode();
    });
    async function enterFullscreen() {
        if (suspended || pipWindow || !mainDocument.fullscreenEnabled) return;
        controls.closeMenu();
        try {
            await panel.requestFullscreen();
            if (suspended) {
                returnToEditor();
                return;
            }
            clearWindowNotice();
            controls.focus('mode');
        } catch {
            if (suspended) return;
            controls.focus('actions');
            showWindowNotice(strings.fullscreenFailed);
        }
    }
    function changePresentation() {
        finishDrag?.();
        swipe = null;
        controls.closeMenu();
        updateKeyboard();
        temporaryCollapse = shouldCollapseToFit();
        updateVisibility();
        draw();
        syncControls();
    }
    mainDocument.addEventListener('fullscreenchange', changePresentation);
    narrow.addEventListener('change', changePresentation);

    const shouldCollapseToFit = () => tightEditor && visible && !pipWindow
        && (isSheet() ? sheetState === 'open' : !geometry.expanded && !dockCollapsed);
    function observeDrawer(reserve) {
        const update = () => {
            const drawer = !panel.hidden && !pipWindow && panel.classList.contains('mtflpp-drawer');
            reserve(drawer ? panel.offsetHeight : 0);
        };
        new mainWindow.ResizeObserver(update).observe(panel);
        new mainWindow.MutationObserver(update).observe(panel, { attributes: true, attributeFilter: ['class', 'hidden'] });
        return update;
    }

    // Reserve scroll range, not a second scroller. Leave core's menu and document scrolling intact.
    if (classicContent) {
        const spacer = mainDocument.createElement('div');
        spacer.style.clear = 'both';
        spacer.setAttribute('aria-hidden', 'true');
        classicContent.querySelector('#wpbody-content').append(spacer);
        observeDrawer((height) => { spacer.style.height = `${height}px`; });
        let contentWidth;
        new mainWindow.ResizeObserver(([entry]) => {
            if (contentWidth === entry.contentRect.width) return;
            contentWidth = entry.contentRect.width;
            draw();
        }).observe(classicContent);
    }

    // The block editor mounts after this script and replaces regions when switching editing modes.
    const editorRoot = mainDocument.querySelector('body.block-editor-page #editor');
    if (editorRoot) {
        let sidebar;
        let secondary;
        const reserveCanvas = observeDrawer((height) => {
            if (!editorContent) return;
            // An expanded sheet covers the canvas intentionally; don't shrink the editor to zero.
            if (height && !panel.classList.contains('mtflpp-expanded')) {
                editorContent.style.setProperty('--mtflpp-drawer-height', `${height}px`);
            } else editorContent.style.removeProperty('--mtflpp-drawer-height');
        });

        const fitEditor = () => {
            const content = editorContent?.getBoundingClientRect();
            const space = area(true);
            // On narrow screens the sidebar overlays the canvas instead of reducing its width.
            const covered = [sidebar, secondary].some((node) => {
                const rect = node?.getBoundingClientRect();
                return content && rect?.height && rect.width && rect.left < content.right && rect.right > content.left
                    && rect.top < content.bottom && rect.bottom > content.top;
            });
            const desktopBarHeight = geometry.dock === 'drawer' ? 32 : 44;
            const blocked = covered || space.height < (isSheet() ? 52 : desktopBarHeight);
            if (blocked !== editorBlocked) {
                editorBlocked = blocked;
                if (blocked) controls?.closeMenu();
                updateVisibility();
            }
            // The native chevron is 24px from the edge, including the sidebar's 1px divider.
            const rtl = editorContent && mainWindow.getComputedStyle(editorContent).direction === 'rtl';
            const leftDivider = space.left > 0;
            const rightDivider = space.right < mainDocument.documentElement.clientWidth;
            panel.style.setProperty('--mtflpp-start-divider', (rtl ? rightDivider : leftDivider) ? '1px' : '0px');
            panel.style.setProperty('--mtflpp-end-divider', (rtl ? leftDivider : rightDivider) ? '1px' : '0px');
            // Leave room for both the 220px minimum preview and an editable block above it.
            const tight = !!metaBoxes?.getBoundingClientRect().height && space.height < 220 + 165;
            if (tight !== tightEditor) {
                tightEditor = tight;
                temporaryCollapse = shouldCollapseToFit();
                controls?.closeMenu();
                syncControls();
            }
            draw();
            reserveCanvas();
        };
        narrow.addEventListener('change', fitEditor);
        const observer = new mainWindow.ResizeObserver(fitEditor);
        const observeEditor = () => {
            const content = editorRoot.querySelector('.interface-interface-skeleton__content');
            const boxes = content?.querySelector('.edit-post-meta-boxes-main');
            const settings = editorRoot.querySelector('.interface-interface-skeleton__sidebar');
            const list = editorRoot.querySelector('.interface-interface-skeleton__secondary-sidebar');
            if (content === editorContent && boxes === metaBoxes && settings === sidebar && list === secondary) return;
            observer.disconnect();
            editorContent?.style.removeProperty('--mtflpp-drawer-height');
            editorContent = content;
            metaBoxes = boxes;
            sidebar = settings;
            secondary = list;
            for (const node of [content, boxes, sidebar, secondary]) if (node) observer.observe(node);
            fitEditor();
        };
        new mainWindow.MutationObserver(observeEditor).observe(editorRoot, { childList: true, subtree: true });
        observeEditor();
    }

    // iOS shrinks the visual viewport for the keyboard. Never overwrite the chosen sheet state.
    function updateKeyboard() {
        const typing = visible && isSheet() && visual?.scale === 1 && mainDocument.documentElement.clientHeight - visual.height > 150;
        if (typing === keyboardOpen) return false;
        keyboardOpen = typing;
        const focused = mainDocument.activeElement;
        keyboardCollapse = typing && sheetState !== 'collapsed' && !panel.contains(focused)
            && !focused?.closest?.('.mtflpp-zoom-popover');
        return true;
    }
    visual?.addEventListener('resize', () => {
        if (!isSheet() || !visible) return;
        if (updateKeyboard()) {
            if (keyboardCollapse) controls.closeMenu();
            syncControls();
        }
        draw();
    });
    visual?.addEventListener('scroll', () => { if (isSheet()) draw(); });

    function commitCollapsedDrop(drop) {
        if (drop.side) {
            selectDock(drop.side);
            dockCollapsed = true;
        } else {
            temporaryCollapse = false;
            geometry.detach(drop.target);
            dockCollapsed = false;
        }
        rememberPresentation();
    }

    header.addEventListener('keydown', (event) => {
        if (isSheet() || event.altKey || event.ctrlKey || event.metaKey) return;
        // The open drawer has no separate move button. Share the bar's shortcuts on its chevron.
        const collapsed = collapsedBar();
        if (!collapsed && (geometry.dock !== 'drawer' || geometry.expanded || pipWindow
            || mainDocument.fullscreenElement === panel || event.target.dataset.action !== 'sheet')) return;
        const sides = ['left', 'center', 'right'];
        const rect = compactRect(collapsed);
        const index = geometry.dock === 'drawer' ? 1 : sides.indexOf(geometry.anchor);
        if (event.key === 'ArrowUp') {
            commitCollapsedDrop(geometry.collapsedDrop(rect.x + rect.width / 2, rect.y - 80, 0.5, 0, -80));
        } else if (event.key === 'ArrowDown' && collapsed && geometry.dock !== 'drawer') {
            commitCollapsedDrop({ side: 'drawer' });
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            const next = index + (event.key === 'ArrowLeft' ? -1 : 1);
            const side = sides[next] || sides[index];
            if (collapsed) commitCollapsedDrop({ side });
            else selectDock(side);
        } else return;
        event.preventDefault();
        draw();
        rememberLayout();
        syncControls();
        controls.focus(dockCollapsed ? 'sheet' : 'move');
        status.textContent = strings.moved;
    });

    const dropLabels = { left: strings.bottomLeft, center: strings.bottomCenter, right: strings.bottomRight, drawer: strings.bottomDrawer };

    // Move the visible panel with a compositor transform. Hidden-panel/launcher layout and resizing are batched.
    function geometryControl(control, resizing = false, edge) {
        const isLauncher = control === launcher;
        const isHeader = control === header;
        const surface = isLauncher ? launcher : panel;
        const resizeEdge = () => {
            if (geometry.dock === 'drawer') return edge || 'n';
            return edge || (geometry.anchor === 'left' ? 'ne' : 'nw');
        };
        const drawerGrip = () => control === resize && geometry.dock === 'drawer';
        const fixed = () => pipWindow || (!isLauncher && (isSheet() || (collapsedBar() && !isHeader && !drawerGrip()) || geometry.expanded)) || mainDocument.fullscreenElement === panel
            || (resizing && !usableEdge(resizeEdge()));
        let drag;
        let animation;
        const startRect = () => {
            const layout = geometry.layout;
            return {
                ...(isLauncher ? launcherRect() : compactRect(collapsedBar())), layout, preferredBounds: layout.bounds,
                drawer: layout.dock === 'drawer', grab: 0.5, dockCollapsed, temporaryCollapse,
            };
        };
        function paint() {
            animation = null;
            if (!drag) return;
            if (!resizing && !isLauncher) {
                const rect = drag.drop?.bar ?? compactRect();
                const target = drag.drop?.target ?? (drag.target && compactRect(false, drag.target));
                if (target) {
                    if (!drag.marker) {
                        drag.marker = mainDocument.createElement('div');
                        drag.marker.className = 'mtflpp-drop-preview';
                        drag.marker.setAttribute('aria-hidden', 'true');
                        mainDocument.body.append(drag.marker);
                    }
                    if (drag.target) drag.marker.dataset.label = dropLabels[drag.target];
                    else if (drag.drop.side === 'drawer') drag.marker.dataset.label = strings.bottomDrawer;
                    else delete drag.marker.dataset.label;
                    Object.assign(drag.marker.style, {
                        left: `${target.x}px`, top: `${target.y}px`, width: `${target.width}px`, height: `${target.height}px`,
                    });
                }
                if (drag.marker) drag.marker.hidden = !target;
                // Scroll/resize redraws can replace the layout position during this drag.
                const dx = rect.x - parseFloat(panel.style.left);
                const dy = rect.y - parseFloat(panel.style.top);
                // Undocking can change temporary fitting. Paint the size that release will commit.
                Object.assign(panel.style, {
                    width: `${rect.width}px`, height: `${rect.height}px`, transform: `translate3d(${dx}px, ${dy}px, 0)`,
                });
            } else draw();
        }
        function finish(event) {
            if (!drag || (event && event.pointerId !== drag.pointer)) return;
            const { pointer, moved, target, drop, marker, drawerSize, layout } = drag;
            const cancelled = moved && !isLauncher && event?.type !== 'pointerup';
            if (cancelled) {
                geometry.restore(layout);
                dockCollapsed = drag.dockCollapsed;
                temporaryCollapse = drag.temporaryCollapse;
            }
            marker?.remove();
            drag = null;
            finishDrag = undefined;
            mainWindow.cancelAnimationFrame(animation);
            animation = undefined;
            if (control.hasPointerCapture(pointer)) control.releasePointerCapture(pointer);
            if (moved) {
                surface.classList.remove('mtflpp-dragging');
                surface.style.removeProperty('--mtflpp-drag-cursor');
                control.classList.remove('mtflpp-edge-active');
                panel.classList.remove('mtflpp-snap-target');
            }
            if (drop) {
                collapsedDragClick = true;
                if (event?.type === 'pointerup') commitCollapsedDrop(drop);
            } else if (target && !cancelled) selectDock(target);
            else if (drawerSize && !cancelled) {
                temporaryCollapse = false;
                dockCollapsed = drawerSize.collapse;
                rememberPresentation();
            } else if (!moved && drawerGrip() && collapsedBar() && event?.type === 'pointerup') toggleCollapse();
            draw();
            if (moved) {
                if (isLauncher) launcherDragClick = true;
                else if (onGeometryBusy) {
                    // Let the committed position paint before any replacement iframe can navigate.
                    geometryPaint = mainWindow.requestAnimationFrame(() => {
                        geometryPaint = mainWindow.requestAnimationFrame(() => {
                            geometryPaint = undefined;
                            onGeometryBusy(false);
                        });
                    });
                }
                if (!cancelled) rememberLayout();
                syncControls();
            }
        }
        control.addEventListener('pointerdown', (event) => {
            if (event.button !== 0 || finishDrag || fixed()) return;
            if (isHeader) {
                collapsedDragClick = false;
                if (event.target.closest('button, a, [role="button"]')) return;
            }
            if (isLauncher) launcherDragClick = false;
            event.preventDefault();
            if (isLauncher) launcher.focus({ preventScroll: true });
            else if (control === move) controls.focus('move');
            controls.closeMenu();
            drag = { ...startRect(), pointer: event.pointerId, pointerX: event.clientX, pointerY: event.clientY };
            drag.grab = Math.max(0, Math.min(1, (drag.pointerX - drag.x) / drag.width));
            control.setPointerCapture(event.pointerId);
            finishDrag = finish;
        });
        control.addEventListener('pointermove', (event) => {
            if (!drag || drag.pointer !== event.pointerId) return;
            const dx = event.clientX - drag.pointerX;
            const dy = event.clientY - drag.pointerY;
            if (!drag.moved) {
                if (Math.abs(dx) + Math.abs(dy) < 4) return;
                drag.moved = true;
                if (!isLauncher) {
                    if (geometryPaint === undefined) onGeometryBusy?.(true);
                    else {
                        mainWindow.cancelAnimationFrame(geometryPaint);
                        geometryPaint = undefined;
                    }
                }
                surface.style.setProperty('--mtflpp-drag-cursor', resizing ? mainWindow.getComputedStyle(control).cursor : 'grabbing');
                surface.classList.add('mtflpp-dragging');
                if (resizing) control.classList.add('mtflpp-edge-active');
            }
            if (isHeader && collapsedBar()) {
                drag.drop = geometry.collapsedDrop(event.clientX, event.clientY, drag.grab, dx, dy);
            } else if (resizing && drag.drawer) {
                // Like Meta Boxes, track the pointer directly and settle the open state on release.
                drag.drawerSize = geometry.dragDrawer(drag, dy);
                const { top, height, percent } = drag.drawerSize;
                resize.setAttribute('aria-valuenow', percent);
                if (collapsedBar() && height > 32) {
                    temporaryCollapse = false;
                    dockCollapsed = false;
                    syncControls();
                }
                panel.style.top = `${top}px`;
                panel.style.height = `${height}px`;
                // Don't wait a frame for ResizeObserver to catch up with the pointer.
                editorContent?.style.setProperty('--mtflpp-drawer-height', panel.style.height);
                return;
            } else if (resizing) geometry.resize(drag, resizeEdge(), dx, dy);
            else {
                drag.target = geometry.move(drag, dx, dy, isLauncher, event);
                if (!isLauncher) panel.classList.toggle('mtflpp-snap-target', !!drag.target);
            }
            if (!animation) animation = mainWindow.requestAnimationFrame(paint);
        });
        for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) control.addEventListener(event, finish);
        if (isHeader || edge) return; // Pointer-only titlebar/edges add no extra keyboard stops.
        control.addEventListener('keydown', (event) => {
            const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
            if (!delta || event.altKey || event.ctrlKey || event.metaKey || fixed()) return;
            if (drawerGrip() && !delta[1]) return;
            event.preventDefault();
            controls.closeMenu();
            if (drawerGrip() && collapsedBar()) {
                if (event.key === 'ArrowUp') toggleCollapse();
                return;
            }
            const start = startRect();
            const normalStep = drawerGrip() ? 20 : 10;
            const step = event.shiftKey ? 40 : normalStep;
            if (resizing) geometry.resize(start, resizeEdge(), delta[0] * step, delta[1] * step);
            else geometry.move(start, delta[0] * step, delta[1] * step, isLauncher);
            draw();
            rememberLayout();
            syncControls();
            if (drawerGrip()) return; // The focused separator already announces its value.
            const rect = compactRect();
            status.textContent = resizing
                ? `${strings.resize}: ${Math.round(rect.width)} × ${Math.round(rect.height)}` : strings.moved;
        });
    }
    resize.addEventListener('keydown', (event) => {
        if (geometry.dock === 'drawer' && !isSheet() && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            toggleCollapse();
        }
        if (event.key === 'Escape') resize.classList.add('mtflpp-help-dismissed');
    });
    resize.addEventListener('blur', () => resize.classList.remove('mtflpp-help-dismissed'));
    geometryControl(move);
    geometryControl(header);
    if (!inlineLauncher) geometryControl(launcher);
    geometryControl(resize, true);
    for (const edge of resizeEdges) geometryControl(edge, true, edge.dataset.resizeEdge);
    mainWindow.addEventListener('blur', () => finishDrag?.());
    // Native button tooltips can consume Escape before it bubbles to the window.
    mainWindow.addEventListener('keydown', (event) => {
        if (!finishDrag || event.key !== 'Escape') return;
        event.stopPropagation();
        finishDrag();
    }, true);
    // Viewport corrections are temporary, not new saved layout preferences.
    mainWindow.addEventListener('resize', draw);
    // On small screens the admin bar scrolls with the page instead of remaining fixed.
    mainWindow.addEventListener('scroll', draw, { passive: true });

    async function popOut() {
        if (suspended || pipWindow || mainDocument.fullscreenElement === panel || !supportsPip()) return;
        controls.closeMenu();
        let detached;
        const restore = () => {
            if (pipWindow !== detached) return;
            beforeMove();
            responsiveViewport.beforeMove();
            controls.beforeMove();
            mainDocument.body.append(panel);
            panel.classList.remove('mtflpp-pip');
            pipWindow = null;
            updateVisibility();
            controls.remount();
            draw();
            responsiveViewport.afterMove();
            syncControls();
            if (!suspended) {
                // Moving an iframe between documents can reload it. Refresh from current editor values.
                afterMove();
                if (visible) controls.focus('mode');
            }
        };
        try {
            // A rejected request leaves the current document and preview completely untouched.
            detached = await mainWindow.documentPictureInPicture.requestWindow({ width: 640, height: 440 });
            if (!visible || suspended) {
                detached.close();
                return;
            }
            const theme = mainWindow.getComputedStyle(panel);
            // Adoption loses inherited editor language and direction in the new document.
            detached.document.documentElement.lang = mainDocument.documentElement.lang;
            detached.document.documentElement.dir = theme.direction;
            for (const name of ['--wp-admin-theme-color', '--wp-admin-theme-color-darker-10', '--wp-admin-border-width-focus']) {
                const value = theme.getPropertyValue(name);
                if (value) detached.document.documentElement.style.setProperty(name, value);
            }
            // Core concatenation removes the individual wp-components stylesheet ID.
            // Native controls also inject runtime styles (including the spinner's strokes and animation).
            // Keep the admin bundles, component runtime styles and panel CSS in source order.
            const stylesheets = mainDocument.querySelectorAll([
                'link[rel="stylesheet"][href*="/load-styles.php"]',
                '#wp-theme-css', '#wp-theme-inline-css',
                '#wp-components-css', '#wp-components-inline-css',
                'style[data-emotion]', 'style[data-wp-hash]',
                '#meet-the-frontend-live-preview-panel-css', '#meet-the-frontend-live-preview-panel-inline-css',
            ].join(', '));
            for (const stylesheet of stylesheets) {
                const copy = stylesheet.cloneNode(true);
                // Runtime insertRule() styles can have empty textContent; cloning alone loses their CSS.
                if (stylesheet.tagName === 'STYLE' && stylesheet.sheet) {
                    copy.textContent = Array.from(stylesheet.sheet.cssRules, (rule) => rule.cssText).join('\n');
                }
                copy.addEventListener('load', responsiveViewport.layout, { once: true });
                detached.document.head.append(copy);
            }
            detached.document.title = caption.textContent;
            detached.document.body.className = 'mtflpp-pip-document';
            detached.addEventListener('resize', responsiveViewport.layout);
            detached.addEventListener('pagehide', restore, { once: true });
            finishDrag?.();
            pipWindow = detached;
            beforeMove();
            responsiveViewport.beforeMove();
            controls.beforeMove();
            panel.classList.add('mtflpp-pip');
            detached.document.body.append(panel);
            controls.remount();
            responsiveViewport.afterMove();
            syncControls();
            clearWindowNotice();
            controls.focus('mode');
            afterMove();
        } catch {
            if (detached) {
                restore();
                detached.close();
            }
            if (suspended) return;
            controls.focus('actions');
            showWindowNotice(strings.pipFailed);
        }
    }

    function updateVisibility() {
        const blocked = editorBlocked && !pipWindow && mainDocument.fullscreenElement !== panel;
        panel.hidden = suspended || blocked || !visible;
        launcherContainer.hidden = suspended || blocked || (!inlineLauncher && (visible || !floatingLauncherAvailable()));
        launcher.setAttribute('aria-expanded', String(!panel.hidden));
    }

    function returnToEditor() {
        finishDrag?.();
        controls.closeMenu();
        pipWindow?.close();
        if (mainDocument.fullscreenElement === panel) mainDocument.exitFullscreen().catch(() => {});
    }

    nativeLauncher?.fallbackMedia.addEventListener('change', () => {
        draw();
        updateVisibility();
    });

    // Only explicit opening and closing changes saved visibility.
    function closePanel() {
        controls.closeMenu();
        rememberPanelVisibility(false);
        onClose();
        if (inlineLauncher || floatingLauncherAvailable()) launcher.focus();
        else nativeLauncher.focus();
    }

    function openFromLauncher(focus = true) {
        if (suspended) return;
        if (!visible) {
            // Explicit reopening reveals the preview without resetting the other layout.
            if (isSheet()) sheetState = 'open';
            else dockCollapsed = false;
            rememberPanelVisibility(true);
            rememberPresentation();
            onOpen();
        } else if (collapsedBar()) toggleCollapse();
        if (visible && focus) controls.focus(collapsedBar() ? 'sheet' : 'actions');
    }

    launcher.addEventListener('click', (event) => {
        if (launcherDragClick && event.detail !== 0) {
            launcherDragClick = false;
            event.preventDefault();
            return;
        }
        launcherDragClick = false;
        openFromLauncher(event.detail === 0);
    });
    controls = createPreviewControls(panel, strings, {
        refresh: () => { if (current.canRefresh) onRefresh(); },
        retry: () => {
            if (current.state !== 'handover' && (takeOverAction || (current.canRetry && ['error', 'conflict'].includes(current.state)))) {
                if (canReloadTab()) onRetry(false, 'reload-takeover');
                else onRetry(takeOverAction);
            }
        },
        dismissNotice: () => {
            clearWindowNotice();
            status.textContent = current.text;
            controls.focus('actions');
        },
        sheet: toggleCollapse,
        mode: toggleMode, close: closePanel, popOut, fullscreen: enterFullscreen,
        dock: (side) => dockWindow(side), reset: () => dockWindow('right', true),
        follow: toggleFollow, rememberVisibility: toggleRememberVisibility, rememberPosition: toggleRememberPosition,
        device(name) {
            const previous = responsiveViewport.device;
            if (name === previous && name === 'desktop') return;
            let keepPan = false;
            if (visible && followChanges && beforeViewportChange) {
                const { fit, customZoom, canvasTarget, whenSettled, finishMotion, canvasWasPanned } = responsiveViewport;
                keepPan = !!beforeViewportChange({
                    canvas, canvasTarget, whenSettled, finishMotion, canvasWasPanned,
                    canFollow: () => responsiveViewport.fit === fit && responsiveViewport.customZoom === customZoom,
                });
            }
            // A tracked switch needs only the reflow, not a separate zoom animation before following.
            const options = { animate: visible && !keepPan, keepPan };
            if (name === previous) {
                responsiveViewport.rotate(options);
                preferenceActions.set(scope, `${name}Orientation`, responsiveViewport.orientation);
            } else {
                responsiveViewport.select(name, options);
                if (responsiveViewport.device !== previous) preferenceActions.set(scope, 'viewport', responsiveViewport.device);
            }
            syncControls();
        },
        fit(value) {
            const previous = responsiveViewport.fit;
            responsiveViewport.setFit(value);
            if (responsiveViewport.fit !== previous) preferenceActions.set(scope, 'fitMode', responsiveViewport.fit);
            syncControls();
        },
        zoom(value) {
            const previousFit = responsiveViewport.fit;
            const previousZoom = responsiveViewport.customZoom;
            responsiveViewport.setZoom(value);
            if (responsiveViewport.customZoom !== previousZoom) preferenceActions.set(scope, 'customZoom', responsiveViewport.customZoom);
            if (responsiveViewport.fit !== previousFit) preferenceActions.set(scope, 'fitMode', responsiveViewport.fit);
            syncControls();
        },
    });
    report(strings.loading, 'loading', { canRetry: false });
    draw();
    // Reveal the positioned panel and enable any server-rendered launcher after binding controls.
    updateVisibility();
    if (inlineLauncher) inlineLauncher.disabled = false;

    return {
        // The coordinator owns frame contents; the panel owns their document and viewport geometry.
        stage, canvas,
        canvasTarget: responsiveViewport.canvasTarget,
        watchCanvasPan: responsiveViewport.watchCanvasPan,
        get visible() { return visible; },
        get followChanges() { return followChanges; },
        openFromLauncher,
        setSuspended(value) {
            if (suspended === value) return;
            // Hide temporarily without changing the user's open/closed preference or layout.
            suspended = value;
            updateVisibility();
            if (value) returnToEditor();
            else draw();
        },
        setVisible(value) {
            if (!value) {
                finishDrag?.();
                controls.closeMenu();
                windowNotice = '';
                temporaryCollapse = false;
                keyboardOpen = false;
                keyboardCollapse = false;
                syncControls();
                responsiveViewport.layout();
            }
            const opening = value && !visible;
            visible = value;
            if (opening) {
                temporaryCollapse = shouldCollapseToFit();
                syncControls();
            }
            draw();
            updateVisibility();
        },
        report,
        setTitle,
        clearPreview() {
            stage.replaceChildren();
            const loading = ['ready', 'stale', 'loading'].includes(current.state);
            report(loading ? strings.loading : current.text, loading ? 'loading' : current.state, {
                ...current, hasPreview: false, hasHtmlPreview: false, redirectDestination: undefined, canRefresh: false,
                canRetry: loading ? false : current.canRetry,
            });
        },
        returnToEditor,
    };
}
