/**
 * IWAC Visualizations — Dashboard core
 *
 * Bootstraps the `window.IWACVis` namespace, wires chart initialization
 * through the IWAC ECharts theme (iwac-theme.js) and i18n helper
 * (iwac-i18n.js), and watches `body[data-theme]` so that ECharts and
 * MapLibre instances re-render when the user toggles light/dark mode.
 *
 * Load order (set by view/common/iwac-assets.phtml, which builds the ordered
 * script list every block's on-view lazy loader injects):
 *   1. https://cdn.jsdelivr.net/npm/echarts@6/...
 *   2. asset/js/iwac-i18n.js     (no deps)
 *   3. asset/js/iwac-theme.js    (needs echarts)
 *   4. asset/js/dashboard-core.js (this file — needs all of the above)
 */
(function () {
    'use strict';

    var ns = window.IWACVis = window.IWACVis || {};

    // Cache-buster appended by P.fetchJSON (shared/panels.js) to every data
    // request. It combines two versions:
    //   1. the module version, parsed from this script's own `?v=` (Omeka's
    //      assetUrl appends `?v=<config/module.ini version>` to module assets);
    //   2. the data version — the last Sync Data time, stamped on every
    //      .iwac-vis-block as `data-version` by iwac-block-shell.phtml.
    // Data now lives in files/iwac-visualizations/ and is refreshed by the
    // admin Sync Data job WITHOUT a module bump (issue #7), so folding in the
    // data version is what busts stale data caches on a fresh pull. Either may
    // be absent (no `?v=`, or pre-first-sync) — we use whichever exist.
    // document.currentScript is set during execution of classic scripts,
    // including ones the on-view lazy loader injects async=false.
    (function () {
        var el = document.currentScript;
        var m = el && el.src ? /[?&]v=([^&#]+)/.exec(el.src) : null;
        var moduleV = m ? decodeURIComponent(m[1]) : '';
        var block = document.querySelector('.iwac-vis-block[data-version]');
        var dataV = block ? block.getAttribute('data-version') : '';
        ns.assetVersion = dataV
            ? (moduleV ? moduleV + '-' + dataV : dataV)
            : moduleV;
    })();

    function debounce(fn, ms) {
        var timer;
        return function () {
            if (timer) clearTimeout(timer);
            timer = setTimeout(fn, ms);
        };
    }

    /* ----------------------------------------------------------------- */
    /*  Chart tracking                                                    */
    /* ----------------------------------------------------------------- */

    /**
     * Each registered chart is an object of the form
     *   { el, render, instance, kind }
     * where `render(el, instance)` is called with a fresh instance after
     * theme changes. `kind` is 'echarts' | 'maplibre' — other types
     * can be added later.
     */
    ns._charts = [];

    /* ----------------------------------------------------------------- */
    /*  Text alternatives                                                 */
    /* ----------------------------------------------------------------- */

    function t(key, params) {
        return ns.t ? ns.t(key, params) : key;
    }

    /** The panel heading above a chart host, or '' when it stands alone. */
    function panelTitleFor(el) {
        var panel = el && el.closest ? el.closest('.iwac-vis-panel') : null;
        if (!panel) return '';
        // Direct children only: a heading rendered INSIDE the chart host
        // (the index overview's section labels) names a part, not the panel.
        for (var i = 0; i < panel.children.length; i++) {
            var node = panel.children[i];
            if (/^H[1-6]$/.test(node.tagName)) {
                return (node.textContent || '').trim();
            }
        }
        return '';
    }

    /** Normalise an option component ECharts accepts as either object or array. */
    function toArray(value) {
        if (value == null) return [];
        return Array.isArray(value) ? value : [value];
    }

    /**
     * A short, correct, localized description of what a chart shows.
     *
     * ECharts writes its own if you let it, and on this codebase that came out
     * at up to 2,506 characters — an auto-recitation of series names and data
     * points, cut off mid-list at "the first 10 items", carrying a literal
     * `NaN` on the two custom-series panels, and in ENGLISH on the French
     * site, where it was the only text alternative a screen-reader user got.
     * Setting `aria.label.description` replaces the whole generated string, so
     * what a reader hears is now the panel's own heading — already translated,
     * already the thing a sighted reader reads first — plus the shape of the
     * data and, where the chart is windowed, how to move the window.
     *
     * It reads the option the caller is ABOUT to set, not `getOption()`. The
     * previous version described the chart after the fact, which meant a deep
     * clone of the live option (series data included) plus a second, non-lazy
     * `setOption` for every render — four full update passes per registered
     * chart once the explicit re-apply was counted, and the five `lazyUpdate`
     * callers never got their deferred frame. The outgoing option carries the
     * same title, series and dataZoom; describing it before the native call
     * costs nothing.
     *
     * The counts are computed defensively and dropped entirely if anything is
     * not a plain array: announcing a wrong number is worse than announcing
     * none, and "NaN" is how the last version of this failed.
     */
    function describeOption(el, option) {
        var title = panelTitleFor(el);
        var titles = toArray(option && option.title);
        if (!title && titles[0]) {
            title = String(titles[0].text || '').trim();
        }
        if (!title) title = t('Chart');

        var series = toArray(option && option.series).filter(function (s) {
            return !(s && s.iwacAnnotation);
        });
        var points = 0;
        var countable = series.length > 0;
        for (var i = 0; i < series.length; i++) {
            var d = series[i] && series[i].data;
            if (Array.isArray(d)) points += d.length;
            else { countable = false; break; }
        }

        var text;
        if (!countable || !isFinite(points) || points <= 0) {
            text = t('chart_aria_plain', { title: title });
            // `P.emptyChartOption` draws its message on the canvas, where no
            // screen reader can find it.
            var note = titles[0] ? String(titles[0].text || '').trim() : '';
            if (!series.length && note && note !== title) text += ' ' + note + '.';
        } else if (series.length === 1) {
            // `count`, not a free placeholder: t() picks the plural form
            // only from `count`, and "1 values" is what `points` produced.
            text = t('chart_aria_single', { title: title, count: points });
        } else {
            text = t('chart_aria_summary', {
                title: title, series: series.length, count: points
            });
        }

        if (hasZoom(option)) text += ' ' + t('chart_aria_zoom');
        return text;
    }

    /**
     * Does this option carry a dataZoom the keyboard handler can drive?
     * Presence is enough: a merged repaint through `ns.repaint` strips the
     * builder's `start`/`end` so the reader's window survives, and the live
     * model always reports finite bounds when the keys are pressed.
     */
    function hasZoom(option) {
        var dz = toArray(option && option.dataZoom);
        return dz.length > 0 && !!dz[0];
    }

    /** True when at least one series in an option carries a data array. */
    function seriesCarryData(series) {
        for (var i = 0; i < series.length; i++) {
            if (series[i] && Array.isArray(series[i].data)) return true;
        }
        return false;
    }

    /** Fold the description into an option's `aria` block, keeping any caller keys. */
    function ariaWith(existing, description) {
        var aria = existing && typeof existing === 'object' ? existing : {};
        aria.enabled = true;
        var label = aria.label && typeof aria.label === 'object' ? aria.label : {};
        label.enabled = true;
        label.description = description;
        aria.label = label;
        return aria;
    }

    /* ----------------------------------------------------------------- */
    /*  Keyboard reach                                                    */
    /* ----------------------------------------------------------------- */

    /**
     * Make a chart host reachable and, where it is windowed, operable.
     *
     * ECharts binds everything to the pointer: legend toggles, the dataZoom
     * slider, treemap drill, the one click-to-navigate handler. It offers no
     * keyboard layer at all, so every chart on the dashboards was
     * mouse-and-sight-only. Two things are recoverable without inventing a
     * widget: the host becomes focusable, which is what lets a screen reader
     * land on it and read the description above; and where a chart has a
     * dataZoom — the Gantt's 82 rows, the timelines' 60-odd years — the arrow
     * keys move that window, through `dispatchAction`, which is ECharts' own
     * supported entry point for exactly this.
     *
     * The listener is attached once per host, not per render: the render
     * callback re-runs on every theme swap, and a listener added there stacks
     * a duplicate each time.
     */
    /**
     * Describe a chart on EVERY `setOption`, not just the first — and do it
     * on the way IN, as part of the same update.
     *
     * Describing once after the render callback is not enough: a facet
     * change, a tab, a pagination step all call `setOption(option, true)`
     * straight on the instance, and ECharts — whose `aria.enabled` is on at
     * theme level — regenerates its own label from the new option. So
     * expanding the Gantt from 20 rows to 82 silently swapped a 108-character
     * localized description for a 2,500-character English recitation of the
     * first ten newspapers. Measured on the rig, not reasoned about.
     *
     * The description is folded into the outgoing option's `aria` block
     * before the native call, so one `setOption` stays one update pass and
     * the caller's `{ notMerge, lazyUpdate }` form passes through untouched.
     * A full rebuild (notMerge, or series carrying data) is re-described; a
     * partial merge that touches neither — a legend toggle, a layout nudge —
     * keeps the last description, which ECharts also keeps because a merge
     * leaves `aria` alone. Patching the instance is what makes this hold for
     * every caller without each one remembering.
     *
     * ECharts hangs its own label on a div INSIDE the host, which `role="img"`
     * prunes from the accessibility tree along with the rest of the subtree —
     * so the host carries the name itself or it is a focusable, unlabelled div.
     */
    /**
     * Keys ECharts reads beside `baseOption`. Anything else on an
     * `R.withMedia` wrapper — a `tooltip`, a `series`, an `iwacRows` — is
     * silently dropped: ECharts takes the base and the media rules and
     * ignores the rest, and the table reads the base too. Issue #50 found
     * two charts whose custom tooltips had never once been shown that way.
     */
    var WRAPPER_KEYS = { baseOption: 1, media: 1, options: 1, timeline: 1 };

    /** The keys of `option` that ECharts will ignore (empty when none). */
    ns.misplacedOptionKeys = function (option) {
        if (!option || typeof option !== 'object' || !option.baseOption) return [];
        return Object.keys(option).filter(function (key) {
            return !WRAPPER_KEYS[key] && option[key] !== undefined;
        });
    };

    /**
     * `setOption`'s second argument (either form — `true`, or
     * `{ lazyUpdate, … }`, or the legacy `(option, notMerge, lazyUpdate)`)
     * rewritten as a not-merge. `replaceMerge` is dropped: a not-merge
     * replaces everything already.
     */
    function asNotMerge(arg, legacyLazy) {
        var out = { notMerge: true };
        if (arg && typeof arg === 'object') {
            for (var k in arg) {
                if (Object.prototype.hasOwnProperty.call(arg, k) && k !== 'replaceMerge') out[k] = arg[k];
            }
            out.notMerge = true;
        } else if (legacyLazy) {
            out.lazyUpdate = true;
        }
        return out;
    }

    /**
     * Width in px of `text` in the axis-name face (condensed, 500).
     * No canvas (jsdom): ~0.6em a character.
     */
    var _nameContext = null;
    function axisNameWidth(text, size) {
        var w = 0;
        try {
            if (_nameContext === null) {
                var canvas = typeof document !== 'undefined' && document.createElement
                    ? document.createElement('canvas') : null;
                _nameContext = (canvas && canvas.getContext && canvas.getContext('2d')) || false;
            }
            if (_nameContext) {
                var tokens = (ns.getChartTokens && ns.getChartTokens()) || {};
                _nameContext.font = '500 ' + size + 'px ' + (tokens.fontCondensed || 'sans-serif');
                w = _nameContext.measureText(text).width;
            }
        } catch (e) { w = 0; }
        return Math.ceil(w || text.length * size * 0.6);
    }

    /** ECharts' own default `nameGap`. */
    var DEFAULT_NAME_GAP = 15;

    /** True when `axis` prints its name past the right end of the grid. */
    function namedAtRightEnd(axis) {
        if (!axis || typeof axis !== 'object' || axis.show === false || axis.inverse) return false;
        if (axis.name == null || String(axis.name) === '') return false;
        if (axis.nameRotate) return false;
        var loc = axis.nameLocation;
        return loc === undefined || loc === 'end' || loc === 'max';
    }

    /** Copy of `base` with `over`'s own keys on top (shallow). */
    function overlay(base, over) {
        var out = {};
        var k;
        for (k in base) if (Object.prototype.hasOwnProperty.call(base, k)) out[k] = base[k];
        if (over && typeof over === 'object') {
            for (k in over) if (Object.prototype.hasOwnProperty.call(over, k)) out[k] = over[k];
        }
        return out;
    }

    /**
     * Widen the right grid gutter for every x axis whose name sits at the
     * axis END (ECharts' default `nameLocation`), so the name is not cut at
     * the canvas edge.
     *
     * `grid.containLabel` reserves room for axis LABELS only, never for the
     * axis name: a "Year" printed after the last tick of a time axis drew
     * nameGap + its own width past `grid.right`, and a 24px gutter (12px on
     * phones, where `R.gridMedia` tightens it) cut it to "Ye". Every builder
     * left the name where ECharts puts it, so the fix is here, once, for
     * every chart and every media rule: a numeric `grid.right` smaller than
     * the name needs is raised to it. Percent or unset gutters are left to
     * the builder. Mutates `option` in place, like the aria block does.
     *
     * @param {Object} option  a flat option or an `R.withMedia` wrapper
     */
    ns.reserveAxisNameRoom = function (option) {
        if (!option || typeof option !== 'object') return;
        var base = option.baseOption || option;
        var baseAxes = toArray(base.xAxis);
        var baseGrids = toArray(base.grid);
        if (!baseAxes.length) return;

        function fit(axes, grids, gridOwners) {
            axes.forEach(function (axis) {
                if (!namedAtRightEnd(axis)) return;
                var idx = axis.gridIndex || 0;
                var grid = grids[idx];
                if (!grid || typeof grid !== 'object' || typeof grid.right !== 'number') return;
                var style = axis.nameTextStyle || {};
                var size = typeof style.fontSize === 'number' ? style.fontSize : (ns.CHART_FONT || 13);
                var gap = typeof axis.nameGap === 'number' ? axis.nameGap : DEFAULT_NAME_GAP;
                var need = gap + axisNameWidth(String(axis.name), size) + 6;
                if (grid.right < need && gridOwners[idx]) gridOwners[idx].right = need;
            });
        }

        fit(baseAxes, baseGrids, baseGrids);

        // A media rule merges over the base: its axis keys over the base
        // axis, and its grid over the base grid. Raise only a gutter the rule
        // sets itself; one it leaves alone keeps the base's, raised above.
        toArray(option.media).forEach(function (rule) {
            var opt = rule && rule.option;
            if (!opt || typeof opt !== 'object') return;
            var ruleGrids = toArray(opt.grid);
            if (!ruleGrids.length) return;
            var ruleAxes = toArray(opt.xAxis);
            var axes = baseAxes.map(function (axis, i) { return overlay(axis, ruleAxes[i]); });
            var grids = baseGrids.length
                ? baseGrids.map(function (g, i) { return overlay(g, ruleGrids[i]); })
                : ruleGrids.map(function (g) { return overlay({}, g); });
            var owners = grids.map(function (_g, i) {
                var own = ruleGrids[i];
                return own && typeof own === 'object' && typeof own.right === 'number' ? own : null;
            });
            fit(axes, grids, owners);
        });
    };

    /**
     * Read `grid.containLabel: true` as ECharts 6's own label bounds.
     *
     * The builders say `containLabel`, which ECharts 6 keeps as a legacy path
     * that under-measures: long names were drawn from 8px LEFT of the canvas
     * ("Roch Marc Christian Kaboré" lost its first letter), and an axis name
     * stays where it is put, across the tick labels. The replacement measures
     * the labels it draws and moves the name clear of them. Here, once, for
     * the base option and every media rule, since one rule left on the old
     * path would put the whole chart back on it.
     */
    function useLabelBounds(option) {
        [option.baseOption || option].concat(toArray(option.media).map(function (rule) {
            return (rule && rule.option) || {};
        })).forEach(function (part) {
            toArray(part.grid).forEach(function (grid) {
                if (!grid || grid.containLabel !== true) return;
                grid.containLabel = false;
                grid.outerBoundsMode = 'same';
                grid.outerBoundsContain = 'axisLabel';
            });
        });
    }

    /**
     * Give the host the height its option asks for. A chart with one row per
     * item (C.horizontalBar) knows how tall it has to be to name every row;
     * its host was 320px whatever it held, so ECharts dropped every second
     * name. `iwacMinHeight` is that height in px, or a function of the host's
     * width. Only ever a floor, only on a full paint, and never over a
     * min-height the block has set on the host itself.
     */
    function giveHeight(instance, el, base, arg) {
        var full = arg === true || !!(arg && typeof arg === 'object' && (arg.notMerge || arg.replaceMerge));
        if (!el || !el.style || !(full || base.iwacMinHeight)) return;
        if (el.style.minHeight && el.style.minHeight !== el._iwacMinHeight) return;
        var asked = typeof base.iwacMinHeight === 'function'
            ? base.iwacMinHeight(instance.getWidth()) : base.iwacMinHeight;
        var next = '';
        if (asked > 0) {
            el.style.minHeight = '';
            if (el.clientHeight < asked) next = Math.ceil(asked) + 'px';
        }
        el.style.minHeight = next;
        el._iwacMinHeight = next;
        if (el.clientHeight && el.clientHeight !== instance.getHeight()) instance.resize();
    }

    function trackOptionChanges(instance, el) {
        if (!instance || instance._iwacAriaPatched) return;
        instance._iwacAriaPatched = true;
        var native = instance.setOption;
        instance.setOption = function (option, arg) {
            var description = null;
            var args = arguments;
            // A theme swap re-runs the render callback; its first paint is
            // made a full rebuild here, so a callback that paints with a
            // plain `setOption(option)` still builds its model on the theme
            // `swapChartTheme` just installed — one pass, not a merge
            // followed by `setTheme()`. Only the first call: a later one in
            // the same callback may be a deliberate merge on top of it.
            if (instance._iwacRebuildNext && option && typeof option === 'object') {
                instance._iwacRebuildNext = false;
                arg = asNotMerge(arg, arguments[2]);
                args = [option, arg];
            }
            var misplaced = ns.misplacedOptionKeys(option);
            if (misplaced.length) {
                // An error, not a throw: the chart still draws (with the
                // builder's defaults), and the browser suite fails on it.
                console.error('IWACVis: ' + misplaced.join(', ')
                    + ' set beside baseOption is ignored by ECharts; set it on option.baseOption');
            }
            if (option && typeof option === 'object') {
                try { giveHeight(instance, el, option.baseOption || option, arg); }
                catch (e) { /* the chart draws in the box it has */ }
                useLabelBounds(option);
                try { ns.reserveAxisNameRoom(option); }
                catch (e) { /* layout nudge only — never let it break a render */ }
                try {
                    var base = option.baseOption || option;
                    var notMerge = arg === true
                        || !!(arg && typeof arg === 'object' && arg.notMerge);
                    var series = toArray(base.series);
                    if (notMerge || !instance._iwacAriaDescription || seriesCarryData(series)) {
                        description = describeOption(el, base);
                        instance._iwacAriaDescription = description;
                        // The same option is what "View as table" reads —
                        // kept by reference, never cloned, and only when it
                        // carries data (a legend nudge is not a repaint of
                        // the numbers).
                        instance._iwacLastOption = base;
                    } else {
                        description = instance._iwacAriaDescription;
                    }
                    base.aria = ariaWith(base.aria, description);
                } catch (e) { description = null; /* enhancement only — never let aria break a render */ }
            }
            var result = native.apply(instance, args);
            if (description && el && el.setAttribute) el.setAttribute('aria-label', description);
            notifyRepaint(el);
            return result;
        };
    }

    /**
     * Tell the panel its chart was repainted. The toolbar's open table
     * listens for this (it bubbles to the panel) and re-reads the option,
     * so a facet change under an open table changes the table too.
     */
    function notifyRepaint(el) {
        if (!el || typeof el.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return;
        try { el.dispatchEvent(new CustomEvent('iwac:repaint', { bubbles: true })); }
        catch (e) { /* enhancement only */ }
    }

    /**
     * The option a chart host was last painted with data — the one the
     * table and the CSV are built from. Null when the chart is gone or has
     * only ever shown an empty state.
     */
    ns.lastOption = function (el) {
        var live = ns.getLiveChart(el);
        return live && live._iwacLastOption ? live._iwacLastOption : null;
    };

    /** The keys `makeChartFocusable` moves a dataZoom window with. */
    var WINDOW_KEYS = {
        ArrowRight: true, ArrowDown: true, ArrowLeft: true, ArrowUp: true,
        PageDown: true, PageUp: true, Home: true, End: true
    };

    function makeChartFocusable(el) {
        if (!el || el._iwacKeyboard) return;
        el._iwacKeyboard = true;
        el.setAttribute('tabindex', '0');
        // ECharts writes aria-label on this same element from the description
        // above; role="img" is what makes an AT treat the pair as one labelled
        // graphic rather than an unlabelled focusable div.
        el.setAttribute('role', 'img');
        el.addEventListener('keydown', function (event) {
            if (event.altKey || event.ctrlKey || event.metaKey) return;
            if (!WINDOW_KEYS[event.key]) return;
            var instance = ns.getLiveChart(el);
            if (!instance) return;
            // `getOption()` deep-copies the whole live option, series data
            // included, so it is read only once we know it can matter: Tab
            // leaving the chart, or an arrow key held down to scroll past a
            // chart that has no window, used to copy every point per keypress.
            // The option the chart was last painted with is kept by reference
            // (trackOptionChanges) and answers "is there a window?" for free.
            var painted = instance._iwacLastOption;
            if (painted && !hasZoom(painted)) return;
            var option;
            try { option = instance.getOption(); } catch (e) { return; }
            if (!hasZoom(option)) return;

            var start = Number(option.dataZoom[0].start);
            var end = Number(option.dataZoom[0].end);
            if (!isFinite(start)) start = 0;
            if (!isFinite(end)) end = 100;
            var span = Math.max(1, end - start);
            var step = Math.max(1, span / 4);
            var next;
            switch (event.key) {
                case 'ArrowRight': case 'ArrowDown': next = start + step; break;
                case 'ArrowLeft':  case 'ArrowUp':   next = start - step; break;
                case 'PageDown':                     next = start + span; break;
                case 'PageUp':                       next = start - span; break;
                case 'Home':                         next = 0; break;
                case 'End':                          next = 100 - span; break;
                default: return;
            }
            // preventDefault only once we know we are acting: an arrow key on
            // a chart with no window must still scroll the page.
            event.preventDefault();
            next = Math.max(0, Math.min(100 - span, next));
            instance.dispatchAction({ type: 'dataZoom', start: next, end: next + span });
        });
    }

    /**
     * Close every open chart tooltip when the page scrolls or a touch lands
     * outside the chart that owns it.
     *
     * The theme appends tooltips to <body> (`appendTo: 'body'`, iwac-theme.js)
     * and ECharts hides one only on its own chart's `globalout` — a mouse
     * leaving the canvas. A finger never leaves: a tap on a phone opened the
     * tooltip and it stayed, floating over whatever scrolled under it (the
     * newspaper card over the world map on the overview page) until the
     * reader tapped inside that same chart again. One listener pair for the
     * page; a scroll burst hides each chart's tooltip once, at its start, so a
     * long fling dispatches nothing per frame.
     */
    function hideChartTips(except) {
        for (var i = 0; i < ns._charts.length; i++) {
            var entry = ns._charts[i];
            if (!entry || entry.kind !== 'echarts' || !entry.instance) continue;
            if (except && entry.el && entry.el.contains(except)) continue;
            try {
                if (!entry.instance.isDisposed()) entry.instance.dispatchAction({ type: 'hideTip' });
            } catch (e) { /* an instance torn down mid-loop */ }
        }
    }
    ns.hideChartTips = hideChartTips;

    (function bindTooltipDismissal() {
        if (typeof window === 'undefined' || typeof document === 'undefined') return;
        var scrolling = false;
        var settle = debounce(function () { scrolling = false; }, 200);
        // Capture: a scroll inside a scrolling panel does not bubble.
        window.addEventListener('scroll', function () {
            if (!scrolling) {
                scrolling = true;
                hideChartTips(null);
            }
            settle();
        }, { capture: true, passive: true });
        // `pointerdown` for touch and pen only: a mouse is already handled by
        // ECharts' `globalout`, and a click elsewhere must not race it.
        document.addEventListener('pointerdown', function (event) {
            if (event.pointerType === 'mouse') return;
            hideChartTips(event.target);
        }, { capture: true, passive: true });
    })();

    /**
     * Create an ECharts instance with the current IWAC theme applied.
     * Returns the ECharts instance. Caller is responsible for setOption().
     * Not normally called directly — prefer `ns.registerChart()`.
     */
    /**
     * ECharts' production build carries English and Chinese only, so the
     * `locale: 'FR'` every French chart asked for fell back to English: the
     * Topic Explorer calendar labelled its months "Jan", "Feb" on French
     * pages. The French locale is registered here, once, from the module's
     * own Intl-derived names (iwac-i18n.js); ECharts merges what it does not
     * carry (aria templates the module overrides anyway) from English.
     */
    var frenchLocaleRegistered = false;
    function registerFrenchLocale() {
        if (frenchLocaleRegistered || typeof echarts.registerLocale !== 'function'
                || !ns.monthNames || !ns.weekdayNames) {
            return;
        }
        frenchLocaleRegistered = true;
        echarts.registerLocale('FR', {
            time: {
                month: ns.monthNames('long'),
                monthAbbr: ns.monthNames('short'),
                dayOfWeek: ns.weekdayNames('long'),
                dayOfWeekAbbr: ns.weekdayNames('short'),
                // The calendar's one-letter day column.
                dayOfWeekShort: ['D', 'L', 'M', 'M', 'J', 'V', 'S']
            },
            legend: { selector: { all: 'Tout', inverse: 'Inverser' } }
        });
    }

    ns.initChart = function (el, initOpts) {
        if (typeof echarts === 'undefined') {
            console.warn('IWACVis: ECharts not loaded');
            return null;
        }
        // `locale` decides how ECharts words anything it generates itself —
        // the calendar's month and day names above all — so it follows the
        // site's language rather than ECharts' default.
        if (ns.locale === 'fr') registerFrenchLocale();
        // ECharts may have arrived after iwac-theme.js registered nothing
        // (a chart-less block loaded shared-core first): register now, or
        // init falls back to ECharts' default theme.
        if (typeof ns.ensureChartTheme === 'function') ns.ensureChartTheme();
        var opts = { locale: ns.locale === 'fr' ? 'FR' : 'EN' };
        if (initOpts) {
            for (var k in initOpts) {
                if (Object.prototype.hasOwnProperty.call(initOpts, k)) opts[k] = initOpts[k];
            }
        }
        return echarts.init(el, ns.getChartTheme ? ns.getChartTheme() : null, opts);
    };

    /**
     * Register a chart so it re-renders on theme change.
     *
     * @param {HTMLElement} el
     * @param {function(HTMLElement, echarts.ECharts): void} render
     *   Called with (el, instance) on first render and after every theme swap.
     *   Typically this calls `instance.setOption({...})`.
     * @param {Object} [initOpts]  Passed to `echarts.init` — e.g.
     *   `{ renderer: 'svg' }` for a small static chart that wants crisp
     *   type at any zoom. Merged over the locale this module always sets.
     * @returns {echarts.ECharts|null}
     */
    ns.registerChart = function (el, render, initOpts) {
        var instance = ns.initChart(el, initOpts);
        if (!instance) return null;
        var entry = { el: el, render: render, instance: instance, kind: 'echarts' };

        var compactNow = function () {
            return !!(ns.panels && ns.panels.isCompact && ns.panels.isCompact(el));
        };
        entry._compact = compactNow();

        if (typeof ResizeObserver !== 'undefined') {
            var ro = new ResizeObserver(debounce(function () {
                if (!entry.instance || entry.instance.isDisposed()) return;
                // The observer watches the PANEL, and always reports once on
                // attach: without this check every chart ran a second full
                // layout right after its first paint, and another whenever
                // something beside it (a table opened under it) changed the
                // panel's height. ECharts' resize() does not compare sizes.
                if (el.clientWidth !== entry.instance.getWidth()
                    || el.clientHeight !== entry.instance.getHeight()) {
                    entry.instance.resize(
                        ns.prefersReducedMotion && ns.prefersReducedMotion()
                            ? undefined
                            : { animation: { duration: 200, easing: 'cubicOut' } }
                    );
                }
                // An option laid out in pixels (the word cloud) cannot be
                // stretched to a new box: its words keep their font size, so
                // a wider panel spreads them apart and a narrower one makes
                // them collide. It carries its own layout, and is laid out
                // again whenever the size differs from the one it was made for.
                var painted = entry.instance._iwacLastOption;
                if (painted && typeof painted.iwacRelayout === 'function') {
                    var w = entry.instance.getWidth();
                    var h = entry.instance.getHeight();
                    var made = painted.iwacSize || [];
                    if (w > 0 && h > 0 && (w !== made[0] || h !== made[1])) {
                        try { entry.instance.setOption(painted.iwacRelayout(w, h), true); }
                        catch (e) { console.error('IWACVis: relayout failed', e); }
                    }
                }
                // A `compact` flag sampled once per draw is wrong for the rest
                // of the chart's life: rotating a phone, opening a panel to
                // fullscreen or dragging a window past 600 px left the dense
                // layout on a narrow chart and the sparse one on a wide chart
                // until something else happened to redraw. `resize()` cannot
                // fix that — the option itself differs — so the render runs
                // again, and only when the answer actually changed.
                var next = compactNow();
                if (next === entry._compact) return;
                entry._compact = next;
                try { preserveChartView(entry.instance, function () { entry.render(el, entry.instance); }); }
                catch (e) { console.error('IWACVis: compact re-render failed', e); }
            }, 150));
            ro.observe(el.parentElement || el);
            entry._resizeObserver = ro;
        }

        ns._charts.push(entry);
        makeChartFocusable(el);
        // The patch below describes the chart inside the render's own
        // setOption — no follow-up pass.
        trackOptionChanges(instance, el);
        try { render(el, instance); } catch (e) { console.error('IWACVis: render failed', e); }

        // Auto-attach the shared panel toolbar (download button) if the
        // panel-toolbar module is loaded and the chart lives inside a
        // `.iwac-vis-panel` wrapper. Silently no-ops if either is absent.
        if (ns.panels && typeof ns.panels.autoAttachPanelToolbar === 'function') {
            try { ns.panels.autoAttachPanelToolbar(el); }
            catch (e) { console.error('IWACVis: panel toolbar attach failed', e); }
        }
        return instance;
    };

    /**
     * Return the currently-live ECharts instance for a given container,
     * or null if the chart is not tracked or has been disposed.
     *
     * Theme swaps do NOT replace the instance: `applyThemeToCharts` calls
     * `setTheme()` and re-runs the render callback on the same object, so a
     * reference captured from `registerChart()` — and anything bound to it
     * with `.on()` — stays valid across a light/dark toggle. Bind those
     * handlers outside the render callback, though: the callback re-runs on
     * every swap, so an `.on()` inside it stacks a duplicate listener each
     * time.
     *
     * What this lookup guards against is teardown. A block that rebuilds a
     * subtree disposes every instance inside it and drops the entries (see
     * `disposeCharts` in compare-newspapers.js), and `pruneCharts` evicts
     * anything disposed or detached. Callers that reach for a chart well
     * after registration — download buttons, deferred UI handlers — should
     * resolve through here so they can't read from a dead instance.
     */
    ns.getLiveChart = function (el) {
        for (var i = 0; i < ns._charts.length; i++) {
            var entry = ns._charts[i];
            if (entry.el !== el || entry.kind !== 'echarts') continue;
            if (entry.instance && !entry.instance.isDisposed()) return entry.instance;
            return null;
        }
        return null;
    };

    /* ----------------------------------------------------------------- */
    /*  Repaint — keep what the reader set                                */
    /* ----------------------------------------------------------------- */

    // The option components whose presence and count define a chart's
    // "shape". Two options with the same shape can be merged: the axes,
    // legend and zoom keep their interaction state and only the series are
    // replaced. A different shape — an empty-state title where a chart was,
    // a second axis appearing — is a full rebuild.
    var SHAPE_KEYS = ['title', 'legend', 'grid', 'xAxis', 'yAxis', 'polar',
        'radiusAxis', 'angleAxis', 'radar', 'dataZoom', 'visualMap', 'tooltip',
        'axisPointer', 'toolbox', 'brush', 'geo', 'parallel', 'parallelAxis',
        'singleAxis', 'timeline', 'graphic', 'calendar', 'dataset'];

    function optionShape(base) {
        var parts = [];
        for (var i = 0; i < SHAPE_KEYS.length; i++) {
            var value = base[SHAPE_KEYS[i]];
            if (value == null) continue;
            parts.push(SHAPE_KEYS[i] + ':' + toArray(value).length);
        }
        return parts.join('|');
    }

    /** A copy of a dataZoom list with the window bounds left out. */
    function withoutWindow(dataZoom) {
        return toArray(dataZoom).map(function (z) {
            if (!z || typeof z !== 'object') return z;
            var copy = {};
            for (var k in z) {
                if (!Object.prototype.hasOwnProperty.call(z, k)) continue;
                if (k === 'start' || k === 'end' || k === 'startValue' || k === 'endValue') continue;
                copy[k] = z[k];
            }
            return copy;
        });
    }

    /**
     * Re-measure every tracked chart and map.
     *
     * Each instance already has its own ResizeObserver, which covers a
     * container that changes size. This is for the case where the container
     * did not: the embed layer hides sibling panels and makes one full-bleed,
     * and the surviving panel's own box may settle a frame later. It used to
     * dispatch seven synthetic `window.resize` events over 1.5 seconds and
     * hope, which also woke every unrelated listener on the page.
     */
    ns.resizeCharts = function () {
        for (var i = 0; i < ns._charts.length; i++) {
            var entry = ns._charts[i];
            if (!entry || !entry.instance) continue;
            try {
                if (entry.kind === 'echarts' && !entry.instance.isDisposed()) {
                    entry.instance.resize(
                        ns.prefersReducedMotion && ns.prefersReducedMotion()
                            ? undefined
                            : { animation: { duration: 200 } }
                    );
                } else if (entry.kind === 'maplibre' && !entry.instance._removed
                        && typeof entry.instance.resize === 'function') {
                    entry.instance.resize();
                }
            } catch (e) { /* an instance torn down mid-loop */ }
        }
    };

    /**
     * Repaint a chart without discarding what the reader has set on it.
     *
     * `setOption(option, true)` — notMerge — is the safe default and every
     * facet, sort and term change used it, which is why adding a term to the
     * Ngram viewer reset its 65-year window to 0–100 and why switching the
     * sentiment model dropped every legend toggle. ECharts keeps legend
     * selection and the dataZoom window across a MERGE, and `replaceMerge`
     * lets the series list be replaced wholesale inside one — so when the
     * new option has the same shape as the last one painted here, that is
     * what this does. When it does not (the first paint, an empty-state
     * title replacing a chart, a component appearing or vanishing), it falls
     * back to a full rebuild, because a merge would leave the vanished
     * component on screen.
     *
     * The builders write `start: 0, end: 100` into every dataZoom; on a
     * merge those are dropped from the outgoing copy so the window the
     * reader dragged is the one that survives.
     *
     * A responsive `{baseOption, media}` option is never merged: ECharts
     * applies media in separate passes, and a `replaceMerge` on a media pass
     * without series removes the base series. A same-shape one is rebuilt
     * with the reader's zoom window and legend selection carried over.
     *
     * @param {echarts.ECharts} instance
     * @param {Object} option  a fresh option (possibly `{baseOption, media}`)
     * @param {{lazyUpdate?: boolean, notMerge?: boolean}} [opts]
     * @returns {boolean} true when the paint was a merge
     */
    ns.repaint = function (instance, option, opts) {
        if (!instance || (instance.isDisposed && instance.isDisposed())) return false;
        opts = opts || {};
        // With rules to apply, wrapped or beside the option's own keys.
        var wrapped = !!(option && (option.baseOption || option.media));
        var base = (option && option.baseOption) || option;
        var shape = base && typeof base === 'object' ? optionShape(base) : '';
        var stable = !!(shape && instance._iwacShape === shape);
        instance._iwacShape = shape;
        // ECharts applies media options in separate passes. replaceMerge on
        // a media pass without series removes the base series altogether.
        // Rebuild wrapped options while retaining the reader's zoom/legend.
        if (stable && wrapped && !opts.notMerge) {
            preserveChartView(instance, function () {
                instance.setOption(option, { notMerge: true, lazyUpdate: !!opts.lazyUpdate });
            });
            return false;
        }
        if (!stable || opts.notMerge) {
            instance.setOption(option, { notMerge: true, lazyUpdate: !!opts.lazyUpdate });
            return false;
        }
        // Only a plain option reaches the merge: a wrapped one returned above.
        var out = option;
        if (option.dataZoom) {
            out = {};
            for (var k in option) {
                if (Object.prototype.hasOwnProperty.call(option, k)) out[k] = option[k];
            }
            out.dataZoom = withoutWindow(option.dataZoom);
        }
        instance.setOption(out, { replaceMerge: ['series'], lazyUpdate: !!opts.lazyUpdate });
        return true;
    };

    /** Forget a chart's shape — after `clear()`, the next repaint must rebuild. */
    ns.forgetShape = function (instance) {
        if (instance) instance._iwacShape = null;
    };

    /**
     * Register a MapLibre GL map so it gets a new basemap style on theme change.
     *
     * @param {maplibregl.Map} map
     * @param {HTMLElement} [el]  Optional container reference (for dispose tracking)
     */
    ns.registerMap = function (map, el) {
        if (!map) return;
        ns._charts.push({ el: el || null, instance: map, kind: 'maplibre' });

        // Auto-attach the shared panel toolbar (download button) to map
        // panels too, using the same closest-panel lookup as ECharts.
        // Silent no-op when panel-toolbar.js didn't load or the map
        // container isn't inside a `.iwac-vis-panel`.
        if (el && ns.panels && typeof ns.panels.autoAttachPanelToolbar === 'function') {
            try { ns.panels.autoAttachPanelToolbar(el); }
            catch (e) { console.error('IWACVis: panel toolbar attach failed', e); }
        }
    };

    /**
     * Register a plain canvas renderer so it repaints on theme change.
     *
     * The third tracked `kind`, alongside 'echarts' and 'maplibre'. It exists
     * for the d3-force graphs (shared/graph-force.js), which paint straight to
     * a 2D canvas from `getChartTokens()`: a light/dark toggle only needs the
     * tokens re-read and one repaint, and MUST NOT re-run the simulation — the
     * layout the reader arranged has to survive the swap.
     *
     * Sizing is NOT routed through here: a canvas renderer owns its own
     * ResizeObserver on its container (which a window resize triggers anyway),
     * so adding it to the window-resize sweep would only repaint twice.
     *
     * @param {HTMLElement} el
     * @param {function(): void} repaint
     * @returns {{remove: function(): void}}
     */
    ns.registerRenderer = function (el, repaint) {
        var entry = { el: el, render: repaint, instance: null, kind: 'renderer' };
        ns._charts.push(entry);
        return {
            remove: function () {
                var i = ns._charts.indexOf(entry);
                if (i >= 0) ns._charts.splice(i, 1);
            }
        };
    };

    /**
     * Return the currently-live MapLibre instance for a given container,
     * or null if the map is not tracked or has been removed. Used by
     * the panel-toolbar download button to capture the current canvas
     * without closing over a stale reference.
     */
    ns.getLiveMap = function (el) {
        for (var i = 0; i < ns._charts.length; i++) {
            var entry = ns._charts[i];
            if (entry.el !== el || entry.kind !== 'maplibre') continue;
            if (entry.instance && !entry.instance._removed) return entry.instance;
            return null;
        }
        return null;
    };

    /**
     * Free whatever an entry holds: the ECharts instance (its canvas and
     * zrender state), the MapLibre map (its WebGL context — browsers cap
     * those at about sixteen and silently lose the oldest), and the
     * ResizeObserver `registerChart` attached. Idempotent; never throws.
     */
    function releaseEntry(entry) {
        try {
            if (entry.kind === 'echarts' && entry.instance && !entry.instance.isDisposed()) {
                entry.instance.dispose();
            } else if (entry.kind === 'maplibre' && entry.instance && !entry.instance._removed
                && typeof entry.instance.remove === 'function') {
                entry.instance.remove();
            }
        } catch (e) { /* already gone */ }
        if (entry._resizeObserver) {
            try { entry._resizeObserver.disconnect(); } catch (e) { /* ignore */ }
            entry._resizeObserver = null;
        }
    }

    /**
     * Remove dead charts from the tracking array.
     *
     * "Dead" means disposed or removed — NOT detached. A host that has left
     * the document is not necessarily gone for good: the laïcité dossier
     * parks its trends chart panel outside the document between views and
     * re-attaches it, and disposing it on a theme toggle in the meantime
     * would blank the chart on the way back. So detachment is no signal
     * here; a block that throws a subtree away says so with
     * `ns.disposeWithin` below. (Canvas renderers are the exception and
     * always were: they hold no instance, so their container's presence is
     * the only liveness they have.)
     */
    ns.pruneCharts = function () {
        ns._charts = ns._charts.filter(function (c) {
            var alive = false;
            if (c.kind === 'echarts') alive = !!(c.instance && !c.instance.isDisposed());
            else if (c.kind === 'maplibre') alive = !!(c.instance && !c.instance._removed);
            // A canvas renderer has no instance to interrogate — it lives
            // exactly as long as its container is still in the document.
            else if (c.kind === 'renderer') alive = !!(c.el && c.el.isConnected);
            if (!alive) releaseEntry(c);
            return alive;
        });
    };

    /**
     * Dispose every tracked chart and map inside `root`, and forget them.
     *
     * The call to make BEFORE clearing a subtree that holds charts — a view
     * host, a detail pane, a results area — so the instances go with the
     * DOM instead of outliving it. Until v1.59.0 only compare-newspapers did
     * this (its private `disposeCharts`, promoted here); every other view
     * switch — the laïcité dossier's views, a Topic Explorer detail — left
     * the ECharts instance, its canvas and its ResizeObserver alive behind a
     * detached node, so the array grew by three or four entries per
     * interaction and the next dark-mode toggle re-rendered all of them. A
     * MapLibre map inside `root` is `remove()`d, which is also what gives
     * its WebGL context back. Returns how many entries were released.
     *
     * @param {Element} root
     * @returns {number}
     */
    ns.disposeWithin = function (root) {
        if (!root || !root.contains || !ns._charts.length) return 0;
        var kept = [];
        var released = 0;
        ns._charts.forEach(function (entry) {
            var inside = entry.el && (entry.el === root || root.contains(entry.el));
            if (!inside) { kept.push(entry); return; }
            releaseEntry(entry);
            released++;
        });
        ns._charts = kept;
        return released;
    };

    /* ----------------------------------------------------------------- */
    /*  Theme change handling                                             */
    /* ----------------------------------------------------------------- */

    /**
     * Re-render every tracked chart against the current theme.
     *
     * For ECharts we rebuild the theme from the current CSS variables
     * (via refreshThemes), install it on the instance and re-run the
     * registered render callback (`swapChartTheme`). The instance keeps its
     * DOM (no detach / reattach flash, no re-init cost), and the render
     * picks up any theme tokens that callers baked into their option
     * literal via `getChartTokens()`. The render callback rebuilds the
     * option from scratch with `setOption(..., true)` — the canonical IWAC
     * pattern — which is what lets that one paint apply the theme too.
     * Charts on screen repaint at once; the rest one per frame.
     *
     * For MapLibre we swap the style URL. The `createIwacMap` factory
     * registers an `onStyleReady` callback that re-runs on every
     * `style.load`, so custom sources / layers / markers get rebuilt
     * automatically after the basemap swap.
     *
     * For a plain canvas renderer (kind 'renderer') we just call its repaint:
     * it reads `getChartTokens()` per frame, and its layout must survive the
     * swap untouched.
     */
    // A layout/theme redraw uses callers' full-rebuild render callbacks.
    // Retain only interactive view state, never old series or theme options.
    // getOption is deliberately confined to these infrequent redraws.
    function preserveChartView(instance, redraw) {
        var state = {};
        try {
            var current = instance.getOption();
            ['dataZoom', 'legend'].forEach(function (kind) {
                if (!current[kind] || !current[kind].length) return;
                var keys = kind === 'legend' ? ['selected'] : ['start', 'end', 'startValue', 'endValue', 'rangeMode'];
                state[kind] = current[kind].map(function (component) {
                    var kept = {};
                    keys.forEach(function (key) {
                        if (component[key] !== undefined) kept[key] = component[key];
                    });
                    return kept;
                });
            });
        } catch (e) { /* no readable view state: still perform the redraw */ }
        redraw();
        if (Object.keys(state).length) instance.setOption(state);
    }

    /**
     * Swap one ECharts instance to `themeName` and redraw it — ONE update
     * pass, not two.
     *
     * `setTheme()` is not cheap in ECharts 6.1: it recreates the model under
     * the new theme and runs a full prepare + update, and the render callback
     * that follows rebuilds the option with `setOption(…, true)` and pays a
     * second full pass. A not-merge `setOption` already builds its new model
     * from the instance's `_theme`, so swapping that field first (ECharts' own
     * `_updateTheme`, which is what `setTheme` calls before it updates) and
     * letting the render paint is the whole theme change.
     *
     * Both names are internal, so the result is checked rather than assumed:
     * unless the live model is built on the theme just installed — the
     * render bailed out before painting (an async paint), or a future
     * ECharts renamed either field — the public `setTheme()` runs after the
     * render, which is the old two-pass behaviour with the order swapped.
     */
    function swapChartTheme(entry, themeName) {
        var instance = entry.instance;
        var render = function () {
            // Re-create components under the new theme, even when the
            // caller normally uses merged repaints.
            ns.forgetShape(instance);
            if (typeof entry.render !== 'function' || !entry.el) return;
            // The callback's first setOption becomes a not-merge (see
            // trackOptionChanges), whether or not it passed `true`; the flag
            // never outlives the callback, so an async paint after it, or a
            // reader's later merge, is left as written.
            instance._iwacRebuildNext = true;
            try { entry.render(entry.el, instance); }
            finally { instance._iwacRebuildNext = false; }
        };
        preserveChartView(instance, function () {
            if (!themeName || typeof instance.setTheme !== 'function') { render(); return; }
            if (typeof instance._updateTheme !== 'function') {
                instance.setTheme(themeName);
                render();
                return;
            }
            instance._updateTheme(themeName);
            render();
            var model = instance._model;
            var theme = model && typeof model.getTheme === 'function' ? model.getTheme() : null;
            if (!instance._theme || !theme || theme.option !== instance._theme) {
                instance.setTheme(themeName);
            }
        });
    }

    /** True when `el` has a box that intersects the viewport now. */
    function inViewport(el) {
        if (!el || !el.isConnected || typeof el.getBoundingClientRect !== 'function') return false;
        var r = el.getBoundingClientRect();
        if (!r.width && !r.height) return false;
        var vw = window.innerWidth || document.documentElement.clientWidth;
        var vh = window.innerHeight || document.documentElement.clientHeight;
        return r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw;
    }

    function swapEntry(entry, themeName) {
        if (!entry.instance || entry.instance.isDisposed()) return;
        try { swapChartTheme(entry, themeName); }
        catch (e) { console.error('IWACVis: theme swap failed', e); }
    }

    // Bumped by every pass, so a toggle made while an earlier pass is still
    // working through its off-screen charts abandons that queue: the new
    // pass covers every chart again, in the newer theme.
    var themePass = 0;

    /**
     * @param {{sync: boolean}} [opts]  `sync`: repaint every chart in this
     *   task — for `beforeprint`, which snapshots before any frame runs.
     */
    ns.applyThemeToCharts = function (opts) {
        var sync = !!(opts && opts.sync);
        if (typeof ns.refreshThemes === 'function') ns.refreshThemes();
        ns.pruneCharts();
        var pass = ++themePass;
        var themeName = ns.getChartTheme ? ns.getChartTheme() : null;
        var entries = ns._charts.slice();

        // 1. Canvas renderers first, in registration order. Besides the force
        //    graphs, two blocks (laicite.js, scary-terms.js) register a
        //    renderer whose job is to refresh a colour map their charts read
        //    at render time — it has to have run before any of those charts
        //    repaint. refreshThemes() above already re-read the CSS
        //    variables; deliberately no re-layout: a force graph's positions
        //    are the reader's.
        entries.forEach(function (entry) {
            if (entry.kind !== 'renderer') return;
            try { entry.render(); }
            catch (e) { console.error('IWACVis: renderer repaint failed', e); }
        });

        // 2. Basemaps: a style swap is asynchronous on MapLibre's side anyway.
        entries.forEach(function (entry) {
            if (entry.kind !== 'maplibre') return;
            try {
                // Route through P.setMapTheme when shared/maplibre.js
                // is loaded — gives us the per-map no-op cache so a
                // theme attribute write that didn't actually change
                // the value can't blow away custom layers.
                var maps = ns.panels;
                var mode = ns.getCurrentTheme ? ns.getCurrentTheme() : 'light';
                if (maps && typeof maps.setMapTheme === 'function') {
                    maps.setMapTheme(entry.instance, mode);
                } else {
                    entry.instance.setStyle(ns.getBasemapStyle());
                }
            } catch (e) { console.error('IWACVis: basemap swap failed', e); }
        });

        // 3. ECharts: what the reader can see repaints now, in this task; the
        //    rest one per animation frame, in registration order, so a page
        //    of twenty charts does not freeze the toggle for the length of
        //    twenty full rebuilds. (The same stagger the index overview
        //    uses for its first mount.)
        var deferred = [];
        entries.forEach(function (entry) {
            if (entry.kind !== 'echarts') return;
            if (sync || inViewport(entry.el)) swapEntry(entry, themeName);
            else deferred.push(entry);
        });
        if (!deferred.length) return;
        var schedule = typeof window.requestAnimationFrame === 'function'
            ? function (fn) { window.requestAnimationFrame(fn); }
            : function (fn) { setTimeout(fn, 16); };
        (function next() {
            schedule(function () {
                if (pass !== themePass) return;
                var entry = deferred.shift();
                if (entry) swapEntry(entry, themeName);
                if (deferred.length) next();
            });
        })();
    };

    /* ----------------------------------------------------------------- */
    /*  The condensed chart face                                          */
    /* ----------------------------------------------------------------- */

    // Axis labels, legends and tooltips use the theme's --font-condensed,
    // which the theme's own pages only load at weight 600 (the nav strip).
    // Canvas text never triggers a web-font load, so a chart drawn before the
    // 500 face arrives keeps the fallback for good. Ask for it now (charts
    // mount on view, usually later), and if a chart beat it, repaint once
    // through the theme-swap path. No face matches on a route without the
    // theme's fonts, so nothing happens there.
    (function preloadCondensedFace() {
        if (typeof document === 'undefined' || !document.fonts || !document.fonts.load) return;
        var tokens = ns._currentTokens;
        var family = tokens && tokens.fontCondensed;
        // Without the theme token it fell back to the body face: nothing to wait for.
        if (!family || family === tokens.fontFamily) return;
        var spec = '500 ' + ns.CHART_FONT + 'px ' + family;
        // check() is true once every matching face is in (or when none
        // matches): either way there is nothing to repaint for.
        if (document.fonts.check(spec)) return;
        document.fonts.load(spec).then(function (faces) {
            if (!faces || !faces.length) return;
            ns.pruneCharts();
            if (ns._charts.length) ns.applyThemeToCharts();
        }).catch(function () { /* a failed font keeps the fallback face */ });
    })();

    /* ----------------------------------------------------------------- */
    /*  body[data-theme] observer                                         */
    /* ----------------------------------------------------------------- */

    var _lastTheme = ns.getCurrentTheme ? ns.getCurrentTheme() : 'light';

    function handleThemeChange() {
        var now = ns.getCurrentTheme();
        if (now === _lastTheme) return;
        _lastTheme = now;
        ns.applyThemeToCharts();
    }

    function observeTheme() {
        var observer = new MutationObserver(function (mutations) {
            for (var i = 0; i < mutations.length; i++) {
                if (mutations[i].attributeName === 'data-theme') {
                    handleThemeChange();
                    break;
                }
            }
        });
        observer.observe(document.body, { attributes: true, attributeFilter: ['data-theme'] });

        // Follow OS pref too, but only while no explicit body attribute is set.
        if (window.matchMedia) {
            window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
                if (!document.body.getAttribute('data-theme')) handleThemeChange();
            });
            // Reduced-motion is baked into the ECharts theme at build time
            // (iwac-theme.js buildTheme → `animation`), so a mid-session
            // preference flip needs a theme rebuild + re-render to apply.
            window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', function () {
                ns.applyThemeToCharts();
            });
        }
    }

    /* ----------------------------------------------------------------- */
    /*  Window resize -> chart.resize()                                   */
    /* ----------------------------------------------------------------- */
    //
    // ECharts canvases do NOT auto-resize when their container shrinks or
    // grows. `registerChart` gives every chart its own ResizeObserver, so
    // this window listener is only the fallback for a browser without one.
    //
    // MapLibre maps are deliberately absent. `trackResize` (on by default)
    // gives each map a ResizeObserver on its own container, which a window
    // resize already trips; resizing them again here re-measured and
    // re-rendered every map on the page a second time per drag.

    var handleWindowResize = debounce(function () {
        ns.pruneCharts();
        ns._charts.forEach(function (entry) {
            try {
                if (entry.kind === 'echarts' && entry.instance && !entry._resizeObserver) {
                    entry.instance.resize();
                }
            } catch (e) {
                // Swallow — a disposed chart shouldn't take the whole page down
            }
        });
    }, 120);

    function observeResize() {
        if (typeof ResizeObserver !== 'undefined') return;
        window.addEventListener('resize', handleWindowResize, { passive: true });
    }

    /* ----------------------------------------------------------------- */
    /*  Print: charts in the light theme, collapsed tables open            */
    /* ----------------------------------------------------------------- */
    //
    // The theme's print sheet forces the light palette on paper, but a
    // canvas keeps the colours it was painted with, so a page printed from
    // dark mode put dark charts on a white sheet (issue #57). `beforeprint`
    // pins `body[data-theme="light"]` and repaints every chart in this task
    // — the snapshot is taken before any animation frame — and `afterprint`
    // puts the attribute back, which the observer above turns into a normal
    // repaint. Closed `<details>` (the data tables) open for the sheet and
    // close again after. MapLibre restyles asynchronously, so a map may
    // print in the theme it had.

    var _printState = null;

    function handleBeforePrint() {
        if (_printState) return;
        var body = document.body;
        _printState = { theme: null, details: [] };
        if (ns.getCurrentTheme && ns.getCurrentTheme() === 'dark') {
            _printState.theme = { had: body.hasAttribute('data-theme'), value: body.getAttribute('data-theme') };
            body.setAttribute('data-theme', 'light');
            _lastTheme = 'light';
            ns.applyThemeToCharts({ sync: true });
        }
        var closed = document.querySelectorAll('.iwac-vis-block details:not([open])');
        Array.prototype.forEach.call(closed, function (details) {
            details.open = true;
            _printState.details.push(details);
        });
    }

    function handleAfterPrint() {
        var state = _printState;
        _printState = null;
        if (!state) return;
        state.details.forEach(function (details) { details.open = false; });
        if (state.theme) {
            if (state.theme.had) document.body.setAttribute('data-theme', state.theme.value);
            else document.body.removeAttribute('data-theme');
        }
    }

    function observePrint() {
        window.addEventListener('beforeprint', handleBeforePrint);
        window.addEventListener('afterprint', handleAfterPrint);
    }

    function bootstrapObservers() {
        observeTheme();
        observePrint();
        observeResize();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bootstrapObservers);
    } else {
        bootstrapObservers();
    }

    /* ----------------------------------------------------------------- */
    /*  Shared helpers                                                    */
    /* ----------------------------------------------------------------- */

    /** Convert either {key: value} or array format to [{ name, value, itemId? }]. */
    ns.toEntries = function (data) {
        if (!data) return [];
        if (Array.isArray(data)) return data;
        return Object.keys(data).map(function (k) { return { name: k, value: data[k] }; });
    };

})();
