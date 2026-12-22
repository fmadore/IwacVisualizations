/**
 * IWAC Visualizations — Index Overview: Geographic attention over time
 *
 * ROADMAP 9.8: an always-on 6-country choropleth with a year slider —
 * how the press corpus's spatial-coverage tagging of each IWAC country
 * shifts over time. Data is the Keyword Explorer's already-fetched
 * spatial bundle (global_series carries per-year counts for the country
 * keywords); no new precompute.
 *
 * The color scale is pinned to the all-years maximum (choropleth.js
 * `paint.fixedMax`) so scrubbing the slider compares honestly across
 * years instead of re-normalizing every frame.
 *
 * Load order: after panels.js + maplibre.js + choropleth.js, before the
 * index-overview orchestrator.
 */
(function () {
    'use strict';

    var ns = window.IWACVis = window.IWACVis || {};
    var P = ns.panels;
    if (!P) {
        console.warn('IWACVis.index-overview/keywords-attention: panels.js must load first');
        return;
    }

    var IWAC_COUNTRIES = ['Bénin', 'Burkina Faso', "Côte d'Ivoire", 'Niger', 'Nigeria', 'Togo'];
    var TICK_MS = 700;

    function render(panelEl, spatial, ctx) {
        var series = (spatial && spatial.global_series) || {};

        // Per-country aligned counts; countries missing from the top-100
        // pool (shouldn't happen — they are the most frequent spatial
        // terms) fall back to all-zero rows.
        var byCountry = {};
        var fixedMax = 1;
        var hasAny = false;
        var source = {};
        IWAC_COUNTRIES.forEach(function (c) { source[c] = (series[c] && series[c].counts) || []; });
        // One step of the slider is one year: the file leaves out the years
        // with no item, and playback jumped over them without a word.
        var filled = P.fillYears((spatial && spatial.years) || [], source, 0);
        var years = filled.periods;
        IWAC_COUNTRIES.forEach(function (c) {
            byCountry[c] = years.map(function (_, i) { return filled.columns[c][i] || 0; });
            byCountry[c].forEach(function (v) {
                if (v > 0) hasAny = true;
                if (v > fixedMax) fixedMax = v;
            });
        });
        if (!years.length || !hasAny) {
            panelEl.chart.appendChild(P.buildEmptyState());
            return;
        }

        var state = { yearIdx: 0 };

        // The whole series the map animates, as a table: a row per year, a
        // column per country. The toolbar offered "View as table" and CSV on
        // this map and had nothing to give them.
        if (P.setPanelRows && panelEl.panel) {
            P.setPanelRows(panelEl.panel, function () {
                return {
                    columns: [{ label: P.t('Year'), numeric: false }].concat(
                        IWAC_COUNTRIES.map(function (c) { return { label: c, numeric: true }; })),
                    rows: years.map(function (y, i) {
                        return [String(y)].concat(IWAC_COUNTRIES.map(function (c) { return byCountry[c][i] || 0; }));
                    })
                };
            });
        }

        function countsAt(idx) {
            var out = {};
            IWAC_COUNTRIES.forEach(function (c) { out[c] = byCountry[c][idx] || 0; });
            return out;
        }

        // --- Controls row: play button + slider + year label ------------
        var controls = P.el('div', 'iwac-vis-keywords-attention-controls');
        var playBtn = P.setIcon(P.el('button', 'iwac-vis-btn iwac-vis-keywords-attention-play'), 'play');
        playBtn.type = 'button';
        playBtn.setAttribute('aria-label', P.t('Play'));
        controls.appendChild(playBtn);
        // The shared slider announces the YEAR, not "12 of 64".
        var slider = P.buildYearSlider({
            name: 'keywords-attention-year',
            years: years,
            index: 0,
            into: controls,
            classes: {
                edge: 'iwac-vis-keywords-attention-edge',
                input: 'iwac-vis-keywords-attention-slider'
            },
            onInput: function (idx) {
                playback.stop();
                setYear(idx);
            }
        });
        var yearLabel = P.el('span', 'iwac-vis-keywords-attention-year', String(years[0]));
        controls.appendChild(yearLabel);
        panelEl.chart.appendChild(controls);

        // Named by createIwacMap's `title` below, with the role an aria-label
        // needs. Set here on a bare <div>, the label was a prohibited
        // attribute, and createIwacMap leaves a host that names itself alone.
        var mapEl = P.el('div', 'iwac-vis-map iwac-vis-keywords-attention-map');
        panelEl.chart.appendChild(mapEl);

        // --- Map + always-on choropleth ----------------------------------
        // MapLibre is an ES module the page loader imports in PARALLEL with
        // the classic script chain, so at render() time the global routinely
        // does not exist yet — reading it synchronously here painted a
        // permanent error over a panel that would have worked a second later.
        // The year slider and the play button are pure DOM and stay live while
        // the import settles; `setYear` already no-ops on a null choropleth.
        var choropleth = null;
        P.withMaplibre(mapEl, function () {
            var map = P.createIwacMap(mapEl, {
                title: P.t('geo_attention_map_title'),
                center: P.WEST_AFRICA_VIEW.center,
                zoom: P.WEST_AFRICA_VIEW.zoom,
                onStyleReady: function () { /* choropleth re-adds itself */ }
            });
            if (!map) return false;
            if (typeof P.attachChoroplethToggle === 'function') {
                // Open on whatever year the reader has already scrubbed to,
                // not on year 0 — the controls were live during the import.
                choropleth = P.attachChoroplethToggle(map, {
                    countryCounts: countsAt(state.yearIdx),
                    bubbleLayers: [],
                    basePath: (ctx && ctx.basePath) || '',
                    labelKey: 'mentions',
                    hideDefaultControl: true,
                    hoverInfo: true,
                    paint: { fixedMax: fixedMax }
                });
                choropleth.setMode('choropleth');
            }
            return true;
        }).then(function (ok) {
            // Genuine failure: withMaplibre has put the banner up, so retire
            // the transport that now drives nothing.
            if (ok !== true) controls.style.display = 'none';
        });

        function setYear(idx) {
            state.yearIdx = idx;
            yearLabel.textContent = String(years[idx]);
            slider.set(idx);
            if (choropleth) {
                choropleth.updateCounts(countsAt(idx), {
                    paint: { fixedMax: fixedMax }
                });
            }
        }

        // Timer semantics (rewind-at-end, auto-stop on the last frame)
        // come from the shared playback state machine; this panel keeps
        // only its play-button glyph wiring.
        var playback = P.createPlaybackTimer({
            tickMs: TICK_MS,
            isAtEnd: function () { return state.yearIdx >= years.length - 1; },
            rewind: function () { setYear(0); },
            advance: function () { setYear(state.yearIdx + 1); },
            onPlay: function () {
                P.setIcon(playBtn, 'pause');
                playBtn.setAttribute('aria-label', P.t('Pause'));
            },
            onStop: function () {
                P.setIcon(playBtn, 'play');
                playBtn.setAttribute('aria-label', P.t('Play'));
            }
        });

        playBtn.addEventListener('click', function () { playback.toggle(); });
    }

    ns.indexOverview = ns.indexOverview || {};
    ns.indexOverview.keywordsAttention = { render: render };
})();
