import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { browserBundle, testInChromium, withChromiumInput, withChromiumPage } from './helpers/chromium.mjs';
import { panelStrings } from './helpers/panel-strings.mjs';

async function withDrawer(t, shell, run, entry = 'block-editor') {
    const bundleUrl = await browserBundle(t, new URL('../src/panel/window.js', import.meta.url), 'preview');
    const bundle = await readFile(new URL(bundleUrl), 'utf8');
    const css = await Promise.all(['../node_modules/@wordpress/components/build-style/style.css', `../build/${entry}.css`]
        .map((path) => readFile(new URL(path, import.meta.url), 'utf8')));
    const html = `<!doctype html><style>${css.join('\n')}
        ${shell}
        <div id="mtflpp-toggle" class="mtflpp-launcher" data-title="Live preview" hidden></div>
        <section id="mtflpp-panel" class="mtflpp-panel" hidden>
        <header class="mtflpp-header"><div class="mtflpp-move-control"></div><div class="mtflpp-refresh-control"></div>
        <div class="mtflpp-titlebar"><h2 class="mtflpp-caption"></h2></div><div class="mtflpp-controls"></div></header>
        <div class="mtflpp-feedback"></div><div class="mtflpp-viewport"><div class="mtflpp-canvas"><div class="mtflpp-canvas-space">
        <div class="mtflpp-stage"></div></div></div><div class="mtflpp-empty"></div><div class="mtflpp-pip-control"></div></div>
        <footer class="mtflpp-devicebar"><div class="mtflpp-device-controls"></div><span class="mtflpp-dimensions"><span class="mtflpp-dimensions-text"></span></span>
        <div class="mtflpp-fit-control"></div></footer><div class="mtflpp-resize-control"><button class="mtflpp-resize" aria-label="Resize preview" aria-describedby="mtflpp-resize-help"></button>
        <span class="mtflpp-resize-help" id="mtflpp-resize-help" role="tooltip">Resize the window.</span></div>
        <span class="mtflpp-sr-only" role="status"></span></section>`;
    await withChromiumPage(html, ({ url, args }) => withChromiumInput(t, url, args, async ({ send, evaluate }) => {
        await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
        // The initial about:blank document can also be complete. Wait for the fixture itself.
        const ready = `location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`;
        for (let i = 0; i < 500 && !(await evaluate(ready)); i++) await delay(10);
        assert.equal(await evaluate(ready), true, 'Chromium must load the drawer fixture.');
        // Execute synchronously through the driver so bundle errors fail at their source.
        await evaluate(bundle);
        await evaluate(`(() => {
            window.panel = document.getElementById('mtflpp-panel');
            window.updates = 0;
            window.view = preview.createPreviewPanel(${JSON.stringify(panelStrings)}, { postTitle: 'Draft', onRefresh: () => updates++ });
            view.setVisible(true);
            window.rect = () => { const { left, bottom, width, height } = panel.getBoundingClientRect(); return [left, bottom, width, height]; };
            window.collapse = () => panel.querySelector('[data-action="sheet"]').click();
        })()`);
        const paint = () => evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
        await run({ send, evaluate, paint });
    }));
}

// Exercise the real controls and pointer capture. The editor shell owns all four boundaries.
testInChromium('collapsed preview drags within the block editor without covering Meta Boxes', async (t) => {
    await withDrawer(t, `
        .interface-interface-skeleton__content { position:fixed; inset:60px 240px 30px 0 }
        .edit-post-meta-boxes-main { position:absolute; inset:auto 0 0; height:160px }
        </style><body class="block-editor-page"><div id="editor"><div class="interface-interface-skeleton__content">
        <div id="boxes" class="edit-post-meta-boxes-main"></div></div></div>`, async ({ send, evaluate, paint }) => {
        const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
        const drag = async (x, y, toX, toY) => {
            await mouse('mousePressed', x, y);
            await mouse('mouseMoved', toX, toY);
            await paint();
            await mouse('mouseReleased', toX, toY);
        };
        await paint();
        // The native divider occupies the pixel immediately above boxes.top (710).
        assert.deepEqual(await evaluate('rect()'), [544, 709, 480, 393]);
        assert.deepEqual(await evaluate(`Array.from(panel.querySelectorAll('.mtflpp-controls button'), b => [b.dataset.action,b.offsetWidth])`),
            [['actions', 32], ['mode', 32], ['sheet', 32]]);
        assert.equal(await evaluate(`getComputedStyle(panel.querySelector('[data-action="sheet"]')).color === getComputedStyle(panel.querySelector('[data-action="mode"]')).color`), true);
        assert.deepEqual(await evaluate('collapse(); rect()'), [744, 709, 280, 44]);
        await drag(884, 688, 520, 688);
        assert.deepEqual(await evaluate('rect()'), [380, 709, 280, 44], 'Release must not also trigger a click.');
        await drag(520, 688, 156, 688);
        assert.deepEqual(await evaluate('rect()'), [16, 709, 280, 44]);
        await drag(156, 688, 490, 180);
        assert.deepEqual(await evaluate('rect()'), [250, 551, 480, 393]);
        assert.equal(await evaluate('view.visible && !document.querySelector(".mtflpp-drop-preview")'), true);
        await evaluate('boxes.style.height="540px"');
        await paint();
        assert.deepEqual(await evaluate('rect()'), [16, 329, 280, 44]);
        assert.deepEqual(await evaluate('view.setVisible(false); view.setVisible(true); rect()'), [16, 329, 280, 44],
            'Reopening above the same tall pane reapplies the temporary collapse.');
        assert.deepEqual(await evaluate('collapse(); view.setVisible(true); rect()'), [250, 329, 480, 269],
            'An explicit expansion can still use the available space.');
        await evaluate('boxes.style.height="160px"');
        await paint();
        assert.deepEqual(await evaluate('rect()'), [250, 551, 480, 393]);

        await evaluate(`panel.querySelector('[data-action="actions"]').click()`);
        await paint();
        await evaluate(`Array.from(document.querySelectorAll('[role="menuitemradio"]')).find(item => item.textContent.includes('Bottom drawer')).click()`);
        await paint();
        assert.deepEqual(await evaluate('rect()'), [0, 709, 1039, 325]);
        const chevron = () => evaluate(`panel.querySelector('[data-action="sheet"] svg path').getAttribute('d')`);
        const openIcon = await chevron();
        await evaluate(`panel.querySelector('[data-action="mode"]').click()`);
        assert.equal(await evaluate('panel.classList.contains("mtflpp-expanded")'), true);
        assert.equal(await chevron(), openIcon, 'Expansion keeps the drawer’s open chevron.');
        await evaluate('collapse()');
        assert.notEqual(await chevron(), openIcon, 'Collapsing from expanded must change the rendered icon.');
        await evaluate('collapse()');
        assert.equal(await chevron(), openIcon);
        const captionStart = () => evaluate('panel.querySelector(".mtflpp-caption").getBoundingClientRect().left');
        assert.equal(await captionStart(), 24);
        assert.equal(await evaluate('panel.querySelector("header").offsetHeight'), 32);
        const gripTransition = () => evaluate(`getComputedStyle(panel.querySelector('header'), '::after').transitionDuration`);
        assert.equal(await gripTransition(), '0.3s');
        await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
        assert.equal(await gripTransition(), '0s');
        await send('Emulation.setEmulatedMedia', { features: [] });
        // The divider is painted outside the drawer. Its computed border survives even when clipped.
        const divider = async () => {
            const y = await evaluate('panel.getBoundingClientRect().top - 1');
            const { data } = await send('Page.captureScreenshot', {
                format: 'png', clip: { x: 100, y, width: 32, height: 1, scale: 1 },
            });
            return data;
        };
        const beforeResize = await divider();
        await mouse('mousePressed', 520, 400);
        await mouse('mouseMoved', 520, 360);
        await paint();
        assert.equal(await divider(), beforeResize, 'The top divider stays visible during resizing.');
        await mouse('mouseReleased', 520, 360);
        assert.deepEqual(await evaluate('rect()'), [0, 709, 1039, 365], 'The centered grip resizes without undocking.');
        const key = async (key, code) => {
            for (const type of ['keyDown', 'keyUp']) {
                await send('Input.dispatchKeyEvent', { type, key, windowsVirtualKeyCode: code });
            }
        };
        const gripState = () => evaluate(`(() => {
            const grip = panel.querySelector('.mtflpp-resize');
            return [grip.getAttribute('role'), grip.getAttribute('aria-valuenow'), grip.getAttribute('aria-controls')];
        })()`);
        assert.deepEqual(await gripState(), ['separator', '70', 'mtflpp-panel']);
        await evaluate("panel.querySelector('.mtflpp-resize').focus()");
        await key('ArrowUp', 38);
        assert.equal((await evaluate('rect()'))[3], 385);
        assert.equal((await gripState())[1], '74');
        const { root } = await send('DOM.getDocument');
        const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '.mtflpp-resize' });
        const { nodes: [grip] } = await send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
        assert.deepEqual([grip.role.value, grip.name.value, grip.value.value], ['separator', 'Resize preview', 74]);
        assert.match(grip.description.value, /up and down arrow keys/);
        await key('ArrowDown', 40);
        await key('Enter', 13);
        assert.deepEqual(await gripState(), ['separator', '0', 'mtflpp-panel']);
        assert.equal(await evaluate('document.activeElement.matches(".mtflpp-resize")'), true);
        assert.equal(await evaluate('panel.querySelector(".mtflpp-resize-help").getBoundingClientRect().bottom <= panel.getBoundingClientRect().top'), true);
        await key('Enter', 13);
        assert.deepEqual(await gripState(), ['separator', '70', 'mtflpp-panel']);
        assert.equal((await evaluate('rect()'))[3], 365);
        const focusStyle = () => evaluate(`(() => {
            const button = document.activeElement;
            const style = getComputedStyle(button);
            return [button.dataset.action, style.outlineStyle, parseFloat(style.outlineOffset)];
        })()`);
        await mouse('mousePressed', 1015, 360);
        await mouse('mouseReleased', 1015, 360);
        assert.deepEqual((await focusStyle()).slice(0, 2), ['sheet', 'none'], 'Clicking Collapse leaves no outline.');
        await key(' ', 32);
        await key('Tab', 9);
        await evaluate(`panel.querySelector('[data-action="actions"]').focus()`);
        assert.deepEqual(await focusStyle(), ['actions', 'solid', -2], 'Keyboard focus stays inside the drawer.');
        await key('Tab', 9);
        await key('Tab', 9);
        await key(' ', 32);
        assert.deepEqual(await focusStyle(), ['sheet', 'solid', -2], 'Collapse preserves keyboard focus.');
        assert.deepEqual(await evaluate('rect()'), [0, 709, 1039, 32]);
        assert.equal(await captionStart(), 24);
        assert.equal(await evaluate('panel.querySelector(".mtflpp-move-control").offsetWidth'), 0);
        assert.deepEqual(await evaluate(`(() => {
            const edge = getComputedStyle(panel, '::before');
            const button = panel.querySelector('[data-action="sheet"]').getBoundingClientRect();
            return [getComputedStyle(panel).borderRadius, edge.borderRadius, edge.borderRightWidth,
                boxes.getBoundingClientRect().right - button.left - button.width / 2];
        })()`), ['0px', '0px', '0px', 24], 'Align with the native Meta Boxes chevron and sidebar divider.');
        await drag(520, 688, 864, 688);
        assert.deepEqual(await evaluate('rect()'), [0, 709, 1039, 32], 'The grey handle never undocks a collapsed drawer.');
        const trackGrip = async (from, positions) => {
            await mouse('mousePressed', 520, from);
            for (const y of positions) {
                await mouse('mouseMoved', 520, y);
                await paint();
                assert.deepEqual(await evaluate('rect()'), [0, 709, 1039, 709 - y + 16],
                    'The grip tracks the pointer through the previous minimum height in both directions.');
            }
            await mouse('mouseReleased', 520, positions.at(-1));
        };
        await trackGrip(693, [670, 624, 565, 505, 360]);
        assert.deepEqual(await evaluate('rect()'), [0, 709, 1039, 365]);
        await trackGrip(360, [505, 565, 624, 670, 693]);
        assert.deepEqual(await evaluate('rect()'), [0, 709, 1039, 32]);
        await mouse('mousePressed', 520, 690);
        await mouse('mouseReleased', 520, 690);
        assert.deepEqual(await evaluate('rect()'), [0, 709, 1039, 365], 'Drag-to-collapse retains the previous height.');
        await drag(80, 359, 360, 170);
        const floating = await evaluate('rect()');
        assert.deepEqual(floating.slice(2), [480, 393]);
        assert.deepEqual(await gripState(), [null, null, null], 'The floating window resizes in two dimensions, not as a separator.');
        assert.equal(await evaluate('panel.querySelector(".mtflpp-resize-help").textContent'), 'Resize the window.');
        const target = () => evaluate(`(() => {
            const marker = document.querySelector('.mtflpp-drop-preview:not([hidden])');
            if (!marker) return null;
            const {left, bottom, width, height} = marker.getBoundingClientRect();
            return [marker.dataset.label, left, bottom, width, height];
        })()`);
        await mouse('mousePressed', 360, 170);
        await mouse('mouseMoved', 320, 550);
        await paint();
        assert.deepEqual(await target(), ['Bottom center', 280, 709, 480, 393]);
        for (const y of [630, 705, 765, 895]) {
            await mouse('mouseMoved', 320, y);
            await paint();
            assert.deepEqual(await target(), ['Bottom drawer', 0, 709, 1039, 365],
                'The drawer remains above Meta Boxes even when the pointer overshoots the canvas.');
        }
        await mouse('mouseMoved', 320, 550);
        await paint();
        assert.deepEqual(await target(), ['Bottom center', 280, 709, 480, 393]);
        await mouse('mouseMoved', 320, 210);
        await paint();
        assert.equal(await target(), null);
        await key('Escape', 27);
        await mouse('mouseReleased', 320, 210);
        assert.deepEqual(await evaluate('rect()'), floating);
        await drag(360, 170, 320, 895);
        assert.deepEqual(await evaluate('rect()'), [0, 709, 1039, 365]);
        assert.equal(await target(), null);
        await evaluate('collapse()');
        await drag(80, 688, 864, 688);
        assert.deepEqual(await evaluate('rect()'), [744, 709, 280, 44]);
        await mouse('mousePressed', 850, 688);
        await mouse('mouseMoved', 851, 703);
        await paint();
        assert.deepEqual(await target(), ['Bottom drawer', 0, 709, 1039, 32]);
        await mouse('mouseReleased', 851, 703);
        assert.deepEqual(await evaluate('rect()'), [0, 709, 1039, 32], 'A downward drag docks without reopening.');
        await evaluate('collapse()');
        assert.deepEqual(await evaluate('rect()'), [0, 709, 1039, 365], 'The drawer retains its previous height.');
        await evaluate('collapse()');
        await drag(80, 688, 864, 688);
        await drag(884, 688, 520, 705);
        assert.deepEqual(await evaluate('rect()'), [380, 709, 280, 44], 'Mostly horizontal drags still move between compact docks.');
        await evaluate(`panel.querySelector('[data-action="sheet"]').focus()`);
        await key('ArrowDown', 40);
        assert.deepEqual(await evaluate('rect()'), [0, 709, 1039, 32]);
        assert.equal(await evaluate('document.activeElement.dataset.action'), 'sheet');
        await key('ArrowRight', 39);
        assert.deepEqual(await evaluate('rect()'), [744, 709, 280, 44]);
        await mouse('mousePressed', 850, 688);
        await mouse('mouseReleased', 850, 688);
        assert.deepEqual(await evaluate('rect()'), [544, 709, 480, 393]);

        await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
        await paint();
        assert.equal(await evaluate('panel.classList.contains("mtflpp-sheet")'), true, 'A touch-only tablet uses a sheet.');
        assert.deepEqual(await evaluate(`Array.from(panel.querySelectorAll('header button'), b => [b.offsetWidth, b.offsetHeight])`),
            [[44, 44], [44, 44], [44, 44]]);
        await evaluate(`panel.querySelector('[data-action="actions"]').click()`);
        await paint();
        const rememberPosition = "document.querySelector('[data-action=\"remember-position\"]')";
        assert.equal(await evaluate(`${rememberPosition}?.getAttribute('aria-checked')`), 'true');
        await evaluate(`${rememberPosition}.click()`);
        await evaluate(`panel.querySelector('[data-action="actions"]').click()`);
        await paint();
        assert.equal(await evaluate(`${rememberPosition}?.getAttribute('aria-checked')`), 'false',
            'Touch users can turn off remembering the sheet state.');
    });
});

testInChromium('Gutenberg drawer leaves the last block, toolbar and overlay sidebars accessible', async (t) => {
    await withDrawer(t, `
        #save {position:fixed; inset:0 0 auto; height:60px}
        #content {position:fixed; inset:60px 0 30px; display:flex; flex-direction:column}
        #canvas {flex:1; overflow:auto}
        #boxes {height:32px; flex:none}
        #settings {position:fixed; inset:60px 0 30px auto; width:240px; background:white}
        @media (max-width:781px) { #settings {width:100%} }
        </style><body class="block-editor-page"><div id="editor">
        <button id="save">Save draft</button>
        <div id="content" class="interface-interface-skeleton__content">
            <div class="editor-visual-editor" id="canvas"><div style="height:2000px"></div><button id="last">Last block</button></div>
            <div class="edit-post-meta-boxes-main" id="boxes"></div>
        </div></div>`, async ({ evaluate, paint, send }) => {
        await evaluate(`panel.querySelector('[data-action="actions"]').click()`);
        await paint();
        await evaluate(`Array.from(document.querySelectorAll('[role="menuitemradio"]')).find(item => item.textContent.includes('Bottom drawer')).click()`);
        await paint();
        const chevronInset = () => evaluate(`(() => {
            const button = panel.querySelector('[data-action="sheet"]').getBoundingClientRect();
            return boxes.getBoundingClientRect().right - button.left - button.width / 2;
        })()`);
        assert.equal(await chevronInset(), 24);
        assert.equal(await evaluate(`canvas.scrollTop = canvas.scrollHeight;
            last.getBoundingClientRect().bottom <= panel.getBoundingClientRect().top + 1`), true);
        const open = await evaluate('rect()');
        await evaluate('boxes.style.height = "100%"');
        await paint();
        assert.deepEqual(await evaluate('[panel.hidden, view.visible, document.elementFromPoint(200,40).id, boxes.getBoundingClientRect().top]'),
            [true, true, 'save', 60], 'Maximizing Meta Boxes must not move the divider or cover the toolbar.');
        await evaluate('boxes.style.height = "32px"');
        await paint();
        assert.deepEqual(await evaluate('rect()'), open);
        await evaluate(`editor.insertAdjacentHTML('beforeend', '<div id="settings" class="interface-interface-skeleton__sidebar"></div>');
            content.style.right = "240px"`);
        await paint();
        assert.equal(await chevronInset(), 24);
        await evaluate('content.style.left = "240px"');
        await paint();
        assert.equal(await evaluate('panel.querySelector(".mtflpp-caption").getBoundingClientRect().left - boxes.getBoundingClientRect().left'),
            24, 'The List View divider is included in the label inset.');
        await evaluate('content.style.left = "0px"; content.style.right = "0px"; settings.remove()');
        await send('Emulation.setDeviceMetricsOverride', { width: 400, height: 812, deviceScaleFactor: 1, mobile: false });
        await paint();
        assert.equal(await evaluate('panel.querySelector(".mtflpp-caption").scrollWidth <= panel.querySelector(".mtflpp-caption").clientWidth'), true);
        await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false });
        await evaluate(`editor.insertAdjacentHTML('beforeend', '<div id="settings" class="interface-interface-skeleton__sidebar"></div>')`);
        await paint();
        assert.equal(await evaluate('view.visible && panel.hidden && document.elementFromPoint(160,600) === settings'), true);
        await evaluate('settings.remove()');
        await paint();
        assert.equal(await evaluate('!panel.hidden && panel.offsetHeight === 406'), true);
        assert.equal(await chevronInset(), 24);
        assert.deepEqual(await evaluate(`(() => {
            const grip = getComputedStyle(panel.querySelector('header'), '::after');
            return [grip.display !== 'none', grip.width];
        })()`), [true, '64px']);
        await evaluate('collapse(); boxes.style.height = "100%"');
        await paint();
        assert.equal(await evaluate('panel.hidden'), true);
        await evaluate('boxes.style.height = "32px"');
        await paint();
        assert.equal(await evaluate('panel.offsetHeight'), 52, 'Manual collapse survives temporary hiding.');
        assert.equal(await evaluate('panel.querySelector(".mtflpp-caption").getBoundingClientRect().left'), 24);
        assert.equal(await evaluate('getComputedStyle(panel.querySelector("header"), "::after").width'), '64px');
        await evaluate('view.setVisible(false)');
        await paint();
        assert.equal(await evaluate('canvas.getBoundingClientRect().bottom === boxes.getBoundingClientRect().top'), true);
    });
});

testInChromium('a preview refreshed while collapsed keeps its device size and page scroll', async (t) => {
    await withDrawer(t, '</style><body>', async ({ send, evaluate, paint }) => {
        const documentHtml = '<!doctype html><main style="height:2600px"></main>'
            + '<script>window.bootSize = [innerWidth, innerHeight];</script>';
        await evaluate(`(() => {
            window.addFrame = () => new Promise(resolve => {
                const frame = document.createElement('iframe');
                frame.className = 'mtflpp-frame';
                frame.onload = () => resolve(true);
                frame.srcdoc = ${JSON.stringify(documentHtml)};
                view.stage.replaceChildren(frame);
            });
            return addFrame();
        })()`);
        const boot = () => evaluate('view.stage.firstElementChild.contentWindow.bootSize');
        const scroll = () => evaluate('view.stage.firstElementChild.contentWindow.scrollY');
        assert.deepEqual(await boot(), [1280, 800]);
        await evaluate('view.stage.firstElementChild.contentWindow.scrollTo(0, 800); true');
        assert.equal(await scroll(), 800);
        await evaluate('window.original = view.stage.firstElementChild.contentDocument; true');
        for (const [type, y] of [['mousePressed', 530], ['mouseMoved', 896], ['mouseReleased', 896]]) {
            await send('Input.dispatchMouseEvent', { type, x: 980, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1 });
        }
        await paint();
        assert.equal(await evaluate('panel.classList.contains("mtflpp-drawer")'), true);
        assert.equal(await evaluate('view.stage.firstElementChild.contentDocument === original'), true);
        assert.equal(await scroll(), 800, 'Docking preserves the loaded document and its scroll offset.');

        await evaluate('collapse(); true');
        assert.equal(await evaluate("panel.querySelector('.mtflpp-viewport').inert"), true);
        const previous = await scroll();
        assert.equal(previous, 800, 'The original frame should retain its scroll offset when collapsed.');
        await evaluate('addFrame()');
        assert.deepEqual(await boot(), [1280, 800], 'The replacement must load at the selected desktop size.');
        await evaluate(`view.stage.firstElementChild.contentWindow.scrollTo(0, ${previous}); true`);
        await evaluate('collapse(); true');
        assert.equal(await evaluate("panel.querySelector('.mtflpp-viewport').inert"), false);
        assert.equal(await scroll(), 800, 'The replacement should restore the saved scroll offset.');
    });
});

for (const [screen, entry] of [
    ['post-php', 'classic-editor'], ['revision-php', 'revision-browser'], ['term-php', 'term-editor'],
]) {
    testInChromium(`Classic drawer respects long, folded and overlay menus on ${screen}`, async (t) => {
        const shell = `
            body {margin:0}
            #wpcontent {margin-inline-start:160px}
            .folded #wpcontent {margin-inline-start:36px}
            #adminmenuwrap {position:fixed;inset:0 auto 0 0;width:160px;z-index:9990;overflow:auto}
            #submenu {position:fixed;left:160px;bottom:40px;width:160px;height:120px;z-index:9999}
            @media (max-width:782px) {
                #wpwrap #wpcontent {margin:0}
                #adminmenuwrap {display:none}
                .wp-responsive-open #adminmenuwrap {display:block;z-index:100}
            }
            </style><body class="${screen}"><div id="wpwrap">
            <div id="adminmenuwrap">${'<div style="height:34px">Plugin</div>'.repeat(39)}<button id="last">Last plugin</button></div>
            <div id="submenu"></div>
            <div id="wpcontent"><div id="wpbody-content"><div class="wrap" style="height:1600px;display:flex;align-items:end;justify-content:center"><button id="submit">Update</button></div></div></div></div>`;
        await withDrawer(t, shell, async ({ send, evaluate, paint }) => {
            await evaluate(`panel.querySelector('[data-action="actions"]').click()`);
            await paint();
            await evaluate(`Array.from(document.querySelectorAll('[role="menuitemradio"]')).find(item => item.textContent.includes('Bottom drawer')).click()`);
            await paint();
            const width = await evaluate('document.documentElement.clientWidth');
            assert.deepEqual(await evaluate('rect()'), [160, 900, width - 160, 360]);
            const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1 });
            await mouse('mousePressed', 230, 556);
            await mouse('mouseMoved', 400, 180);
            await mouse('mouseReleased', 400, 180);
            await paint();
            assert.deepEqual((await evaluate('rect()')).slice(2), [480, 393]);
            await mouse('mousePressed', 460, 180);
            await mouse('mouseMoved', 460, 836);
            await paint();
            assert.deepEqual(await evaluate(`(() => {
                const r = document.querySelector('.mtflpp-drop-preview').getBoundingClientRect();
                return [r.left, r.right, r.bottom, r.height];
            })()`), [160, width, 900, 360], 'The drawer target excludes the admin menu.');
            await mouse('mouseReleased', 460, 836);
            await paint();
            assert.deepEqual(await evaluate('rect()'), [160, 900, width - 160, 360]);
            const headerLayout = () => evaluate(`(() => {
                const header = panel.querySelector('header');
                const grip = getComputedStyle(header, '::after');
                const row = header.getBoundingClientRect();
                const title = header.querySelector('.mtflpp-caption').getBoundingClientRect();
                const toggle = header.querySelector('[data-action="sheet"]').getBoundingClientRect();
                return [row.height, title.left - row.left, row.right - toggle.left - toggle.width / 2,
                    grip.width, grip.height, getComputedStyle(panel, '::before').borderTopWidth];
            })()`);
            await evaluate('view.setTitle("Long revision title and author ".repeat(10))');
            assert.deepEqual(await headerLayout(), [32, 24, 24, '64px', '4px', '1px']);
            assert.deepEqual(await evaluate(`Array.from(panel.querySelectorAll('header button'), b => b.dataset.action)`),
                ['actions', 'mode', 'sheet']);
            assert.equal(await evaluate(`(() => {
                const row = panel.getBoundingClientRect();
                const spinner = panel.querySelector('.mtflpp-refresh-control .components-spinner').getBoundingClientRect();
                const title = panel.querySelector('.mtflpp-caption').getBoundingClientRect();
                return spinner.left > row.left && spinner.width > 0 && spinner.right < title.left
                    && row.left + row.width / 2 - 40 - title.right >= 8;
            })()`), true, 'Activity precedes the title and long titles stay clear of the grip.');
            await evaluate(`view.report('Ready', 'ready', { hasPreview: true, canRefresh: true });
                panel.querySelector('[data-action="actions"]').click()`);
            await paint();
            assert.equal((await headerLayout())[1], 24, 'The title stays put when loading finishes.');
            await evaluate(`document.querySelector('.mtflpp-menu-popover [data-action="refresh"]').click()`);
            await paint();
            assert.deepEqual(await evaluate('[updates, !!document.querySelector(".mtflpp-menu-popover")]'), [1, false]);
            assert.equal(await evaluate('document.elementFromPoint(200, 800).id'), 'submenu');
            await evaluate('adminmenuwrap.scrollTop=2000; window.scrollTo(0,2000)');
            await paint();
            assert.equal(await evaluate('document.elementFromPoint(20, 895).id'), 'last');
            assert.equal(await evaluate('document.querySelector(".wrap").getBoundingClientRect().bottom'), 540);
            assert.equal(await evaluate(`(() => {
                const button = document.getElementById('submit');
                const { x, y } = button.getBoundingClientRect();
                return document.elementFromPoint(x + 5, y + 5) === button;
            })()`), true, 'At maximum scroll the last action must receive pointer input.');
            await evaluate('collapse(); document.body.classList.add("folded"); submenu.hidden=true');
            await paint();
            assert.deepEqual(await evaluate('rect()'), [36, 900, width - 36, 32]);
            assert.deepEqual(await headerLayout(), [32, 24, 24, '64px', '4px', '1px']);
            assert.equal(await evaluate('document.documentElement.scrollHeight'), 1632);
            await mouse('mousePressed', 230, 883);
            await mouse('mouseMoved', 1040, 883);
            await mouse('mouseReleased', 1040, 883);
            await paint();
            assert.deepEqual((await evaluate('rect()')).slice(2), [280, 44]);
            await mouse('mousePressed', 1100, 892);
            await mouse('mouseMoved', 1100, 899);
            await mouse('mouseReleased', 1100, 899);
            await paint();
            assert.deepEqual(await evaluate('rect()'), [36, 900, width - 36, 32], 'A short pull at the viewport edge reaches the drawer.');
            await evaluate('collapse()');
            await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false });
            await paint();
            const before = await evaluate('rect()');
            assert.deepEqual(before, [0, 812, await evaluate('document.documentElement.clientWidth'), 325]);
            await evaluate('wpwrap.classList.add("wp-responsive-open")');
            await paint();
            assert.deepEqual(await evaluate('rect()'), before);
            assert.equal(await evaluate('!!document.elementFromPoint(40,700).closest("#adminmenuwrap")'), true);
            assert.equal(await evaluate('!!document.elementFromPoint(300,700).closest("#mtflpp-panel")'), true);
            await evaluate('view.setVisible(false)');
            await paint();
            assert.equal(await evaluate('document.documentElement.scrollHeight'), 1600);
        }, entry);
    });
}
