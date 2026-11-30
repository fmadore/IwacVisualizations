'use strict';

// Regression guard for the person/entity dashboard sentiment bars. IWAC-theme
// deliberately exposes OKLCH and color-mix() tokens; browsers can paint those
// strings, but ECharts' zrender hover-emphasis path cannot parse and lift them.
// The panel must therefore use IWACVis.readColorVar(), which resolves every
// token to a legacy rgb()/rgba() value before it reaches C.segmentedBar.
//
// The rating-scale → token maps live in chart-options.js (C.polarityPalette /
// centralityPalette / subjectivityPalette), so this test loads that file FOR
// REAL and only stubs C.segmentedBar. Faking the palettes too would leave the
// assertions below checking the fake — and the mapping they exist to protect
// is precisely what a consolidation could get wrong.

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = join(__dirname, '..', '..');
const SOURCE = readFileSync(
    join(ROOT, 'asset', 'js', 'charts', 'person-dashboard', 'sentiment.js'),
    'utf8'
);
const CHART_OPTIONS = readFileSync(
    join(ROOT, 'asset', 'js', 'charts', 'shared', 'chart-options.js'),
    'utf8'
);

class FakeElement {
    constructor(className = '') {
        this.children = [];
        this.className = className;
        this.innerHTML = '';
        this.style = {};
        this.dataset = {};
        this.textContent = '';
        this.classList = {
            add: (...names) => {
                const current = new Set(this.className.split(/\s+/).filter(Boolean));
                names.forEach((name) => current.add(name));
                this.className = [...current].join(' ');
            },
        };
    }

    appendChild(child) {
        this.children.push(child);
        return child;
    }
}

test('sentiment palettes resolve modern CSS colours before ECharts receives them', () => {
    const segmentedCalls = [];
    let rawStyleReads = 0;

    const P = {
        buildEmptyState: () => new FakeElement('empty'),
        buildFacetButtons: () => ({ root: new FakeElement('facets') }),
        el: (tag, className) => new FakeElement(className || ''),
        sentimentModelLabel: (key) => key,
        t: (key) => key,
    };
    // Pre-seeded with the spy; chart-options.js extends this same object
    // (`ns.chartOptions = ns.chartOptions || {}`), so the real ramp lookups
    // land alongside it rather than replacing it.
    const C = {
        segmentedBar(segments, opts) {
            segmentedCalls.push({
                axisLabel: opts.axisLabel,
                colors: { ...opts.colors },
                fallbackColor: opts.fallbackColor,
            });
            return { series: [] };
        },
    };
    const ns = {
        panels: P,
        chartOptions: C,
        readColorVar: (name) => `resolved:${name}`,
        registerChart(el, paint) {
            const chart = {
                clear() {},
                isDisposed: () => false,
                setOption() {},
            };
            paint(el, chart);
            return chart;
        },
    };
    const context = {
        console,
        document: { body: {} },
        getComputedStyle() {
            rawStyleReads += 1;
            throw new Error('sentiment panel bypassed IWACVis.readColorVar()');
        },
        window: { IWACVis: ns },
    };
    vm.createContext(context);
    vm.runInContext(CHART_OPTIONS, context, { filename: 'shared/chart-options.js' });
    assert.equal(
        typeof context.window.IWACVis.chartOptions.polarityPalette,
        'function',
        'chart-options.js did not publish the ramp lookups'
    );
    assert.equal(
        typeof context.window.IWACVis.chartOptions.segmentedBar,
        'function',
        'chart-options.js clobbered the segmentedBar spy'
    );
    vm.runInContext(SOURCE, context, { filename: 'person-dashboard/sentiment.js' });

    const model = {
        rated_articles: 3,
        polarite: [{ name: 'Positif', count: 1 }],
        centralite: [{ name: 'Très central', count: 1 }],
        subjectivite: [{ name: '5', count: 1 }],
    };
    context.window.IWACVis.personDashboard.sentiment.render(
        { chart: new FakeElement('host') },
        {
            sentiment: {
                by_role: {
                    all: { models: ['model'], by_model: { model } },
                },
            },
        },
        { role: 'all', subscribe() {} }
    );

    assert.equal(rawStyleReads, 0, 'raw OKLCH/color-mix values reached the panel');
    const latest = new Map(segmentedCalls.slice(-3).map((call) => [call.axisLabel, call]));
    assert.equal(latest.size, 3, 'expected polarity, centrality and subjectivity bars');
    assert.equal(
        latest.get('Polarity').colors.Positif,
        'resolved:--iwac-vis-sent-pos'
    );
    assert.equal(
        latest.get('Centrality').colors['Très central'],
        'resolved:--iwac-vis-cent-1'
    );
    assert.equal(
        latest.get('Subjectivity').colors['5'],
        'resolved:--iwac-vis-subj-5'
    );
    for (const call of latest.values()) {
        assert.ok(
            Object.values(call.colors).every((value) => value.startsWith('resolved:')),
            `${call.axisLabel} contains an unresolved colour`
        );
        assert.equal(call.fallbackColor, 'resolved:--iwac-vis-sent-neutral');
    }
});

/**
 * Render the panel for one model, on stubs, and return its host. Each
 * chart's `setOption` is counted per measure.
 */
function renderPanel(model) {
    const P = {
        buildEmptyState: () => new FakeElement('empty'),
        buildFacetButtons: () => ({ root: new FakeElement('facets') }),
        el: (tag, className) => new FakeElement(className || ''),
        sentimentModelLabel: (key) => key,
        t: (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key),
    };
    const ns = {
        panels: P,
        chartOptions: { segmentedBar: () => ({ series: [] }) },
        readColorVar: (name) => name,
        registerChart(el, paint) {
            const chart = { clear() {}, isDisposed: () => false, setOption() {}, resize() {} };
            paint(el, chart);
            return chart;
        },
    };
    const context = { console, document: { body: {} }, window: { IWACVis: ns } };
    vm.createContext(context);
    vm.runInContext(CHART_OPTIONS, context, { filename: 'shared/chart-options.js' });
    vm.runInContext(SOURCE, context, { filename: 'person-dashboard/sentiment.js' });
    const host = new FakeElement('host');
    ns.personDashboard.sentiment.render(
        { chart: host },
        { sentiment: { by_role: { all: { models: ['m'], by_model: { m: model } } } } },
        { role: 'all', subscribe() {} }
    );
    return host;
}

const byMeasure = (host, cls) => Object.fromEntries(host.children
    .filter((c) => c.className.split(/\s+/).includes(cls))
    .map((c) => [c.dataset.measure, c]));

test('each measure is gated on its own ratings and captioned with its own count (issue #56)', () => {
    // Polarity and centrality rated on 7 articles, subjectivity on none: the
    // panel used to test polarity alone and leave the subjectivity host
    // empty on screen, under one "7 articles" caption for all three bars.
    const host = renderPanel({
        rated_articles: 7,
        polarite: [{ name: 'Positif', count: 5 }, { name: 'Neutre', count: 2 }],
        centralite: [{ name: 'Très central', count: 7 }],
        subjectivite: [{ name: '1', count: 0 }, { name: '2', count: 0 }],
    });
    const charts = byMeasure(host, 'iwac-vis-sentiment__chart');
    const captions = byMeasure(host, 'iwac-vis-sentiment__caption');
    assert.deepEqual(Object.keys(charts), ['polarite', 'centralite', 'subjectivite']);
    assert.equal(charts.polarite.style.display, '');
    assert.equal(charts.centralite.style.display, '');
    assert.equal(charts.subjectivite.style.display, 'none', 'an unrated measure must not leave an empty host');
    assert.equal(captions.subjectivite.style.display, 'none');
    assert.equal(captions.polarite.textContent, 'sentiment_measure_rated:{"measure":"Polarity","count":7}');
    assert.equal(captions.centralite.textContent, 'sentiment_measure_rated:{"measure":"Centrality","count":7}');
    const empty = host.children.find((c) => c.className === 'empty');
    assert.equal(empty.style.display, 'none');
});

test('a model that rated a measure the others lack still shows that measure', () => {
    // Partial coverage the other way round: no polarity, some subjectivity.
    const host = renderPanel({
        rated_articles: 0,
        polarite: [],
        centralite: [],
        subjectivite: [{ name: '2', count: 4 }, { name: '4', count: 2 }],
    });
    const charts = byMeasure(host, 'iwac-vis-sentiment__chart');
    const captions = byMeasure(host, 'iwac-vis-sentiment__caption');
    assert.equal(charts.subjectivite.style.display, '');
    assert.equal(captions.subjectivite.textContent, 'sentiment_measure_rated:{"measure":"Subjectivity","count":6}');
    assert.equal(charts.polarite.style.display, 'none');
    assert.equal(host.children.find((c) => c.className === 'empty').style.display, 'none');
});

test('a model with no rating on any measure shows the empty state alone', () => {
    const host = renderPanel({ rated_articles: 0, polarite: [], centralite: [], subjectivite: [] });
    const charts = byMeasure(host, 'iwac-vis-sentiment__chart');
    for (const el of Object.values(charts)) assert.equal(el.style.display, 'none');
    assert.equal(host.children.find((c) => c.className === 'empty').style.display, '');
});
