'use strict';

/** Periodicals: the theme behind the issue cards, chosen by bar or by keyboard. */

const assert = require('node:assert/strict');
const test = require('node:test');
const { loadBlock } = require('./support/block-dom.js');

function mount() {
    const page = loadBlock(['periodicals-overview/i18n.js', 'periodicals-overview/topics.js']);
    const grid = page.host();
    const topic = (id, label) => ({ id, label, mean_mass: 0.2, issues: 3, items: [{ title: `Issue of ${id}`, share: 0.4 }] });
    page.ns.periodicalsOverview.topics.render(grid, {
        topics: { n_topics: 2, topics: [topic(4, 'mois_ramadan - jeûne - prière'), topic(9, 'hadj - mecque - voyage')] },
    }, {});
    const ranking = page.charts[page.charts.length - 1];
    return {
        ranking,
        grid,
        select: grid.querySelector('select'),
        shown: () => grid.querySelector('.iwac-vis-topic-selected').textContent,
        cards: () => grid.querySelector('.iwac-vis-similar-strip').textContent,
    };
}

test('the select chooses the theme, and names it without the model’s underscores', () => {
    const { select, shown, cards } = mount();
    assert.deepEqual(select.children.map((o) => o.textContent), ['mois ramadan · jeûne', 'hadj · mecque']);
    assert.match(shown(), /mois ramadan - jeûne - prière/);
    select.value = '9';
    select.fire('change');
    assert.match(shown(), /hadj - mecque - voyage/);
    assert.match(cards(), /Issue of 9/);
});

test('a click on a bar moves the select with it', () => {
    const { ranking, select, cards } = mount();
    ranking.handlers.click({ dataIndex: 1 });
    assert.equal(select.value, '9');
    assert.match(cards(), /Issue of 9/);
});

test('the panels are sections of the page', () => {
    const { grid } = mount();
    assert.equal(grid.querySelectorAll('h2').length, 2);
    assert.equal(grid.querySelectorAll('h4').length, 0);
});
