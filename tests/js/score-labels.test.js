'use strict';

// Issue #56: places where a chart's label, caveat or export said something
// its data does not. Each test runs the real source in a VM against stub
// panels and checks what the reader is told:
//   - the similar-items strip titles a Topic Explorer score as an LDA topic
//     weight, not with the embedding-similarity caveat;
//   - the Laïcité circulation view prints a 0–1 cosine to three decimals,
//     as the Press Reprints view does, never `cosine × 100` with a `%`;
//   - the Press Language trend lines are straight and leave thin years as
//     gaps, with every year kept in the table;
//   - Compare Newspapers draws each side's grades as shares, in one fixed
//     order, on an axis both sides share.

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = join(__dirname, '..', '..');
const JS = join(ROOT, 'asset', 'js');
const read = (...parts) => readFileSync(join(JS, ...parts), 'utf8');

/** A VM value as a plain one: its arrays come from another realm. */
const plain = (value) => JSON.parse(JSON.stringify(value));

/** The smallest element the renderers build with: tag, class, text, children. */
function fakeEl(tag, cls, text) {
    return {
        tag, className: cls || '', textContent: text == null ? '' : String(text),
        children: [], attributes: {}, style: {}, dataset: {},
        classList: { add() {} },
        appendChild(child) { this.children.push(child); return child; },
        setAttribute(name, value) { this.attributes[name] = value; },
        closest: () => null,
    };
}

/** shared/panels.js itself, for its pure helpers (labels, year filling). */
const REAL = (() => {
    const window = { IWACVis: { t: (k) => k, formatNumber: String, locale: 'en' } };
    vm.runInNewContext(read('charts', 'shared', 'panels.js'), { window, document: {}, console, setTimeout, clearTimeout });
    return window.IWACVis.panels;
})();

function stubPanels(extra) {
    return Object.assign({
        labelled: REAL.labelled,
        fillYears: REAL.fillYears,
        t: (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key),
        formatNumber: (n, opts) => (opts && opts.minimumFractionDigits != null
            ? Number(n).toFixed(opts.minimumFractionDigits) : String(n)),
        formatPercent: (n, d) => `${Number(n).toFixed(d == null ? 1 : d)}%`,
        escapeHtml: String,
        el: fakeEl,
        itemUrl: (base, id) => `${base}/item/${id}`,
        translateKeyed: (prefix, v) => v,
        formatDate: String,
        buildEmptyState: (k) => fakeEl('div', 'empty', k),
    }, extra || {});
}

function run(ns, files) {
    const context = { window: { IWACVis: ns }, console };
    context.window.window = context.window;
    vm.createContext(context);
    for (const [name, src] of files) vm.runInContext(src, context, { filename: name });
    return ns;
}

/** shared/chart-options.js against the stub panels: its real helpers. */
function chartOptions(P) {
    const ns = run({ panels: P }, [['chart-options.js', read('charts', 'shared', 'chart-options.js')]]);
    return ns.chartOptions;
}

/* ----------------------------------------------------------------- */
/*  Similar-items strip: what the score is                            */
/* ----------------------------------------------------------------- */

function similarRenderer() {
    const renderers = {};
    const ns = {
        panels: stubPanels(),
        dashboardLayout: {
            registerRenderer: (name, fn) => { renderers[name] = fn; },
            registerMetadata: () => {},
        },
    };
    run(ns, [['similar-items.js', read('charts', 'shared', 'renderers', 'similar-items.js')]]);
    return renderers.similarItems;
}

function badgeTitles(host) {
    const titles = [];
    (function walk(node) {
        if (node.className === 'iwac-vis-similar-card__score') titles.push(node.title);
        (node.children || []).forEach(walk);
    })(host);
    return titles;
}

test('a topic weight is titled as one, not with the embedding-similarity caveat', () => {
    const render = similarRenderer();
    const items = [{ o_id: 1, title: 'A', score: 0.92 }, { o_id: 2, title: 'B', score: 0.4 }];

    const topic = fakeEl('div');
    render(topic, items, { options: { lowSignal: 0, scoreKind: 'topic' } }, { siteBase: '/s/x' });
    const topicTitles = badgeTitles(topic);
    assert.equal(topicTitles.length, 2);
    assert.match(topicTitles[0], /^similar_topic_score_title:/);
    assert.match(topicTitles[0], /"score":"0\.920"/);

    // Every other strip keeps the cosine wording.
    const cosine = fakeEl('div');
    render(cosine, [{ o_id: 3, title: 'C', similarity: 0.95 }], {}, { siteBase: '/s/x' });
    assert.match(badgeTitles(cosine)[0], /^similar_score_title:/);
});

test('the Topic Explorer asks for the topic kind and hands the weight over as a score', () => {
    const src = read('charts', 'topic-explorer.js');
    assert.match(src, /scoreKind: 'topic'/);
    assert.match(src, /copy\.score = a\.topic_prob;/);
    assert.doesNotMatch(src, /copy\.similarity = a\.topic_prob/);
    // LDA has no -1 outlier topic: the card that always read 0 is gone.
    assert.doesNotMatch(src, /labelKey: 'Outliers'/);
});

test('both locales title a topic weight, and neither calls it a similarity', () => {
    const dict = read('iwac-i18n.js');
    const lines = dict.split('\n').filter((l) => l.includes("'similar_topic_score_title':"));
    assert.equal(lines.length, 2, 'one English and one French entry');
    for (const line of lines) {
        const value = line.slice(line.indexOf(':') + 1);
        assert.doesNotMatch(value, /similar|similarit/i);
        assert.match(value, /Topic weight|Poids du thème/);
    }
});

/* ----------------------------------------------------------------- */
/*  Laïcité circulation: a cosine on its own scale                    */
/* ----------------------------------------------------------------- */

test('a circulation score prints as a three-decimal cosine, never as a percentage', () => {
    const ns = run({ panels: stubPanels(), chartOptions: {} },
        [['circulation.js', read('charts', 'laicite', 'circulation.js')]]);
    assert.equal(ns.laicite.formatSimilarityScore(0.9963), '0.996');
    assert.equal(ns.laicite.formatSimilarityScore(0.97), '0.970');

    const dict = read('charts', 'laicite', 'i18n.js');
    for (const line of dict.split('\n').filter((l) => /'laicite\.circulation_(note|similarity)':/.test(l))) {
        assert.doesNotMatch(line, /\{(value|threshold)\}(\\u202f|\\u00a0|\s)?%/, `a score with a % sign: ${line.trim()}`);
        assert.match(line, /0–1|0 à 1/, 'the scale is stated');
    }
});

/* ----------------------------------------------------------------- */
/*  Press Language: straight lines, thin years masked                 */
/* ----------------------------------------------------------------- */

test('C.maskThinPoints keeps a mean only where its count reaches the floor', () => {
    const C = chartOptions(stubPanels());
    assert.deepEqual(plain(C.maskThinPoints([50, 60, 70, null, 80], [1, 5, 300, 40, undefined], 5)),
        [null, 60, 70, null, null]);
});

test('the Press Language trend lines are straight, gapped under the floor, and tabled whole', () => {
    const P = stubPanels({ bootBlock: () => {} });
    const ns = { panels: P };
    ns.chartOptions = chartOptions(P);
    run(ns, [['lexical-metrics.js', read('charts', 'lexical-metrics.js')]]);
    const byYear = { years: [1961, 1970, 1971], count: [1, 49, 36], readability: [41.2, 55.5, 54.1] };
    const option = ns.lexicalMetrics.trendLineOption(byYear, 'readability',
        { metricLabel: 'Flesch', valueName: 'Flesch score', min: 5 });
    const line = option.series[0];
    assert.equal(line.smooth, false);
    assert.equal(line.connectNulls, false);
    // 1962–1969 hold nothing: they keep their place on the axis, as a gap.
    assert.equal(option.xAxis.data.length, 11);
    assert.deepEqual(plain(option.xAxis.data.slice(-2)), [1970, 1971]);
    assert.deepEqual(plain(line.data), [...Array(9).fill(null), 55.5, 54.1]);

    const tip = option.tooltip.formatter([{ axisValue: '1961', dataIndex: 0, value: null }]);
    assert.match(tip, /lexical\.too_few:\{"count":1,"min":5\}/);
    assert.deepEqual(plain(option.iwacRows()).rows[0], ['1961', 41.2, 1]);
    assert.deepEqual(plain(option.iwacRows()).rows[1], ['1962', '', 0]);
});

/* ----------------------------------------------------------------- */
/*  Compare Newspapers: shares, one order, one scale                  */
/* ----------------------------------------------------------------- */

function compareGrades() {
    const ns = run({ panels: stubPanels() },
        [['sentiment.js', read('charts', 'compare-newspapers', 'sentiment.js')]]);
    return ns.compareNewspapers.sentimentGrades;
}

test('both corpora draw their grades in the scale’s order, whatever order each side lists them in', () => {
    const G = compareGrades();
    const a = [{ label: 'Neutre', count: 10 }, { label: 'Très positif', count: 30 }, { label: 'Non applicable', count: 10 }];
    const b = [{ label: 'Négatif', count: 2 }, { label: 'Positif', count: 18 }];
    const labels = plain(G.union([a, b], 'polarite'));
    assert.deepEqual(labels, ['Très positif', 'Positif', 'Neutre', 'Négatif', 'Non applicable']);

    const sideA = plain(G.shares(a, 'polarite', labels));
    assert.deepEqual(sideA.counts, [30, 0, 10, 0, 10]);
    assert.deepEqual(sideA.shares, [60, 0, 20, 0, 20]);
    assert.equal(sideA.total, 50);
    const sideB = plain(G.shares(b, 'polarite', labels));
    assert.deepEqual(sideB.shares, [0, 90, 0, 10, 0]);

    // Subjectivity levels run 1..5 even when a side lists them otherwise.
    assert.deepEqual(plain(G.union([[{ label: '3', count: 1 }, { label: '1', count: 1 }]], 'subjectivite')), ['1', '3']);
});

test('the two charts share one share axis, and counts ride in the tooltip and the table', () => {
    const G = compareGrades();
    const labels = ['Très central', 'Central'];
    const big = G.shares([{ label: 'Très central', count: 1800 }, { label: 'Central', count: 200 }], 'centralite', labels);
    const small = G.shares([{ label: 'Très central', count: 50 }, { label: 'Central', count: 150 }], 'centralite', labels);
    const max = G.max([big, small]);
    assert.equal(max, 90);

    const option = G.option(small, max, '#123');
    assert.equal(option.xAxis.min, 0);
    assert.equal(option.xAxis.max, 90, 'each side sizing its own axis hid the difference in size');
    assert.deepEqual(plain(option.series[0].data), [25, 75]);
    const tip = option.tooltip.formatter([{ axisValue: 'Central', dataIndex: 1 }]);
    assert.match(tip, /cmp_sentiment_share:\{"pct":"75\.0%","count":150\}/);
    assert.match(tip, /cmp_sentiment_rated:\{"count":200\}/);
    assert.deepEqual(plain(option.iwacRows()).rows, [['Très central', 25, 50], ['Central', 75, 150]]);
});

test('the Compare Newspapers description covers subjectivity and its reliability, in both languages', () => {
    const dict = read('charts', 'compare-newspapers', 'i18n.js');
    const lines = dict.split('\n').filter((l) => l.includes("'cmp_sentiment_desc':"));
    assert.equal(lines.length, 2);
    assert.match(lines[0], /subjectivity/i);
    assert.match(lines[0], /least reliable/);
    assert.match(lines[1], /subjectivité/i);
    assert.match(lines[1], /moins fiable/);
});
