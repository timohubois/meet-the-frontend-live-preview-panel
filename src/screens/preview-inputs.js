// Integration errors pause preview writes without rejecting a native editor save.
export function guardPreviewInputs(config) {
    let failure;
    return {
        get error() { return failure; },
        run(read) {
            if (failure) return;
            try { return read(); }
            catch (error) {
                failure = error?.code === 'mtflpp_integration_failed' ? error
                    : Object.assign(new Error(config.strings.integrationFailed), {
                        code: 'mtflpp_integration_failed', cause: error,
                    });
            }
        },
    };
}

const dateParts = ['aa', 'mm', 'jj', 'hh', 'mn'];

// Read the same controls Classic submits. A missing box isn’t an instruction to clear its value.
export function classicPostInputs(config) {
    const taxonomies = Object.entries(config.classicTaxonomies || {}).map(([key, hierarchical]) => [
        key, hierarchical, key === 'category' ? 'post_category[]' : `tax_input[${key}]${hierarchical ? '[]' : ''}`,
    ]);
    const nativeNames = new Set(['_thumbnail_id', 'post_author_override', 'page_template', ...dateParts,
        ...taxonomies.map(([, , name]) => name)]);
    const custom = Object.entries(config.postMeta || {}).filter(([, { field }]) => field && !nativeNames.has(field));
    const customNames = new Set(custom.map(([, { field }]) => field));
    const id = (value) => typeof value === 'string' && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))
        ? Number(value) : undefined;
    function capture(entries, form) {
        const values = new Map();
        for (const [name, value] of entries) {
            if (!(nativeNames.has(name) || customNames.has(name) || name.startsWith('hidden_') || name === 'ss')
                || typeof value !== 'string') continue;
            if (!values.has(name)) values.set(name, []);
            values.get(name).push(value);
        }
        const first = (name) => values.get(name)?.[0];
        const result = {};
        const author = id(first('post_author_override'));
        if (author !== undefined) result.author = author;
        const image = first('_thumbnail_id');
        if (image === '-1' || image === '0') result.featured_media = 0;
        else if (id(image) !== undefined) result.featured_media = id(image);
        const template = first('page_template');
        if (template !== undefined) result.template = template;

        const parts = dateParts.map(first);
        if (parts.some((part, i) => part !== first(`hidden_${dateParts[i]}`))
            && parts.every((part, i) => (i === 0 ? /^\d{4}$/ : /^\d{1,2}$/).test(part))) {
            const [year, month, day, hour, minute] = parts.map(Number);
            const date = new Date(Date.UTC(year, month - 1, day, hour, minute));
            if (year >= 1000 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1
                && date.getUTCDate() === day && date.getUTCHours() === hour && date.getUTCMinutes() === minute) {
                const [y, m, d, h, min] = parts.map((part) => part.padStart(2, '0'));
                const seconds = first('ss');
                result.date = `${y}-${m}-${d}T${h}:${min}:${/^[0-5]\d$/.test(seconds) ? seconds : '00'}`;
            }
        }

        const terms = [];
        for (const [key, hierarchical, name] of taxonomies) {
            if (!values.has(name)) continue;
            const selected = hierarchical ? values.get(name).map(id).filter((value) => value !== undefined)
                : first(name).split(config.tagDelimiter || ',').map((name) => name.trim()).filter(Boolean);
            terms.push([key, [...new Set(selected)]]);
        }
        if (terms.length) result.classic_terms = JSON.stringify(Object.fromEntries(terms));
        const meta = Object.fromEntries(custom.flatMap(([key, { field, type }]) => {
            const control = form?.elements?.namedItem?.(field);
            // Only a single enabled checkbox has an unambiguous off value when omitted by FormData.
            if (type === 'boolean' && control?.name === field && control.type === 'checkbox') {
                return control.matches(':disabled') ? [] : [[key, control.checked]];
            }
            if (values.get(field)?.length !== 1) return [];
            const value = first(field);
            // A blank number input has no numeric value. Keep the saved fallback instead.
            if (value === '' && (type === 'integer' || type === 'number')) return [];
            return [[key, value.replace(/\r\n?|\n/g, '\r\n')]];
        }));
        return { details: result, meta };
    }
    return { capture, hasCustomFields: custom.length > 0, watches: (name) => nativeNames.has(name) || customNames.has(name),
        customField: (name) => customNames.has(name) };
}

// Use the submitted values, not whatever happens to be in the editor when the preview finishes.
export function submittedValues(body, coreValues, root) {
    const result = new Map(Object.entries(coreValues));
    if (!body) return result;
    try {
        // FormData and URLSearchParams scan the submitted entries on each lookup.
        const byName = new Map();
        for (const [name, value] of body) {
            const values = byName.get(name);
            if (values) values.push(value);
            else byName.set(name, [value]);
        }
        const hidden = new Set();
        for (const control of root.querySelectorAll('input[name], textarea[name], select[name]')) {
            const submitted = byName.get(control.name);
            if (result.has(control.name) || !submitted || control.type === 'password') continue;
            if (control.type === 'hidden') {
                hidden.add(control.name);
                continue;
            }
            const textual = control.localName === 'textarea'
                || ['text', 'search', 'email', 'url', 'tel'].includes(control.type);
            let type = 'value';
            if (textual && submitted.length === 1) type = control.classList.contains('wp-editor-area') ? 'html' : 'text';
            result.set(control.name, { type, value: submitted.length === 1 ? submitted[0] : JSON.stringify(submitted) });
        }
        // Repeated hidden values can corroborate order, never a text match or ordinary edit.
        for (const name of hidden) {
            if (result.has(name)) continue;
            const submitted = byName.get(name);
            if (submitted.length > 1) result.set(name, {
                type: 'order', value: JSON.stringify(submitted), members: JSON.stringify(submitted.sort()),
            });
        }
    } catch { /* Comparison evidence cannot prevent an otherwise valid preview. */ }
    return result;
}
