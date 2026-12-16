import { classicPostInputs, guardPreviewInputs, submittedValues } from './preview-inputs.js';
import { setupClassicEditorAcf } from '../compatibility/acf-editor.js';
import { addRowMarkers, requestRowMarkers, resolveRowRegions } from '../preview/row-evidence.js';
import { createLivePreview } from '../preview/live-preview.js';
import { shouldOpenPreviewPanel } from '../panel/window.js';

const slowEditorDelay = 2800;
const coreFields = ['post_title', 'content', 'excerpt'];
const richTextEvents = 'input change undo redo SetContent';

// Classic fields and native form controls stay outside the shared preview lifecycle.
export function initLivePreview(config, nativeEditor, inlineLauncher, onStartupError) {
    const form = document.getElementById('post');
    if (!config || !form) return;
    let capturing = false;
    const inputs = guardPreviewInputs(config);
    const postInputs = classicPostInputs(config);
    const readPostDetails = () => postInputs.capture(new FormData(form), form);
    const observePostDetails = form.elements && typeof MutationObserver === 'function';
    const initialPostDetails = observePostDetails || postInputs.hasCustomFields ? readPostDetails() : undefined;
    const initialMeta = initialPostDetails?.meta ?? {};
    let lastPostDetails = JSON.stringify(initialPostDetails), postDetailsObserver;
    let acf;
    const editors = new Map();
    let destroyed = false;
    let savedDraft = config.savedDraftUrl ? { base: config.base, fields: undefined } : null;
    nativeEditor.title = document.getElementById('title')?.value ?? config.postTitle;
    function captureForm() {
        if (destroyed) throw new Error('This editor session has ended.');
        capturing = true;
        let values;
        try {
            window.tinymce?.triggerSave();
            // Native form submission uses CRLF; URLSearchParams would keep textarea line endings as-is.
            values = Array.from(new FormData(form), ([name, value]) => [
                name, typeof value === 'string' ? value.replace(/\r\n?|\n/g, '\r\n') : value,
            ]);
        } finally { capturing = false; }
        const data = new URLSearchParams();
        for (const [name, value] of values) {
            if (typeof value === 'string' && coreFields.includes(name)) data.append(name, value);
        }
        const { details, meta } = postInputs.capture(values, form);
        lastPostDetails = JSON.stringify({ details, meta });
        for (const [name, value] of Object.entries(details)) data.set(name, value);
        const edits = Object.entries(meta).filter(([key, value]) => !Object.hasOwn(initialMeta, key) || value !== initialMeta[key]);
        if (edits.length) data.set('post_meta', JSON.stringify(Object.fromEntries(edits)));
        inputs.run(() => acf?.appendFormFields(data, values));
        if (inputs.error) throw inputs.error;
        return { data, meta };
    }
    function previewRequest({ data, meta }, followChanges) {
        if (!followChanges) {
            data.set('base', config.base);
            return { data };
        }
        const coreValues = Object.fromEntries([...data].filter(([key]) => coreFields.includes(key))
            .map(([key, value]) => [key, { type: key === 'post_title' ? 'text' : 'html', value }]));
        for (const [key, value] of Object.entries(meta)) {
            const field = form.elements?.namedItem?.(config.postMeta[key].field);
            let type = 'value';
            if (config.postMeta[key].type === 'string') type = field?.classList?.contains('wp-editor-area') ? 'html' : 'text';
            coreValues[`meta:${key}`] = { type, value };
        }
        let hints = submittedValues(data, coreValues, form);
        try { hints = acf?.comparisonValues(hints, data) ?? hints; }
        catch { /* Optional hints do not prevent a valid preview. */ }
        const comparisonValues = Object.fromEntries(hints);
        const rowFields = new Set();
        for (const hint of Object.values(comparisonValues)) {
            if (hint?.type !== 'row-order' || !hint.fieldsByRow) continue;
            for (const fields of Object.values(hint.fieldsByRow).filter(Array.isArray)) for (const name of fields) {
                if (comparisonValues[name]?.type === 'html' && data.has(name)) rowFields.add(name);
            }
        }
        data.set('base', config.base);
        // PHP can truncate large forms; keep the optional hint after the required baseline.
        if (rowFields.size) data.set('mtflpp_row_text_fields', JSON.stringify([...rowFields]));
        // Preserve the actual submitted controls (including hidden and repeated values), not optional evidence.
        const rowSubmission = Object.values(comparisonValues).some((hint) => hint?.type === 'row-order')
            ? [...data].filter(([name]) => !['base', '_acf_nonce', 'mtflpp_row_text_fields'].includes(name))
            : undefined;
        if (config.previewRowEvidence) requestRowMarkers(data);
        return { data, comparisonValues, rowFields, rowSubmission };
    }
    function matchesSavedDraft(data) {
        return savedDraft && savedDraft.base === config.base && savedDraft.fields === data.toString();
    }
    nativeEditor.preparePreview = async (followChanges = true) => {
        const formData = captureForm();
        if (matchesSavedDraft(formData.data)) {
            // Keep the loaded fields as evidence for following the first live edit.
            const { comparisonValues, rowSubmission } = previewRequest(formData, followChanges);
            return { url: config.savedDraftUrl, comparisonValues, rowSubmission,
                stillMatches: () => matchesSavedDraft(captureForm().data) };
        }
        // Once the author has edits, use the normal live source and save coordination.
        savedDraft = null;
        const { data, comparisonValues, rowFields, rowSubmission } = previewRequest(formData, followChanges);
        const response = await fetch(config.endpoint, {
            method: 'POST', credentials: 'same-origin',
            headers: { 'X-WP-Nonce': config.nonce }, body: data,
        });
        const result = await response.json();
        if (!response.ok) throw Object.assign(new Error(result.message || config.strings.failed), { code: result.code });
        const stillMatches = () => {
            const current = previewRequest(captureForm(), followChanges);
            return current.data.toString() === data.toString() && (!followChanges
                || JSON.stringify(current.comparisonValues) === JSON.stringify(comparisonValues));
        };
        if (!followChanges) return { url: result.url, stillMatches };
        const displayValues = { ...comparisonValues };
        for (const name of rowFields) {
            const formatted = result.rowDisplayText?.[name];
            if (typeof formatted === 'string') displayValues[name] = { ...displayValues[name], formatted };
        }
        if (config.previewRowEvidence) addRowMarkers(displayValues, result.rowMarkers);
        return { url: result.url, comparisonValues: displayValues, rowSubmission, stillMatches };
    };
    let preview, mountFrame, waitingPanelTimer, nativePreviewError;
    function stopWaitingToMount() {
        clearTimeout(waitingPanelTimer);
        if (mountFrame !== undefined) window.cancelAnimationFrame(mountFrame);
        mountFrame = undefined;
        inlineLauncher?.removeEventListener('click', openWhileWaiting);
    }
    function mountPreview() {
        stopWaitingToMount();
        preview = createLivePreview(config, nativeEditor, {
            inlineLauncher,
            resolveRenderedRegions: config.previewRowEvidence ? resolveRowRegions : undefined,
        });
        const error = inputs.error || nativePreviewError;
        if (error) preview.resume(error);
        else preview.start();
    }
    function openWhileWaiting(event) {
        // Explicit opening can show the existing input-wait state before automatic startup.
        try {
            mountPreview();
            preview.openFromLauncher(event.detail === 0);
        } catch (error) {
            onStartupError(error);
        }
    }
    function handleChange(action) {
        if (capturing || destroyed) return;
        const waiting = inputs.run(() => acf && !acf.ready);
        if (!waiting && !inputs.error && savedDraft && savedDraft.fields === undefined) {
            // Capture before the panel opens, after ACF initializes its conditional fields.
            try { savedDraft.fields = captureForm().data.toString(); }
            catch { savedDraft = null; } // If we can't establish a clean baseline, use the normal live path.
        }
        const ready = !waiting && !inputs.error;
        const becameReady = nativeEditor.ready === false && ready;
        nativeEditor.ready = ready;
        nativeEditor.notReady = waiting ? config.strings.updating : '';
        nativeEditor.notReadyState = 'input-wait';
        if (!preview) {
            if (becameReady) {
                clearTimeout(waitingPanelTimer);
                // Yield one paint to the initialized editor before mounting the panel.
                mountFrame = window.requestAnimationFrame(() => {
                    mountFrame = window.requestAnimationFrame(() => {
                        try { mountPreview(); }
                        catch (error) { onStartupError(error); }
                    });
                });
            }
            return;
        }
        if (inputs.error) preview.resume(inputs.error);
        else if (waiting) preview.pause(nativeEditor.notReady, nativeEditor.notReadyState);
        else if (becameReady) preview.resume();
        else preview[action]();
    }
    const changed = (event) => handleChange(event?.type === 'change' && event.isTrusted && event.bubbles
        && ['text', 'search', 'email', 'url', 'tel', 'textarea'].includes(event.target?.type ?? '')
        ? 'recheck' : 'changed');
    const acfFieldChanged = () => handleChange('relatedChange');
    nativeEditor.onAutosave = changed;
    nativeEditor.beforePreview = () => {
        preview?.pause(config.strings.nativePreview);
        return preview?.pending;
    };
    nativeEditor.onPreview = (error, saved) => {
        const acfError = inputs.run(() => acf?.nativePreviewError(error, saved));
        nativePreviewError = inputs.error || error || acfError;
        preview?.resume(nativePreviewError);
    };
    function onEditorChange(editor, event) {
        // Visual-mode events come from the iframe, but not every TinyMCE field is a live input.
        const field = editor.getElement();
        if (!field || field.form !== form || !(coreFields.includes(field.name) || postInputs.customField(field.name)
            || (acf && field.name.startsWith('acf[')))) return;
        if (!capturing && savedDraft && savedDraft.fields === undefined && event?.type?.toLowerCase() === 'input') {
            savedDraft = null;
        }
        changed(event);
    }
    function watchEditor(editor) {
        if (destroyed || !editor || editors.has(editor)) return;
        const listener = (event) => onEditorChange(editor, event);
        editors.set(editor, listener);
        editor.on(richTextEvents, listener);
    }
    if (window.tinymce) {
        window.tinymce.editors.forEach(watchEditor);
        window.tinymce.on('AddEditor', onEditorAdded);
    }
    function onEditorAdded(event) { watchEditor(event.editor); }
    // Core may load TinyMCE after this entry, including on the first switch from Text to Visual.
    window.jQuery?.(document).on('tinymce-editor-init.mtflppClassicEditor', onEditorInitialized);
    function onEditorInitialized(event, editor) { watchEditor(editor); }
    function cancelNativeSave() {
        if (!nativeEditor.saving) return;
        nativeEditor.saving = false;
        changed();
    }
    nativeEditor.onSaveCancelled = cancelNativeSave;
    acf = inputs.run(() => setupClassicEditorAcf({
        config, form, changed, acfFieldChanged, watchEditor, cancelNativeSave,
    }));
    const destroyNative = nativeEditor.destroy;
    nativeEditor.destroy = () => {
        if (destroyed) return;
        destroyed = true;
        stopWaitingToMount();
        try { acf?.destroy(); } catch { /* Continue releasing native editor listeners. */ }
        form.removeEventListener('input', onFieldChange);
        form.removeEventListener('change', onFieldChange, true);
        form.removeEventListener('click', onPostDetailClick);
        postDetailsObserver?.disconnect();
        form.removeEventListener('click', onSaveClick, true);
        form.removeEventListener('submit', onSaveSubmit, true);
        window.removeEventListener('pagehide', onPageHide);
        document.removeEventListener?.('click', onRestoreBackup, true);
        window.tinymce?.off('AddEditor', onEditorAdded);
        window.jQuery?.(document).off('tinymce-editor-init.mtflppClassicEditor', onEditorInitialized);
        for (const [editor, listener] of editors) editor.off(richTextEvents, listener);
        editors.clear();
        destroyNative?.();
    };
    function onPageHide(event) { if (!event.persisted) nativeEditor.destroy(); }
    window.addEventListener('pagehide', onPageHide);
    nativeEditor.isValidating = () => inputs.run(() => acf?.isValidating()) ?? false;
    function onRestoreBackup(event) {
        if (!event.target.closest?.('#local-storage-notice .restore-backup')) return;
        // Core can restore title and excerpt directly without emitting form input events.
        savedDraft = null;
        changed();
    }
    if (savedDraft) document.addEventListener('click', onRestoreBackup, true);
    function onPostDetailsChange(event) {
        if (destroyed || capturing) return;
        const details = JSON.stringify(readPostDetails());
        if (details === lastPostDetails) return;
        lastPostDetails = details;
        if (savedDraft && savedDraft.fields === undefined) savedDraft = null;
        changed(event);
    }
    function onPostDetailClick(event) {
        // Cancel resets timestamp controls programmatically, without native change events.
        if (event.target.closest?.('#timestampdiv :is(.cancel-timestamp, .save-timestamp)')) onPostDetailsChange();
    }
    function onFieldChange(event) {
        const core = coreFields.includes(event.target.name);
        if (event.isTrusted && savedDraft && savedDraft.fields === undefined && (core || event.target.closest?.('.acf-field'))) {
            savedDraft = null;
        }
        if (event.target.name === 'post_title') {
            nativeEditor.title = event.target.value;
            preview?.setTitle(nativeEditor.title);
        }
        if (core) changed(event);
        else if (postInputs.watches(event.target.name)) onPostDetailsChange(event);
    }
    nativeEditor.onFieldChange = onFieldChange;
    form.addEventListener('input', onFieldChange);
    // Quicktags emits non-bubbling native change events after toolbar and media insertions.
    form.addEventListener('change', onFieldChange, true);
    form.addEventListener('click', onPostDetailClick);
    if (observePostDetails) {
        // Core replaces the featured-image box and rebuilds tag/category lists without native input events.
        postDetailsObserver = new MutationObserver((records) => {
            const selector = '#postimagediv, .tagsdiv .tagchecklist, .categorydiv .categorychecklist';
            if (records.some(({ target, addedNodes }) => target.closest?.(selector)
                || [...addedNodes].some((node) => node.matches?.(selector)))) onPostDetailsChange();
        });
        postDetailsObserver.observe(form, { childList: true, subtree: true });
    }

    let drainingNativeSave = false;
    function continueNativeSave(event, resume) {
        if (event.defaultPrevented) return;
        if (drainingNativeSave) {
            nativeEditor.deferredSaves?.add(event);
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
        }
        if (nativeEditor.saving) return;
        nativeEditor.saving = true;
        preview?.pause();
        const pending = preview?.pending || (nativeEditor.previewing ? nativeEditor.idle : null);
        if (!pending) return;
        nativeEditor.deferredSaves?.add(event);
        event.preventDefault();
        event.stopImmediatePropagation();
        drainingNativeSave = true;
        const proceed = () => {
            drainingNativeSave = false;
            if (!destroyed && nativeEditor.saving) resume();
        };
        pending.then(proceed, proceed);
    }
    function onSaveClick(event) {
        const control = event.target.closest('#publish, #save-post');
        if (control && !control.disabled && !control.classList.contains('disabled')) {
            continueNativeSave(event, () => control.click());
        }
    }
    function onSaveSubmit(event) {
        if (form.querySelector('#wp-preview')?.value === 'dopreview') return;
        continueNativeSave(event, () => form.requestSubmit(event.submitter || undefined));
    }
    form.addEventListener('click', onSaveClick, true);
    form.addEventListener('submit', onSaveSubmit, true);
    changed();
    if (nativeEditor.ready || inputs.error) mountPreview();
    else {
        if (inlineLauncher) {
            inlineLauncher.disabled = false;
            inlineLauncher.addEventListener('click', openWhileWaiting);
        }
        // Only a slow startup needs the waiting screen. Do not mount a remembered-closed panel.
        waitingPanelTimer = setTimeout(() => {
            try {
                if (shouldOpenPreviewPanel()) mountPreview();
            } catch (error) {
                onStartupError(error);
            }
        }, slowEditorDelay);
    }
}
