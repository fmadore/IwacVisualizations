/**
 * IWAC Visualizations — Shared ECharts option builders (pie, hierarchical, scatter, heatmap, wordcloud)
 *
 * Split out of chart-options.js (v0.23.0) so each chart family lives in
 * a file small enough to reason about. Every file extends the same
 * `IWACVis.chartOptions` (`C`) namespace and depends on the shared
 * private helpers (`C._grid`, `C._countryColor`, …) defined in
 * chart-options.js, which the asset partial loads first.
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

    var t = P.t;
    var fmt = P.formatNumber;
    var esc = P.escapeHtml;
    var R = ns.responsive;

    /* ----------------------------------------------------------------- */
    /*  Label-ink contrast helpers (treemap)                              */
    /* ----------------------------------------------------------------- */

    /** Parse any ECharts-accepted colour string to [r,g,b], or null. */
    function _rgb(color) {
        if (typeof color !== 'string' || !color) return null;
        if (typeof echarts !== 'undefined' && echarts.color && echarts.color.parse) {
            var p = echarts.color.parse(color);
            if (p) return [p[0], p[1], p[2]];
        }
        return null;
    }

    /** WCAG relative luminance of an [r,g,b] triple. */
    function _relLum(rgb) {
        var c = [];
        for (var i = 0; i < 3; i++) {
            var v = rgb[i] / 255;
            c.push(v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
        }
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    }

    /** WCAG contrast ratio between two [r,g,b] triples. */
    function _contrast(a, b) {
        var la = _relLum(a);
        var lb = _relLum(b);
        return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    }

    /** AA for body-size text. The floor for anything drawn as glyphs. */
    var TEXT_CONTRAST_MIN = 4.5;

    /**
     * The readable ink for text drawn ON a filled shape: whichever of the
     * theme's two extremes — `--surface` (near-white in light, near-black in
     * dark) and `--ink-strong` (its opposite in both) — wins on contrast
     * against that shape's own colour.
     *
     * Picking between the two needs no light/dark branch and re-themes for
     * free when the render callback re-runs. Memoised, because callers run it
     * per label and shapes repeat hues.
     *
     * The treemap has done this per tile since v1.53; the segmented bar was
     * still hardcoding `'#fff'`, which measures 3.15:1 on the palette's
     * orange and worse on its light tints.
     *
     * Private: the segmented bar and the heatmap matrix's cell labels
     * are its callers.
     *
     * @param {string} background  the fill the text sits on
     * @returns {string} a colour, or '' when tokens cannot be resolved
     */
    var _inkOnCache = {};
    function inkOn(background) {
        if (!background) return '';
        var tokens = (ns.getChartTokens && ns.getChartTokens()) || {};
        var knockout = tokens.surface;
        var deepInk = tokens.inkStrong;
        // The two extremes are theme-dependent, so they are part of the key:
        // a theme swap misses the cache instead of serving the old answer.
        var key = background + '|' + knockout + '|' + deepInk;
        var hit = _inkOnCache[key];
        if (hit !== undefined) return hit;
        var bg = _rgb(background);
        var koRgb = _rgb(knockout);
        var deepRgb = _rgb(deepInk);
        var picked = '';
        if (bg && koRgb && deepRgb) {
            picked = _contrast(deepRgb, bg) > _contrast(koRgb, bg) ? deepInk : knockout;
        }
        _inkOnCache[key] = picked;
        return picked;
    }

    /**
     * The series-palette slots that may be used as TEXT on `backdrop`, in
     * palette order.
     *
     * The categorical scale is built for filled marks — a bar carries its
     * meaning at any luminance, and only its label has to be readable. Glyphs
     * are the mark, so a slot that is fine as a 40px bar can be illegible as
     * 12px type: measured against the light panel, 13 of the 20 slots sit
     * under 4.5:1, and against the dark panel a different 5 do. There is no
     * single subset that works in both.
     *
     * So it is computed, per theme, per call — never listed. A hardcoded list
     * would be correct exactly until the next palette edit, and would then be
     * wrong silently, which is the failure mode this whole module's token
     * guards exist to prevent. Falls back to the ink token when nothing
     * qualifies (degraded mode with no resolvable tokens), because
     * monochrome-and-readable beats varied-and-not.
     *
     * @param {string} backdrop  resolved background colour of the host
     * @param {string} [ink]     fallback when no slot qualifies
     * @returns {Array<string>} at least one colour
     */
    C.readableInks = function (backdrop, ink) {
        var bg = _rgb(backdrop);
        var palette = (ns.getPalette && ns.getPalette()) || [];
        var out = bg ? palette.filter(function (c) {
            var rgb = _rgb(c);
            return rgb && _contrast(rgb, bg) >= TEXT_CONTRAST_MIN;
        }) : [];
        return out.length ? out : [ink || palette[0] || ((ns.getChartTokens && ns.getChartTokens()) || {}).ink];
    };

    /* ----------------------------------------------------------------- */
    /*  Pie (donut)                                                       */
    /* ----------------------------------------------------------------- */

    /** Smallest share, in percent, a slice needs to be labelled on the chart. */
    var PIE_LABEL_MIN = 5;

    /**
     * Donut pie chart. Used for language distribution on both overview
     * blocks. Slices of 5% and over are labelled on the chart; a smaller one
     * has neither label nor leader line. On a phone no slice is labelled and
     * the legend carries the shares: there the labels had 40px a side and
     * read "Peo…" over "56.…".
     *
     * @param {Array<Object>} entries
     * @param {Object} [opts]
     * @param {string} [opts.nameKey='name']
     * @param {string} [opts.valueKey='count']
     */
    C.pie = function (entries, opts) {
        opts = opts || {};
        var nameKey = opts.nameKey || 'name';
        var valueKey = opts.valueKey || 'count';
        var total = (entries || []).reduce(function (sum, e) {
            return sum + (Number(e[valueKey]) || 0);
        }, 0);
        var shares = {};
        var data = (entries || []).map(function (e) {
            var share = total > 0 ? (Number(e[valueKey]) || 0) / total * 100 : 0;
            shares[e[nameKey]] = share;
            var item = { name: e[nameKey], value: e[valueKey] };
            if (share < PIE_LABEL_MIN) item.labelLine = { show: false };
            return item;
        });

        var base = {
            tooltip: {
                trigger: 'item',
                formatter: function (p) {
                    return '<strong>' + esc(p.name) + '</strong><br>'
                        + fmt(p.value) + ' (' + P.formatPercent(p.percent, 1) + ')';
                }
            },
            legend: {
                orient: 'vertical',
                left: 'right',
                top: 'middle',
                itemWidth: 12,
                itemHeight: 10
            },
            series: [{
                type: 'pie',
                radius: ['40%', '68%'],
                center: ['38%', '50%'],
                avoidLabelOverlap: true,
                label: {
                    show: true,
                    formatter: function (p) {
                        return p.percent >= PIE_LABEL_MIN ? p.name + '\n' + P.formatPercent(p.percent, 1) : '';
                    }
                },
                emphasis: {
                    label: { show: true, fontWeight: 'bold' }
                },
                labelLine: { show: true },
                data: data
            }]
        };

        var pieMedia = [
            {
                query: { maxWidth: R ? R.below('sm') : 599 },
                option: {
                    legend: {
                        orient: 'horizontal',
                        left: 'center',
                        bottom: 0,
                        top: null,
                        right: null,
                        formatter: function (name) {
                            return P.labelled(name, P.formatPercent(shares[name] || 0, 1));
                        }
                    },
                    series: [{
                        center: ['50%', '36%'],
                        radius: ['32%', '62%'],
                        label: { show: false },
                        labelLine: { show: false }
                    }]
                }
            }
        ];

        return R && R.withMedia
            ? R.withMedia(base, pieMedia)
            : base;
    };

    /* ----------------------------------------------------------------- */
    /*  Treemap                                                           */
    /* ----------------------------------------------------------------- */

    /**
     * Hierarchical, fully-nested treemap. Every level renders at once \u2014
     * parent groups carry a tinted header bar (`upperLabel`) and leaves
     * are saturation-shaded tints of their ancestor, so the structure
     * (country \u203a type \u203a source) reads on first sight instead of behind a
     * `leafDepth` drill-down. Clicking a parent still zooms into it; the
     * breadcrumb climbs back out.
     *
     * Defensive sanitization is preserved \u2014 ECharts 6 crashes
     * (`Cannot set properties of undefined (setting '2')`) when:
     *   - levels[] is shorter than the actual tree depth
     *   - non-leaf nodes carry `children: []`
     *   - parents are missing `value`
     *
     * We sanitize the tree, track its depth, and build exactly
     * `maxDepth + 1` `levels` entries so the array can never be too short
     * for the rendered depth.
     *
     * @param {Object} tree { name, children: [...] }
     * @param {Object} [opts]
     * @param {string} [opts.rootName]
     * @param {function(string): string} [opts.colorFor]
     *   Fixes the colour of each FIRST-LEVEL node by name. Without it ECharts
     *   cycles the palette in tree order, so a country's colour here depended
     *   on where it happened to sort — a fourth grammar for the same six
     *   countries on a page that already had three. Pass `C._countryColor`
     *   whenever the top level is countries. Deeper levels stay
     *   saturation-shaded tints of their ancestor, which is what makes the
     *   nesting readable, so the fix stops at depth 1 by design.
     */
    C.treemap = function (tree, opts) {
        opts = opts || {};
        var tokens = (ns.getChartTokens && ns.getChartTokens()) || {};
        var surfaceColor  = tokens.surface;
        var surfaceRaised = tokens.surfaceRaised  || surfaceColor;
        var inkLight      = tokens.inkLight;
        var borderColor   = tokens.border;
        var fontFamily    = tokens.fontFamily     || 'sans-serif';

        // Label ink is chosen PER TILE, from the two token-resolved extremes
        // the theme already gives us. Tiles are ECharts' own colours — the
        // series palette at the first visible level, saturation-shaded tints
        // below it — and they land mid-tone in BOTH themes (measured: #eb663d,
        // #ce4115, #597ca3, #73b598), so no single label colour clears 4.5:1
        // everywhere. A flat '#fff' (what this used to hardcode) measured
        // 3.15:1 on #eb663d and 1.02:1 where the tile grid thins out to
        // surface; a flat ink token would fail the deep slates just as badly.
        //
        // `surface` is the knockout colour (near-white in light, near-black in
        // dark) and `inkStrong` is its opposite in both — so picking whichever
        // wins on contrast needs no light/dark branch, and re-themes for free
        // when the render callback re-runs on toggle.
        var knockout = tokens.surface;
        var deepInk  = tokens.inkStrong;
        var koRgb    = _rgb(knockout);
        var deepRgb  = _rgb(deepInk);

        // Memoised: the formatters run once per node and tiles repeat hues.
        var inkCache = {};
        function inkFor(tileColor) {
            if (!koRgb || !deepRgb) return '';
            var hit = inkCache[tileColor];
            if (hit !== undefined) return hit;
            var tile = _rgb(tileColor);
            var pick = (tile && _contrast(deepRgb, tile) > _contrast(koRgb, tile)) ? 'd' : '';
            inkCache[tileColor] = pick;
            return pick;
        }

        // A 2px stroke in the OPPOSITE extreme. It buys no WCAG credit (the
        // ratios above are glyph-vs-tile) but it keeps 12px text crisp on the
        // mid-tones where the two candidates run close.
        function halo(deep) {
            var base = deep ? knockout : deepInk;
            var alpha = deep ? 0.45 : 0.34;
            return (typeof echarts !== 'undefined' && echarts.color && echarts.color.modifyAlpha)
                ? echarts.color.modifyAlpha(base, alpha)
                : (deep ? 'rgba(255, 255, 255, 0.45)' : 'rgba(0, 0, 0, 0.34)');
        }
        function leafInk(deep, size, pad, weight) {
            var style = {
                fontFamily: fontFamily, fontSize: size,
                color: deep ? deepInk : knockout,
                textBorderColor: halo(deep), textBorderWidth: 2
            };
            if (pad) style.padding = pad;
            if (weight) style.fontWeight = weight;
            return style;
        }
        function headerInk(deep) {
            var style = leafInk(deep, P.AXIS_FONT_SM || 13, null, 600);
            style.overflow = 'truncate';
            return style;
        }
        // Group headers all share one backdrop — the border strip — so their
        // ink is decided once rather than per node.
        var headerKey = inkFor(surfaceColor);

        // Abbreviate big counts for in-tile labels (4804 -> "4.8K" / "4,8 k",
        // in the page locale); the tooltip still carries the exact figure
        // via `fmt`.
        function shortNum(n) {
            return P.formatCompact(Number(n) || 0);
        }

        function sanitize(node, depth, depthRef) {
            if (!node || typeof node !== 'object') return null;
            depthRef.max = Math.max(depthRef.max, depth);
            var kids = node.children;
            if (Array.isArray(kids) && kids.length > 0) {
                var cleanKids = [];
                for (var i = 0; i < kids.length; i++) {
                    var c = sanitize(kids[i], depth + 1, depthRef);
                    if (c) cleanKids.push(c);
                }
                if (cleanKids.length > 0) {
                    return { name: node.name || '', children: cleanKids };
                }
            }
            if (node.value != null && Number(node.value) > 0) {
                return { name: node.name || '', value: Number(node.value) };
            }
            return null;
        }

        var depthRef = { max: 0 };
        var sanitized = sanitize(tree || { children: [] }, 0, depthRef);
        var children = (sanitized && sanitized.children) || [];
        var maxDepth = Math.max(1, depthRef.max);

        /**
         * Colour the whole tree explicitly: first level from the caller's map
         * (or the series palette in order, which is what ECharts would have
         * done), every level below it a tint of its ancestor MIXED TOWARD THE
         * SURFACE.
         *
         * The direction is the point. ECharts' `colorSaturation` ramp — what
         * this used to lean on — moves descendants toward MID luminance from
         * whichever end their parent sits at: in light the slate ran
         * #394f68 → #587aa1 (getting lighter), in dark it ran #708093 →
         * #5f6e7e (getting darker), and both converge on L≈0.45. That is the
         * crossover band where neither ink extreme clears 4.5:1, which is why
         * the contrast-PICKED ink of 1.51.0 still left five dark tiles at
         * 4.29-4.49:1 (measured on the rig, not the token hexes — ECharts
         * shades what it draws). Mixing toward `--surface` instead moves every
         * descendant away from the band in BOTH themes: paler on a light page,
         * deeper on a dark one, and the ink that was already winning wins by
         * more. Same visual grammar — descendants read as tints of their
         * ancestor — opposite luminance direction.
         *
         * This is the treemap's form of the rule the token guard enforces in
         * CSS: never build a ramp on a value that does not flip with the
         * theme.
         */
        var seriesPalette = (ns.getPalette && ns.getPalette()) || [];
        function mixToward(color, target, t) {
            var a = _rgb(color);
            var b = _rgb(target);
            if (!a || !b) return color;
            return 'rgb(' + [0, 1, 2].map(function (i) {
                return Math.round(a[i] + (b[i] - a[i]) * t);
            }).join(', ') + ')';
        }
        function paint(node, depth, base) {
            // Every level is mixed from the FIRST-level colour, never from the
            // level above it — compounding the mix would wash level 3 out to
            // the surface itself.
            // 0.20 per level: enough to separate three levels, mild enough
            // that a leaf still reads as its country's colour.
            var color = depth === 1
                ? base
                : mixToward(base, surfaceColor, Math.min(0.6, 0.2 * (depth - 1)));
            var out = { name: node.name };
            if (color) out.itemStyle = { color: color };
            if (node.value != null) out.value = node.value;
            if (node.children) {
                out.children = node.children.map(function (kid) {
                    return paint(kid, depth + 1, base);
                });
            }
            return out;
        }
        children = children.map(function (node, i) {
            var base = (typeof opts.colorFor === 'function' && opts.colorFor(node.name))
                || seriesPalette[i % (seriesPalette.length || 1)];
            return paint(node, 1, base);
        });

        // Per-depth styling. ECharts indexes `levels` from the root (0)
        // down and THROWS when the array is shorter than the rendered
        // depth \u2014 so emit exactly `maxDepth + 1` entries.
        //
        //   depth 0          root container \u2014 no header, widest gaps
        //   1 .. maxDepth-1  parent groups \u2014 tinted header bar (upperLabel)
        //   maxDepth         leaves \u2014 colour tiles
        //
        // Colour is NOT set here any more: `paint()` above writes an explicit
        // itemStyle on every node, which is what lets the tint ramp run toward
        // the surface instead of toward mid luminance. A `colorSaturation`
        // range at this level would override those per-node colours.
        var levels = [];
        for (var d = 0; d <= maxDepth; d++) {
            var isRoot = d === 0;
            var isLeaf = d === maxDepth;
            levels.push({
                upperLabel: { show: !isRoot && !isLeaf },
                itemStyle: {
                    borderColor: surfaceColor,
                    borderWidth: isRoot ? 0 : 1,
                    gapWidth: isRoot ? 4 : 2
                }
            });
        }

        // Flat depth-1 trees (e.g. the topic treemap) have no parent level
        // to label, so the header bar stays off there.
        var hasHeaders = maxDepth >= 2;

        return {
            tooltip: {
                formatter: function (info) {
                    var path = info.treePathInfo || [];
                    var crumbs = path.slice(1).map(function (p) { return esc(p.name); }).join(' \u203a ');
                    return crumbs + '<br><strong>' + fmt(info.value) + '</strong>';
                }
            },
            series: [{
                type: 'treemap',
                name: opts.rootName || (tree && tree.name) || 'Root',
                roam: false,
                nodeClick: 'zoomToNode',
                left: 2, top: 2, right: 2, bottom: 26,
                breadcrumb: {
                    show: true,
                    bottom: 4,
                    height: 20,
                    emptyItemWidth: 18,
                    itemStyle: {
                        color: surfaceRaised,
                        borderColor: borderColor,
                        borderWidth: 1,
                        textStyle: { color: inkLight, fontFamily: fontFamily }
                    },
                    emphasis: { itemStyle: { color: borderColor } }
                },
                // Leaf labels: name over abbreviated count, anchored
                // top-left. The formatter picks the rich style — plain (`n`/
                // `v`, knockout ink) or `d`-suffixed (deep ink) — from the
                // tile colour ECharts hands it as `p.color`.
                //
                // The count line used to be dimmed to 0.82 alpha. Dropped:
                // alpha-blending the ink INTO the tile costs about a full
                // contrast point (5.5:1 -> 4.4:1 on #eb663d), which is the
                // difference between passing and failing AA on a 11px label.
                // Size and the name's own weight carry the hierarchy instead.
                label: {
                    show: true,
                    position: 'insideTopLeft',
                    overflow: 'truncate',
                    lineHeight: 17,
                    padding: [3, 4, 0, 4],
                    formatter: function (p) {
                        var k = inkFor(p.color);
                        return '{n' + k + '|' + p.name + '}\n{v' + k + '|' + shortNum(p.value) + '}';
                    },
                    rich: {
                        n:  leafInk(false, P.AXIS_FONT_SM || 13, null, 600),
                        v:  leafInk(false, P.AXIS_FONT_SM || 13, [1, 0, 0, 0]),
                        nd: leafInk(true, P.AXIS_FONT_SM || 13, null, 600),
                        vd: leafInk(true, P.AXIS_FONT_SM || 13, [1, 0, 0, 0])
                    }
                },
                // Parent headers: bold name + abbreviated count.
                //
                // These do NOT sit on the group's own colour, which is why
                // `p.color` is the wrong reference here and the leaf rule
                // cannot just be reused. ECharts reserves `upperLabel.height`
                // out of the node's BORDER area and paints that strip with
                // `itemStyle.borderColor` — `surfaceColor` for us. So the
                // header ink is chosen once, against the surface: knockout on
                // surface is 1.0:1, so this always resolves to the deep ink,
                // and the headers read as ordinary ink on the panel. That is
                // the pair the Phase-1 probe caught at 1.02:1, visible only
                // because the halo outlined otherwise-white-on-white text.
                //
                // `overflow` is repeated inside the rich styles because the
                // parent-level setting does not reach rich segments.
                upperLabel: {
                    show: hasHeaders,
                    height: 24,
                    overflow: 'truncate',
                    formatter: function (p) {
                        return '{u' + headerKey + '|' + p.name + '   ' + shortNum(p.value) + '}';
                    },
                    rich: {
                        u:  headerInk(false),
                        ud: headerInk(true)
                    }
                },
                itemStyle: { borderColor: surfaceColor, borderWidth: 1, gapWidth: 2 },
                levels: levels,
                data: children
            }]
        };
    };

    /* ----------------------------------------------------------------- */
    /*  Gantt (custom series — horizontal bars on a time axis)            */
    /* ----------------------------------------------------------------- */

    /**
     * Newspaper coverage Gantt. Each entry is drawn as a horizontal bar
     * from year_min to year_max on the x-axis, with the y-axis indexing
     * by newspaper name. Filtering by country / type is done by the
     * caller BEFORE invoking this builder.
     *
     * @param {Array<Object>} entries
     *   Each: { name, country?, countries?, type, year_min, year_max, total }.
     *   A bar is coloured by `country` (its fixed palette slot) only when the
     *   row HAS one — a newspaper, a located place. A row without one (an
     *   index person, subject or event, which the index-overview generator
     *   now ships with a `countries` list instead, or a place outside the
     *   IWAC countries) is drawn in `opts.unassignedColor`, never in a slot
     *   that means some country on the same page. `countries` is listed in
     *   the tooltip.
     * @param {Object} [opts]
     * @param {string} [opts.unassignedColor]  Fill for a row with no
     *   `country`. Default: the theme's muted ink.
     * @param {number} [opts.windowSize=20]
     *   Rows the default view shows, and the hard cap on the zoom window.
     *   Above this the y-axis gets a slider — which is a SILENT truncation on
     *   its own, so any caller passing more rows than this should also render
     *   a `P.buildWindowDisclosure` note saying how many of how many. The
     *   slider only ever SCROLLS that window (see `maxValueSpan` below); the
     *   disclosure's button is the one thing that widens it.
     * @param {boolean} [opts.expanded=false]
     *   Drop the window and draw every row. The caller must give the chart
     *   host the height to hold them (`C.ganttHeight`) — an 84-row Gantt in a
     *   320px box is unreadable in a different way.
     * @param {string} [opts.totalLabel]  the table's heading for `total`, for
     *   rows that count something other than items (default 'Items')
     */
    /**
     * Y-label gutter, reserved EXPLICITLY rather than by `containLabel`.
     *
     * `grid.containLabel` is supposed to grow the gutter to hold the axis
     * labels. Measured on the rig it does not, reliably: with the same 82
     * names and the same `axisLabel.width: 160`, the collapsed 20-row window
     * got a 160px gutter and the expanded 82-row view got 121px. ECharts
     * truncated the labels to the declared 160 and then drew them
     * right-aligned into 121, so five of the longest press runs lost their
     * FIRST characters off the left edge of the canvas — "Agence Togolaise de
     * Presse" rendered as "e Togolaise de Presse", and "Bulletin d'information
     * du CNI" managed to be clipped at the left AND ellipsised at the right in
     * the same label.
     *
     * A truncation the reader can see is fine; one that eats the beginning of
     * a title is not — the beginning is what makes it identifiable. So the
     * gutter is reserved by us and the label width is what fits it, in every
     * state and at every width, which is exactly what `containLabel` was
     * being trusted to work out.
     */
    var GANTT_LABEL_W = 160;
    var GANTT_LABEL_W_SM = 100;
    var GANTT_LABEL_GAP = 16; // axis gap + outer margin

    C.gantt = function (entries, opts) {
        opts = opts || {};
        var windowSize = opts.windowSize || 20;
        var expanded = !!opts.expanded;
        var list = (entries || []).slice();
        var names = list.map(function (e) { return e.name; });
        var data = list.map(function (e, i) {
            return {
                value: [i, e.year_min, e.year_max],
                entry: e
            };
        });

        var yearMin = Infinity;
        var yearMax = -Infinity;
        list.forEach(function (e) {
            if (e.year_min != null && e.year_min < yearMin) yearMin = e.year_min;
            if (e.year_max != null && e.year_max > yearMax) yearMax = e.year_max;
        });
        if (!isFinite(yearMin)) yearMin = 1900;
        if (!isFinite(yearMax)) yearMax = new Date().getFullYear();

        // Is a vertical slider being drawn? Both the base grid's right gutter
        // and the phone media block have to know: the slider is an overlay
        // ECharts positions against the CONTAINER, not the grid, so a gutter
        // narrower than the slider puts it on top of the bars.
        var windowed = !expanded && list.length > windowSize;

        var tokens = (ns.getChartTokens && ns.getChartTokens()) || {};
        // modifyAlpha rather than string-concat an '36' hex-alpha suffix —
        // the latter only worked for hex tokens and silently broke the
        // stroke (producing e.g. `rgb(210,213,203)36`, an invalid color)
        // once iwac-theme.js started emitting rgb() via the probe-based
        // resolver. 0.21 ≈ 21% matches the previous `36` hex alpha.
        var strokeColor = (tokens.border && echarts && echarts.color && echarts.color.modifyAlpha)
            ? echarts.color.modifyAlpha(tokens.border, 0.21)
            : 'rgba(0,0,0,0.13)';
        var unassigned = opts.unassignedColor || tokens.muted;

        function renderItem(params, api) {
            var yIndex = api.value(0);
            var start = api.coord([api.value(1), yIndex]);
            var end = api.coord([api.value(2) + 1, yIndex]);
            var height = api.size([0, 1])[1] * 0.6;
            var width = Math.max(2, end[0] - start[0]);
            var entry = data[params.dataIndex] && data[params.dataIndex].entry;
            var color = (entry && entry.country) ? C._countryColor(entry.country) : unassigned;
            return {
                type: 'rect',
                shape: {
                    x: start[0],
                    y: start[1] - height / 2,
                    width: width,
                    height: height,
                    r: 2
                },
                style: { fill: color, stroke: strokeColor }
            };
        }

        // The bars are a custom series, which no table can be read off: say
        // what the rows are. Every row, not only the window's.
        function ganttRows() {
            function place(e) {
                return e.country || (e.countries && e.countries.length ? e.countries.join(', ') : null);
            }
            var withPlace = list.some(place);
            var withTotal = list.some(function (e) { return e.total != null; });
            var columns = [
                { label: t('Name'), numeric: false },
                { label: t('First year'), numeric: true, year: true },
                { label: t('Last year'), numeric: true, year: true }
            ];
            if (withPlace) columns.push({ label: t('Country'), numeric: false });
            if (withTotal) columns.push({ label: opts.totalLabel || t('Items'), numeric: true });
            return {
                columns: columns,
                rows: list.map(function (e) {
                    var row = [e.name, e.year_min, e.year_max];
                    if (withPlace) row.push(place(e));
                    if (withTotal) row.push(e.total);
                    return row;
                })
            };
        }

        var base = {
            iwacRows: list.length ? ganttRows : undefined,
            grid: C._grid({
                left: GANTT_LABEL_W + GANTT_LABEL_GAP,
                right: 48,
                bottom: 56,
                containLabel: false
            }),
            tooltip: {
                formatter: function (p) {
                    var entry = (data[p.dataIndex] || {}).entry || {};
                    var lines = [
                        '<strong>' + esc(entry.name || '') + '</strong>',
                        (entry.year_min || '?') + ' \u2013 ' + (entry.year_max || '?')
                    ];
                    if (entry.country) {
                        lines.push(esc(entry.country));
                    } else if (entry.countries && entry.countries.length) {
                        lines.push(esc(entry.countries.join(', ')));
                    }
                    if (entry.type) {
                        // A newspaper row carries an item type ('article'),
                        // an index row its entity type ('Personnes'); a raw
                        // key on the page is what either miss used to print.
                        var typeLabel = P.translateKeyed('item_type_', entry.type);
                        if (typeLabel === entry.type) typeLabel = P.translateKeyed('entity_type_', entry.type);
                        lines.push(esc(typeLabel));
                    }
                    if (entry.total != null) {
                        lines.push(t('items_count', { count: Number(entry.total) || 0 }));
                    }
                    return lines.join('<br>');
                }
            },
            xAxis: {
                type: 'value',
                min: yearMin,
                max: yearMax + 1,
                interval: Math.max(1, Math.ceil((yearMax - yearMin) / 10)),
                // Years must render as "1961", not "1,961". A '{value}'
                // string template still runs ECharts' number formatter,
                // which applies locale thousand separators on a value
                // axis; a function returning the raw integer is the only
                // reliable override.
                axisLabel: { formatter: function (v) { return String(Math.round(v)); } },
                name: t('Year'),
                nameLocation: 'middle',
                nameGap: 28
            },
            yAxis: {
                type: 'category',
                data: names,
                inverse: true,
                axisTick: { show: false },
                // `interval: 0` — label EVERY row in the window. ECharts'
                // default 'auto' drops labels until they stop colliding,
                // which on the 20-row window meant every other newspaper
                // went unnamed: half the visible bars were anonymous
                // coloured strips in a chart whose whole subject is WHICH
                // papers ran WHEN. The window is now sized so the rows fit,
                // so there is nothing to thin out.
                //
                // `hideOverlap` is the floor under that promise. `interval: 0`
                // asks for all of them unconditionally, so if a row ever gets
                // less pitch than a label needs, the labels do not thin — they
                // pile, and 84 names stack into one unreadable smear down the
                // axis. Not hypothetical: that is what the reader saw whenever
                // the zoom below was widened past the height the host had been
                // given. The zoom can no longer do that, and if some future
                // caller finds another way, this drops the labels that collide
                // instead of drawing the smear.
                axisLabel: {
                    width: GANTT_LABEL_W,
                    overflow: 'truncate',
                    interval: 0,
                    hideOverlap: true
                }
            },
            // Windowed unless the caller expanded it. `end` is the share of
            // the rows the first screenful covers — the same arithmetic as
            // before, but now driven by the window size the caller also
            // discloses, instead of a bare 20 that appeared nowhere in the UI.
            //
            // `maxValueSpan` is what keeps the two escape routes from
            // contradicting each other. The host's height is fixed by the
            // CALLER, from the row count it believes is on screen; this zoom
            // could change that row count without telling anyone. Widen the
            // slider to its full travel and 84 rows land in a box built for
            // 20 — ~3px each, every label drawn, and the panel reads as a
            // scribble. Capping the span at `windowSize` makes the slider a
            // scroller: it moves the window through the rows, it never resizes
            // it past what the box can render. Growing the view is the
            // disclosure button's job, and that one grows the host to match
            // (`C.ganttHeight`).
            //
            // The wheel bindings go with it. `inside` defaults to
            // `zoomOnMouseWheel: true`, so a reader scrolling PAST the panel
            // with the pointer over it zoomed the row axis instead — landing
            // in the squashed state having asked for nothing at all. The wheel
            // now scrolls the page; dragging still pans the rows.
            dataZoom: windowed ? [
                {
                    type: 'slider', yAxisIndex: 0,
                    start: 0, end: 100 * windowSize / list.length,
                    right: 8,
                    // Media resets must restore a concrete width. Clearing
                    // ECharts' default placeholder with null stretches this
                    // vertical slider and its handles across the chart.
                    width: 30,
                    maxValueSpan: windowSize
                },
                {
                    type: 'inside', yAxisIndex: 0,
                    maxValueSpan: windowSize,
                    zoomOnMouseWheel: false,
                    moveOnMouseWheel: false
                }
            ] : [],
            series: [{
                type: 'custom',
                renderItem: renderItem,
                encode: { x: [1, 2], y: 0 },
                data: data
            }]
        };

        // On phones the value x-axis crowds ~10 year ticks into ~330px and
        // R.gridMedia's bottom:24 dropped the "Year" name into the bars.
        // Custom media: ~5 year ticks (interval /5 instead of /10), smaller
        // font, and a bottom gutter that keeps the axis name clear.
        //
        // The right gutter is the fix for the vertical slider. The base grid
        // reserves 48px for it (8px offset + ECharts' 30px default width);
        // this block was overriding that with 14px, so on every phone-width
        // Gantt the slider sat ON the plotted bars — the rows nearest the
        // right edge ran under a translucent grey panel and the handle covered
        // whichever bar reached the present. Reserve a gutter here too, and
        // slim the slider itself to 12px so the reservation costs ~7% of a
        // 375px viewport instead of ~13%. When nothing is windowed there is no
        // slider and the tight gutter is right, so it stays conditional.
        var ganttMedia = [{
            query: { maxWidth: R ? R.below('sm') : 599 },
            option: {
                grid: {
                    left: GANTT_LABEL_W_SM + GANTT_LABEL_GAP,
                    right: windowed ? 26 : 14,
                    top: 8, bottom: 48,
                    containLabel: false
                },
                yAxis: { axisLabel: { width: GANTT_LABEL_W_SM, fontSize: P.AXIS_FONT_SM || 13 } },
                xAxis: {
                    interval: Math.max(1, Math.ceil((yearMax - yearMin) / 5)),
                    nameGap: 24,
                    axisLabel: { fontSize: P.AXIS_FONT_SM || 13 }
                }
            }
        }];
        // Merged element-wise by index: [0] is the slider, [1] the inside
        // zoom, which has no geometry to narrow.
        if (windowed) {
            ganttMedia[0].option.dataZoom = [{ width: 12, right: 4 }];
        }

        // `R.labelMedia` is no longer in the chain: it set the phone label
        // width, and the width and the gutter that has to hold it are one
        // decision now, so both live in `ganttMedia` above.
        return R && R.withMedia ? R.withMedia(base, ganttMedia) : base;
    };

    /**
     * Host height a Gantt needs to draw `rows` rows at a legible pitch.
     *
     * An ECharts host has a fixed pixel height; the y-axis divides whatever it
     * gets by the row count. So "show all 84" without growing the host would
     * trade a silent truncation for 84 three-pixel slivers — honest and
     * unreadable.
     *
     * The pitch used to be 24px, justified in this comment as "the pitch the
     * 20-row default already renders at in a 320px panel". Measured on the
     * live panel it is not: the 320px panel gives the chart a 288px host, the
     * grid keeps ~96px of that for the x-axis and its name, and the 20 rows
     * divide the remaining ~220px into bands of **11px**. So the claim was
     * out by more than a factor of two, and expanding did not keep the bars
     * the size the reader was just looking at — it doubled them, and spent
     * 2112px of page on 84 newspapers to do it.
     *
     * 18px is the honest number: comfortably looser than the 11px the
     * collapsed view renders at, tight enough that all 84 rows come in at
     * ~1600px instead of ~2100px. Below ~14px the truncated titles start
     * touching, which is the failure this function exists to prevent.
     *
     * @param {number} rows
     * @param {number} [floor=320]  the panel's own min-height (iwac-core.css)
     */
    C.ganttHeight = function (rows, floor) {
        var CHROME = 96;  // grid top + x-axis labels + axis name + gutter
        var PITCH = 18;
        return Math.max(floor || 320, Math.round((Number(rows) || 0) * PITCH + CHROME));
    };

    /* ----------------------------------------------------------------- */
    /*  Word cloud                                                        */
    /* ----------------------------------------------------------------- */

    /**
     * The word cloud's colours, one per datum, by frequency band:
     * `--primary` for the top few words (at most five, about one in
     * twenty-five), then the rest in four bands of equal size, each in its
     * own hue (wcBandInks). Ranked by value, ties by input order, so a
     * re-render (every theme toggle and resize) paints the same words the
     * same way.
     *
     * Colour says what size says, a word's frequency band, so it is never
     * the per-word lottery the cloud once drew from the series slots, five
     * hues that encoded nothing. Until v1.88.0 the bands were the theme's
     * inks, near-black to grey, which read as a monochrome page with a few
     * orange words on it; the curator asked for colour, and a band can carry
     * a hue as well as an ink can.
     *
     * A word cloud is knocked-out TEXT, not a filled mark, so every colour
     * here clears the text floor (4.5:1 against `--panel-bg`) in the theme
     * it is painted in.
     *
     * @param {Array<{name:string, value:number}>} data
     * @param {Object} tokens  getChartTokens()
     * @returns {string[]}
     */
    C.wordcloudInks = function (data, tokens) {
        var n = (data || []).length;
        var order = wcRanked(data);
        var top = Math.max(1, Math.min(5, Math.round(n / 25)));
        var bands = wcBandInks(tokens || {});
        var tail = bands.length > 1 ? bands.slice(1) : bands;
        var rest = Math.max(1, n - top);
        var out = new Array(n);
        order.forEach(function (index, rank) {
            out[index] = rank < top
                ? bands[0]
                : tail[Math.min(tail.length - 1, Math.floor(((rank - top) / rest) * tail.length))];
        });
        return out;
    };

    var WC_BANDS = 5;

    /** sRGB [r, g, b] (0-255) to OKLab, where distance follows the eye. */
    function wcOklab(rgb) {
        var lin = rgb.map(function (v) {
            v /= 255;
            return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        });
        var l = Math.cbrt(0.4122214708 * lin[0] + 0.5363325363 * lin[1] + 0.0514459929 * lin[2]);
        var m = Math.cbrt(0.2119034982 * lin[0] + 0.6806995451 * lin[1] + 0.1073969566 * lin[2]);
        var s = Math.cbrt(0.0883024619 * lin[0] + 0.2817188376 * lin[1] + 0.6299787005 * lin[2]);
        return [
            0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
        ];
    }

    /**
     * The band inks: `--primary`, then, one at a time, the readable series
     * slot (C.readableInks) farthest in OKLab from every ink already chosen,
     * lightness counted at half weight so that two shades of one hue never
     * pass for two bands. Computed per theme, like the readable set itself:
     * on the 2026 palette both themes come out orange, teal, purple, tan and
     * slate-blue, but a palette edit changes the picks rather than leaving
     * a listed colour behind.
     */
    function wcBandInks(t) {
        var lead = t.primary || t.ink;
        var leadRgb = _rgb(lead);
        var chosen = [lead];
        var labs = leadRgb ? [wcOklab(leadRgb)] : [];
        var pool = [];
        C.readableInks(t.panelBg, t.ink).forEach(function (c) {
            var rgb = c !== lead ? _rgb(c) : null;
            if (rgb) pool.push({ color: c, lab: wcOklab(rgb) });
        });
        while (chosen.length < WC_BANDS && pool.length) {
            var pick = 0;
            var far = -1;
            for (var i = 0; i < pool.length; i++) {
                var near = Infinity;
                for (var j = 0; j < labs.length; j++) {
                    var dl = 0.5 * (pool[i].lab[0] - labs[j][0]);
                    var da = pool[i].lab[1] - labs[j][1];
                    var db = pool[i].lab[2] - labs[j][2];
                    near = Math.min(near, dl * dl + da * da + db * db);
                }
                // Strictly farther: a tie keeps the earlier palette slot.
                if (near > far) { far = near; pick = i; }
            }
            chosen.push(pool[pick].color);
            labs.push(pool[pick].lab);
            pool.splice(pick, 1);
        }
        return chosen;
    }

    /** Datum indices by value, highest first, ties in input order. */
    function wcRanked(data) {
        var order = (data || []).map(function (d, i) { return i; });
        order.sort(function (a, b) {
            return ((Number(data[b].value) || 0) - (Number(data[a].value) || 0)) || (a - b);
        });
        return order;
    }

    /*
     * LAYOUT (v1.88.0). The cloud used to be echarts-wordcloud's spiral,
     * which failed in three ways no setting could fix:
     *
     *  - Words touched. The plugin packs painted pixels on a 4–8 px grid,
     *    so two words on one line could sit a pixel apart: in the Albani
     *    cloud "malam" and "annabi" read as one Hausa word, "malamannabi".
     *    Where word division is itself a finding (kan su / kansu), a gap
     *    has to be guaranteed, not likely.
     *  - Size was linear in frequency, so one very common word took the
     *    top of the range and squeezed the rest onto the floor.
     *  - The cloud did not fill its panel. Its font range was fixed per
     *    viewport, so it covered whatever area that range needed, and a
     *    wide or full-screen panel framed a small island of words.
     *
     * So the module lays the words out itself and draws them as labels on
     * an invisible scatter, which keeps everything a panel gives an ECharts
     * chart: the PNG download, the in-panel tooltip, the theme re-render,
     * full screen. Area follows frequency (size ∝ √count). Every word is
     * measured in the face and weight it is drawn in, and its box carries a
     * margin, so neighbours always stand at least a letter-space apart. The
     * scale is the largest at which every word fits, found by bisection;
     * when even the type floor cannot fit them all, the rarest words leave
     * the picture (never the table). The layout is deterministic, since the
     * render re-runs on every theme toggle, and it is redone when the panel
     * changes size: registerChart's observer calls `iwacRelayout`.
     */
    var WC_FLOOR = 11;          // px: the theme's smallest step, --text-2xs
    var WC_MARGIN = 8;          // px kept clear at the panel edge
    var WC_CELL = 4;            // px: the occupancy grid
    var WC_DEFAULT = [800, 420]; // a host not laid out yet (a hidden tab)

    var _wcContext = null;

    /**
     * A word's ink box in em, against the anchor ECharts draws a label
     * from (centred, on the 'middle' baseline): width, the box centre's
     * offset from the anchor, and the extent above and below it. Measured
     * on a canvas in the drawing face; estimated from the letter count
     * where there is no canvas (the node tests).
     */
    function wcMetrics(word, weight, family) {
        try {
            if (_wcContext === null) {
                var canvas = typeof document !== 'undefined' && document.createElement
                    ? document.createElement('canvas') : null;
                _wcContext = (canvas && canvas.getContext && canvas.getContext('2d')) || false;
            }
            if (_wcContext) {
                _wcContext.font = weight + ' 100px ' + (family || 'sans-serif');
                _wcContext.textAlign = 'center';
                _wcContext.textBaseline = 'middle';
                var m = _wcContext.measureText(word);
                var left = m.actualBoundingBoxLeft;
                var right = m.actualBoundingBoxRight;
                var up = m.actualBoundingBoxAscent;
                var down = m.actualBoundingBoxDescent;
                if (isFinite(left) && isFinite(right) && isFinite(up) && isFinite(down) && left + right > 0) {
                    return { w: (left + right) / 100, dx: (right - left) / 200, up: up / 100, down: down / 100 };
                }
                if (m.width) return { w: m.width / 100, dx: 0, up: 0.38, down: 0.38 };
            }
        } catch (e) { /* estimate below */ }
        return { w: 0.56 * String(word).length, dx: 0, up: 0.38, down: 0.38 };
    }

    /** Horizontal and vertical margin around a word drawn at `size` px. */
    function wcPad(size) {
        return [Math.max(2.5, 0.1 * size), Math.max(1.5, 0.06 * size)];
    }

    // Candidate centre cells, nearest the middle first, on ellipses of the
    // panel's own aspect. One sort per grid size, shared by every attempt.
    var _wcOrders = {};
    var _wcOrderKeys = [];
    function wcOrder(cols, rows) {
        var key = cols + 'x' + rows;
        if (_wcOrders[key]) return _wcOrders[key];
        var n = cols * rows;
        var dist = new Float64Array(n);
        var idx = new Array(n);
        var cx = (cols - 1) / 2;
        var cy = (rows - 1) / 2;
        for (var r = 0; r < rows; r++) {
            for (var c = 0; c < cols; c++) {
                var i = r * cols + c;
                var dx = (c - cx) / (cols / 2);
                var dy = (r - cy) / (rows / 2);
                dist[i] = dx * dx + dy * dy;
                idx[i] = i;
            }
        }
        idx.sort(function (a, b) { return (dist[a] - dist[b]) || (a - b); });
        _wcOrders[key] = idx;
        _wcOrderKeys.push(key);
        if (_wcOrderKeys.length > 4) delete _wcOrders[_wcOrderKeys.shift()];
        return idx;
    }

    /**
     * One placement pass at scale `k`. Each word takes the free spot
     * nearest the middle. Returns null as soon as a word finds no room,
     * unless `skip`, which leaves that word out and carries on.
     */
    function wcPlace(items, cols, rows, order, k, skip) {
        var occ = new Uint8Array(cols * rows);
        var placed = [];
        for (var n = 0; n < items.length; n++) {
            var item = items[n];
            var size = item.size(k);
            var pad = wcPad(size);
            var bw = Math.ceil((item.m.w * size + 2 * pad[0]) / WC_CELL);
            var bh = Math.ceil(((item.m.up + item.m.down) * size + 2 * pad[1]) / WC_CELL);
            var hw = bw >> 1;
            var hh = bh >> 1;
            var found = -1;
            if (bw <= cols && bh <= rows) {
                for (var o = 0; o < order.length; o++) {
                    var cell = order[o];
                    if (occ[cell]) continue;
                    var c0 = (cell % cols) - hw;
                    var r0 = ((cell / cols) | 0) - hh;
                    if (c0 < 0 || r0 < 0 || c0 + bw > cols || r0 + bh > rows) continue;
                    // The corners first: most spots next to a placed word
                    // fail there, before the full scan.
                    var last = (r0 + bh - 1) * cols;
                    if (occ[r0 * cols + c0] || occ[r0 * cols + c0 + bw - 1]
                            || occ[last + c0] || occ[last + c0 + bw - 1]) continue;
                    var free = true;
                    for (var y = r0; y < r0 + bh && free; y++) {
                        var row = y * cols;
                        for (var x = c0; x < c0 + bw; x++) {
                            if (occ[row + x]) { free = false; break; }
                        }
                    }
                    if (free) { found = c0 + r0 * cols; break; }
                }
            }
            if (found < 0) {
                if (skip) continue;
                return null;
            }
            var fc = found % cols;
            var fr = (found / cols) | 0;
            for (var yy = fr; yy < fr + bh; yy++) {
                for (var xx = fc; xx < fc + bw; xx++) occ[yy * cols + xx] = 1;
            }
            placed.push({
                index: item.index,
                size: size,
                x: (fc + bw / 2) * WC_CELL,
                y: (fr + bh / 2) * WC_CELL,
                w: bw * WC_CELL,
                h: bh * WC_CELL
            });
        }
        return placed;
    }

    /**
     * Lay words out in a `width` × `height` panel.
     *
     * @param {Array<{value:number, m:{w:number, dx:number, up:number, down:number}}>} words
     *   highest value first; `m` is the ink box in em (wcMetrics)
     * @param {number} width
     * @param {number} height
     * @returns {{scale:number, placed:Array<{index:number, size:number,
     *   x:number, y:number, w:number, h:number}>, dropped:number}}
     *   centres and boxes in panel pixels, boxes margin included
     */
    C.wordcloudLayout = function (words, width, height) {
        var W = Math.max(WC_CELL, (Number(width) || 0) - 2 * WC_MARGIN);
        var H = Math.max(WC_CELL, (Number(height) || 0) - 2 * WC_MARGIN);
        var cols = Math.max(1, Math.floor(W / WC_CELL));
        var rows = Math.max(1, Math.floor(H / WC_CELL));
        if (!words || !words.length) return { scale: WC_FLOOR, placed: [], dropped: 0 };
        var order = wcOrder(cols, rows);
        var lead = Math.max(Number(words[0].value) || 0, 1e-9);
        var inkArea = 0;
        var items = words.map(function (word, index) {
            var r = Math.sqrt(Math.max(0, Number(word.value) || 0) / lead);
            var em = Math.max(0.1, word.m.up + word.m.down);
            inkArea += word.m.w * em * r * r;
            // No word wider than two-fifths of the panel or taller than a
            // quarter of it, so the commonest word cannot crowd out the rest.
            var cap = Math.max(WC_FLOOR, Math.min(0.4 * W / Math.max(word.m.w, 0.1), 0.25 * H / em));
            return {
                index: index,
                m: word.m,
                size: function (k) { return Math.max(WC_FLOOR, Math.min(cap, k * r)); }
            };
        });
        // No packing beats the whole panel, so the scale at which the ink
        // alone would cover it bounds the search (doubled: the caps and the
        // floor bend the sizes away from k·r).
        var hi = Math.max(WC_FLOOR * 1.5, 2 * Math.sqrt((W * H) / Math.max(inkArea, 1e-9)));

        var best = wcPlace(items, cols, rows, order, WC_FLOOR, false);
        var scale = WC_FLOOR;
        if (best) {
            var lo = WC_FLOOR;
            // To within 1% of the type size: finer is invisible.
            for (var step = 0; step < 12 && hi - lo > 0.01 * lo; step++) {
                var mid = (lo + hi) / 2;
                var attempt = wcPlace(items, cols, rows, order, mid, false);
                if (attempt) { lo = mid; best = attempt; } else { hi = mid; }
            }
            scale = lo;
        } else {
            best = wcPlace(items, cols, rows, order, WC_FLOOR, true);
        }

        // Centre the cloud as a whole: the nearest-the-middle rule leaves it
        // a cell or two off, and a lopsided margin reads as a mistake.
        var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        best.forEach(function (p) {
            x0 = Math.min(x0, p.x - p.w / 2); x1 = Math.max(x1, p.x + p.w / 2);
            y0 = Math.min(y0, p.y - p.h / 2); y1 = Math.max(y1, p.y + p.h / 2);
        });
        var shiftX = best.length ? WC_MARGIN + (W - (x1 - x0)) / 2 - x0 : 0;
        var shiftY = best.length ? WC_MARGIN + (H - (y1 - y0)) / 2 - y0 : 0;
        best.forEach(function (p) { p.x += shiftX; p.y += shiftY; });
        return { scale: scale, placed: best, dropped: words.length - best.length };
    };

    /** [width, height] of a chart host: an ECharts instance, an element, or {width, height}. */
    function wcHostSize(host) {
        var w = 0, h = 0;
        // An element's registered chart knows its drawing box, padding left out.
        var live = host && typeof host.getWidth !== 'function' && host.nodeType === 1
            && ns.getLiveChart ? ns.getLiveChart(host) : null;
        if (live) host = live;
        if (host && typeof host.getWidth === 'function') {
            w = host.getWidth(); h = host.getHeight();
        } else if (host && host.clientWidth != null) {
            w = host.clientWidth; h = host.clientHeight;
        } else if (host && host.width != null) {
            w = host.width; h = host.height;
        }
        return w > 0 && h > 0 ? [w, h] : WC_DEFAULT.slice();
    }

    function wcInstance(host) {
        if (host && typeof host.getWidth === 'function') return host;
        return host && ns.getLiveChart ? ns.getLiveChart(host) : null;
    }

    /** Weight by rank: the leading words in bold, the long tail lighter. */
    function wcWeight(rank, n) {
        var q = n > 1 ? rank / n : 0;
        return q < 0.05 ? 700 : (q < 0.3 ? 600 : 500);
    }

    function wcOption(data, width, height, host, animate) {
        var tokens = (ns.getChartTokens && ns.getChartTokens()) || {};
        var family = tokens.fontFamily || 'sans-serif';
        var inks = C.wordcloudInks(data, tokens);
        var ranked = wcRanked(data);
        var weights = new Array(data.length);
        var words = ranked.map(function (index, rank) {
            weights[index] = wcWeight(rank, data.length);
            return {
                value: Number(data[index].value) || 0,
                m: wcMetrics(data[index].name, weights[index], family)
            };
        });
        var layout = C.wordcloudLayout(words, width, height);
        var strong = tokens.inkStrong || tokens.ink;

        var option = {
            grid: { left: 0, right: 0, top: 0, bottom: 0 },
            xAxis: { type: 'value', min: 0, max: width, show: false },
            yAxis: { type: 'value', min: 0, max: height, inverse: true, show: false },
            tooltip: {
                confine: true,
                formatter: function (p) {
                    var count = p && p.value ? p.value[2] : null;
                    return P.labelled('<strong>' + esc(p.name) + '</strong>', fmt(count));
                }
            },
            aria: { enabled: true },
            series: [{
                type: 'scatter',
                symbol: 'rect',
                cursor: 'default',
                progressive: 0,
                itemStyle: { color: 'rgba(0, 0, 0, 0)', borderWidth: 0, opacity: 1 },
                label: {
                    show: true,
                    position: 'inside',
                    formatter: '{b}',
                    // The theme's body face, read off the page like every
                    // other chart's (DESIGN.md, Charts-Inherit-The-Body-Face).
                    fontFamily: family,
                    textBorderWidth: 0,
                    textShadowBlur: 0
                },
                labelLayout: { hideOverlap: false },
                emphasis: {
                    scale: false,
                    itemStyle: { color: 'rgba(0, 0, 0, 0)', borderWidth: 0 }
                },
                data: layout.placed.map(function (p) {
                    var word = data[ranked[p.index]];
                    var source = ranked[p.index];
                    var m = words[p.index].m;
                    return {
                        name: word.name,
                        value: [p.x, p.y, Number(word.value) || 0],
                        symbolSize: [p.w, p.h],
                        label: {
                            fontSize: Math.round(p.size * 10) / 10,
                            fontWeight: weights[source],
                            color: inks[source],
                            // Centre the ink, not the em box, on the word's slot.
                            offset: [-m.dx * p.size, (m.up - m.down) / 2 * p.size]
                        },
                        // Hover takes the word to the theme's strongest ink,
                        // the one colour no band is painted in.
                        emphasis: { label: { color: strong } }
                    };
                })
            }],
            // What the resize observer compares and re-runs (dashboard-core.js).
            iwacSize: [width, height],
            iwacRelayout: function (w, h) { return wcOption(data, w, h, host, false); },
            // "View as table" and the CSV list every word, including any the
            // panel had no room for, by count, never the scatter's pixels.
            iwacRows: function () {
                return {
                    columns: [
                        { label: t('Name'), numeric: false },
                        { label: t('Value'), numeric: true }
                    ],
                    rows: ranked.map(function (i) { return [data[i].name, Number(data[i].value) || 0]; })
                };
            }
        };

        // The first draw keeps the theme's entrance (and its reduced-motion
        // switch); a relayout on resize swaps the words in place.
        if (!animate) option.animation = false;

        // Measured before the web font arrived, the boxes fit the fallback
        // face; lay out again once it is in, if this is still what is shown.
        if (host && typeof document !== 'undefined' && document.fonts
                && document.fonts.status === 'loading' && document.fonts.ready) {
            document.fonts.ready.then(function () {
                var live = wcInstance(host);
                if (!live || live.isDisposed() || live._iwacLastOption !== option) return;
                live.setOption(option.iwacRelayout(live.getWidth(), live.getHeight()), true);
            });
        }
        return option;
    }

    /**
     * A word cloud of `[word, count]` pairs, laid out for `host`: the chart
     * element or its ECharts instance, whose size the layout fits. Without
     * one the words are laid out for 800 × 420 and redone at the panel's
     * real size by the resize observer.
     *
     * @param {Array<[string, number]>} pairs
     * @param {HTMLElement|Object} [host]
     */
    C.wordcloud = function (pairs, host) {
        var data = (pairs || []).map(function (pair) {
            return { name: String(pair[0] == null ? '' : pair[0]), value: Number(pair[1]) || 0 };
        }).filter(function (d) { return d.name !== ''; });
        if (!data.length) return P.emptyChartOption ? P.emptyChartOption() : { series: [] };
        var size = wcHostSize(host);
        return wcOption(data, size[0], size[1], host, true);
    };

    /* ------------------------------------------------------------------ */
    /*  Segmented bar — single-row horizontal stacked bar                 */
    /* ------------------------------------------------------------------ */

    /**
     * Render an ordered list of {name, count} segments as a single
     * horizontal stacked bar with inside-bar percentage labels and
     * a bottom legend. Reused by the sentiment panel for polarité,
     * centralité, and subjectivité distributions; equally applicable
     * to any other categorical distribution where the user wants to
     * see percentages at a glance instead of absolute counts.
     *
     * Colors are resolved by the caller from CSS variables / theme
     * tokens (NEVER hardcoded hex) and passed in via opts.colors.
     * Display labels are translated via opts.labelFor while the
     * underlying palette still keys on the original segment name —
     * that separation is deliberate so the French data keys keep
     * working when the locale is English.
     *
     * @param {Array<{name:string, count:number}>} segments
     * @param {Object} opts
     * @param {Object<string,string>} opts.colors      segment name → CSS color
     * @param {string}                opts.axisLabel   y-axis row label
     * @param {function(string):string} [opts.labelFor] map raw segment name → display label
     * @param {string}                [opts.fallbackColor] used when a segment is not in opts.colors
     */
    C.segmentedBar = function (segments, opts) {
        opts = opts || {};
        var colors = opts.colors || {};
        var fallback = opts.fallbackColor || '';
        var labelFor = typeof opts.labelFor === 'function'
            ? opts.labelFor
            : function (name) { return name; };
        var total = segments.reduce(function (s, e) { return s + (e.count || 0); }, 0);

        // Pick theme-aware text colors so the y-axis label and legend
        // remain readable when the chart inherits the dark ECharts theme.
        // ECharts' merge semantics: setting `axisLabel: {fontSize: 11}`
        // shouldn't clobber the theme's color, but in practice some panels
        // re-init outside the standard theme scope. Setting color
        // explicitly here is defensive.
        var themeTokens = (ns.getChartTokens && ns.getChartTokens()) || {};
        var labelInk      = themeTokens.ink;
        var labelInkLight = themeTokens.inkLight;

        var series = segments.map(function (seg) {
            return {
                name: labelFor(seg.name),
                type: 'bar',
                stack: 'total',
                barMaxWidth: 28,
                data: [seg.count || 0],
                itemStyle: { color: colors[seg.name] || fallback || undefined },
                label: {
                    show: total > 0 && (seg.count / total) >= 0.04,
                    position: 'inside',
                    formatter: function (p) {
                        var pct = total > 0 ? Math.round((p.value / total) * 100) : 0;
                        return P.formatPercent(pct, 0);
                    },
                    // Contrast-picked against this segment's own fill —
                    // '#fff' measured 3.15:1 on the palette's orange.
                    color: inkOn(colors[seg.name] || fallback) || undefined,
                    fontSize: P.AXIS_FONT_SM || 13,
                    fontWeight: 600
                },
                emphasis: { focus: 'series' }
            };
        });

        return {
            grid: { top: 10, bottom: 32, left: 90, right: 16, containLabel: false },
            tooltip: {
                trigger: 'axis',
                axisPointer: { type: 'shadow' },
                formatter: function (params) {
                    var lines = [];
                    params.forEach(function (p) {
                        var pct = total > 0 ? Math.round((p.value / total) * 100) : 0;
                        lines.push(p.marker + ' ' + P.labelled(esc(p.seriesName),
                            '<strong>' + fmt(p.value) + '</strong> (' + P.formatPercent(pct, 0) + ')'));
                    });
                    return lines.join('<br>');
                }
            },
            legend: {
                bottom: 0,
                itemWidth: 12,
                itemHeight: 10,
                textStyle: { fontSize: P.AXIS_FONT_SM || 13, color: labelInkLight }
            },
            xAxis: {
                type: 'value',
                show: false,
                max: total || undefined
            },
            yAxis: {
                type: 'category',
                data: [opts.axisLabel || ''],
                axisLine: { show: false },
                axisTick: { show: false },
                axisLabel: { fontSize: P.AXIS_FONT_SM || 13, color: labelInk, fontWeight: 600 }
            },
            series: series
        };
    };

    /* ------------------------------------------------------------------ */
    /*  Sunburst — hierarchical pie                                        */
    /* ------------------------------------------------------------------ */

    /**
     * Standard ECharts sunburst wrapper.
     * @param {{name:string, value?:number, children?:Array}[]} tree Root children
     */
    C.sunburst = function (tree, opts) {
        opts = opts || {};
        return {
            tooltip: {
                trigger: 'item',
                formatter: function (p) {
                    return P.labelled(esc(p.name), fmt(p.value || 0));
                }
            },
            series: [{
                type: 'sunburst',
                radius: ['10%', '95%'],
                data: tree || [],
                label: {
                    rotate: 'radial',
                    minAngle: 8,
                    fontSize: P.AXIS_FONT_SM || 13
                },
                emphasis: { focus: 'ancestor' },
                levels: opts.levels || [
                    {},
                    { r0: '10%', r: '40%', label: { rotate: 0 } },
                    { r0: '40%', r: '70%' },
                    { r0: '70%', r: '95%' }
                ]
            }]
        };
    };

    /* ------------------------------------------------------------------ */
    /*  Heatmap — year × month calendar grid                               */
    /* ------------------------------------------------------------------ */

    /**
     * Discrete year × month heatmap, calendar-style: years run along
     * the x-axis (time flows left → right) and months stack along the
     * y-axis (12 fixed rows regardless of year range). Cells come in
     * as ``[year_index, month_index, count]`` triples which maps
     * directly to ECharts' ``[xIdx, yIdx, value]`` convention with
     * those axes.
     *
     * Colors are read from IWAC theme tokens via getChartTokens so the
     * ramp follows --primary and flips for dark mode.
     *
     * The grid is calendar-agnostic: `opts.calendar = 'hijri'` swaps the
     * twelve row labels for the lunar months and tags the tooltip year
     * with an era marker. Nothing here converts a date — Hijri cells
     * arrive already bucketed by the generator from the dataset's stored
     * `hijri_*` columns, because ICU (what a browser would convert with)
     * disagrees with those tables on ~75% of this collection's pre-2000
     * days.
     *
     * @param {{years:number[], months:number[], cells:Array}} data
     * @param {Object} [opts]
     * @param {string} [opts.calendar]  'hijri' for the lunar row labels
     */
    C.heatmap = function (data, opts) {
        opts = opts || {};
        var listed = (data && data.years) || [];
        // Every year between the first and the last has its column, so an
        // empty stretch is as wide as it was long. Cells point at a year by
        // its place in the list, hence the re-indexing.
        var years = P.fillYears(listed, []).periods;
        var cells = (data && data.cells) || [];
        if (years !== listed) {
            cells = cells.map(function (c) {
                return [years.indexOf(listed[c[0]])].concat(c.slice(1));
            });
        }
        var hijri = opts.calendar === 'hijri';
        // Both calendars' row labels live in shared/hijri.js.
        var monthLabels = ns.hijri.monthLabels(opts.calendar);
        var era = hijri ? ' ' + t('cal_hijri_era') : '';
        var max = 1;
        cells.forEach(function (c) { if (c[2] > max) max = c[2]; });

        // Theme-aware colour ramp (--iwac-vis-heatmap-0..4), resolved for
        // ECharts' parser and degraded to surface → primary by the helper.
        var tokens = (ns.getChartTokens && ns.getChartTokens()) || {};
        var heatStops = ns.heatmapRamp();

        return {
            tooltip: {
                position: 'top',
                formatter: function (p) {
                    var year = years[p.data[0]];
                    var month = monthLabels[p.data[1]];
                    return '<strong>' + esc(month + ' ' + year + era) + '</strong><br>' +
                        t('mentions_count', { count: p.data[2] });
                }
            },
            // Hijri month names run two to three times longer than "Jan",
            // so the y-axis gutter widens to match instead of truncating.
            grid: C._grid({ top: 24, bottom: 40, left: hijri ? 96 : 64, right: 72 }),
            xAxis: {
                type: 'category',
                data: years.map(String),
                // The year axis is unlabelled in Gregorian (four digits
                // starting with 19/20 need no gloss) but carries the era
                // marker in Hijri, where a bare 1441 would otherwise read
                // as a typo.
                name: hijri ? t('cal_hijri_era') : '',
                nameLocation: 'end',
                nameGap: 8,
                // Auto-skip labels when many years crowd the x axis
                axisLabel: { interval: 'auto', fontSize: P.AXIS_FONT_SM },
                splitArea: { show: true },
                axisTick: { show: false }
            },
            yAxis: {
                type: 'category',
                data: monthLabels,
                axisLabel: { fontSize: P.AXIS_FONT_SM },
                splitArea: { show: true },
                axisTick: { show: false }
            },
            visualMap: {
                min: 0,
                max: max,
                calculable: true,
                orient: 'vertical',
                right: 4,
                top: 'middle',
                itemHeight: 120,
                itemWidth: 12,
                textStyle: { fontSize: P.AXIS_FONT_SM },
                inRange: {
                    color: heatStops
                }
            },
            series: [{
                type: 'heatmap',
                data: cells,
                label: { show: false },
                emphasis: {
                    itemStyle: {
                        borderColor: tokens.ink,
                        borderWidth: 2
                    }
                }
            }]
        };
    };

    /* ----------------------------------------------------------------- */
    /*  UMAP landscape (scatter of a projection, one series per bucket)   */
    /* ----------------------------------------------------------------- */

    /**
     * A 2-D embedding projection as a scatter: one series per category so
     * the theme palette and legend toggling come free, inside pan/zoom on
     * both axes, and the axes themselves hidden — UMAP coordinates carry
     * no unit, only proximity means anything, and a numbered axis would
     * invite a reading as a measure.
     *
     * Three blocks draw one — the article and periodical landscapes, the
     * laïcité dossier's semantic map, the bibliography's landscape — and
     * until v1.63.0 each carried its own copy of this option. They differ
     * in the point size a given density can afford, the tooltip lines,
     * whether a category has a colour of its own and whether a label
     * overlay sits on top; everything else is here.
     *
     * Every datum is `[x, y, i]`, `i` the point's index into the bundle's
     * columnar arrays, so a tooltip and a click handler resolve the title,
     * the id or any other column through it (see P.navigateOnClick).
     *
     * @param {{x:number[], y:number[], title?:string[]}} pts  columnar points
     * @param {{groups:Object<string,number[]>, order:string[]}} grouped
     *   bucket name → point indices, and the buckets' display order
     * @param {Object} [opts]
     *   symbolSize — px (default 4: right for ten thousand points)
     *   opacity — resting point opacity (default 0.6); emphasis is 1
     *   progressive / progressiveThreshold — ECharts progressive rendering,
     *     set only on the dense landscapes (off by default)
     *   tooltipBits(i) — extra lines for point i (country, year, …); the
     *     tooltip is the point's title in bold plus these joined by " · "
     *   seriesColor(name) — a colour for the bucket, or nothing for the
     *     palette (the laïcité frame facet reuses the arenas' palette)
     *   extraSeries — series appended after the buckets (a silent label
     *     overlay); the legend lists the buckets only
     */
    C.landscape = function (pts, grouped, opts) {
        opts = opts || {};
        pts = pts || {};
        var order = (grouped && grouped.order) || [];
        var groups = (grouped && grouped.groups) || {};
        var symbolSize = opts.symbolSize != null ? opts.symbolSize : 4;
        var opacity = opts.opacity != null ? opts.opacity : 0.6;
        var titles = pts.title || [];

        var series = order.map(function (name) {
            var s = {
                name: name,
                type: 'scatter',
                symbolSize: symbolSize
            };
            if (opts.progressive != null) {
                s.progressive = opts.progressive;
                s.progressiveThreshold = opts.progressiveThreshold != null
                    ? opts.progressiveThreshold : opts.progressive;
            }
            s.itemStyle = { opacity: opacity };
            var color = opts.seriesColor ? opts.seriesColor(name) : null;
            if (color) s.itemStyle.color = color;
            s.emphasis = { itemStyle: { opacity: 1 } };
            // [x, y, point-index] — the index feeds tooltip + click.
            s.data = (groups[name] || []).map(function (i) {
                return [pts.x[i], pts.y[i], i];
            });
            return s;
        });
        (opts.extraSeries || []).forEach(function (s) { if (s) series.push(s); });

        return {
            legend: {
                type: 'scroll',
                bottom: 0,
                itemWidth: 12,
                itemHeight: 10,
                // The point buckets only, so an overlay never grows a legend entry.
                data: order.slice()
            },
            // The landscapes go fullscreen: keep the tooltip in the panel.
            tooltip: C._inPanelTooltip({
                trigger: 'item',
                formatter: function (p) {
                    var i = p.data[2];
                    var bits = (opts.tooltipBits && opts.tooltipBits(i)) || [];
                    return '<strong>' + esc(titles[i] || '') + '</strong>'
                        + (bits.length ? '<br>' + esc(bits.join(' · ')) : '');
                }
            }),
            grid: { left: 8, right: 8, top: 8, bottom: 36 },
            xAxis: { type: 'value', scale: true, show: false },
            yAxis: { type: 'value', scale: true, show: false },
            dataZoom: [
                { type: 'inside', xAxisIndex: 0, filterMode: 'none' },
                { type: 'inside', yAxisIndex: 0, filterMode: 'none' }
            ],
            series: series,
            animation: false,
            // What "View as table" and the CSV list (P.optionToRows reads
            // this before the series): one row per point with the title, its
            // bucket and the tooltip's own lines. Without it the table was
            // the scatter's data — UMAP x and y floats, which carry no unit
            // and no meaning, under a "Series" column.
            iwacRows: function () {
                var rows = [];
                order.forEach(function (name) {
                    (groups[name] || []).forEach(function (i) {
                        var title = titles[i] || '';
                        var href = opts.siteBase && pts.o_id && pts.o_id[i] != null
                            ? P.itemUrl(opts.siteBase, pts.o_id[i]) : '';
                        var bits = (opts.tooltipBits && opts.tooltipBits(i)) || [];
                        rows.push([href ? { text: title, href: href } : title, name, bits.join(' · ')]);
                    });
                });
                return rows.length ? {
                    columns: [
                        { label: t('Title'), numeric: false },
                        { label: opts.groupLabel || t('Category'), numeric: false },
                        { label: t('Details'), numeric: false }
                    ],
                    rows: rows
                } : null;
            }
        };
    };

    /**
     * Generic label × label count/intensity matrix on the shared
     * sequential ramp (--iwac-vis-heatmap-0..4). Unlike C.heatmap (the
     * year × month calendar above), both axes take arbitrary label
     * arrays; cells are sparse [xIdx, yIdx, value] rows and the first
     * y label renders at the TOP (inverse category axis). The ROADMAP
     * 4.6 matrix-coordinate rewrite can absorb both variants later.
     *
     * First consumer: the Periodicals Overview holdings matrix
     * (periodical × year issue counts); since v1.63.0 also the sentiment
     * atlas's centrality heatmap and model-agreement cross-tab, which
     * carried their own copies of this option until then.
     *
     * @param {{xLabels:Array, yLabels:Array, cells:Array}} data
     * @param {Object} [opts]
     *   tooltipFormatter — ECharts formatter; default "y · x — value"
     *   visualMin/visualMax — visualMap range (default 0..max(cell))
     *   ramp — visualMap colour stops, for a matrix that must not read on
     *     the heat ramp (the agreement cross-tab: surface → primary)
     *   grid — overrides merged over the default grid
     *   yLabelWidth — truncation width for long y labels (default 140)
     *   cellLabels — render each non-zero value inside its cell (small
     *     square matrices only; the default off suits dense year axes)
     *   showZero — with cellLabels, label every finite value, zero and
     *     negative included. Off by default, which is right for a count
     *     cross-tab (an empty cell is no finding and an unlabelled one reads
     *     faster), and wrong for a statistic such as Cohen's kappa, where 0
     *     (chance agreement) and below (worse than chance) are the findings.
     *     Pair it with a `visualMin` below zero and a three-stop `ramp` whose
     *     middle stop is the neutral surface, so 0 paints neutral and the
     *     two signs paint apart instead of clamping onto the lowest stop
     *   cellBorder — 1px surface-colored separator between cells
     *   xLabelRotate — rotate the x labels (deg) and force interval 0,
     *     for term axes where every label must stay readable. On a phone the
     *     labels of any matrix whose columns are not years stand upright
     *     (90°), shortened, one a column up to 26 of them. Left out, it
     *     is 45 for more than a dozen such columns: ECharts would otherwise
     *     print them level and name one in five
     *   static — `progressive: 0, animation: false` on the series: a
     *     small matrix that is repainted on a facet change must not
     *     restart progressive rendering and flash empty
     *   pieces — [{min, max?, label}] count bins, lowest first: a
     *     piecewise legend over the same ramp, one stop per bin, instead
     *     of the continuous slider. For counts spread over orders of
     *     magnitude (a newspaper's items per year run from 1 to several
     *     hundred), where a linear ramp paints all but the largest cells
     *     in its palest stop
     */
    C.heatmapMatrix = function (data, opts) {
        opts = opts || {};
        var xLabels = (data && data.xLabels) || [];
        var yLabels = (data && data.yLabels) || [];
        var cells = (data && data.cells) || [];

        var tokens = (ns.getChartTokens && ns.getChartTokens()) || {};
        var heatStops = (opts.ramp && opts.ramp.length >= 2)
            ? opts.ramp.slice()
            : ns.heatmapRamp();

        var max = opts.visualMax;
        if (max == null) {
            max = 1;
            cells.forEach(function (c) {
                var v = c && c.value ? c.value[2] : (c ? c[2] : 0);
                if (v > max) max = v;
            });
        }

        // Named columns, as opposed to a run of years that can go unlabelled
        // in between.
        var columnsNamed = !xLabels.every(isYear);
        var xRotate = opts.xLabelRotate;
        if (xRotate === undefined && columnsNamed && xLabels.length > 12) xRotate = 45;

        // Merged before `C._grid`, which leaves the label room out for a caller
        // that reserves its own gutter (`containLabel: false`).
        var grid = C._grid(Object.assign({ left: 8, right: 24, top: 12, bottom: 64 }, opts.grid));

        var visualMin = opts.visualMin != null ? opts.visualMin : 0;
        var visualMap = opts.pieces ? piecewiseMap(opts.pieces, heatStops) : {
            min: visualMin,
            max: max,
            calculable: true,
            orient: 'horizontal',
            left: 'center',
            bottom: 4,
            itemWidth: 14,
            itemHeight: 120,
            inRange: { color: heatStops }
        };

        // The fill a value lands on, read off the same visualMap the cells
        // are painted from — so the label ink can be picked per cell.
        var lerp = typeof echarts !== 'undefined' && echarts.color && echarts.color.lerp;
        function cellFill(v) {
            if (opts.pieces) {
                var hit = '';
                visualMap.pieces.forEach(function (piece) {
                    if (!hit && v >= piece.min && (piece.max == null || v <= piece.max)) hit = piece.color;
                });
                return hit;
            }
            var span = max - visualMin;
            var at = span > 0 ? (v - visualMin) / span : 1;
            at = Math.max(0, Math.min(1, at));
            return lerp ? lerp(at, heatStops) : heatStops[Math.round(at * (heatStops.length - 1))];
        }

        // One ink for every cell failed contrast at whichever end of the ramp
        // is dark in the current theme. Each label now takes `inkOn()` of its
        // own cell — the knockout or the deep ink — through two rich styles,
        // because ECharts' `label.color` cannot be a callback. `p.color` is
        // the cell's resolved visual (it also covers cells the slider has put
        // out of range); the ramp lookup is the fallback. Mid-ramp, where
        // neither extreme reaches 4.5:1 (the dark theme's middle stops, at
        // about 4.3), that label alone gets a halo of the other extreme.
        var richInks = tokens.surface && tokens.inkStrong;
        function richLabel(ink, halo) {
            var style = { color: ink, fontSize: P.AXIS_FONT_SM || 13 };
            if (halo) {
                style.textBorderColor = halo;
                style.textBorderWidth = 2;
            }
            return style;
        }
        var series = {
            type: 'heatmap',
            data: cells,
            label: opts.cellLabels
                ? {
                    show: true,
                    formatter: function (p) {
                        var v = p.value && p.value[2];
                        if (opts.showZero ? !(typeof v === 'number' && isFinite(v)) : !(v > 0)) return '';
                        if (!richInks) return fmt(v);
                        var fill = (typeof p.color === 'string' && p.color) || cellFill(v);
                        var ink = inkOn(fill);
                        var key = ink === tokens.surface ? 'ko' : 'deep';
                        var inkRgb = _rgb(ink);
                        var fillRgb = _rgb(fill);
                        if (inkRgb && fillRgb && _contrast(inkRgb, fillRgb) < TEXT_CONTRAST_MIN) key += 'Halo';
                        return '{' + key + '|' + fmt(v) + '}';
                    },
                    color: tokens.ink,
                    fontSize: P.AXIS_FONT_SM || 13,
                    rich: richInks
                        ? {
                            ko: richLabel(tokens.surface),
                            deep: richLabel(tokens.inkStrong),
                            koHalo: richLabel(tokens.surface, tokens.inkStrong),
                            deepHalo: richLabel(tokens.inkStrong, tokens.surface)
                        }
                        : undefined
                }
                : { show: false },
            itemStyle: opts.cellBorder
                ? {
                    borderColor: tokens.surface,
                    borderWidth: 1
                }
                : undefined,
            emphasis: {
                itemStyle: {
                    borderColor: tokens.ink,
                    borderWidth: 2
                }
            }
        };
        if (opts.static) {
            series.progressive = 0;
            series.animation = false;
        }

        var option = {
            tooltip: {
                position: 'top',
                confine: true,
                formatter: opts.tooltipFormatter || function (p) {
                    var v = p.value || [];
                    return esc(String(yLabels[v[1]] || '')) + ' · '
                        + esc(String(xLabels[v[0]] || '')) + ' — ' + fmt(v[2]);
                }
            },
            grid: grid,
            // No axis `color` and no `axisLine.lineStyle` here: the registered
            // theme paints labels `inkLight` and the line `border`. Restating
            // them was not a duplicate but a CONTRADICTION — `muted` is a step
            // lighter, so the heatmaps were the only charts on the site whose
            // axis text sat below every other chart's contrast.
            xAxis: {
                type: 'category',
                data: xLabels.map(String),
                // Over the cells, which would otherwise cover half the line.
                z: 3,
                axisLabel: xRotate
                    ? { interval: 0, rotate: xRotate, fontSize: P.AXIS_FONT_SM }
                    : { interval: 'auto', fontSize: P.AXIS_FONT_SM },
                axisTick: { show: false },
                splitArea: { show: false }
            },
            yAxis: {
                type: 'category',
                data: yLabels.slice(),
                inverse: true,
                z: 3,
                axisLabel: {
                    interval: 0,
                    fontSize: P.AXIS_FONT_SM,
                    width: opts.yLabelWidth || 140,
                    overflow: 'truncate'
                },
                axisTick: { show: false },
                splitArea: { show: false }
            },
            visualMap: visualMap,
            series: [series]
        };
        // The rule sits beside the option's own keys, not around them in
        // R.withMedia's wrapper: callers go on to set `option.series`,
        // `option.tooltip`, … on what this returns, and ECharts reads a flat
        // option with a `media` list just as well.
        if (R && columnsNamed) {
            option.media = R.withMedia(option, [uprightColumns(opts, grid, xLabels.length)]).media;
            option.iwacMinHeight = function (width) {
                // Slanted or upright labels take their room out of the plot.
                return xRotate || width <= R.below('sm')
                    ? (opts.cellLabels ? 24 : 16) * yLabels.length + grid.bottom + 130 : 0;
            };
        }
        return option;
    };

    function isYear(label) { return /^\d{4}$/.test(String(label)); }

    /** Columns of 10px, a line of upright label, in the plot a 390px phone leaves. */
    var UPRIGHT_ON_PHONE = 26;

    /**
     * A matrix's phone rule. ECharts' automatic interval drops horizontal
     * labels until the rest fit, which on a 390px screen named one column in
     * eight ("association, jihad, école" for twenty-five columns).
     */
    function uprightColumns(opts, grid, columns) {
        return {
            query: { maxWidth: R.below('sm') },
            option: {
                grid: { left: 4, right: 8, bottom: grid.bottom },
                xAxis: {
                    axisLabel: {
                        interval: Math.ceil(columns / UPRIGHT_ON_PHONE) - 1,
                        rotate: 90,
                        formatter: function (v) { return C._truncateEnd(String(v), 18); }
                    }
                },
                yAxis: { axisLabel: { width: Math.min(opts.yLabelWidth || 140, 96) } }
            }
        };
    }

    /**
     * `pieces` → a piecewise visualMap. Bin i of n takes the ramp at
     * (i + 1) / n, so the darkest bin is the ramp's end and the palest is
     * one step in from its start: the ramp's first stop is the empty-cell
     * tint, and a bin of real items painted with it vanished into the
     * background.
     */
    function piecewiseMap(pieces, stops) {
        var n = Math.max(1, pieces.length);
        var lerp = typeof echarts !== 'undefined' && echarts.color && echarts.color.lerp;
        return {
            type: 'piecewise',
            orient: 'horizontal',
            left: 'center',
            bottom: 4,
            itemWidth: 14,
            itemHeight: 10,
            pieces: pieces.map(function (piece, i) {
                var out = { min: piece.min, label: piece.label };
                if (piece.max != null) out.max = piece.max;
                var at = (i + 1) / n;
                out.color = lerp ? lerp(at, stops) : stops[Math.round(at * (stops.length - 1))];
                return out;
            })
        };
    }
})();
