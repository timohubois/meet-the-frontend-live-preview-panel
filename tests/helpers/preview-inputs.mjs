import vm from 'node:vm';
import { sourceForVm } from './modules.mjs';

const [inputsSource, acfSource, fieldsSource, blockSource, rowEvidenceSource, yoastSource] = await Promise.all([
    '../../src/screens/preview-inputs.js', '../../src/compatibility/acf-editor.js',
    '../../src/compatibility/acf-fields.js', '../../src/compatibility/acf-block-editor.js',
    '../../src/preview/row-evidence.js', '../../src/compatibility/yoast.js',
].map((path) => sourceForVm(new URL(path, import.meta.url))));

export function previewInputImports(context, overrides = {}) {
    const evaluate = (source, result, imports) => vm.runInNewContext(
        `(() => { ${source}\nreturn ${result}; })()`, { ...context, imports }
    );
    const initAcf = overrides.initAcf || evaluate(fieldsSource, 'initAcf');
    const select = context.imports?.['@wordpress/data']?.select || (() => undefined);
    const createBlockEditorAcf = overrides.createBlockEditorAcf || evaluate(blockSource, 'createBlockEditorAcf', {
        '@wordpress/data': { select }, './acf-fields.js': { initAcf },
    });
    return {
        './preview-inputs.js': evaluate(inputsSource, '{ classicPostInputs, guardPreviewInputs, submittedValues }'),
        '../compatibility/acf-editor.js': evaluate(acfSource, '{ setupClassicEditorAcf, setupBlockEditorAcf, markAcfPlainText }', {
            './acf-fields.js': { initAcf }, './acf-block-editor.js': { createBlockEditorAcf },
        }),
        '../preview/row-evidence.js': evaluate(rowEvidenceSource, '{ requestRowMarkers, addRowMarkers, resolveRowRegions }'),
        '../compatibility/yoast.js': evaluate(yoastSource, '{ yoastPrimaryTerms }', { '@wordpress/data': { select } }),
    };
}

export const browserPreviewInputImports = `(function(initAcf) {
    return {
        './preview-inputs.js': new Function(${JSON.stringify(`${inputsSource}\nreturn { classicPostInputs, guardPreviewInputs, submittedValues };`)})(),
        '../compatibility/acf-editor.js': new Function('imports', ${JSON.stringify(`${acfSource}\nreturn { setupClassicEditorAcf };`)})({
            './acf-fields.js': { initAcf }, './acf-block-editor.js': {},
        }),
        '../preview/row-evidence.js': new Function(${JSON.stringify(`${rowEvidenceSource}\nreturn { requestRowMarkers, addRowMarkers, resolveRowRegions };`)})(),
    };
})`;
