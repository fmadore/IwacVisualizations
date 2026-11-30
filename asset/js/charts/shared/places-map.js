/**
 * IWAC Visualizations — Filtered places map + its ranked-list fallback
 *
 * The bubble map three blocks draw over a precomputed places bundle — the
 * laïcité dossier's tagged places, the scary-terms block's and the
 * sentiment atlas's — where the count under a bubble depends on the
 * reader's active filter (a frame, a term family, a country) and changes
 * without a reload: `update()` re-counts every place, hides the ones at
 * zero, re-scales the radii to the new maximum and recolours the layer for
 * the active filter. The atlas colours each bubble by its own value (a
 * mean rating) rather than one colour per filter: `value` + `colorSteps`.
 * Until v1.63.0 the two dossier blocks carried the same ~230 lines each.
 *
 * Reuses the shared map stack end to end: P.createIwacMap (theme-aware
 * basemap that swaps on toggle), P.buildCountFeatures, the bubble
 * vocabulary in maplibre.js (P.bubbleLayer / P.countRadius / P.mapColor),
 * feature-state hover, P.attachMapClickPopup + P.buildMapPopup. Every
 * colour handed to a paint property goes through
 * P.normalizeColorForMapLibre: the theme's OKLCH tokens otherwise
 * serialise as oklab(...) and the whole layer silently fails to load.
 *
 * The factory is gated here, once: MapLibre 6 is an ES module the loader
 * imports in parallel with the script chain, so P.deferMaplibre hands
 * back a controller immediately, holds the map spinner in `mapEl`, and
 * replays `update()` / `resize()` calls made before the map exists.
 *
 * Load order: after maplibre.js + map-popup.js, before the two blocks.
 */
(function () {
    'use strict';

    var ns = window.IWACVis = window.IWACVis || {};
    var P = ns.panels;
    if (!P || !P.createIwacMap || !P.bubbleLayer || !P.buildMapPopup) {
        console.warn('IWACVis.places-map: missing deps (maplibre.js + map-popup.js must load first)');
        return;
    }

    // A bubble with no value under `cfg.value`: below every real bound.
    var NO_VALUE = -1e9;

    /**
     * @param {HTMLElement} mapEl
     * @param {Object} cfg
     *   places — [{name, lng, lat, o_id, …}], the bundle's places
     *   sourceId, layerId — this map's MapLibre ids
     *   count(place) — items under the active filter (0 = hidden); read
     *     afresh on every update, so it should close over live state
     *   color() — the raw colour for the active filter, or nothing for
     *     --primary; normalised here
     *   value(place) — optional: a number per place that colours its
     *     bubble through `colorSteps`, or null for the fallback colour.
     *     Read afresh on every update, like `count`
     *   colorSteps() — optional, with `value`: {fallback, stops} where
     *     `stops` is [[lowerBound, rawColour], …] ascending and `fallback`
     *     paints a null value or one below the first bound; every colour
     *     normalised here. Replaces `color` when given
     *   popupLines(place, count) — the lines under the popup's title
     *   siteBase — for the popup's title link (P.itemUrl)
     *   center, zoom — default [2.5, 12] / 4, the six countries
     *   title — what the map shows, translated: the map host's accessible
     *     name (P.createIwacMap's `title`). Required in practice;
     *     tests/js/maplibre.test.js fails on a call site without one
     * @returns {{resize: function(), update: function()}} a controller,
     *   live at once (P.deferMaplibre replays calls until the map exists)
     */
    P.createFilteredPlacesMap = function (mapEl, cfg) {
        var ctl = P.deferMaplibre(mapEl, function () {
            return buildFilteredPlacesMap(mapEl, cfg);
        }, ['resize', 'update']);
        // The places as rows, under the active filter: the panel toolbar's
        // "View as table" and CSV. Both blocks' maps offered the two buttons
        // and left them disabled forever, because nothing gave the panel any
        // rows. Registered here, not in the deferred factory, so the table
        // works while MapLibre is still arriving — or never does.
        var panel = mapEl && mapEl.closest ? mapEl.closest('.iwac-vis-panel') : null;
        if (!panel || !P.setPanelRows) return ctl;
        // Kept on the controller too: a panel that shares its toolbar with
        // other views (Scary Terms) clears the provider when it leaves the
        // map and puts this one back when it returns (issue #50).
        ctl.panelRows = function () {
            var places = cfg.places || [];
            var siteBase = cfg.siteBase || '';
            var rows = [];
            places.forEach(function (place) {
                var count = cfg.count(place);
                if (!(count > 0)) return;
                rows.push([
                    siteBase && place.o_id ? { text: place.name, href: P.itemUrl(siteBase, place.o_id) } : place.name,
                    count
                ]);
            });
            rows.sort(function (a, b) { return b[1] - a[1]; });
            return rows.length ? {
                columns: [{ label: P.t('Place'), numeric: false }, { label: P.t('Items'), numeric: true }],
                rows: rows
            } : null;
        };
        P.setPanelRows(panel, ctl.panelRows);
        var update = ctl.update;
        ctl.update = function () {
            var out = update.apply(ctl, arguments);
            if (P.panelRowsChanged) P.panelRowsChanged(panel);
            return out;
        };
        return ctl;
    };

    function buildFilteredPlacesMap(mapEl, cfg) {
        var places = cfg.places || [];
        var SOURCE_ID = cfg.sourceId;
        var LAYER_ID = cfg.layerId;
        var siteBase = cfg.siteBase || '';

        function activeColor() {
            var raw = cfg.color && cfg.color();
            return raw ? P.normalizeColorForMapLibre(raw) : P.mapColor('--primary');
        }

        function buildFeatures() {
            var items = [];
            places.forEach(function (place, idx) {
                var count = cfg.count(place);
                if (count <= 0) return;
                var value = cfg.value ? cfg.value(place) : null;
                items.push({
                    lng: place.lng, lat: place.lat, count: count, idx: idx,
                    // A sentinel rather than null: a `step` expression
                    // cannot compare null, and anything below the first
                    // bound already falls through to the fallback colour.
                    value: value == null || !isFinite(value) ? NO_VALUE : value
                });
            });
            return P.buildCountFeatures(items, {
                countKey: 'count',
                toProps: function (item) {
                    return { count: item.count, idx: item.idx, value: item.value };
                }
            });
        }

        /** The fill: one colour, or a step over each bubble's value. */
        function fillColor() {
            var steps = cfg.value && cfg.colorSteps && cfg.colorSteps();
            if (!steps || !steps.stops || !steps.stops.length) return activeColor();
            var expr = ['step', ['get', 'value'], P.normalizeColorForMapLibre(steps.fallback)];
            steps.stops.forEach(function (stop) {
                expr.push(stop[0], P.normalizeColorForMapLibre(stop[1]));
            });
            return expr;
        }

        function paintFor(max) {
            var tokens = (ns.getChartTokens && ns.getChartTokens()) || {};
            return P.bubblePaint({
                // sqrt scaling so Abidjan and Ouagadougou do not swallow
                // the Sahel — the same treatment as every IWAC bubble map.
                radius: P.countRadius('count', max, 3, 24),
                color: fillColor(),
                stroke: P.normalizeColorForMapLibre(tokens.surface),
                opacity: [0.7, 0.95],
                strokeWidth: [1, 2]
            });
        }

        var map = P.createIwacMap(mapEl, {
            title: cfg.title,
            center: cfg.center || P.WEST_AFRICA_VIEW.center,
            zoom: cfg.zoom != null ? cfg.zoom : P.WEST_AFRICA_VIEW.zoom,
            onStyleReady: function (m) {
                var built = buildFeatures();
                // Guarded like every other map panel: a style that already
                // carries the source (a future transformStyle swap, a
                // double-fired load) gets its data refreshed, not a second
                // addSource that throws inside the style-ready wrapper.
                if (m.getSource(SOURCE_ID)) {
                    m.getSource(SOURCE_ID).setData(built.collection);
                } else {
                    m.addSource(SOURCE_ID, {
                        type: 'geojson',
                        generateId: true,
                        data: built.collection
                    });
                }
                if (!m.getLayer(LAYER_ID)) {
                    var layer = P.bubbleLayer({ id: LAYER_ID, source: SOURCE_ID, sortKey: 'count' });
                    layer.paint = paintFor(built.max);
                    m.addLayer(layer);
                }
            }
        });
        if (!map) return null;

        // Wired ONCE per instance, outside onStyleReady, so handlers do not
        // stack up every time the theme toggle reloads the style.
        P.attachFeatureStateHover(map, { layer: LAYER_ID, source: SOURCE_ID });
        P.attachMapClickPopup(map, {
            layers: LAYER_ID,
            content: function (f) {
                var place = places[f.properties.idx];
                if (!place) return null;
                return {
                    title: place.name,
                    titleHref: siteBase ? P.itemUrl(siteBase, place.o_id) : null,
                    subtitleLines: cfg.popupLines ? cfg.popupLines(place, cfg.count(place)) : []
                };
            },
            lngLat: function (f) {
                var place = places[f.properties.idx];
                return [place.lng, place.lat];
            }
        });

        return {
            map: map,
            resize: function () {
                try { map.resize(); } catch (e) { /* container mid-toggle */ }
            },
            update: function () {
                var src = map.getSource(SOURCE_ID);
                if (!src) return;   // style reload in flight — onStyleReady rebuilds
                var built = buildFeatures();
                src.setData(built.collection);
                var paint = paintFor(built.max);
                Object.keys(paint).forEach(function (prop) {
                    try { map.setPaintProperty(LAYER_ID, prop, paint[prop]); } catch (e) {}
                });
            }
        };
    }

    /**
     * The map's `<details>` fallback: the places ranked by their count
     * under the active filter, as a table — the data path for screen
     * readers and for a browser without WebGL.
     *
     * @param {Object} cfg
     *   places, count(place) — as for the map
     *   summary — the `<summary>` text
     *   placeLabel, countLabel — the column headings
     *   limit — rows (default 50)
     * @returns {HTMLElement|null} null when nothing ranks
     */
    P.buildRankedPlacesDetails = function (cfg) {
        var ranked = (cfg.places || []).map(function (p) {
            return { place: p, count: cfg.count(p) };
        }).filter(function (r) { return r.count > 0; });
        if (!ranked.length) return null;
        ranked.sort(function (a, b) { return b.count - a.count; });

        var details = P.el('details', 'iwac-vis-details');
        details.appendChild(P.el('summary', null, cfg.summary));
        var table = P.el('table', 'iwac-vis-table');
        var thead = P.el('thead');
        var headRow = P.el('tr');
        headRow.appendChild(P.el('th', null, cfg.placeLabel));
        headRow.appendChild(P.el('th', null, cfg.countLabel));
        thead.appendChild(headRow);
        table.appendChild(thead);
        var tbody = P.el('tbody');
        ranked.slice(0, cfg.limit || 50).forEach(function (r) {
            var tr = P.el('tr');
            tr.appendChild(P.el('td', null, r.place.name));
            tr.appendChild(P.el('td', null, P.formatNumber(r.count)));
            tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        details.appendChild(table);
        return details;
    };
})();
