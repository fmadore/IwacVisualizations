'use strict';

// ESLint for the module's JavaScript — `npm run lint:js`, part of `npm run lint`.
//
// `recommended` and nothing stylistic: what this gate is for is the class of
// bug the regex scripts in scripts/ could only approximate — a name that is
// never defined (`no-undef`), a value assigned and never read
// (`no-unused-vars`), a duplicate key, an unreachable branch. The browser
// sources are classic scripts (IIFEs over `window.IWACVis`) written in ES5
// with a few ES2015+ built-ins (`Promise`, `Object.assign`, `URL`), so they
// are parsed as scripts against the browser globals plus the four this module
// reads: its own namespace and the three libraries it loads from a CDN.
//
// Callback parameters are exempt from `no-unused-vars` because half the
// codebase is `function (el, instance)` render callbacks that use one of the
// two, and an empty `catch` is allowed because "best effort, never throw" is
// a deliberate and documented pattern here.

const js = require('@eslint/js');
const globals = require('globals');
const noUnsanitized = require('eslint-plugin-no-unsanitized');

module.exports = [
    {
        ignores: [
            'node_modules/**',
            // The Python virtualenv CLAUDE.md tells contributors to create
            // ships vendored .js inside site-packages (sklearn, urllib3), and
            // ESLint 9's flat config does not read .gitignore — so without
            // this the documented local setup breaks the documented local
            // gate with 26 errors in files nobody here wrote.
            '.venv/**',
            '.pytest_cache/**',
            '.iwac-build/**',
            'asset/js/dist/**',
            '**/*.min.js',
            // Synced verbatim from IWAC-theme (scripts/lib/theme-token-guard.cjs)
            // by the theme's `npm run sync:tokens`, and linted there.
            'scripts/theme-token-guard.cjs',
            'playwright-report/**',
            'test-results/**',
        ],
    },
    js.configs.recommended,
    {
        files: ['asset/js/**/*.js'],
        languageOptions: {
            ecmaVersion: 2017,
            sourceType: 'script',
            globals: {
                ...globals.browser,
                IWACVis: 'writable',
                echarts: 'readonly',
                maplibregl: 'readonly',
                d3: 'readonly',
            },
        },
        plugins: { 'no-unsanitized': noUnsanitized },
        rules: {
            'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
            'no-empty': ['error', { allowEmptyCatch: true }],
            // `obj.hasOwnProperty(k)` on plain objects the module built itself.
            'no-prototype-builtins': 'off',
            // Titles, names and OCR text come from the collection and its imports,
            // so markup built from data must pass the escaper on its way in:
            // `innerHTML = '<b>' + P.escapeHtml(name) + '</b>'` passes, the
            // same line without it fails. `esc` is the local alias most
            // chart-option builders take for `P.escapeHtml`. MapLibre's
            // `Popup#setHTML` is added to the plugin's own sinks. ECharts
            // formatters return HTML the rule cannot follow; their escaping is
            // asserted in tests/js/tooltip.test.js instead.
            'no-unsanitized/property': ['error', {
                escape: { methods: ['P.escapeHtml', 'esc'] },
            }],
            'no-unsanitized/method': ['error', {
                escape: { methods: ['P.escapeHtml', 'esc'] },
            }, {
                setHTML: { properties: [0] },
            }],
        },
    },
    {
        // The on-view loader is the one browser source that uses a dynamic
        // `import()`, because MapLibre 6 is ESM-only and cannot ride the
        // classic script chain. Dynamic import is ES2020; everything else
        // here is ES2017 script code and stays that way.
        files: ['asset/js/iwac-lazy.js'],
        languageOptions: { ecmaVersion: 2020, sourceType: 'script' },
    },
    {
        // A Svelte entry (asset/js/svelte/<block>/index.js) is an ES module:
        // it imports the Svelte runtime and its components, and the bundler
        // compiles it for the modern browsers Svelte 5 needs. The `.svelte`
        // components are checked by the Svelte compiler instead — the build
        // fails on any of its warnings (scripts/build-js.js).
        files: ['asset/js/svelte/**/*.js'],
        languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
    },
    {
        files: ['scripts/**/*.js', 'tests/**/*.js', 'playwright.config.js', 'eslint.config.js'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'commonjs',
            globals: { ...globals.node },
        },
        rules: {
            'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
            'no-empty': ['error', { allowEmptyCatch: true }],
            // A few scripts write `/* … */` inside their own block comments
            // with a zero-width space so the comment does not end.
            'no-irregular-whitespace': ['error', { skipComments: true }],
        },
    },
    {
        // Browser-side code inside the fixtures' <script> tags is not linted
        // (it is HTML); the specs run in Node but call into the page.
        files: ['tests/browser/**/*.js'],
        languageOptions: {
            globals: { ...globals.node, ...globals.browser },
        },
    },
];
