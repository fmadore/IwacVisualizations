'use strict';

// The shared clipboard helper (asset/js/charts/shared/embed.js).
//
// copyToClipboard resolves only when the text reached the clipboard. It used
// to resolve after the execCommand fallback whatever that returned, so every
// copy control said "Copied" while the clipboard still held something else.

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = join(__dirname, '..', '..');
const EMBED = readFileSync(join(ROOT, 'asset', 'js', 'charts', 'shared', 'embed.js'), 'utf8');

function load({ writeText, execCommand }) {
    const body = { appendChild() {}, removeChild() {}, classList: { contains: () => false } };
    const prompts = [];
    const document = {
        body,
        createElement: () => ({ style: {}, setAttribute() {}, select() {} }),
        querySelector: () => null,
        querySelectorAll: () => [],
        execCommand,
    };
    const window = {
        IWACVis: {},
        prompt: (message, text) => prompts.push([message, text]),
    };
    const context = {
        window, document, console, Promise, setTimeout, clearTimeout, URL, URLSearchParams,
        navigator: writeText ? { clipboard: { writeText } } : {},
    };
    vm.createContext(context);
    vm.runInContext(EMBED, context, { filename: 'embed.js' });
    return { E: window.IWACVis.embed, prompts };
}

const settle = (p) => p.then(() => 'resolved', () => 'rejected');

test('copying resolves when the clipboard API accepts', async () => {
    const { E } = load({ writeText: () => Promise.resolve(), execCommand: () => false });
    assert.equal(await settle(E.copyToClipboard('x')), 'resolved');
});

test('a refused clipboard API falls back to execCommand, which can succeed', async () => {
    const { E } = load({ writeText: () => Promise.reject(new Error('denied')), execCommand: () => true });
    assert.equal(await settle(E.copyToClipboard('x')), 'resolved');
});

test('copying rejects when the API and the fallback both refuse', async () => {
    const { E } = load({ writeText: () => Promise.reject(new Error('denied')), execCommand: () => false });
    assert.equal(await settle(E.copyToClipboard('x')), 'rejected');
});

test('copying rejects when there is no clipboard API and execCommand throws', async () => {
    const { E } = load({ execCommand: () => { throw new Error('unsupported'); } });
    assert.equal(await settle(E.copyToClipboard('x')), 'rejected');
});

test('a failed copy hands the text over in a prompt', () => {
    const { E, prompts } = load({ execCommand: () => false });
    E.offerManualCopy('<iframe src="x"></iframe>');
    assert.equal(prompts.length, 1);
    assert.equal(prompts[0][1], '<iframe src="x"></iframe>');
});
