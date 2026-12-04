import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { runChromiumTests, testInChromium } from './helpers/chromium.mjs';
import { sourceForVm } from './helpers/modules.mjs';

const editorSource = await sourceForVm(new URL('../src/classic-editor.js', import.meta.url));
const termSource = await sourceForVm(new URL('../src/term-editor.js', import.meta.url));
const revisionsSource = await sourceForVm(new URL('../src/revision-browser.js', import.meta.url));
const failureSource = await sourceForVm(new URL('../src/panel/startup-error.js', import.meta.url));

function fixture(screen, { configured = true, formAvailable = true, fail = false } = {}) {
    const calls = [], removed = [], notices = [], errors = [];
    const launcher = {}, setupAcfTermEditor = () => {};
    const launcherId = { editor: 'mtflpp-publish-preview', term: 'mtflpp-term-preview' }[screen];
    const form = { querySelector: (selector) => selector === `#${launcherId} button` ? launcher : null };
    const native = { destroy: () => calls.push('destroy') };
    const config = { strings: { bootFailed: 'Unavailable' } };
    const pluginIds = ['mtflpp-panel', 'mtflpp-toggle'];
    if (launcherId) pluginIds.push(launcherId);
    const formId = screen === 'term' ? 'edittag' : 'post';
    const nodes = new Map(pluginIds.map((id) => [id, { remove: () => removed.push(id) }]));
    const context = {
        window: {
            jQuery: (ready) => ready(),
            meetTheFrontendLivePreviewPanel: configured ? config : null,
        },
        document: {
            querySelector: () => null,
            getElementById: (id) => id === formId ? (formAvailable ? form : null)
                : id === 'wpbody-content' ? { prepend: (node) => notices.push(node) } : nodes.get(id),
            createElement: () => ({ children: [], setAttribute() {}, append(node) { this.children.push(node); } }),
        },
        console: { error: (...args) => errors.push(args) },
    };
    const showStartupError = vm.runInNewContext(`(() => { ${failureSource}\nreturn showStartupError; })()`, context);
    context.imports = {
        './screens/classic-native-editor.js': { createNativeEditor(received, target) {
            assert.equal(received, config);
            assert.equal(target, form);
            calls.push('observe');
            return native;
        } },
        './screens/classic-editor.js': { initLivePreview(received, observer, button) {
            assert.equal(received, config);
            assert.equal(observer, native);
            assert.equal(button, launcher);
            calls.push('editor');
            if (fail) throw new Error('Fixture startup failure');
        } },
        './compatibility/acf-term-editor.js': { setupAcfTermEditor },
        './screens/term-editor.js': { initTermPreview(received, target, setup, button) {
            assert.equal(received, config);
            assert.equal(target, form);
            assert.equal(setup, setupAcfTermEditor);
            assert.equal(button, launcher);
            calls.push('term');
            if (fail) throw new Error('Fixture startup failure');
        } },
        './panel/startup-error.js': { showStartupError },
    };
    vm.runInNewContext(screen === 'term' ? termSource : editorSource, context);
    return { calls, removed, notices, errors };
}

test('the editor observes native operations and initializes synchronously without module loading gaps', () => {
    const h = fixture('editor');
    assert.deepEqual(h.calls, ['observe', 'editor']);
    assert.equal(h.errors.length, 0);
});

test('editor initialization failure detaches native observers and removes only plugin UI', () => {
    const h = fixture('editor', { fail: true });
    assert.deepEqual(h.calls, ['observe', 'editor', 'destroy']);
    assert.deepEqual(h.removed, ['mtflpp-panel', 'mtflpp-toggle', 'mtflpp-publish-preview']);
    assert.equal(h.notices[0].children[0].textContent, 'Unavailable');
    assert.equal(h.errors.length, 1);
});

for (const options of [{ configured: false }, { formAvailable: false }]) {
    test(`the editor entry is inert with ${JSON.stringify(options)}`, () => {
        const h = fixture('editor', options);
        assert.deepEqual(h.calls, []);
        assert.deepEqual(h.removed, []);
    });
}

test('term preview uses the button inside the native edit form', () => {
    const h = fixture('term');
    assert.deepEqual(h.calls, ['term']);
    assert.equal(h.errors.length, 0);
});

test('term preview startup failure removes its button and panel without touching the native form', () => {
    const h = fixture('term', { fail: true });
    assert.deepEqual(h.calls, ['term']);
    assert.deepEqual(h.removed, ['mtflpp-panel', 'mtflpp-toggle', 'mtflpp-term-preview']);
    assert.equal(h.notices[0].children[0].textContent, 'Unavailable');
});

const revisionCases = [
    { name: 'notices before the localized return link do not block startup' },
    { name: 'an unavailable native selection shows an error after the return link', modelAvailable: false },
    { name: 'an initialization exception shows an error after the return link', fail: true },
    { name: 'a missing return link never attaches the preview or error to a notice link', linkAvailable: false },
    { name: 'startup is inert without screen configuration', configured: false },
];

function browserRevisionHeaderTests(entry, startupError, cases) {
    const results = [];
    const showStartupError = new Function(`${startupError}\nreturn showStartupError;`)();
    const run = new Function('imports', entry);
    for (const { name, configured = true, modelAvailable = true, linkAvailable = true, fail = false } of cases) {
        try {
            const content = document.createElement('div');
            content.id = 'wpbody-content';
            // Core moves admin notices after the heading when the page has no .wp-header-end.
            content.innerHTML = `<div class="wrap">
                <h1 class="long-header">Compare revisions</h1>
                <div class="notice"><p><a href="/help">Native notice</a></p></div>
                <div class="notice"><p>Another native notice</p></div>
                ${linkAvailable ? '<a id="return-link" href="post.php">Zurück zum Editor</a>' : ''}
                <div id="native-comparison"><button id="restore">Restore</button></div>
            </div><div id="mtflpp-panel"></div><div id="mtflpp-toggle"></div>`;
            document.body.append(content);
            const backLink = content.querySelector('#return-link');
            const comparison = content.querySelector('#native-comparison');
            const restore = comparison.querySelector('#restore');
            const notices = [...content.querySelectorAll('.notice')];
            const model = { get() {}, on() {}, off() {} };
            window.jQuery = (ready) => ready();
            window.wp = modelAvailable ? { revisions: { view: { frame: { model } } } } : {};
            const config = { strings: { bootFailed: 'Unavailable' } };
            window.meetTheFrontendLivePreviewPanel = configured ? config : null;
            const calls = [];
            run({
                './panel/startup-error.js': { showStartupError },
                './screens/revision-browser.js': { initRevisionPreview(...args) {
                    calls.push(args);
                    if (fail) throw new Error('Fixture startup failure');
                } },
            });
            const canInitialize = configured && modelAvailable && linkAvailable;
            if (calls.length !== Number(canInitialize)
                || calls.some(([received, selection, anchor]) => received !== config || selection !== model || anchor !== backLink)) {
                throw new Error('Expected startup only with the native selection and return link.');
            }
            const alerts = content.querySelectorAll('[role="alert"]');
            const panel = content.querySelector('#mtflpp-panel');
            const launcher = content.querySelector('#mtflpp-toggle');
            const shouldFail = configured && (!canInitialize || fail);
            if (shouldFail) {
                const [notice] = alerts;
                if (alerts.length !== 1 || notice.textContent !== 'Unavailable' || panel || launcher) {
                    throw new Error('Expected one startup error and removal of plugin UI.');
                }
                if (linkAvailable && (backLink.nextElementSibling !== notice || notice.nextElementSibling !== comparison)) {
                    throw new Error('Expected the error between the return link and the comparison.');
                }
                if (notices.some((nativeNotice) => nativeNotice.contains(notice))) {
                    throw new Error('The startup error must not be inserted inside a native notice.');
                }
            } else if (alerts.length || !panel || !launcher) {
                throw new Error('Startup must leave the panel and launcher available without showing an error.');
            }
            if (!restore.isConnected || notices.some((nativeNotice) => !nativeNotice.isConnected)) {
                throw new Error('Native notices and restore controls must remain in place.');
            }
            results.push({ name });
        } catch (error) {
            results.push({ name, error: error.message });
        } finally {
            document.getElementById('wpbody-content')?.remove();
        }
    }
    return results;
}

testInChromium('classic revision header with WordPress admin notices', (t) => runChromiumTests(t, {
    script: `(${browserRevisionHeaderTests})(${JSON.stringify(revisionsSource)}, ${JSON.stringify(failureSource)}, ${JSON.stringify(revisionCases)})`,
    count: revisionCases.length,
}));
