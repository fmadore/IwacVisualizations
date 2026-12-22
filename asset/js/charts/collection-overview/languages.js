/**
 * IWAC Visualizations — Collection Overview: Languages panel
 *
 * Faceted language distribution, as log-scaled bars. Facets:
 *   - Global
 *   - By type (sub-buttons: article, publication, document, audiovisual, reference)
 *   - By country (sub-select: 6 countries)
 *
 * Reads the new `data.languages` structure: { global, by_type, by_country }.
 */
(function () {
    'use strict';

    var ns = window.IWACVis = window.IWACVis || {};
    var P = ns.panels;
    var C = ns.chartOptions;
    if (!P || !C || !P.buildFacetButtons) {
        console.warn('IWACVis.collection-overview/languages: missing dependencies');
        return;
    }

    function render(panelEl, data, ctx) {
        var langs = (data && data.languages) || {};
        var hasAnyData =
            (langs.global && langs.global.length) ||
            (langs.by_type && Object.keys(langs.by_type).length) ||
            (langs.by_country && Object.keys(langs.by_country).length);

        if (!hasAnyData) {
            panelEl.chart.appendChild(P.buildEmptyState());
            return;
        }

        var state = { facet: 'global', subFacet: null };

        var typeKeys = Object.keys(langs.by_type || {});
        var typeSubFacets = typeKeys.reduce(function (acc, k) {
            acc[k] = P.t('item_type_' + k);
            return acc;
        }, {});

        var countryKeys = Object.keys(langs.by_country || {}).sort();
        var countrySubFacets = countryKeys.reduce(function (acc, c) {
            acc[c] = c;
            return acc;
        }, {});

        var ctrl = null;
        var facetBar = P.buildFacetButtons({
            facets: [
                { key: 'global',     label: P.t('Global') },
                {
                    key: 'by_type',
                    label: P.t('By type'),
                    subFacets: typeSubFacets,
                    renderAs: 'buttons'
                },
                {
                    key: 'by_country',
                    label: P.t('By country'),
                    subFacets: countrySubFacets,
                    renderAs: 'select'
                }
            ],
            activeKey: 'global',
            onChange: function (evt) {
                state.facet = evt.facet;
                state.subFacet = evt.subFacet || null;
                if (ctrl) ctrl.rerender();
                if (link) {
                    link.publish(state.facet === 'by_country' ? state.subFacet : null);
                }
            }
        });
        panelEl.panel.insertBefore(facetBar.root, panelEl.chart);

        // One country for the whole block (S4). This panel's country facet is
        // one of three modes, so adopting a country means switching to it —
        // and clearing means going back to Global rather than to a blank
        // country picker.
        var link = P.linkFacet({
            store: ctx && ctx.linked,
            read: function () {
                return state.facet === 'by_country' ? (state.subFacet || null) : null;
            },
            apply: function (country) {
                if (country && countrySubFacets[country] !== undefined) {
                    facetBar.setActive('by_country', country);
                } else if (!country && state.facet === 'by_country') {
                    facetBar.setActive('global');
                }
            }
        });

        function currentEntries() {
            var entries = [];
            if (state.facet === 'global')     entries = langs.global;
            if (state.facet === 'by_type')    entries = (langs.by_type || {})[state.subFacet];
            if (state.facet === 'by_country') entries = (langs.by_country || {})[state.subFacet];
            // The catalogue names languages in French on both sites.
            return (entries || []).slice(0, 10).map(function (entry) {
                return { name: P.translateKeyed('lang_', entry.name), count: entry.count };
            });
        }

        ctrl = P.buildFacetedChart(panelEl, {
            getData: currentEntries,
            hasData: function (entries) { return entries.length > 0; },
            buildOption: function (entries) {
                // Log-scaled horizontal bar instead of a donut: French is
                // ~97% of the corpus, so a pie buries the other 8 languages
                // as unreadable slivers. A log bar keeps every language a
                // legible, labelled row while French still clearly leads.
                return C.horizontalBar(entries, {
                    nameKey: 'name',
                    valueKey: 'count',
                    filterUnknown: false,
                    log: true
                });
            }
        });

        // Make the log scale explicit so the minor languages aren't misread
        // as comparable to French in absolute terms.
        panelEl.panel.appendChild(
            P.el('p', 'iwac-vis-muted iwac-vis-lang-note', P.t('Logarithmic scale'))
        );
    }

    ns.collectionOverview = ns.collectionOverview || {};
    ns.collectionOverview.languages = { render: render };
})();
