'use strict';

// The calendar heatmap's Day view, read back as a table (issue #50).
//
// Day-view series are `coordinateSystem: 'calendar'` heatmaps with no
// category axis, so chart-rows.js said "yes, tabular" (the series carry data)
// and then built nothing: the table opened on "No data available" and the CSV
// returned without a file. The option now carries its own `iwacRows`; this
// renders the Day view through the real renderer and reads the painted
// option with the real chart-rows.js, the way the panel toolbar does.

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = join(__dirname, '..', '..');
const SHARED = join(ROOT, 'asset', 'js', 'charts', 'shared');
const RENDERER = readFileSync(join(SHARED, 'renderers', 'calendar-heatmap.js'), 'utf8');
const ROWS = readFileSync(join(SHARED, 'chart-rows.js'), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

function fakeEl() {
    return {
        style: {},
        children: [],
        parentNode: null,
        appendChild(child) { this.children.push(child); return child; },
        insertBefore(child) { this.children.push(child); return child; },
    };
}

function render(data, options) {
    const renderers = {};
    const painted = [];
    const P = {
        t: (key) => key,
        el: () => fakeEl(),
        escapeHtml: (s) => String(s),
        buildEmptyState: () => fakeEl(),
        AXIS_FONT_SM: 11,
    };
    const ns = {
        panels: P,
        dashboardLayout: {
            registerRenderer(name, fn) { renderers[name] = fn; },
            registerMetadata() {},
        },
        CHART_FONT: 12,
        getChartTokens: () => ({}),
        heatmapRamp: () => ['#fff', '#000'],
        hijri: { monthLabels: () => ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'] },
        registerChart(el, cb) {
            cb(el, { setOption(option) { painted.push(option); } });
        },
    };
    const context = { console, window: { IWACVis: ns } };
    vm.createContext(context);
    vm.runInContext(ROWS, context, { filename: 'chart-rows.js' });
    vm.runInContext(RENDERER, context, { filename: 'calendar-heatmap.js' });

    const panel = fakeEl();
    const el = fakeEl();
    el.parentNode = panel;
    renderers.calendarHeatmap(el, data, { options });
    return { P, painted };
}

test('the Day view lists every dated cell, in date order, for the table and the CSV', () => {
    const { P, painted } = render(
        { cells: [['2021-03-02', 4], ['2020-01-15', 3], ['2020-01-16', 0], ['2020-12-31', 1]] },
        { granularity: 'day', views: ['day'] }
    );
    assert.equal(painted.length, 1);
    const option = painted[0];
    assert.equal(option.series[0].coordinateSystem, 'calendar');
    assert.ok(P.hasTabularOption(option), 'the table buttons are offered');
    assert.deepEqual(plain(P.optionToRows(option)), {
        columns: [{ label: 'Date', numeric: false }, { label: 'Count', numeric: true }],
        rows: [['2020-01-15', 3], ['2020-12-31', 1], ['2021-03-02', 4]],
    });
});

test('the Month view still reads its year x month grid from the axes', () => {
    const { P, painted } = render(
        { cells: [['2020-01-15', 3], ['2020-02-01', 2]] },
        { granularity: 'month', views: ['month'] }
    );
    const table = P.optionToRows(painted[0]);
    assert.ok(table && table.rows.length, 'month rows come from the category axes, as before');
    assert.equal(typeof painted[0].iwacRows, 'undefined', 'only the Day view needs its own rows');
});
