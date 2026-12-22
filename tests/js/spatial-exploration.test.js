'use strict';

/** Spatial Exploration: what the administrative map counts, and says it leaves out. */

const assert = require('node:assert/strict');
const test = require('node:test');
const { loadBlock, plain, golden } = require('./support/block-dom.js');

const DATA = golden('spatial_exploration/spatial-exploration.json');

function fakeMap() {
    const layers = {}, sources = {}, handlers = {};
    return {
        handlers,
        on(type, layer, fn) { handlers[typeof layer === 'string' ? `${type}:${layer}` : type] = fn || layer; },
        once() {},
        getLayer: (id) => layers[id],
        addLayer: (l) => { layers[l.id] = l; },
        getSource: (id) => sources[id],
        addSource: (id, s) => { sources[id] = { ...s, setData() {} }; },
        setLayoutProperty() {}, setPaintProperty() {}, setFilter() {},
        fitBounds() {}, easeTo() {}, getZoom: () => 3,
    };
}

function load(lang) {
    const map = fakeMap();
    const popups = [];
    const page = loadBlock([
        'spatial-exploration/i18n.js', 'spatial-exploration/state.js',
        'spatial-exploration/picker.js', 'spatial-exploration/map.js',
    ], {
        lang,
        globals: { maplibregl: {} },
        before: (ns) => {
            ns.heatmapRamp = () => ['c1', 'c2', 'c3', 'c4', 'c5'];
            Object.assign(ns.panels, {
                WEST_AFRICA_VIEW: { center: [0, 0], zoom: 3 },
                FIT_OPTS: { padding: 20 },
                normalizeColorForMapLibre: (c) => c,
                mapColor: () => 'line',
                mapMotion: () => 0,
                countRadius: () => 4,
                bubbleLayer: (o) => o,
                fitToPoints() {},
                buildCountFeatures: () => ({ collection: { features: [] }, max: 1 }),
                attachMapHoverPopup: () => ({ hide() {} }),
                attachFeatureStateHover() {},
                buildChoroplethLegend: () => ns.panels.el('div'),
                buildMapPopup: (cfg) => { popups.push(cfg); return ns.panels.el('div'); },
                createIwacPopup() {
                    const popup = { setLngLat: () => popup, setDOMContent: () => popup, addTo: () => popup, remove() {} };
                    return popup;
                },
                createIwacMap: (host, opts) => { opts.onStyleReady(map); return map; },
                fetchJSON: () => Promise.resolve({ features: [] }),
            });
        },
    });
    return { ...page, map, popups };
}

function mountMap(data, lang) {
    const page = load(lang);
    const SE = page.ns.spatialExploration;
    const state = SE.createState(data, { siteBase: '/s/iwac' });
    const panel = page.P.buildPanel('iwac-vis-panel', 'Map', 'About');
    SE.map.render(panel, state);
    const selects = panel.panel.querySelectorAll('select');
    return {
        ...page, state,
        status: () => panel.panel.querySelector('.iwac-vis-spatial-toolbar__status').textContent,
        note: panel.panel.querySelector('.iwac-vis-spatial-note'),
        choose: (i, value) => { selects[i].value = value; selects[i].fire('change'); },
    };
}

const labels = (counts, scale) => plain(load().ns.spatialExploration.map
    .buildLegendItems(counts, scale || 'quantile')).map((i) => i.label);

test('the legend prints no reversed class when most units tie at the maximum', () => {
    assert.deepEqual(labels({ a: 1, b: 30, c: 30, d: 30, e: 30, f: 30 }), ['1–30']);
    assert.deepEqual(labels({ a: 3, b: 4, c: 4 }), ['3', '4']);
    for (const scale of ['quantile', 'linear', 'sqrt']) {
        for (const label of labels({ a: 1, b: 1, c: 2, d: 5, e: 5, f: 5 }, scale)) {
            const [from, to = from] = label.split('–').map(Number);
            assert.ok(from <= to, `${scale}: ${label}`);
        }
    }
});

test('one class is drawn in the colour the map fills it with', async () => {
    const { map, choose } = mountMap(DATA);
    choose(1, 'Togo');   // one region, so one class
    choose(0, 'admin');
    await new Promise(setImmediate);
    const fill = map.getLayer('spatial-admin-boundaries-fill').paint['fill-color'];
    assert.deepEqual(plain(fill).slice(3), [1, 'c3']);
    const items = load().ns.spatialExploration.map.buildLegendItems({ a: 5, b: 5 }, 'quantile');
    assert.deepEqual(plain(items), [{ color: 'c3', label: '5' }]);
});

test('the administrative map counts place mentions, not items', () => {
    const { choose, status, map, popups } = mountMap(DATA);
    choose(1, 'Togo');
    choose(0, 'admin');
    const { total } = DATA.country_focus.counts.Togo.regions;
    assert.ok(total > 1);
    assert.ok(status().endsWith(`${total} place mentions`), status());
    return new Promise(setImmediate).then(() => {
        map.handlers['mousemove:spatial-admin-boundaries-fill']({
            features: [{ properties: { name: 'Maritime', _iwac_count: 1 } }],
        });
        assert.deepEqual([...popups.at(-1).subtitleLines], ['1 place mention']);
    });
});

test('mentions of the country as a whole are stated beside the map', async () => {
    const { choose, note } = mountMap({ ...DATA, country_level: { Togo: 5 } }, 'fr');
    assert.equal(note.hidden, true, 'nothing to say on the bubble map');
    choose(1, 'Togo');
    choose(0, 'admin');
    assert.equal(note.textContent, 'Absentes de cette carte\u00a0: 5 mentions de lieu qui désignent le pays entier.');
    choose(1, 'Bénin');
    await new Promise(setImmediate);
    assert.equal(note.hidden, true);
});

test('a bundle without country_level draws the map and says nothing about it', () => {
    const { choose, note, status } = mountMap({ ...DATA, country_level: undefined });
    choose(1, 'Togo');
    choose(0, 'admin');
    assert.equal(note.hidden, true);
    assert.match(status(), /^Togo/);
});

test('the entity list is a named group of toggles', () => {
    const page = load('fr');
    const host = page.host();
    const SE = page.ns.spatialExploration;
    const state = SE.createState(DATA, {});
    state.fetchDashboard = () => new Promise(() => {});
    SE.picker.render(host, state);
    const list = host.querySelector('.iwac-vis-spatial-picker__list');
    assert.equal(list.getAttribute('role'), 'group');
    const name = host.querySelectorAll('.iwac-vis-spatial-picker__label')
        .find((el) => el.id === list.getAttribute('aria-labelledby'));
    assert.equal(name.textContent, 'Choisir une entité');

    const row = list.children[0];
    assert.equal(row.getAttribute('aria-pressed'), 'false');
    row.fire('click');
    assert.equal(row.getAttribute('aria-pressed'), 'true');
    assert.match(host.querySelector('.iwac-vis-chip').getAttribute('aria-label'), /^Effacer la sélection\u00a0: /);
});
