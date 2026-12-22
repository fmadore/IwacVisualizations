/**
 * IWAC Visualizations — Semantic Landscape page block (orchestrator)
 *
 * The "map of everything": a 2-D UMAP projection of every article's
 * 768-dim EmbeddingGemma 2 `embedding_OCR`, precomputed by
 * `scripts/generate_semantic_landscape.py` into one columnar bundle
 * (`asset/data/semantic-landscape.json`). Nearby points are articles
 * whose full text is semantically similar; clusters are themes.
 *
 * This same orchestrator also drives the "Periodicals semantic landscape"
 * block (class `iwac-vis-periodicals-landscape`), which maps the
 * `publications` subset from `embedding_tableOfContents`
 * (`periodicals-landscape.json`, built by
 * `scripts/generate_periodicals_landscape.py`). That subset carries no LDA
 * topics, so its variant offers Country / Decade facets only. The active
 * variant is chosen from the block's modifier class (see VARIANTS).
 *
 * UI:
 *   - "Color by" facet — Country / Decade / Topic (top-N LDA topics,
 *     long tail folded into "Other"). Each category renders as its own
 *     scatter series so the theme palette + legend toggling come free.
 *   - Pan/zoom via inside dataZoom on both axes; axes themselves are
 *     hidden (UMAP coordinates are meaningless — only proximity
 *     matters, which the description says plainly).
 *   - Tooltip: title · country · year · topic. Click → article page.
 *
 * Perf: one scatter point per article (~12k), split into per-facet
 * series; opacity blending keeps dense clusters readable. The
 * bundle is the heaviest single JSON in the module (titles dominate),
 * but the block lazy-loads on-view like everything else.
 */
(function () {
    'use strict';

    var ns = window.IWACVis;
    if (!ns || !ns.panels || !ns.chartOptions) {
        console.warn('IWACVis semantic landscape: missing panels or chartOptions — check script load order');
        return;
    }
    var P = ns.panels;
    var C = ns.chartOptions;

    // Two page blocks share this orchestrator: the article "Semantic
    // landscape" (embedding_OCR, coloured by country / decade / LDA topic)
    // and the "Periodicals semantic landscape" (embedding_tableOfContents,
    // no LDA topics → country / decade only). The block's modifier class
    // picks the variant; everything downstream is data-driven.
    var VARIANTS = {
        articles: {
            bundle:   'semantic-landscape.json',
            titleKey: 'Semantic landscape',
            descKey:  'desc_semantic_landscape',
            countKey: 'landscape_points',
            facets:   ['country', 'decade', 'topic']
        },
        publications: {
            bundle:   'periodicals-landscape.json',
            titleKey: 'Periodicals semantic landscape',
            descKey:  'desc_periodicals_landscape',
            countKey: 'landscape_points_issues',
            facets:   ['country', 'decade']
        }
    };

    var FACET_LABEL = { country: 'Country', decade: 'Decade', topic: 'Topic' };

    function variantFor(el) {
        return el.classList.contains('iwac-vis-periodicals-landscape')
            ? 'publications' : 'articles';
    }

    /** Group point indices into named buckets for the active facet. */
    function buildGroups(data, facet) {
        var pts = data.points || {};
        var n = (pts.o_id || []).length;
        var groups = {};   // name -> [indices]
        var order = [];    // bucket display order

        function push(name, i) {
            if (!groups[name]) {
                groups[name] = [];
                order.push(name);
            }
            groups[name].push(i);
        }

        var i;
        if (facet === 'country') {
            var countries = data.countries || [];
            for (i = 0; i < n; i++) {
                var c = pts.country[i];
                push(c >= 0 ? countries[c] : P.t('Other'), i);
            }
            order.sort();
        } else if (facet === 'decade') {
            for (i = 0; i < n; i++) {
                var y = pts.year[i];
                push(y ? P.decadeLabel(Math.floor(y / 10) * 10) : P.t('Unknown year'), i);
            }
            order.sort();
        } else { // topic
            var topics = data.topics || [];
            for (i = 0; i < n; i++) {
                var t = pts.topic[i];
                push(t >= 0 ? P.topicTerm(topics[t].label) : P.t('Other'), i);
            }
            // Keep generator order (by topic size), "Other" last.
            order.sort(function (a, b) {
                var oa = a === P.t('Other') ? 1 : 0;
                var ob = b === P.t('Other') ? 1 : 0;
                return oa - ob;
            });
        }
        return { groups: groups, order: order };
    }

    /**
     * Cluster labels (ROADMAP 9.5): one quiet text label at each major
     * topic's densest region, computed client-side from the points the
     * bundle already carries (median x/y per topic — medians resist the
     * stray points UMAP throws far from their cluster). Rendered as a
     * silent zero-symbol scatter series in EVERY facet — the labels are
     * the map's place names, useful whichever coloring is active.
     * Publications bundles carry no per-point topic array, so this
     * returns null and the landscape stays unlabelled there.
     *
     * Data only — the label positions. They depend on nothing a repaint
     * changes, so `cachedLayout` computes them once per bundle and
     * `labelSeries` applies the two colour tokens at option time.
     */
    function buildLabelPoints(data) {
        var pts = data.points || {};
        var topics = data.topics || [];
        if (!pts.topic || !topics.length) return null;

        var acc = topics.map(function () { return { xs: [], ys: [] }; });
        var n = (pts.o_id || []).length;
        for (var i = 0; i < n; i++) {
            var t = pts.topic[i];
            if (t >= 0 && acc[t]) {
                acc[t].xs.push(pts.x[i]);
                acc[t].ys.push(pts.y[i]);
            }
        }
        function median(arr) {
            if (!arr.length) return null;
            var s = arr.slice().sort(function (a, b) { return a - b; });
            var mid = s.length >> 1;
            return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
        }

        var labelPoints = [];
        topics.forEach(function (t, idx) {
            var mx = median(acc[idx].xs);
            var my = median(acc[idx].ys);
            if (mx == null || my == null) return;
            var name = P.topicShortLabel(t.label);
            if (!name) return;
            labelPoints.push({ value: [mx, my], name: name });
        });
        return labelPoints.length ? labelPoints : null;
    }

    /** The silent label series over `labelPoints`, in the live theme. */
    function labelSeries(labelPoints) {
        if (!labelPoints) return null;
        var tokens = (ns.getChartTokens && ns.getChartTokens()) || {};
        return {
            name: '__topic_labels__',
            type: 'scatter',
            silent: true,
            symbolSize: 0,
            legendHoverLink: false,
            tooltip: { show: false },
            z: 10,
            data: labelPoints,
            label: {
                show: true,
                formatter: function (p) { return p.name; },
                fontSize: 11,
                fontWeight: 600,
                color: tokens.inkLight || tokens.ink,
                textBorderColor: tokens.surface,
                textBorderWidth: 2
            },
            labelLayout: { hideOverlap: true }
        };
    }

    /**
     * The data-only parts of the option, computed once per bundle: the
     * per-facet buckets (built on a facet's first visit) and the cluster
     * label positions. A facet click, a theme toggle or a compact flip
     * rebuilds the option from these instead of re-bucketing ~10k points.
     * Neither is mutated downstream (C.landscape only reads them).
     */
    function cachedLayout(data) {
        var groups = {};
        var labels;
        return {
            groups: function (facet) {
                if (!groups[facet]) groups[facet] = buildGroups(data, facet);
                return groups[facet];
            },
            labels: function () {
                if (labels === undefined) labels = buildLabelPoints(data);
                return labels;
            }
        };
    }

    function buildOption(data, layout, facet, siteBase) {
        var pts = data.points;
        var topics = data.topics || [];
        var countries = data.countries || [];

        return C.landscape(pts, layout.groups(facet), {
            siteBase: siteBase,
            // Ten thousand points: small and translucent. NOT progressive —
            // ECharts compares `progressiveThreshold` against ONE SERIES'
            // data length, and every facet here splits the points into
            // buckets (~30 topics, six countries, seven decades), so the
            // largest series is a few hundred points and a 3,000 threshold
            // was never once reached. The flags read as tuning and were
            // configuration that did nothing.
            //
            // `large: true` would engage, and is rejected: it drops
            // per-point emphasis, which on a map whose entire purpose is
            // inspecting individual points is the feature, not the cost.
            symbolSize: 4,
            opacity: 0.6,
            tooltipBits: function (i) {
                var bits = [];
                var c = pts.country[i];
                if (c >= 0) bits.push(countries[c]);
                if (pts.year[i]) bits.push(String(pts.year[i]));
                // Publications bundles omit the topic array entirely.
                var t = pts.topic ? pts.topic[i] : -1;
                if (t >= 0 && topics[t]) bits.push(topics[t].label);
                return bits;
            },
            extraSeries: [labelSeries(layout.labels())]
        });
    }

    // Both landscape blocks share this renderer; the per-block variant (bundle,
    // titles, colour dimension) is read off the container's modifier class.
    function render(container, data, ctx) {
        var cfg = VARIANTS[variantFor(container)];
        var siteBase = ctx.siteBase;
        var layout = cachedLayout(data);
        container.innerHTML = '';

        var root = P.el('div', 'iwac-vis-overview-root iwac-vis-landscape-root');
        container.appendChild(root);

        var panel = P.buildPanel(
            'iwac-vis-panel iwac-vis-panel--wide',
            P.t(cfg.titleKey),
            P.t(cfg.descKey),
            { heading: 'h2' }
        );
        // The landscape needs height: the 640px modifier, never
        // `.iwac-vis-graph-host` — that class makes the panel toolbar stand
        // down, which cost this chart its PNG / Table / CSV (issue #50).
        panel.chart.classList.add('iwac-vis-chart--landscape');
        root.appendChild(panel.panel);

        var count = ((data.points || {}).o_id || []).length;
        var caption = P.el('p', 'iwac-vis-overview-subtitle',
            P.t(cfg.countKey, { count: count }));
        panel.panel.insertBefore(caption, panel.chart);

        // Only offer the facets this variant supports (publications
        // carry no LDA topics, so their bundle drops the topic facet).
        var subFacets = {};
        cfg.facets.forEach(function (f) { subFacets[f] = P.t(FACET_LABEL[f]); });

        var state = { facet: cfg.facets[0] };
        var facetBar = P.buildFacetButtons({
            facets: [{
                key: 'facet',
                label: P.t('Color by'),
                subFacets: subFacets,
                renderAs: 'buttons'
            }],
            activeKey: 'facet',
            onChange: function (evt) {
                var f = evt.subFacet || cfg.facets[0];
                if (cfg.facets.indexOf(f) === -1) f = cfg.facets[0];
                state.facet = f;
                if (chart && !chart.isDisposed()) {
                    chart.setOption(buildOption(data, layout, state.facet, siteBase), true);
                }
            }
        });
        panel.panel.insertBefore(facetBar.root, panel.chart);

        var chart = ns.registerChart(panel.chart, function (el, instance) {
            instance.setOption(buildOption(data, layout, state.facet, siteBase), true);
        });

        P.navigateOnClick(chart, siteBase, function (params) {
            var i = params.data && params.data[2];
            return i == null ? null : data.points.o_id[i];
        });
    }

    P.bootBlock({
        selector:       '.iwac-vis-semantic-landscape, .iwac-vis-periodicals-landscape',
        warnLabel:      'IWACVis semantic landscape',
        requireECharts: true,
        load:           function (ctx) {
            return P.fetchJSON(ctx.dataBase + VARIANTS[variantFor(ctx.container)].bundle);
        },
        render:         render
    });
})();
