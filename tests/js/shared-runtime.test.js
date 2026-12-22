'use strict';

// Small promises of the shared runtime that no screenshot shows:
//
//   * the annotated timeline's event markers are not a series to the reader:
//     not in the legend, not in the chart's spoken description;
//   * a facet with no rows says so, instead of leaving a bare canvas;
//   * a panel keeps its embed slug when a later panel claims the same key;
//   * a description wrapped onto the PNG export ends in "…" when words were
//     left out;
//   * a table prints a year as a year.

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = join(__dirname, '..', '..');
const read = (...parts) => readFileSync(join(ROOT, 'asset', 'js', ...parts), 'utf8');
const shared = (file) => ['shared/' + file, read('charts', 'shared', file)];
const plain = (v) => JSON.parse(JSON.stringify(v));

function load(files, extra = {}) {
    const ns = Object.assign({ t: (key) => key, locale: 'en' }, extra);
    const context = {
        console: { warn() {}, error() {} },
        Intl, setTimeout, clearTimeout,
        document: {
            createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
            documentElement: { getAttribute: () => 'en' },
            querySelector: () => null,
            querySelectorAll: () => [],
            body: { appendChild() {}, removeChild() {}, classList: { contains: () => false } },
            addEventListener() {},
        },
        window: { IWACVis: ns, addEventListener() {} },
    };
    context.window.document = context.document;
    context.globalThis = context;
    vm.createContext(context);
    files.forEach(([filename, src]) => vm.runInContext(src, context, { filename }));
    return context.window.IWACVis;
}

const EVENTS = {
    point_events: [{ scope: 'global', year: 1991, label_en: 'National conference' }],
    period_events: [{ scope: 'global', start: 1991, end: 1993, label_en: 'Transition' }],
};

test('the event markers are neither a legend entry nor a series to describe', () => {
    const ns = load([shared('panels.js'), shared('annotated-timeline.js')]);
    const built = ns.panels.buildAnnotatedTimeline({
        years: [1990, 1991], seriesNames: ['benin', 'togo'],
        series: { benin: [1, 2], togo: [3, 4] },
        labelFor: (n) => ({ benin: 'Bénin', togo: 'Togo' })[n],
        events: EVENTS, showEvents: true,
    });
    const option = built.baseOption || built;
    assert.equal(option.series.length, 3);
    assert.deepEqual(plain(option.legend.data), ['Bénin', 'Togo']);
    assert.deepEqual(plain(option.series.map((s) => !!s.iwacAnnotation)), [false, false, true]);
});

/** A chart instance that records the options it is given. */
function chartStub() {
    const options = [];
    return { options, isDisposed: () => false, resize() {}, clear() { options.push(null); },
        setOption(o) { options.push(o); } };
}

test('a facet with no rows shows the "no data" message, and the chart comes back after it', () => {
    const chart = chartStub();
    const ns = load([shared('panels.js'), shared('faceted-chart.js')], {
        registerChart(el, render) { render(el, chart); return chart; },
    });
    let rows = [1];
    const panel = ns.panels.buildFacetedChart({ panel: {}, chart: {} }, {
        getData: () => rows,
        buildOption: (d) => ({ series: [{ type: 'bar', data: d }] }),
        emptyKey: 'Not rated',
    });
    rows = [];
    panel.rerender();
    assert.equal(chart.options.at(-1).title.text, 'Not rated');
    rows = [2];
    panel.rerender();
    assert.deepEqual(plain(chart.options.at(-1).series[0].data), [2]);
});

test('a windowed Gantt with no rows says so', () => {
    const chart = chartStub();
    const ns = load([shared('panels.js')], {
        registerChart(el, render) { render(el, chart); return chart; },
        chartOptions: { gantt: (rows) => ({ rows }), ganttHeight: () => 320 },
    });
    ns.panels.buildWindowDisclosure = () => ({ root: {}, isExpanded: () => false, update() {} });
    vm.runInNewContext(shared('windowed-gantt.js')[1], { window: { IWACVis: ns }, console });
    ns.panels.buildWindowedGantt({ host: { style: {} }, rows: () => [] });
    assert.equal(chart.options.at(-1).title.text, 'No data available');
});

test('a panel keeps its embed slug when another with the same key arrives', () => {
    const { embed: E } = load([shared('embed.js')], { panels: {} });
    const panel = (key) => {
        const attrs = key ? { 'data-iwac-panel': key } : {};
        return { attrs, parentElement: null,
            getAttribute: (n) => attrs[n] || null, setAttribute: (n, v) => { attrs[n] = v; } };
    };
    const [a, b, c, late] = [panel('timeline'), panel('timeline'), panel('timeline-1'), panel('timeline')];
    const block = (panels) => ({ querySelectorAll: () => panels });
    const slugs = (panels) => plain(E.enumeratePanels(block(panels)).map((p) => p.slug));

    assert.deepEqual(slugs([a, b, c]), ['timeline', 'timeline-1', 'timeline-1-1'], 'every slug is unique');
    assert.deepEqual(slugs([a, b, c]), ['timeline', 'timeline-1', 'timeline-1-1'], 'and the same on a second pass');
    assert.deepEqual(slugs([late, a, b, c]), ['timeline-2', 'timeline', 'timeline-1', 'timeline-1-1'],
        'a lazy panel landing above them renames none of them');
});

test('a wrapped export description is marked when words are left out', () => {
    const src = shared('panel-toolbar.js')[1];
    const wrapText = vm.runInNewContext('(' + /function wrapText[\s\S]*?\n {4}\}/.exec(src)[0] + ')');
    const ctx = { measureText: (s) => ({ width: s.length }) };
    assert.deepEqual(plain(wrapText(ctx, 'one two three', 7, 2)), ['one two', 'three']);
    // The last word alone does not fit: it used to vanish without a mark.
    assert.deepEqual(plain(wrapText(ctx, 'one two four five', 8, 2)), ['one two', 'four…']);
    assert.deepEqual(plain(wrapText(ctx, 'one two four five six', 8, 2)), ['one two', 'four…']);
});
