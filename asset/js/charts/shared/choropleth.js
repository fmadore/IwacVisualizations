/**
 * IWAC Visualizations — MapLibre choropleth toggle helper
 *
 * Adds a single button to a MapLibre instance that switches between
 * the map's existing point-bubble view and a 6-country choropleth
 * fill view (Bénin, Burkina Faso, Côte d'Ivoire, Niger, Nigeria,
 * Togo). Designed so every IWAC map can opt in with two lines of
 * code: pass an existing per-country aggregation + the IDs of the
 * bubble layers to hide. The helper owns:
 *
 *   - lazy-loading + caching the iwac-countries.geojson once per page
 *     (138 KB, fetched only when the user first toggles to choropleth)
 *   - adding fill + stroke layers, hidden by default, and toggling
 *     visibility back and forth without disposing them
 *   - a MapLibre control with a single button that swaps the icon and
 *     aria-label between bubble / choropleth states
 *   - re-adding the choropleth source + layers after every
 *     `style.load` (i.e. theme swap), since `setStyle()` wipes
 *     custom sources / layers and the existing pattern in IWAC is
 *     to rebuild from `onStyleReady`
 *   - theme-aware paint via the same `--iwac-vis-heatmap-*` ramp the
 *     year × month heatmap and calendar heatmap use, so light/dark
 *     toggle propagates without manual re-paint
 *
 * Usage:
 *
 *     var choropleth = P.attachChoroplethToggle(map, {
 *         countryCounts: { 'Bénin': 245, 'Burkina Faso': 312, ... },
 *         bubbleLayers:  ['location-circles'],
 *         basePath:      ctx.basePath,
 *         labelKey:      'mentions'   // i18n key for popup count suffix
 *     });
 *
 * Returns `{ getMode, setMode, updateCounts(newCounts), destroy }`.
 *
 * Dependencies: maplibre.js (P.normalizeColorForMapLibre,
 * P.createIwacPopup), panels.js, iwac-theme.js (ns.resolveCssVar,
 * ns.getChartTokens), iwac-i18n.js (P.t).
 */
(function () {
    'use strict';

    var ns = window.IWACVis = window.IWACVis || {};
    var P  = ns.panels;
    if (!P) {
        console.warn('IWACVis.choropleth: panels.js must load first');
        return;
    }

    // Single shared cache per page — the GeoJSON is identical across
    // every map so we fetch once and reuse the parsed object.
    // A RESULT cache, kept: several maps on one page share these polygons and
    // the win is not re-parsing 200 KB per map. The in-flight half this used
    // to carry alongside it is gone — `P.fetchJSON` de-duplicates concurrent
    // requests for the same URL now (S23), which is the only thing that half
    // was doing.
    var _geojsonCache = null;
    function loadGeojson(basePath) {
        if (_geojsonCache) return Promise.resolve(_geojsonCache);
        var url = (basePath || '') +
            '/modules/IwacVisualizations/asset/geo/iwac-countries.geojson';
        return P.fetchJSON(url).then(function (geo) {
            _geojsonCache = geo;
            return geo;
        });
    }

    /* ----------------------------------------------------------------- */
    /*  Theme-aware paint                                                 */
    /* ----------------------------------------------------------------- */
    //
    // The heatmap palette tokens (--iwac-vis-heatmap-0..4) are defined
    // in iwac-core.css as `color-mix(in oklab, var(--primary), var(--surface))`
    // ramps that already follow the IWAC theme's primary colour and
    // flip for dark mode. Routing them through ns.resolveCssVar gives
    // us a parseable rgb() string; P.normalizeColorForMapLibre then
    // makes sure MapLibre's style validator accepts the result.

    function ml(color) {
        return P.normalizeColorForMapLibre
            ? P.normalizeColorForMapLibre(color)
            : color;
    }

    function resolveRamp() {
        return ns.heatmapRamp(ml);
    }

    /**
     * Build a sequential surface→accent ramp at runtime. Used when a
     * paint config supplies a single `accentColor` (e.g. one corpus
     * side in a comparison map). Two stops only — surface for zero,
     * accent for max — for a clean linear tween.
     */
    function buildAccentRamp(accentColor) {
        var t = (ns.getChartTokens && ns.getChartTokens()) || {};
        return [
            ml(t.surface),
            ml(accentColor)
        ];
    }

    /**
     * The colour scale a paint config + value range resolve to — the ONE
     * place the fill expression and the legend read from, so the legend
     * can never say something the fill does not do.
     *
     *  - sequential (default) — surface→accent or the IWAC heatmap
     *    ramp; values clamp to [0, max].
     *  - diverging              — neg → neutral → pos centred on
     *    zero; works on signed counts (e.g. A − B per country).
     *
     * @returns {{mode: string, stops: Array<{value: number, color: string}>}}
     */
    P.choroplethScale = function (paintConfig, counts) {
        var values = [];
        for (var k in counts) {
            if (Object.prototype.hasOwnProperty.call(counts, k)) {
                values.push(counts[k]);
            }
        }

        if (paintConfig && paintConfig.mode === 'diverging') {
            var maxAbs = 1;
            for (var v = 0; v < values.length; v++) {
                if (Math.abs(values[v]) > maxAbs) maxAbs = Math.abs(values[v]);
            }
            var t = (ns.getChartTokens && ns.getChartTokens()) || {};
            return {
                mode: 'diverging',
                stops: [
                    { value: -maxAbs, color: ml(paintConfig.negColor) },
                    { value: 0, color: ml(paintConfig.neutralColor || t.surface) },
                    { value: maxAbs, color: ml(paintConfig.posColor) }
                ]
            };
        }

        // Sequential: caller can override the ramp with a single
        // accentColor (e.g. corpus colour); otherwise the default
        // IWAC heatmap ramp tied to --iwac-vis-heatmap-* tokens.
        // `paintConfig.fixedMax` pins the scale top instead of the
        // current counts' max — required when updateCounts() cycles a
        // time slider and colors must stay comparable across years.
        var ramp = (paintConfig && paintConfig.accentColor)
            ? buildAccentRamp(paintConfig.accentColor)
            : resolveRamp();
        var maxCount = 1;
        if (paintConfig && paintConfig.fixedMax > 0) {
            maxCount = paintConfig.fixedMax;
        } else {
            for (var w = 0; w < values.length; w++) {
                if (values[w] > maxCount) maxCount = values[w];
            }
        }
        var stops = [];
        for (var i = 0; i < ramp.length; i++) {
            stops.push({
                value: ramp.length === 1 ? 0 : (maxCount * i) / (ramp.length - 1),
                color: ramp[i]
            });
        }
        return { mode: 'sequential', stops: stops };
    };

    /** The MapLibre `fill-color` expression for a scale. */
    /**
     * The fill expression, with the counts INSIDE it.
     *
     * They used to be written into the GeoJSON as a `_iwac_count` property,
     * which meant every count change re-ran `setData` and MapLibre re-parsed
     * and re-tiled ~200 KB of country polygons in the worker. The
     * keywords-attention slider calls that per tick and per play step. A
     * `match` on the country name reads the same numbers out of a paint
     * expression instead, so the geometry is uploaded once for the life of
     * the map and a count change is a `setPaintProperty` and nothing else.
     *
     * `scale` is the already-resolved `P.choroplethScale(paintConfig,
     * counts)` when the caller has one (an update paints the fill and the
     * legend from the same scale); otherwise it is computed here.
     */
    function buildFillExpression(paintConfig, counts, scale) {
        scale = scale || P.choroplethScale(paintConfig, counts);
        var names = Object.keys(counts || {});
        var countExpr;
        if (names.length) {
            countExpr = ['match', ['get', 'name']];
            names.forEach(function (name) { countExpr.push(name, Number(counts[name]) || 0); });
            countExpr.push(0);      // a country with no data reads as zero
        } else {
            countExpr = 0;          // `match` needs at least one branch
        }
        var expr = ['interpolate', ['linear'], countExpr];
        scale.stops.forEach(function (stop) {
            expr.push(stop.value, stop.color);
        });
        return expr;
    }

    /* ----------------------------------------------------------------- */
    /*  Legend                                                            */
    /* ----------------------------------------------------------------- */

    /**
     * A legend for a choropleth: the scale the fill is painted on, said
     * out loud. Two forms, one element class:
     *
     *   - `{ stops }` — a continuous scale (from `P.choroplethScale`): a
     *     gradient bar with the extremes labelled, and zero marked on a
     *     diverging one;
     *   - `{ items: [{ color, label }] }` — a classed scale: one swatch and
     *     range per class (the spatial map's admin choropleth).
     *
     * Until v1.61.0 the shared choropleth normalised to `[0, max]` or
     * `±maxAbs` and never said so: the same shade meant 4,000 mentions on
     * one map and 40 on the next, and a reader had no way to tell. The
     * spatial map carried a private legend for its admin mode; that is
     * now this builder too.
     *
     * @param {Object} cfg
     * @param {string} [cfg.title]
     * @param {Array<{value: number, color: string}>} [cfg.stops]
     * @param {Array<{color: string, label: string}>} [cfg.items]
     * @param {function(number): string} [cfg.format]  default P.formatNumber
     * @returns {HTMLElement}  `.iwac-vis-map-legend`
     */
    P.buildChoroplethLegend = function (cfg) {
        cfg = cfg || {};
        var format = cfg.format || P.formatNumber;
        var root = P.el('div', 'iwac-vis-map-legend');
        if (cfg.title) root.appendChild(P.el('div', 'iwac-vis-map-legend__title', cfg.title));

        if (cfg.items && cfg.items.length) {
            cfg.items.forEach(function (item) {
                var row = P.el('div', 'iwac-vis-map-legend__row');
                var swatch = P.el('span', 'iwac-vis-map-legend__swatch');
                swatch.style.background = item.color;
                row.appendChild(swatch);
                row.appendChild(P.el('span', null, item.label));
                root.appendChild(row);
            });
            return root;
        }

        var stops = cfg.stops || [];
        if (!stops.length) return root;
        var min = stops[0].value;
        var max = stops[stops.length - 1].value;
        var span = max - min || 1;
        var bar = P.el('div', 'iwac-vis-map-legend__bar');
        bar.style.background = 'linear-gradient(to right, ' + stops.map(function (stop) {
            return stop.color + ' ' + Math.round(((stop.value - min) / span) * 100) + '%';
        }).join(', ') + ')';
        root.appendChild(bar);
        var scale = P.el('div', 'iwac-vis-map-legend__scale');
        var diverging = min < 0 && max > 0;
        scale.appendChild(P.el('span', null, diverging ? '\u2212' + format(Math.abs(min)) : format(min)));
        if (diverging) scale.appendChild(P.el('span', null, '0'));
        scale.appendChild(P.el('span', null, (diverging ? '+' : '') + format(max)));
        root.appendChild(scale);
        return root;
    };

    /**
     * A MapLibre control that hosts the legend at bottom-left — inside the
     * map's own control layout, so it neither covers the attribution nor
     * disappears with the style on a theme swap.
     */
    function buildLegendControl() {
        function Control() {}
        Control.prototype.onAdd = function (mapRef) {
            this._map = mapRef;
            var c = document.createElement('div');
            c.className = 'maplibregl-ctrl iwac-vis-map-legend-ctrl';
            c.style.display = 'none';
            this._container = c;
            return c;
        };
        Control.prototype.onRemove = function () {
            if (this._container && this._container.parentNode) {
                this._container.parentNode.removeChild(this._container);
            }
            this._map = null;
        };
        Control.prototype.show = function (legend) {
            if (!this._container) return;
            this._container.innerHTML = '';
            if (legend) this._container.appendChild(legend);
            this._container.style.display = legend ? '' : 'none';
        };
        return new Control();
    }

    function strokeColor() {
        var t = (ns.getChartTokens && ns.getChartTokens()) || {};
        return ml(t.border);
    }

    /* ----------------------------------------------------------------- */
    /*  Custom MapLibre control                                           */
    /* ----------------------------------------------------------------- */

    function buildToggleControl(initialMode, onClick) {
        function Control() {}
        Control.prototype.onAdd = function (mapRef) {
            this._map = mapRef;
            var c = document.createElement('div');
            c.className = 'maplibregl-ctrl maplibregl-ctrl-group iwac-choropleth-ctrl';

            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'iwac-choropleth-ctrl__btn';
            // Fill the regions: the choropleth, against the default bubbles.
            P.setIcon(btn, 'paint-bucket');
            updateButtonState(btn, initialMode);
            btn.addEventListener('click', onClick);

            c.appendChild(btn);
            this._container = c;
            this._btn = btn;
            return c;
        };
        Control.prototype.onRemove = function () {
            if (this._container && this._container.parentNode) {
                this._container.parentNode.removeChild(this._container);
            }
            this._map = null;
            this._btn = null;
        };
        // Expose so the parent helper can update the button state on
        // mode changes (label, pressed look) without rebuilding.
        Control.prototype.refresh = function (mode) {
            if (this._btn) updateButtonState(this._btn, mode);
        };
        return new Control();
    }

    function updateButtonState(btn, mode) {
        var isChoropleth = mode === 'choropleth';
        btn.classList.toggle('iwac-choropleth-ctrl__btn--active', isChoropleth);
        btn.setAttribute('aria-pressed', isChoropleth ? 'true' : 'false');
        var title = isChoropleth
            ? P.t('Show bubbles')
            : P.t('Show choropleth');
        btn.title = title;
        btn.setAttribute('aria-label', title);
    }

    /* ----------------------------------------------------------------- */
    /*  Public helper                                                     */
    /* ----------------------------------------------------------------- */

    /**
     * Attach a choropleth-toggle button to the given MapLibre instance.
     *
     * @param {maplibregl.Map} map
     * @param {Object} opts
     * @param {Object<string, number>} opts.countryCounts
     *   Per-IWAC-country aggregation. Keys are the canonical IWAC
     *   spellings ("Bénin", "Burkina Faso", "Côte d'Ivoire", "Niger",
     *   "Nigeria", "Togo"); unknown keys are silently ignored.
     * @param {Array<string>} opts.bubbleLayers
     *   IDs of the map's existing point-bubble layers. The helper
     *   toggles their `visibility` layout property in lockstep with
     *   its own choropleth layers.
     * @param {string} [opts.basePath='']  Omeka base path for the
     *   GeoJSON fetch.
     * @param {string} [opts.labelKey='mentions']  i18n key used as
     *   the count suffix in the country-click popup.
     * @param {string} [opts.position='top-right']  MapLibre control
     *   anchor position.
     * @param {boolean} [opts.hideDefaultControl=false]  Skip the
     *   built-in toggle button so the caller can wire its own
     *   custom control (e.g. compare-newspapers' Bubbles | A | B |
     *   A−B segmented selector). The returned object's `setMode` /
     *   `updateCounts` still drive the layers as normal.
     * @param {boolean} [opts.hoverInfo=false]  Show a cursor-following
     *   popup with the hovered country's name + count while the
     *   choropleth fill is visible. Off by default.
     * @param {boolean} [opts.legend=true]  Show the colour scale at the
     *   map's bottom-left while the fill is visible. The title is
     *   `labelKey` translated; pass `legendTitle` to override it.
     * @param {string} [opts.legendTitle]
     * @param {Object} [opts.paint]  Initial paint config. When omitted,
     *   the default IWAC heatmap ramp is used.
     * @param {string} [opts.paint.mode='sequential']  `'sequential'`
     *   or `'diverging'`.
     * @param {string} [opts.paint.accentColor]  Sequential override:
     *   surface → accentColor ramp instead of the default heatmap stops.
     * @param {string} [opts.paint.negColor]  Diverging negative end.
     * @param {string} [opts.paint.posColor]  Diverging positive end.
     * @param {string} [opts.paint.neutralColor]  Diverging zero point;
     *   defaults to surface token.
     * @param {function(string)} [opts.onModeChange]  Fires with the
     *   new mode ("bubbles" | "choropleth") on every successful swap.
     * @returns {{getMode: function, setMode: function(string),
     *            updateCounts: function(Object, Object=),
     *            destroy: function}}
     */
    P.attachChoroplethToggle = function (map, opts) {
        opts = opts || {};
        if (!map) return null;

        var countryCounts = opts.countryCounts || {};
        var bubbleLayers  = (opts.bubbleLayers || []).slice();
        var basePath      = opts.basePath || '';
        var labelKey      = opts.labelKey || 'mentions';
        var onModeChange  = opts.onModeChange;
        var hideDefaultControl = !!opts.hideDefaultControl;
        var currentPaint  = opts.paint || null;
        var hoverInfo     = !!opts.hoverInfo;
        var showLegend    = opts.legend !== false;

        // Random suffix so multiple maps on the same page (e.g. compare-
        // newspapers' two corpora maps side-by-side) don't collide on
        // source / layer IDs.
        var SUFFIX = Math.random().toString(36).slice(2, 8);
        var SOURCE = 'iwac-choropleth-' + SUFFIX;
        var FILL   = SOURCE + '-fill';
        var STROKE = SOURCE + '-stroke';

        var mode = 'bubbles';
        // The last switch to countries could not load their shapes.
        var failed = false;
        var pendingFetch = null;

        /** This map's count for a feature, read live rather than from its
         *  properties — the counts are no longer written into the GeoJSON. */
        function countFor(props) {
            return Number((countryCounts && countryCounts[props && props.name]) || 0);
        }

        /**
         * Resolve once the map's style is in place.
         *
         * `addSource` throws "Style is not done loading" on a map whose first
         * style has not landed yet, and `setMode('choropleth')` is routinely
         * called in the same tick as `createIwacMap` — so whether this threw
         * came down to whether the country GeoJSON was in HTTP cache: a warm
         * cache beat the style and logged an error, a cold one did not. Waiting
         * for the style alongside the fetch removes the race in both
         * directions.
         */
        function whenStyleReady() {
            if (map.isStyleLoaded && map.isStyleLoaded()) return Promise.resolve();
            return new Promise(function (resolve) { map.once('style.load', resolve); });
        }

        /**
         * The two polygon layers, added only if they are missing.
         *
         * Separate from the source on purpose. `P.carryOwnSources` keeps the
         * module's GeoJSON sources across a theme swap (so this 200 KB of
         * polygons is not re-parsed and the hover feature-state survives)
         * while letting the LAYERS be dropped and re-added — which is what
         * re-resolves `buildFillExpression` and `strokeColor()` against the
         * new theme's tokens. When these two were behind the source's guard,
         * a carried source meant a choropleth that silently never came back.
         */
        function addChoroplethLayers() {
            if (!map.getSource(SOURCE)) return;
            if (!map.getLayer(FILL)) {
                map.addLayer({
                    id: FILL,
                    type: 'fill',
                    source: SOURCE,
                    layout: { visibility: 'none' },
                    paint: {
                        'fill-color': buildFillExpression(currentPaint, countryCounts),
                        'fill-opacity': [
                            'case',
                            ['boolean', ['feature-state', 'hover'], false],
                            0.85,
                            0.65
                        ]
                    }
                });
            }
            if (!map.getLayer(STROKE)) {
                map.addLayer({
                    id: STROKE,
                    type: 'line',
                    source: SOURCE,
                    layout: { visibility: 'none' },
                    paint: {
                        'line-color': strokeColor(),
                        'line-width': [
                            'case',
                            ['boolean', ['feature-state', 'hover'], false],
                            2.5,
                            1
                        ]
                    }
                });
            }
        }

        function ensureLayers() {
            // If the source already exists on the current style, re-assert
            // the layers — a theme swap carries the source across and drops
            // them. The DATA never needs re-setting: the counts live in the
            // fill expression now, so the polygons are uploaded once.
            if (map.getSource(SOURCE)) {
                addChoroplethLayers();
                return pendingFetch || Promise.resolve();
            }
            pendingFetch = Promise.all([
                loadGeojson(basePath),
                whenStyleReady()
            ]).then(function (settled) {
                var geo = settled[0];
                if (map.getSource(SOURCE)) { pendingFetch = null; return; }
                map.addSource(SOURCE, {
                    type: 'geojson',
                    data: geo,
                    generateId: true
                });
                addChoroplethLayers();
                attachInteractions();
                pendingFetch = null;
            }).catch(function (err) {
                console.error('IWACVis.choropleth: load failed', err);
                pendingFetch = null;
            });
            return pendingFetch;
        }

        // Once per map instance. `ensureLayers()` re-adds the source after
        // every theme swap and used to call this each time, so the
        // click / hover listeners — which live on the Map, not the style —
        // stacked one deeper per toggle: N toggles, N popups per click.
        var interactionsAttached = false;

        function attachInteractions() {
            if (interactionsAttached) return;
            interactionsAttached = true;

            // Hover highlight via feature-state — same idiom as the
            // bubble layers, no JS work per frame.
            P.attachFeatureStateHover(map, { layer: FILL, source: SOURCE });

            map.on('click', FILL, function (e) {
                if (!e.features || !e.features[0]) return;
                var p = e.features[0].properties || {};
                var count = countFor(p);
                P.createIwacPopup({ closeButton: true, closeOnClick: true })
                    .setLngLat(e.lngLat)
                    .setDOMContent(P.buildMapPopup({
                        title: p.name || '',
                        subtitleLines: [P.formatNumber(count) + ' ' + P.t(labelKey)]
                    }))
                    .addTo(map);
            });

            // Optional hover read-out: a borderless popup that follows the
            // cursor over a country, showing its name + count. Off by
            // default (compare-newspapers uses its own A/B semantics); the
            // collection map opts in so the choropleth isn't a silent block
            // of colour. The transient popup is independent of the
            // click-to-pin popup above.
            //
            // Only the anchor follows every mousemove. The body is rebuilt,
            // and the popup added, when the pointer crosses into another
            // country: re-adding on each event tore the popup out of the DOM
            // and rebuilt it ~60 times a second, and each `addTo` measured it
            // (createIwacPopup's anchor sync), a forced layout per event.
            if (hoverInfo) {
                var hoverPopup = P.createIwacPopup({ closeButton: false, closeOnClick: false });
                var hoverKey = null;
                map.on('mousemove', FILL, function (e) {
                    var f = e.features && e.features[0];
                    if (!f) return;
                    map.getCanvas().style.cursor = 'pointer';
                    var hp = f.properties || {};
                    var hc = countFor(hp);
                    // The count is part of the key: the filter can change it
                    // under a pointer that has not moved to another country.
                    var key = (f.id != null ? f.id : hp.name) + '|' + hc + '|' + labelKey;
                    hoverPopup.setLngLat(e.lngLat);
                    if (key === hoverKey && hoverPopup.isOpen()) return;
                    hoverKey = key;
                    hoverPopup.setDOMContent(P.buildMapPopup({
                        title: hp.name || '',
                        subtitleLines: [P.formatNumber(hc) + ' ' + P.t(labelKey)]
                    }));
                    // Re-added even when open: `addTo` is where the factory
                    // measures the new label's width for MapLibre's anchor.
                    hoverPopup.addTo(map);
                });
                map.on('mouseleave', FILL, function () {
                    map.getCanvas().style.cursor = '';
                    hoverKey = null;
                    hoverPopup.remove();
                });
            }
        }

        function showChoropleth() {
            return ensureLayers().then(function () {
                // The country shapes can land after the reader has gone back
                // to bubbles; showing the fill then would leave the map in
                // the mode the control no longer names.
                if (mode !== 'choropleth') return;
                // The shapes did not arrive (ensureLayers has logged why).
                // Hiding the bubbles now would leave an empty map under a
                // legend for a fill nobody can see: stay on the bubbles, and
                // say so. The next press on the control tries again.
                if (!map.getLayer(FILL)) {
                    mode = 'bubbles';
                    failed = true;
                    showBubbles();
                    return;
                }
                if (map.getLayer(FILL))   map.setLayoutProperty(FILL,   'visibility', 'visible');
                if (map.getLayer(STROKE)) map.setLayoutProperty(STROKE, 'visibility', 'visible');
                bubbleLayers.forEach(function (id) {
                    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none');
                });
            });
        }

        function showBubbles() {
            if (map.getLayer(FILL))   map.setLayoutProperty(FILL,   'visibility', 'none');
            if (map.getLayer(STROKE)) map.setLayoutProperty(STROKE, 'visibility', 'none');
            bubbleLayers.forEach(function (id) {
                if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'visible');
            });
        }

        /**
         * Paint the legend for the current scale, or hide it. `scale` is the
         * one the fill was just built from, when the caller has it.
         */
        function refreshLegend(scale) {
            if (!legendControl) return;
            if (mode !== 'choropleth') {
                legendControl.show(failed ? P.buildErrorState() : null);
                return;
            }
            legendControl.show(P.buildChoroplethLegend({
                title: opts.legendTitle || P.t(labelKey),
                stops: (scale || P.choroplethScale(currentPaint, countryCounts)).stops
            }));
        }

        function setMode(next) {
            if (next !== 'bubbles' && next !== 'choropleth') return;
            if (next === mode) return;
            mode = next;
            failed = false;
            (mode === 'choropleth' ? showChoropleth() : Promise.resolve(showBubbles()))
                .then(function () {
                    if (control && typeof control.refresh === 'function') {
                        control.refresh(mode);
                    }
                    refreshLegend();
                    if (typeof onModeChange === 'function') onModeChange(mode);
                });
        }

        var legendControl = null;
        if (showLegend) {
            legendControl = buildLegendControl();
            map.addControl(legendControl, 'bottom-left');
        }

        var control = null;
        if (!hideDefaultControl) {
            control = buildToggleControl(mode, function () {
                setMode(mode === 'bubbles' ? 'choropleth' : 'bubbles');
            });
            map.addControl(control, opts.position || 'top-right');
        }

        // Theme swap path: setStyle() wipes our source + layers. Re-add
        // them on every style.load IF we're currently in choropleth
        // mode; otherwise let the next toggle re-create on demand. Bubble
        // layers are owned by the caller and re-added via their own
        // onStyleReady — we just (re-)hide them when we re-enter
        // choropleth mode.
        map.on('style.load', function () {
            if (mode === 'choropleth') {
                showChoropleth().then(function () {
                    if (control && control.refresh) control.refresh(mode);
                    refreshLegend();
                });
                // The ramp is theme-resolved: repaint the legend in the
                // new theme's colours along with the fill.
                refreshLegend();
            }
        });

        return {
            getMode: function () { return mode; },
            setMode: setMode,
            /**
             * Replace the per-country counts and (optionally) the
             * paint config in one shot. Recomputes the fill-color
             * expression and pushes the new feature data to the
             * existing source. Pass `{ paint: {...} }` in `opts` to
             * swap between sequential / diverging modes (e.g.
             * compare-newspapers' Bubbles | A | B | A−B selector
             * cycles paint config on every click).
             *
             * `labelKey` goes with them when the new figures count
             * something else: the popup prints it after each figure, and
             * the legend is titled with it unless `legendTitle` is set.
             *
             * @param {Object<string, number>} newCounts
             * @param {{paint?: Object, labelKey?: string}} [opts]
             */
            updateCounts: function (newCounts, updateOpts) {
                countryCounts = newCounts || {};
                if (updateOpts && Object.prototype.hasOwnProperty.call(updateOpts, 'paint')) {
                    currentPaint = updateOpts.paint;
                }
                if (updateOpts && updateOpts.labelKey) labelKey = updateOpts.labelKey;
                // One scale for the fill and the legend: resolving it reads
                // the heatmap ramp's tokens, and a slider calls this per tick.
                var scale = null;
                if (map.getLayer(FILL)) {
                    scale = P.choroplethScale(currentPaint, countryCounts);
                    map.setPaintProperty(
                        FILL, 'fill-color',
                        buildFillExpression(currentPaint, countryCounts, scale)
                    );
                }
                refreshLegend(scale);
            },
            destroy: function () {
                if (control) {
                    try { map.removeControl(control); }
                    catch (e) { /* control may already be gone */ }
                }
                if (legendControl) {
                    try { map.removeControl(legendControl); }
                    catch (e) { /* control may already be gone */ }
                }
                if (map.getLayer(FILL))   { try { map.removeLayer(FILL); } catch (e) {} }
                if (map.getLayer(STROKE)) { try { map.removeLayer(STROKE); } catch (e) {} }
                if (map.getSource(SOURCE)) { try { map.removeSource(SOURCE); } catch (e) {} }
            }
        };
    };
})();
