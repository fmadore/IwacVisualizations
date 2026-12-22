/**
 * IWAC Visualizations — Press Language block (controller)
 *
 * Corpus-level lexical metrics of the IWAC `articles` subset, computed
 * from the OCR text by the dataset pipeline: readability (Flesch
 * reading-ease, French adaptation — higher = easier to read), lexical
 * richness (MATTR — moving-average type-token ratio over a 50-word
 * window; higher = more varied vocabulary) and words per article. Loads
 * a single precomputed JSON bundle from
 * `asset/data/lexical-metrics.json` (built by
 * `scripts/generate_lexical_metrics.py`) and renders all panels from
 * it.
 *
 * Panels (in render order):
 *   1. Summary cards — article count + corpus means
 *   2. "Period covered" subtitle
 *   3. Readability over time — single-series line (wide)
 *   4. Lexical richness over time — single-series line
 *   5. Article length over time — single-series line
 *   6. Newspapers by readability — horizontal bar (top 15)
 *   7. Newspapers by lexical richness — horizontal bar (top 15)
 *
 * Load order: after shared/panels.js + shared/chart-options*.js.
 */
(function () {
    'use strict';

    var ns = window.IWACVis;
    if (!ns || !ns.panels || !ns.chartOptions) {
        console.warn('IWACVis lexical metrics: missing panels or chartOptions — check script load order');
        return;
    }
    var P = ns.panels;
    var C = ns.chartOptions;

    // Ranking bars stay legible at the shared panel height with 15 rows.
    var TOP_N_NEWSPAPERS = 15;

    // A year's mean is drawn only when at least this many articles were
    // published that year (issue #56): 1961-1969 hold one to four articles
    // each, and a mean of one text plotted on the same line as a mean of
    // several hundred reads as the same kind of evidence. The bundle may
    // name its own floor (`metadata.minArticlesPerYear`); 5 is the Sentiment
    // Atlas's fallback minimum, so the two blocks mask alike.
    var MIN_ARTICLES_PER_YEAR = 5;

    /* ----------------------------------------------------------------- */
    /*  Shared single-series trend line option                            */
    /* ----------------------------------------------------------------- */

    /**
     * No shared multi-purpose line builder exists in chart-options-*,
     * so the three trend panels share this small inline helper. Colors
     * and fonts come from the registered IWAC ECharts theme — no
     * literals here.
     *
     * Straight segments with gaps, not a spline (issue #56): the means are
     * yearly and uneven in weight, and `smooth: true` drew curvature
     * between them that no year has. A year under `opts.min` articles is a
     * gap; its tooltip says how few, and the table keeps its mean.
     *
     * @param {Object} byYear  {years, count, <metric>} aligned arrays
     * @param {string} metricKey
     * @param {Object} opts {metricLabel, valueName, min}
     */
    function trendLineOption(byYear, metricKey, opts) {
        // The bundle lists the years that hold an article; the axis carries
        // every year between them, an absent one as a gap.
        var counted = P.fillYears(byYear.years || [], [byYear.count || []]);
        var years = counted.periods;
        var counts = counted.columns[0];
        var values = P.fillYears(byYear.years || [], [byYear[metricKey] || []], null).columns[0];
        var min = opts.min || MIN_ARTICLES_PER_YEAR;
        var dataZoom = C._dataZoom(years.length);
        var useZoom = dataZoom.length > 0;

        return {
            grid: C._grid({ left: 56, bottom: useZoom ? 64 : 40 }),
            tooltip: {
                trigger: 'axis',
                formatter: function (params) {
                    var p = params && params[0];
                    if (!p) return '';
                    var i = p.dataIndex;
                    var lines = ['<strong>' + P.escapeHtml(p.axisValue) + '</strong>'];
                    if (p.value == null && values[i] != null) {
                        lines.push(P.t('lexical.too_few', { count: counts[i] || 0, min: min }));
                    } else {
                        lines.push(P.labelled(opts.metricLabel,
                            p.value == null ? '—' : P.formatNumber(p.value)));
                        if (counts[i] != null) {
                            lines.push(P.labelled(P.t('Articles'), P.formatNumber(counts[i])));
                        }
                    }
                    return lines.join('<br>');
                }
            },
            xAxis: {
                type: 'category',
                data: years,
                name: P.t('Year'),
                nameLocation: 'middle',
                nameGap: useZoom ? 34 : 26
            },
            // scale:true — readability means hover around 40-60, richness
            // around 0.4-0.6; anchoring at zero would flatten the trend.
            yAxis: Object.assign(
                { type: 'value', scale: true },
                C._valueAxisName(opts.valueName)
            ),
            dataZoom: dataZoom,
            series: [{
                type: 'line',
                smooth: false,
                connectNulls: false,
                symbol: 'circle',
                symbolSize: 4,
                lineStyle: { width: 2 },
                data: C.maskThinPoints(values, counts, min)
            }],
            // Every year, masked or not, with its count: the gap is how the
            // line is drawn, not a fact the table should hide.
            iwacRows: function () {
                return {
                    columns: [
                        { label: P.t('Year'), numeric: false },
                        { label: opts.metricLabel, numeric: true },
                        { label: P.t('Articles'), numeric: true }
                    ],
                    rows: years.map(function (y, i) {
                        return [String(y), values[i] == null ? '' : values[i], counts[i] || 0];
                    })
                };
            }
        };
    }

    /** Top-N newspapers by a mean metric, descending, nulls dropped. */
    function rankNewspapers(newspapers, metricKey) {
        return (newspapers || [])
            .filter(function (e) { return e && e[metricKey] != null; })
            .sort(function (a, b) { return b[metricKey] - a[metricKey]; })
            .slice(0, TOP_N_NEWSPAPERS);
    }

    /* ----------------------------------------------------------------- */
    /*  Layout composition                                                */
    /* ----------------------------------------------------------------- */

    function buildLayout(container, summary) {
        container.innerHTML = '';
        var root = P.el('div', 'iwac-vis-overview-root');
        container.appendChild(root);

        root.appendChild(P.buildSummaryCards([
            { value: summary.articles,         labelKey: 'Articles' },
            { value: summary.readability_mean, labelKey: 'lexical.mean_readability' },
            { value: summary.richness_mean,    labelKey: 'lexical.mean_richness' },
            { value: summary.words_mean,       labelKey: 'lexical.mean_words' }
        ]));

        var subtitle = P.buildPeriodSubtitle(summary.year_min, summary.year_max);
        if (subtitle) root.appendChild(subtitle);

        var grid = P.buildChartsGrid();
        root.appendChild(grid);

        return { root: root, grid: grid };
    }

    /* ----------------------------------------------------------------- */
    /*  Main controller                                                   */
    /* ----------------------------------------------------------------- */

    function render(container, data) {
        if (!data || !data.summary || !data.summary.articles) {
            container.innerHTML = '';
            container.appendChild(P.buildEmptyState());
            return;
        }

        var h = buildLayout(container, data.summary);
        var byYear = data.by_year || { years: [] };
        var minArticles = (data.metadata && data.metadata.minArticlesPerNewspaper) || 50;
        var minPerYear = (data.metadata && data.metadata.minArticlesPerYear) || MIN_ARTICLES_PER_YEAR;
        var rankParams = { min: minArticles, top: TOP_N_NEWSPAPERS };

        // 1-3. The three trend lines.
        var trends = [
            {
                metric: 'readability',
                cls: 'iwac-vis-panel iwac-vis-panel--wide',
                title: 'lexical.readability_title',
                desc: 'lexical.readability_desc',
                labelKey: 'lexical.mean_readability',
                valueName: P.t('lexical.axis_readability')
            },
            {
                metric: 'richness',
                cls: 'iwac-vis-panel',
                title: 'lexical.richness_title',
                desc: 'lexical.richness_desc',
                labelKey: 'lexical.mean_richness',
                valueName: P.t('lexical.axis_richness')
            },
            {
                metric: 'words',
                cls: 'iwac-vis-panel',
                title: 'lexical.words_title',
                desc: 'lexical.words_desc',
                labelKey: 'lexical.mean_words',
                valueName: P.t('Words')
            }
        ];
        // No title of its own on the page, so its panels sit at <h2> (as Collection
        // Overview's do): an <h4> under the page's <h1> skips two levels.
        var PANEL = { heading: 'h2' };
        trends.forEach(function (def) {
            var panel = P.buildPanel(def.cls, P.t(def.title),
                P.t(def.desc) + ' ' + P.t('lexical.gap_note', { min: minPerYear }), PANEL);
            h.grid.appendChild(panel.panel);
            if (!byYear.years || !byYear.years.length) {
                panel.chart.appendChild(
                    P.buildEmptyState());
                return;
            }
            ns.registerChart(panel.chart, function (el, chart) {
                chart.setOption(trendLineOption(byYear, def.metric, {
                    metricLabel: P.t(def.labelKey),
                    valueName: def.valueName,
                    min: minPerYear
                }));
            });
        });

        // 4-5. Newspaper rankings.
        var rankings = [
            {
                metric: 'readability',
                title: 'lexical.np_read_title',
                desc: 'lexical.np_read_desc'
            },
            {
                metric: 'richness',
                title: 'lexical.np_rich_title',
                desc: 'lexical.np_rich_desc'
            }
        ];
        rankings.forEach(function (def) {
            var entries = rankNewspapers(data.newspapers, def.metric);
            if (!entries.length) return;
            var panel = P.buildPanel('iwac-vis-panel',
                P.t(def.title), P.t(def.desc, rankParams), PANEL);
            h.grid.appendChild(panel.panel);
            ns.registerChart(panel.chart, function (el, chart) {
                chart.setOption(C.horizontalBar(entries, {
                    nameKey: 'name',
                    valueKey: def.metric,
                    filterUnknown: false
                }));
            });
        });
    }

    // The option builder, for tests/js (the block itself boots below).
    ns.lexicalMetrics = { trendLineOption: trendLineOption };

    P.bootBlock({
        selector:       '.iwac-vis-lexical-metrics',
        warnLabel:      'IWACVis lexical metrics',
        requireECharts: true,
        dataFile:       'lexical-metrics.json',
        render:         render
    });
})();
