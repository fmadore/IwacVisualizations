'use strict';

const assert = require('node:assert/strict');
const { readFileSync, readdirSync, statSync } = require('node:fs');
const { join, relative, sep } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = join(__dirname, '..', '..');
const MAPLIBRE_SOURCE = readFileSync(
    join(ROOT, 'asset', 'js', 'charts', 'shared', 'maplibre.js'),
    'utf8'
);

class FakePopup {
    constructor(options) {
        this.options = { ...options };
        this.listeners = {};
        this.content = null;
        this.element = null;
        this.map = null;
        this.maxWidthCalls = [];
        this.paddingCalls = [];
    }

    on(type, handler) {
        (this.listeners[type] ||= []).push(handler);
        return { unsubscribe: () => this.off(type, handler) };
    }

    off(type, handler) {
        this.listeners[type] = (this.listeners[type] || []).filter((fn) => fn !== handler);
        return this;
    }

    fire(type) {
        for (const handler of this.listeners[type] || []) handler({ type, target: this });
    }

    isOpen() {
        return Boolean(this.map);
    }

    getElement() {
        return this.element;
    }

    setLngLat(value) {
        this.lngLat = value;
        return this;
    }

    setDOMContent(value) {
        this.content = value;
        if (this.map && !this.element) this.element = { style: {} };
        return this;
    }

    setHTML(value) {
        return this.setDOMContent({ html: value });
    }

    setText(value) {
        return this.setDOMContent({ text: value });
    }

    setMaxWidth(value) {
        this.options.maxWidth = value;
        this.maxWidthCalls.push(value);
        return this;
    }

    setPadding(value) {
        this.options.padding = value;
        this.paddingCalls.push(value);
    }

    addTo(map) {
        if (this.map) this.remove();
        this.map = map;
        if (this.content) this.element = { style: {} };
        this.fire('open');
        return this;
    }

    remove() {
        this.map = null;
        this.element = null;
        this.fire('close');
        return this;
    }
}

function loadMaplibre() {
    const context = {
        console,
        document: {
            createElement() {
                return { getContext: () => null };
            },
            getElementById() {
                return null;
            },
        },
        maplibregl: { Popup: FakePopup },
        window: { IWACVis: { panels: {} } },
    };
    vm.createContext(context);
    vm.runInContext(MAPLIBRE_SOURCE, context, { filename: 'maplibre.js' });
    return context.window.IWACVis.panels;
}

test('the shared popup factory stacks the IWAC class and keeps caller options', () => {
    const P = loadMaplibre();
    const plain = P.createIwacPopup();
    assert.equal(plain.options.className, 'iwac-vis-maplibre-popup');
    assert.equal(plain.options.maxWidth, '320px');
    // JSON round-trip: maplibre.js runs in a vm context, so its object
    // literals carry that realm's prototype and fail a strict deep compare.
    assert.deepEqual(
        JSON.parse(JSON.stringify(plain.options.padding)),
        { top: 16, right: 16, bottom: 16, left: 16 }
    );

    const custom = P.createIwacPopup({ className: 'preview', maxWidth: '240px', closeButton: false });
    assert.equal(custom.options.className, 'iwac-vis-maplibre-popup preview');
    assert.equal(custom.options.maxWidth, '240px', 'a caller may ask for a narrower popup');
    assert.equal(custom.options.closeButton, false);
});

test('the popup patches addTo, and only addTo', () => {
    // The bounds are container queries in iwac-maplibre.css (M19); the one
    // override left tells MapLibre the width the CSS produced, so its anchor
    // arithmetic matches the box it draws. If the content setters or the two
    // option setters come back, ~150 lines of hand-rolled measurement and a
    // per-popup `resize` listener have come back with them.
    const P = loadMaplibre();
    const popup = P.createIwacPopup();
    assert.equal(Object.prototype.hasOwnProperty.call(popup, 'addTo'), true);
    for (const method of ['setDOMContent', 'setHTML', 'setText', 'setMaxWidth', 'setPadding']) {
        assert.equal(
            Object.prototype.hasOwnProperty.call(popup, method), false,
            `${method} is overridden on the instance`
        );
    }
});

test('a reused popup is measured at the requested cap, not at its last width', () => {
    // The hover read-outs keep one popup and swap its content. The measured
    // width is fed back as `maxWidth`, so measuring inside it let the width
    // only ever shrink: a short first label squeezed every longer one after.
    const P = loadMaplibre();
    const popup = P.createIwacPopup({ closeButton: false });
    let natural = 150;
    const px = (value) => parseFloat(value) || Infinity;
    // CSS in miniature: the box is its content's natural width, capped.
    const content = { getBoundingClientRect: () => ({ width: Math.min(natural, px(popup.options.maxWidth)) }) };
    popup.getElement = () => ({ querySelector: () => content });

    popup.setDOMContent({ html: 'Togo' }).addTo({});
    assert.equal(popup.options.maxWidth, '150px');

    natural = 260;
    popup.setDOMContent({ html: "Côte d'Ivoire — 1 234 mentions" }).addTo({});
    assert.equal(popup.options.maxWidth, '260px', 'the longer label gets its own width back');

    natural = 400;
    popup.addTo({});
    assert.equal(popup.options.maxWidth, '320px', 'and never more than the cap the caller asked for');
});

test('the hover read-out is registered once, rebuilt only for a new feature, and hidden off the layer', () => {
    const P = loadMaplibre();
    const handlers = {};
    let layerPresent = true;
    let hits = [];
    const map = {
        on(type, fn) { (handlers[type] ||= []).push(fn); return this; },
        getLayer: (id) => (layerPresent && id === 'dots' ? { id } : null),
        queryRenderedFeatures: (point, opts) => {
            assert.deepEqual(Array.from(opts.layers), ['dots']);
            return hits;
        },
    };
    const built = [];
    P.buildMapPopup = (cfg) => ({ nodeType: 1, cfg });
    const hover = P.attachMapHoverPopup(map, {
        layer: 'dots',
        key: (f) => f.properties.id,
        content: (f) => { built.push(f.properties.id); return { title: f.properties.name }; },
    });
    // Map-level listeners, not per-style ones: a theme swap cannot stack them.
    assert.equal(handlers.mousemove.length, 1);
    assert.equal(handlers.mouseleave.length, 1);
    const move = (e) => handlers.mousemove[0](Object.assign({ point: { x: 1, y: 1 }, lngLat: [9, 9] }, e));

    const feature = (id, name) => ({ properties: { id, name }, geometry: { type: 'Point', coordinates: [id, id] } });
    hits = [feature(1, 'Lomé')];
    move();
    move();
    assert.deepEqual(built, [1], 'moving within one bubble does not rebuild the read-out');

    hits = [feature(2, 'Kara')];
    move();
    assert.deepEqual(built, [1, 2]);

    hits = [];
    move();
    hits = [feature(2, 'Kara')];
    move();
    assert.deepEqual(built, [1, 2, 2], 'leaving and re-entering shows it again');

    layerPresent = false;   // mid theme swap: the layer is being rebuilt
    move();
    layerPresent = true;
    move();
    assert.deepEqual(built, [1, 2, 2, 2], 'a missing layer hides the read-out instead of throwing');

    hover.hide();
    move();
    assert.deepEqual(built, [1, 2, 2, 2, 2], 'hide() forgets the feature, so the next move rebuilds');
});

test('the map host is a size container and the popup bounds are map-relative', () => {
    // The guarantees the deleted JS enforced, now expressed once in CSS:
    // half the map's height minus MapLibre's 10px tip (so one of the
    // top/bottom anchors always fits) and two thirds of its width (the same
    // guarantee for left/centre/right).
    const css = readFileSync(join(ROOT, 'asset', 'css', 'iwac-maplibre.css'), 'utf8');
    assert.match(css, /\.iwac-vis-map\s*\{[^}]*container-type:\s*size/,
        '.iwac-vis-map must be a size container for cqh/cqw to resolve');
    assert.match(css, /container-name:\s*iwac-map/);
    // Half the map's height minus the 10px tip; two thirds of its width.
    // Both computed off the map's USABLE box — the container minus the
    // anchor inset MapLibre keeps on each side.
    assert.match(css, /100cqh - 2 \* var\(--iwac-vis-popup-edge\)\) \/ 2 - 10px/);
    assert.match(css, /100cqw - 2 \* var\(--iwac-vis-popup-edge\)\) \* 2 \/ 3/);
    // min-width carries the same cap: a min beats a max, so a 200px floor
    // on a narrow map would otherwise reopen the overflow.
    assert.match(css, /min-width: min\(\s*200px,\s*calc\(\(100cqw/);
    // And nothing sets the retired per-popup custom properties any more.
    assert.doesNotMatch(css, /--iwac-vis-popup-(content|body|inner)/);
});

test('every module popup goes through the shared factory', () => {
    const assetRoot = join(ROOT, 'asset', 'js');
    const files = [];
    function walk(dir) {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name);
            if (statSync(path).isDirectory()) walk(path);
            else if (path.endsWith('.js') && !path.endsWith('.min.js')) files.push(path);
        }
    }
    walk(assetRoot);

    const directConstructors = files
        .filter((path) => /new\s+maplibregl\.Popup\s*\(/.test(readFileSync(path, 'utf8')))
        .map((path) => relative(ROOT, path).replaceAll('\\', '/'));

    assert.deepEqual(directConstructors, ['asset/js/charts/shared/maplibre.js']);
});

test('a theme swap carries the module\'s own sources and rebuilds its layers', () => {
    const P = loadMaplibre();
    // Positron and dark-matter declare the same source ids as each other; what
    // a panel added is exactly what is in the outgoing style and not the
    // incoming one.
    const previous = {
        sources: {
            carto: { type: 'vector', url: 'https://basemaps.example/tiles.json' },
            'spatial-places': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
            'net-edges': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
        },
        layers: [{ id: 'background' }, { id: 'spatial-place-circles' }],
    };
    const next = {
        version: 8,
        glyphs: 'https://tiles.basemaps.example/fonts/{fontstack}/{range}.pbf',
        sources: { carto: { type: 'vector', url: 'https://basemaps.example/dark.json' } },
        layers: [{ id: 'background' }],
    };

    const merged = P.carryOwnSources(previous, next);

    assert.deepEqual(
        Object.keys(merged.sources).sort(),
        ['carto', 'net-edges', 'spatial-places']
    );
    // The BASEMAP's version of a shared id wins — the point is a new basemap.
    assert.equal(merged.sources.carto.url, 'https://basemaps.example/dark.json');
    // Layers are NOT carried: onStyleReady re-adds them, which is where their
    // paint is re-resolved against the new theme's tokens.
    assert.deepEqual(merged.layers, next.layers);
    assert.equal(merged.glyphs, next.glyphs);
    // The inputs are left alone.
    assert.equal(Object.keys(next.sources).length, 1);
});

test('carry-over ignores non-geojson leftovers and no-ops on a first load', () => {
    const P = loadMaplibre();
    const next = { sources: { carto: { type: 'vector' } }, layers: [] };
    // No previous style: the very first setStyle has nothing to carry.
    assert.equal(P.carryOwnSources(undefined, next), next);
    // A leftover that is not inline GeoJSON belongs to a basemap, not to us.
    const stale = { sources: { 'old-raster': { type: 'raster' } }, layers: [] };
    assert.equal(P.carryOwnSources(stale, next), next);
});

test('every module source is inline GeoJSON, which is what carry-over assumes', () => {
    const files = [];
    (function walk(dir) {
        for (const name of readdirSync(dir)) {
            const full = join(dir, name);
            if (statSync(full).isDirectory()) walk(full);
            else if (name.endsWith('.js') && !name.endsWith('.min.js')) files.push(full);
        }
    })(join(ROOT, 'asset', 'js'));

    const offenders = [];
    for (const path of files) {
        const source = readFileSync(path, 'utf8');
        // `addSource(id, { type: 'x'` — capture the declared type.
        for (const m of source.matchAll(/addSource\([^,]+,\s*\{\s*(?:\n\s*)?type:\s*'([a-z-]+)'/g)) {
            if (m[1] !== 'geojson') offenders.push(`${relative(ROOT, path)}: ${m[1]}`);
        }
    }
    assert.deepEqual(offenders, [],
        'P.carryOwnSources only carries geojson sources; a source of another '
        + 'type would silently be dropped on every theme swap');
});

test('a consumer that adds a source unguarded would throw once it survives a swap', () => {
    // The M17 class of bug: with sources carried across the swap, an
    // `addSource` that is not behind a `getSource` guard runs a second time on
    // an id that already exists.
    const files = [];
    (function walk(dir) {
        for (const name of readdirSync(dir)) {
            const full = join(dir, name);
            if (statSync(full).isDirectory()) walk(full);
            else if (name.endsWith('.js') && !name.endsWith('.min.js')) files.push(full);
        }
    })(join(ROOT, 'asset', 'js'));

    const unguarded = [];
    for (const path of files) {
        const label = relative(ROOT, path).split(sep).join('/');
        // maplibre.js's own doc comment shows the unguarded form as an example.
        if (label === 'asset/js/charts/shared/maplibre.js') continue;
        const lines = readFileSync(path, 'utf8').split('\n');
        lines.forEach((line, i) => {
            if (!/\.addSource\(/.test(line)) return;
            const window = lines.slice(Math.max(0, i - 6), i).join('\n');
            if (!/getSource\(/.test(window)) unguarded.push(`${label}:${i + 1}`);
        });
    }
    assert.deepEqual(unguarded, []);
});

test('a named map host gets a role, so its aria-label is not a prohibited attribute', () => {
    // Anything createIwacMap asks of a map or a control is answered with a
    // chainable no-op: this test is about what it does to the HOST element.
    const inert = () => new Proxy(function () {}, {
        get: (target, key) => (key === 'then' ? undefined : inert()),
        apply: () => inert(),
        construct: () => inert(),
    });
    const makeHost = (attrs = {}) => ({
        attrs,
        getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; },
        setAttribute(name, value) { this.attrs[name] = String(value); },
    });
    const context = {
        HTMLElement: class {},
        console: { warn() {}, error() {}, log() {} },
        document: {
            createElement: () => ({ getContext: () => null, style: {}, setAttribute() {}, appendChild() {} }),
            getElementById: () => null,
        },
        maplibregl: new Proxy({ Popup: FakePopup }, {
            get: (target, key) => (key in target ? target[key] : class { constructor() { return inert(); } }),
        }),
        window: { IWACVis: { panels: {}, getBasemapStyle: () => 'style.json', t: (k) => k } },
    };
    vm.createContext(context);
    vm.runInContext(MAPLIBRE_SOURCE, context, { filename: 'maplibre.js' });
    const P = context.window.IWACVis.panels;

    const host = makeHost();
    P.createIwacMap(host, { title: 'Places mentioned' });
    assert.equal(host.attrs['aria-label'], 'Places mentioned');
    assert.equal(host.attrs.role, 'group');

    // A host that already names itself, or already has a role, is left alone.
    const named = makeHost({ 'aria-label': 'Own name', role: 'region' });
    P.createIwacMap(named, { title: 'Places mentioned' });
    assert.deepEqual({ ...named.attrs }, { 'aria-label': 'Own name', role: 'region' });
});

/** A map that records its layers and fires what the test tells it to. */
class FakeMap {
    constructor() { this.handlers = {}; this.sources = {}; this.layers = {}; this.controls = []; this.ready = true; }
    on(type, layer, fn) { (this.handlers[type] ||= []).push(fn || layer); return this; }
    once(type, fn) { const once = (e) => { this.off(type, once); fn(e); }; return this.on(type, once); }
    off(type, fn) { this.handlers[type] = (this.handlers[type] || []).filter((f) => f !== fn); return this; }
    fire(type, e) { (this.handlers[type] || []).slice().forEach((fn) => fn(e || {})); }
    addControl(c) { this.controls.push(c); if (c.onAdd) c.onAdd(this); }
    isStyleLoaded() { return this.ready; }
    getSource(id) { return this.sources[id]; }
    addSource(id, spec) { this.sources[id] = spec; }
    getLayer(id) { return this.layers[id]; }
    addLayer(spec) { this.layers[spec.id] = spec; }
    setLayoutProperty(id, name, value) { this.layers[id].layout = { ...this.layers[id].layout, [name]: value }; }
    getCanvas() { return { style: {} }; }
}

test('a map says it is on its way until it has something drawn', () => {
    const node = () => ({ style: {}, classList: { add() {} }, parentNode: null });
    const host = {
        children: [], getAttribute: () => 'x', setAttribute() {},
        appendChild(c) { c.parentNode = this; this.children.push(c); },
        removeChild(c) { this.children.splice(this.children.indexOf(c), 1); c.parentNode = null; },
    };
    let map;
    const said = [];
    const context = {
        console: { warn() {} }, setTimeout: () => 0, clearTimeout() {},
        document: { createElement: () => ({ getContext: () => null }) },
        maplibregl: { Map: class extends FakeMap { constructor() { super(); map = this; } }, NavigationControl: class {} },
        window: { IWACVis: { t: (k) => k, getBasemapStyle: () => '', getChartTokens: () => ({}),
            panels: { buildLoadingState: (key) => { said.push(key); return node(); } } } },
    };
    vm.createContext(context);
    vm.runInContext(MAPLIBRE_SOURCE, context, { filename: 'maplibre.js' });
    const P = context.window.IWACVis.panels;

    P.createIwacMap(host, {});
    assert.equal(host.children.length, 1);
    map.fire('load');
    assert.equal(host.children.length, 0, 'a basemap is there at load');

    P.buildGraphStyle = () => ({});
    P.createIwacMap(host, { styleMode: 'graph' });
    map.fire('load');
    map.fire('idle');
    assert.equal(host.children.length, 1, 'a graph canvas is still empty then');
    map.fire('sourcedata', { isSourceLoaded: false });
    map.fire('sourcedata', { isSourceLoaded: true });
    map.fire('idle');
    assert.equal(host.children.length, 0);
    assert.deepEqual(said, ['Loading map', 'Drawing the network']);
});

test('country shapes that do not load leave the bubbles up and say so', async () => {
    const el = (cls) => ({ className: cls || '', style: {}, children: [], attrs: {},
        classList: { add() {}, toggle() {} },
        setAttribute(k, v) { this.attrs[k] = v; }, addEventListener() {},
        appendChild(c) { this.children.push(c); return c; },
        set innerHTML(v) { this.children = []; } });
    let online = false;
    const popups = [];
    const P = {
        t: (k) => k, el: (tag, cls) => el(cls), setIcon: (n) => n, formatNumber: String,
        buildErrorState: () => el('error'), attachFeatureStateHover() {},
        createIwacPopup: () => ({ setLngLat() { return this; }, setDOMContent() { return this; }, addTo() {} }),
        buildMapPopup: (content) => { popups.push(content.subtitleLines[0]); },
        fetchJSON: () => (online ? Promise.resolve({ features: [] }) : Promise.reject(new Error('offline'))),
    };
    const context = {
        console: { error() {}, warn() {} }, document: { createElement: () => el() },
        window: { IWACVis: { panels: P, heatmapRamp: () => ['#fff', '#00f'], getChartTokens: () => ({ border: '#ccc' }) } },
    };
    vm.runInNewContext(readFileSync(join(ROOT, 'asset/js/charts/shared/choropleth.js'), 'utf8'), context);
    const map = new FakeMap();
    map.addLayer({ id: 'bubbles', layout: {} });
    const modes = [];
    const toggle = P.attachChoroplethToggle(map, {
        countryCounts: { Togo: 3 }, bubbleLayers: ['bubbles'], onModeChange: (m) => modes.push(m),
    });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
    const legend = map.controls.map((c) => c._container).find((c) => /legend/.test(c.className));

    toggle.setMode('choropleth');
    await settle();
    assert.equal(map.layers.bubbles.layout.visibility, 'visible', 'the bubbles are not hidden for a fill that is not there');
    assert.equal(toggle.getMode(), 'bubbles');
    assert.deepEqual(modes, ['bubbles']);
    assert.equal(legend.children[0].className, 'error');

    online = true;
    toggle.setMode('choropleth');
    await settle();
    assert.equal(toggle.getMode(), 'choropleth', 'the next press tries again');
    assert.equal(map.layers.bubbles.layout.visibility, 'none');

    // The figures' unit follows them: a difference between two shares is not
    // itself a share.
    map.setPaintProperty = () => {};
    const click = () => map.fire('click', { features: [{ properties: { name: 'Togo' } }] });
    click();
    toggle.updateCounts({ Togo: -2 }, { labelKey: 'points' });
    click();
    toggle.updateCounts({ Togo: 5 });
    click();
    assert.deepEqual(popups, ['3 mentions', '-2 points', '5 points']);
});

test('every map call site names its map with a translated title', () => {
    // A map with no `title` leaves its host without an accessible name: a
    // screen reader reaches an interactive canvas it can only call
    // "application". Four maps shipped that way after createIwacMap learned
    // to name the host (the person/entity, Compare Newspapers, filtered
    // places and keyword-attention maps), and two of them set a role-less
    // aria-label by hand instead, which ARIA 1.2 prohibits. So every call —
    // and every call of createFilteredPlacesMap, which forwards its own
    // `cfg.title` — must pass a `title` that is translated where it is
    // written: a t() call, a choice between t() calls, or a forwarded
    // `*.title`. A config built in a variable is followed to its literal.
    const acorn = require('acorn');
    const FACTORIES = new Set(['createIwacMap', 'createFilteredPlacesMap']);
    const files = [];
    (function walkDir(dir) {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name);
            if (statSync(path).isDirectory()) { if (name !== 'dist') walkDir(path); } else if (path.endsWith('.js') && !path.endsWith('.min.js')) files.push(path);
        }
    })(join(ROOT, 'asset', 'js'));

    function visit(node, fn) {
        if (!node || typeof node.type !== 'string') return;
        fn(node);
        for (const key of Object.keys(node)) {
            const child = node[key];
            if (Array.isArray(child)) child.forEach((c) => visit(c, fn));
            else if (child && typeof child.type === 'string') visit(child, fn);
        }
    }
    const isT = (n) => n.type === 'CallExpression' && (
        (n.callee.type === 'Identifier' && n.callee.name === 't')
        || (n.callee.type === 'MemberExpression' && !n.callee.computed && n.callee.property.name === 't'));
    const translated = (n) => isT(n)
        || (n.type === 'ConditionalExpression' && translated(n.consequent) && translated(n.alternate))
        || (n.type === 'MemberExpression' && !n.computed && n.property.name === 'title');

    const seen = new Set();
    const sites = [];
    const untitled = [];
    for (const path of files) {
        const src = readFileSync(path, 'utf8');
        if (!/create(IwacMap|FilteredPlacesMap)\b/.test(src)) continue;
        const label = relative(ROOT, path).split(sep).join('/');
        const ast = acorn.parse(src, { ecmaVersion: 'latest', locations: true });
        const literals = {};
        visit(ast, (n) => {
            if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init && n.init.type === 'ObjectExpression') {
                literals[n.id.name] = n.init;
            }
        });
        visit(ast, (n) => {
            if (n.type !== 'CallExpression') return;
            const name = n.callee.type === 'MemberExpression' && !n.callee.computed ? n.callee.property.name
                : n.callee.type === 'Identifier' ? n.callee.name : null;
            if (!FACTORIES.has(name)) return;
            seen.add(name);
            const where = `${label}:${n.loc.start.line} ${name}`;
            sites.push(where);
            let config = n.arguments[1];
            if (config && config.type === 'Identifier') config = literals[config.name];
            const title = config && config.type === 'ObjectExpression' && config.properties.find((p) =>
                p.type === 'Property' && !p.computed && (p.key.name || p.key.value) === 'title');
            if (!title || !translated(title.value)) untitled.push(where);
        });
    }

    assert.deepEqual(untitled, []);
    // Not a vacuous pass: the scan found both factories and every map.
    assert.deepEqual([...seen].sort(), ['createFilteredPlacesMap', 'createIwacMap']);
    assert.ok(sites.length >= 13, `only ${sites.length} map call sites found:\n${sites.join('\n')}`);
});
