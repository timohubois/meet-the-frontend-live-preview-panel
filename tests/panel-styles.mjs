import { readFile } from 'node:fs/promises';
import { runChromiumTests, testInChromium } from './helpers/chromium.mjs';
import { panelStrings } from './helpers/panel-strings.mjs';

function browserTests({ core, panel, strings }) {
    const style = document.createElement('style');
    style.textContent = `${core}\n${panel}`;
    document.head.append(style);
    const shell = document.createElement('section');
    shell.className = 'mtflpp-panel';
    shell.innerHTML = `<header class="mtflpp-header"><button class="components-button has-icon is-compact mtflpp-icon" type="button" aria-label="${strings.refresh}"><svg width="24" height="24" viewBox="0 0 24 24"><path d="M4 4h16v16H4z" /></svg></button></header>
        <footer class="mtflpp-devicebar"></footer>`;
    const reference = document.createElement('button');
    reference.type = 'button';
    reference.className = 'components-button has-icon is-compact';
    reference.setAttribute('aria-label', 'Native compact button');
    reference.innerHTML = shell.querySelector('button').innerHTML;
    document.body.append(shell, reference);
    const button = shell.querySelector('button');
    const results = [];
    for (const [mode, layout] of [
        ['float', '.save { float: left } .native { float: right }'],
        ['flex', '.publish-actions { display: flex; flex-wrap: wrap; gap: 8px } .native { margin-inline-start: auto }'],
    ]) {
        const name = `Classic preview buttons are spaced and right-aligned in the ${mode} Publish box`;
        const fixture = document.createElement('div');
        fixture.innerHTML = `<style>${layout}</style>
            <div class="publish-actions" style="width: 258px; padding: 10px">
                <div class="save"><button>Save Draft</button></div>
                <div class="native"><button>Preview</button></div>
                <div class="mtflpp-publish-launcher" hidden><button>Live Preview Changes</button></div>
            </div>`;
        document.body.append(fixture);
        const [save, native, live] = fixture.querySelectorAll('button');
        const topLeft = (button) => [button.getBoundingClientRect().top, button.getBoundingClientRect().left].join();
        const before = [topLeft(save), topLeft(native)].join();
        live.parentElement.hidden = false;
        const nativeRect = native.getBoundingClientRect(), liveRect = live.getBoundingClientRect();
        results.push({ name, error: Math.abs(nativeRect.right - liveRect.right) > 0.5 || liveRect.top - nativeRect.bottom < 6
            ? 'Live Preview Changes must sit at least 6 px below Preview, right-aligned.'
            : before !== [topLeft(save), topLeft(native)].join() ? 'Native buttons must not move.' : undefined });
        fixture.remove();
    }
    const properties = ['color', 'backgroundColor', 'cursor', 'outlineStyle', 'outlineColor', 'outlineWidth', 'boxShadow', 'opacity', 'width', 'minWidth', 'height', 'padding', 'borderRadius'];
    const appearance = (element) => properties.map((property) => getComputedStyle(element)[property]);
    const shortcut = document.createElement('div');
    shortcut.className = 'mtflpp-pip-control';
    shortcut.innerHTML = '<div class="mtflpp-pip-surface"><button class="components-button has-icon mtflpp-pip-button" aria-label="Keep on top">' + reference.innerHTML + '</button></div>';
    shell.append(shortcut);
    const pip = shortcut.querySelector('button');
    const nativeAction = reference.cloneNode(true);
    nativeAction.classList.remove('is-compact');
    document.body.append(nativeAction);
    for (const [name, control, native] of [['panel icon', button, reference], ['PiP action', pip, nativeAction]]) {
        for (const state of ['normal', 'disabled', 'aria-disabled', 'focused', 'pressed']) {
            const title = `${name} retains native WordPress ${state} appearance`;
            try {
                for (const element of [control, native]) {
                    element.disabled = state === 'disabled';
                    element.toggleAttribute('aria-disabled', state === 'aria-disabled');
                    if (state === 'aria-disabled') element.setAttribute('aria-disabled', 'true');
                    element.classList.toggle('is-pressed', state === 'pressed');
                }
                if (state === 'focused') control.focus();
                const actual = appearance(control);
                if (state === 'focused') native.focus();
                const expected = appearance(native);
                if (JSON.stringify(actual) !== JSON.stringify(expected)) {
                    throw new Error(`Panel appearance ${JSON.stringify(actual)} must match native ${JSON.stringify(expected)}.`);
                }
                if (control === pip && getComputedStyle(shortcut.firstElementChild).backgroundColor !== 'rgb(255, 255, 255)') {
                    throw new Error('Keep contrast on a separate opaque backing, not a custom button fill.');
                }
                results.push({ name: title });
            } catch (error) { results.push({ name: title, error: error.message }); }
            finally { control.blur(); native.blur(); }
        }
    }
    shortcut.remove(); nativeAction.remove();
    {
        const name = 'header and footer share the opaque panel surface and retain separator borders';
        try {
            if (getComputedStyle(shell).backgroundColor !== 'rgb(255, 255, 255)') {
                throw new Error('Keep the panel surface opaque and white.');
            }
            for (const mode of ['', 'mtflpp-expanded', 'mtflpp-pip']) {
                shell.className = `mtflpp-panel ${mode}`;
                for (const [selector, edge] of [['.mtflpp-header', 'Bottom'], ['.mtflpp-devicebar', 'Top']]) {
                    const chrome = getComputedStyle(shell.querySelector(selector));
                    if (chrome.backgroundColor !== 'rgba(0, 0, 0, 0)' || chrome.backgroundImage !== 'none') {
                        throw new Error(`${mode} ${selector} must use the panel surface without its own background.`);
                    }
                    if (chrome[`border${edge}Width`] !== '1px' || chrome[`border${edge}Style`] !== 'solid') {
                        throw new Error(`${mode} ${selector} must retain its thin separator border.`);
                    }
                    if (mode === 'mtflpp-pip' && chrome.borderRadius !== '0px') {
                        throw new Error('Keep PiP chrome flush with the browser window.');
                    }
                }
                if (mode === 'mtflpp-pip' && getComputedStyle(shell).boxShadow !== 'none') {
                    throw new Error('PiP must not retain the floating panel shadow.');
                }
            }
            results.push({ name });
        } catch (error) { results.push({ name, error: error.message }); }
        finally { shell.className = 'mtflpp-panel'; }
    }
    {
        const name = 'floating panel follows the native popover surface and WordPress design tokens';
        const surface = document.createElement('div');
        surface.className = 'components-popover__content';
        document.body.append(surface);
        try {
            const actual = getComputedStyle(shell), expected = getComputedStyle(surface);
            if (actual.borderRadius !== expected.borderRadius || actual.backgroundColor !== expected.backgroundColor) {
                throw new Error('Match native popover corners and background.');
            }
            // Legacy core and the newer package use slightly different neutral ring colors.
            const shadows = (value) => value.split(/,\s*(?![^()]*\))/).slice(1).join(',');
            if (shadows(actual.boxShadow) !== shadows(expected.boxShadow) || actual.boxShadow === 'none') {
                throw new Error(`Match native popover elevation: ${actual.boxShadow} versus ${expected.boxShadow}.`);
            }
            shell.style.setProperty('--wpds-border-radius-md', '8px');
            shell.style.setProperty('--wpds-color-stroke-surface-neutral', 'rgb(120, 120, 120)');
            shell.style.setProperty('--wpds-color-background-surface-neutral-strong', 'rgb(250, 250, 250)');
            if (actual.borderRadius !== '8px' || actual.backgroundColor !== 'rgb(250, 250, 250)'
                || getComputedStyle(shell.querySelector('.mtflpp-header')).borderBottomColor !== 'rgb(120, 120, 120)') {
                throw new Error('Follow WordPress surface tokens when provided.');
            }
            for (const mode of ['mtflpp-docked', 'mtflpp-sheet', 'mtflpp-collapsed']) {
                shell.classList.add(mode);
                const shadow = actual.boxShadow;
                const radius = actual.borderRadius;
                const outline = getComputedStyle(shell, '::before');
                const edges = [outline.borderTopWidth, outline.borderRightWidth, outline.borderBottomWidth, outline.borderLeftWidth];
                shell.classList.remove(mode);
                if (shadow !== 'none' || edges.join(' ') !== '1px 1px 0px 1px') {
                    throw new Error(`${mode} should leave the editor divider uncovered: ${edges}`);
                }
                if (radius !== '8px 8px 0px 0px') throw new Error(`${mode} should round only the top with the WordPress token: ${radius}`);
            }
            results.push({ name });
        } catch (error) { results.push({ name, error: error.message }); }
        finally { shell.removeAttribute('style'); surface.remove(); }
    }
    {
        const name = 'retained-preview notices preserve native padding, typography and text wrapping';
        const content = '<div class="components-notice is-warning"><div class="components-notice__content"><p>Preview could not refresh.</p></div><div class="components-notice__actions"></div></div>';
        const feedback = document.createElement('div');
        feedback.className = 'mtflpp-feedback';
        feedback.innerHTML = content;
        shell.append(feedback);
        const comparison = document.createElement('div');
        comparison.style.font = getComputedStyle(shell).font;
        comparison.innerHTML = content;
        document.body.append(comparison);
        try {
            for (const [selector, properties] of [
                ['.components-notice', ['padding', 'fontSize', 'fontFamily', 'lineHeight']],
                ['.components-notice__content', ['fontSize', 'fontFamily', 'lineHeight', 'textWrap']],
                ['.components-notice__actions', ['marginTop']],
                ['p', ['margin', 'fontWeight']],
            ]) {
                const actual = getComputedStyle(feedback.querySelector(selector));
                const expected = getComputedStyle(comparison.querySelector(selector));
                for (const property of properties) {
                    if (actual[property] !== expected[property]) throw new Error(`${selector} ${property} must remain native.`);
                }
            }
            if (getComputedStyle(feedback.querySelector('p')).textWrap === 'balance') {
                throw new Error('Do not balance operational notice paragraphs.');
            }
            results.push({ name });
        } catch (error) { results.push({ name, error: error.message }); }
        finally { feedback.remove(); comparison.remove(); }
    }
    const name = 'shared recovery text balances without changing captions or preview content';
    try {
        shell.innerHTML = `<h2 id="mtflpp-title" class="mtflpp-caption">Preview title</h2>
            <div class="mtflpp-empty"><div class="mtflpp-placeholder">
                <div class="components-placeholder__label"><h3 class="mtflpp-empty-title">${strings.originMismatchTitle}</h3></div>
                <div class="components-placeholder__instructions">${strings.originMismatch.replace('%s', 'https://other.example/news/page/')}</div></div></div>
            <div class="mtflpp-feedback"><div class="components-notice__content"><p>${strings.refreshFailed}</p></div></div>
            <div class="mtflpp-viewport"><p>Preview content is not panel status text.</p></div>`;
        for (const selector of ['.mtflpp-empty-title', '.components-placeholder__instructions']) {
            if (getComputedStyle(shell.querySelector(selector)).textWrap !== 'balance') {
                throw new Error(`${selector} must use balanced wrapping.`);
            }
        }
        if (!shell.querySelector('.components-placeholder__instructions').innerText.includes('\nhttps://other.example/news/page/\n')) {
            throw new Error('Put the preview URL on its own line in the placeholder.');
        }
        const captionStyle = getComputedStyle(shell.querySelector('.mtflpp-caption'));
        const panelStyle = getComputedStyle(shell);
        if (captionStyle.whiteSpace !== 'nowrap') {
            throw new Error('Keep the toolbar caption on one line.');
        }
        if (captionStyle.font !== panelStyle.font || captionStyle.color !== panelStyle.color || captionStyle.margin !== '0px') {
            throw new Error('The semantic heading must retain the caption typography and spacing.');
        }
        if (getComputedStyle(shell.querySelector('.mtflpp-viewport p')).textWrap === 'balance') {
            throw new Error('Do not apply message wrapping to preview content.');
        }
        results.push({ name });
    } catch (error) { results.push({ name, error: error.message }); }
    finally { reference.remove(); }
    {
        const name = 'the static dot grid decorates every empty placeholder, not the preview canvas';
        try {
            shell.innerHTML = '<div class="mtflpp-empty"><div class="mtflpp-placeholder"></div></div><div class="mtflpp-viewport"></div>';
            const empty = shell.firstElementChild;
            const dots = getComputedStyle(empty, '::before');
            for (const loadingCopy of [undefined, 'preview', 'editor']) {
                if (loadingCopy) empty.firstElementChild.dataset.loadingCopy = loadingCopy;
                if (dots.backgroundImage === 'none' || dots.maskImage === 'none'
                    || dots.pointerEvents !== 'none' || dots.animationName !== 'none') {
                    throw new Error('Every status needs the same static grid, without obscuring text or intercepting clicks.');
                }
            }
            empty.firstElementChild.remove();
            const canvas = getComputedStyle(shell.querySelector('.mtflpp-viewport'), '::before');
            if (dots.content !== 'none' || canvas.content !== 'none') {
                throw new Error('Do not decorate an unmounted placeholder or the preview canvas.');
            }
            results.push({ name });
        } catch (error) { results.push({ name, error: error.message }); }
    }
    for (const [mode, copy, checks] of [
        ['preview', [strings.loadingScene, strings.loadingHeadings, strings.loadingPixels,
            strings.loadingLayouts, strings.loadingStyles, strings.loadingMargins],
        [[0, 0], [2799, 0], [2950, -1], [3151, 1], [5951, 2], [8751, 3], [11551, 4], [14351, 5],
            [16799, 5], [16950, -1], [17151, 0], [19951, 1]]],
        ['editor', [strings.waitingChair, strings.waitingNotebook, strings.waitingPencil,
            strings.waitingWorkspace, strings.waitingCables, strings.waitingTools],
        [[0, -1], [2799, -1], [3001, 0], [5450, 0], [5600, -1], [5801, 1], [8601, 2], [11401, 3],
            [14201, 4], [17001, 5], [19600, -1], [19801, 0]]],
    ]) {
        const name = `${mode} copy uses six lines without shifting, and editor waiting starts quietly`;
        try {
            shell.innerHTML = `<div class="mtflpp-placeholder" data-loading-copy="${mode}"><div class="mtflpp-loading-lines">${copy.map((line, index) =>
                `<span style="--mtflpp-line-index:${index}">${line}</span>`).join('')}</div></div>`;
            const lines = shell.querySelector('.mtflpp-loading-lines');
            const opacities = () => [...lines.children].map((line) => Number(getComputedStyle(line).opacity));
            const height = lines.getBoundingClientRect().height;
            const animations = lines.getAnimations({ subtree: true });
            const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
            for (const [time, expected] of checks) {
                for (const animation of animations) {
                    animation.pause();
                    animation.currentTime = time;
                }
                const visible = reduced ? (mode === 'preview' ? 0 : -1) : expected;
                if (opacities().some((opacity, index) => Math.abs(opacity - Number(index === visible)) > 0.001)
                    || lines.getBoundingClientRect().height !== height) {
                    throw new Error(`Expected line ${visible} at ${time} ms without shifting: ${opacities()}.`);
                }
            }
            results.push({ name });
        } catch (error) { results.push({ name, error: error.message }); }
    }
    shell.remove(); style.remove();
    return results;
}

testInChromium('panel styles preserve native surfaces, component states and balanced messages', async (t) => {
    const corePath = process.env.WORDPRESS_ROOT
        ? `${process.env.WORDPRESS_ROOT}/wp-includes/css/dist/components/style.min.css`
        : new URL('../node_modules/@wordpress/components/build-style/style.css', import.meta.url);
    const [core, panel] = await Promise.all([
        readFile(corePath, 'utf8'),
        readFile(new URL('../build/classic-editor.css', import.meta.url), 'utf8'),
    ]);
    await runChromiumTests(t, { script: `(${browserTests.toString()})(${JSON.stringify({ core, panel, strings: panelStrings })})`, count: 19 });
});
