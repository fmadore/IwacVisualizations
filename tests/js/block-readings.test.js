'use strict';

// What a block tells its reader about a number, where the first version told
// them something else. The real shared helpers and the real block sources run
// in a VM; only the DOM, the charts and the boot are stand-ins.
//
//   - Distinctive Vocabulary printed a log₂ length beside true multipliers;
//   - Press Reprints gave the generator's cap as the number of pairs found;
//   - the year and month axes closed up over empty periods;
//   - a share of three articles was drawn at the scale of a trend;
//   - Recent additions kept an image and a source column for records with
//     neither;
//   - the Scary Terms race opened on one bar of one occurrence.

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const JS = join(__dirname, '..', '..', 'asset', 'js');
const plain = (value) => JSON.parse(JSON.stringify(value));
const base = (option) => option.baseOption || option;

/** The shared helpers, then the block files, over a boot that does nothing. */
function load(files, locale = 'en') {
    const context = {
        console,
        document: { createElement: () => ({ setAttribute() {}, appendChild() {}, classList: { add() {} }, style: {} }) },
        setTimeout, clearTimeout,
        window: {},
    };
    context.window.window = context.window;
    context.window.IWACVis = { t: (k) => k, formatNumber: String, locale };
    vm.createContext(context);
    const run = (name) => vm.runInContext(readFileSync(join(JS, 'charts', name), 'utf8'), context, { filename: name });
    ['shared/panels.js', 'shared/responsive.js', 'shared/chart-options.js',
        'shared/chart-options-bar.js', 'shared/chart-options-hbar.js'].forEach(run);
    const ns = context.window.IWACVis;
    ns.t = ns.panels.t = (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key);
    ns.panels.bootBlock = () => {};
    ns.panels.buildTable = () => ({ root: {} });
    files.forEach(run);
    return ns;
}

test('a word found only here says so, and never prints its log₂ as a multiplier', () => {
    const { distinctiveVocabulary } = load(['distinctive-vocabulary.js']);
    const option = distinctiveVocabulary.keynessOption({
        name: 'Burkina Faso',
        terms: [
            { token: 'faib', log_ratio: 11.8, rate_ratio: null, count: 1897, g2: 2514, q: 0 },
            { token: 'mossi', log_ratio: 1.7, rate_ratio: 3.25, count: 40, g2: 60, q: 0.001 },
        ],
    });
    const label = option.series[0].label.formatter;
    assert.equal(label({ dataIndex: 0, value: 11.8 }), 'keyness_only_here');
    assert.match(label({ dataIndex: 1, value: 1.7 }), /^×3\.\d+$/);
    assert.match(option.tooltip.formatter({ dataIndex: 0 }), /keyness_tooltip_only/);
    assert.deepEqual(plain(option.iwacRows().rows[0]), ['faib', 'keyness_only_here', 1897, 11.8]);
});

test('the reprints figure is the pairs found, whichever bundle says so', () => {
    const { pressReprints: R } = load(['press-reprints.js']);
    const capped = { published_pairs: 500 };
    assert.equal(R.pairsFound({ truncated: true, stats: { ...capped, pairs_found: 935, cross_newspaper_pairs: 1 } }), 935);
    assert.equal(R.pairsFound({ truncated: true, stats: { ...capped, cross_newspaper_pairs: 935 } }), 935);
    assert.equal(R.pairsFound({ truncated: false, stats: { published_pairs: 12 } }), 12);

    const unknown = { truncated: true, stats: capped };
    assert.equal(R.pairsFound(unknown), null);
    assert.equal(R.pairsCard(unknown).value, '500+');
    assert.match(R.truncationNote({ truncated: true, stats: { pairs_found: 935 } }, 500), /"n":"500","total":"935"/);
});

test('a reprint pair names the test that found it', () => {
    const { pressReprints: R } = load(['press-reprints.js']);
    assert.equal(R.matchLabel({ test: 'lexical' }), 'reprints.match_lexical');
    assert.equal(R.matchLabel({ test: 'semantic' }), 'reprints.match_semantic');
    assert.equal(R.matchLabel({}), '—', 'a bundle older than the field');
});

test('the growth chart keeps quiet months, at zero, with the total standing still', () => {
    const { chartOptions: C } = load(['collection-overview/growth-bar.js']);
    const option = base(C.growthBar({
        months: ['2024-07', '2024-10', '2024-11'],
        monthly_additions: [891, 1138, 970],
        cumulative_total: [8764, 9902, 10872],
    }));
    assert.deepEqual(plain(option.xAxis.data), ['2024-07', '2024-08', '2024-09', '2024-10', '2024-11']);
    assert.deepEqual(plain(option.series[0].data), [891, 0, 0, 1138, 970]);
    assert.deepEqual(plain(option.series[1].data), [8764, 8764, 8764, 9902, 10872]);
    assert.equal(option.series[1].smooth, false);
});

test('the byline share leaves empty and thin years as gaps', () => {
    const { pressBylines } = load(['press-bylines.js']);
    const option = pressBylines.trendOption({ years: [1964, 1966, 1967], total: [3, 40, 10], signed: [3, 10, 5] });
    assert.deepEqual(plain(option.xAxis.data), [1964, 1965, 1966, 1967]);
    assert.deepEqual(plain(option.series[0].data), [null, null, 25, 50]);
    assert.match(option.tooltip.formatter([{ dataIndex: 0, axisValue: '1964', value: null }]),
        /"signed":"3","total":"3"/, 'the gap still gives its counts');
});

test('a term’s share is a gap where the year holds a handful of articles', () => {
    const { termTrends } = load(['term-trends.js']);
    assert.deepEqual(plain(termTrends.shareSeries([3, 0, 20], [3, 0, 80])), [null, null, 25]);
});

test('recent additions shows only the columns its records can fill', () => {
    const { collectionOverview } = load(['collection-overview/recent-additions.js']);
    const keys = (items) => plain(collectionOverview.recentAdditions.columnsFor(items)).map((c) => c.key);
    const reference = { title: 'R', type: 'reference', source: '', thumbnail: null, added_date: '2026-12-09' };
    const article = { title: 'A', type: 'article', source: 'Sidwaya', thumbnail: '/a.jpg', added_date: '2026-12-09' };
    assert.deepEqual(keys([reference, reference]), ['title', 'type', 'added_date']);
    assert.deepEqual(keys([article, reference]), ['thumbnail', 'title', 'type', 'source', 'added_date']);
    assert.deepEqual(keys([article, reference, reference]), ['title', 'type', 'source', 'added_date']);
});

test('the race starts at its first podium, and the adjective rule waits for its data', () => {
    const { scaryTerms: S } = load(['scary-terms/helpers.js']);
    assert.equal(S.raceStartIndex([[1, 0, 0], [1, 0, 0], [1, 2, 0], [2, 2, 1]]), 3);
    assert.equal(S.raceStartIndex([[1, 0], [1, 1]]), 0, 'no podium anywhere: from the start');
    assert.equal(S.countsPlainAdjectives({ term_definitions: { 'extrémisme': ['extrême', 'extrémisme'] } }), true);
    assert.equal(S.countsPlainAdjectives({ term_definitions: { 'extrémisme': ['extrémisme'] } }), false);
    assert.equal(S.countsPlainAdjectives({}), true, 'unknown: make no claim');
});

test('a race axis counts whole occurrences', () => {
    const { chartOptions: C } = load(['scary-terms/bars.js']);
    assert.equal(base(C.scaryTerms({ entries: [['extrémisme', 1]], race: true })).xAxis.minInterval, 1);
});
