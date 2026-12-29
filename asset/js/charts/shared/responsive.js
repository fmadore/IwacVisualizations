/**
 * IWAC Visualizations — Responsive helpers
 *
 * Breakpoint constants (single source of truth for JS) and reusable
 * ECharts media-query presets that chart builders merge into their option
 * objects via R.withMedia().
 *
 * Load order: after panels.js, before chart-options.js.
 */
(function () {
    'use strict';

    var ns = window.IWACVis = window.IWACVis || {};
    var P = ns.panels;
    var R = ns.responsive = ns.responsive || {};

    /* ----------------------------------------------------------------- */
    /*  Breakpoint constants                                              */
    /* ----------------------------------------------------------------- */

    /**
     * The theme's six published breakpoints, px — tokens.json `breakpoints`,
     * which `npm run lint:theme` holds this object to (a module rule in
     * scripts/check-theme-tokens.js). It said `sm: 640` while the theme, and
     * every stylesheet here, reflow at 600, so a chart 600–640 px wide was
     * BUILT non-compact (P.isCompact, < 600) and then given the phone
     * overrides by its media rules.
     */
    R.BP = { xs: 400, sm: 600, md: 768, lg: 1024, xl: 1200, xxl: 1460 };

    /**
     * The `maxWidth` of an ECharts media rule for "below `name`". ECharts'
     * maxWidth is inclusive, so the below half of a breakpoint ends one pixel
     * short of it — the same contract the stylesheets keep (`max-width` at
     * breakpoint − 1), and the reason a width can never match both halves.
     */
    R.below = function (name) {
        return R.BP[name] - 1;
    };

    /* ----------------------------------------------------------------- */
    /*  ECharts media presets                                              */
    /* ----------------------------------------------------------------- */

    R.gridMedia = [
        {
            query: { maxWidth: R.below('sm') },
            option: {
                grid: { left: 24, right: 12, top: 36, bottom: 24 }
            }
        }
    ];

    /* R.gridMedia for a horizontal bar chart with outside value labels: the
     * same phone grid, but keeping the right gutter the labels need
     * (C._valueLabelGutter). gridMedia's `right: 12` clipped the longest
     * bar's figure exactly where the canvas is narrowest. */
    R.barGridMedia = function (right) {
        // Fewer figures along the value axis: five of them ran together as
        // "120015001800" in the 160px a phone leaves the bars.
        return R.gridMedia.map(function (rule) {
            var grid = {};
            Object.keys(rule.option.grid).forEach(function (key) { grid[key] = rule.option.grid[key]; });
            grid.left = 8;
            grid.right = right;
            return { query: rule.query, option: { grid: grid, xAxis: { splitNumber: 3 } } };
        });
    };

    R.labelMedia = function (opts) {
        opts = opts || {};
        var smWidth = opts.smWidth || 100;
        var smFontSize = opts.smFontSize || P.AXIS_FONT_SM || 13;
        return [
            {
                query: { maxWidth: R.below('sm') },
                option: {
                    yAxis: {
                        axisLabel: {
                            width: smWidth,
                            fontSize: smFontSize,
                            overflow: 'truncate'
                        }
                    }
                }
            }
        ];
    };

    /* Mobile preset for vertical value charts (timeline / stacked bar).
     * Three jobs the blunt gridMedia couldn't do for these charts:
     *   1. keep a left gutter (42px) wide enough for the rotated y-axis
     *      NAME so "Count"/"Nombre" doesn't clip off the left edge;
     *   2. when a bottom dataZoom slider is present, reserve enough bottom
     *      space (60px) and shrink the slider so the x-axis NAME sits ABOVE
     *      the slider instead of dropping into the track (the overlap bug
     *      on phones — gridMedia forced bottom:24 under a 36px nameGap);
     *   3. shrink axis-name + tick fonts to 10px so the narrow canvas
     *      breathes.
     * Validated at 360px container width: rotated name fully on-canvas,
     * ~18px clearance between the x-axis name and the slider. */
    R.valueChartMedia = function (opts) {
        opts = opts || {};
        var hasZoom = !!opts.hasZoom;
        var axisFont = P.AXIS_FONT_SM || 13;
        var rule = {
            query: { maxWidth: R.below('sm') },
            option: {
                grid: { left: 42, right: 14, top: 34, bottom: hasZoom ? 60 : 36, containLabel: true },
                xAxis: { nameGap: hasZoom ? 28 : 22, axisLabel: { fontSize: axisFont } },
                yAxis: { nameGap: 28, nameTextStyle: { fontSize: axisFont }, axisLabel: { fontSize: axisFont } }
            }
        };
        if (hasZoom) {
            rule.option.dataZoom = [{ bottom: 4, height: 14 }];
        }
        return [rule];
    };

    /* ----------------------------------------------------------------- */
    /*  Merge utility                                                     */
    /* ----------------------------------------------------------------- */

    // ECharts merges media options into the current model; it does not
    // restore baseOption when the last query stops matching. Restore only
    // properties touched by a media rule, so zoom windows, legend selection
    // and series data remain the reader's. Null clears a mobile-only value
    // and lets ECharts inherit its normal theme/default text styling again.
    function mediaDefaults(base, override, target) {
        Object.keys(override).forEach(function (key) {
            var value = override[key];
            var original = base && base[key];
            if (value && typeof value === 'object') {
                var array = Array.isArray(value);
                if (!target[key] || typeof target[key] !== 'object') target[key] = array ? [] : {};
                mediaDefaults(original, value, target[key]);
            } else {
                target[key] = original === undefined ? null : original;
            }
        });
        return target;
    }

    R.withMedia = function (baseOption /*, mediaArray1, mediaArray2, ... */) {
        var allRules = [];
        for (var i = 1; i < arguments.length; i++) {
            var arr = arguments[i];
            if (Array.isArray(arr)) {
                for (var j = 0; j < arr.length; j++) {
                    allRules.push(arr[j]);
                }
            }
        }
        if (allRules.length === 0) return baseOption;
        if (!allRules.some(function (rule) { return !rule.query; })) {
            var defaults = {};
            allRules.forEach(function (rule) { mediaDefaults(baseOption, rule.option || {}, defaults); });
            allRules.push({ option: defaults });
        }
        return { baseOption: baseOption, media: allRules };
    };
})();
