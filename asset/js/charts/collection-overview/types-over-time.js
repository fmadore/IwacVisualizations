/**
 * IWAC Visualizations — Collection Overview: Items-by-type-over-time panel
 *
 * Stacked bar of items per year, broken down by item type. Faceted by
 * country via a <select> (7 options: "All countries" + 6).
 */
(function () {
    'use strict';

    var ns = window.IWACVis = window.IWACVis || {};
    var P = ns.panels;
    var C = ns.chartOptions;
    if (!P || !C || !P.buildFacetButtons) {
        console.warn('IWACVis.collection-overview/types-over-time: missing dependencies');
        return;
    }

    var ALL_KEY = '__all__';

    function render(panelEl, data, ctx) {
        var tot = data && data.types_over_time;
        if (!tot || !tot.years || tot.years.length === 0) {
            panelEl.chart.appendChild(P.buildEmptyState());
            return;
        }

        var state = { country: ALL_KEY };

        // Build country sub-facet list with "All countries" first
        var countries = Object.keys(tot.series_by_country || {}).sort();
        var subFacets = {};
        subFacets[ALL_KEY] = P.t('All countries');
        countries.forEach(function (c) { subFacets[c] = c; });

        var ctrl = null;
        var facetBar = P.buildFacetButtons({
            facets: [
                {
                    key: 'country',
                    label: P.t('Country'),
                    subFacets: subFacets,
                    renderAs: 'select'
                }
            ],
            activeKey: 'country',
            onChange: function (evt) {
                state.country = evt.subFacet || ALL_KEY;
                if (ctrl) ctrl.rerender();
                if (link) link.publish(state.country === ALL_KEY ? null : state.country);
            }
        });
        panelEl.panel.insertBefore(facetBar.root, panelEl.chart);

        // One country for the whole block (S4).
        var link = P.linkFacet({
            store: ctx && ctx.linked,
            read: function () { return state.country === ALL_KEY ? null : state.country; },
            apply: function (country) {
                facetBar.setActive('country', country || ALL_KEY);
            }
        });

        function currentSeries() {
            if (state.country === ALL_KEY) return tot.series_global || {};
            return (tot.series_by_country || {})[state.country] || {};
        }

        ctrl = P.buildFacetedChart(panelEl, {
            getData: currentSeries,
            hasData: function () { return tot.years && tot.years.length > 0; },
            buildOption: function (series) {
                // Every year between the first and the last, empty ones at 0.
                var byYear = P.fillYears(tot.years, series);
                return C.stackedBar({
                    categories: byYear.periods,
                    stackKeys: tot.types || [],
                    series: byYear.columns
                }, {
                    categoryName: P.t('Year'),
                    valueName: P.t('Count'),
                    labelFor: function (k) { return P.t('item_type_' + k); },
                    // Item type is a category with a published colour — the
                    // theme's --type-* map, the one the badge dots and
                    // IwacSearch's result chips already read. Left to ECharts'
                    // default cycling this stack started at palette slot 0, so
                    // the six colours the panel above spends on COUNTRIES were
                    // re-spent here on CONTENT TYPES, one panel apart.
                    colors: C.typeColors()
                });
            }
        });
    }

    ns.collectionOverview = ns.collectionOverview || {};
    ns.collectionOverview.typesOverTime = { render: render };
})();
