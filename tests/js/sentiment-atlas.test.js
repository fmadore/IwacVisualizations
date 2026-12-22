'use strict';

// The Sentiment Atlas's pure helpers (charts/sentiment-atlas/scales.js,
// compare.js, trends.js), run in a VM against stub panels.
//
// Three things here are easy to get subtly wrong and invisible on a chart:
//   - Spearman's rho from a cross-tab of counts must equal rho over the
//     articles it counts, ties and all — the midrank shortcut is only right
//     if every cell's articles share one rank pair;
//   - a v0.3.0 bundle (polarity, exact agreement) must adapt into the
//     v0.4.0 shape with every statistic it never carried left null, so the
//     panel prints "n/a" rather than a kappa of 0;
//   - folding years into decades must sum counts before taking shares, never
//     average the yearly shares.

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = join(__dirname, '..', '..');
const read = (file) => readFileSync(join(ROOT, 'asset', 'js', 'charts', 'sentiment-atlas', file), 'utf8');

/** shared/chart-options.js run against stub panels, for its pure helpers. */
function realChartOptions() {
    const window = { IWACVis: { panels: { t: (k) => k, escapeHtml: String, formatNumber: String } } };
    const context = { window, console };
    vm.createContext(context);
    vm.runInContext(readFileSync(join(ROOT, 'asset', 'js', 'charts', 'shared', 'chart-options.js'), 'utf8'),
        context, { filename: 'chart-options.js' });
    return window.IWACVis.chartOptions;
}

/** shared/panels.js itself, for its pure helpers (labels, year filling). */
function realPanels() {
    const window = { IWACVis: { t: (k) => k, formatNumber: String, locale: 'en' } };
    vm.runInNewContext(readFileSync(join(ROOT, 'asset', 'js', 'charts', 'shared', 'panels.js'), 'utf8'),
        { window, document: {}, console, setTimeout, clearTimeout });
    return window.IWACVis.panels;
}

function load() {
    const { labelled, fillYears } = realPanels();
    const ns = {
        panels: {
            labelled,
            fillYears,
            t: (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key),
            formatNumber: (n) => String(n),
            escapeHtml: (s) => String(s),
            el: () => ({ appendChild() {} }),
        },
        chartOptions: {
            polarityPalette: () => ({}),
            centralityPalette: () => ({}),
            subjectivityPalette: () => ({}),
            // The option scaffolding trendOption composes with.
            _dataZoom: () => [],
            _grid: (o) => o,
            _legend: (o) => o || {},
            _percentAxisLabel: () => ({}),
            _valueAxisName: () => ({}),
            // The real masking helper (shared/chart-options.js), not a copy.
            maskThinPoints: realChartOptions().maskThinPoints,
            // Records what the pair matrix asks the shared heatmap for.
            heatmapMatrix: (data, opts) => ({ series: [{}], data, opts }),
        },
    };
    ns.panels.itemUrl = (base, id) => `${base}/item/${id}`;
    ns.panels.sentimentModelLabel = (key) => `label:${key}`;
    const context = { window: { IWACVis: ns }, console };
    vm.createContext(context);
    for (const file of ['scales.js', 'compare.js', 'trends.js', 'map.js']) {
        vm.runInContext(read(file), context, { filename: file });
    }
    return ns.sentimentAtlas;
}

/** A VM value as a plain one: its arrays come from another realm. */
const plain = (value) => JSON.parse(JSON.stringify(value));

/** Spearman's rho over expanded observations, by brute force. */
function spearmanBrute(pairs) {
    const rank = (values) => {
        const sorted = values.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
        const ranks = new Array(values.length);
        for (let i = 0; i < sorted.length;) {
            let j = i;
            while (j + 1 < sorted.length && sorted[j + 1][0] === sorted[i][0]) j++;
            const mid = (i + j) / 2 + 1;
            for (let k = i; k <= j; k++) ranks[sorted[k][1]] = mid;
            i = j + 1;
        }
        return ranks;
    };
    const x = rank(pairs.map((p) => p[0]));
    const y = rank(pairs.map((p) => p[1]));
    const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
    const mx = mean(x);
    const my = mean(y);
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    x.forEach((xi, i) => {
        sxy += (xi - mx) * (y[i] - my);
        sxx += (xi - mx) ** 2;
        syy += (y[i] - my) ** 2;
    });
    return sxy / Math.sqrt(sxx * syy);
}

test('Spearman from a cross-tab equals Spearman over its articles', () => {
    const S = load();
    const table = [
        [12, 4, 0, 1, 0],
        [6, 20, 9, 2, 1],
        [1, 8, 30, 11, 3],
        [0, 2, 9, 18, 7],
        [0, 1, 2, 6, 10],
    ];
    const pairs = [];
    table.forEach((row, i) => row.forEach((n, j) => {
        for (let k = 0; k < n; k++) pairs.push([i, j]);
    }));
    const out = S.spearmanFromTable(table);
    assert.equal(out.n, pairs.length);
    assert.ok(Math.abs(out.rho - spearmanBrute(pairs)) < 1e-12);
    assert.ok(out.p < 0.001);
    assert.equal(S.rhoBand(out.rho), 'strong');
});

test('Spearman is null, not zero, when a margin has no spread', () => {
    const S = load();
    assert.equal(S.spearmanFromTable([[5, 3, 2]]).rho, null);
    assert.equal(S.spearmanFromTable([]).rho, null);
    // Too few articles for a p-value at all.
    assert.equal(S.spearmanFromTable([[3, 0], [0, 4]]).p, null);
});

test('kappa bands follow Landis and Koch, and an undefined kappa has none', () => {
    const S = load();
    assert.deepEqual(
        plain([-0.1, 0.1, 0.3, 0.5, 0.7, 0.9].map(S.kappaBand)),
        ['poor', 'slight', 'fair', 'moderate', 'substantial', 'almost_perfect'],
    );
    assert.equal(S.kappaBand(null), null);
    assert.equal(S.kappaBand(NaN), null);
});

test('reading order runs low to high, with Not applicable after the scale', () => {
    const S = load();
    const data = {
        polarity_order: ['Très positif', 'Positif', 'Neutre', 'Négatif', 'Très négatif', 'Non applicable'],
        centrality_order: ['Très central', 'Central', 'Secondaire', 'Marginal', 'Non abordé'],
    };
    assert.deepEqual(plain(S.readingOrder(data, 'polarity')),
        ['Très négatif', 'Négatif', 'Neutre', 'Positif', 'Très positif', 'Non applicable']);
    assert.deepEqual(plain(S.readingOrder(data, 'centrality')),
        ['Non abordé', 'Marginal', 'Secondaire', 'Central', 'Très central']);
    assert.deepEqual(plain(S.readingOrder(data, 'subjectivity')), ['1', '2', '3', '4', '5']);
    // The map's colour steps cover the same five grades, lowest first.
    assert.deepEqual(plain(S.meanScale('polarity').steps.map((s) => s[1])),
        ['Très négatif', 'Négatif', 'Neutre', 'Positif', 'Très positif']);
});

test('a v0.3.0 bundle adapts to polarity alone, with no invented kappa', () => {
    const S = load();
    const legacy = {
        polarity_order: ['Très positif', 'Positif', 'Neutre', 'Négatif', 'Très négatif', 'Non applicable'],
        agreement: [{ models: ['a', 'b'], co_rated: 10, agreement_pct: 60, matrix: [[1]] }],
    };
    assert.deepEqual(plain(S.compareDimensions(legacy)), ['polarity']);
    const rel = S.reliabilityFor(legacy, 'polarity');
    assert.equal(rel.pairs[0].n, 10);
    assert.equal(rel.pairs[0].exact, 60);
    for (const key of ['kappa', 'weighted_kappa', 'within_one', 'n_ordinal']) {
        assert.equal(rel.pairs[0][key], null, key);
    }
    assert.equal(rel.panel, null);
    assert.equal(S.reliabilityFor(legacy, 'centrality'), null);
    assert.equal(S.panelCaption(legacy, 'polarity'), '');
});

test('decades sum the yearly counts before the share is taken', () => {
    const S = load();
    const data = {
        years: [1998, 1999, 2000, 2001],
        trends: {
            common: { negative: { n: [10, 30, 5, 5], k: { a: [1, 9, 0, 5] } } },
            available: { negative: { n: { a: [12, 30, 5, 6] }, k: { a: [1, 9, 0, 6] } } },
        },
    };
    const models = [{ key: 'a', label: 'A' }];
    const decades = S.trendSeries(data, 'negative', 'decade', 'common', models);
    assert.deepEqual(plain(decades.periods), [1990, 2000]);
    assert.deepEqual(plain(decades.n.a), [40, 10]);
    assert.deepEqual(plain(decades.k.a), [10, 5]);
    const own = S.trendSeries(data, 'negative', 'year', 'available', models);
    assert.deepEqual(plain(own.n.a), [12, 30, 5, 6]);

    // A point under the minimum is a gap, not a share of a handful.
    const option = S.trendOption(data, { target: 'negative', period: 'year', cohort: 'common', min: 10 },
        models, () => '');
    assert.deepEqual(plain(option.series[2].data), [10, 30, null, null]);
});

/* ------------------------------------------------------------------ */
/*  Issue #56: what the atlas's labels, lines and exports claim         */
/* ------------------------------------------------------------------ */

test('the dissent caption sizes its split example to the panel, in place of a fixed three–two', () => {
    const S = load();
    assert.equal(S.dissentSplitNote(6), 'sentiment.dissent_split:{"count":6,"major":4,"minor":2}');
    assert.equal(S.dissentSplitNote(5), 'sentiment.dissent_split:{"count":5,"major":3,"minor":2}');
    // Three models cannot split two against the rest: no sentence at all.
    assert.equal(S.dissentSplitNote(3), '');
    assert.equal(S.dissentSplitNote(0), '');
});

test('the dictionaries no longer name a five-model split', () => {
    const registry = JSON.parse(readFileSync(join(ROOT, 'config', 'sentiment-models.json'), 'utf8'));
    assert.ok(registry.active.length >= 4, 'the split sentence needs at least four models');
    assert.doesNotMatch(read('i18n.js'), /three–two|trois contre deux/);
});

test('the trend minimum is the bundle’s, or 5 for a bundle without one', () => {
    const S = load();
    assert.equal(S.trendMinimum({ trends: { min_count: 20 } }), 20);
    assert.equal(S.trendMinimum({}), 5);
    assert.equal(S.trendMinimum(null), 5);
});

test('subjectivity by year draws straight segments and leaves thin years as gaps', () => {
    const S = load();
    const data = {
        years: [2000, 2001, 2002, 2003],
        trends: { min_count: 20 },
        models: {
            a: { subjectivity_by_year: { mean: [2.5, 3.9, 2.4, null], n: [120, 3, 20, 0] } },
        },
    };
    const option = S.subjectivityOption(data, [{ key: 'a', label: 'A' }], () => '');
    const line = option.series[0];
    assert.equal(line.smooth, false, 'a spline overshoots between uneven yearly means');
    assert.equal(line.connectNulls, false);
    assert.deepEqual(plain(line.data), [2.5, null, 2.4, null]);

    // The tooltip says why a point is missing; the table keeps every mean.
    const tip = option.tooltip.formatter([{ axisValue: '2001', seriesIndex: 0, dataIndex: 1, value: null, marker: '', seriesName: 'A' }]);
    assert.match(tip, /sentiment\.trend_too_few:\{"count":3\}/);
    const table = plain(option.iwacRows());
    assert.deepEqual(table.rows[1], ['2001', 3.9, 3]);
    assert.deepEqual(table.rows[3], ['2003', '', 0]);
});

test('a silent year keeps its place on every yearly series, and moves the heatmap with it', () => {
    const S = load();
    const data = S.withEveryYear({
        years: [1998, 2000],
        models: {
            a: {
                polarity_by_year: { Positif: [3, 5] },
                centrality_by_year: { Central: [1, 2] },
                subjectivity_by_year: { mean: [2.5, 3], n: [9, 8] },
                centrality_heatmap: [[0, 0, 4, 9], [1, 1, 2, 8]],
            },
        },
        trends: {
            min_count: 5,
            common: { negative: { n: [9, 8], k: { a: [3, 4] } } },
            available: { negative: { n: { a: [9, 8] }, k: { a: [3, 4] } } },
        },
    });
    assert.deepEqual(plain(data.years), [1998, 1999, 2000]);
    const a = plain(data.models.a);
    assert.deepEqual(a.polarity_by_year.Positif, [3, 0, 5]);
    assert.deepEqual(a.centrality_by_year.Central, [1, 0, 2]);
    assert.deepEqual(a.subjectivity_by_year, { mean: [2.5, null, 3], n: [9, 0, 8] });
    assert.deepEqual(a.centrality_heatmap, [[0, 0, 4, 9], [1, 2, 2, 8]]);
    assert.deepEqual(plain(data.trends.common.negative), { n: [9, 0, 8], k: { a: [3, 0, 4] } });
    assert.deepEqual(plain(data.trends.available.negative), { n: { a: [9, 0, 8] }, k: { a: [3, 0, 4] } });

    const whole = { years: [1998, 1999], models: {} };
    assert.equal(S.withEveryYear(whole), whole, 'nothing to fill, nothing copied');
});

test('the kappa matrix labels zero, and runs below it only when a pair is negative', () => {
    const S = load();
    const models = [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }, { key: 'c', label: 'C' }];
    function bundle(kappas) {
        return {
            reliability: {
                polarity: {
                    labels: ['x'],
                    pairs: [
                        { models: ['a', 'b'], n: 10, exact: 50, kappa: kappas[0] },
                        { models: ['a', 'c'], n: 10, exact: 40, kappa: kappas[1] },
                    ],
                    panel: null,
                },
            },
        };
    }
    const positive = S.pairMatrixOption(bundle([0.3, 0]), 'polarity', 'kappa', models);
    assert.equal(positive.opts.showZero, true, 'a kappa of 0 is a finding, not an empty cell');
    assert.equal(positive.opts.visualMin, 0);
    assert.equal(positive.opts.ramp.length, 2);

    const negative = S.pairMatrixOption(bundle([0.3, -0.12]), 'polarity', 'kappa', models);
    assert.equal(negative.opts.visualMin, -1, 'a negative kappa must not clamp onto the colour of zero');
    assert.equal(negative.opts.ramp.length, 3, 'zero sits on the neutral middle stop');
    assert.ok(plain(negative.data.cells).some((c) => c.value[2] === -0.12));

    // Exact agreement is a share of matching labels: no signed range, no zero labels.
    const exact = S.pairMatrixOption(bundle([0.3, -0.12]), 'polarity', 'exact', models);
    assert.equal(exact.opts.showZero, false);
    assert.equal(exact.opts.visualMin, 0);
});

test('the places table carries the model’s mean rating and its rated count', () => {
    const S = load();
    const bundle = {
        min_rated: 5,
        places: [
            { name: 'Cotonou', o_id: 7, n: 40 },
            { name: 'Kano', o_id: 8, n: 3 },
            { name: 'Nowhere', n: 0 },
        ],
        models: { m: { polarity: { n: [30, 2, 0], mean: [0.4567, -1, null] } } },
    };
    const table = plain(S.placeRows(bundle, { model: 'm', dim: 'polarity' }, '/s/x'));
    assert.deepEqual(table.columns.map((c) => c.label), [
        'Place', 'Articles',
        'sentiment.map_col_mean:{"dimension":"Polarity","model":"label:m"}',
        'sentiment.map_col_rated',
    ]);
    assert.deepEqual(table.rows, [
        [{ text: 'Cotonou', href: '/s/x/item/7' }, 40, 0.46, 30],
        // Under the map's threshold the bubble is grey; the table still
        // gives the mean, beside the n that says how far to trust it.
        [{ text: 'Kano', href: '/s/x/item/8' }, 3, -1, 2],
    ]);
});
