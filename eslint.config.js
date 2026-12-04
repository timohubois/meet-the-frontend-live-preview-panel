export default [
    {
        files: ['src/**/*.js'],
        rules: {
            'no-else-return': 'error',
            'no-nested-ternary': 'error',
        },
    },
    {
        files: ['src/{panel,preview}/**/*.js'],
        rules: {
            'no-restricted-imports': ['error', { patterns: [{
                group: ['**/screens/**', '**/compatibility/**'],
                message: 'Keep native screen and optional integration wiring outside shared preview and panel modules.',
            }] }],
        },
    },
    {
        files: ['src/revision-browser.js', 'src/screens/revision-browser.js'],
        rules: {
            'no-restricted-imports': ['error', { patterns: [{
                group: ['**/live-preview.js', '**/compatibility/**', '**/screens/*editor.js', './*editor.js'],
                message: 'Revision browsing is read-only and must not initialize a live editor.',
            }] }],
        },
    },
];
