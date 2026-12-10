import { createPreviewComparison } from './comparison.js';

function redirectedHtmlPath(doc, requested) {
    if (doc?.contentType !== 'text/html') return;
    // A different URL alone could be a history update, not a redirect. Unobservable redirects stay native.
    const navigation = doc.defaultView?.performance.getEntriesByType('navigation')[0];
    if (!(navigation?.redirectCount > 0)) return;
    const final = new URL(navigation.name);
    if (final.origin === requested.origin && (final.pathname !== requested.pathname || final.search !== requested.search)) {
        // Display text only; preview tokens and other destination query values are not for the notice.
        return final.pathname;
    }
}

function scrollPositionUnchanged(doc) {
    const win = doc.defaultView;
    const { scrollX, scrollY } = win ?? {};
    return () => win?.scrollX === scrollX && win?.scrollY === scrollY;
}

// Own iframe loading and optional HTML enhancements, not the source's writes or selection lifecycle.
export function createPreviewFrame(view, scrolling, strings, report, excludedSelectors = [], resolveRenderedRegions) {
    const comparison = createPreviewComparison(excludedSelectors, resolveRenderedRegions, { cooperative: true });
    let activeFrame;
    let activeDocument;
    let activeCapture;
    let followedTarget;
    let redirectDestination;
    let pendingLoad;
    let geometryBusy = false;

    function cancel() {
        pendingLoad?.cancel();
    }

    function setGeometryBusy(busy) {
        geometryBusy = busy;
        // A hidden iframe already competes for the renderer before load. Keep the URL, not the iframe.
        if (busy) pendingLoad?.defer();
        else pendingLoad?.start();
    }

    function load(nextAddress, isCurrent, followChanges = () => false, comparisonValues, beforeReveal, rowSubmission) {
        const url = new URL(nextAddress);
        if (url.protocol !== 'https:' && url.protocol !== 'http:') {
            throw Object.assign(new Error(strings.failed), { code: 'mtflpp_preview_unsupported_url' });
        }
        if (url.origin !== window.location.origin) {
            // Show where WordPress pointed without exposing credentials, preview tokens or other query values.
            const message = strings.originMismatch.replace('%s', () => url.origin + url.pathname);
            throw Object.assign(new Error(message), { code: 'mtflpp_preview_origin_mismatch' });
        }
        const token = url.searchParams.get('mtflpp_token');
        if (!token) throw new Error(strings.failed);
        // Isolated editors cannot inspect otherwise same-origin, non-isolated preview documents.
        if (window.crossOriginIsolated) url.searchParams.set('mtflpp_isolated', '1');
        cancel();
        report(strings.updating);
        return new Promise((resolve, reject) => {
            let previous = activeDocument;
            let unchanged = previous && activeFrame.contentDocument === previous && view.followChanges && followChanges()
                && scrollPositionUnchanged(previous);
            const input = unchanged ? new AbortController() : undefined;
            const canvasUnchanged = input && view.watchCanvasPan?.(input);
            // Manual scrolling can happen during the GET, a gesture retry, or comparison.
            if (input) scrolling.watchInput(previous, view.canvas, input);
            const canFollow = () => view.followChanges && followChanges() && !input?.signal.aborted && (canvasUnchanged?.() ?? true);
            const matchSource = () => input && canFollow() && previous === activeDocument
                && activeFrame?.contentDocument === previous && unchanged() ? previous : null;
            let navigation;
            const request = {
                start() {
                    if (geometryBusy) return;
                    if (!isCurrent()) { request.cancel(); return; }
                    if (navigation) { navigation.resumeReveal(); return; }
                    // Read the preference at navigation time, including on retries.
                    url.searchParams.delete('mtflpp_source');
                    if (view.followChanges) url.searchParams.set('mtflpp_source', '1');
                    try {
                        navigation = navigate({ url, token, isCurrent, comparisonValues, beforeReveal, rowSubmission,
                            input, canFollow, matchSource }, complete);
                    } catch (error) {
                        complete(error);
                    }
                },
                defer() {
                    canvasUnchanged?.(); // Check before resizing could clamp away a real pan.
                    if (navigation?.stop(true)) navigation = undefined;
                },
                cancel() {
                    navigation?.stop();
                    complete();
                },
            };
            function complete(error) {
                input?.abort();
                // The new frame's load handler stays mounted for native navigation. Don't retain the old document there.
                previous = unchanged = undefined;
                if (pendingLoad === request) pendingLoad = undefined;
                if (error) reject(error);
                else resolve();
            }
            pendingLoad = request;
            request.start();
        });
    }

    // Navigate natively so non-HTML output can use the browser's own viewer.
    function navigate({ url, token, isCurrent, comparisonValues, beforeReveal, rowSubmission, input, canFollow, matchSource }, complete) {
        const frame = view.stage.ownerDocument.createElement('iframe');
        frame.title = strings.title;
        frame.className = 'mtflpp-frame mtflpp-loading';
        frame.setAttribute('aria-hidden', 'true');
        frame.setAttribute('tabindex', '-1');
        // Authorization is server-side; sandboxing would block native output such as Chromium's PDF viewer.
        frame.referrerPolicy = 'same-origin';
        let settled = false;
        let canceled = false;
        let loadId = 0;
        let loadWork;
        let resumeComparison, releaseGeometry, timeout;
        function watchNavigation() {
            clearTimeout(timeout);
            timeout = setTimeout(() => finish(new Error(strings.failed)), 30000);
        }
        function resumeReveal() {
            const done = releaseGeometry;
            releaseGeometry = undefined;
            done?.();
        }
        function waitForGeometry() {
            if (geometryBusy) return new Promise((resolve) => { releaseGeometry = resolve; });
        }
        function dispose() {
            if (settled) return false;
            settled = true;
            clearTimeout(timeout);
            resumeComparison?.();
            resumeReveal();
            if (frame !== activeFrame) {
                loadWork?.abort();
                frame.onload = null;
                frame.onerror = null;
                frame.remove();
            }
            return true;
        }
        function finish(error) {
            if (!dispose()) return;
            if (error) canceled = true;
            complete(error);
        }
        function waitToCompare() {
            return new Promise((resolve) => {
                const timer = setTimeout(resume, 0);
                function resume() {
                    clearTimeout(timer);
                    resumeComparison = undefined;
                    resolve();
                }
                resumeComparison = resume;
            });
        }
        frame.onload = async () => {
            if (canceled) return;
            clearTimeout(timeout); // The navigation watchdog is not a deadline for a loaded document's comparison.
            const id = ++loadId, candidate = frame.contentDocument;
            loadWork?.abort();
            resumeComparison?.();
            resumeReveal();
            const work = new AbortController();
            loadWork = work;
            const replacing = frame !== activeFrame;
            if (!replacing) {
                input?.abort();
                forgetDocument();
            }

            function stillLoaded() {
                if (id !== loadId || work.signal.aborted) return false;
                if (canceled || !isCurrent()) { finish(); return false; }
                if (frame.contentDocument === candidate) return true;
                // A new document has committed without firing load. Time only its navigation, not comparison.
                work.abort();
                if (frame === activeFrame) {
                    input?.abort();
                    forgetDocument();
                }
                if (!settled) watchNavigation();
                return false;
            }
            const pendingEdit = replacing && beforeReveal?.();
            if (pendingEdit) await pendingEdit;
            if (!stillLoaded()) return;
            let doc;
            let destination;
            let denied = false;
            try {
                denied = candidate?.contentType === 'text/html'
                    && candidate.querySelector('[data-mtflpp-preview-error]')?.getAttribute('data-mtflpp-preview-error') === token;
                const marker = candidate?.querySelector('meta[name="meet-the-frontend-live-preview-panel"]');
                if (marker?.content === token) doc = candidate;
                else if (replacing && !marker) destination = redirectedHtmlPath(candidate, url);
            } catch { /* Cross-origin and browser-owned documents are not inspectable. */ }
            // Reject only our own matched denial. Redirects, unmarked HTML and native viewers still load as usual.
            if (denied) {
                if (settled) report(strings.failed, 'error');
                else finish(new Error(strings.failed));
                return;
            }
            // Freeze following documents before preview-only styles; disabled loads need no snapshot.
            // The next following load establishes a fresh baseline without retroactively capturing old output.
            // Native navigation is not a new editor submission and receives no old hints.
            const shouldCapture = doc && !geometryBusy && view.followChanges;
            const snapshot = shouldCapture && comparison.capture(doc, replacing ? comparisonValues : undefined,
                replacing ? rowSubmission : undefined, work.signal);
            const contain = () => {
                // Keep page-boundary scrolling from moving the separate preview canvas.
                if (!work.signal.aborted && frame.contentDocument === doc) {
                    doc?.documentElement.style.setProperty('overscroll-behavior', 'contain', 'important');
                }
            };
            if (snapshot) void snapshot.then(contain); // Never include the plugin's own style in the baseline.
            else contain();
            let target;
            if (doc && replacing) {
                if (shouldCapture && input) {
                    // Keep both documents mounted while the matcher uses their live evidence.
                    await waitToCompare();
                    await activeCapture?.task;
                    await snapshot;
                    if (!stillLoaded()) return;
                    const source = matchSource();
                    if (source) target = await comparison.findChange(source, doc, work.signal);
                    const recheck = beforeReveal?.();
                    if (recheck) await recheck;
                    if (!stillLoaded()) return;
                    if (!matchSource()) target = undefined;
                }
                scrolling.remember(activeDocument);
            }
            if (replacing && activeFrame) {
                activeCapture?.work.abort();
                activeFrame.onload = null;
                activeFrame.onerror = null;
                activeFrame.remove();
            }
            activeFrame = frame;
            activeDocument = doc;
            activeCapture = shouldCapture ? { task: snapshot, work } : undefined;
            followedTarget = null;
            redirectDestination = destination;
            frame.classList.remove('mtflpp-loading');
            frame.removeAttribute('aria-hidden');
            frame.removeAttribute('tabindex');
            const isActive = () => !canceled && id === loadId && isCurrent() && frame === activeFrame && doc === activeDocument
                && frame.contentDocument === candidate;
            let revealed;
            if (doc && replacing) {
                const canvasTarget = view.canvasTarget && ((bounds) => view.canvasTarget(frame, bounds, { fitTarget: true }));
                // The canvas listener stays in place. Now watch input in the revealed document too.
                if (target) scrolling.watchInput(doc, undefined, input);
                revealed = await scrolling.restore(doc, target, () => isActive() && canFollow(),
                    { canvasTarget, waitForGeometry });
            }
            if (!stillLoaded()) return;
            if (!isActive()) { finish(); return; }
            followedTarget = revealed;
            // A load is not proof of valid content; only marked HTML receives scroll enhancements.
            report(strings.current, 'ready');
            finish();
        };
        frame.onerror = () => {
            if (frame === activeFrame) forgetDocument();
            if (!settled) finish(new Error(strings.failed));
            else if (!canceled && isCurrent()) report(strings.failed, 'error');
        };
        function forgetDocument() {
            activeCapture?.work.abort();
            activeCapture = undefined;
            activeDocument = null;
            followedTarget = null;
            redirectDestination = undefined;
        }
        watchNavigation();
        try {
            frame.src = url.href;
            view.stage.append(frame);
        } catch (error) {
            finish(error);
        }
        return {
            resumeReveal,
            stop(onlyHidden = false) {
                if (onlyHidden && frame === activeFrame) return false;
                canceled = true;
                dispose();
                return true;
            },
        };
    }

    return {
        get hasPreview() { return !!activeFrame; },
        get hasHtmlPreview() { return !!activeDocument; },
        get redirectDestination() { return redirectDestination; },
        load,
        cancel,
        setGeometryBusy,
        beforeViewportChange({ canvasTarget, canFollow, ...viewport }) {
            const target = followedTarget;
            const doc = activeDocument;
            const frame = activeFrame;
            if (!target || !doc) return;
            return scrolling.keepInView(target, {
                ...viewport,
                canvasTarget: (bounds) => canvasTarget(frame, bounds),
                canFollow: () => target === followedTarget && doc === activeDocument && frame.contentDocument === doc
                    && !geometryBusy && view.visible && view.followChanges && canFollow(),
            });
        },
        clear() {
            cancel();
            activeCapture?.work.abort();
            activeCapture = undefined;
            scrolling.remember(activeDocument);
            if (activeFrame) {
                activeFrame.onload = null;
                activeFrame.onerror = null;
            }
            activeFrame = null;
            activeDocument = null;
            followedTarget = null;
            redirectDestination = undefined;
            view.clearPreview();
        },
    };
}
