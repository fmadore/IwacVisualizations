'use strict';

// Chart tooltips are appended to <body> (iwac-theme.js) and ECharts hides one
// only on its chart's `globalout`, which a finger never fires: on a phone a
// tapped tooltip stayed on screen and floated over the content scrolled under
// it. dashboard-core closes them on a page scroll and on a touch outside the
// owning chart.

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const CORE = readFileSync(join(__dirname, '..', '..', 'asset', 'js', 'dashboard-core.js'), 'utf8');

function element(children = []) {
    return {
        isConnected: true,
        parentElement: null,
        setAttribute() {},
        getAttribute() { return null; },
        addEventListener() {},
        closest() { return null; },
        contains(node) { return node === this || children.includes(node); },
    };
}

function loadCore() {
    const listeners = { window: {}, document: {} };
    const on = (bag) => (type, fn) => { (bag[type] = bag[type] || []).push(fn); };
    const context = {
        console: { warn() {}, error() {} },
        setTimeout,
        clearTimeout,
        MutationObserver: class { observe() {} disconnect() {} },
        document: {
            currentScript: null,
            readyState: 'complete',
            body: { getAttribute: () => null, appendChild() {}, removeChild() {} },
            querySelector: () => null,
            createElement: () => ({ style: {} }),
            addEventListener: on(listeners.document),
        },
        echarts: {
            init(el) {
                return {
                    el,
                    actions: [],
                    setOption() {},
                    isDisposed() { return false; },
                    dispatchAction(a) { this.actions.push(a.type); },
                    resize() {},
                    getDom() { return el; },
                };
            },
        },
        window: { IWACVis: {}, addEventListener: on(listeners.window), innerWidth: 400, innerHeight: 800 },
        CustomEvent: class {},
    };
    context.window.document = context.document;
    vm.createContext(context);
    vm.runInContext(CORE, context, { filename: 'dashboard-core.js' });
    const fire = (bag, type, event) => (listeners[bag][type] || []).forEach((fn) => fn(event || {}));
    return { ns: context.window.IWACVis, fire };
}

test('a page scroll closes every chart tooltip, once per scroll burst', async () => {
    const { ns, fire } = loadCore();
    const a = ns.registerChart(element(), () => {});
    const b = ns.registerChart(element(), () => {});

    fire('window', 'scroll');
    fire('window', 'scroll');
    fire('window', 'scroll');
    assert.deepEqual(a.actions, ['hideTip']);
    assert.deepEqual(b.actions, ['hideTip']);

    await new Promise((r) => setTimeout(r, 250));
    fire('window', 'scroll');
    assert.deepEqual(a.actions, ['hideTip', 'hideTip'], 'a new burst closes again');
});

test('a touch outside a chart closes its tooltip; a touch inside or a mouse does not', () => {
    const { ns, fire } = loadCore();
    const inside = {};
    const a = ns.registerChart(element([inside]), () => {});
    const b = ns.registerChart(element(), () => {});

    fire('document', 'pointerdown', { pointerType: 'mouse', target: {} });
    assert.deepEqual(a.actions, []);

    fire('document', 'pointerdown', { pointerType: 'touch', target: inside });
    assert.deepEqual(a.actions, [], 'the tapped chart keeps the tooltip it is opening');
    assert.deepEqual(b.actions, ['hideTip']);
});
