/**
 * IWAC Visualizations — Shared ECharts option builders (core helpers)
 *
 * Block controllers import builders via `IWACVis.chartOptions.<name>(data,
 * opts)` and pass the result to the ECharts instance's `setOption`.
 *
 * Builders return plain option objects — no theme colors, no font
 * families. The registered IWAC ECharts theme (iwac-theme.js) provides
 * all of that at init time, so switching light/dark just needs a
 * dispose+reinit which dashboard-core.js handles automatically.
 *
 * This file is the CORE of the chart-options module: it owns the shared
 * private helpers (C._grid, C._dataZoom, C._truncate, C._stableLabelColor,
 * C._labelHalo, C._barDefaults, C._countryColor), the country-color map,
 * and the ORDINAL ramp lookups every rating chart paints from:
 * C.polarityPalette() (diverging), C.centralityPalette() and
 * C.subjectivityPalette() (sequential). Those three are the SINGLE copy of
 * each rating-scale → token map — the person/entity dashboards and the
 * laïcité framing view read them from here rather than repeating them. The individual chart builders live in sibling files that extend
 * the same IWACVis.chartOptions (C) namespace:
 *
 *   chart-options-bar.js      timeline, stackedBar
 *   chart-options-hbar.js     horizontalBar (+ the newspaper, entities
 *                             wrappers over it)
 *   chart-options-graph.js    _forceGraphBase, chord
 *   chart-options-special.js  pie, treemap, gantt, wordcloud, segmentedBar,
 *                             sunburst, heatmap, landscape, heatmapMatrix
 *
 * A builder exactly one block draws lives beside that block instead, still
 * extending this namespace, so this bundle — on every chart page — carries
 * only what two or more blocks share: growthBar (collection-overview/
 * growth-bar.js), scaryTerms (scary-terms/bars.js), divergingBar
 * (sentiment-atlas/diverging-bar.js). segmentedBar stays: the
 * person and entity dashboards both draw it.
 *
 * Load order: after panels.js, this core file first, then the four
 * builder files (any order), before any block controller. The shared
 * asset partial (view/common/iwac-assets.phtml) enqueues all five when a
 * block declares `chartOptions => true`.
 */
(function () {
    'use strict';

    var ns = window.IWACVis = window.IWACVis || {};
    var P = ns.panels;
    if (!P) {
        console.warn('IWACVis.chartOptions: panels.js must load first');
        return;
    }
    var C = ns.chartOptions = ns.chartOptions || {};

    var esc = P.escapeHtml;
    var t = P.t;

    /* ----------------------------------------------------------------- */
    /*  Shared private helpers                                            */
    /* ----------------------------------------------------------------- */

    /**
     * The tooltip shape 15 formatters build by hand: a bold title, then one
     * line per fact.
     *
     * Escaping is the caller's job for the LINES — several pass markup on
     * purpose (a colour swatch, a `<em>`) — but never for the title, which
     * is escaped here because it is always a datum. That split is why this
     * takes them as separate arguments rather than one string.
     *
     * @param {string} title  a datum; escaped here
     * @param {Array<string>|string} [lines]  already-escaped HTML fragments
     * @returns {string}
     */
    C.itemTooltip = function (title, lines) {
        var body = Array.isArray(lines) ? lines.filter(Boolean) : (lines ? [lines] : []);
        var head = '<strong>' + esc(String(title == null ? '' : title)) + '</strong>';
        return body.length ? head + '<br>' + body.join('<br>') : head;
    };

    /**
     * ECharts' own tooltip marker, for a row the formatter draws itself.
     * `params.marker` is the same span, but a custom row has no params to
     * read it from.
     */
    C.tooltipDot = function (color) {
        return '<span style="display:inline-block;margin-right:6px;border-radius:10px;'
            + 'width:10px;height:10px;background-color:' + (color || 'transparent') + '"></span>';
    };

    /**
     * Grid gutters, with room for the axis labels added inside them.
     *
     * ECharts 6's own way of saying `containLabel: true`, which it keeps as a
     * legacy path and which under-measures: it takes the width of the labels
     * before they are truncated and styled, so a column of long names was
     * drawn from 8px LEFT of the canvas and "Roch Marc Christian Kaboré" lost
     * its first letter. Without it the axis name also moves clear of the tick
     * labels by itself. A caller that passes `containLabel` keeps the old path.
     */
    C._grid = function (overrides) {
        var defaults = { left: 48, right: 24, top: 48, bottom: 32 };
        if (!overrides || overrides.containLabel === undefined) {
            defaults.containLabel = false;
            defaults.outerBoundsMode = 'same';
            defaults.outerBoundsContain = 'axisLabel';
        }
        if (!overrides) return defaults;
        var result = {};
        for (var k in defaults) {
            if (Object.prototype.hasOwnProperty.call(defaults, k)) {
                result[k] = overrides[k] !== undefined ? overrides[k] : defaults[k];
            }
        }
        for (var k2 in overrides) {
            if (Object.prototype.hasOwnProperty.call(overrides, k2) && !(k2 in defaults)) {
                result[k2] = overrides[k2];
            }
        }
        return result;
    };

    /**
     * Right-hand grid gutter, in px, that holds an outside-bar value label
     * (`label.position: 'right'`) for the widest of `texts`.
     *
     * `containLabel` reserves room for AXIS labels only; a series label past
     * the end of the longest bar is drawn beyond the grid, and the canvas
     * clips it. A fixed 24px gutter (12px on phones) cut "9 656" to "9 6".
     * Measured in the series label face (body font, CHART_FONT), plus
     * ECharts' 5px label distance, the 2px halo on both sides and a margin.
     *
     * @param {Array<string>} texts  The labels as they will be printed.
     * @param {number} [fontSize]    Defaults to ns.CHART_FONT.
     * @returns {number}
     */
    var _gutterContext = null;
    C._valueLabelGutter = function (texts, fontSize) {
        var size = fontSize || ns.CHART_FONT || 13;
        var tokens = (ns.getChartTokens && ns.getChartTokens()) || {};
        var widest = 0;
        (texts || []).forEach(function (text) {
            var s = text == null ? '' : String(text);
            var w = 0;
            try {
                if (_gutterContext === null) {
                    var canvas = typeof document !== 'undefined' && document.createElement
                        ? document.createElement('canvas') : null;
                    _gutterContext = (canvas && canvas.getContext && canvas.getContext('2d')) || false;
                }
                if (_gutterContext) {
                    _gutterContext.font = size + 'px ' + (tokens.fontFamily || 'sans-serif');
                    w = _gutterContext.measureText(s).width;
                }
            } catch (e) { w = 0; }
            // No canvas (jsdom): a digit is ~0.62em in the body face.
            if (!w) w = s.length * size * 0.62;
            if (w > widest) widest = w;
        });
        return Math.ceil(widest) + 5 + 4 + 6;
    };

    C._dataZoom = function (count, opts) {
        opts = opts || {};
        var threshold = opts.threshold || 20;
        if (count <= threshold) return [];
        // Default start: 0 so the full range is visible on load. Users can
        // drag the slider to zoom in. Previous default of 60 hid early years.
        var start = opts.start != null ? opts.start : 0;
        return [
            { type: 'slider', start: start, end: 100, bottom: 8, height: 18 },
            { type: 'inside' }
        ];
    };

    /**
     * The scrolling legend every categorical chart shows — under the
     * panel heading, compact swatches. Line charts pass `{ itemWidth: 14,
     * itemHeight: 3 }` for a stroke-shaped swatch; anything passed is
     * merged over the defaults.
     */
    C._legend = function (overrides) {
        var legend = { type: 'scroll', top: 4, itemWidth: 12, itemHeight: 10 };
        if (overrides) {
            for (var k in overrides) {
                if (Object.prototype.hasOwnProperty.call(overrides, k)) legend[k] = overrides[k];
            }
        }
        // `selector: true` adds ECharts' "all" / "inverse" buttons. Worth it
        // once a legend has enough series that isolating one means clicking
        // off eleven others — the term-trends line and the topic river. The
        // labels are ECharts' own English otherwise, so they are translated
        // here rather than left to the library.
        if (legend.selector === true) {
            legend.selector = [
                { type: 'all', title: t('Show all') },
                { type: 'inverse', title: t('Invert selection') }
            ];
        }
        return legend;
    };

    /**
     * A value-axis label in percent, in the page locale: "42%" in English,
     * "42 %" in French (U+202F before the sign), at most one decimal for a
     * fractional tick. The three laïcité panels that wrote `'{value}%'`
     * dropped the French space; this axis used to keep the French space in
     * English too. Extra axisLabel properties (fontSize, …) are merged in.
     */
    /**
     * A tooltip that stays inside its chart, for a panel that can go native
     * fullscreen.
     *
     * The theme's default (`iwac-theme.js`) appends every tooltip to <body>,
     * which is what lets it escape a small chart's `overflow: hidden` grid
     * cell. But in native fullscreen only the fullscreen element and its
     * descendants are drawn — the top layer — so a tooltip living in <body>
     * is rendered behind it and the panel loses its tooltips altogether.
     * Appending to the chart element keeps the tooltip in the top layer, and
     * `confine` keeps it inside the chart's box, which a fullscreen-capable
     * panel is large enough to hold. Every chart in a panel with a fullscreen
     * control routes its tooltip through here; `tests/js/tooltip.test.js`
     * checks the builders and the panel sources.
     *
     * @param {Object} [tooltip]  the chart's own tooltip options
     * @returns {Object} the same object, with `appendTo` and `confine` set
     */
    C._inPanelTooltip = function (tooltip) {
        var out = tooltip || {};
        out.confine = true;
        out.appendTo = inPanel;
        return out;
    };
    function inPanel(chartEl) { return chartEl; }

    C._percentTick = function (v) {
        return (typeof v === 'number' && isFinite(v) && ns.formatNumber)
            ? ns.formatNumber(v / 100, { style: 'percent', maximumFractionDigits: 1 })
            : v;
    };

    C._percentAxisLabel = function (extra) {
        var label = { formatter: function (v) { return C._percentTick(v); } };
        if (extra) {
            for (var k in extra) {
                if (Object.prototype.hasOwnProperty.call(extra, k)) label[k] = extra[k];
            }
        }
        return label;
    };

    /**
     * End truncation, for a label whose START identifies it — a node name in
     * a network. The middle form below suits a category axis whose two ends
     * both matter; on a network it printed "Fête de Tab…hier la fête".
     */
    C._truncateEnd = function (str, maxLen) {
        if (!str || str.length <= maxLen) return str || '';
        return str.slice(0, Math.max(1, maxLen - 1)).replace(/\s+$/, '') + '\u2026';
    };

    C._truncate = function (str, maxLen) {
        if (!str || str.length <= maxLen) return str || '';
        var head = Math.floor((maxLen - 1) / 2);
        var tail = maxLen - 1 - head;
        return str.slice(0, head) + '\u2026' + str.slice(-tail);
    };

    /**
     * Build a label config object for outside-bar value labels whose
     * color stays stable through the emphasis (hover) state. ECharts'
     * default `emphasis.label` inherits from the series `itemStyle`,
     * which means bar charts colored with the IWAC primary token
     * render hover labels in the same orange as the bar, disappearing
     * against any orange-tinted background. Forcing both label.color
     * and emphasis.label.color to an ink token decouples the label
     * text color from the bar fill color.
     *
     * @param {string} [position='right']
     * @returns {{color:string, emphasis:{color:string}}}
     *   (emphasis here is not a valid ECharts label child — callers
     *   splat the returned shape into `label` and separately into
     *   `emphasis.label`.)
     */
    C._stableLabelColor = function () {
        var tokens = (ns.getChartTokens && ns.getChartTokens()) || {};
        return tokens.ink;
    };

    /**
     * A surface-colored halo around bar-value labels. On hover,
     * ECharts paints the emphasized bar over the adjacent area where
     * the label sits, and when both the bar fill and the text color
     * land on similar luminance (e.g. dark ink on orange), the label
     * can visually disappear. Adding a 2px text stroke in the
     * surface color guarantees a readable gap between glyph and
     * background regardless of what paints under it. Applied to
     * both normal and emphasis label states for consistency.
     */
    C._labelHalo = function () {
        var tokens = (ns.getChartTokens && ns.getChartTokens()) || {};
        return {
            textBorderColor: tokens.surface,
            textBorderWidth: 2
        };
    };

    /**
     * Returns primitive values (numbers, not objects) so callers can compose
     * them into fresh option literals each call. Sharing object references
     * across series caused hover-state bugs where ECharts mutated the shared
     * itemStyle/emphasis/blur and other series rendered with broken state.
     */
    C._barDefaults = function (direction) {
        var horizontal = direction === 'horizontal';
        return {
            barMaxWidth: horizontal ? 24 : 28,
            // Square ends, as a printed bar chart has them: the theme took
            // the radius off every corner it draws (2.33), and a bar is a
            // measured length whose end is the value. Kept as a four-corner
            // array because builders `.slice()` it into each series.
            borderRadius: [0, 0, 0, 0]
        };
    };

    /**
     * Value-axis NAME placed vertically along the LEFT edge — the
     * conventional spot for a y-axis title. ECharts' default puts the name
     * at the axis 'end' (floating at the top-left, above the tick labels),
     * which crowds the top of the panel and reads as disconnected on
     * mobile. A centred, 90°-rotated title declutters the top and labels
     * the axis properly. Callers spread this over a `{ type: 'value' }`
     * base; pair it with a left grid gutter of ≥64px (desktop) so the
     * rotated glyph clears the tick numbers — including thousands-scale
     * labels like "6,000" — R.valueChartMedia narrows the gutter + name
     * gap to 42/28px on phones. Validated to stay fully on-canvas at a
     * 360px container width.
     */
    C._valueAxisName = function (name) {
        return {
            name: name,
            nameLocation: 'middle',
            nameRotate: 90,
            nameGap: 50,
            nameTextStyle: { align: 'center' }
        };
    };

    /**
     * A yearly mean with its count beside it, masked where the count is too
     * small to stand for the year: a point under `min` becomes null, which a
     * line series draws as a gap. Two of the module's trend lines plotted
     * every year's mean however few items it averaged, so a year of three
     * articles drew as confidently as one of three hundred (issue #56); the
     * Sentiment Atlas's cross-model trend already left such points out.
     * A missing count masks the point too: a mean nobody can weigh is not
     * drawn as one.
     *
     * @param {Array<number|null>} values
     * @param {Array<number>} counts  aligned with `values`
     * @param {number} min            smallest count that is drawn
     * @returns {Array<number|null>}
     */
    C.maskThinPoints = function (values, counts, min) {
        var floor = Math.max(1, Number(min) || 1);
        return (values || []).map(function (v, i) {
            var n = counts ? counts[i] : null;
            if (v == null || !isFinite(v)) return null;
            return typeof n === 'number' && n >= floor ? v : null;
        });
    };

    /**
     * Axis-trigger tooltip formatter for multi-series charts: a bold,
     * escaped axis-value header, then one line per series row, sorted by
     * value (desc by default) with empty rows dropped — so a 12-series
     * tooltip stays scannable. Only the per-row text is chart-specific;
     * callers supply it via `row(p, dataIndex)` and typically compose
     * `p.marker + ' ' + esc(p.seriesName) + …`.
     *
     * @param {object} opts
     * @param {function(object, number): string} opts.row
     *   Renders one series line. Receives the ECharts param object and the
     *   shared dataIndex; its return value is used verbatim (caller escapes).
     * @param {function(object, number): boolean} [opts.skip]
     *   Drop predicate; defaults to `p.value == null`.
     * @param {'asc'|'desc'} [opts.order='desc']
     *   'asc' for rank-style series where 1 is best (bump charts).
     * @param {number} [opts.missingValue=0]
     *   Stand-in used when comparing rows whose value is null/0 — pass a
     *   large number with order:'asc' so missing ranks sink to the bottom.
     * @returns {function} an ECharts `tooltip.formatter`
     */
    C.sortedAxisTooltip = function (opts) {
        var order = opts.order === 'asc' ? 1 : -1;
        var missing = opts.missingValue != null ? opts.missingValue : 0;
        var skip = opts.skip || function (p) { return p.value == null; };
        return function (params) {
            if (!params || !params.length) return '';
            var i = params[0].dataIndex;
            var lines = ['<strong>'
                + esc(String(params[0].axisValue)) + '</strong>'];
            params.slice().sort(function (a, b) {
                return order * ((a.value || missing) - (b.value || missing));
            }).forEach(function (p) {
                if (skip(p, i)) return;
                lines.push(opts.row(p, i));
            });
            // Optional trailing line for a per-category denominator — the
            // n of the bucket, which is what tells a reader whether a
            // dramatic-looking share rests on 2 documents or 200.
            if (opts.footer) {
                var footer = opts.footer(i, params);
                if (footer) lines.push(footer);
            }
            return lines.join('<br>');
        };
    };

    /* ----------------------------------------------------------------- */
    /*  Ordinal rating ramps                                              */
    /* ----------------------------------------------------------------- */

    /**
     * Polarité (5-point Likert) → CSS colour, read from the
     * `--iwac-vis-sent-*` tokens in iwac-core.css.
     *
     * Polarité is ORDINAL — very positive → very negative — so it must be
     * painted with the diverging ramp, never with the categorical series
     * palette ECharts assigns by default. The sentiment atlas did exactly
     * that for five releases: every polarity panel there stacked the same
     * five buckets in orange / blue / green / red / purple, so the colours
     * carried no order at all AND disagreed with the person, entity and
     * laïcité dashboards, which have always read these tokens. Same five
     * labels, two colour systems, one site.
     *
     * Keys are the RAW French bucket names as they arrive in the
     * precomputed bundles (the same strings `polarity_order` carries);
     * callers translate for display but must look the palette up by the
     * raw key. Read at call time, not at load, so the light/dark swap in
     * dashboard-core repaints without remounting the panel.
     */
    var POLARITY_TOKENS = {
        'Très positif':   '--iwac-vis-sent-pos-strong',
        'Positif':        '--iwac-vis-sent-pos',
        'Neutre':         '--iwac-vis-sent-neutral',
        'Négatif':        '--iwac-vis-sent-neg',
        'Très négatif':   '--iwac-vis-sent-neg-strong',
        'Non applicable': '--iwac-vis-sent-na'
    };

    C.polarityPalette = function () {
        var read = ns.readColorVar || function () { return ''; };
        var out = {};
        Object.keys(POLARITY_TOKENS).forEach(function (label) {
            out[label] = read(POLARITY_TOKENS[label]);
        });
        return out;
    };

    /**
     * The same map for DOM marks, as `var(--iwac-vis-sent-*)` references:
     * a resolved colour written into an inline style keeps the theme it was
     * read in, and nothing repaints DOM on a toggle (issue #57 — the
     * laïcité polarity bands). A reference re-resolves with the cascade.
     */
    C.polarityCssVars = function () {
        var out = {};
        Object.keys(POLARITY_TOKENS).forEach(function (label) {
            out[label] = 'var(' + POLARITY_TOKENS[label] + ')';
        });
        return out;
    };

    /**
     * Centralité (how central Islam and Muslims are to an article) → CSS
     * colour, from the `--iwac-vis-cent-*` tokens.
     *
     * Sequential, not diverging: one hue fading toward the background as
     * the subject becomes more peripheral, ending on the flat border tint
     * for "not addressed at all". Same argument as polarité — the grades
     * are ORDERED, so the categorical series palette encodes nothing.
     *
     * Keys are the raw French bucket names carried by `centrality_order`.
     */
    C.centralityPalette = function () {
        var read = ns.readColorVar || function () { return ''; };
        return {
            'Très central': read('--iwac-vis-cent-1'),
            'Central':      read('--iwac-vis-cent-2'),
            'Secondaire':   read('--iwac-vis-cent-3'),
            'Marginal':     read('--iwac-vis-cent-4'),
            'Non abordé':   read('--iwac-vis-cent-na')
        };
    };

    /**
     * Subjectivité 1–5 → CSS colour, from the `--iwac-vis-subj-*` tokens.
     * Sequential: 1 is factual and nearly the background, 5 is the accent
     * itself. Keys are STRINGS, matching the level names the bundles carry.
     */
    C.subjectivityPalette = function () {
        var read = ns.readColorVar || function () { return ''; };
        return {
            '1': read('--iwac-vis-subj-1'),
            '2': read('--iwac-vis-subj-2'),
            '3': read('--iwac-vis-subj-3'),
            '4': read('--iwac-vis-subj-4'),
            '5': read('--iwac-vis-subj-5')
        };
    };

    /* ----------------------------------------------------------------- */
    /*  THE COLOUR GRAMMAR \u2014 country \u2192 series slot, item type \u2192 --type-*   */
    /*                                                                    */
    /*  One dashboard scroll used to carry four mutually contradictory    */
    /*  grammars for the same six countries: the year timeline coloured   */
    /*  by country from this map; "Items by type, over time" let the same */
    /*  six colours fall through onto CONTENT TYPES (ECharts' default     */
    /*  per-series cycling starts at the same slot 0); "Content by        */
    /*  country" painted every country uniform --primary (one series, so  */
    /*  slot 0 for every bar); and the treemap cycled the palette in tree  */
    /*  order, giving each country a fourth colour. A reader who learned   */
    /*  the legend on panel 1 was punished for it three times.            */
    /*                                                                    */
    /*  There are now exactly two categorical maps on the dashboards, and */
    /*  both live here:                                                   */
    /*                                                                    */
    /*    country \u2192 a FIXED slot of the theme's series scale (below)      */
    /*    item type \u2192 the theme's published --type-* map (C.typeColors),  */
    /*                the same one the badge dots and IwacSearch's result */
    /*                chips read, so a type means one colour site-wide    */
    /*                                                                    */
    /*  Anything else on these pages is a different KIND of encoding and  */
    /*  legitimately looks different: the sentiment/centrality/           */
    /*  subjectivity ramps above are ordinal, and the world map's         */
    /*  choropleth is a sequential count ramp, not a category scale.      */
    /*                                                                    */
    /*  Every chart that encodes country must call C._countryColor, and   */
    /*  every chart that encodes item type must call C.typeColors \u2014 never */
    /*  ECharts' default cycling, which assigns by series ORDER and so    */
    /*  re-means a colour on every chart whose category list differs.     */
    /* ----------------------------------------------------------------- */

    /**
     * Country → palette slot. Slot N is `--series-(N+1)`.
     *
     * | Country        | Slot | Token        | Hue (OKLCH)              |
     * |----------------|------|--------------|--------------------------|
     * | Bénin          | 3    | --series-4   | red, 24°                 |
     * | Burkina Faso   | 6    | --series-7   | blue, 236°               |
     * | Côte d'Ivoire  | 2    | --series-3   | green, 145°              |
     * | Niger          | 7    | --series-8   | brown, 76°               |
     * | Nigeria        | 4    | --series-5   | purple, 312°             |
     * | Togo           | 14   | --series-15  | lavender, 310°, lighter  |
     * | Sénégal        | 13   | --series-14  | green, 161°, darker      |
     *
     * Measured, not assigned in order (2026-10). The map used to take slots
     * 0–6 in turn, which put Bénin (--primary, 36°) beside Niger (red, 24°) at
     * ΔEok 0.054, Burkina Faso (slate, 252°) beside Sénégal (blue, 236°) at
     * 0.051, and Togo on a tan that read 2.17:1 on the light panel. No seven
     * slots of the scale clear the bar with --primary among them, so the
     * countries leave the two admin-tunable leads altogether — which also
     * means a retuned brand seed can no longer move a country's colour. Every
     * pair now sits ≥ 40° apart in hue, or ≥ 0.1 apart in lightness in BOTH
     * themes (Nigeria/Togo, Côte d'Ivoire/Sénégal), and `tests/js/palette.test.js`
     * measures the map against tokens.json, contrast included.
     *
     * Accented and unaccented spellings share a slot: the precomputed bundles
     * carry the raw `country` field, which is not consistently accented, and a
     * country that changed colour between two panels because one generator
     * wrote "Benin" and another "Bénin" would be the same defect by another
     * route.
     *
     * `_dynamicMap` assigns the next free slot to anything unexpected (data
     * drift, a seventh country) so an unknown value still gets a stable colour
     * within the page rather than falling back to slot 0 and colliding with
     * Bénin.
     */
    var COUNTRY_MAP = {
        'Benin':            3,
        'B\u00e9nin':       3,
        'Burkina Faso':     6,
        "C\u00f4te d'Ivoire": 2,
        "Cote d'Ivoire":    2,
        'Niger':            7,
        'Nigeria':          4,
        'Togo':             14,
        'S\u00e9n\u00e9gal': 13,
        'Senegal':          13
    };
    C.COUNTRY_MAP = COUNTRY_MAP;
    // An unexpected country takes the next slot the map does not use.
    var _dynamicIdx = 8;
    var _dynamicMap = {};

    var _mappedSlots = {};
    Object.keys(COUNTRY_MAP).forEach(function (k) { _mappedSlots[COUNTRY_MAP[k]] = true; });

    /** The slot a country occupies, assigning one if it is unknown. */
    C._countrySlot = function (country) {
        if (COUNTRY_MAP[country] != null) return COUNTRY_MAP[country];
        if (_dynamicMap[country] != null) return _dynamicMap[country];
        // Never a slot a known country holds: the map is not contiguous.
        while (_mappedSlots[_dynamicIdx]) _dynamicIdx++;
        _dynamicMap[country] = _dynamicIdx++;
        return _dynamicMap[country];
    };

    C._countryColor = function (country) {
        return ns.getSeriesColor
            ? ns.getSeriesColor(C._countrySlot(country))
            : '';
    };

    /**
     * Raw item-type key → the theme's `--type-*` colour.
     *
     * Keys are the type keys the precomputed bundles carry (the same ones
     * `item_type_<key>` translates for display), so the lookup survives a
     * locale switch. `image` maps to `--type-photograph`: the theme names the
     * token after what the thing IS, the pipeline after its subset.
     *
     * Read at call time, like the ordinal ramps above, so the light/dark swap
     * in dashboard-core repaints without remounting the panel.
     */
    var TYPE_TOKENS = {
        article:     '--type-article',
        publication: '--type-publication',
        document:    '--type-document',
        audiovisual: '--type-audiovisual',
        reference:   '--type-reference',
        image:       '--type-photograph'
    };

    C.typeColors = function () {
        var read = ns.readColorVar || function () { return ''; };
        var out = {};
        Object.keys(TYPE_TOKENS).forEach(function (key) {
            var color = read(TYPE_TOKENS[key]);
            if (color) out[key] = color;
        });
        return out;
    };

    /* ----------------------------------------------------------------- */
    /*  Topics over time — the stacked-area river                         */
    /* ----------------------------------------------------------------- */

    /**
     * Bands a topic river draws before the rest fold into "Other topics".
     * Past a dozen the stack stops being readable and the legend wraps
     * over the plot. Shared by the Topic Explorer and the Periodicals
     * Overview so the two rivers fold at the same place.
     */
    C.RIVER_TOP = 12;

    /**
     * Fold a river's series past `C.RIVER_TOP` into one "Other topics" band
     * (summed per year, `topicId: null`) rather than dropping the tail.
     *
     * @param {Array<{topicId: *, name: string, values: number[]}>} defs  ranked
     * @param {number} yearCount
     * @returns {Array} `defs` itself when it already fits
     */
    C.foldTopicTail = function (defs, yearCount) {
        if (defs.length <= C.RIVER_TOP) return defs;
        var kept = defs.slice(0, C.RIVER_TOP);
        var other = new Array(yearCount);
        for (var i = 0; i < yearCount; i++) other[i] = 0;
        defs.slice(C.RIVER_TOP).forEach(function (d) {
            d.values.forEach(function (v, j) { other[j] += v; });
        });
        kept.push({ topicId: null, name: t('topic_other'), values: other });
        return kept;
    };

    /**
     * Topics over time: one stacked area band per topic def, years on x,
     * percent on y. The axis stays at `max` (100 by default) on purpose: in
     * a probability-weighted river the headroom above the stack is the
     * mass the data does not carry, and rescaling would hide it.
     *
     * @param {Object} opts
     * @param {string[]} opts.years
     * @param {Array<{name: string, values: number[]}>} opts.defs  see foldTopicTail
     * @param {function(Object, number): number} opts.plot  def, year index → percent
     * @param {Object} opts.legend  the ECharts legend
     * @param {number} [opts.max=100]
     * @param {function(Object, number): string} [opts.rowSuffix]  appended to
     *   a tooltip row (def, year index)
     * @param {function(number): string} [opts.footer]  tooltip footer per year
     */
    C.topicRiver = function (opts) {
        var defs = opts.defs;
        var rowSuffix = opts.rowSuffix || function () { return ''; };
        return {
            grid: C._grid({ left: 48, top: 40, bottom: 56 }),
            legend: opts.legend,
            tooltip: {
                trigger: 'axis',
                formatter: C.sortedAxisTooltip({
                    skip: function (p, i) {
                        var def = defs[p.seriesIndex];
                        return !def || !def.values[i];
                    },
                    row: function (p, i) {
                        var def = defs[p.seriesIndex];
                        return p.marker + ' ' + esc(p.seriesName) + ' — '
                            + P.formatPercent(p.value, 1) + rowSuffix(def, i);
                    },
                    footer: opts.footer
                })
            },
            xAxis: {
                type: 'category',
                data: opts.years,
                boundaryGap: false,
                name: t('Year')
            },
            yAxis: {
                type: 'value',
                min: 0,
                max: opts.max != null ? opts.max : 100,
                axisLabel: C._percentAxisLabel()
            },
            dataZoom: C._dataZoom(opts.years.length),
            series: defs.map(function (d) {
                return {
                    name: d.name,
                    type: 'line',
                    stack: 'share',
                    areaStyle: { opacity: 0.85 },
                    lineStyle: { width: 0.5 },
                    symbol: 'none',
                    emphasis: { focus: 'series' },
                    data: d.values.map(function (_v, i) { return opts.plot(d, i); })
                };
            })
        };
    };
})();
