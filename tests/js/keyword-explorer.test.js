'use strict';

/** The Keyword Explorer (Index Overview): what is offered is what is drawn. */

const assert = require('node:assert/strict');
const test = require('node:test');
const { loadBlock, plain } = require('./support/block-dom.js');

const FILES = ['i18n', 'keywords-state', 'keywords-filters', 'keywords-chart', 'keywords-table', 'keywords-attention']
    .map((name) => `index-overview/${name}.js`);

/** 45 keywords, of which only the first 30 have a yearly series, as in the real files. */
function subjects() {
    const names = Array.from({ length: 45 }, (_, i) => `Sujet ${String(i + 1).padStart(2, '0')}`);
    const drawn = names.slice(0, 30);
    return {
        years: [1996, 1997, 2001],
        top_keywords: drawn.slice(0, 20),
        global_series: Object.fromEntries(drawn.map((n) => [n, { counts: [1, 2, 3] }])),
        by_country: { Togo: { top_keywords: [names[0]], series: { [names[0]]: { counts: [1, 0, 1] } } } },
        by_newspaper: {},
        all_keywords: names.map((keyword, i) => ({ keyword, total: 90 - i, articles: 90 - i })),
    };
}

function explorer(lang) {
    const page = loadBlock(FILES, { lang });
    const io = page.ns.indexOverview;
    const data = subjects();
    const datasets = { subjects: data, spatial: data, metadata: { countries: ['Togo'], newspapers: ['La Dépêche'] } };
    const state = io.keywordsState.create(datasets);
    const filters = page.host();
    const table = page.host();
    const panel = page.P.buildPanel('iwac-vis-panel', 'Keywords over time');
    page.host().appendChild(panel.panel);
    io.keywordsFilters.render(filters, state, datasets);
    io.keywordsChart.render(panel, state);
    io.keywordsTable.render(table, state);
    return { ...page, io, state, filters, table, panel };
}

test('years without an item stay on the axis, at zero', () => {
    const { charts, state } = explorer();
    assert.deepEqual(plain(charts[0].option.xAxis.data), ['1996', '1997', '1998', '1999', '2000', '2001']);
    assert.deepEqual(plain(charts[0].option.series[0].data), [1, 2, 0, 0, 0, 3]);
    assert.equal(plain(state.derivedSeries()).years.length, 6);
});

test('a newspaper with no series is empty, not the whole collection under its name', () => {
    const { state, panel } = explorer();
    state.set('facet', 'newspaper');
    state.set('newspaper', 'La Dépêche');
    assert.deepEqual(plain(state.derivedSeries().keywords), []);
    assert.equal(panel.chart.hidden, true);
    const banner = panel.panel.querySelector('.iwac-vis-keywords-chart__empty');
    assert.equal(banner.hidden, false);
    assert.equal(banner.textContent, 'No data available');
});

test('only keywords the chart can draw can be added', () => {
    const { state, filters, table } = explorer();
    assert.equal(filters.querySelectorAll('.iwac-vis-keywords-compare__item').length, 30);
    state.set('facet', 'country');
    state.set('country', 'Togo');
    assert.equal(filters.querySelectorAll('.iwac-vis-keywords-compare__item').length, 1);
    const buttons = table.querySelectorAll('button[data-iwac-control]');
    assert.equal(buttons.length, 1);
    assert.equal(buttons[0].getAttribute('aria-label'), 'Add: Sujet 01');
    assert.match(table.textContent, /Not charted/);
});

test('a selected keyword the filters cannot draw is named', () => {
    const { state, panel } = explorer();
    state.toggleKeyword('Sujet 01', true);
    state.toggleKeyword('Sujet 02', true);
    const note = panel.panel.querySelector('.iwac-vis-keywords-chart__undrawn');
    assert.equal(note.hidden, true);
    state.set('facet', 'country');
    state.set('country', 'Togo');
    assert.equal(note.hidden, false);
    assert.match(note.textContent, /Sujet 02/);
    assert.doesNotMatch(note.textContent, /Sujet 01/);
});

test('adding from the table keeps the page and the focus', () => {
    const { table, document } = explorer();
    const next = table.querySelectorAll('button').filter((b) => /next/i.test(b.getAttribute('aria-label') || b.textContent));
    next[0].fire('click');
    const add = table.querySelector('button[data-iwac-control="kw-row:22"]');
    assert.ok(add, 'page 2 starts at the 21st keyword');
    add.focus();
    add.fire('click');
    const same = table.querySelector('button[data-iwac-control="kw-row:22"]');
    assert.ok(same, 'still on page 2');
    assert.equal(same.textContent, 'Remove');
    assert.equal(document.activeElement, same);
});

test('a selected badge says it removes, and hands the focus on', () => {
    const { state, filters, document } = explorer();
    state.toggleKeyword('Sujet 01', true);
    state.toggleKeyword('Sujet 02', true);
    const badges = () => filters.querySelector('.iwac-vis-keywords-compare__badges').querySelectorAll('button');
    assert.equal(badges()[0].getAttribute('aria-label'), 'Remove Sujet 01 from the comparison');
    badges()[0].focus();
    badges()[0].fire('click');
    assert.equal(document.activeElement, badges()[0]);
    badges()[0].fire('click');
    assert.equal(document.activeElement, filters.querySelector('.iwac-vis-keywords-compare__search'));
});

test('every column of the keyword table has a heading', () => {
    const { table } = explorer('fr');
    const heads = table.querySelectorAll('th').map((th) => th.textContent);
    assert.equal(heads.length, 4);
    assert.ok(heads.every(Boolean), heads.join('|'));
});

test('the attention slider steps one year at a time', () => {
    const page = loadBlock(FILES, { before(ns) { ns.panels.withMaplibre = () => Promise.resolve(true); } });
    const panel = page.P.buildPanel('iwac-vis-panel', 'Attention');
    let rows;
    page.P.setPanelRows = (el, fn) => { rows = fn; };
    page.ns.indexOverview.keywordsAttention.render(panel, {
        years: [2001, 2004], global_series: { Togo: { counts: [3, 5] } },
    });
    const table = plain(rows());
    assert.deepEqual(table.rows.map((r) => r[0]), ['2001', '2002', '2003', '2004']);
    assert.deepEqual(table.rows.map((r) => r[6]), [3, 0, 0, 5]);
});
