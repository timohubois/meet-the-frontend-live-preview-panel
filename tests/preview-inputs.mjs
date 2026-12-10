import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { sourceForVm } from './helpers/modules.mjs';
import { previewInputImports } from './helpers/preview-inputs.mjs';

test('submission hints include owned text/choices and repeated hidden values only for order', () => {
    const controls = [
        ['note', 'input', 'text'], ['rich', 'textarea', 'textarea'], ['toggle', 'input', 'checkbox'],
        ['choice', 'select', 'select-one'], ['nonce', 'input', 'hidden'], ['attachment', 'input', 'hidden'],
        ['attachments[]', 'input', 'hidden'], ['password', 'input', 'password'],
        ['unsubmitted', 'input', 'text'], ['repeated', 'input', 'text'], ['__proto__', 'input', 'text'],
    ].map(([name, localName, type]) => ({ name, localName, type, value: 'Later UI state',
        classList: { contains: () => name === 'rich' } }));
    const context = { URLSearchParams, document: { querySelectorAll: () => controls } };
    const { submittedValues } = previewInputImports(context)['./preview-inputs.js'];
    const body = new URLSearchParams([
        ['note', 'Captured note'], ['rich', '<p>Captured rich text</p>'], ['toggle', '0'], ['toggle', '1'],
        ['choice', 'image-id'], ['nonce', 'nonce'], ['attachment', '123'],
        ['attachments[]', '215'], ['attachments[]', '123'], ['attachments[]', '215'], ['password', 'secret'],
        ['repeated', 'one'], ['repeated', 'two'], ['__proto__', 'Safe name'],
    ]);
    const values = Object.fromEntries(submittedValues(body, {
        post_title: { type: 'text', value: 'Title' }, content: { type: 'html', value: '<p>Content</p>' },
        featured_media: { type: 'value', value: 17 },
    }, context.document));
    assert.equal(values.content.type, 'html');
    assert.equal(values.post_title.type, 'text');
    assert.equal(values.featured_media.type, 'value');
    assert.equal(values.note.value, 'Captured note');
    assert.equal(values.rich.type, 'html');
    assert.equal(values.toggle.type, 'value');
    assert.deepEqual(JSON.parse(values.toggle.value), ['0', '1']);
    assert.equal(values.choice.type, 'value');
    assert.equal(values.repeated.type, 'value');
    assert.equal(values['attachments[]'].type, 'order');
    assert.deepEqual(JSON.parse(values['attachments[]'].value), ['215', '123', '215']);
    assert.deepEqual(JSON.parse(values['attachments[]'].members), ['123', '215', '215']);
    for (const name of ['nonce', 'attachment', 'password', 'unsubmitted']) assert.equal(Object.hasOwn(values, name), false);
    assert.equal(Object.hasOwn(values, '__proto__'), true);
    assert.equal(values.__proto__.value, 'Safe name');
});

test('submission hints preserve core field types supplied by the screen owner', () => {
    const context = { URLSearchParams, document: { querySelectorAll: () => [] } };
    const { submittedValues } = previewInputImports(context)['./preview-inputs.js'];
    const content = { type: 'text', value: '<strong>Literal markup</strong>' };
    const title = { type: 'html', value: '<em>Owner supplied</em>' };
    const values = Object.fromEntries(submittedValues(null, { content, post_title: title }, context.document));
    assert.equal(values.content, content, 'Core names must not trigger shared reclassification.');
    assert.equal(values.post_title, title);
});


const classicSource = await sourceForVm(new URL('../src/screens/classic-editor.js', import.meta.url));

function classicFixture({ entries = [], controls = [], previewRowEvidence = false, response = {}, ready = true, acfEnabled = true,
    browserAcf = true, opensByDefault = true, fields: overrides = {}, savedDraftUrl } = {}) {
    const calls = [], requests = [], actions = new Map(), frames = new Map(), timers = new Map(), launcherEvents = new Map();
    const documentEvents = new Map();
    let destroyed = 0, acfDestroyed = 0, resolveRegions, nextFrame = 0, nextTimer = 0, now = 0;
    const native = { destroy: () => destroyed++ };
    const launcher = {
        disabled: true,
        addEventListener: (type, callback) => launcherEvents.set(type, callback),
        removeEventListener(type, callback) { if (launcherEvents.get(type) === callback) launcherEvents.delete(type); },
    };
    const form = {
        querySelectorAll: () => controls,
        addEventListener() {},
        removeEventListener() {},
    };
    const config = { base: 'baseline', savedDraftUrl, acfEnabled, previewRowEvidence,
        strings: { integrationFailed: 'Integration failed', acfUnavailable: 'ACF unavailable', updating: 'Updating preview…' } };
    const context = {
        URLSearchParams, document: { getElementById: (id) => id === 'post' ? form : null,
            addEventListener: (type, callback) => documentEvents.set(type, callback),
            removeEventListener: (type) => documentEvents.delete(type),
        },
        setTimeout(callback, delay) { timers.set(++nextTimer, { callback, at: now + delay }); return nextTimer; },
        clearTimeout: (id) => timers.delete(id),
        window: { addEventListener() {}, removeEventListener() {}, jQuery: () => ({ on() {}, off() {} }),
            requestAnimationFrame: (callback) => (frames.set(++nextFrame, callback), nextFrame),
            cancelAnimationFrame: (id) => frames.delete(id),
            ...(browserAcf ? { acf: {
                didAction: () => ready,
                addAction(name, callback) { actions.set(name, callback); },
                removeAction(name, callback) { if (actions.get(name) === callback) actions.delete(name); },
            } } : {}),
        },
        FormData: class { *[Symbol.iterator]() { yield* entries; } },
        fetch: async (url, options) => {
            requests.push(options.body);
            return { ok: true, json: async () => ({ url: '/preview', ...response }) };
        },
    };
    context.imports = {
        ...previewInputImports(context, { initAcf: () => ({
            accepts: (name) => name.startsWith('acf[') || name.startsWith('_acf_'),
            layoutOrders: (values) => values,
            destroy() { acfDestroyed++; },
            ...overrides,
        }) }),
        '../panel/window.js': { shouldOpenPreviewPanel: () => opensByDefault },
        '../preview/live-preview.js': { createLivePreview: (config, native, { resolveRenderedRegions }) => {
            resolveRegions = resolveRenderedRegions;
            return {
                start() { calls.push(['start', native.ready]); },
                openFromLauncher() { calls.push(['open', native.ready]); },
                pause(reason, state) { calls.push(['pause', reason, state]); },
                changed() { calls.push(['changed', native.ready]); },
                resume(error) { calls.push(error ? ['error', error.message] : ['resume', native.ready]); },
            };
        } },
    };
    vm.runInNewContext(`${classicSource}\ninitLivePreview`, context)(config, native, launcher, (error) => { throw error; });
    return { native, config, calls, requests, actions, launcher, resolveRegions, get destroyed() { return destroyed; },
        restoreBackup: () => documentEvents.get('click')?.({ target: { closest: () => true } }),
        open: () => launcherEvents.get('click')?.(),
        paint() { for (const [id, callback] of [...frames]) if (frames.delete(id)) callback(); },
        wait(ms) {
            now += ms;
            for (const [id, { callback, at }] of [...timers]) if (at <= now && timers.delete(id)) callback();
        },
        get acfDestroyed() { return acfDestroyed; } };
}

test('an unchanged Classic draft uses the saved URL; the first ACF edit switches to normal live previews', async () => {
    const field = 'acf[field_note]';
    const entries = [['post_title', 'Saved title'], [field, 'Saved field']];
    const controls = [{ name: field, type: 'text', classList: { contains: () => false } }];
    const h = classicFixture({ entries, controls, savedDraftUrl: '/saved-draft' });
    try {
        const initial = await h.native.preparePreview();
        assert.equal(initial.url, '/saved-draft');
        assert.equal(initial.comparisonValues[field].value, 'Saved field', 'Follow the first edit from the saved values.');
        const unfollowed = await h.native.preparePreview(false);
        assert.equal(unfollowed.url, '/saved-draft');
        assert.equal(unfollowed.comparisonValues, undefined);
        assert.equal(h.requests.length, 0, 'Opening or refreshing saved content must not write an internal revision.');
        assert.equal(initial.stillMatches(), true);
        entries[1][1] = 'Unsaved field';
        assert.equal(initial.stillMatches(), false);
        assert.equal((await h.native.preparePreview()).url, '/preview');
        assert.equal(h.requests[0].get(field), 'Unsaved field');
        entries[1][1] = 'Saved field';
        assert.equal((await h.native.preparePreview()).url, '/preview', 'Stay on the live path once the editor has changed.');
    } finally { h.native.destroy(); }
});

for (const reason of ['early input', 'restored browser backup', 'new saved baseline']) {
    test(`Classic does not treat ${reason} as an unchanged loaded draft`, async () => {
        const waiting = ['early input', 'restored browser backup'].includes(reason);
        const entries = [['post_title', 'Saved title']];
        const h = classicFixture({ entries, savedDraftUrl: '/saved-draft', ready: !waiting });
        try {
            if (reason === 'early input') h.native.onFieldChange({ isTrusted: true, target: { name: 'post_title' } });
            if (reason === 'restored browser backup') h.restoreBackup();
            if (waiting) { entries[0][1] = 'Unsaved title'; h.actions.get('ready')(); }
            if (reason === 'new saved baseline') h.config.base = 'new base';
            assert.equal((await h.native.preparePreview()).url, '/preview');
            assert.equal(h.requests[0].get('post_title'), entries[0][1]);
        } finally { h.native.destroy(); }
    });
}

test('Classic captures the native form once, preserving ACF entries and excluding template rows', async () => {
    const note = 'acf[field_note]', repeat = '_acf_fields[group][]';
    const entries = [['content', '<p>Captured content</p>'], [note, ''], [repeat, 'first'], [repeat, 'second'],
        ['acf[field_rows][acfcloneindex][field_note]', 'Template'], ['unrelated', 'ignored']];
    const controls = [{ name: note, type: 'text', classList: { contains: () => false } }];
    const h = classicFixture({ entries, controls });
    const capture = h.native.preparePreview();
    entries[0][1] = '<p>Newer editor state</p>';
    const result = await capture;
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].get('content'), '<p>Captured content</p>');
    assert.equal(h.requests[0].get(note), '');
    assert.deepEqual(h.requests[0].getAll(repeat), ['first', 'second']);
    assert.deepEqual([...h.requests[0].keys()], ['content', note, repeat, repeat, 'base']);
    assert.equal(result.comparisonValues.content.type, 'html');
    assert.equal(result.comparisonValues[note].value, '');
    assert.equal(result.comparisonValues[note].acfPlainText, true);
    h.native.destroy(); h.native.destroy();
    assert.equal(h.acfDestroyed, 1);
    assert.equal(h.destroyed, 1);
});

test('Classic submits native form line endings for core fields and ACF values', async () => {
    const field = 'acf[field_text]';
    const raw = 'first\nsecond\r\nthird\rfourth';
    const normalized = 'first\r\nsecond\r\nthird\r\nfourth';
    const h = classicFixture({
        entries: [['content', raw], [field, raw], ['acf[field_file]', { name: 'not-submitted.txt' }]],
        controls: [{ name: field, localName: 'textarea', classList: { contains: () => false } }],
    });
    try {
        const { comparisonValues, stillMatches } = await h.native.preparePreview(true);
        assert.deepEqual([...h.requests[0]], [['content', normalized], [field, normalized], ['base', 'baseline']]);
        assert.equal(comparisonValues.content.value, normalized);
        assert.equal(comparisonValues[field].value, normalized);
        assert.equal(stillMatches(), true);
    } finally { h.native.destroy(); }
});

test('Classic ACF allows the editor to paint after readiness before mounting the preview', () => {
    const h = classicFixture({ ready: false });
    assert.equal(h.native.ready, false);
    assert.equal(h.launcher.disabled, false);
    assert.equal(h.native.beforePreview(), undefined, 'Native Preview has no live write to drain yet.');
    h.wait(2799);
    assert.deepEqual(h.calls, []);
    h.actions.get('ready')();
    h.wait(1);
    assert.equal(h.native.ready, true);
    h.paint();
    assert.deepEqual(h.calls, []);
    h.paint();
    assert.deepEqual(h.calls, [['start', true]]);
    h.native.destroy();
    assert.equal(h.actions.size, 0);
});

test('Classic shows the waiting panel only after a slow ACF startup and resumes it on readiness', () => {
    const h = classicFixture({ ready: false });
    h.wait(2799);
    assert.deepEqual(h.calls, []);
    h.wait(1);
    assert.deepEqual(h.calls, [['start', false]], 'Start with incomplete inputs, without a manual open.');
    assert.equal(h.native.notReadyState, 'input-wait');
    h.actions.get('ready')();
    assert.deepEqual(h.calls, [['start', false], ['resume', true]], 'Resume the same panel rather than remounting.');
    h.native.destroy();
});

test('Classic does not mount a remembered-closed panel during a slow ACF startup', () => {
    const h = classicFixture({ ready: false, opensByDefault: false });
    h.wait(3000);
    assert.deepEqual(h.calls, []);
    h.actions.get('ready')();
    h.paint();
    h.paint();
    assert.deepEqual(h.calls, [['start', true]], 'Only mount after readiness, without explicitly opening.');
    h.native.destroy();
});

test('Classic opens on request while ACF is still preparing its inputs', () => {
    const h = classicFixture({ ready: false });
    h.open();
    h.wait(3000);
    assert.deepEqual(h.calls, [['start', false], ['open', false]]);
    h.actions.get('ready')();
    h.paint();
    h.paint();
    assert.deepEqual(h.calls, [['start', false], ['open', false], ['resume', true]]);
    h.native.destroy();
});

test('Classic without waiting ACF mounts immediately', () => {
    for (const options of [{ ready: false, acfEnabled: false }, { ready: true }]) {
        const h = classicFixture(options);
        assert.deepEqual(h.calls, [['start', true]]);
        h.native.destroy();
    }
});

test('leaving Classic cancels the slow startup timer before ACF is ready', () => {
    const h = classicFixture({ ready: false });
    h.native.destroy();
    h.wait(2800);
    assert.deepEqual(h.calls, []);
});

test('leaving Classic cancels a preview mount queued after ACF readiness', () => {
    const h = classicFixture({ ready: false });
    h.actions.get('ready')();
    h.paint();
    h.native.destroy();
    h.paint();
    h.open();
    assert.deepEqual(h.calls, []);
});

test('missing Classic ACF APIs pause the panel without starting preview writes', async () => {
    const h = classicFixture({ browserAcf: false });
    assert.equal(h.native.ready, false);
    assert.deepEqual(h.calls, [['error', 'ACF unavailable']]);
    await assert.rejects(h.native.preparePreview(), { code: 'mtflpp_integration_failed' });
    assert.equal(h.requests.length, 0);
    h.native.destroy();
    assert.equal(h.destroyed, 1);
});

test('Classic rendered row evidence adds optional evidence after native form data and the baseline', async () => {
    const path = 'acf[field_rows]', row = `${path}[row-0][acf_fc_layout]`, name = `${path}[row-0][field_body]`;
    const label = `${path}[row-0][field_label]`, other = 'acf[field_unrelated]', key = 'acf-layout-order:' + path;
    const raw = "The editor's options...", formatted = '<p>The editor&#8217;s options&#8230;</p>';
    const controls = [name, label, other].map((field) => ({
        name: field, localName: 'textarea', classList: { contains: () => field !== label },
    }));
    const markers = { [row]: 'a'.repeat(64) };
    const h = classicFixture({
        previewRowEvidence: true, controls,
        entries: [[row, 'text'], [name, raw], [label, 'Label'], [other, 'Unrelated']],
        fields: { layoutOrders: (values) => values.set(key, { type: 'row-order', fieldsByRow: { [row]: [name, label, 'missing'] } }) },
        response: { rowDisplayText: { [name]: formatted, [other]: '<p>Unrelated</p>' }, rowMarkers: { [key]: markers } },
    });
    assert.equal(typeof h.resolveRegions, 'function');
    const { comparisonValues, rowSubmission } = await h.native.preparePreview(true);
    assert.deepEqual([...h.requests[0].keys()].slice(-3), ['base', 'mtflpp_row_text_fields', 'mtflpp_row_markers']);
    assert.deepEqual(JSON.parse(h.requests[0].get('mtflpp_row_text_fields')), [name]);
    assert.equal(h.requests[0].get(name), raw);
    assert.equal(comparisonValues[name].value, raw);
    assert.equal(comparisonValues[name].formatted, formatted);
    assert.equal(comparisonValues[other].formatted, undefined);
    assert.equal(comparisonValues[key].rowMarkers, markers);
    assert.equal(rowSubmission.some(([field]) => field === 'mtflpp_row_markers'), false);
    const disabled = await h.native.preparePreview(false);
    assert.equal(h.requests[1].has('mtflpp_row_text_fields'), false);
    assert.equal(h.requests[1].has('mtflpp_row_markers'), false);
    assert.equal(disabled.comparisonValues, undefined);
    assert.equal(h.requests[1].get(name), raw, 'Disabling following does not change the preview inputs.');
    assert.equal(disabled.stillMatches(), true, 'Native commit checks still compare the submitted fields.');
    assert.equal(h.requests.length, 2);
    h.native.destroy();
});
