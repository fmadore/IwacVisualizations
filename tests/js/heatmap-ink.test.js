'use strict';

// Issue #57: `C.heatmapMatrix` printed every cell label in `--ink`, so the
// labels on the dark end of the ramp (light theme) and on the light end
// (dark theme) fell far under 4.5:1. Each label now takes `inkOn()` of its
// own cell through two rich styles. This walks a ramp from the panel surface
// to the primary in both themes, as tokens.json resolves them, and asserts
// every label clears the text floor on the fill it sits on.

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = join(__dirname, '..', '..');
const TOKENS = JSON.parse(readFileSync(join(ROOT, 'tokens.json'), 'utf8'));
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');

const SOURCES = [
    ['iwac-i18n.js', read('asset', 'js', 'iwac-i18n.js')],
    ['panels.js', read('asset', 'js', 'charts', 'shared', 'panels.js')],
    ['chart-options.js', read('asset', 'js', 'charts', 'shared', 'chart-options.js')],
    ['chart-options-special.js', read('asset', 'js', 'charts', 'shared', 'chart-options-special.js')],
];

function parseColor(css) {
    if (typeof css !== 'string') return null;
    const hex = /^#([0-9a-f]{6})$/i.exec(css.trim());
    if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1);
    const fn = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(css.trim());
    if (fn) return [+fn[1], +fn[2], +fn[3], 1];
    return null;
}

/** zrender's `color.lerp`, enough of it: linear sRGB interpolation over stops. */
function lerp(at, stops) {
    const rgb = stops.map(parseColor);
    const scaled = at * (rgb.length - 1);
    const i = Math.min(rgb.length - 2, Math.floor(scaled));
    const f = scaled - i;
    const mix = [0, 1, 2].map((k) => Math.round(rgb[i][k] + (rgb[i + 1][k] - rgb[i][k]) * f));
    return `rgba(${mix[0]},${mix[1]},${mix[2]},1)`;
}

function contrast(a, b) {
    const lum = (c) => {
        const v = c.slice(0, 3).map((x) => x / 255)
            .map((x) => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)));
        return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    };
    const la = lum(a), lb = lum(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function load(theme) {
    const t = TOKENS[theme];
    const tokens = {
        panelBg: TOKENS.values[theme]['--panel-bg'],
        primary: t['--primary'],
        secondary: t['--secondary'],
        ink: t['--ink'],
        inkStrong: t['--ink-strong'],
        inkLight: t['--ink-light'],
        surface: t['--surface'],
        border: t['--border'],
        fontFamily: 'sans-serif',
    };
    const context = {
        console: { warn() {}, error() {} },
        Intl,
        setTimeout,
        clearTimeout,
        document: {
            createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
            documentElement: { getAttribute: () => 'en' },
            body: { appendChild() {}, removeChild() {} },
        },
        echarts: { color: { parse: parseColor, lerp, modifyAlpha: (c) => c } },
        window: { IWACVis: { readColorVar: (n) => n, getChartTokens: () => tokens } },
    };
    context.window.window = context.window;
    context.globalThis = context;
    vm.createContext(context);
    for (const [filename, src] of SOURCES) vm.runInContext(src, context, { filename });
    return { C: context.window.IWACVis.chartOptions, tokens };
}

function labelStyle(series, formatted) {
    const m = /^\{(\w+)\|/.exec(formatted);
    assert.ok(m, `"${formatted}" carries no rich style`);
    return series.label.rich[m[1]];
}
const labelInk = (series, formatted) => labelStyle(series, formatted).color;

/** The text's legibility: against the cell, or against its halo when it has one. */
function legibility(style, fill) {
    const ink = parseColor(style.color);
    const onFill = contrast(ink, parseColor(fill));
    if (onFill >= 4.5 || !style.textBorderColor) return onFill;
    assert.ok(style.textBorderWidth >= 2, 'a halo too thin to carry the glyph');
    return contrast(ink, parseColor(style.textBorderColor));
}

for (const theme of ['light', 'dark']) {
    test(`every heatmap cell label clears 4.5:1 on its own cell (${theme})`, () => {
        const { C, tokens } = load(theme);
        const ramp = [tokens.surface, tokens.primary];
        const cells = Array.from({ length: 21 }, (_, i) => [i, 0, i * 5]);
        const option = C.heatmapMatrix(
            { xLabels: cells.map((c) => String(c[0])), yLabels: ['row'], cells },
            { cellLabels: true, ramp, visualMin: 0, visualMax: 100 });
        const series = option.series[0];
        const used = new Set();
        for (const cell of cells) {
            const v = cell[2];
            const formatted = series.label.formatter({ value: cell });
            if (v === 0) { assert.equal(formatted, ''); continue; }
            const style = labelStyle(series, formatted);
            used.add(style.color);
            const fill = lerp(v / 100, ramp);
            if (contrast(parseColor(style.color), parseColor(fill)) >= 4.5) {
                assert.ok(!style.textBorderColor, `value ${v}: a halo where the ink alone clears 4.5:1`);
            }
            const ratio = legibility(style, fill);
            assert.ok(ratio >= 4.5, `${style.color} on ${fill} (value ${v}) is ${ratio.toFixed(2)}:1`);
        }
        assert.equal(used.size, 2, 'a ramp from surface to primary needs both inks');
    });

    test(`a piecewise heatmap picks the ink from its bin (${theme})`, () => {
        const { C, tokens } = load(theme);
        const ramp = [tokens.surface, tokens.primary];
        const pieces = [{ min: 1, max: 9, label: '1–9' }, { min: 10, label: '10+' }];
        const option = C.heatmapMatrix(
            { xLabels: ['a', 'b'], yLabels: ['row'], cells: [[0, 0, 3], [1, 0, 40]] },
            { cellLabels: true, ramp, pieces });
        const series = option.series[0];
        option.visualMap.pieces.forEach((piece, i) => {
            const v = i === 0 ? 3 : 40;
            const style = labelStyle(series, series.label.formatter({ value: [i, 0, v] }));
            const ratio = legibility(style, piece.color);
            assert.ok(ratio >= 4.5, `${style.color} on bin ${piece.label} (${piece.color}) is ${ratio.toFixed(2)}:1`);
        });
    });

    test(`the resolved cell colour wins over the ramp lookup (${theme})`, () => {
        // `p.color` is what ECharts actually painted (including cells the
        // slider put out of range); the label must follow it.
        const { C, tokens } = load(theme);
        const option = C.heatmapMatrix(
            { xLabels: ['a'], yLabels: ['row'], cells: [[0, 0, 1]] },
            { cellLabels: true, ramp: [tokens.surface, tokens.primary], visualMax: 100 });
        const series = option.series[0];
        const onSurface = labelInk(series, series.label.formatter({ value: [0, 0, 1], color: tokens.surface }));
        const onInk = labelInk(series, series.label.formatter({ value: [0, 0, 1], color: tokens.inkStrong }));
        assert.equal(onSurface, tokens.inkStrong);
        assert.equal(onInk, tokens.surface);
    });
    test(`showZero labels a kappa of 0 and below, legibly, on a signed ramp (${theme})`, () => {
        // Issue #56: the agreement matrix hid every kappa <= 0, because the
        // labels were written for count cross-tabs. With `showZero` and a
        // -1..1 range, 0 sits on the neutral middle stop and a negative
        // value paints towards the secondary, labelled like any other.
        const { C, tokens } = load(theme);
        const ramp = [tokens.secondary, tokens.surface, tokens.primary];
        const values = [-1, -0.5, -0.12, 0, 0.26, 0.5, 1];
        const cells = values.map((v, i) => [i, 0, v]);
        const option = C.heatmapMatrix(
            { xLabels: values.map(String), yLabels: ['row'], cells },
            { cellLabels: true, showZero: true, ramp, visualMin: -1, visualMax: 1 });
        assert.equal(option.visualMap.min, -1);
        const series = option.series[0];
        for (const cell of cells) {
            const formatted = series.label.formatter({ value: cell });
            assert.notEqual(formatted, '', `kappa ${cell[2]} is left unlabelled`);
            const fill = lerp((cell[2] + 1) / 2, ramp);
            const ratio = legibility(labelStyle(series, formatted), fill);
            assert.ok(ratio >= 4.5, `kappa ${cell[2]} on ${fill} is ${ratio.toFixed(2)}:1`);
        }
        // A null cell is still blank: no value, no label.
        assert.equal(series.label.formatter({ value: [0, 0, null] }), '');
    });

    test(`without showZero a count cross-tab still leaves its empty cells blank (${theme})`, () => {
        const { C, tokens } = load(theme);
        const option = C.heatmapMatrix(
            { xLabels: ['a', 'b'], yLabels: ['row'], cells: [[0, 0, 0], [1, 0, 3]] },
            { cellLabels: true, ramp: [tokens.surface, tokens.primary], visualMin: 0 });
        const series = option.series[0];
        assert.equal(series.label.formatter({ value: [0, 0, 0] }), '');
        assert.notEqual(series.label.formatter({ value: [1, 0, 3] }), '');
    });
}
