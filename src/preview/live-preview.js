import { createPreviewPanel } from '../panel/window.js';
import { createPreviewFrame } from '../preview/frame.js';
import { createPreviewScroll } from '../preview/scroll.js';

const refreshDelay = 275;
const inputWaitLimit = 30000;

// Share preview writes, frames and ownership, not editor-specific fields or save controls.
export function createLivePreview(config, nativeEditor, { inlineLauncher, nativeLauncher, resolveRenderedRegions } = {}) {
    const strings = config.strings;
    const subjectId = config.termId ?? config.postId;
    const mainWindow = window;
    const scrolling = createPreviewScroll();
    const view = createPreviewPanel(strings, {
        postTitle: nativeEditor.title ?? config.postTitle,
        publicRedirect: config.publicRedirect,
        inlineLauncher,
        nativeLauncher,
        onOpen: () => startPreview(),
        onClose: () => stopPreview(),
        onRefresh: refreshPreview,
        onRetry: (takeOver, action) => {
            if (action === 'reload-takeover') reloadForTakeover();
            else if (takeOver) startPreview(true);
            else refreshPreview();
        },
        beforeViewportChange: (viewport) => frames.beforeViewportChange(viewport),
        onGeometryBusy: (busy) => frames.setGeometryBusy(busy),
        beforeMove: discardFrames,
        afterMove: () => { if (previewActive) refreshPreview(); },
    });

    // Visibility belongs to the view: a shown panel can be active, waiting or paused.
    // Disabling refreshes does not release ownership until the outstanding refresh has drained.
    let previewActive = false;
    let generation = 0;
    let refreshTimer;
    let refreshAt;
    const frames = createPreviewFrame(view, scrolling, strings, report, config.comparisonExcludedSelectors, resolveRenderedRegions);
    let followPending = false;
    let refreshTask;
    let candidate;
    let pendingCheck;
    let previewError;
    let inputWaitTimer;
    // Native saves drain only the server write, never a refresh waiting for that same native save.
    let writeTask;
    // Covers queued acquisition, active ownership and draining the final refresh before release.
    let ownershipTask;
    let requestStop;
    let takeoverRequest;
    let takeoverTimer;
    let eligibilityCheck;
    let contention;
    let observedBase = config.base;
    let staleTab = false;
    let canReloadStaleTab;
    let channel;
    // One explicit reload may resume this handoff. Never persist edits or bypass a fresh check.
    const reloadKey = `mtflpp-reload-takeover:${config.endpoint}`;
    let reloadStorage;
    let reloadTakeover = false;
    if (config.takeoverCheck && nativeEditor.canReloadForTakeover) {
        try {
            const storage = mainWindow.sessionStorage;
            const time = Number(storage.getItem(reloadKey));
            if (time) storage.removeItem(reloadKey);
            reloadTakeover = time > Date.now();
            reloadStorage = storage;
        } catch { /* Without session storage there is no reload-and-switch action. */ }
    }
    try {
        if (mainWindow.BroadcastChannel) {
            channel = new mainWindow.BroadcastChannel(
                `meet-the-frontend-live-preview-panel:${config.endpoint}:${subjectId}:${config.userId}`
            );
            channel.onmessage = (event) => {
                if (event.data?.type === 'saved' && contention && !takeoverRequest && view.visible) {
                    cancelEligibilityCheck();
                    showContention(contention.text, contention.reason);
                    return;
                }
                if (event.data?.type !== 'takeover' || !previewActive) return;
                stopPreview(true);
                showContention(strings.handedOff, 'handed-off');
            };
            mainWindow.addEventListener('pagehide', (event) => { if (!event.persisted) channel.close(); });
        }
    } catch {
        channel?.close();
        channel = null; // Keep manual close/retry when cross-tab messaging is unavailable.
    }

    function report(text, state = 'loading', { canRetry = true, reason = '' } = {}) {
        if (state === 'ready') followPending = false;
        const canUpdate = !nativeEditor.saving && nativeEditor.ready !== false;
        const retryableError = state === 'error' && canRetry && canUpdate;
        view.report(text, state, {
            canTakeOver: !!channel && ['conflict', 'handover'].includes(state)
                && !['checking-takeover', 'stale-tab'].includes(reason),
            hasPreview: frames.hasPreview, canRetry: state === 'error' ? retryableError : canRetry, reason,
            hasHtmlPreview: frames.hasHtmlPreview, redirectDestination: frames.redirectDestination,
            canRefresh: retryableError || (state === 'ready' && previewActive && canUpdate),
        });
    }

    function failureReason(error) {
        const code = error?.code;
        if (code === 'mtflpp_post_locked') return 'post-locked';
        if (code === 'mtflpp_acf_rows_stale') return 'reload-before-save';
        if (code === 'mtflpp_native_save_unconfirmed' || code === 'mtflpp_native_preview_unconfirmed') return 'unconfirmed';
        if ([
            'mtflpp_invalid_nonce', 'rest_cookie_invalid_nonce', 'mtflpp_preview_conflict',
            'mtflpp_source_changed', 'mtflpp_acf_unavailable', 'mtflpp_integration_failed',
        ].includes(code)) return 'reload';
        if (['mtflpp_cannot_preview', 'rest_forbidden', 'rest_cannot_edit'].includes(code)) return 'permission';
        if (code === 'mtflpp_preview_origin_mismatch') return 'origin-mismatch';
        if (code === 'mtflpp_preview_unsupported_url') return 'unsupported-url';
        return '';
    }

    function reportFailure(error) {
        // Recovery hints only affect the panel; never reload or alter native editor controls.
        const code = error?.code;
        const reason = failureReason(error);
        if (reason) {
            previewActive = false;
            cancelScheduledRefresh();
            frames.cancel();
            requestStop?.();
        }
        const text = typeof code === 'string' ? error.message : strings.failed;
        // An edit lock is handled by the editor. Its reload will start a fresh preview session.
        report(text, reason === 'post-locked' ? 'paused' : 'error', { reason, canRetry: !reason });
    }

    function showStaleTab() {
        const canReload = !!reloadStorage && !!channel && nativeEditor.canReloadForTakeover?.() === true;
        if (staleTab && canReloadStaleTab === canReload) return;
        staleTab = true;
        canReloadStaleTab = canReload;
        report(strings.staleTab, 'conflict', { reason: 'stale-tab', canRetry: canReload });
    }

    function reloadForTakeover() {
        if (!staleTab || nativeEditor.canReloadForTakeover?.() !== true || !reloadStorage) {
            if (staleTab) showStaleTab();
            return;
        }
        try {
            reloadStorage.setItem(reloadKey, String(Date.now() + 30000));
        } catch {
            reloadStorage = null;
            showStaleTab();
            return;
        }
        mainWindow.location.reload();
    }

    async function checkTakeover() {
        if (eligibilityCheck) return false;
        const controller = new AbortController();
        eligibilityCheck = controller;
        const timeout = setTimeout(() => controller.abort(), 15000);
        const current = () => eligibilityCheck === controller && view.visible;
        report(strings.checkingTakeover, 'conflict', { reason: 'checking-takeover', canRetry: false });
        try {
            let base, response, result;
            do {
                base = config.base;
                const url = new URL(config.takeoverCheck, mainWindow.location.href);
                url.searchParams.set('base', base);
                response = await mainWindow.fetch(url, {
                    credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
                    headers: { 'X-WP-Nonce': config.nonce },
                });
                result = await response.json();
            } while (current() && base !== config.base);
            if (!current()) return false;
            if (response.ok && result?.eligible === true) return true;
            if (result?.code === 'mtflpp_preview_conflict' && result?.data?.stale === true) showStaleTab();
            else throw Object.assign(new Error(result?.message), { code: result?.code });
        } catch (error) {
            if (current()) reportFailure(error);
        } finally {
            clearTimeout(timeout);
            if (eligibilityCheck === controller) eligibilityCheck = null;
        }
        return false;
    }

    function cancelEligibilityCheck() {
        eligibilityCheck?.abort();
        eligibilityCheck = null;
    }

    async function showContention(text, reason) {
        if (config.takeoverCheck) {
            contention = { text, reason };
            staleTab = false;
            if (!await checkTakeover()) return;
        }
        if (view.visible) report(text, 'conflict', { reason });
    }

    function announceSave() {
        if (!config.takeoverCheck || observedBase === config.base) return;
        observedBase = config.base;
        try { channel?.postMessage({ type: 'saved' }); } catch { /* Takeover still checks on click. */ }
    }

    function finishCheck() {
        if (!pendingCheck) return;
        clearTimeout(pendingCheck.timer);
        pendingCheck.done();
        pendingCheck = undefined;
    }

    function cancelScheduledRefresh() {
        finishCheck();
        clearTimeout(refreshTimer);
        refreshAt = undefined;
    }

    function scheduleRefresh(delay) {
        if (delay === undefined && refreshAt === undefined) return;
        const now = performance.now();
        if (delay !== undefined) refreshAt = now + delay;
        clearTimeout(refreshTimer);
        const remaining = Math.ceil(refreshAt - now);
        if (remaining > 0) refreshTimer = setTimeout(update, remaining);
        else update();
    }

    function recheck() {
        if (!previewActive) return;
        if (candidate?.version !== generation || nativeEditor.saving || nativeEditor.previewing) {
            changed();
            return;
        }
        // Let the form settle for the same debounce as a normal edit, including related fields
        // that change asynchronously. The current iframe can keep loading but cannot swap yet.
        if (!pendingCheck) {
            let done;
            const promise = new Promise((resolve) => { done = resolve; });
            pendingCheck = { promise, done };
        }
        clearTimeout(pendingCheck.timer);
        pendingCheck.timer = setTimeout(checkCandidate, refreshDelay);
    }

    function relatedChange() {
        // Only a native commit can start a check. A companion notification can join it,
        // but standalone integration changes must still invalidate the current frame.
        if (pendingCheck) recheck();
        else changed();
    }

    function checkCandidate() {
        finishCheck();
        if (!previewActive || candidate?.version !== generation) return;
        try {
            if (candidate.stillMatches()) return;
        } catch { /* If the form can't be verified, keep the normal refresh path. */ }
        markChanged(0);
    }

    function changed() {
        announceSave();
        if (staleTab) showStaleTab();
        markChanged(refreshDelay);
    }

    function markChanged(delay) {
        if (!previewActive || inputWaitTimer !== undefined) return;
        generation += 1;
        followPending = true;
        finishCheck();
        frames.cancel();
        if (!nativeEditor.saving) report(strings.updating, 'stale');
        if (nativeEditor.saving || nativeEditor.previewing) cancelScheduledRefresh();
        else scheduleRefresh(delay);
    }

    function showNotReady(text, state) {
        if (state !== 'input-wait') {
            report(text, state, { canRetry: false });
            return;
        }
        if (inputWaitTimer !== undefined) return;
        report(text, state, { canRetry: false });
        // Don’t capture incomplete fields. If they never arrive, replace progress with a way forward.
        // Keep the timer marker until readiness changes so further field events don’t restart the wait.
        inputWaitTimer = setTimeout(() => report(strings.stopped, 'error', { canRetry: false, reason: 'reload' }), inputWaitLimit);
    }

    function clearInputWait() {
        clearTimeout(inputWaitTimer);
        inputWaitTimer = undefined;
    }

    function pause(text = strings.saving, state = 'loading') {
        generation += 1;
        cancelScheduledRefresh();
        frames.cancel();
        if (state !== 'input-wait') clearInputWait();
        if (previewActive || (view.visible && ['paused', 'input-wait'].includes(state))) showNotReady(text, state);
        return writeTask;
    }

    function resume(error) {
        announceSave();
        clearInputWait();
        previewError = error;
        if (error) {
            if (view.visible) reportFailure(error);
            return;
        }
        if (staleTab) {
            showStaleTab();
            return;
        }
        if ((view.visible || reloadTakeover) && !previewActive && !ownershipTask) {
            startPreview();
            return;
        }
        changed();
    }

    async function loadFrame(address, version, { comparisonValues, rowSubmission, stillMatches }) {
        if (stillMatches) candidate = { version, stillMatches };
        try {
            await frames.load(address, () => previewActive && version === generation,
                () => view.followChanges && followPending, comparisonValues, () => pendingCheck?.promise, rowSubmission);
        } finally {
            if (pendingCheck) await pendingCheck.promise;
            candidate = undefined;
        }
    }

    function update() {
        const version = generation;
        const canUpdate = () => previewActive && nativeEditor.ready !== false && !nativeEditor.previewing && !nativeEditor.saving;
        if (refreshTask || !canUpdate()) return;
        cancelScheduledRefresh();
        report(strings.updating);
        refreshTask = (async () => {
            try {
                await nativeEditor.idle;
                if (!canUpdate() || version !== generation) return;
                const base = config.base;
                let result;
                let failure;
                // Assign before yielding: a pre-save hook must always see an already-started write.
                writeTask = nativeEditor.preparePreview(view.followChanges);
                try {
                    result = await writeTask;
                } catch (error) {
                    failure = error;
                } finally {
                    writeTask = null;
                }
                // An overlapping classic draft autosave may invalidate both a success and a failure.
                await nativeEditor.idle;
                if (!canUpdate() || base !== config.base) return;
                if (failure) throw failure;
                if (typeof result?.url !== 'string') {
                    throw Object.assign(new Error(result?.message || strings.failed), { code: result?.code });
                }
                if (version === generation) await loadFrame(result.url, version, result);
            } catch (error) {
                // A stale request can still prove a session-wide failure (e.g. a lost post lock).
                if (canUpdate() && (version === generation || failureReason(error))) reportFailure(error);
            } finally {
                refreshTask = null;
                // An edit queued during this refresh has already spent time waiting.
                scheduleRefresh();
            }
        })();
    }

    function discardFrames() {
        generation += 1;
        finishCheck();
        frames.clear();
    }

    function stopPreview(keepVisible = false) {
        view.setVisible(keepVisible);
        previewActive = false;
        cancelScheduledRefresh();
        clearInputWait();
        discardFrames();
        staleTab = false;
        reloadTakeover = false;
        contention = undefined;
        cancelEligibilityCheck();
        clearTimeout(takeoverTimer);
        takeoverTimer = null;
        takeoverRequest?.abort();
        view.returnToEditor();
        requestStop?.();
    }

    async function startPreview(takeOver = false) {
        view.setVisible(true);
        if (previewActive || eligibilityCheck || staleTab) return;
        if (previewError) {
            reportFailure(previewError);
            return;
        }
        if (ownershipTask) {
            if (takeoverRequest && !takeoverRequest.signal.aborted) return;
            const version = generation;
            try {
                await ownershipTask;
            } catch {
                // Cancelled or timed-out lock request.
            }
            if (view.visible && version === generation) startPreview(takeOver);
            return;
        }
        if (nativeEditor.ready === false) {
            showNotReady(nativeEditor.notReady, nativeEditor.notReadyState ?? 'paused');
            return;
        }
        if (!config.available) {
            report(strings.unavailable, 'error', { canRetry: false, reason: 'unavailable' });
            return;
        }
        if (!mainWindow.isSecureContext || !navigator.locks) {
            report(strings.browser, 'error', { canRetry: false, reason: 'browser' });
            return;
        }
        if (reloadTakeover) {
            reloadTakeover = false;
            takeOver = true;
        }
        if (takeOver && config.takeoverCheck) {
            if (!await checkTakeover() || !view.visible || nativeEditor.ready === false || previewError) return;
        }
        const controller = takeOver && channel ? new AbortController() : null;
        let timedOut = false;
        takeoverRequest = controller;
        if (controller) {
            report(strings.switchingPreview, 'handover');
            takeoverTimer = setTimeout(() => {
                timedOut = true;
                controller.abort();
            }, 15000);
        } else report(nativeEditor.saving ? strings.saving : strings.updating);
        try {
            // Queue cooperatively. Never steal: the current owner must finish its PHP write first.
            const options = controller ? { signal: controller.signal } : { ifAvailable: true };
            // The endpoint separates sites and entity types; users editing the same entity must still contend.
            ownershipTask = navigator.locks.request(`meet-the-frontend-live-preview-panel:${config.endpoint}:${subjectId}`, options, async (lock) => {
                clearTimeout(takeoverTimer);
                takeoverTimer = null;
                takeoverRequest = null;
                if (!view.visible || controller?.signal.aborted) return;
                if (!lock) {
                    await showContention(channel ? strings.conflict : strings.closeOther, channel ? 'other-tab' : 'manual');
                    return;
                }
                contention = undefined;
                report(nativeEditor.saving ? strings.saving : strings.updating);
                try {
                    await new Promise((resolve) => {
                        requestStop = resolve;
                        previewActive = true;
                        generation += 1;
                        update();
                    });
                    // A cancelled fetch does not cancel a PHP write; finish it before releasing ownership.
                    await refreshTask;
                } finally {
                    requestStop = null;
                }
            });
            if (controller) {
                try {
                    channel.postMessage({ type: 'takeover' });
                } catch (error) {
                    controller.abort();
                    if (previewActive) stopPreview(true);
                    await ownershipTask.catch(() => {});
                    throw error;
                }
            }
            await ownershipTask;
            if (view.visible && timedOut) report(strings.takeoverTimeout, 'conflict', { reason: 'busy' });
        } catch (error) {
            previewActive = false;
            if (view.visible && timedOut) report(strings.takeoverTimeout, 'conflict', { reason: 'busy' });
            else if (view.visible && error.name !== 'AbortError') reportFailure(error);
        } finally {
            clearTimeout(takeoverTimer);
            takeoverTimer = null;
            takeoverRequest = null;
            ownershipTask = null;
        }
    }

    function refreshPreview(follow = true) {
        if (nativeEditor.saving) return;
        if (!follow) followPending = false;
        if (!previewActive) {
            startPreview();
            return;
        }
        generation += 1;
        finishCheck();
        frames.cancel();
        scheduleRefresh(0);
    }

    return {
        changed, recheck, relatedChange, pause, resume,
        setSuspended: view.setSuspended,
        setTitle: view.setTitle,
        openFromLauncher: view.openFromLauncher,
        start: () => { if (view.visible || reloadTakeover) startPreview(); },
        // Classic Preview/save coordination retains its original whole-refresh drain.
        get pending() { return refreshTask; },
    };
}
