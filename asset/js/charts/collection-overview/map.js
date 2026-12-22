/**
 * IWAC Visualizations — Collection Overview: World map panel
 *
 * Lazy-loaded MapLibre map with two views, switched by a segmented facet:
 *   - Places — circle bubbles per index "Lieux" place, sized by mention
 *     frequency (click → popup, hover → highlight).
 *   - By country — a 6-country choropleth fill from `country_counts`, with
 *     a Type sub-facet (All / News article / Islamic periodical / …) that
 *     re-fills by item type, plus a hover read-out of country + count.
 *
 * The Type filter lives only under "By country" because that is the only
 * data with a per-type breakdown; the place bubbles carry a single total.
 *
 * Falls back to a "map unavailable" message if MapLibre never loads.
 */
(function () {
    'use strict';

    var ns = window.IWACVis = window.IWACVis || {};
    var P = ns.panels;
    if (!P || !P.buildFacetButtons || !P.buildMapPopup) {
        console.warn('IWACVis.collection-overview/map: missing dependencies');
        return;
    }

    var ALL_KEY = '__all__';

    function render(panelEl, data, ctx) {
        var basePath = ctx && ctx.basePath ? ctx.basePath : '';
        var dataUrl = basePath + '/files/iwac-visualizations/collection-map.json';

        panelEl.chart.appendChild(P.buildLoadingState());

        // The library and the data are fetched in parallel, and BOTH are
        // waited for here rather than up front: MapLibre is an ES module the
        // page loader imports alongside the classic chain, so at render() time
        // the global may legitimately not exist yet. Testing `typeof
        // maplibregl` here, as this did, is what forced the loader to hold the
        // whole orchestrator back until the import settled.
        P.lazyInit(panelEl.panel, function () {
            Promise.all([P.whenMaplibre(), P.fetchJSON(dataUrl)])
                .then(function (results) {
                    panelEl.chart.innerHTML = '';
                    build(panelEl, results[1], basePath);
                })
                .catch(function (err) {
                    console.error('IWACVis map:', err);
                    panelEl.chart.innerHTML = '';
                    panelEl.chart.appendChild(
                        /MapLibre/.test(String(err && err.message))
                            ? P.buildErrorState('Map library unavailable')
                            : P.buildFetchErrorState(err)
                    );
                });
        });
    }

    // Map raw country spellings to their accented/unaccented twin so the
    // choropleth count keys match the polygon GeoJSON's `name` whichever
    // variant it carries. (Burkina Faso / Niger / Nigeria / Togo need no
    // alias.) The non-accent forms come straight from the dataset's raw
    // `country` field; the polygon layer uses the canonical IWAC names.
    var COUNTRY_ALIASES = {
        'Benin': 'Bénin', 'Bénin': 'Benin',
        "Cote d'Ivoire": "Côte d'Ivoire", "Côte d'Ivoire": "Cote d'Ivoire",
        'Senegal': 'Sénégal', 'Sénégal': 'Senegal'
    };
    function withAliases(counts) {
        Object.keys(counts).forEach(function (k) {
            var alias = COUNTRY_ALIASES[k];
            if (alias && counts[alias] == null) counts[alias] = counts[k];
        });
        return counts;
    }

    function build(panelEl, mapData, basePath) {
        var locations = mapData.locations || [];
        var countryData = mapData.country_counts || {};
        var TYPE_KEYS = ['article', 'publication', 'document', 'audiovisual', 'reference', 'image'];

        // Per-country counts for the choropleth fill. ALL_KEY uses each
        // country's grand total; a specific type reads from its by_type
        // breakdown. This is the ONLY data with a type dimension — the
        // place bubbles below carry a single total with no type split.
        var choropleth = null;
        function countryCountsFor(type) {
            var out = {};
            Object.keys(countryData).forEach(function (c) {
                var rec = countryData[c] || {};
                var v = (type === ALL_KEY)
                    ? (rec.total || 0)
                    : ((rec.by_type && rec.by_type[type]) || 0);
                if (v > 0) out[c] = v;
            });
            return withAliases(out);
        }

        // View facet: Places (point bubbles) ↔ By country (choropleth fill).
        // The Type sub-buttons hang off "By country" — they re-fill the
        // choropleth by item type. They are deliberately NOT offered for the
        // Places view: the bubble layer has no per-place type split, so a
        // type filter there was a no-op (the bug the user reported). The
        // built-in choropleth toggle button is hidden; this control drives
        // the mode instead.
        var typeSub = {};
        typeSub[ALL_KEY] = P.t('All types');
        TYPE_KEYS.forEach(function (k) { typeSub[k] = P.t('item_type_' + k); });

        var view = { facet: 'places', type: ALL_KEY };
        var facetBar = P.buildFacetButtons({
            facets: [
                { key: 'places', label: P.t('Places') },
                { key: 'countries', label: P.t('By country'), subFacets: typeSub, renderAs: 'buttons' }
            ],
            activeKey: 'places',
            onChange: function (evt) {
                view.facet = evt.facet;
                view.type = evt.subFacet || ALL_KEY;
                if (P.panelRowsChanged) P.panelRowsChanged(panelEl.panel);
                if (!choropleth) return;
                if (evt.facet === 'countries') {
                    choropleth.updateCounts(countryCountsFor(view.type));
                    choropleth.setMode('choropleth');
                } else {
                    choropleth.setMode('bubbles');
                }
            }
        });
        panelEl.panel.insertBefore(facetBar.root, panelEl.chart);

        // What the map shows, as rows: the places with their counts, or —
        // under "By country" — the per-country counts for the chosen type.
        // The toolbar's table and CSV read this; it is also the only route
        // to the map's data that needs no pointer.
        if (P.setPanelRows) {
            P.setPanelRows(panelEl.panel, function () {
                if (view.facet === 'countries') {
                    // Straight from country_counts, not from the fill's
                    // counts: withAliases() adds a twin spelling of each
                    // name for the polygon join, and a table lists a
                    // country once.
                    var counts = {};
                    Object.keys(countryData).forEach(function (c) {
                        var rec = countryData[c] || {};
                        var v = view.type === ALL_KEY
                            ? (rec.total || 0)
                            : ((rec.by_type && rec.by_type[view.type]) || 0);
                        if (v > 0) counts[c] = v;
                    });
                    var names = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });
                    return names.length ? {
                        columns: [{ label: P.t('Country'), numeric: false }, { label: P.t('Items'), numeric: true }],
                        rows: names.map(function (c) { return [c, counts[c]]; })
                    } : null;
                }
                var ranked = locations.slice().sort(function (a, b) { return (b.count || 0) - (a.count || 0); });
                return ranked.length ? {
                    columns: [
                        { label: P.t('Place'), numeric: false },
                        { label: P.t('Country'), numeric: false },
                        { label: P.t('Mentions'), numeric: true }
                    ],
                    rows: ranked.map(function (l) { return [l.name, l.country || '', l.count || 0]; })
                } : null;
            });
        }

        var mapContainer = P.el('div', 'iwac-vis-map');
        panelEl.chart.appendChild(mapContainer);

        // Pre-compute bubble features + max count once. The max drives the
        // radius interpolation and must stay stable across theme swaps
        // (onStyleReady runs multiple times).
        var featureResult = P.buildCountFeatures(locations, {
            toProps: function (loc) {
                return {
                    name: loc.name,
                    country: loc.country || '',
                    count: loc.count
                };
            }
        });
        var maxCount = featureResult.max;

        function onStyleReady(map) {
            // Custom sources + layers get wiped by every setStyle call,
            // so we re-add them on every style.load. Guard with getSource
            // in case the callback fires twice for the same load.
            // `generateId: true` gives MapLibre a stable feature identity
            // to key feature-state on, which powers the hover highlight.
            if (!map.getSource('locations')) {
                map.addSource('locations', {
                    type: 'geojson',
                    data: featureResult.collection,
                    generateId: true
                });
            }
            // (A 205 KB `countries` GeoJSON source used to be added here and
            // parsed by the worker on every style load. No layer ever drew
            // it — the choropleth helper loads its own 6-country file.)
            if (!map.getLayer('location-circles')) {
                // Shared bubble vocabulary (maplibre.js): sqrt radius, the
                // feature-state hover lift, big bubbles drawn first.
                map.addLayer(P.bubbleLayer({
                    id: 'location-circles',
                    source: 'locations',
                    radius: P.countRadius('count', maxCount, 3, 28),
                    sortKey: 'count'
                }));
            }
        }

        // Map-level handlers attached ONCE per map instance (not inside
        // onStyleReady). Layer-filtered handlers installed inside
        // onStyleReady would stack on every theme swap because MapLibre
        // persists filtered handlers across setStyle calls.
        var map = P.createIwacMap(mapContainer, {
            center: P.WEST_AFRICA_VIEW.center,
            zoom: P.WEST_AFRICA_VIEW.zoom,
            // Names both views: the map opens on the places the items mention.
            title: P.t('collection.map_name'),
            onStyleReady: onStyleReady
        });

        if (map) {
            P.attachMapClickPopup(map, {
                layers: 'location-circles',
                content: function (f) {
                    var subtitle = [];
                    if (f.properties.country) subtitle.push(f.properties.country);
                    subtitle.push(P.t('mentions_count', {
                        count: Number(f.properties.count)
                    }));
                    return { title: f.properties.name, subtitleLines: subtitle };
                }
            });
            P.attachFeatureStateHover(map, {
                layer: 'location-circles',
                source: 'locations'
            });

            // Choropleth driven by the view facet above (its built-in
            // toggle button is hidden via hideDefaultControl). Starts in
            // bubbles mode filled with each country's grand total; the
            // "By country" facet switches it on and the Type sub-buttons
            // re-fill it by item type via choropleth.updateCounts(). The
            // per-country breakdown comes from country_counts (the place
            // bubbles have no type dimension). hoverInfo shows the country
            // name + count on hover so the fill isn't a silent block.
            if (typeof P.attachChoroplethToggle === 'function') {
                choropleth = P.attachChoroplethToggle(map, {
                    countryCounts:      countryCountsFor(ALL_KEY),
                    bubbleLayers:       ['location-circles'],
                    basePath:           basePath || '',
                    labelKey:           'items',
                    hideDefaultControl: true,
                    hoverInfo:          true
                });
            }
        }
    }

    ns.collectionOverview = ns.collectionOverview || {};
    ns.collectionOverview.map = { render: render };
})();
