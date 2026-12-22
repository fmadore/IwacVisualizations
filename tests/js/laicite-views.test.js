'use strict';

/** Laïcité: what the actor, corpora, sentiment and reference views state. */

const assert = require('node:assert/strict');
const test = require('node:test');
const { loadBlock, plain } = require('./support/block-dom.js');

const FILES = ['i18n', 'helpers', 'actors', 'collocates', 'corpora', 'sentiment', 'references', 'controls']
    .map((name) => `laicite/${name}.js`);

const load = (lang) => {
    const page = loadBlock(['shared/chart-options-special.js', 'shared/chart-options-bar.js', ...FILES], { lang });
    return { ...page, L: page.ns.laicite };
};

const actor = (name, type, i) => ({ name, type, items: 9 - i, tagged: 1, by_decade: [1 + i, 2, 3], by_subset: {} });
const ACTORS = {
    decades: ['1990s', '2000s', '2010s'],
    actors: [actor('A', 'Personnes', 0), actor('B', 'Personnes', 1), actor('X', 'Organisations', 2),
        actor('Y', 'Organisations', 3)],
};

test('a theme swap redraws the actors of the current filter', () => {
    const { L, host, charts, themeSwap } = load();
    const built = L.buildActors({ bundle: ACTORS, state: { actorType: '' }, siteBase: '' });
    host().appendChild(built.root);
    built.mount();
    built.update({ actorType: 'Organisations' });
    themeSwap();
    const axis = [].concat(charts[0].option.yAxis)[0].data;
    assert.deepEqual(plain(axis).sort(), ['X', 'Y']);
});

test('decades read as decades in both languages', () => {
    const { L, host, charts } = load('fr');
    const built = L.buildActors({ bundle: ACTORS, state: {}, siteBase: '' });
    host().appendChild(built.root);
    built.mount();
    assert.deepEqual(plain([].concat(charts[0].option.xAxis)[0].data), ['années 1990', 'années 2000', 'années 2010']);
    assert.equal(L.collocateSliceLabel('by_decade', '1990s'), 'années 1990');
    assert.equal(load('en').L.collocateSliceLabel('by_decade', '1990s'), '1990s');
});

test('a decade of three rated articles shows no shares, and says why', () => {
    const { L, P, host, charts } = load();
    P.aiMark = () => P.el('span');
    L.buildMatchedSentiment = () => P.el('details');
    const data = {
        rated: 43, items: 43, polarity: {}, subjectivity: [1, 1, 1, 1, 1], corpus: { polarity: {}, subjectivity: [] },
        polarity_by_decade: { '1980s': { Négatif: 3 }, '1990s': { Négatif: 10, Neutre: 30 } },
        by_newspaper: [],
    };
    const built = L.buildSentiment({ bundle: { models: ['m'], items: 50, by_model: { m: data } }, state: {} });
    host().appendChild(built.root);
    built.mount();
    const chart = charts.find((c) => {
        const axis = (c.option.baseOption || c.option).xAxis;
        return axis && plain(axis.data || []).includes('1990s');
    });
    const option = chart.option.baseOption || chart.option;
    const negative = option.series.find((s) => s.data[1] === 25);
    assert.ok(negative, '10 of 40 is 25%');
    option.series.forEach((s) => assert.equal(s.data[0], null));
    const tip = (i) => option.tooltip.formatter(option.series.map((s) => (
        { dataIndex: i, seriesName: s.name, value: s.data[i], marker: '' })));
    assert.match(tip(1), /40 rated articles/);
    assert.match(tip(0), /3 rated articles, too few/);
});

test('work types and languages are translated on the English page', () => {
    const { L, host } = load();
    const built = L.buildReferences({
        bundle: {
            years: [2001], by_year: [1], by_type: { Livre: 1 }, by_language: { Anglais: 1 }, by_country: {},
            items: [{ title: 'W', type: 'Livre', languages: ['Anglais'], year: 2001 }],
        },
        state: {},
    });
    const page = host();
    page.appendChild(built.root);
    assert.match(page.textContent, /Book 1/);
    assert.match(page.textContent, /English 1/);
    assert.match(page.textContent, /2001 · Book · English/);
    assert.doesNotMatch(page.textContent, /Livre|Anglais/);
});

test('the rate chart has a slot for every year, and a gap where there is none', () => {
    const { L, host, charts } = load();
    const built = L.buildCorpora({
        bundle: { by_subset: { articles: { per_10k: 1, by_year: { 1998: { per_10k: 2 }, 2001: { per_10k: 4 } } } } },
        metadata: {},
    });
    host().appendChild(built.root);
    built.mount();
    const option = charts[0].option.baseOption || charts[0].option;
    assert.deepEqual(plain(option.xAxis.data), ['1998', '1999', '2000', '2001']);
    assert.deepEqual(plain(option.series[0].data), [2, null, null, 4]);
});

test('an address naming a scope and its slice, or a frame and a country, is kept whole', () => {
    const { L, P } = load();
    const store = P.createStore({
        trendsCountry: null, kwicCountry: '', arenaCountry: '', mapCountry: '', mapFrame: '', colScope: 'global', colSlice: null,
    }, { reduce: L.laiciteReducer(['Togo']) });
    store.patch({ colScope: 'by_country', colSlice: 'Togo' });
    assert.equal(store.state.colSlice, 'Togo');
    store.patch({ trendsCountry: 'Togo', mapFrame: 'ecole' });
    assert.equal(store.state.mapFrame, 'ecole');
    assert.equal(store.state.mapCountry, '', 'the map splits by one or the other');
    store.patch({ arenaCountry: '' });
    store.patch({ arenaCountry: 'Togo' });
    assert.equal(store.state.mapCountry, 'Togo');
    assert.equal(store.state.mapFrame, '', 'a country from another view clears the frame');
});
