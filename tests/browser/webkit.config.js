'use strict';

/**
 * The block smoke test in WebKit, for `.github/workflows/webkit.yml`:
 *
 *     npx playwright install webkit
 *     npx playwright test -c tests/browser/webkit.config.js
 *
 * A config of its own, so `npm run test:browser` and the release gate keep
 * running Chromium alone.
 */

const path = require('node:path');
const { devices } = require('@playwright/test');
const base = require('../../playwright.config.js');

module.exports = {
    ...base,
    testDir: __dirname,
    testMatch: 'block-smoke.spec.js',
    projects: [{ name: 'webkit', use: { ...devices['Desktop Safari'] } }],
    webServer: { ...base.webServer, cwd: path.resolve(__dirname, '../..') },
};
