'use strict';

// The force graph's controller (charts/shared/graph-force.js) on the real
// d3-force, with a canvas that only records:
//
//   * pressing a pinned node does not unpin it;
//   * hiding a category lets go of a selection or focus inside it;
//   * the view follows the layout until it rests, or the reader takes over;
// and the painter's promise that a label is drawn whole or not at all.

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = join(__dirname, '..', '..');
const read = (file) => readFileSync(join(ROOT, file), 'utf8');

function element(tag) {
    const listeners = {};
    return {
        tag, style: {}, attrs: {}, hidden: false, children: [], offsetWidth: 0, offsetHeight: 0,
        classList: { add() {} },
        setAttribute(k, v) { this.attrs[k] = v; },
        appendChild(c) { this.children.push(c); return c; },
        removeChild(c) { this.children.splice(this.children.indexOf(c), 1); },
        get firstChild() { return this.children[0] || null; },
        closest: () => null,
        focus() {},
        setPointerCapture() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
        addEventListener(name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
        fire(name, event) {
            const ev = Object.assign({ preventDefault() {}, stopPropagation() {} }, event);
            (listeners[name] || []).forEach((fn) => fn(ev));
        },
    };
}

function mount() {
    const frames = [];
    const fits = [];
    let adjusted = false;
    let last = null;
    const context = {
        console, performance: { now: () => 0 },
        requestAnimationFrame: (fn) => { frames.push(fn); return 0; },
        // d3-timer's clock: never started, so nothing outlives the test.
        setInterval: () => 0, clearInterval() {},
        setTimeout, clearTimeout,
        document: { createElement: element },
        window: {
            addEventListener() {},
            IWACVis: {
                panels: { t: (k) => k, el: (tag) => element(tag) },
                getSeriesColor: () => '#000',
            },
        },
    };
    context.self = context.globalThis = context;
    vm.createContext(context);
    ['dispatch', 'quadtree', 'timer', 'force'].forEach((name) => {
        vm.runInContext(read(`node_modules/d3-${name}/dist/d3-${name}.min.js`), context);
    });
    // The timer is stopped at once: a test steps the layout itself or not at all.
    const { d3 } = context;
    const sims = [];
    const make = d3.forceSimulation;
    context.d3 = Object.assign({}, d3, {
        forceSimulation(nodes) {
            const sim = make(nodes);
            const on = sim.on;
            sim.restart = () => sim;
            sims.push({ sim, tick: () => { sim.tick(); on.call(sim, 'tick')(); }, end: () => on.call(sim, 'end')() });
            return sim;
        },
    });
    context.window.IWACVis.GraphCanvas = {
        clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
        create: () => ({
            view: { k: 1 },
            paint: (scene) => { last = scene; }, resize: () => true, width: () => 800, height: () => 600,
            isUserAdjusted: () => adjusted, fit: () => fits.push(1),
            centerOn() { adjusted = true; }, panBy() { adjusted = true; }, linkAt: () => null,
            toWorld: (x, y) => ({ x, y }),
            nodeAt: (nodes, x, y) => nodes.find((n) => Math.hypot(n.x - x, n.y - y) < 12) || null,
        }),
    };
    vm.runInContext(read('asset/js/charts/shared/graph-force.js'), context, { filename: 'graph-force.js' });
    const stage = element('div');
    const nodes = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, name: id, category: i === 3 ? 1 : 0, size: 20 }));
    const graph = context.window.IWACVis.ForceGraph.create(stage, { nodes, categories: [{}, {}] });
    graph.setGraph({ nodes, links: [{ source: 'a', target: 'b' }, { source: 'a', target: 'd' }] });
    const scene = () => { frames.splice(0).forEach((fn) => fn()); return last; };
    return { graph, canvas: stage.children[0], fits, scene, sims, find: (id) => scene().nodes.find((n) => n.id === id) };
}

const at = (x, y) => ({ pointerId: 1, clientX: x, clientY: y });

test('a click on a pinned node leaves it pinned where it was', () => {
    const { graph, canvas, find } = mount();
    let pins = 0;
    graph.onPinChange((n) => { pins = n; });
    const node = find('b');
    canvas.fire('pointerdown', at(node.x, node.y));
    canvas.fire('pointermove', at(120, 80));
    canvas.fire('pointerup', at(120, 80));
    assert.equal(pins, 1);
    assert.deepEqual([node.fx, node.fy], [120, 80]);

    canvas.fire('pointerdown', at(121, 80));
    canvas.fire('pointermove', at(123, 81));
    canvas.fire('pointerup', at(123, 81));
    assert.equal(node.pinned, true);
    assert.deepEqual([node.fx, node.fy], [120, 80], 'still held, and not nudged by the click');

    // An unpinned node goes free again after a click.
    const other = find('c');
    canvas.fire('pointerdown', at(other.x, other.y));
    canvas.fire('pointerup', at(other.x, other.y));
    assert.equal(other.fx == null, true);
});

test('hiding a category lets go of the node selected inside it', () => {
    const { graph, scene } = mount();
    const seen = [];
    graph.onSelect((node) => seen.push(node && node.id));
    graph.select('d');
    assert.ok(scene().focusSet);
    graph.toggleCategory(1, false);
    assert.deepEqual(seen, ['d', null], 'the card closes');
    assert.equal(scene().focusSet, null, 'and nothing stays dimmed');

    graph.select('a');
    graph.toggleCategory(1, true);
    assert.equal(graph.selected().id, 'a', 'a visible selection is kept');
});

test('the first ArrowLeft lands on the last node, not the one before it', () => {
    const { canvas, scene } = mount();
    canvas.fire('keydown', { key: 'ArrowLeft' });
    // Order: by degree (a), then name (b, d share a degree), c last.
    assert.equal(scene().focusId, 'c');
});

test('the view follows the layout until it rests or the reader takes hold', () => {
    const { canvas, fits, sims, scene } = mount();
    scene();
    const warm = fits.length;
    assert.ok(warm > 0);
    sims[0].tick();
    assert.equal(fits.length, warm + 1);
    canvas.fire('pointerdown', at(-500, -500));
    canvas.fire('pointermove', at(-450, -500));
    sims[0].tick();
    assert.equal(fits.length, warm + 1, 'a pan is not undone');

    const rested = mount();
    rested.sims[0].end();
    const done = rested.fits.length;
    rested.sims[0].tick();
    assert.equal(rested.fits.length, done, 'a later nudge does not move the view');
});

test('a label is drawn whole inside the canvas, on whichever side has room', () => {
    const drawn = [];
    const ctx = new Proxy({ measureText: (s) => ({ width: s.length * 7 }),
        fillText: (text, x) => drawn.push([text, x, ctx.textAlign]) }, {
        get: (t, k) => (k in t ? t[k] : () => {}),
        set: (t, k, v) => { t[k] = v; return true; },
    });
    const context = { window: { devicePixelRatio: 1, IWACVis: {
        getChartTokens: () => ({ ink: '#000' }), CHART_FONT: 13 } }, document: {} };
    vm.runInNewContext(read('asset/js/charts/shared/graph-canvas.js'), context);
    const gc = context.window.IWACVis.GraphCanvas.create(
        { getBoundingClientRect: () => ({ width: 300, height: 200 }) },
        { getContext: () => ctx, style: {} });
    gc.resize();
    const node = (id, x, extra) => Object.assign({ id, name: id.repeat(10), x, y: 100, r: 8, deg: 3, category: 0 }, extra);
    const paint = (nodes) => {
        drawn.length = 0;
        gc.paint({ nodes, links: [], categories: [], colorOf: () => '#000' });
        return drawn.map(([, x, align]) => [x, align]);
    };
    // 70px of text does not fit right of x = 280.
    assert.deepEqual(paint([node('a', 280)]), [[267, 'right']]);
    // The centre is always named: moved in from the edge when no side fits.
    const [[x, align]] = paint([node('b', 60, { name: 'b'.repeat(40), isCenter: true })]);
    assert.equal(align, 'left');
    assert.ok(x >= 2 && x + 280 <= 300, `label starts at ${x}`);
});
