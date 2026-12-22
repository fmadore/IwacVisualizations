'use strict';

// Two contracts of dashboard-core that no screenshot can show and that the
// v1.59.0 audit found broken:
//
//   1. Describing a chart for assistive technology costs NOTHING extra. The
//      previous implementation re-described after every `setOption` with a
//      deep `getOption()` clone and a second, synchronous `setOption`, so one
//      render was four update passes and the `lazyUpdate` callers never got
//      their deferred frame. The description now rides inside the caller's
//      own option: one native call, the caller's second argument untouched,
//      `getOption()` never consulted.
//
//   2. Charts inside a subtree a block throws away are released with it
//      (`disposeWithin`), while a chart whose host is merely parked outside
//      the document is NOT — the laïcité dossier re-attaches its trends
//      panel between views, and disposing it in the meantime would blank it.

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = join(__dirname, '..', '..');
const CORE = readFileSync(join(ROOT, 'asset', 'js', 'dashboard-core.js'), 'utf8');

class MutationObserverStub {
    observe() {}
    disconnect() {}
}

function element(overrides = {}) {
    const attrs = {};
    return Object.assign({
        attrs,
        isConnected: true,
        parentElement: null,
        children: [],
        setAttribute(name, value) { attrs[name] = value; },
        getAttribute(name) { return attrs[name]; },
        addEventListener() {},
        closest() { return null; },
    }, overrides);
}

function loadCore() {
    const instances = [];
    const errors = [];
    const context = {
        console: { warn() {}, error(...args) { errors.push(args.join(' ')); } },
        setTimeout,
        clearTimeout,
        MutationObserver: MutationObserverStub,
        document: {
            currentScript: null,
            readyState: 'complete',
            body: { getAttribute: () => null, appendChild() {}, removeChild() {} },
            querySelector: () => null,
            createElement: () => ({ style: {} }),
            addEventListener() {},
        },
        echarts: {
            init(el) {
                const calls = [];
                let disposed = false;
                const instance = {
                    el,
                    calls,
                    setOption(option, arg) { calls.push([option, arg]); },
                    isDisposed() { return disposed; },
                    dispose() { disposed = true; },
                    resize() {},
                    getDom() { return el; },
                    getOption() { throw new Error('getOption() must not be consulted to describe a chart'); },
                };
                instances.push(instance);
                return instance;
            },
        },
        window: {
            IWACVis: {
                t: (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key),
            },
            addEventListener() {},
            innerWidth: 1024,
            innerHeight: 768,
        },
        CustomEvent: class { constructor(type, init) { this.type = type; this.bubbles = !!(init && init.bubbles); } },
    };
    context.window.document = context.document;
    vm.createContext(context);
    vm.runInContext(CORE, context, { filename: 'dashboard-core.js' });
    return { ns: context.window.IWACVis, instances, errors };
}

test('a chart is described inside its own setOption — one pass, arguments intact', () => {
    const { ns } = loadCore();
    const el = element();

    const instance = ns.registerChart(el, (host, chart) => {
        chart.setOption({ title: { text: 'Items per year' }, series: [{ type: 'bar', data: [1, 2, 3] }] }, true);
    });

    assert.equal(instance.calls.length, 1, 'the render is exactly one native setOption');
    const [option, arg] = instance.calls[0];
    assert.equal(arg, true, 'the caller\'s notMerge flag passes through');
    const description = 'chart_aria_single:{"title":"Items per year","count":3}';
    // JSON round-trip: the option was built inside the vm realm, whose Object
    // prototype is not this realm's, and strict deep equality compares those.
    assert.deepEqual(JSON.parse(JSON.stringify(option.aria)), { enabled: true, label: { enabled: true, description } });
    assert.equal(el.attrs['aria-label'], description, 'the host carries the name (role=img prunes the inner div)');
    assert.equal(el.attrs.role, 'img');
    assert.equal(el.attrs.tabindex, '0');

    // The object form — the five lazyUpdate callers — is passed through as
    // given, and a full rebuild is re-described from the new series.
    instance.setOption({ series: [{ data: [4] }, { data: [5, 6] }] }, { notMerge: true, lazyUpdate: true });
    assert.deepEqual(JSON.parse(JSON.stringify(instance.calls[1][1])), { notMerge: true, lazyUpdate: true });
    assert.equal(
        instance.calls[1][0].aria.label.description,
        'chart_aria_summary:{"title":"Chart","series":2,"count":3}'
    );

    // A partial merge that carries no data keeps the description it has.
    instance.setOption({ legend: [{ show: false }] });
    assert.equal(instance.calls[2][0].aria.label.description, instance.calls[1][0].aria.label.description);
    assert.equal(instance.calls.length, 3, 'no follow-up pass was added to any of the three');

    // The R.withMedia form describes and labels the base option.
    instance.setOption({ baseOption: { series: [{ data: [1] }] }, media: [] }, true);
    assert.equal(instance.calls[3][0].baseOption.aria.label.description, 'chart_aria_single:{"title":"Chart","count":1}');
});

test('a key set beside baseOption is reported, not silently dropped (issue #50)', () => {
    const { ns, errors } = loadCore();
    const el = element();

    // The trap: C.horizontalBar / C.gantt return R.withMedia's wrapper, and
    // `option.tooltip = …` on it is never read by ECharts.
    const wrapped = { baseOption: { series: [{ data: [1] }] }, media: [{ option: {} }] };
    wrapped.tooltip = { formatter: () => 'never shown' };
    ns.registerChart(el, (host, chart) => chart.setOption(wrapped, true));
    assert.equal(errors.length, 1);
    assert.match(errors[0], /tooltip set beside baseOption/);
    assert.deepEqual(Array.from(ns.misplacedOptionKeys({ baseOption: {}, series: [], iwacRows() {} })), ['series', 'iwacRows']);

    // The right forms say nothing: a plain option (where `tooltip` IS read),
    // and a wrapper with its keys on the base.
    errors.length = 0;
    ns.registerChart(element(), (host, chart) => {
        chart.setOption({ tooltip: {}, series: [{ data: [1] }] }, true);
        chart.setOption({ baseOption: { tooltip: {}, series: [{ data: [2] }] }, media: [] }, true);
    });
    assert.deepEqual(errors, []);
    assert.deepEqual(Array.from(ns.misplacedOptionKeys({ tooltip: {}, series: [] })), []);
});

test('a dataZoom window is announced with its keyboard hint', () => {
    const { ns } = loadCore();
    const el = element();
    const instance = ns.registerChart(el, (host, chart) => {
        chart.setOption({
            series: [{ data: [1, 2] }],
            dataZoom: [{ type: 'slider', start: 0, end: 100 }],
        }, true);
    });
    assert.equal(
        instance.calls[0][0].aria.label.description,
        'chart_aria_single:{"title":"Chart","count":2} chart_aria_zoom'
    );
});

test('event markers are not counted, and an empty state is read out', () => {
    const { ns } = loadCore();
    const options = [
        { series: [{ data: [1, 2] }, { iwacAnnotation: true, data: [] }] },
        { title: { text: 'No data available' } },
    ];
    const instance = ns.registerChart(element(), (host, chart) => {
        options.forEach((option) => chart.setOption(option, true));
    });
    const said = instance.calls.map((call) => call[0].aria.label.description);
    assert.equal(said[0], 'chart_aria_single:{"title":"Chart","count":2}');
    // On a panel with a heading the title is the heading; the message on the
    // canvas reached nobody using a screen reader.
    const panel = element({ closest: () => ({ children: [{ tagName: 'H4', textContent: 'Topics' }] }) });
    const empty = ns.registerChart(panel, (host, chart) => chart.setOption(options[1], true));
    assert.equal(empty.calls[0][0].aria.label.description, 'chart_aria_plain:{"title":"Topics"} No data available.');
});

test('disposeWithin releases the charts of a discarded subtree and nothing else', () => {
    const { ns } = loadCore();
    const inside = element();
    const outside = element();
    const mapHost = element();
    const root = {
        contains: (node) => node === inside || node === mapHost,
    };

    const a = ns.registerChart(inside, () => {});
    const b = ns.registerChart(outside, () => {});
    let removed = false;
    const map = { remove() { removed = true; this._removed = true; }, _removed: false };
    ns.registerMap(map, mapHost);
    assert.equal(ns._charts.length, 3);

    assert.equal(ns.disposeWithin(root), 2);
    assert.equal(a.isDisposed(), true, 'the chart inside the root is disposed');
    assert.equal(b.isDisposed(), false, 'the chart outside it is untouched');
    assert.equal(removed, true, 'the map inside it gives its WebGL context back');
    assert.equal(ns._charts.length, 1);
    assert.equal(ns._charts[0].el, outside);
    assert.equal(ns.getLiveChart(inside), null);
    assert.equal(ns.getLiveChart(outside), b);
});

test('pruneCharts keeps a live chart whose host is merely parked outside the document', () => {
    const { ns } = loadCore();
    const parked = element({ isConnected: false });
    const chart = ns.registerChart(parked, () => {});
    ns.pruneCharts();
    assert.equal(chart.isDisposed(), false);
    assert.equal(ns.getLiveChart(parked), chart);

    chart.dispose();
    ns.pruneCharts();
    assert.equal(ns._charts.length, 0, 'a disposed chart is forgotten');
});

/* ------------------------------------------------------------------ */
/*  ns.repaint — keep what the reader set                              */
/* ------------------------------------------------------------------ */

function paintedWith(instance, i) {
    const [option, arg] = instance.calls[i];
    return { option, arg: JSON.parse(JSON.stringify(arg)) };
}

test('repaint merges when the shape is unchanged and rebuilds when it is not', () => {
    const { ns } = loadCore();
    const el = element();
    const instance = ns.registerChart(el, () => {});
    const chart = (n) => ({
        grid: {}, legend: {}, xAxis: { type: 'category', data: ['a', 'b'] }, yAxis: { type: 'value' },
        series: Array.from({ length: n }, (_, i) => ({ name: 's' + i, type: 'line', data: [1, 2] })),
    });

    assert.equal(ns.repaint(instance, chart(1)), false, 'first paint: nothing to merge into');
    assert.deepEqual(paintedWith(instance, 0).arg, { notMerge: true, lazyUpdate: false });

    assert.equal(ns.repaint(instance, chart(3), { lazyUpdate: true }), true, 'same shape, more series: merged');
    assert.deepEqual(paintedWith(instance, 1).arg, { replaceMerge: ['series'], lazyUpdate: true });

    // An empty-state title is a different shape: rebuild, and again after it.
    assert.equal(ns.repaint(instance, { title: { text: 'No data' } }), false);
    assert.deepEqual(paintedWith(instance, 2).arg, { notMerge: true, lazyUpdate: false });
    assert.equal(ns.repaint(instance, chart(2)), false, 'the paint after an empty state is a rebuild');
    assert.equal(ns.repaint(instance, chart(2)), true);

    // A component appearing (a second y axis) is a different shape too.
    const twoAxes = Object.assign(chart(2), { yAxis: [{ type: 'value' }, { type: 'value' }] });
    assert.equal(ns.repaint(instance, twoAxes), false);

    // Forced, and after clear().
    assert.equal(ns.repaint(instance, twoAxes, { notMerge: true }), false);
    ns.forgetShape(instance);
    assert.equal(ns.repaint(instance, twoAxes), false);
    assert.equal(ns.repaint(instance, twoAxes), true);
});

test('a merged repaint drops the builder\'s dataZoom bounds so the reader\'s window survives', () => {
    const { ns } = loadCore();
    const el = element();
    const instance = ns.registerChart(el, () => {});
    const withZoom = () => ({
        xAxis: { data: ['a'] }, yAxis: {},
        dataZoom: [{ type: 'slider', start: 0, end: 100, bottom: 8 }, { type: 'inside' }],
        series: [{ data: [1] }],
    });
    ns.repaint(instance, withZoom());
    const first = paintedWith(instance, 0).option;
    assert.equal(first.dataZoom[0].start, 0, 'the first paint keeps the builder\'s window');

    const fresh = withZoom();
    ns.repaint(instance, fresh);
    const merged = paintedWith(instance, 1).option;
    assert.deepEqual(JSON.parse(JSON.stringify(merged.dataZoom)),
        [{ type: 'slider', bottom: 8 }, { type: 'inside' }]);
    assert.equal(fresh.dataZoom[0].start, 0, 'the caller\'s option is not mutated');
    assert.match(merged.aria.label.description, /chart_aria_zoom/, 'the keyboard hint is still announced');

    // Media updates rebuild: ECharts replaceMerge otherwise deletes series
    // on a media pass without its own series. Reader state is reapplied.
    instance.getOption = () => ({ dataZoom: [{ start: 25, end: 75 }], legend: [{ selected: { Togo: false } }] });
    const wrapped = { baseOption: withZoom(), media: [{ query: {}, option: {} }] };
    ns.repaint(instance, wrapped);
    const third = paintedWith(instance, 2).option;
    assert.equal(third.baseOption.dataZoom[0].start, 0);
    assert.equal(third.media.length, 1);
    assert.equal(wrapped.baseOption.dataZoom[0].start, 0);
    const restored = instance.calls[instance.calls.length - 1][0];
    assert.equal(restored.dataZoom[0].start, 25);
    assert.equal(restored.dataZoom[0].end, 75);
    assert.equal(restored.legend[0].selected.Togo, false);
});

test('repaint on a disposed chart is a no-op', () => {
    const { ns } = loadCore();
    const instance = ns.registerChart(element(), () => {});
    instance.dispose();
    assert.equal(ns.repaint(instance, { series: [] }), false);
    assert.equal(instance.calls.length, 0);
});

/* ------------------------------------------------------------------ */
/*  The option behind the table                                        */
/* ------------------------------------------------------------------ */

test('the last data-bearing option is kept for the table, and each repaint is announced', () => {
    const { ns } = loadCore();
    const events = [];
    const el = element({ dispatchEvent(ev) { events.push([ev.type, ev.bubbles]); } });
    const instance = ns.registerChart(el, (host, chart) => {
        chart.setOption({ title: { text: 'No data' } }, true);
    });
    const empty = ns.lastOption(el);
    assert.equal(empty.title.text, 'No data', 'a notMerge paint is recorded even without series');

    const full = { xAxis: { type: 'category', data: ['a'] }, series: [{ data: [1] }] };
    instance.setOption(full, { replaceMerge: ['series'] });
    assert.equal(ns.lastOption(el), full, 'kept by reference, never cloned');

    instance.setOption({ legend: { show: false } });
    assert.equal(ns.lastOption(el), full, 'a merge without data does not replace it');

    assert.deepEqual(events, [['iwac:repaint', true], ['iwac:repaint', true], ['iwac:repaint', true]]);

    instance.dispose();
    assert.equal(ns.lastOption(el), null);
});

/* ------------------------------------------------------------------ */
/*  Theme swap — one rebuild, whatever the render callback passed      */
/* ------------------------------------------------------------------ */

test('a theme swap turns the render\'s first setOption into a not-merge, once (issue #59)', () => {
    const { ns } = loadCore();
    ns.getChartTheme = () => 'iwac-dark';
    const el = element({ isConnected: true, getBoundingClientRect: () => ({ top: 0, left: 0, bottom: 10, right: 10, width: 10, height: 10 }) });
    // A render in the collection-overview style: a plain merge setOption,
    // then a deliberate partial merge on top of it.
    const instance = ns.registerChart(el, (host, chart) => {
        chart.setOption({ series: [{ type: 'bar', data: [1, 2] }] });
        chart.setOption({ legend: { show: false } });
    });
    let setThemeCalls = 0;
    instance._updateTheme = (name) => { instance._theme = { name }; };
    instance.setTheme = () => { setThemeCalls++; };
    instance.getOption = () => ({});
    // The model a not-merge builds carries the installed theme.
    const native = instance.calls;
    Object.defineProperty(instance, '_model', {
        get() {
            const last = native.filter(([, arg]) => arg && arg.notMerge).length;
            return last ? { getTheme: () => ({ option: instance._theme }) } : null;
        },
    });

    const before = instance.calls.length;
    assert.deepEqual(instance.calls.slice(0, before).map(([, arg]) => arg), [undefined, undefined],
        'the first render is left as written');

    ns.applyThemeToCharts();
    const swap = instance.calls.slice(before).map(([, arg]) => JSON.parse(JSON.stringify(arg ?? null)));
    assert.deepEqual(swap[0], { notMerge: true }, 'the first paint of the swap is a full rebuild');
    assert.equal(swap[1], null, 'the merge after it is untouched');
    assert.equal(setThemeCalls, 0, 'no second pass through setTheme()');
    assert.equal(instance._iwacRebuildNext, false, 'the flag does not outlive the callback');

    // Outside a swap, a plain setOption stays a merge.
    instance.setOption({ legend: { show: true } });
    assert.equal(instance.calls[instance.calls.length - 1][1], undefined);

    // The object and legacy forms keep their lazyUpdate.
    instance._iwacRebuildNext = true;
    instance.setOption({ series: [] }, { lazyUpdate: true, replaceMerge: ['series'] });
    assert.deepEqual(JSON.parse(JSON.stringify(instance.calls[instance.calls.length - 1][1])), { notMerge: true, lazyUpdate: true });
    instance._iwacRebuildNext = true;
    instance.setOption({ series: [] }, false, true);
    assert.deepEqual(JSON.parse(JSON.stringify(instance.calls[instance.calls.length - 1][1])), { notMerge: true, lazyUpdate: true });
});

test('an x-axis name at the axis end gets a right gutter wide enough to print', () => {
    const { ns } = loadCore();
    // No canvas here: "Year" measures 4 × 13 × 0.6 → 32px, + nameGap 15 + 6.
    const option = {
        baseOption: {
            grid: { left: 48, right: 24, containLabel: true },
            xAxis: { type: 'category', name: 'Year' },
            series: [{ data: [1] }],
        },
        media: [
            { query: { maxWidth: 639 }, option: { grid: { right: 12 } } },
            { query: { maxWidth: 1023 }, option: { grid: { top: 20 } } },
        ],
    };
    ns.registerChart(element(), (host, chart) => { chart.setOption(option, true); });
    assert.equal(option.baseOption.grid.right, 53);
    assert.equal(option.media[0].option.grid.right, 53);
    assert.equal(option.media[1].option.grid.right, undefined);

    // Left alone: a name placed elsewhere, a gutter already wide enough, a
    // percent gutter, and an inverted axis (whose end is on the left).
    const untouched = [
        { grid: { right: 24 }, xAxis: { name: 'Year', nameLocation: 'middle' } },
        { grid: { right: 80 }, xAxis: { name: 'Year' } },
        { grid: { right: '10%' }, xAxis: { name: 'Year' } },
        { grid: { right: 24 }, xAxis: { name: 'Year', inverse: true } },
        { grid: { right: 24 }, xAxis: { type: 'value' } },
    ];
    untouched.forEach((opt) => {
        const before = opt.grid.right;
        ns.reserveAxisNameRoom(opt);
        assert.equal(opt.grid.right, before);
    });

    // A second grid is sized by its own axis.
    const two = {
        grid: [{ right: 24 }, { right: 24 }],
        xAxis: [{ gridIndex: 0 }, { gridIndex: 1, name: 'Year', nameGap: 8 }],
    };
    ns.reserveAxisNameRoom(two);
    assert.equal(two.grid[0].right, 24);
    assert.equal(two.grid[1].right, 46);
});

test('a chart gets the height its option asks for, and gives it back', () => {
    const { ns } = loadCore();
    let stylesheet = 320;
    const el = element({ style: { minHeight: '' } });
    Object.defineProperty(el, 'clientHeight', {
        get: () => Math.max(stylesheet, parseInt(el.style.minHeight, 10) || 0),
    });
    const rows = (n) => ({ iwacMinHeight: n, series: [{ type: 'bar', data: [1] }] });
    let drawn = 320;
    const chart = ns.registerChart(el, (_host, instance) => {
        instance.getHeight = () => drawn;
        instance.getWidth = () => 500;
        instance.resize = () => { drawn = el.clientHeight; };
        instance.setOption(rows(490), true);
    });
    assert.equal(el.style.minHeight, '490px');
    assert.equal(drawn, 490, 'resized before it is painted');

    chart.setOption({ legend: { show: true } });
    assert.equal(el.style.minHeight, '490px', 'a nudge is not a repaint');
    chart.setOption(rows((width) => (width < 600 ? 700 : 0)), true);
    assert.equal(el.style.minHeight, '700px');
    chart.setOption(rows(200), true);
    assert.equal(el.style.minHeight, '', 'the stylesheet already gives more');
    chart.setOption(rows(400), true);
    chart.setOption({ title: { text: 'No data' } }, true);
    assert.equal(el.style.minHeight, '');

    el.style.minHeight = '600px';
    chart.setOption(rows(900), true);
    assert.equal(el.style.minHeight, '600px', 'a height the block set is the block’s');
});

test('an option with media rules beside its keys is rebuilt, not merged', () => {
    const { ns } = loadCore();
    const instance = ns.registerChart(element(), () => {});
    const option = () => ({ xAxis: {}, series: [{ data: [1] }], media: [{ query: { maxWidth: 599 }, option: {} }] });
    instance.getOption = () => ({});
    ns.repaint(instance, option());
    assert.equal(ns.repaint(instance, option()), false);
    assert.equal(instance.calls[instance.calls.length - 1][1].notMerge, true);
});

test('containLabel becomes the label bounds, in the base option and in every media rule', () => {
    const { ns } = loadCore();
    const own = { left: 176, containLabel: false };
    const option = {
        baseOption: { grid: [{ left: 8, containLabel: true }, own], xAxis: {}, series: [{ data: [1] }] },
        media: [{ query: { maxWidth: 599 }, option: { grid: { left: 4, containLabel: true } } }, { option: {} }],
    };
    ns.registerChart(element(), (_host, chart) => chart.setOption(option, true));
    for (const grid of [option.baseOption.grid[0], option.media[0].option.grid]) {
        assert.equal(grid.containLabel, false);
        assert.equal(grid.outerBoundsMode, 'same');
        assert.equal(grid.outerBoundsContain, 'axisLabel');
    }
    assert.deepEqual(own, { left: 176, containLabel: false });
});
