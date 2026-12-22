/**
 * IWAC Visualizations — ECharts theme integration
 *
 * Reads the IWAC theme's CSS custom properties at runtime (via
 * `getComputedStyle`) and builds matching ECharts theme objects. This keeps
 * chart colors in sync with:
 *   - the theme's SCSS tokens (asset/sass/abstracts/variables/_colors.scss)
 *   - the admin-configured primary color (injected inline in layout.phtml)
 *   - light/dark switching (body[data-theme] + prefers-color-scheme)
 *
 * Theme switching uses `chart.setTheme()` — supported in ECharts 6.0.0+ —
 * orchestrated from dashboard-core.js so individual chart modules don't
 * each register a theme observer. This file exposes:
 *   IWACVis.refreshThemes()      rebuild + re-register both themes from CSS
 *   IWACVis.getCurrentTheme()    'light' | 'dark'
 *   IWACVis.getChartTheme()      'iwac-light' | 'iwac-dark'
 *   IWACVis.getChartTokens()     the token object actually used by the current theme
 *   IWACVis.getPalette()         the ordered categorical series scale
 *   IWACVis.getSeriesColor(n)    one slot of that scale (wraps)
 *   IWACVis.getEntityTypeColor(t) an index Type's --type-entity-* colour
 *   IWACVis.getBasemapStyle()    MapLibre style URL matching current theme
 *   IWACVis.resolveCssVar(name)  a custom property as legacy rgb(), '' if unset
 */
(function () {
    'use strict';

    var ns = window.IWACVis = window.IWACVis || {};

    /* ----------------------------------------------------------------- */
    /*  Token fallbacks                                                   */
    /* ----------------------------------------------------------------- */

    // Used only if the IWAC theme is not the active Omeka theme and the CSS
    // custom properties don't resolve. These mirror the theme's RESOLVED
    // tokens (IWAC-theme/tokens.json, generated from _colors.scss) — OKLCH
    // cool-neutral surfaces (NOT cream); `primary` is the working --primary
    // (#18298d = press-blue seed #1c2f9e darkened 8% in oklab), not the raw
    // seed. The
    // check-theme-tokens guard fails the build if any value drifts from
    // tokens.json — keep them in sync via `npm run build:tokens` in the theme.
    var FALLBACK_LIGHT = {
        primary:       '#18298d',  // --primary = mix(#1c2f9e, black 8%) — press blue
        secondary:     '#85253a',  // --secondary = seed (claret; 2nd data colour)
        ink:           '#13161c',  // oklch(20% 0.012 264)
        inkStrong:     '#05070c',  // oklch(12% 0.014 264)
        inkLight:      '#3f4349',  // oklch(38% 0.012 260)
        muted:         '#66696e',  // oklch(52% 0.008 256)
        surface:       '#fdfcfb',  // oklch(99.2% 0.002 60)  near-white, not cream
        surfaceRaised: '#faf8f6',  // oklch(98.0% 0.003 60)
        background:    '#f7f5f3',  // oklch(97.0% 0.003 60)
        // What a panel paints: --panel-bg aliases --surface in light…
        panelBg:       '#fdfcfb',
        border:        '#ced1d6',  // oklch(86% 0.007 258) cool-neutral
        borderLight:   '#e2e5e8'   // oklch(92% 0.005 258)
    };
    var FALLBACK_DARK = {
        // Warm "lamplit reading room" dark set (theme v2.6 — hue ~70-80,
        // chroma ~0.012) replacing the old blue-cool dark palette.
        primary:       '#7aa2ff',  // seed re-lit: mix(base 10%, oklab(78% none none))
        secondary:     '#ae6770',  // mix(--secondary-base, white 30%) in oklab
        ink:           '#e7e4df',  // oklch(92% 0.008 78)
        inkStrong:     '#f7f5f1',  // oklch(97% 0.006 80)
        inkLight:      '#b5b0aa',  // oklch(76% 0.010 75)
        muted:         '#8a8580',  // oklch(62% 0.010 70)
        surface:       '#110c08',  // oklch(16% 0.012 70)
        surfaceRaised: '#1a1510',  // oklch(20% 0.013 70)
        background:    '#080503',  // oklch(12% 0.012 75)
        // …and, since theme 2.33 (sections are ruled, not boxed), --surface
        // in dark too. Anything measuring contrast against the panel (the
        // word cloud's knocked-out text) reads this; the guard pins both to
        // tokens.json.
        panelBg:       '#110c08',
        border:        '#352f28',  // oklch(31% 0.015 70)
        borderLight:   '#26211a'   // oklch(25% 0.014 70)
    };

    /* ----------------------------------------------------------------- */
    /*  Qualitative palette                                               */
    /* ----------------------------------------------------------------- */

    /**
     * Categorical SERIES palette — theme-owned since IWAC-theme 2.13.
     *
     * The ordered qualitative scale is published by the theme as
     * `--series-1 … --series-20` and mirrored into `tokens.json`'s `series`
     * key ({ leadSlots, leads, tokens, light, dark }). Slots 1-2 alias
     * `--primary` / `--secondary`, which are admin-tunable seeds, so they are
     * always read LIVE from CSS; slots 3-20 are read live too, which is what
     * makes a future divergent dark scale a theme-side value edit with no
     * change here.
     *
     * These arrays are the degraded-mode fallback only — the embed routes
     * ship without the compiled theme CSS, and a third-party Omeka theme
     * defines none of these tokens. They are the `series.light` / `series.dark`
     * arrays verbatim, and `npm run lint:theme` (rule 11) fails the build on
     * any drift from tokens.json, including a change to `leadSlots` or to
     * which tokens occupy the lead slots.
     *
     * Index N of these arrays is palette slot N, i.e. `--series-(N+1)`.
     */
    var SERIES_LEAD_SLOTS = 2;
    var SERIES_LIGHT = [
        '#18298d', '#85253a',
        '#4f8751', '#bb4c49', '#7c5295', '#ae8050', '#2c5f7c',
        '#876c45', '#a53c75', '#824620', '#5682bb', '#6d5737',
        '#a46e3e', '#246648', '#9e7bb8', '#8a583c', '#8e7cb8',
        '#c76f6b', '#6b5b95', '#7d7728'
    ];
    var SERIES_DARK = [
        '#7aa2ff', '#ae6770',
        '#4a8c6f', '#bb4c49', '#7e5497', '#d4a574', '#386b88',
        '#876c45', '#da7baa', '#cc8963', '#4a8aab', '#a68e6d',
        '#d49b6a', '#86b37d', '#9e7bb8', '#e0a88a', '#8e7cb8',
        '#d87e7a', '#6c5c96', '#afa851'
    ];

    /* ----------------------------------------------------------------- */
    /*  Token reader                                                      */
    /* ----------------------------------------------------------------- */

    /** Read a CSS custom property from `document.body`, trimmed. */
    function readVar(name) {
        if (typeof getComputedStyle === 'undefined' || !document.body) return '';
        return getComputedStyle(document.body).getPropertyValue(name).trim();
    }

    /**
     * Read the body's resolved font-family stack so charts inherit the
     * theme's typography automatically. Theme v2.0.0 ships Public Sans
     * (body) + Source Serif 4 (headings); previous hardcoded "Inter"
     * here meant every chart visibly clashed with the surrounding UI.
     */
    function readBodyFont() {
        if (typeof getComputedStyle === 'undefined' || !document.body) {
            return null;
        }
        var ff = getComputedStyle(document.body).fontFamily;
        return (ff && ff.trim()) || null;
    }

    /**
     * Shared sacrificial <span> for color resolution. Parking it in the
     * DOM (hidden) lets us reuse it across every call instead of paying
     * the append/remove cost per token.
     */
    var _colorProbe = null;
    function _getColorProbe() {
        if (_colorProbe && _colorProbe.isConnected) return _colorProbe;
        if (typeof document === 'undefined' || !document.body) return null;
        _colorProbe = document.createElement('span');
        _colorProbe.setAttribute('aria-hidden', 'true');
        _colorProbe.style.cssText = 'position:absolute;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;';
        document.body.appendChild(_colorProbe);
        return _colorProbe;
    }

    /* ------------------------------------------------------------- */
    /*  Pure-JS oklab / oklch / color(srgb …) → legacy rgb           */
    /* ------------------------------------------------------------- */
    //
    // Why this exists: ECharts' zrender parser only understands CSS
    // Color Module Level 3 (hex, rgb, hsl, named). On normal render
    // the browser resolves whatever string we hand fillStyle, but for
    // hover emphasis ECharts itself calls `color.lift(seriesColor)`
    // which calls `color.parse(seriesColor)`. Parse returns undefined
    // for oklab/oklch/color(srgb), lift returns undefined, and the
    // hovered shape is drawn with no fill — the orange bar visibly
    // "disappears" on hover.
    //
    // After IWAC theme v2.0.0 reframed tokens around OKLCH:
    //     --ink:     oklch(20% 0.012 264);
    //     --primary: color-mix(in oklab, var(--primary-base), black 8%);
    // modern Chromium serializes `getComputedStyle(probe).color` AS
    // oklab() / oklch() — not rgb(). Probe round-trip alone no longer
    // produces a parseable result.
    //
    // The fix: parse oklab() / oklch() / color(srgb) ourselves and
    // emit legacy rgb()/rgba(). Pure math, no canvas (Brave Shields
    // and other anti-fingerprinting layers can corrupt canvas reads),
    // no DOM, deterministic.

    function _clip01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

    // Linear sRGB → sRGB (gamma encode)
    function _linearToSrgb(v) {
        v = _clip01(v);
        return v >= 0.0031308
            ? 1.055 * Math.pow(v, 1 / 2.4) - 0.055
            : 12.92 * v;
    }

    // Oklab → linear sRGB (Björn Ottosson's reference matrix)
    function _oklabToLinearSrgb(L, a, b) {
        var l_ = L + 0.3963377774 * a + 0.2158037573 * b;
        var m_ = L - 0.1055613458 * a - 0.0638541728 * b;
        var s_ = L - 0.0894841775 * a - 1.2914855480 * b;
        var l = l_ * l_ * l_;
        var m = m_ * m_ * m_;
        var s = s_ * s_ * s_;
        return [
             4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
            -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
            -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
        ];
    }

    // Parse a CSS number that may be `0.94`, `94%`, etc.
    function _num(s, base) {
        s = String(s).trim();
        if (s.slice(-1) === '%') return parseFloat(s) / 100 * (base || 1);
        return parseFloat(s);
    }

    // Build an "rgb(...)" or "rgba(...)" from float linear sRGB triple
    // and an alpha 0..1. Clips out-of-gamut to [0,1].
    function _emitRgbFromLinear(rL, gL, bL, alpha) {
        var r = Math.round(_linearToSrgb(rL) * 255);
        var g = Math.round(_linearToSrgb(gL) * 255);
        var b = Math.round(_linearToSrgb(bL) * 255);
        if (r < 0) r = 0; if (r > 255) r = 255;
        if (g < 0) g = 0; if (g > 255) g = 255;
        if (b < 0) b = 0; if (b > 255) b = 255;
        if (alpha != null && alpha < 1) {
            return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
        }
        return 'rgb(' + r + ', ' + g + ', ' + b + ')';
    }

    // Match  oklab( L A B [ / alpha ] )   space- or comma-separated
    var _oklabRe = /^oklab\(\s*([\d.eE+\-%]+)[\s,]+([\d.eE+\-%]+)[\s,]+([\d.eE+\-%]+)(?:\s*\/\s*([\d.eE+\-%]+))?\s*\)$/i;
    // Match  oklch( L C H [ / alpha ] )
    var _oklchRe = /^oklch\(\s*([\d.eE%+-]+)[\s,]+([\d.eE%+-]+)[\s,]+([\d.eE%+-]+)(?:deg)?(?:\s*\/\s*([\d.eE%+-]+))?\s*\)$/i;
    // Match  color(srgb r g b [ / alpha ] )
    var _csrgbRe = /^color\(\s*srgb\s+([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)(?:\s*\/\s*([\d.eE+-]+))?\s*\)$/i;

    function _convertModernColor(s) {
        var m = _oklabRe.exec(s);
        if (m) {
            var L = _num(m[1], 1);   // 0..1 (or %)
            var a = _num(m[2], 0.4); // unitless (rough scale ~0.4)
            var b = _num(m[3], 0.4);
            var alpha = m[4] != null ? _num(m[4], 1) : 1;
            var lin = _oklabToLinearSrgb(L, a, b);
            return _emitRgbFromLinear(lin[0], lin[1], lin[2], alpha);
        }
        m = _oklchRe.exec(s);
        if (m) {
            var L2 = _num(m[1], 1);
            var C  = _num(m[2], 0.4);
            var H  = _num(m[3], 360);   // already degrees
            var alpha2 = m[4] != null ? _num(m[4], 1) : 1;
            var hRad = H * Math.PI / 180;
            var aLab = C * Math.cos(hRad);
            var bLab = C * Math.sin(hRad);
            var lin2 = _oklabToLinearSrgb(L2, aLab, bLab);
            return _emitRgbFromLinear(lin2[0], lin2[1], lin2[2], alpha2);
        }
        m = _csrgbRe.exec(s);
        if (m) {
            var rByte = Math.round(_clip01(parseFloat(m[1])) * 255);
            var gByte = Math.round(_clip01(parseFloat(m[2])) * 255);
            var bByte = Math.round(_clip01(parseFloat(m[3])) * 255);
            var aSrgb = m[4] != null ? parseFloat(m[4]) : 1;
            if (aSrgb < 1) {
                return 'rgba(' + rByte + ', ' + gByte + ', ' + bByte + ', ' + aSrgb + ')';
            }
            return 'rgb(' + rByte + ', ' + gByte + ', ' + bByte + ')';
        }
        return null;
    }

    /**
     * Resolve a CSS color string to a Color-3-legal `rgb(...)` /
     * `rgba(...)` that ECharts AND MapLibre's style validator both
     * accept. Strategy:
     *   1. hex / rgb / rgba — fast-pass.
     *   2. probe round-trip via getComputedStyle for hsl/calc/var/color-mix.
     *   3. if the round-trip yields oklab / oklch / color(srgb), convert
     *      via pure JS math (Oklab → linear sRGB → sRGB).
     *   4. fallback: return the round-tripped string (anything ECharts
     *      already understood: rgb, hsl, named).
     *
     * No canvas — anti-fingerprinting layers (Brave Shields) can
     * corrupt canvas pixel reads, which would silently produce wrong
     * colors and break ECharts hover lifts.
     */
    function resolveCssColor(value) {
        if (!value || typeof value !== 'string') return value;
        var trimmed = value.trim();
        if (!trimmed) return trimmed;
        if (/^#([0-9a-f]{3}){1,2}$/i.test(trimmed)) return trimmed;
        if (/^rgba?\(/i.test(trimmed)) return trimmed;

        // Direct math conversion if the input is already a modern form
        var direct = _convertModernColor(trimmed);
        if (direct) return direct;

        return probeColor(trimmed);
    }

    /**
     * Compute `value` as a colour on the parked probe and return it as a
     * legacy string: '' when the browser rejects it, the input unchanged
     * when there is no probe to compute on.
     *
     * The two-sentinel invalid-value check: When `value` is NOT
     * a colour the browser can parse, `style.color = value` is silently
     * ignored and the probe keeps its previous value. A valid colour
     * overrides BOTH sentinels to the same resolved rgb(); an invalid one
     * leaves the two distinct sentinels untouched, and '' comes back so the
     * CALLER's `|| fallback` fires — instead of the probe's default
     * rgb(0,0,0), which is what made a single corrupted CSS var (an embed
     * that mis-escaped `--primary` to `&#x23`) render every chart series
     * solid black. Results are cached per theme by `readColorVar`, so the
     * second read is paid once per token, not once per render.
     */
    function probeColor(value) {
        var probe = _getColorProbe();
        if (!probe) return value;
        try {
            probe.style.color = 'rgb(1, 1, 1)';
            probe.style.color = value;
            var resolved = getComputedStyle(probe).color;
            probe.style.color = 'rgb(2, 2, 2)';
            probe.style.color = value;
            if (getComputedStyle(probe).color !== resolved) return '';   // unparseable
            if (!resolved) return value;
            if (/^rgba?\(/i.test(resolved)) return resolved;
            // Modern Chromium can emit oklab() / oklch() / color(srgb)
            // for color-mix() / oklch() / hsl(modern syntax) inputs.
            var converted = _convertModernColor(resolved);
            return converted || resolved;
        } catch (e) {
            return value;
        }
    }
    // Expose for chart modules that read CSS vars directly
    // (e.g. scary-terms, map panels) via ns.resolveCssVar —
    // they should route their color reads through this so they
    // never hand ECharts an unparseable `calc()` / color-mix().
    ns.resolveCssColor = resolveCssColor;

    /**
     * Resolved token colours for the current theme state, keyed by custom
     * property name. Filled by `readColorVar`, dropped by `refreshThemes()`
     * (which every light/dark swap and reduced-motion flip runs) and,
     * defensively, whenever the mode it was filled under is no longer the
     * current one — a read in the same task as a `data-theme` write runs
     * before the observer that would refresh it.
     */
    var _colorCache = null;
    var _colorCacheMode = null;

    function clearColorCache() {
        _colorCache = null;
        _colorCacheMode = null;
    }

    /**
     * Read a CSS colour custom property from the body and resolve it to a
     * parseable legacy `rgb()` / `rgba()`; '' when it is unset, transparent
     * or not a colour.
     *
     * The ONE colour-token resolver. `getPropertyValue` returns the
     * property's computed value — `var()` references already substituted at
     * the body — so a module ramp like `color-mix(in oklab, var(--primary)
     * 30%, var(--surface))` arrives as a colour expression the guarded probe
     * computes (`resolveCssColor`), and a corrupted value answers '' so the
     * caller's own fallback fires.
     *
     * Cached per theme state: a chart asks for the same dozen tokens on every
     * render, and the probe round trip is a forced style recalculation. An
     * empty answer is never cached — before `<body>` or the stylesheet that
     * declares the token exists, every read is '', and that must not stick.
     *
     * This used to be two functions — this one and `resolveCssVar`, which ran
     * a single unguarded probe read — and the shared builders asked for
     * `readColorVar || resolveCssVar`, so the second was dead at every call
     * site that named both. `resolveCssVar` is now an alias.
     *
     * @param {string} name  e.g. '--primary', '--iwac-vis-heatmap-2'
     * @returns {string}
     */
    function readColorVar(name) {
        if (typeof document === 'undefined' || !document.body) return '';
        var key = String(name);
        if (!/^--[A-Za-z0-9_-]+$/.test(key)) return '';
        var mode = ns.getCurrentTheme ? ns.getCurrentTheme() : '';
        if (!_colorCache || _colorCacheMode !== mode) {
            _colorCache = {};
            _colorCacheMode = mode;
        }
        if (Object.prototype.hasOwnProperty.call(_colorCache, key)) return _colorCache[key];
        var resolved = resolveCssColor(readVar(key)) || '';
        if (/^transparent$/i.test(resolved) || /^rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)$/i.test(resolved)) {
            resolved = '';
        }
        if (resolved) _colorCache[key] = resolved;
        return resolved;
    }
    ns.readColorVar = readColorVar;
    // Alias kept for the block code (and the console) that names it.
    ns.resolveCssVar = readColorVar;

    /**
     * Apply an alpha to an already-resolved color string. Inputs are
     * expected to be `rgb(r, g, b)` (the form `resolveCssColor` returns);
     * `rgba(...)` and `#hex` are also accepted. Returns a flat
     * `rgba(r, g, b, a)` that ECharts' color parser fully understands —
     * crucially, it survives ECharts' internal color manipulations
     * (lift/darken on hover/emphasis), unlike runtime `color-mix(...)`
     * strings which canvas2d will fill directly but ECharts cannot
     * deconstruct.
     *
     * Use this for any chart color that needs to vary in opacity off a
     * theme token — never inline `color-mix()` in a chart string.
     */
    function withAlpha(color, alpha) {
        if (!color || typeof color !== 'string') return color;
        var a = Math.max(0, Math.min(1, Number(alpha)));
        // rgb(r, g, b) | rgba(r, g, b, ?)
        var m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(color);
        if (m) {
            return 'rgba(' + m[1] + ', ' + m[2] + ', ' + m[3] + ', ' + a + ')';
        }
        // #rgb / #rrggbb — expand and convert
        var hex = /^#([0-9a-f]{3,8})$/i.exec(color);
        if (hex) {
            var h = hex[1];
            if (h.length === 3 || h.length === 4) {
                h = h.split('').map(function (c) { return c + c; }).join('');
            }
            var r = parseInt(h.slice(0, 2), 16);
            var g = parseInt(h.slice(2, 4), 16);
            var b = parseInt(h.slice(4, 6), 16);
            return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + a + ')';
        }
        // Fallback: round-trip through the browser via resolveCssColor,
        // then retry. Covers named colors, color(srgb ...), oklch(...).
        var resolved = resolveCssColor(color);
        if (resolved !== color) return withAlpha(resolved, alpha);
        return color;
    }
    ns.withAlpha = withAlpha;

    /**
     * Read the current IWAC theme tokens from CSS custom properties on
     * document.body. Every token is routed through `resolveCssColor`
     * so ECharts receives parseable rgb() values — this is what stops
     * single-series bars from disappearing on hover. Unresolvable
     * values fall back to the appropriate FALLBACK_* object based on
     * the current mode.
     */
    function readTokens() {
        var mode = ns.getCurrentTheme(); // 'light' | 'dark'
        var fallback = mode === 'dark' ? FALLBACK_DARK : FALLBACK_LIGHT;
        return {
            primary:       readColorVar('--primary')        || fallback.primary,
            secondary:     readColorVar('--secondary')      || fallback.secondary,
            ink:           readColorVar('--ink')            || fallback.ink,
            // The theme's strongest ink, reserved for display headings. Read
            // for the canvas force graphs, whose centre label is the one piece
            // of type in them that carries heading weight.
            inkStrong:     readColorVar('--ink-strong')     || fallback.inkStrong,
            inkLight:      readColorVar('--ink-light')      || fallback.inkLight,
            muted:         readColorVar('--muted')          || fallback.muted,
            surface:       readColorVar('--surface')        || fallback.surface,
            surfaceRaised: readColorVar('--surface-raised') || fallback.surfaceRaised,
            // What a PANEL is actually painted with — the JS twin of
            // iwac-core.css's `background: var(--panel-bg, var(--surface, …))`,
            // fallback chain included. It is not `surface`: the theme aliases
            // --panel-bg to --surface in light but to --surface-raised in
            // dark, so anything measuring contrast against the panel (the word
            // cloud's knocked-out text) has to read this and not guess.
            panelBg:       readColorVar('--panel-bg')       || fallback.panelBg,
            background:    readColorVar('--background')     || fallback.background,
            border:        readColorVar('--border')         || fallback.border,
            borderLight:   readColorVar('--border-light')   || fallback.borderLight,
            // Inherits whatever the theme's body font-family is, so charts
            // never visibly clash with surrounding type. Stack fallback
            // matches theme v2.0.0 (Public Sans).
            fontFamily:    readBodyFont() || '"Public Sans", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif',
            // The theme's press gothic (2.35, issue #25): axis labels, legends
            // and tooltips, where a narrower face keeps long labels and dense
            // ticks from colliding. Theme-less routes without --font-condensed
            // keep the body face, so it degrades to what charts drew before.
            fontCondensed: readVar('--font-condensed') || readBodyFont() || '"Public Sans", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif'
        };
    }

    /* ----------------------------------------------------------------- */
    /*  Theme object builder                                              */
    /* ----------------------------------------------------------------- */

    /**
     * Build the categorical palette from the theme's published series scale.
     *
     * Slot 0 = --primary, slot 1 = --secondary: `tokens` already carries them,
     * read live so an admin-tuned brand seed reaches the charts. Slots 2+ are
     * read live from `--series-3 … --series-20`, each degrading to its
     * published literal when the theme CSS is absent (embed routes, foreign
     * themes).
     *
     * Read from `document.body`, not `:root`: the theme applies its dark block
     * at `body[data-theme="dark"]` as well as at `:root` under a system
     * preference, and it re-declares every `--series-N` in BOTH blocks. Reading
     * at the body is the only point where the two paths agree — and it is why
     * the slots that alias `--primary` do not freeze at their light value.
     */
    function seriesFallback() {
        return ns.getCurrentTheme() === 'dark' ? SERIES_DARK : SERIES_LIGHT;
    }

    function buildPalette(tokens) {
        var fallback = seriesFallback();
        var palette = [tokens.primary, tokens.secondary];
        for (var i = SERIES_LEAD_SLOTS; i < fallback.length; i++) {
            palette.push(readColorVar('--series-' + (i + 1)) || fallback[i]);
        }
        return palette;
    }

    /**
     * Live check of the visitor's reduced-motion preference. Exposed on
     * the namespace so dashboard-core (resize animation) and block code
     * share one definition. Queried at theme-build time — dashboard-core
     * listens for mid-session preference flips and rebuilds the themes.
     */
    function prefersReducedMotion() {
        return !!(window.matchMedia
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }
    ns.prefersReducedMotion = prefersReducedMotion;

    /**
     * Value-axis tick labels in the page locale. ECharts' own axis formatter
     * groups thousands with a comma in every language, so the French site
     * read "6,000" — six, to a French reader — on every count axis while the
     * tooltips, cards and tables beside it said "6 000". One theme-level
     * formatter, resolved lazily because iwac-i18n.js is what defines it,
     * puts every value and log axis on the module's number rule. A builder
     * that sets its own `axisLabel.formatter` still wins: the percent axes
     * (`C._percentAxisLabel`) and the Gantt's year axis, which must read
     * "1961", not "1 961", keep theirs.
     */
    function axisNumber(value) {
        return (typeof value === 'number' && isFinite(value) && ns.formatNumber)
            ? ns.formatNumber(value)
            : value;
    }

    /**
     * Chart type sizes, in px, on the theme's type scale (IWAC-theme
     * tokens.json `values.light` `--text-*`): 11 (--text-2xs, the floor),
     * 13 (--text-xs), 19 (--text-lg). The scale deliberately has no 12, 14
     * or 18 step — exactly the sizes ECharts falls back to for axis labels
     * and legends (12), tooltips (14) and titles (18) — so the theme object
     * below states them, and canvas or per-builder text names these rather
     * than a literal. The 11 is `P.AXIS_FONT_SM` (panels.js), for the
     * compact axes.
     */
    ns.CHART_FONT = 13;         // --text-xs
    ns.CHART_FONT_TITLE = 19;   // --text-lg

    /** Build an ECharts theme object from the IWAC tokens. */
    function buildTheme(tokens, palette) {
        var tooltipBg = tokens.surface;
        return {
            color: palette,
            backgroundColor: 'transparent',
            // Which way zrender's automatic label halo goes. A label that
            // inherits its series colour — a pie's outside labels, a line's
            // end label — gets a stroke the colour of the canvas behind it,
            // and a transparent canvas reads as white unless the chart is
            // told it is dark: on the dark panels every such label sat in a
            // white outline. 'auto' cannot tell either, since it judges the
            // (transparent) background, so the mode is stated.
            darkMode: ns.getCurrentTheme() === 'dark',
            // Accessibility — ECharts generates an aria-label summary of
            // every chart unless a caller explicitly disables it.
            aria: { enabled: true },
            // Motion accessibility (ROADMAP 8.1) — under a reduced-motion
            // preference, disable ECharts animation at theme level. Option
            // builders only ever set durations/easings (never
            // `animation: true`), so this single switch silences initial
            // AND update animations everywhere; the scary-terms bar race —
            // user-initiated, never autoplay — then snaps between frames
            // instead of easing.
            animation: !prefersReducedMotion(),
            // The one entrance animation every builder used to spell out —
            // 600 ms, easing out — stated once. A builder that wants a
            // different tempo (the 400 ms facet swaps, the bar race's
            // update timing) still sets its own; the rest inherit these.
            animationDuration: 600,
            animationEasing: 'cubicOut',
            // Base text on the theme's --text-xs; ECharts' own default is
            // 12px, a size the theme's scale does not have.
            textStyle: {
                color: tokens.ink,
                fontFamily: tokens.fontFamily,
                fontSize: ns.CHART_FONT
            },
            title: {
                textStyle: { color: tokens.ink, fontWeight: 600, fontSize: ns.CHART_FONT_TITLE },
                subtextStyle: { color: tokens.muted, fontSize: ns.CHART_FONT }
            },
            // Every condensed text style below says `fontWeight: 500`. The
            // theme loads Fira Sans Condensed at 500 and 600 only; without a
            // weight ECharts asks for 400 and the browser substitutes the
            // nearest face, which happened to be 500. Now it is a decision,
            // and the token guard's weight rule can see it (issue #58).
            legend: {
                // Square keys, as a printed chart's are. ECharts' default is
                // a rounded rectangle for every series; the theme rounds no
                // corner (2.33). A line chart's 14 × 3 key (C._legend) becomes
                // a plain stroke.
                icon: 'rect',
                textStyle: { color: tokens.inkLight, fontFamily: tokens.fontCondensed, fontWeight: 500, fontSize: ns.CHART_FONT },
                // --muted, not --border: a switched-off entry is still a
                // label someone reads to switch it back on, and --border sat
                // at 1.49:1 on the panel. --muted clears 4.5:1 in both themes
                // and stays a clear step lighter than the live entries.
                inactiveColor: tokens.muted,
                // The "All" / "Inverse" buttons (C._legend `selector`), drawn
                // as the module's other small controls are: ECharts rounds
                // them into pills with a grey of its own.
                selectorLabel: {
                    color: tokens.inkLight,
                    borderColor: tokens.border,
                    borderRadius: 0,
                    fontFamily: tokens.fontCondensed,
                    fontWeight: 500,
                    fontSize: ns.CHART_FONT
                },
                emphasis: { selectorLabel: { color: tokens.ink } }
            },
            tooltip: {
                backgroundColor: tooltipBg,
                // A slip of paper laid on the chart: square, flat, its edge a
                // hairline in the secondary ink rather than a cast shadow.
                // It used to take the theme's --shadow-lg and --radius-md;
                // since the theme flattened and squared everything that sits
                // ON the page (2.33), a floating rounded card was the last
                // dashboard furniture on a chart. --ink-light, not --border:
                // with no shadow the frame alone has to separate the slip
                // from the marks under it.
                borderColor: tokens.inkLight,
                borderWidth: 1,
                padding: [6, 10],
                textStyle: { color: tokens.ink, fontFamily: tokens.fontCondensed, fontWeight: 500, fontSize: ns.CHART_FONT },
                // Tabular figures: the tooltip is HTML, so the value column
                // can line its digits up the way a table's does.
                extraCssText: 'box-shadow: none; border-radius: 0; font-variant-numeric: tabular-nums;',
                // Prevent hover tooltips from being clipped by panels with
                // `overflow: hidden` (recent-additions scrollbox, grid
                // cells) or extending beyond the chart on narrow screens.
                // `appendTo: 'body'` escapes ancestor overflow clipping
                // (ECharts ≥ 5.5); `confine: true` then keeps the tooltip
                // within the chart's own view rect so it doesn't drift off
                // the page on mobile. Both are theme-level defaults so
                // every builder inherits without per-call configuration.
                confine: true,
                appendTo: 'body',
                // Every tooltip that has no `formatter` of its own — the
                // stacked timelines, the growth chart, the compare panels —
                // used to print raw numbers: "6000" on a site whose axes,
                // cards and tables all say "6 000" / "6,000". One theme-level
                // formatter localises the value column for all of them.
                // Resolved lazily because panels.js loads after this file;
                // non-numbers (null gaps, labels) pass through untouched.
                valueFormatter: function (value) {
                    var format = ns.panels && ns.panels.formatNumber;
                    return (format && typeof value === 'number' && isFinite(value))
                        ? format(value)
                        : value;
                }
            },
            axisPointer: {
                lineStyle: { color: tokens.muted },
                crossStyle: { color: tokens.muted }
            },
            // Axes as a statistical table rules them: the baseline in ink, the
            // ticks a hairline in ink, the value grid a hairline in
            // --border-light that stays behind the marks. The baseline used
            // to be --border, which on the ruled sections read paler than the
            // section rule above the chart.
            categoryAxis: {
                nameTextStyle: { fontFamily: tokens.fontCondensed, fontWeight: 500, fontSize: ns.CHART_FONT },
                axisLine:  { show: true,  lineStyle: { color: tokens.ink, width: 1 } },
                axisTick:  { show: true,  lineStyle: { color: tokens.ink, width: 1 } },
                axisLabel: { show: true,  color: tokens.inkLight, fontFamily: tokens.fontCondensed, fontWeight: 500, fontSize: ns.CHART_FONT },
                splitLine: { show: false, lineStyle: { color: [tokens.borderLight] } },
                splitArea: { show: false }
            },
            valueAxis: {
                nameTextStyle: { fontFamily: tokens.fontCondensed, fontWeight: 500, fontSize: ns.CHART_FONT },
                axisLine:  { show: false },
                axisTick:  { show: false },
                axisLabel: { show: true,  color: tokens.inkLight, fontFamily: tokens.fontCondensed, fontWeight: 500, formatter: axisNumber, fontSize: ns.CHART_FONT, hideOverlap: true },
                splitLine: { show: true,  lineStyle: { color: [tokens.borderLight] } },
                splitArea: { show: false }
            },
            logAxis: {
                nameTextStyle: { fontFamily: tokens.fontCondensed, fontWeight: 500, fontSize: ns.CHART_FONT },
                axisLine:  { show: false },
                axisTick:  { show: false },
                axisLabel: { show: true,  color: tokens.inkLight, fontFamily: tokens.fontCondensed, fontWeight: 500, formatter: axisNumber, fontSize: ns.CHART_FONT, hideOverlap: true },
                splitLine: { show: true,  lineStyle: { color: [tokens.borderLight] } }
            },
            timeAxis: {
                nameTextStyle: { fontFamily: tokens.fontCondensed, fontWeight: 500, fontSize: ns.CHART_FONT },
                axisLine:  { show: true, lineStyle: { color: tokens.ink, width: 1 } },
                axisTick:  { show: true, lineStyle: { color: tokens.ink, width: 1 } },
                axisLabel: { show: true, color: tokens.inkLight, fontFamily: tokens.fontCondensed, fontWeight: 500, fontSize: ns.CHART_FONT },
                splitLine: { show: true, lineStyle: { color: [tokens.borderLight] } }
            },
            toolbox: {
                iconStyle: { borderColor: tokens.muted },
                emphasis:  { iconStyle: { borderColor: tokens.ink } }
            },
            timeline: {
                lineStyle:        { color: tokens.border },
                itemStyle:        { color: tokens.primary, borderColor: tokens.primary },
                controlStyle:     { color: tokens.inkLight, borderColor: tokens.border },
                checkpointStyle:  { color: tokens.primary, borderColor: tokens.surface },
                label:            { color: tokens.inkLight },
                emphasis: {
                    itemStyle:    { color: tokens.primary },
                    controlStyle: { color: tokens.ink, borderColor: tokens.muted },
                    label:        { color: tokens.ink }
                }
            },
            visualMap: {
                textStyle: { color: tokens.inkLight },
                color: [tokens.primary, tokens.surfaceRaised]
            },
            // The range slider, drawn like the rest of the page: a hairline
            // track, the series' silhouette in a quiet ink, and the spot
            // colour ONLY where the reader has acted — the selected window's
            // silhouette and its two square handles. The keys used to be the
            // ECharts 4 names (`dataBackgroundColor`, `handleColor`), which
            // ECharts 5 and 6 no longer read, so every slider painted
            // ECharts' own lavender move bar, blue-grey silhouette and
            // rounded handles whatever the theme was. Colours go through
            // withAlpha (not color-mix) so zrender can parse them.
            dataZoom: {
                backgroundColor: 'transparent',
                borderColor:     tokens.border,
                borderRadius:    0,
                fillerColor:     withAlpha(tokens.primary, 0.05),
                dataBackground: {
                    lineStyle: { color: tokens.muted, width: 1, opacity: 0.7 },
                    areaStyle: { color: tokens.borderLight, opacity: 1 }
                },
                selectedDataBackground: {
                    lineStyle: { color: tokens.primary, width: 1, opacity: 1 },
                    areaStyle: { color: withAlpha(tokens.primary, 0.1), opacity: 1 }
                },
                // ECharts' handle with its rounded body squared off: the
                // same 6 × 25 grip and stems, so the hit area is unchanged.
                handleIcon:  'path://M-9.35,34.56V42m0-40V9.5m-3,0h6v25h-6Z',
                handleSize:  '100%',
                handleStyle: { color: tokens.primary, borderColor: tokens.primary, borderWidth: 1 },
                // The drag bar above the window: a hairline-coloured strip
                // at rest, the spot colour while it is hovered or dragged.
                moveHandleSize:  4,
                moveHandleStyle: { color: tokens.border, opacity: 1 },
                emphasis: {
                    handleStyle:     { color: tokens.primary, borderColor: tokens.ink },
                    moveHandleStyle: { color: tokens.primary, opacity: 1 }
                },
                brushStyle: { color: withAlpha(tokens.primary, 0.12) },
                textStyle:  { color: tokens.inkLight }
            },
            graph: {
                color: palette,
                itemStyle: { borderColor: tokens.surface },
                lineStyle: { color: tokens.border },
                label: { color: tokens.ink }
            }
        };
    }

    /* ----------------------------------------------------------------- */
    /*  Current theme detection                                           */
    /* ----------------------------------------------------------------- */

    /**
     * Resolve the current theme mode from body[data-theme], falling back to
     * the OS `prefers-color-scheme` media query. Returns 'light' or 'dark'.
     */
    ns.getCurrentTheme = function () {
        var explicit = document.body && document.body.getAttribute('data-theme');
        if (explicit === 'light' || explicit === 'dark') return explicit;
        if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
            return 'dark';
        }
        return 'light';
    };

    /** Return the ECharts theme name for `echarts.init(el, <theme>)`. */
    ns.getChartTheme = function () {
        return 'iwac-' + ns.getCurrentTheme();
    };

    /**
     * Return the token object currently in use (last refresh). Useful for
     * MapLibre, D3, or raw DOM code that can't use ECharts theme registration.
     */
    ns.getChartTokens = function () {
        return ns._currentTokens || readTokens();
    };

    /**
     * Return the full qualitative series palette (--primary in slot 0,
     * --secondary in slot 1, then `--series-3 …`) for callers that need to
     * assign stable per-item colors outside of ECharts' built-in per-series
     * cycling — the country → slot grammar (chart-options.js), the Scary
     * Terms block's 12 term families, and every single-series chart whose
     * data points are individually coloured.
     *
     * Served from the cache `refreshThemes()` fills, because `C._countryColor`
     * calls this once per rendered mark: recomputing 18 `getComputedStyle`
     * probes per Gantt bar would be ~1,500 probes on one chart.
     */
    ns.getPalette = function () {
        if (!ns._currentPalette) {
            ns._currentPalette = buildPalette(ns._currentTokens || readTokens());
        }
        return ns._currentPalette;
    };

    /**
     * One slot of the series palette, wrapping the index so a caller with more
     * categories than the scale has slots still gets a colour rather than
     * `undefined`. Slot 0 is `--primary`.
     */
    ns.getSeriesColor = function (slot) {
        var palette = ns.getPalette();
        if (!palette.length) return '';
        var i = Number(slot) || 0;
        return palette[((i % palette.length) + palette.length) % palette.length];
    };

    /**
     * IWAC index Type → the theme's published colour for it, for every block
     * that colours an entity by its type.
     *
     * The five index Types read `--type-entity-*`, the tokens IwacSearch's
     * result chips and dots already paint with, so a person is the same
     * colour in a search result and in a network one click away. A related
     * newspaper article reads `--type-article`, its item-type colour (the
     * badge dots, the types-over-time stack). These used to be series slots,
     * a second mapping only this module knew: People came out slate here and
     * blue in search, and the article-context legend set People and
     * Newspaper article in two slates a reader could not tell apart.
     *
     * The order is the legend order. `center` is the ego network's own node;
     * it has no type token and keeps the lead slot (--primary).
     */
    ns.ENTITY_TYPE_ORDER = [
        'center',
        'Personnes',
        'Organisations',
        'Lieux',
        'Sujets',
        'Événements',
        'article'
    ];

    var ENTITY_TYPE_TOKENS = {
        Personnes:     '--type-entity-personnes',
        Lieux:         '--type-entity-lieux',
        Organisations: '--type-entity-organisations',
        Sujets:        '--type-entity-sujets',
        'Événements':  '--type-entity-evenements',
        article:       '--type-article'
    };
    ns.ENTITY_TYPE_TOKENS = ENTITY_TYPE_TOKENS;

    /**
     * Current theme colour for one raw IWAC entity type.
     *
     * Read from the body, like every other token here, and cached until the
     * next `refreshThemes()`: the canvas graph asks once per node per frame,
     * and a style read each time would be a few thousand a second. The
     * refresh that a light/dark toggle runs drops the cache, so a repaint
     * reads the new theme. Callers must not keep the value themselves.
     *
     * A token the page does not define (a theme older than the contract)
     * degrades to the series slot at the type's legend position. A type this
     * table does not know takes the first slot after the known ones, offset
     * by `spare` so a caller with several unknown types can keep them apart.
     *
     * @param {string} type    raw type: 'Personnes', 'article', 'center', …
     * @param {number} [spare] index among the caller's unknown types
     * @returns {string}
     */
    ns.getEntityTypeColor = function (type, spare) {
        var token = ENTITY_TYPE_TOKENS[type];
        var color = token ? readColorVar(token) : '';
        if (color) return color;
        var i = ns.ENTITY_TYPE_ORDER.indexOf(type);
        return ns.getSeriesColor(i >= 0 ? i : ns.ENTITY_TYPE_ORDER.length + (Number(spare) || 0));
    };

    /**
     * The basemap endpoints — the ONE place these URLs live.
     *
     * They used to be three copies: here, in `P.setMapTheme` (which
     * re-implemented `getBasemapStyle` rather than calling it) and in
     * `P.createIwacMap`'s fallback for a `getBasemapStyle` that cannot be
     * absent, since `iwac-theme.js` is in `shared.core` and `maplibre.js` is
     * in `shared.map`.
     *
     * `glyphs` is the font endpoint symbol layers need. Note that the
     * ABSTRACT graph style pulls it too: the entity network is not a map and
     * still asks Carto for Noto, which is the cheapest thing to fix if this
     * ever moves off a third party. `origins` is what the partial preconnects
     * to; `check-maplibre-gates.js` fails the build on a cartocdn literal
     * anywhere else.
     */
    ns.BASEMAP = {
        light:  'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
        dark:   'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
        glyphs: 'https://tiles.basemaps.cartocdn.com/fonts/{fontstack}/{range}.pbf'
    };

    /**
     * Basemap URL for `mode` ('light' | 'dark'), or for the current theme
     * when `mode` is omitted.
     */
    ns.getBasemapStyle = function (mode) {
        var theme = mode || ns.getCurrentTheme();
        return theme === 'dark' ? ns.BASEMAP.dark : ns.BASEMAP.light;
    };

    /* ----------------------------------------------------------------- */
    /*  Registration                                                      */
    /* ----------------------------------------------------------------- */

    /**
     * Read the current CSS custom properties and re-register both
     * iwac-light and iwac-dark ECharts themes. Safe to call repeatedly —
     * ECharts overwrites existing registrations.
     *
     * Returns the theme object for the currently active mode (for callers
     * that want to inspect / extend it).
     */
    ns.refreshThemes = function () {
        // Dropped before the ECharts check: the token colours paint canvas
        // and MapLibre graphs too, on pages that may not load ECharts.
        clearColorCache();
        var tokens = readTokens();
        ns._currentTokens = tokens;
        // The palette is rebuilt here, once per theme state, and cached for
        // ns.getPalette() — see the note there. Both caches are refreshed
        // before the ECharts check: a page without ECharts (a map or canvas
        // block alone) would otherwise keep the first theme's palette.
        ns._currentPalette = buildPalette(tokens);
        if (typeof echarts === 'undefined') return null;
        // Same tokens power both registered names for the current mode —
        // the "other" mode will be refreshed when the user flips the toggle.
        // Registering both names keeps ECharts happy when initChart() asks
        // for whichever name corresponds to the current body[data-theme].
        var theme = buildTheme(tokens, ns._currentPalette);
        echarts.registerTheme(ns.getChartTheme(), theme);
        // What `ns.initChart` checks before it asks ECharts for this name.
        ns._registeredTheme = ns.getChartTheme();
        return theme;
    };

    /**
     * Register the current theme if ECharts has not been given it yet.
     *
     * The eager registration below runs when this file is evaluated, which
     * is when the FIRST block on the page loads `shared-core`. A block that
     * draws no ECharts chart (the Svelte Pipeline explainer, the Collection
     * intro) loads shared-core without ECharts; the chart block after it
     * brings ECharts, but shared-core is already on the page and does not
     * run again. `echarts.init(el, 'iwac-light')` with a name ECharts has
     * never been given silently falls back to ECharts' default theme, so
     * every chart on the Sentiment Atlas page drew in ECharts' own look —
     * default fonts and axis greys, the lavender range slider — until the
     * reader toggled the theme. `ns.initChart` calls this first.
     */
    ns.ensureChartTheme = function () {
        if (typeof echarts === 'undefined') return;
        if (ns._registeredTheme !== ns.getChartTheme()) ns.refreshThemes();
    };

    /* ----------------------------------------------------------------- */
    /*  Eager + deferred initialization                                   */
    /* ----------------------------------------------------------------- */

    // Attempt immediate registration. At parse time the body may not yet
    // have `data-theme` set (theme-toggle.js runs on DOMContentLoaded), so
    // we also schedule a refresh once the DOM is ready to pick up the
    // post-toggle state.
    ns.refreshThemes();

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', ns.refreshThemes, { once: true });
    }
})();
