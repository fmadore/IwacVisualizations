'use strict';

/** Entity Networks: the opening link strength, and a Places file that fails. */

const assert = require('node:assert/strict');
const test = require('node:test');
const { loadBlock, plain } = require('./support/block-dom.js');

const TYPES = ['Personnes', 'Organisations', 'Événements', 'Sujets'];

/** Many weak links, few strong ones, as in the real network. */
function network(linkCount) {
    const nodes = Array.from({ length: 200 }, (_, i) => ({ id: i, label: `N${i}`, type: i % 4, count: 200 - i }));
    const edges = [];
    for (let i = 0; i < linkCount; i++) edges.push([i % 200, (i * 7 + 1) % 200, Math.max(2, Math.floor(400 / (i + 1)))]);
    // A long tail at weight 2-13.
    edges.forEach((e, i) => { if (i > 60) e[2] = 2 + (i % 12); });
    return { types: TYPES, weightMin: 2, nodes, edges };
}

function open(raw, opts = {}) {
    let render;
    const graphs = [];
    const page = loadBlock(['entity-networks/i18n.js', 'entity-networks/details.js', 'entity-networks.js'], {
        url: opts.url,
        before(ns) {
            ns.entityNetworks = {
                graph: {
                    create() {
                        const g = {
                            min: null,
                            setData() {}, setTypeFilter() {}, select() {}, focusNode() {}, highlight() {}, resize() {},
                            setWeightMin(v) { g.min = v; }, getWeightMin: () => g.min, getSelection: () => null,
                        };
                        graphs.push(g);
                        return g;
                    },
                },
                ego: {},
            };
            Object.assign(ns.panels, {
                bootBlock(cfg) { render = cfg; },
                fetchJSON: opts.fetchJSON || (() => Promise.reject(new Error('HTTP 500'))),
                setPanelRows() {}, panelRowsChanged() {}, entityTypeLabel: (x) => x,
            });
        },
    });
    page.config = render;
    page.container = page.host();
    page.graphs = graphs;
    return page;
}

test('a dense network opens on the lowest strength that leaves it readable', () => {
    const { ns } = open();
    const EN = ns.entityNetworks;
    const dense = network(20000);
    const min = EN.defaultMin(dense);
    const left = (n) => dense.edges.filter((e) => e[2] >= n).length;
    assert.ok(min > 2, 'not every link');
    assert.ok(left(min) > 0 && left(min) <= 4000, `${left(min)} links at ${min}`);
    const steps = plain(EN.weightSteps(dense));
    assert.ok(left(steps[steps.indexOf(min) - 1]) > 4000, 'the step below was too dense');
    assert.ok(steps.every((s) => left(s) > 0), 'no step empties the network');
    // A small one keeps every link.
    assert.equal(EN.defaultMin(network(500)), 2);
});

/** The compact rows the generator writes. */
function payload(net) {
    return {
        types: net.types,
        _meta: { weight_min: net.weightMin },
        nodes: net.nodes.map((n, i) => [n.id, n.label, n.type, n.count, 1, 1, 0, 0, i]),
        edges: net.edges,
    };
}

const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });

function mount(page, net) {
    page.config.render(page.container, payload(net), { dataBase: '', siteBase: '', basePath: '' });
    return {
        select: page.container.querySelector('select'),
        mode: (label) => page.container.querySelectorAll('button').find((b) => b.textContent === label).fire('click'),
        aside: page.container.querySelector('.iwac-vis-aside') || page.container,
    };
}

test('the graph, the select and the sidebar state one minimum, and the reader can lower it', async () => {
    const net = network(20000);
    const page = open();
    const view = mount(page, net);
    const min = page.ns.entityNetworks.defaultMin(net);
    assert.equal(page.graphs[0].min, min);
    assert.equal(view.select.children.length, plain(page.ns.entityNetworks.weightSteps(net)).length);
    const left = net.edges.filter((e) => e[2] >= min).length;
    const all = page.P.formatNumber(20000);
    assert.match(page.container.textContent, new RegExp(`${page.P.formatNumber(left)} of ${all} links`));

    view.select.value = '2';
    view.select.fire('change');
    await settle();
    assert.equal(page.graphs[0].min, 2);
    assert.match(page.container.textContent, new RegExp(`${all} links`));
    assert.doesNotMatch(page.container.textContent, new RegExp(`of ${all}`));
});

test('the address sets the minimum', () => {
    const page = open(null, { url: 'https://example.org/p?net.min=7' });
    mount(page, network(20000));
    assert.equal(page.graphs[0].min, 7);
});

test('a Places file that fails is said in its place, and can be tried again', async (t) => {
    t.mock.method(console, 'error', () => {});
    let attempts = 0;
    const page = open(null, { fetchJSON: () => { attempts++; return Promise.reject(new Error('HTTP 500')); } });
    const view = mount(page, network(500));
    view.mode('Places');
    await settle();
    const banner = page.container.querySelector('.iwac-vis-error');
    assert.ok(banner, 'the failure is on the page');
    banner.querySelector('button').fire('click');
    await settle();
    assert.equal(attempts, 2);
    view.mode('Entities');
    assert.equal(page.container.querySelector('.iwac-vis-error'), null);
});
