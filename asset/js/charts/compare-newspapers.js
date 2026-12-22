/**
 * IWAC Visualizations — Compare Newspapers block (orchestrator)
 *
 * Two-side comparison UI. Each side (A, B) picks:
 *   - type:  articles | publications
 *   - scope: country  | newspaper
 *   - name:  the specific country or newspaper from the index
 *
 * Data:
 *   asset/data/compare-newspapers/index.json
 *   asset/data/compare-newspapers/<type>/(country|newspaper)-<slug>.json
 *
 * Panels rendered when both sides are loaded:
 *   1. Metrics row (side-by-side values per metric)
 *   2. Timeline — overlapping line chart
 *   3. Subject overlap — clickable tags (shared / only-A / only-B)
 *   4. Spatial overlap — clickable tags
 *   5. Geographic map — MapLibre bubbles for each side
 *   6. Top subjects bar chart (side by side)
 *   7. Wordclouds — side by side
 *   8. Sentiment comparison (articles only, per-model picker)
 *   9. Newspapers breakdown (country-scope sides only)
 *
 * The panel builders + shared helpers live in companion files under
 * compare-newspapers/ (helpers, picker, metrics, overlap, timeline,
 * subjects, wordclouds, map, sentiment, newspapers), all loaded before
 * this orchestrator via the block's 'panels' asset list and hanging
 * off IWACVis.compareNewspapers. This file keeps the data loading,
 * the picker wiring, chart disposal, and the load/compare flow.
 */
(function () {
    'use strict';

    var ns = window.IWACVis;
    if (!ns || !ns.panels) {
        console.warn('IWACVis compare-newspapers: missing panels — check script load order');
        return;
    }
    var P = ns.panels;

    // Alias the builders locally so the call sites below read exactly
    // as they did before the split.
    var CN = ns.compareNewspapers || {};
    var buildPicker = CN.buildPicker;
    var buildMetrics = CN.buildMetrics;
    var buildOverlapPanel = CN.buildOverlapPanel;
    var buildTimeline = CN.buildTimeline;
    var buildTopSubjects = CN.buildTopSubjects;
    var buildWordclouds = CN.buildWordclouds;
    var buildMap = CN.buildMap;
    var buildSentiment = CN.buildSentiment;
    var buildNewspapersBreakdown = CN.buildNewspapersBreakdown;

    var SIDES = ['A', 'B'];


    /* ----------------------------------------------------------------- */
    /*  Data loading                                                      */
    /* ----------------------------------------------------------------- */

    function indexUrl(basePath) {
        return basePath + P.DATA_BASE + 'compare-newspapers/index.json';
    }

    function corpusUrl(basePath, type, scope, slug) {
        return basePath + P.DATA_BASE + 'compare-newspapers/'
            + type + '/' + scope + '-' + slug + '.json';
    }

    // Delegates to the shared helper so corpus JSONs get the same
    // credentials + `?v=` cache-busting treatment as every other block.

    /* ----------------------------------------------------------------- */
    /*  Orchestrator                                                      */
    /* ----------------------------------------------------------------- */

    function disposeCharts(root) {
        // The instance + map + observer teardown is dashboard-core's
        // (`ns.disposeWithin`, promoted from here in v1.59.0 so the other
        // view-switching blocks could share it). The map host needs no
        // observer of its own: MapLibre tracks its container's size.
        if (ns.disposeWithin) ns.disposeWithin(root);
    }

    function renderResults(resultsRoot, bundleA, bundleB, ctx) {
        disposeCharts(resultsRoot);
        resultsRoot.innerHTML = '';

        var named = CN.distinctNames(bundleA, bundleB);
        var dataA = named[0];
        var dataB = named[1];

        resultsRoot.appendChild(buildMetrics(dataA, dataB));

        var grid = P.el('div', 'iwac-vis-compare-grid');
        resultsRoot.appendChild(grid);

        grid.appendChild(buildTimeline(dataA, dataB));
        grid.appendChild(buildOverlapPanel('Subject overlap',
            'subjects', dataA, dataB, ctx));
        grid.appendChild(buildOverlapPanel('Spatial coverage overlap',
            'spatial', dataA, dataB, ctx));

        var mapPanel = buildMap(dataA, dataB, ctx);
        if (mapPanel) grid.appendChild(mapPanel);

        grid.appendChild(buildTopSubjects(dataA, dataB));
        grid.appendChild(buildWordclouds(dataA, dataB));

        var sentimentPanel = buildSentiment(dataA, dataB);
        if (sentimentPanel) grid.appendChild(sentimentPanel);

        var papers = buildNewspapersBreakdown(dataA, dataB);
        if (papers) grid.appendChild(papers);
    }

    /**
     * Is `{type, scope, slug}` a corpus the index actually carries? The URL
     * can name anything; only a real one is worth a fetch.
     */
    function knownCorpus(index, pick) {
        if (!pick || !pick.type || !pick.scope || !pick.slug) return false;
        var subset = index.subsets && index.subsets[pick.type];
        if (!subset) return false;
        var list = pick.scope === 'country' ? subset.countries
            : pick.scope === 'newspaper' ? subset.newspapers : null;
        if (!list) return false;
        for (var i = 0; i < list.length; i++) {
            if (list[i].slug === pick.slug) return true;
        }
        return false;
    }

    /** `articles/country/benin` ↔ {type, scope, slug}. */
    function serializeCorpus(pick) {
        return pick && pick.slug ? [pick.type, pick.scope, pick.slug].join('/') : null;
    }

    function parseCorpus(raw) {
        var parts = String(raw).split('/');
        if (parts.length !== 3) return undefined;
        return { type: parts[0], scope: parts[1], slug: parts[2] };
    }

    function pickDefaults(index) {
        var subset = index.subsets && index.subsets.articles;
        var countries = (subset && subset.countries) || [];
        var defA = { type: 'articles', scope: 'country',
                     slug: countries[0] && countries[0].slug };
        var defB = { type: 'articles', scope: 'country',
                     slug: countries[1] && countries[1].slug || (countries[0] && countries[0].slug) };
        if (!defA.slug) {
            var pub = index.subsets && index.subsets.publications;
            if (pub && pub.countries && pub.countries.length) {
                defA = { type: 'publications', scope: 'country', slug: pub.countries[0].slug };
                defB = { type: 'publications', scope: 'country',
                         slug: pub.countries[Math.min(1, pub.countries.length - 1)].slug };
            }
        }
        return { A: defA, B: defB };
    }

    function render(container, index, ctx) {
        container.innerHTML = '';

        var root = P.el('div', 'iwac-vis-compare-root');
        container.appendChild(root);

        var pickersEl = P.el('div', 'iwac-vis-compare-pickers');
        root.appendChild(pickersEl);

        var resultsRoot = P.el('div', 'iwac-vis-compare-results');
        root.appendChild(resultsRoot);

        var defaults = pickDefaults(index);
        // The two picks are the block's state, and the address:
        // `?cmp.a=articles/country/benin&cmp.b=publications/newspaper/…`.
        var picks = P.createStore({ A: defaults.A, B: defaults.B });
        var url = P.bindUrlState ? P.bindUrlState(picks, {
            prefix: 'cmp',
            root: container,
            keys: SIDES.map(function (side) {
                return {
                    key: side,
                    param: side.toLowerCase(),
                    serialize: serializeCorpus,
                    parse: parseCorpus,
                    validate: function (pick) { return knownCorpus(index, pick); }
                };
            })
        }) : null;
        // One status per side — { status: 'loading' | 'ready' | 'error' |
        // 'none', data, error } — and the results area drawn from both. It
        // used to be drawn by whichever response landed last, so a corpus
        // that failed to load was announced and then, when the other side
        // arrived, replaced by "Choose two corpora to compare" under two
        // pickers that each named one.
        var state = { A: { status: 'none' }, B: { status: 'none' } };

        function paintResults() {
            var both = SIDES.map(function (side) { return state[side]; });
            var failed = both.filter(function (s) { return s.status === 'error'; })[0];
            var is = function (status) {
                return both.some(function (s) { return s.status === status; });
            };
            if (!failed && !is('loading') && !is('none')) {
                resultsRoot.style.minHeight = '';
                renderResults(resultsRoot, state.A.data, state.B.data, ctx);
                return;
            }
            // Keep the height while a new pick loads, so the page does not
            // jump up under the picker and back.
            var height = resultsRoot.offsetHeight;
            resultsRoot.style.minHeight = !failed && is('loading') && height ? height + 'px' : '';
            disposeCharts(resultsRoot);
            resultsRoot.innerHTML = '';
            var banner = failed ? P.buildFetchErrorState(failed.error)
                : is('loading') ? P.buildLoadingState('compare.loading')
                    : P.buildEmptyState('Choose two corpora to compare');
            if (!failed) banner.classList.add('iwac-vis-compare-empty');
            resultsRoot.appendChild(banner);
        }
        var pickers = {};

        // Latest-wins per side. Every picker change fetched its corpus and
        // whichever response landed LAST won, so switching side A from a
        // country (a large file) to one newspaper (a small one) rendered the
        // newspaper and then, when the slower country file arrived, silently
        // repainted A as the country while the picker still said the
        // newspaper. A sequence number drops the superseded response; the
        // AbortController stops it holding a connection slot as well.
        var seq = { A: 0, B: 0 };
        var inflight = { A: null, B: null };

        function onPickerChange(side) {
            return function (pickerState) {
                if (inflight[side]) {
                    try { inflight[side].abort(); } catch (e) { /* already settled */ }
                }
                var controller = typeof AbortController !== 'undefined'
                    ? new AbortController() : null;
                inflight[side] = controller;
                var mine = ++seq[side];
                if (!pickerState.slug) {
                    state[side] = { status: 'none' };
                    paintResults();
                    return;
                }
                state[side] = { status: 'loading' };
                paintResults();
                var url = corpusUrl(ctx.basePath,
                    pickerState.type, pickerState.scope, pickerState.slug);
                var opts = controller ? { signal: controller.signal } : undefined;

                P.fetchJSON(url, opts).then(function (data) {
                    if (mine !== seq[side]) return;   // superseded by a newer pick
                    inflight[side] = null;
                    state[side] = { status: 'ready', data: data };
                    paintResults();
                }).catch(function (err) {
                    if (mine !== seq[side]) return;   // our own abort, or superseded
                    inflight[side] = null;
                    // The picker now names a corpus that did not load: keep
                    // the previous one and the next pick on the other side
                    // would compare against it under the wrong name.
                    state[side] = { status: 'error', error: err };
                    console.error('IWACVis compare-newspapers:', err);
                    paintResults();
                });
            };
        }

        SIDES.forEach(function (side) {
            var picker = buildPicker(side, index, picks.state[side], function (pickerState) {
                picks.set(side, pickerState);
            });
            pickers[side] = picker;
            pickersEl.appendChild(picker.root);
        });

        if (url && P.buildCopyLinkButton) {
            pickersEl.appendChild(P.buildCopyLinkButton({ href: url.href }));
        }

        // A pick — from its picker, or restored from the URL — fetches its
        // corpus; the picker is told either way so the two never disagree.
        var load = { A: onPickerChange('A'), B: onPickerChange('B') };
        picks.subscribe(function (keys) {
            keys.forEach(function (side) {
                if (!pickers[side]) return;
                pickers[side].set(picks.state[side]);
                load[side](pickers[side].getState());
            });
        });

        SIDES.forEach(function (side) {
            load[side](pickers[side].getState());
        });
    }

    P.bootBlock({
        selector:       '.iwac-vis-compare-newspapers',
        warnLabel:      'IWACVis compare-newspapers index',
        requireECharts: true,
        load:           function (ctx) { return P.fetchJSON(indexUrl(ctx.basePath)); },
        render:         render
    });
})();
