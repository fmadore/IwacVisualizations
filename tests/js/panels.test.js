'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = join(__dirname, '..', '..');
const PANELS_SOURCE = readFileSync(
    join(ROOT, 'asset', 'js', 'charts', 'shared', 'panels.js'),
    'utf8'
);

class FakeElement {
    constructor(tag) {
        this.tagName = tag.toUpperCase();
        this.attributes = {};
        this.children = [];
        this.className = '';
        this.textContent = '';
    }

    setAttribute(name, value) {
        this.attributes[name] = String(value);
    }

    appendChild(child) {
        this.children.push(child);
        return child;
    }
}

function loadPanels(options = {}) {
    const document = {
        createElement(tag) {
            return new FakeElement(tag);
        },
    };
    const context = {
        console,
        document,
        fetch: options.fetch || (() => Promise.reject(new Error('unexpected fetch'))),
        setTimeout,
        clearTimeout,
        AbortController: options.AbortController,
        window: {
            IWACVis: {
                assetVersion: options.assetVersion || '',
                locale: options.locale || 'en',
                // Default echoes the key, as most tests want. Pass
                // `options.t` to exercise a helper whose OUTPUT is a
                // translated, interpolated string rather than a key.
                t: options.t || ((key) => key),
                formatNumber: (value) => String(value),
            },
        },
    };
    vm.createContext(context);
    vm.runInContext(PANELS_SOURCE, context, { filename: 'panels.js' });
    return { context, P: context.window.IWACVis.panels };
}

test('escapeHtml protects all interpolation-significant characters', () => {
    const { P } = loadPanels();
    assert.equal(
        P.escapeHtml(`<a title="x">Tom & 'Ada'</a>`),
        '&lt;a title=&quot;x&quot;&gt;Tom &amp; &#39;Ada&#39;&lt;/a&gt;'
    );
});

test('unknown-value handling matches the Python generator contract', () => {
    const { P } = loadPanels();
    for (const value of [null, undefined, '', ' Unknown ', 'inconnu', 'N/A', 'na', 'none', 'null', '—']) {
        assert.equal(P.isUnknown(value), true, `expected ${String(value)} to be unknown`);
    }
    for (const value of [0, false, 'Bénin']) {
        assert.equal(P.isUnknown(value), false, `expected ${String(value)} to be preserved`);
    }
});

test('lazyInit is one-shot when IntersectionObserver is unavailable', () => {
    const { P } = loadPanels();
    let calls = 0;
    const trigger = P.lazyInit({}, () => { calls += 1; });
    trigger();
    trigger();
    assert.equal(calls, 1);
});

test('fetchJSON appends the combined asset version and preserves defaults', async () => {
    let request;
    const { P } = loadPanels({
        assetVersion: '1.31.0-2026-07-31T10:00:00Z',
        fetch: async (url, init) => {
            request = { url, init };
            return { ok: true, json: async () => ({ ok: true }) };
        },
    });

    const body = await P.fetchJSON('/files/data.json?part=1');
    assert.deepEqual(JSON.parse(JSON.stringify(body)), { ok: true });
    assert.equal(
        request.url,
        '/files/data.json?part=1&v=1.31.0-2026-07-31T10%3A00%3A00Z'
    );
    assert.equal(request.init.credentials, 'same-origin');
    assert.equal(request.init.headers.Accept, 'application/json');
});

test('fetchJSON does not duplicate an existing version and rejects HTTP failures', async () => {
    let requestedUrl;
    const { P } = loadPanels({
        assetVersion: 'new',
        fetch: async (url) => {
            requestedUrl = url;
            return { ok: false, status: 503 };
        },
    });

    await assert.rejects(
        P.fetchJSON('/files/data.json?v=fixed'),
        /HTTP 503 for \/files\/data\.json\?v=fixed/
    );
    assert.equal(requestedUrl, '/files/data.json?v=fixed');
});

// Interpolating stand-in for the real dictionary, so the assertions below
// read as the strings a visitor actually sees.
const INTERPOLATING_T = (key, params) => {
    const table = { duration_hours: '{count} h', duration_minutes: '{count} min' };
    const template = table[key] || key;
    return params
        ? template.replace(/\{(\w+)\}/g, (_, name) => (params[name] != null ? params[name] : `{${name}}`))
        : template;
};

test('an aggregate runtime is a size, not a timestamp', () => {
    const { P } = loadPanels({ t: INTERPOLATING_T });

    // Whole hours once the integer part alone separates two bars…
    assert.equal(P.formatTotalDuration(1012955), '281 h');   // 281.4 h
    assert.equal(P.formatTotalDuration(536220), '149 h');    // 149.0 h
    assert.equal(P.formatTotalDuration(157889), '44 h');     //  43.9 h

    // …and one decimal below 10 h, where rounding to the integer would
    // collapse two genuinely different channels onto the same label.
    assert.equal(P.formatTotalDuration(33352), '9.3 h');
    assert.equal(P.formatTotalDuration(32400), '9 h');       // exactly 9.0
    assert.equal(P.formatTotalDuration(35999), '10 h');      // 9.9997 → 10

    // Under the hour the unit changes rather than printing "0.1 h".
    assert.equal(P.formatTotalDuration(1800), '30 min');
    assert.equal(P.formatTotalDuration(3599), '60 min');
    // A sub-minute total still reports a minute: "0 min" reads as none.
    assert.equal(P.formatTotalDuration(20), '1 min');

    // Same empty contract as formatDuration — no runtime renders nothing.
    for (const empty of [0, -5, null, undefined, NaN, 'nope']) {
        assert.equal(P.formatTotalDuration(empty), '');
    }
});

test('a total and a single runtime format differently on purpose', () => {
    const { P } = loadPanels({ t: INTERPOLATING_T });
    // The same 281.4 hours: a player timestamp for one recording, a size
    // for a sum. Reading a sum in h:mm:ss is what this pair prevents.
    assert.equal(P.formatDuration(1012955), '281:22:35');
    assert.equal(P.formatTotalDuration(1012955), '281 h');
});

test('fetchJSON is bounded by default and rejects a request that never answers', async () => {
    const { P } = loadPanels({
        fetch: () => new Promise(() => {}),   // a captive portal, a swallowed connection
    });
    P.FETCH_TIMEOUT_MS = 20;
    await assert.rejects(P.fetchJSON('/files/never.json'), /timed out after 20 ms/);
});

test('fetchJSON aborts the request fetch received, with or without a caller signal', async () => {
    const seen = [];
    const { P } = loadPanels({
        AbortController,
        fetch: (url, options) => { seen.push(options.signal); return new Promise(() => {}); },
    });
    P.FETCH_TIMEOUT_MS = 20;

    // Timeout, caller signal present (Compare Newspapers' corpus picker).
    const caller = new AbortController();
    await assert.rejects(P.fetchJSON('/files/a.json', { signal: caller.signal }), /timed out after 20 ms/);
    assert.equal(seen[0].aborted, true, 'the timeout aborted the signal fetch was given');
    assert.equal(caller.signal.aborted, false, "the caller's own signal is left alone");

    // Caller cancellation reaches the request too.
    const superseded = new AbortController();
    P.fetchJSON('/files/b.json', { signal: superseded.signal, timeoutMs: 50 }).catch(() => {});
    superseded.abort();
    assert.equal(seen[1].aborted, true, "the caller's abort reached the request");

    // An already-aborted caller signal aborts at once.
    const gone = new AbortController();
    gone.abort();
    P.fetchJSON('/files/c.json', { signal: gone.signal, timeoutMs: 50 }).catch(() => {});
    assert.equal(seen[2].aborted, true);
});

test('fetchJSON timeoutMs: 0 opts out of the bound', async () => {
    let init;
    const { P } = loadPanels({
        fetch: async (url, options) => {
            init = options;
            return { ok: true, json: async () => ({ ok: true }) };
        },
    });
    P.FETCH_TIMEOUT_MS = 20;
    const body = await P.fetchJSON('/files/data.json', { timeoutMs: 0 });
    assert.deepEqual(JSON.parse(JSON.stringify(body)), { ok: true });
    assert.equal(init.signal, undefined, 'no abort controller is armed when the bound is off');
});

test('itemUrl is the one item-page build: encoded id, site-relative without a base, empty without an id', () => {
    const { P } = loadPanels();
    assert.equal(P.itemUrl('/s/westafrica', 1234), '/s/westafrica/item/1234');
    assert.equal(P.itemUrl('/s/westafrica', 'a b/c'), '/s/westafrica/item/a%20b%2Fc');
    assert.equal(P.itemUrl('', 12), '/item/12');
    assert.equal(P.itemUrl(undefined, 12), '/item/12');
    assert.equal(P.itemUrl('/s/westafrica', null), '');
    assert.equal(P.itemUrl('/s/westafrica', ''), '');
    assert.equal(P.itemUrl('/s/westafrica', 0), '/s/westafrica/item/0');
});

test('debounce runs once, after the last call, with its arguments; cancel drops a pending run', async () => {
    const { P } = loadPanels();
    const calls = [];
    const fn = P.debounce(function (v) { calls.push([this && this.tag, v]); }, 20);
    const host = { tag: 'host', fn };
    host.fn('a');
    host.fn('b');
    host.fn('c');
    assert.equal(calls.length, 0, 'nothing runs synchronously');
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(calls, [['host', 'c']], 'one trailing run, last call wins, `this` kept');

    fn('d');
    fn.cancel();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(calls.length, 1, 'a cancelled run never fires');
    fn.cancel(); // idempotent with nothing pending

    const dflt = P.debounce(() => calls.push(['default']));
    dflt();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(calls.length, 1, 'default wait is 120 ms');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(calls.length, 2);
});

test('navigateOnClick sends the reader to the picked item, and wires nothing without a chart or a site', () => {
    const { P, context } = loadPanels();
    context.window.location = { href: '' };
    const handlers = [];
    const chart = { on(evt, fn) { handlers.push([evt, fn]); } };
    P.navigateOnClick(chart, '/s/x', (params) => params.data && params.data.o_id);
    assert.equal(handlers.length, 1);
    assert.equal(handlers[0][0], 'click');
    handlers[0][1]({ data: { o_id: 42 } });
    assert.equal(context.window.location.href, '/s/x/item/42');
    context.window.location.href = '';
    handlers[0][1]({ data: {} });
    assert.equal(context.window.location.href, '', 'a datum without an id is not a navigation');
    handlers[0][1]({});
    assert.equal(context.window.location.href, '');

    P.navigateOnClick(chart, '', () => 1);
    P.navigateOnClick(null, '/s/x', () => 1);
    assert.equal(handlers.length, 1, 'no site base or no chart: no handler at all');
});

/*
 * Publication dates are calendar dates stored as midnight UTC. Formatted in
 * the visitor's zone they fell back a day for everyone west of Greenwich, so
 * these run the formatter as a New York visitor two ways: the whole suite
 * sets TZ (index.test.js), and a stub makes the zone explicit, for an
 * engine that ignores TZ.
 */
function loadPanelsWest(locale) {
    const loaded = loadPanels({ locale });
    vm.runInContext(`(function () {
        var original = Date.prototype.toLocaleDateString;
        Date.prototype.toLocaleDateString = function (loc, opts) {
            var o = { timeZone: 'America/New_York' };
            for (var k in (opts || {})) o[k] = opts[k];
            return original.call(this, loc, o);
        };
    })();`, loaded.context);
    return loaded.P;
}

test('a publication date keeps its day for a visitor west of UTC', () => {
    assert.equal(loadPanelsWest('en').formatDate('1989-11-04'), 'Nov 4, 1989');
    assert.equal(loadPanelsWest('fr').formatDate('1989-11-04'), '4 nov. 1989');
    assert.equal(
        loadPanelsWest('fr').formatDate('1989-11-04', { year: 'numeric', month: 'long', day: 'numeric' }),
        '4 novembre 1989'
    );
    // A range date is not a date and passes through whole.
    assert.equal(loadPanelsWest('en').formatDate('2009-05/2009-08'), '2009-05/2009-08');
});

test('the suite itself runs west of UTC, and the date still holds', () => {
    // index.test.js sets TZ before anything loads; run alone, this file
    // inherits the host zone and only the stub above guards the day.
    if (process.env.TZ === 'America/New_York') {
        assert.notEqual(new Date(Date.UTC(1989, 10, 4)).getTimezoneOffset(), 0,
            'TZ was set but this engine ignored it');
    }
    assert.equal(loadPanels({ locale: 'en' }).P.formatDate('1989-11-04'), 'Nov 4, 1989');
});

test('index types read People / Places / Organisations / Subjects / Events, from one table', () => {
    // X-13: five blocks kept their own type → label maps ("Persons", the
    // American "Organizations"); every one now goes through the
    // entity_type_* keys of iwac-i18n.js.
    const i18n = readFileSync(join(ROOT, 'asset', 'js', 'iwac-i18n.js'), 'utf8');
    const context = { Intl, document: { documentElement: { getAttribute: () => 'en' } }, window: { IWACVis: {} } };
    vm.createContext(context);
    vm.runInContext(i18n, context, { filename: 'iwac-i18n.js' });
    const ns = context.window.IWACVis;
    const { P } = loadPanels({ t: (key, params) => ns.t(key, params) });
    const labels = ['Personnes', 'Lieux', 'Organisations', 'Sujets', 'Événements'].map((t) => P.entityTypeLabel(t));
    assert.deepEqual(labels, ['People', 'Places', 'Organisations', 'Subjects', 'Events']);
    assert.equal(P.entityTypeLabel('Inconnu'), 'Inconnu', 'an unknown type reads as itself');
    assert.equal(P.entityTypeLabel(''), '');
    for (const file of ['index-overview/activity-gantt.js', 'index-overview/index-table.js', 'index-overview/lifespan.js',
        'index-overview/type-distribution.js', 'shared/entities-panel.js']) {
        const src = readFileSync(join(ROOT, 'asset', 'js', 'charts', file), 'utf8');
        assert.doesNotMatch(src, /'Persons'|'Organizations'/, `${file} keeps a private type label`);
    }
});

/* ------------------------------------------------------------------ */
/*  P.lazyBundles / P.fetchOptionalJSON (shared/panels-boot.js)        */
/* ------------------------------------------------------------------ */

// The optional and on-first-use bundle loading that scary-terms and laïcité
// each used to hand-roll. What matters to a reader is that a view asked for
// twice fetches once, that a failed bundle reads as null (an empty state)
// rather than as "still loading" forever, and that the block redraws only
// once everything that view needs has settled.

const BOOT_SOURCE = readFileSync(join(ROOT, 'asset/js/charts/shared/panels-boot.js'), 'utf8');

/** panels-boot.js over a fetchJSON whose answers the test settles by hand. */
function loadBoot() {
    const requests = [];
    const warnings = [];
    const P = {
        fetchJSON(url) {
            return new Promise((resolve, reject) => {
                requests.push({ url, resolve, reject });
            });
        },
    };
    const context = {
        console: { warn(...args) { warnings.push(args); }, error() {} },
        Promise,
        window: { IWACVis: { panels: P } },
    };
    context.window.window = context.window;
    vm.createContext(context);
    vm.runInContext(BOOT_SOURCE, context, { filename: 'panels-boot.js' });
    return { P, requests, warnings };
}

const settleAll = () => new Promise((r) => setImmediate(r));

const LAZY_FILES = { a: 'a.json', b: 'b.json', c: 'c.json' };

test('ensure requests each missing bundle once and reports ready only when all settled', async () => {
    const { P, requests } = loadBoot();
    const ready = [];
    const requested = [];
    const lazy = P.lazyBundles('/files/', LAZY_FILES, {
        onRequest: (names) => requested.push(names.slice()),
        onReady: (names) => ready.push(names.slice()),
    });

    assert.equal(lazy.get('a'), undefined);
    assert.equal(lazy.ensure(['a', 'b']), false);
    assert.deepEqual(requests.map((r) => r.url), ['/files/a.json', '/files/b.json']);
    assert.deepEqual(requested, [['a', 'b']]);

    // Asked again while in flight: no second request, still not ready.
    assert.equal(lazy.ensure(['a', 'b']), false);
    assert.equal(requests.length, 2);
    assert.equal(requested.length, 1);

    requests[0].resolve({ id: 'a' });
    await settleAll();
    assert.deepEqual(ready, [], 'one of two settled is not ready');
    assert.deepEqual(lazy.get('a'), { id: 'a' });

    requests[1].resolve({ id: 'b' });
    await settleAll();
    assert.deepEqual(ready, [['a', 'b']]);
    assert.equal(lazy.ensure(['a', 'b']), true);
    assert.equal(requests.length, 2, 'a settled bundle is never fetched again');
});

test('a failed bundle settles as null, warns once, and is not retried', async () => {
    const { P, requests, warnings } = loadBoot();
    const ready = [];
    const lazy = P.lazyBundles('/files/', LAZY_FILES, {
        warnLabel: 'IWACVis.test',
        onReady: (names) => ready.push(names.slice()),
    });

    assert.equal(lazy.ensure(['c']), false);
    requests[0].reject(new Error('404'));
    await settleAll();

    assert.equal(lazy.get('c'), null);
    assert.deepEqual(ready, [['c']], 'a failure still settles, so the view can show its empty state');
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0][0], 'IWACVis.test: bundle unavailable');
    assert.equal(warnings[0][1], 'c');
    assert.equal(lazy.ensure(['c']), true);
    assert.equal(requests.length, 1);
});

test('fetchOptionalJSON resolves to null instead of rejecting', async () => {
    const { P, requests } = loadBoot();
    const missing = P.fetchOptionalJSON('/files/x.json');
    const present = P.fetchOptionalJSON('/files/y.json');
    requests[0].reject(new Error('404'));
    requests[1].resolve({ ok: true });
    assert.equal(await missing, null);
    assert.deepEqual(await present, { ok: true });
});

test('P.AXIS_FONT_SM stays at or above the 13px (--text-xs) floor for interpretive data', () => {
    const { P } = loadPanels();
    assert.ok(P.AXIS_FONT_SM >= 13, `expected P.AXIS_FONT_SM >= 13, got ${P.AXIS_FONT_SM}`);
});

/* ------------------------------------------------------------------ */
/*  Collection Introduction model (live index + 7-measure almanac)     */
/* ------------------------------------------------------------------ */

function loadCollectionIntroModel() {
    const esbuild = require('esbuild');
    const built = esbuild.buildSync({
        entryPoints: [join(ROOT, 'asset', 'js', 'svelte', 'collection-intro', 'model.js')],
        bundle: true,
        format: 'cjs',
        write: false,
    });
    const mod = { exports: {} };
    vm.runInNewContext(built.outputFiles[0].text, { module: mod, exports: mod.exports });
    return mod.exports;
}

test('collection-intro model prefers live Omeka index count and falls back gracefully to snapshot', () => {
    const { buildModel } = loadCollectionIntroModel();
    const golden = JSON.parse(readFileSync(join(ROOT, 'tests', 'golden', 'collection_overview', 'collection-overview.json'), 'utf8'));

    const snapshot = buildModel(golden, null);
    assert.equal(snapshot.indexSource, 'snapshot');
    assert.equal(snapshot.asOf, '2026-01-01');
    assert.deepEqual(structuredClone(snapshot.what.secondary), [
        { key: 'indexEntries', value: golden.summary.index_entries, source: 'snapshot' },
    ]);

    const live = buildModel(golden, null, { liveIndexCount: 5123 });
    assert.equal(live.indexSource, 'omeka');
    assert.deepEqual(structuredClone(live.what.secondary), [
        { key: 'indexEntries', value: 5123, source: 'omeka' },
    ]);

    for (const invalid of [null, undefined, 0, -4, 'nope']) {
        const fallback = buildModel(golden, null, { liveIndexCount: invalid });
        assert.equal(fallback.indexSource, 'snapshot', `expected fallback for ${String(invalid)}`);
        assert.equal(fallback.what.secondary[0].value, golden.summary.index_entries);
    }
});

test('collection-intro almanac exposes the 7 secondary hero measures without duplicating chapter numerals', () => {
    const { buildModel, ALMANAC_MEASURES } = loadCollectionIntroModel();
    const golden = JSON.parse(readFileSync(join(ROOT, 'tests', 'golden', 'collection_overview', 'collection-overview.json'), 'utf8'));

    assert.deepEqual(Array.from(ALMANAC_MEASURES, m => m.field), [
        'total_words', 'total_pages', 'references_count', 'unique_sources',
        'document_types', 'audiovisual_minutes', 'languages',
    ]);

    // Full 5-chapter snapshot: languages (chapter 4) and references_count
    // (chapter 5) are already headline numerals, and total_words moved out of
    // what.secondary into the almanac — zero duplicate numbers.
    const full = buildModel(golden, null);
    assert.deepEqual(Array.from(full.almanac, item => item.field), [
        'total_words', 'total_pages', 'unique_sources', 'document_types', 'audiovisual_minutes',
    ]);
    for (const item of full.almanac) {
        assert.equal(item.value, golden.summary[item.field]);
    }
    assert.equal(full.what.secondary.some((f) => f.key === 'words'), false);

    // Older snapshot without the references section: references_count is no
    // longer shown by chapter 5, so the almanac surfaces it automatically.
    const withoutRefs = JSON.parse(JSON.stringify(golden));
    delete withoutRefs.references;
    const noRefModel = buildModel(withoutRefs, null);
    assert.equal(noRefModel.references, null);
    assert.ok(noRefModel.almanac.some((item) => item.field === 'references_count' && item.value === golden.summary.references_count));

    // Snapshot without language rows or with missing/zero fields: languages
    // surfaces in the almanac while absent/zero fields are omitted dynamically.
    const partial = JSON.parse(JSON.stringify(golden));
    partial.languages = { global: [] };
    delete partial.summary.total_pages;
    partial.summary.audiovisual_minutes = 0;
    const partialModel = buildModel(partial, null);
    assert.ok(partialModel.almanac.some((item) => item.field === 'languages' && item.value === golden.summary.languages));
    assert.equal(partialModel.almanac.some((item) => item.field === 'total_pages'), false);
    assert.equal(partialModel.almanac.some((item) => item.field === 'audiovisual_minutes'), false);
});
