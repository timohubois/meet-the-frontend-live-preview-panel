import { createNativeEditor } from './screens/classic-native-editor.js';
import { initLivePreview } from './screens/classic-editor.js';
import { showStartupError } from './panel/startup-error.js';
import './panel/panel.css';

const config = window.meetTheFrontendLivePreviewPanel;
const form = document.getElementById('post');
if (config && form) {
    // Bind native observers before the preview can wait for editor inputs.
    const nativeEditor = createNativeEditor(config, form);
    const onStartupError = (error) => {
        nativeEditor.destroy();
        showStartupError(config.strings.bootFailed, error);
    };
    try {
        initLivePreview(config, nativeEditor, form.querySelector('#mtflpp-publish-preview button'), onStartupError);
    } catch (error) {
        onStartupError(error);
    }
}
