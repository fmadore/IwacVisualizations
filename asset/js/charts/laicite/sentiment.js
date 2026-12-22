/**
 * IWAC Visualizations — Laïcité block: Framing (issue #14, view 9).
 *
 * How the press frames laïcité, through the multi-model AI sentiment
 * annotation already in the dataset. `articles` only — no other subset
 * carries it. The rater roster comes from the bundle's own `models`
 * array, so a model added upstream appears here without a code change.
 *
 * Three decisions the panel is built around:
 *
 *   1. **Everything is compared against the whole press corpus.** A polarity
 *      breakdown on its own is unreadable as evidence: "37% positive" means
 *      nothing until you know what the other 12,000 articles look like. The
 *      generator ships that baseline, so every distribution here is a pair.
 *   2. **Subjectivity is a distribution, never a mean.** The corpus mean sits
 *      near 3, and almost nothing does — the ratings pile at 2 and at 4. The
 *      mean lands in the trough between a factual register and a polemical
 *      one and describes neither.
 *   3. **The models are shown one at a time, never averaged.** They
 *      disagree; averaging would hide both the disagreement and the fact
 *      that these are model outputs rather than catalogued metadata.
 *
 * Per the repo's CLAUDE.md, model output carries explicit visual marking so
 * a reader can tell a computational artefact from archival description.
 */
(function () {
    'use strict';

    var ns = window.IWACVis;
    // chartOptions is a real dependency, not an optional one: the polarity
    // ramp and the grid / axis-name helpers come from it.
    if (!ns || !ns.panels || !ns.chartOptions || !ns.chartOptions.polarityPalette) {
        console.warn('IWACVis.laicite sentiment: missing panels or chartOptions.polarityPalette — check load order');
        return;
    }
    var P = ns.panels;
    var C = ns.chartOptions;
    var L = ns.laicite = ns.laicite || {};

    /** Canonical scale order, most positive first — matches sentiment-atlas. */
    var POLARITY_ORDER = [
        'Très positif', 'Positif', 'Neutre', 'Négatif', 'Très négatif',
        'Non applicable'
    ];

    L.sentimentModels = function (bundle) {
        return ((bundle || {}).models || []).slice();
    };

    /**
     * Polarity label → colour, from the shared divergent ramp.
     *
     * This was a local copy of the same table chart-options.js and the
     * person dashboard carry, complete with its own inline fallback hexes
     * — and the fallbacks are exactly why it had to go. When the positive
     * half of the ramp was rebuilt in v1.50.0 the CSS moved and this copy
     * did not, so a theme-less render would have painted the previous,
     * near-identical greens. The CSS tokens already declare their own
     * fallbacks (`var(--success, #2e9052)`), which is the one place a
     * fallback belongs; a second set in JS is a competing declaration.
     */
    function polarityColors() {
        return C.polarityPalette();
    }

    /**
     * The whole-corpus reference series: the polarity ramp's neutral, so
     * the baseline reads as the quiet one beside the dossier's accent. It
     * used to be read here with its own hex fallback — a second
     * declaration of a token the palette already resolves (and normalises
     * for the canvas).
     */
    function baselineColor() {
        return polarityColors()['Neutre'];
    }

    /** Rated articles below which a decade shows no shares (as in arenas.js). */
    var MIN_CELL = 5;

    function totalOf(dist) {
        return Object.keys(dist || {}).reduce(function (s, k) {
            return s + (dist[k] || 0);
        }, 0);
    }

    /**
     * @param {Object} cfg {bundle, state}
     * @returns {{root: HTMLElement, mount: function():void}}
     */
    L.buildSentiment = function (cfg) {
        var bundle = cfg.bundle;
        var root = P.el('div', 'iwac-vis-laicite-sentiment');

        var panel = P.el('div', 'iwac-vis-panel');
        panel.appendChild(P.el('h4', null, P.t('laicite.sentiment_title')));
        panel.appendChild(P.el('p', 'iwac-vis-panel-desc',
            P.t('laicite.sentiment_desc')));

        if (!bundle || !(bundle.models || []).length) {
            panel.appendChild(P.buildNoDataState());
            root.appendChild(panel);
            return { root: root, mount: function () {}, update: function () {} };
        }

        /**
         * Everything below depends on ONE state key, `sentModel`, and every
         * panel is the same shape for every model. So all six are built
         * once, and switching model repaints them (Tier 8 / S17) rather than
         * disposing four to six ECharts instances and building as many new
         * ones - which is what changing the select used to cost, along with
         * the transition, the scroll position and a fresh `role=status`
         * announcement of the whole region.
         *
         * The two conditional panels are the reason this needs care: a model
         * may have no register breakdown and no per-newspaper rows. They are
         * still BUILT, and hidden with `hidden` when the current model has
         * nothing for them - creating them on demand would mean a new chart
         * host, which is the thing being avoided.
         */
        function modelFor(state) {
            var wanted = (state || cfg.state || {}).sentModel;
            return (bundle.models || []).indexOf(wanted) === -1
                ? bundle.models[0] : wanted;
        }
        function dataFor(state) {
            return (bundle.by_model || {})[modelFor(state)] || {};
        }

        var model = modelFor(cfg.state);
        var data = dataFor(cfg.state);

        // The AI marker, first thing in the panel. Everything below it is
        // model output; the reader is told once, prominently, rather than
        // through a footnote they may never reach.
        var notice = buildAiNotice(bundle, data, model);
        panel.appendChild(notice);
        var matched = L.buildMatchedSentiment(data);
        panel.appendChild(matched);

        var comparison = buildPolarityComparison(data);
        panel.appendChild(comparison);
        // The chart panels are SIBLINGS of the intro panel, never children:
        // `.iwac-vis-panel` carries its own border and padding, so nesting
        // would draw a box inside a box for every chart.
        root.appendChild(panel);

        // `iwac-vis-panel` first - iwac-core.css hangs the chart host's
        // height floor off `.iwac-vis-panel > .iwac-vis-chart`.
        var subj = P.buildPanel('iwac-vis-panel iwac-vis-laicite-subj',
            P.t('laicite.subjectivity_title'), P.t('laicite.subjectivity_desc'));
        root.appendChild(subj.panel);

        // Register - the follow-up the subjectivity panel above provokes
        // and cannot answer. Sits directly after it because it is only
        // legible as a continuation of that finding.
        var register = P.buildPanel('iwac-vis-panel iwac-vis-laicite-register',
            P.t('laicite.register_title'), P.t('laicite.register_desc'));
        register.panel.appendChild(P.el('p', 'iwac-vis-panel-desc',
            P.t('laicite.register_note')));
        root.appendChild(register.panel);

        var decades = P.buildPanel('iwac-vis-panel iwac-vis-laicite-pol-decade',
            P.t('laicite.polarity_decade_title'),
            P.t('laicite.polarity_decade_desc'));
        root.appendChild(decades.panel);

        var byPaper = P.buildPanel('iwac-vis-panel iwac-vis-laicite-pol-paper',
            P.t('laicite.polarity_paper_title'),
            P.t('laicite.polarity_paper_desc', {
                min: bundle.min_newspaper_items
            }));
        root.appendChild(byPaper.panel);

        function decadeRows(d) {
            var byDecade = d.polarity_by_decade || {};
            var keys = Object.keys(byDecade).sort();
            return {
                categories: keys.map(P.decadeLabel),
                rows: keys.map(function (k) { return byDecade[k]; })
            };
        }
        function paperRows(d) {
            var top = (d.by_newspaper || []).slice(0, 20).slice().reverse();
            return {
                categories: top.map(function (item) { return item.newspaper; }),
                rows: top.map(function (item) { return item.polarity; })
            };
        }

        /**
         * Show or hide the two panels a model may have no data for, and
         * resize whatever just came back. A chart inside `display: none`
         * measures zero, so a panel that was hidden for the previous model
         * would paint into a zero box until the next window resize.
         */
        function applyVisibility(d) {
            [
                { panel: register.panel, chart: register.chart, show: hasRegister(d) },
                {
                    panel: byPaper.panel,
                    chart: byPaper.chart,
                    show: !!(d.by_newspaper || []).length
                }
            ].forEach(function (slot) {
                var reappearing = slot.show && slot.panel.hidden;
                slot.panel.hidden = !slot.show;
                if (!reappearing) return;
                var live = ns.getLiveChart && ns.getLiveChart(slot.chart);
                if (live) window.setTimeout(function () { live.resize(); }, 0);
            });
        }
        applyVisibility(data);

        /** Every chart host paired with the option builder that fills it. */
        var CHARTS = [
            { el: subj.chart, option: subjectivityOption },
            { el: register.chart, option: registerOption },
            {
                el: decades.chart,
                option: function (d) {
                    return stackedOption(decadeRows(d), { horizontal: false, floor: MIN_CELL });
                }
            },
            {
                el: byPaper.chart,
                option: function (d) {
                    return stackedOption(paperRows(d), { horizontal: true });
                }
            }
        ];

        return {
            root: root,
            mount: function () {
                CHARTS.forEach(function (c) {
                    ns.registerChart(c.el, function (el, instance) {
                        instance.setOption(c.option(dataFor(cfg.state)),
                            { notMerge: true });
                    });
                });
            },
            update: function (state) {
                if (state) cfg.state = state;
                var d = dataFor(state);
                var m = modelFor(state);

                var nextNotice = buildAiNotice(bundle, d, m);
                panel.replaceChild(nextNotice, notice);
                notice = nextNotice;
                var nextMatched = L.buildMatchedSentiment(d);
                nextMatched.open = matched.open;
                panel.replaceChild(nextMatched, matched);
                matched = nextMatched;
                var nextComparison = buildPolarityComparison(d);
                panel.replaceChild(nextComparison, comparison);
                comparison = nextComparison;

                applyVisibility(d);
                CHARTS.forEach(function (c) {
                    var live = ns.getLiveChart && ns.getLiveChart(c.el);
                    if (!live) return;
                    // `notMerge: true`: a different model can have a
                    // different set of decades and a different newspaper
                    // list, so merging would leave the previous model's
                    // categories standing beside the new ones.
                    live.setOption(c.option(d), { notMerge: true, lazyUpdate: true });
                });
            }
        };
    };

    /** The explicit "this is model output" block. */
    function buildAiNotice(bundle, data, model) {
        var box = P.el('div', 'iwac-vis-laicite-ai');
        // The words, then the EU "AI GENERATED" mark: the theme's record
        // row, and the one provenance mark across the module (issue #58).
        var head = P.el('div', 'iwac-vis-ai-head');
        head.appendChild(P.el('span', 'iwac-vis-laicite-ai-title',
            P.t('laicite.ai_title')));
        head.appendChild(P.aiMark());
        box.appendChild(head);
        box.appendChild(P.el('p', 'iwac-vis-laicite-ai-body',
            P.t('laicite.ai_note')));
        box.appendChild(P.el('p', 'iwac-vis-laicite-ai-stats',
            P.t('laicite.sentiment_coverage', {
                model: P.sentimentModelLabel(model),
                rated: P.formatNumber(data.rated || 0),
                items: P.formatNumber(bundle.items || 0),
                corpus: P.formatNumber((data.corpus || {}).rated || 0)
            })));
        Object.keys(data.property_coverage || {}).forEach(function (key) {
            box.appendChild(P.el('p', null, P.labelled(P.t('laicite.research_' + key),
                P.formatNumber(data.property_coverage[key] || 0) + '/'
                + P.formatNumber(bundle.items || 0))));
        });
        return box;
    }

    /**
     * Polarity as two proportional bands: the dossier over the whole press
     * corpus. Built in DOM rather than as a fourth chart — it is two rows of
     * six segments, it needs to be readable to a screen reader, and the Venn
     * at the top of the block already established the idiom.
     */
    function buildPolarityComparison(data) {
        // CSS references, not resolved colours: these bands are DOM, rebuilt
        // only on a model or state change, so a resolved rgb() kept the
        // previous theme's colours after a toggle (issue #57).
        var colors = C.polarityCssVars();
        var wrap = P.el('div', 'iwac-vis-laicite-polarity');
        wrap.appendChild(P.el('h5', 'iwac-vis-laicite-polarity-title',
            P.t('laicite.polarity_title')));
        wrap.appendChild(P.el('p', 'iwac-vis-panel-desc',
            P.t('laicite.polarity_desc')));

        [
            { key: 'laicite.polarity_row_dossier', dist: data.polarity || {} },
            { key: 'laicite.polarity_row_corpus',
              dist: (data.corpus || {}).polarity || {} }
        ].forEach(function (row) {
            var total = totalOf(row.dist);
            var line = P.el('div', 'iwac-vis-laicite-polarity-row');
            line.appendChild(P.el('span', 'iwac-vis-laicite-polarity-label',
                P.t(row.key)));
            var bar = P.el('div', 'iwac-vis-laicite-polarity-bar');
            bar.setAttribute('role', 'img');
            var readout = [];
            POLARITY_ORDER.forEach(function (label) {
                var n = row.dist[label] || 0;
                if (!n) return;
                var share = L.pct(n, total);
                var seg = P.el('span', 'iwac-vis-laicite-polarity-seg');
                seg.style.width = share + '%';
                seg.style.backgroundColor = colors[label];
                seg.title = P.labelled(P.t(label), P.formatNumber(n)
                    + ' (' + L.formatPercent(share) + ')');
                bar.appendChild(seg);
                readout.push(P.t(label) + ' ' + L.formatPercent(share, 0));
            });
            bar.setAttribute('aria-label', P.t(row.key) + ' — ' + readout.join(', '));
            line.appendChild(bar);
            wrap.appendChild(line);
        });

        var legend = P.el('p', 'iwac-vis-laicite-polarity-legend');
        POLARITY_ORDER.forEach(function (label) {
            var chip = P.el('span', 'iwac-vis-laicite-polarity-key');
            var dot = P.el('span', 'iwac-vis-laicite-polarity-dot');
            dot.style.backgroundColor = colors[label];
            chip.appendChild(dot);
            chip.appendChild(document.createTextNode(P.t(label)));
            legend.appendChild(chip);
        });
        wrap.appendChild(legend);
        return wrap;
    }

    /**
     * Subjectivity 1–5, dossier against corpus, as SHARES so the two
     * populations (a few hundred vs twelve thousand) sit on one axis.
     */
    function subjectivityOption(data) {
        var mine = data.subjectivity || [];
        var base = (data.corpus || {}).subjectivity || [];
        var mineTotal = mine.reduce(function (s, n) { return s + n; }, 0);
        var baseTotal = base.reduce(function (s, n) { return s + n; }, 0);
        if (!mineTotal && !baseTotal) return P.emptyChartOption();

        var palette = (ns.getPalette && ns.getPalette()) || [];
        var levels = ['1', '2', '3', '4', '5'];
        var R = ns.responsive;
        var base_ = {
            grid: C._grid({ left: 64, top: 44, bottom: 52 }),
            legend: { top: 4 },
            tooltip: {
                trigger: 'axis',
                confine: true,
                valueFormatter: function (v) { return L.formatPercent(v); }
            },
            xAxis: {
                type: 'category',
                data: levels,
                name: P.t('laicite.subjectivity_axis'),
                nameLocation: 'middle',
                nameGap: 30
            },
            yAxis: Object.assign({ type: 'value' },
                C._valueAxisName(P.t('laicite.share_percent'))),
            series: [
                {
                    name: P.t('laicite.polarity_row_dossier'),
                    type: 'bar',
                    itemStyle: { color: palette[0] },
                    data: levels.map(function (_, i) {
                        return L.pct(mine[i] || 0, mineTotal);
                    })
                },
                {
                    name: P.t('laicite.polarity_row_corpus'),
                    type: 'bar',
                    itemStyle: { color: baselineColor() },
                    data: levels.map(function (_, i) {
                        return L.pct(base[i] || 0, baseTotal);
                    })
                }
            ]
        };
        return R && R.withMedia
            ? R.withMedia(base_, R.valueChartMedia({ hasZoom: false }))
            : base_;
    }

    /* ----------------------------------------------------------------- */
    /*  Register                                                          */
    /* ----------------------------------------------------------------- */

    /** Any level with at least one scored article on either metric. */
    function hasRegister(data) {
        return (data.register || []).some(function (row) {
            var d = row.dossier || {};
            return (d.readability_n || 0) > 0 || (d.richness_n || 0) > 0;
        });
    }

    /**
     * Readability and lexical richness across the five subjectivity
     * levels, dossier against the whole press corpus.
     *
     * The subjectivity panel above establishes that the dossier is
     * bimodal — a factual register and a polemical one. It cannot say
     * whether those two registers differ in anything except the rating
     * that defined them. These are the two columns that can: Flesch
     * reading-ease and MATTR lexical richness, both precomputed upstream.
     *
     * Two y-axes because the scales are unrelated (Flesch runs roughly
     * 0–100, MATTR 0–1) — sharing one would flatten richness into a line
     * along the floor. Encoding is metric = colour, source = dash, so the
     * four series read as two pairs rather than four unrelated lines.
     *
     * The corpus reference is what makes it a finding rather than a
     * number: if readability falls with subjectivity in the press at
     * large too, then the dossier's polemical register is just what
     * polemic looks like, and only a divergence between the two lines
     * says anything about laïcité coverage specifically.
     */
    function registerOption(data) {
        var rows = data.register || [];
        if (!rows.length) return P.emptyChartOption();

        var palette = (ns.getPalette && ns.getPalette()) || [];
        var muted = baselineColor();
        var levels = rows.map(function (r) { return String(r.level); });

        function pick(source, metric) {
            return rows.map(function (r) {
                var slice = r[source] || {};
                // null, never 0: a level nobody wrote in is a gap in the
                // line, and 0 on a Flesch axis is a legible reading score.
                var value = slice[metric];
                return (value == null) ? null : value;
            });
        }
        function counts(source, metric) {
            return rows.map(function (r) {
                return ((r[source] || {})[metric + '_n']) || 0;
            });
        }

        var series = [
            { key: 'readability', source: 'dossier', axis: 0, color: palette[0],
              nameKey: 'laicite.register_read_dossier', dashed: false },
            { key: 'readability', source: 'corpus',  axis: 0, color: muted,
              nameKey: 'laicite.register_read_corpus',  dashed: true },
            { key: 'richness',    source: 'dossier', axis: 1, color: palette[1],
              nameKey: 'laicite.register_rich_dossier', dashed: false },
            { key: 'richness',    source: 'corpus',  axis: 1, color: muted,
              nameKey: 'laicite.register_rich_corpus',  dashed: true }
        ].map(function (s) {
            return {
                name: P.t(s.nameKey),
                type: 'line',
                yAxisIndex: s.axis,
                connectNulls: false,
                symbol: 'circle',
                symbolSize: 6,
                itemStyle: { color: s.color },
                lineStyle: {
                    color: s.color,
                    width: 2,
                    type: s.dashed ? 'dashed' : 'solid'
                },
                data: pick(s.source, s.key),
                // Carried through so the tooltip can put n beside every
                // mean. The end levels thin out fast — a mean over thirty
                // articles drawn like a mean over four hundred invites a
                // reading the data will not carry.
                _n: counts(s.source, s.key)
            };
        });

        var R = ns.responsive;
        var option = {
            grid: C._grid({ left: 56, right: 64, top: 56, bottom: 52 }),
            legend: { type: 'scroll', top: 4 },
            tooltip: {
                trigger: 'axis',
                confine: true,
                formatter: function (params) {
                    if (!params || !params.length) return '';
                    var lines = ['<strong>' +
                        P.escapeHtml(P.t('laicite.register_level',
                            { level: params[0].axisValue })) + '</strong>'];
                    params.forEach(function (p) {
                        var s = series[p.seriesIndex] || {};
                        var n = (s._n || [])[p.dataIndex] || 0;
                        var value = (p.value == null)
                            ? '—'
                            : P.t('laicite.register_value', {
                                value: P.formatNumber(p.value),
                                count: n
                            });
                        lines.push(p.marker + ' ' +
                            P.labelled(P.escapeHtml(p.seriesName), value));
                    });
                    return lines.join('<br>');
                }
            },
            xAxis: {
                type: 'category',
                data: levels,
                name: P.t('laicite.subjectivity_axis'),
                nameLocation: 'middle',
                nameGap: 30
            },
            yAxis: [
                { type: 'value', name: P.t('laicite.register_readability'),
                  nameLocation: 'end', nameGap: 12, scale: true },
                { type: 'value', name: P.t('laicite.register_richness'),
                  nameLocation: 'end', nameGap: 12, scale: true,
                  splitLine: { show: false } }
            ],
            series: series
        };
        return R && R.withMedia
            ? R.withMedia(option, L.phoneMedia({ grid: { left: 44, right: 48 }, yAxes: 2 }))
            : option;
    }

    /**
     * 100%-stacked polarity for a set of categories (decades or outlets).
     * Always normalised: the categories differ in size by an order of
     * magnitude and raw stacks would rank them by volume, which is the one
     * thing this chart is not about. What normalising hides, the tooltip
     * says: how many rated articles stand behind the bar. A category with
     * fewer than `opts.floor` of them is left blank, as in the arenas view;
     * one negative article out of one read as a decade 100% negative.
     */
    function stackedOption(input, opts) {
        var categories = input.categories || [];
        var rows = input.rows || [];
        if (!categories.length) return P.emptyChartOption();
        var colors = polarityColors();
        var horizontal = !!opts.horizontal;

        var totals = rows.map(totalOf);
        var floor = opts.floor || 0;
        var series = POLARITY_ORDER.map(function (label) {
            return {
                name: P.t(label),
                type: 'bar',
                stack: 'polarity',
                itemStyle: { color: colors[label] },
                emphasis: { focus: 'series' },
                data: rows.map(function (dist, i) {
                    if (totals[i] < floor) return null;
                    return L.pct((dist || {})[label] || 0, totals[i]);
                })
            };
        });

        var valueAxis = {
            type: 'value',
            max: 100,
            axisLabel: C._percentAxisLabel()
        };
        // Outlet names are capped, as the shared horizontal bars cap
        // theirs; the grid contains its labels, so the 140px gutter this
        // used to carry was blank space beside them.
        var catAxis = horizontal
            ? { type: 'category', data: categories,
                axisLabel: { width: 140, overflow: 'truncate' } }
            : { type: 'category', data: categories };
        var R = ns.responsive;
        var base = {
            grid: C._grid({ left: horizontal ? 8 : 56, top: 44, bottom: 44 }),
            legend: { type: 'scroll', top: 4 },
            tooltip: {
                trigger: 'axis',
                confine: true,
                axisPointer: { type: 'shadow' },
                formatter: function (params) {
                    if (!params || !params.length) return '';
                    var i = params[0].dataIndex;
                    var lines = ['<strong>' + P.escapeHtml(categories[i]) + '</strong>'];
                    params.forEach(function (p) {
                        if (p.value) {
                            lines.push(p.marker + ' ' + P.labelled(
                                P.escapeHtml(p.seriesName), L.formatPercent(p.value)));
                        }
                    });
                    lines.push(P.escapeHtml(P.t(totals[i] < floor
                        ? 'laicite.sentiment_too_few' : 'laicite.sentiment_n', { count: totals[i] })));
                    return lines.join('<br>');
                }
            },
            xAxis: horizontal ? valueAxis : catAxis,
            yAxis: horizontal ? catAxis : valueAxis,
            series: series
        };
        if (!R || !R.withMedia) return base;
        return R.withMedia(base, horizontal
            ? R.labelMedia({ smWidth: 110 })
            : R.valueChartMedia({ hasZoom: false }));
    }
})();
