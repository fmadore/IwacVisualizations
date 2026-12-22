'use strict';

/** Compare Newspapers: the figures behind "only in", the maps and the names. */

const assert = require('node:assert/strict');
const test = require('node:test');
const { loadBlock, plain, golden } = require('./support/block-dom.js');

const PARTS = ['i18n', 'helpers', 'picker', 'metrics', 'overlap', 'timeline', 'subjects', 'wordclouds',
    'map', 'sentiment', 'newspapers'].map((name) => `compare-newspapers/${name}.js`);

const corpus = (over) => ({
    type: 'articles', scope: 'country', name: 'Benin', subjects: [], spatial: [], geo_points: [], ...over,
});

function withMap(ns) {
    const P = ns.panels;
    const seen = { map: { addControl(c) { this.ctrl = c; } } };
    Object.assign(P, {
        // The panel is returned before it is on a page, and the map waits.
        withMaplibre(host, build) { host.isConnected = true; seen.build = build; },
        createIwacMap: () => seen.map,
        createIwacPopup() {},
        normalizeColorForMapLibre: (c) => c,
        buildCountFeatures(pts) {
            return { collection: pts.map((p) => p.name), max: Math.max(1, ...pts.map((p) => p.count)) };
        },
        attachFeatureStateHover() {},
        attachMapClickPopup() {},
        setPanelRows(panel, fn) { seen.rows = fn; },
        attachChoroplethToggle(map, config) {
            seen.config = config;
            return { setMode(m) { seen.mode = m; }, updateCounts(c, o) { seen.counts = c; seen.unit = o.labelKey; } };
        },
    });
    ns.seen = seen;
}

test('with the full counts, "only in" is a fact about the corpus', () => {
    const { ns, host } = loadBlock(PARTS);
    const CN = ns.compareNewspapers;
    const a = corpus({ name: 'A', subjects: [{ name: 'Hadj', count: 90 }, { name: 'Islam', count: 80 }],
        subject_counts: { Hadj: 90, Islam: 80 } });
    // B uses "Hadj" 40 times, below its own top list.
    const b = corpus({ name: 'B', subjects: [{ name: 'Islam', count: 70 }],
        subject_counts: { Islam: 70, Hadj: 40 } });
    const counts = CN.tagCounts(a, b, 'subjects');
    const overlap = plain(CN.computeOverlap(a.subjects, b.subjects, counts, 12));
    assert.equal(overlap.onlyATotal, 0);
    assert.deepEqual(overlap.shared.map((e) => [e.name, e.countA, e.countB]), [['Islam', 80, 70], ['Hadj', 90, 40]]);

    const panel = host();
    panel.appendChild(CN.buildOverlapPanel('Subject overlap', 'subjects', a, b, {}));
    assert.match(panel.textContent, /Only in A/);
});

test('with an older bundle, the panel speaks of the top lists', () => {
    const { ns, host } = loadBlock(PARTS);
    const CN = ns.compareNewspapers;
    const a = corpus({ name: 'A', subjects: [{ name: 'Hadj', count: 90 }] });
    const b = corpus({ name: 'B', subjects: [{ name: 'Islam', count: 70 }] });
    const counts = CN.tagCounts(a, b, 'subjects');
    assert.equal(counts.exact, false);
    assert.equal(counts.b('Hadj'), null);
    const panel = host();
    panel.appendChild(CN.buildOverlapPanel('Subject overlap', 'subjects', a, b, {}));
    assert.doesNotMatch(panel.textContent, /Only in A/);
});

test('the subjects chart draws no zero it does not know', () => {
    const { ns, charts } = loadBlock(PARTS);
    ns.chartOptions = { barRowsHeight: (rows) => 22 * rows };
    const a = corpus({ name: 'A', subjects: [{ name: 'Hadj', count: 90 }] });
    const b = corpus({ name: 'B', subjects: [{ name: 'Islam', count: 70 }] });
    ns.compareNewspapers.buildTopSubjects(a, b);
    assert.deepEqual(plain(charts[0].option.series.map((s) => s.data)), [[null, 90], [70, null]]);
    ns.compareNewspapers.buildTopSubjects(
        { ...a, subject_counts: { Hadj: 90 } }, { ...b, subject_counts: { Islam: 70, Hadj: 4 } });
    assert.deepEqual(plain(charts[1].option.series.map((s) => s.data)), [[0, 90], [70, 4]]);
});

test('two corpora of the same name stay apart', () => {
    const { ns } = loadBlock(PARTS);
    const names = (a, b) => plain(ns.compareNewspapers.distinctNames(a, b)).map((d) => d.name);
    assert.deepEqual(names(corpus(), corpus({ type: 'publications' })),
        ['Benin (Newspaper articles)', 'Benin (Islamic publications)']);
    assert.deepEqual(names(corpus(), corpus()), ['Benin (A)', 'Benin (B)']);
    assert.deepEqual(names(corpus(), corpus({ name: 'Togo' })), ['Benin', 'Togo']);
});

test('the timeline keeps the years nobody published in', () => {
    const { ns, charts } = loadBlock(PARTS);
    const base = ['compare-newspapers', 'articles'];
    const a = golden('compare_newspapers', ...base, 'country-benin.json');
    const b = golden('compare_newspapers', ...base, 'country-togo.json');
    ns.compareNewspapers.buildTimeline(a, b);
    const years = plain(charts[0].option.xAxis.data).map(Number);
    years.forEach((y, i) => assert.equal(y, years[0] + i));
    charts[0].option.series.forEach((s) => assert.equal(s.data.length, years.length));
});

test('the map: own country out of the bubbles, in the table and the shares', () => {
    const { ns } = loadBlock(PARTS, { before: withMap });
    const a = corpus({ name: 'Benin', ownName: 'Benin', geo_points: [
        { name: 'Benin', country: 'Benin', count: 900 },
        { name: 'Lomé', country: 'Togo', count: 100 },
    ] });
    const b = corpus({ name: 'Togo', ownName: 'Togo', geo_points: [
        { name: 'Togo', country: 'Togo', count: 9 },
        { name: 'Cotonou', country: 'Benin', count: 1 },
    ] });
    const panel = ns.compareNewspapers.buildMap(a, b, {});
    assert.ok(panel);
    const rows = plain(ns.seen.rows().rows);
    assert.deepEqual(rows.find((r) => r[0] === 'Benin'), ['Benin', 'Benin', 900, 0]);

    ns.seen.build();
    assert.deepEqual(plain(ns.seen.config.countryCounts), { Benin: 90, Togo: 10 });
    const ctrl = ns.seen.map.ctrl.onAdd();
    const button = (mode) => ctrl.querySelectorAll('button').find((x) => x.dataset.mode === mode);
    button('diff').fire('click');
    // 90 % of A's tags against 10 % of B's: 80 points, whatever the sizes.
    assert.deepEqual(plain(ns.seen.counts), { Benin: 80, Togo: -80 });
    assert.equal(ns.seen.mode, 'choropleth');
    assert.equal(ns.seen.unit, 'compare.map_diff_unit', 'points, not a share');
});

/* ---- The two sides loading ------------------------------------------ */

function block() {
    const pending = {};
    let render;
    const page = loadBlock([...PARTS, 'compare-newspapers.js'], {
        before(ns) {
            ns.panels.bootBlock = (cfg) => { render = cfg.render; };
            ns.panels.fetchJSON = (url) => new Promise((resolve, reject) => {
                pending[/([\w-]+)\.json/.exec(url)[1]] = { resolve, reject };
            });
        },
    });
    const container = page.host();
    render(container, golden('compare_newspapers', 'compare-newspapers', 'index.json'), { basePath: '', siteBase: '' });
    const results = container.querySelector('.iwac-vis-compare-results');
    const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });
    return { ...page, container, results, pending, settle };
}

test('a corpus that fails stays announced when the other side arrives', async (t) => {
    const { results, pending, settle } = block();
    t.mock.method(console, 'error', () => {});
    assert.ok(results.querySelector('.iwac-vis-loading'), 'loading is said, not "choose two corpora"');
    const [a, b] = Object.keys(pending);
    pending[a].reject(new Error('HTTP 500'));
    await settle();
    assert.ok(results.querySelector('.iwac-vis-error'));
    pending[b].resolve(golden('compare_newspapers', 'compare-newspapers', 'articles', `${b}.json`));
    await settle();
    assert.ok(results.querySelector('.iwac-vis-error'), 'the failure is still on the page');
    assert.doesNotMatch(results.textContent, /Choose two corpora/);
});
