'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function responsive() {
    const context = { window: { IWACVis: { panels: {} } } };
    vm.runInNewContext(readFileSync(join(__dirname, '../../asset/js/charts/shared/responsive.js'), 'utf8'), context);
    return context.window.IWACVis.responsive;
}

test('media fallback restores only overridden layout properties without copying data or selection', () => {
    const R = responsive();
    const base = { grid: { left: 64, top: 48 },
        yAxis: [{ nameGap: 50 }, { nameGap: 60 }],
        dataZoom: [{ bottom: 8, height: 18, start: 20, end: 70 }],
        legend: { selected: { Togo: false } }, series: [{ data: [1, 2] }] };
    const rules = [{ query: { maxWidth: 640 }, option: {
        grid: { left: 42 }, yAxis: [{ nameGap: 28, axisLabel: { fontSize: 9 } }, { nameGap: 28 }],
        dataZoom: [{ bottom: 4, height: 14 }]
    } }];
    const before = JSON.stringify({ base, rules });
    const result = R.withMedia(base, rules);
    assert.deepEqual(JSON.parse(JSON.stringify(result.media[1])), { option: {
        grid: { left: 64 }, yAxis: [{ nameGap: 50, axisLabel: { fontSize: null } }, { nameGap: 60 }],
        dataZoom: [{ bottom: 8, height: 18 }]
    } });
    assert.equal(JSON.stringify({ base, rules }), before, 'caller-owned options stay unchanged');
});

test('media fallbacks combine presets and respect an explicit caller fallback', () => {
    const R = responsive();
    const base = { grid: { left: 60 }, yAxis: { axisLabel: { width: 180 } } };
    const result = R.withMedia(base, R.gridMedia, R.labelMedia());
    assert.equal(result.media.length, 3);
    assert.equal(result.media[2].option.grid.left, 60);
    assert.equal(result.media[2].option.yAxis.axisLabel.width, 180);
    const fallback = { option: { grid: { left: 80 } } };
    const explicit = R.withMedia(base, R.gridMedia, [fallback]);
    assert.equal(explicit.media.length, 2);
    assert.equal(explicit.media[1], fallback);
    assert.equal(R.withMedia(base, {}), base);
});

test('the JS breakpoints are the theme’s, and a "below" rule ends one pixel short', () => {
    // V-13: R.BP said sm: 640 while tokens.json and every stylesheet say 600.
    const tokens = JSON.parse(readFileSync(join(__dirname, '../../tokens.json'), 'utf8'));
    const R = responsive();
    const px = (v) => Number(String(v).replace('px', ''));
    assert.deepEqual(Object.keys(R.BP).sort(), Object.keys(tokens.breakpoints).sort());
    for (const [name, value] of Object.entries(tokens.breakpoints)) {
        assert.equal(R.BP[name], px(value), `R.BP.${name}`);
        assert.equal(R.below(name), px(value) - 1);
    }
    assert.equal(R.gridMedia[0].query.maxWidth, px(tokens.breakpoints.sm) - 1);
});

test('responsive presets and chart option builders keep interpretive labels at or above 13px (--text-xs)', () => {
    const root = join(__dirname, '..', '..');
    const context = {
        console,
        echarts: {},
        window: {
            IWACVis: {
                locale: 'en',
                CHART_FONT: 13,
                t: (k) => k,
                formatNumber: (v) => String(v),
                formatPercent: (v) => String(v) + '%',
                formatCompact: (v) => String(v),
                getChartTokens: () => ({
                    surface: '#fdfcfb',
                    surfaceRaised: '#faf8f6',
                    ink: '#13161c',
                    inkStrong: '#05070c',
                    inkLight: '#3f4349',
                    muted: '#66696e',
                    border: '#ced1d6',
                    fontFamily: 'Public Sans, sans-serif',
                }),
                getPalette: () => ['#18298d', '#85253a', '#4f8751'],
                getSeriesColor: () => '#18298d',
                heatmapRamp: () => ['#fdfcfb', '#ced1d6', '#18298d'],
                hijri: { monthLabels: () => ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] },
            },
        },
    };
    vm.createContext(context);
    for (const file of ['panels.js', 'responsive.js', 'chart-options.js', 'chart-options-special.js', 'chart-options-graph.js']) {
        vm.runInContext(readFileSync(join(root, 'asset/js/charts/shared', file), 'utf8'), context, { filename: file });
    }
    const { panels: P, responsive: R, chartOptions: C } = context.window.IWACVis;

    assert.ok(P.AXIS_FONT_SM >= 13);
    assert.ok(R.labelMedia()[0].option.yAxis.axisLabel.fontSize >= 13);
    const valRule = R.valueChartMedia({ hasZoom: true })[0].option;
    assert.ok(valRule.xAxis.axisLabel.fontSize >= 13);
    assert.ok(valRule.yAxis.axisLabel.fontSize >= 13);
    assert.ok(valRule.yAxis.nameTextStyle.fontSize >= 13);

    const gantt = C.gantt([{ name: 'Sidwaya', country: 'Burkina Faso', year_min: 1990, year_max: 2020, total: 10 }]);
    assert.ok(gantt.media[0].option.yAxis.axisLabel.fontSize >= 13);
    assert.ok(gantt.media[0].option.xAxis.axisLabel.fontSize >= 13);

    const treemap = C.treemap({ name: 'Root', children: [{ name: 'Togo', children: [{ name: 'Article', value: 12 }] }] });
    const tmSeries = treemap.series[0];
    assert.ok(tmSeries.label.rich.n.fontSize >= 13);
    assert.ok(tmSeries.label.rich.v.fontSize >= 13);
    assert.ok(tmSeries.upperLabel.rich.u.fontSize >= 13);

    const seg = C.segmentedBar([{ name: 'Positif', count: 8 }, { name: 'Neutre', count: 2 }], { axisLabel: 'Polarity', colors: { Positif: '#4f8751', Neutre: '#66696e' } });
    assert.ok(seg.series[0].label.fontSize >= 13);
    assert.ok(seg.legend.textStyle.fontSize >= 13);
    assert.ok(seg.yAxis.axisLabel.fontSize >= 13);

    const sun = C.sunburst([{ name: 'A', value: 5 }]);
    assert.ok(sun.series[0].label.fontSize >= 13);

    const hm = C.heatmap({ years: [2020, 2021], months: [1, 2], cells: [[0, 0, 3]] });
    assert.ok(hm.xAxis.axisLabel.fontSize >= 13);
    assert.ok(hm.yAxis.axisLabel.fontSize >= 13);
    assert.ok(hm.visualMap.textStyle.fontSize >= 13);

    const mat = C.heatmapMatrix({ xLabels: ['A', 'B'], yLabels: ['X', 'Y'], cells: [[0, 0, 4]] }, { cellLabels: true });
    assert.ok(mat.series[0].label.fontSize >= 13);
    assert.ok(mat.series[0].label.rich.deep.fontSize >= 13);
    assert.ok(mat.xAxis.axisLabel.fontSize >= 13);
    assert.ok(mat.yAxis.axisLabel.fontSize >= 13);

    const chord = C.chord({ names: ['A', 'B'], matrix: [[0, 2], [2, 0]] });
    assert.ok(chord.series[0].label.fontSize >= 13);
});
