/**
 * IWAC Visualizations — Press Bylines page block (orchestrator)
 *
 * Who signed the West African press. Loads a single precomputed bundle
 * from `asset/data/press-bylines.json` (built by
 * `scripts/generate_press_bylines.py` — byline coverage verified at
 * ~79 % of the articles subset) and renders:
 *
 *   - summary cards — signed articles, share signed, distinct bylines,
 *     prolific bylines
 *   - "Signed articles over time" — the share of each year's articles
 *     carrying a byline (the remainder ran unsigned)
 *   - "Most prolific bylines" — top-N bar; journalists AND press
 *     agencies. Bars click through to the byline's Personnes authority
 *     record where the generator resolved one (24 of the top 25 do);
 *     the tooltip carries active span, newspapers and frequent subjects.
 *
 * Load order: after shared/panels.js + shared/chart-options*.js.
 */
(function () {
    'use strict';

    var ns = window.IWACVis;
    if (!ns || !ns.panels || !ns.chartOptions) {
        console.warn('IWACVis press bylines: missing panels or chartOptions — check script load order');
        return;
    }
    var P = ns.panels;
    var C = ns.chartOptions;

    if (ns.addTranslations) {
        ns.addTranslations('en', {
            'bylines.card_signed':    'Signed articles',
            'bylines.card_pct':       'Share of all articles (%)',
            'bylines.card_unique':    'Distinct bylines',
            'bylines.card_prolific':  'Bylines with 10+ articles',
            'bylines.trend_title':    'Signed articles over time',
            'bylines.trend_desc':     'Share of each year’s collected articles with a recorded byline: the name of a journalist or press agency credited with the text. Other articles have no byline recorded; they may have appeared unsigned or have incomplete catalogue records.',
            'bylines.gap_note':       'A year with fewer than {min} articles is left as a gap.',
            'bylines.trend_axis':     'Signed share (%)',
            'bylines.trend_tip':      '{signed} of {total} articles signed',
            'bylines.top_title':      'Most prolific bylines',
            'bylines.top_desc':       'The {n} bylines recorded on the most articles in the collection, including journalists and press agencies. This ranking reflects collected and catalogued material, not total career output. Click a bar to open the corresponding index record where available.',
            'bylines.active':         'Recorded here: {first}–{last}',
            'bylines.papers':         'Newspapers',
            'bylines.topics':         'Frequent subjects'
        });
        ns.addTranslations('fr', {
            'bylines.card_signed':    'Articles signés',
            'bylines.card_pct':       'Part de tous les articles (%)',
            'bylines.card_unique':    'Signatures distinctes',
            'bylines.card_prolific':  'Signatures avec 10 articles ou plus',
            'bylines.trend_title':    'Articles signés au fil du temps',
            'bylines.trend_desc':     'Part des articles collectés pour chaque année dont la notice indique une signature, c’est-à-dire le nom du journaliste ou de l’agence crédité du texte. Les autres articles n’ont pas de signature enregistrée\u202f; ils peuvent être parus sans signature ou avoir une notice incomplète.',
            'bylines.gap_note':       'Une année comptant moins de {min} articles reste vide.',
            'bylines.trend_axis':     'Part signée (%)',
            'bylines.trend_tip':      '{signed} articles signés sur {total}',
            'bylines.top_title':      'Signatures les plus prolifiques',
            'bylines.top_desc':       'Les {n} signatures enregistrées sur le plus grand nombre d’articles de la collection, journalistes et agences de presse compris. Ce classement reflète les documents collectés et catalogués, sans mesurer toute la production d’une carrière. Cliquez sur une barre pour ouvrir la notice d’index correspondante, lorsqu’elle existe.',
            'bylines.active':         'Présence dans la collection\u00a0: {first}–{last}',
            'bylines.papers':         'Journaux',
            'bylines.topics':         'Sujets fréquents'
        });
    }

    /* ----------------------------------------------------------------- */
    /*  Signed-share trend                                                */
    /* ----------------------------------------------------------------- */

    // A share of two articles is 0, 50 or 100: under this many articles a year
    // is a gap, as in Press Language and the Sentiment Atlas (issue #56). The
    // tooltip still gives its counts.
    var MIN_ARTICLES_PER_YEAR = 5;

    function trendOption(byYear) {
        var filled = P.fillYears(byYear.years || [], [byYear.total || [], byYear.signed || []]);
        var years = filled.periods;
        var total = filled.columns[0];
        var signed = filled.columns[1];
        var pct = C.maskThinPoints(years.map(function (_, i) {
            return total[i] ? Math.round(1000 * (signed[i] || 0) / total[i]) / 10 : null;
        }), total, MIN_ARTICLES_PER_YEAR);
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
                    return C.itemTooltip(p.axisValue, [
                        (p.value == null ? '—' : P.formatPercent(p.value, 1)),
                        P.t('bylines.trend_tip', {
                            signed: P.formatNumber(signed[i] || 0),
                            total: P.formatNumber(total[i] || 0)
                        })
                    ]);
                }
            },
            xAxis: { type: 'category', data: years, name: P.t('Year') },
            yAxis: {
                type: 'value',
                min: 0,
                max: 100,
                name: P.t('bylines.trend_axis'),
                axisLabel: C._percentAxisLabel()
            },
            dataZoom: dataZoom,
            series: [{
                type: 'line',
                data: pct,
                symbolSize: 5,
                connectNulls: false
            }]
        };
    }

    function renderTrend(panel, byYear) {
        ns.registerChart(panel.chart, function (el, chart) {
            chart.setOption(trendOption(byYear), true);
        });
    }
    ns.pressBylines = { trendOption: trendOption };

    /* ----------------------------------------------------------------- */
    /*  Most prolific bylines                                             */
    /* ----------------------------------------------------------------- */

    function renderTop(panel, rows, ctx) {
        var instance = ns.registerChart(panel.chart, function (el, chart) {
            // Through `tooltipFormatter`, never `option.tooltip = …`: the
            // return is R.withMedia's `{baseOption, media}` wrapper, where a
            // top-level tooltip is dropped (issue #50). `clickable`: the bars
            // navigate to the byline's record, so they show a pointer.
            var option = C.horizontalBar(rows, {
                clickable: true,
                tooltipFormatter: function (p) {
                    var row = p && rows[p.dataIndex];
                    if (!row) return '';
                    var lines = ['<strong>' + P.escapeHtml(row.name) + '</strong>'];
                    lines.push(P.labelled(P.t('Articles'), P.formatNumber(row.count)));
                    if (row.first && row.last) {
                        lines.push(P.t('bylines.active', { first: row.first, last: row.last }));
                    }
                    if (row.newspapers && row.newspapers.length) {
                        lines.push(P.labelled(P.t('bylines.papers'),
                            P.escapeHtml(row.newspapers.join(', '))));
                    }
                    if (row.subjects && row.subjects.length) {
                        lines.push(P.labelled(P.t('bylines.topics'),
                            P.escapeHtml(row.subjects.join(', '))));
                    }
                    return lines.join('<br>');
                }
            });
            chart.setOption(option, true);
        });
        P.navigateOnClick(instance, ctx.siteBase, function (p) {
            var row = rows[p.dataIndex];
            return row && row.o_id ? row.o_id : null;
        });
    }

    /* ----------------------------------------------------------------- */
    /*  Layout + bootstrap                                                */
    /* ----------------------------------------------------------------- */

    function buildLayout(container, data, ctx) {
        container.innerHTML = '';
        var root = P.el('div', 'iwac-vis-overview-root');
        container.appendChild(root);

        var s = data.summary || {};
        root.appendChild(P.buildSummaryCards([
            { value: s.signed,     labelKey: 'bylines.card_signed' },
            { value: s.pct_signed, labelKey: 'bylines.card_pct' },
            { value: s.unique,     labelKey: 'bylines.card_unique' },
            { value: s.prolific,   labelKey: 'bylines.card_prolific' }
        ]));

        var grid = P.buildChartsGrid();
        root.appendChild(grid);

        // No title of its own on the page, so its panels sit at <h2> (as Collection
        // Overview's do): an <h4> under the page's <h1> skips two levels.
        var PANEL = { heading: 'h2' };
        var trendPanel = P.buildPanel(
            'iwac-vis-panel iwac-vis-panel--wide',
            P.t('bylines.trend_title'),
            P.t('bylines.trend_desc') + ' ' + P.t('bylines.gap_note', { min: MIN_ARTICLES_PER_YEAR }), PANEL);
        grid.appendChild(trendPanel.panel);

        var top = data.top || [];
        var topPanel = P.buildPanel(
            'iwac-vis-panel iwac-vis-panel--wide iwac-vis-bylines-top',
            P.t('bylines.top_title'), P.t('bylines.top_desc', { n: top.length }), PANEL);
        grid.appendChild(topPanel.panel);

        renderTrend(trendPanel, data.by_year || {});
        renderTop(topPanel, top, ctx);
    }

    P.bootBlock({
        selector:       '.iwac-vis-press-bylines',
        warnLabel:      'IWACVis press bylines',
        requireECharts: false,
        dataFile:       'press-bylines.json',
        render:         buildLayout
    });
})();
