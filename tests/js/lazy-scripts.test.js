'use strict';

// The on-view loader's script requests (asset/js/iwac-lazy.js).
//
// A script that outlasts the loader's patience is still downloading: taking
// its node out of the document cancels nothing. Requested again by Retry it
// ran twice, and a shared bundle run twice re-registers every renderer and
// loses every chart the first copy tracked.

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const LAZY = readFileSync(join(__dirname, '..', '..', 'asset', 'js', 'iwac-lazy.js'), 'utf8');

function load(scripts) {
    const head = [];
    const timers = [];
    const node = (tag) => ({
        tag, onload: null, onerror: null, listeners: {}, attrs: {}, children: [], relList: null, textContent: '',
        addEventListener(name, fn) { (this.listeners[name] = this.listeners[name] || []).push(fn); },
        fire(name) {
            if (this['on' + name]) this['on' + name]();
            (this.listeners[name] || []).slice().forEach((fn) => fn());
        },
        setAttribute(k, v) { this.attrs[k] = v; },
        appendChild(c) { this.children.push(c); return c; },
        querySelector() { return this.children[0] || null; },
        remove() { const i = head.indexOf(this); if (i >= 0) head.splice(i, 1); },
    });
    const host = node('div');
    const manifest = { nextElementSibling: host, textContent: JSON.stringify({ scripts, retry: 'Retry' }) };
    const context = {
        console: { error() {} },
        Promise,
        setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; },
        clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].live = false; },
        document: {
            readyState: 'complete',
            documentElement: { getAttribute: () => 'en' },
            head: { appendChild(n) { head.push(n); return n; } },
            createElement: node,
            querySelectorAll: () => [manifest],
        },
        window: {},
    };
    vm.createContext(context);
    vm.runInContext(LAZY, context, { filename: 'iwac-lazy.js' });
    let started = 0;
    context.window.IWACVisLazy.whenVisible(host, () => { started += 1; });
    return {
        host,
        scripts: () => head.filter((n) => n.tag === 'script'),
        expire: () => timers.forEach((t) => { if (t.live) { t.live = false; t.fn(); } }),
        retry: () => host.children[0].children[1].fire('click'),
        started: () => started,
    };
}

const tick = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };

test('a script that outlasts the timeout offers Retry, and arriving late starts the block once', async () => {
    const page = load(['a.js', 'b.js']);
    await tick();
    assert.deepEqual(page.scripts().map((n) => n.src), ['a.js']);
    page.expire();
    await tick();
    assert.equal(page.host.children[0].attrs.role, 'alert');

    page.retry();
    await tick();
    assert.equal(page.scripts().length, 1, 'the download still running is waited for, not repeated');

    page.expire();
    await tick();
    page.scripts()[0].fire('load');
    await tick();
    assert.deepEqual(page.scripts().map((n) => n.src), ['a.js', 'b.js'], 'the block resumes without a press on Retry');
    page.scripts()[1].fire('load');
    await tick();
    assert.equal(page.started(), 1);
});

test('a script that fails is dropped and requested again by Retry', async () => {
    const page = load(['a.js']);
    await tick();
    page.scripts()[0].fire('error');
    await tick();
    assert.equal(page.scripts().length, 0);
    page.retry();
    await tick();
    assert.equal(page.scripts().length, 1);
    page.scripts()[0].fire('load');
    await tick();
    assert.equal(page.started(), 1);
});
