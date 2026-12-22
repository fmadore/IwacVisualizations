'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const SOURCE = readFileSync(
    join(__dirname, '..', '..', 'asset', 'js', 'charts', 'shared', 'panels.js'), 'utf8');

function load(locale) {
    const context = { console, document: {}, setTimeout, clearTimeout, window: { IWACVis: { locale, t: (k) => k } } };
    vm.createContext(context);
    vm.runInContext(SOURCE, context, { filename: 'panels.js' });
    return context.window.IWACVis.panels;
}
/** Out of the vm realm, so deepEqual compares values and not prototypes. */
const plain = (value) => JSON.parse(JSON.stringify(value));

test('fillYears puts the empty years back', () => {
    const P = load('en');
    assert.deepEqual(plain(P.fillYears([1912, 1915, 1916], [[3, 1, 2]])), {
        periods: [1912, 1913, 1914, 1915, 1916],
        columns: [[3, 0, 0, 1, 2]],
        filled: true,
    });
});

test('fillYears keeps string years as strings, keyed columns keyed, and null where asked', () => {
    const P = load('en');
    assert.deepEqual(plain(P.fillYears(['1960', '1962'], { a: [0.5, 0.7] }, null)), {
        periods: ['1960', '1961', '1962'],
        columns: { a: [0.5, null, 0.7] },
        filled: true,
    });
});

test('fillYears leaves a whole, an unparseable, a repeated or an absurd axis alone', () => {
    const P = load('en');
    for (const years of [[], [1990], [1990, 1991, 1992], ['n.d.', 1991], [1990, 1990], [2, 9024]]) {
        const columns = [years.map(() => 1)];
        const out = P.fillYears(years, columns);
        assert.equal(out.filled, false);
        assert.equal(out.periods, years);
        assert.equal(out.columns, columns);
    }
});

test('fillMonths crosses a year boundary', () => {
    const P = load('en');
    assert.deepEqual(plain(P.fillMonths(['2024-11', '2025-02'], [[4, 6]])), {
        periods: ['2024-11', '2024-12', '2025-01', '2025-02'],
        columns: [[4, 0, 0, 6]],
        filled: true,
    });
});

test('labels follow the site language', () => {
    assert.equal(load('en').labelled('Source', 'Le Temps'), 'Source: Le Temps');
    assert.equal(load('fr').labelled('Source', 'Le Temps'), 'Source\u00a0: Le Temps');
    assert.equal(load('en').decadeLabel('1990s'), '1990s');
    assert.equal(load('fr').decadeLabel('1990s'), 'années 1990');
    assert.equal(load('fr').decadeLabel(1960), 'années 1960');
    assert.equal(load('fr').decadeLabel('n.d.'), 'n.d.');
});

test('a topic short label reads as words, not tokeniser keys', () => {
    const P = load('en');
    assert.equal(P.topicShortLabel('mouvement_sunnite - sein_umma - fidèle'), 'mouvement sunnite · sein umma');
    assert.equal(P.topicShortLabel('', 4), 'Topic 4');
});
