/**
 * IWAC Visualizations — Laïcité block: Arenas (issue #14, view 8).
 *
 * What is actually being contested under the word. One small multiple per
 * argumentative frame, decade on the x-axis, and — this is the load-bearing
 * choice — the SHARE of that decade's dossier items touching the frame on
 * the y-axis, not a count.
 *
 * Counts would make every panel the same panel: the 2010s hold several times
 * the items of the 1980s, so every frame would rise together and the chart
 * would report corpus growth wearing ten different labels. Shares ask the
 * question the view exists for — of the laïcité argument in this decade,
 * how much of it was about schooling — and that answer is comparable across
 * decades and across countries of very different sizes.
 *
 * All panels share one fixed 0–100% y-axis, so a frame's height means the
 * same thing in every cell of the grid.
 *
 * Rendered as ONE ECharts instance with N grids rather than N instances:
 * one theme-swap re-init, one resize observer, one legend.
 */
(function () {
    'use strict';

    var ns = window.IWACVis;
    if (!ns || !ns.panels) {
        console.warn('IWACVis.laicite arenas: missing panels — check load order');
        return;
    }
    var P = ns.panels;
    var C = ns.chartOptions;
    var L = ns.laicite = ns.laicite || {};

    /** Countries offered by the scope selector, plus the pooled view. */
    L.arenaCountries = function (bundle) {
        return ((bundle || {}).countries || []).slice();
    };

    /**
     * @param {Object} cfg {bundle, metadata, state, frameColors}
     * @returns {{root: HTMLElement, mount: function():void,
     *            update: function(Object):void}}
     *
     * `update(state)` repaints the small multiples in place when the country
     * filter changes, rather than letting the orchestrator throw the whole
     * view away and build a new chart (Tier 8 / S17). Only the series data
     * changes here - the grid count, the axes and the panel chrome are the
     * same - so the ten panels animate between countries.
     */
    L.buildArenas = function (cfg) {
        var bundle = cfg.bundle;
        var root = P.el('div', 'iwac-vis-laicite-arenas');

        var panel = P.el('div', 'iwac-vis-panel');
        panel.appendChild(P.el('h4', null, P.t('laicite.arenas_title')));
        panel.appendChild(P.el('p', 'iwac-vis-panel-desc',
            P.t('laicite.arenas_desc')));

        if (!bundle || !(bundle.frames || []).length) {
            panel.appendChild(P.buildNoDataState());
            root.appendChild(panel);
            return { root: root, mount: function () {} };
        }

        var chart = P.el('div', 'iwac-vis-chart iwac-vis-laicite-arenas-chart');
        panel.appendChild(chart);

        // The bundle carries an English prose copy of every method note for
        // anyone reading the JSON directly; the panel renders the catalog so
        // the French site is not half-translated.
        var method = P.el('div', 'iwac-vis-laicite-method');
        method.appendChild(P.el('p', null, P.t('laicite.arenas_scope')));
        if ((bundle.dropped_countries || []).length) {
            method.appendChild(P.el('p', 'iwac-vis-laicite-method-dropped',
                P.t('laicite.arenas_dropped', {
                    countries: bundle.dropped_countries.join(', ')
                })));
        }
        panel.appendChild(method);
        root.appendChild(panel);

        return {
            root: root,
            mount: function () {
                // The layout is decided inside the render callback, which
                // runs once at mount and again whenever the chart crosses the
                // compact threshold — so the grid re-flows on a rotation or a
                // fullscreen toggle instead of keeping whatever it measured
                // the first time. See layoutOption below.
                ns.registerChart(chart, function (el, instance) {
                    instance.setOption(layoutOption(el), { notMerge: true });
                });
            },
            update: function (state) {
                var live = ns.getLiveChart && ns.getLiveChart(chart);
                if (!live) return;
                if (state) cfg.state = state;
                // `notMerge: false`: the grid, the axes and the panel count
                // are unchanged, so merging is what lets the bars move
                // rather than snap.
                live.setOption(layoutOption(chart),
                    { notMerge: false, lazyUpdate: true });
            }
        };

        /**
         * Size the host for the current column count and return the option
         * laid out against it. Height scales with the row count: a fixed
         * height would squeeze ten stacked panels into the space one needs,
         * and the option builder lays its grids out against the same number.
         */
        function layoutOption(el) {
            var cols = columnsFor(el);
            var rows = Math.ceil((bundle.frames || []).length / cols);
            var height = Math.max(340, 170 * rows + 20);
            el.style.height = height + 'px';
            var live = ns.getLiveChart && ns.getLiveChart(el);
            if (live) live.resize();
            return smallMultiples(bundle, cfg, cols, rows, height);
        }
    };

    /**
     * Three columns on a normal page, two when the block is narrow.
     *
     * The BLOCK's width, not the window's: a 400 px embed on a desktop
     * screen got three columns because `window.innerWidth` said the screen
     * was wide.
     */
    function columnsFor(el) {
        var w = (el && (el.clientWidth
            || (el.getBoundingClientRect && el.getBoundingClientRect().width))) || 0;
        if (!w) w = window.innerWidth || 1024;
        // The published breakpoints (responsive.js): this said 640, the
        // width the theme retired, while every stylesheet reflows at 600.
        var bp = (ns.responsive && ns.responsive.BP) || { sm: 600, lg: 1024 };
        if (w < bp.sm) return 1;
        if (w < bp.lg) return 2;
        return 3;
    }

    function seriesFor(bundle, country) {
        if (country && (bundle.by_country || {})[country]) {
            return {
                counts: bundle.by_country[country],
                totals: (bundle.country_totals || {})[country] || []
            };
        }
        return { counts: bundle.global || {}, totals: bundle.global_totals || [] };
    }

    function smallMultiples(bundle, cfg, cols, rows, height) {
        var frames = bundle.frames || [];
        var decades = bundle.decades || [];
        var metadata = cfg.metadata || {};
        var frameColors = cfg.frameColors || {};
        var picked = seriesFor(bundle, cfg.state.arenaCountry);
        if (!decades.length) return P.emptyChartOption();

        // Shares, one array per frame. A decade with fewer documents than
        // the bundle's `minimum_cell` (5 when it does not say) is a gap,
        // not a share: two documents out of three would read as 67%.
        var floor = bundle.minimum_cell || 5;
        var shares = {};
        frames.forEach(function (frame) {
            shares[frame] = decades.map(function (_, i) {
                var total = picked.totals[i] || 0;
                if (total < floor) return null;
                var pct = ((picked.counts[frame] || [])[i] || 0) / total * 100;
                return Math.round(pct * 10) / 10;
            });
        });
        // Every panel on the same fixed 0–100% scale, so a frame's height
        // means the same thing in every cell of the grid.
        var axisMax = 100;

        // Horizontal in percent, vertical in pixels. ECharts takes a number
        // (px) or a percentage string per property but has no calc(), so the
        // rows are laid out against the container height the caller already
        // computed rather than against a fraction of it.
        var gapX = 4;                        // % between columns
        var cellW = (100 - gapX * (cols + 1)) / cols;
        var rowTotal = (height - 12) / rows;
        var titleH = 22;                     // px for the per-panel caption
        var gridH = Math.max(80, rowTotal - titleH - 16);

        var grids = [];
        var xAxes = [];
        var yAxes = [];
        var series = [];
        var titles = [];

        frames.forEach(function (frame, i) {
            var col = i % cols;
            var row = Math.floor(i / cols);
            var left = gapX * (col + 1) + cellW * col;
            var titleTop = 12 + row * rowTotal;

            grids.push({
                left: left + '%',
                width: cellW + '%',
                top: titleTop + titleH,
                height: gridH,
                containLabel: true
            });
            xAxes.push({
                type: 'category',
                gridIndex: i,
                data: decades.map(P.decadeLabel),
                axisLabel: { fontSize: P.AXIS_FONT_SM, interval: 0, rotate: decades.length > 5 ? 40 : 0 },
                axisTick: { show: false }
            });
            yAxes.push({
                type: 'value',
                gridIndex: i,
                max: axisMax,
                splitNumber: 2,
                axisLabel: C._percentAxisLabel({ fontSize: P.AXIS_FONT_SM })
            });
            titles.push({
                text: L.frameLabel(metadata, frame),
                left: (left + cellW / 2) + '%',
                top: titleTop,
                textAlign: 'center',
                textStyle: {
                    fontSize: ns.CHART_FONT, fontWeight: 600,
                    overflow: 'truncate', width: 180
                }
            });
            series.push({
                name: L.frameLabel(metadata, frame),
                type: 'bar',
                xAxisIndex: i,
                yAxisIndex: i,
                barCategoryGap: '30%',
                itemStyle: { color: frameColors[frame] },
                data: shares[frame]
            });
        });

        return {
            title: titles,
            grid: grids,
            xAxis: xAxes,
            yAxis: yAxes,
            series: series,
            tooltip: {
                trigger: 'item',
                confine: true,
                formatter: function (p) {
                    return P.escapeHtml(p.seriesName) + '<br>'
                        + P.escapeHtml(String(p.name)) + ': <strong>'
                        + L.formatPercent(p.value)
                        + '</strong> (' + ((picked.counts[frames[p.seriesIndex]] || [])[p.dataIndex] || 0)
                        + '/' + (picked.totals[p.dataIndex] || 0) + ')';
                }
            },
            animationDuration: 400
        };
    }
})();
