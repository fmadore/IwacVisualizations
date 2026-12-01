'use strict';

// Term Trends' picker suggestions (asset/js/charts/term-trends.js).
//
// The index is frequency-sorted, so a common substring can fill many slots
// before the one word that starts with the query. The scan used to stop at
// 3 × the suggestion limit matches of either kind, and an exact lemma late
// in the index (`aire` in the 5,000-term index) was never offered.

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = join(__dirname, '..', '..');
const SOURCE = readFileSync(join(ROOT, 'asset', 'js', 'charts', 'term-trends.js'), 'utf8');

function load() {
    const ns = { panels: { bootBlock() {} }, chartOptions: {} };
    vm.runInNewContext(SOURCE, { window: { IWACVis: ns }, console });
    // Arrays made in the sandbox fail deepStrictEqual against this realm's.
    return (...args) => Array.from(ns.termTrends.matchTerms(...args), (pair) => Array.from(pair));
}

test('an exact prefix match late in the index is still suggested', () => {
    const matchTerms = load();
    const terms = [];
    for (let i = 0; i < 55; i++) terms.push([`mot${i}aire`, 1000 - i]);
    terms.push(['aire', 3]);
    const folded = terms.map((pair) => pair[0]);
    const got = matchTerms(terms, folded, 'aire', 12);
    assert.equal(got[0][0], 'aire', 'the only prefix match leads the list');
    assert.equal(got.length, 12);
    assert.deepEqual(got.slice(1).map((p) => p[0]), folded.slice(0, 11));
});

test('prefixes come first, each group most-frequent-first, capped at the limit', () => {
    const matchTerms = load();
    const terms = [['bénin', 9], ['abidjan', 8], ['benoit', 7], ['ben', 6], ['xbenx', 5]];
    const folded = ['benin', 'abidjan', 'benoit', 'ben', 'xbenx'];
    assert.deepEqual(matchTerms(terms, folded, 'ben', 3).map((p) => p[0]), ['bénin', 'benoit', 'ben']);
    assert.deepEqual(matchTerms(terms, folded, 'ben', 12).map((p) => p[0]), ['bénin', 'benoit', 'ben', 'xbenx']);
});
