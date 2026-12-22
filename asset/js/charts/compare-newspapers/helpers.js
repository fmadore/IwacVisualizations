/**
 * IWAC Visualizations — Compare Newspapers block: shared helpers.
 *
 * Split out of compare-newspapers.js. Carries what the panel modules
 * share: the corpus side-color resolver (used by the timeline,
 * top-subjects, map, sentiment, and newspapers panels), the unique-id
 * counter (the picker's type-switch label), the labelled-select builder
 * (the picker and the sentiment toolbar), the corpora's display names and
 * their tag counts. Hangs off IWACVis.compareNewspapers; must load before
 * every other compare-newspapers/ module and the orchestrator.
 */
(function () {
    'use strict';

    var ns = window.IWACVis;
    if (!ns || !ns.panels) {
        console.warn('IWACVis compare-newspapers/helpers: missing panels — check script load order');
        return;
    }
    var P = ns.panels;
    var CN = ns.compareNewspapers = ns.compareNewspapers || {};

    /* ----------------------------------------------------------------- */
    /*  Side colors                                                       */
    /*                                                                    */
    /*  Corpus A tracks the theme --primary (via getChartTokens). Corpus  */
    /*  B is the slate-blue accent declared as --iwac-vis-compare-color-b on  */
    /*  the block, which the CSS flips to a lighter shade in dark mode.   */
    /*  Read that custom property off the live block element so the       */
    /*  ECharts / MapLibre series match the CSS swatches in BOTH themes   */
    /*  — which holds only while callers read it at paint time (inside a  */
    /*  registerChart callback or onStyleReady), never once per build     */
    /*  (previously colorB was a hardcoded '#394f68' literal repeated in  */
    /*  five panels, so the charts stayed dark-blue in dark mode while    */
    /*  the CSS legend dots went light — a mismatch). Falls back to the   */
    /*  theme's --secondary (which the property aliases) when the block   */
    /*  isn't on the page. One source of truth instead of five copies.    */
    /*                                                                    */
    /*  The property arrives as whatever --secondary is written in —      */
    /*  oklch() or color-mix() on the current theme — so it goes through  */
    /*  resolveCssColor: ECharts cannot parse either form.                */
    /* ----------------------------------------------------------------- */

    function compareColors() {
        var tokens = (ns.getChartTokens && ns.getChartTokens()) || {};
        var b = tokens.secondary;
        var block = document.querySelector('.iwac-vis-compare-newspapers');
        if (block && window.getComputedStyle) {
            var vb = getComputedStyle(block).getPropertyValue('--iwac-vis-compare-color-b').trim();
            var resolved = vb && ns.resolveCssColor ? ns.resolveCssColor(vb) : vb;
            if (resolved) b = resolved;
        }
        return { a: tokens.primary, b: b };
    }

    // A module-level counter keeps the type switch's label id unique even
    // when two compare-newspapers blocks render side by side. (The selects
    // mint their own ids in P.buildSelectControl.)
    var _uid = 0;

    function nextUid() {
        return ++_uid;
    }

    /**
     * A labelled select through the shared P.buildSelectControl — the
     * `data-iwac-control` handle, the label/id wiring and the shared
     * `.iwac-vis-control` skin — with the block's own label/row classes.
     * The label is a heading-style run-in here (uppercase in the sentiment
     * toolbar, beside the colon-less "Type" in the picker), so it takes no
     * colon.
     *
     * @param {Object} cfg  P.buildSelectControl's config
     * @returns {HTMLElement} the group, with `.control` and `.setOptions`
     */
    function buildSelect(cfg) {
        var own = { colon: false };
        Object.keys(cfg).forEach(function (k) { own[k] = cfg[k]; });
        return P.buildSelectControl(own);
    }

    /**
     * The two corpora under names a legend, a column head and a button can
     * tell apart. "Burkina Faso" is a corpus of articles AND one of
     * periodicals, both named after the country: ECharts merged the two
     * legend entries, and the table had two columns of the same name. A
     * clash takes the document type; the same corpus picked twice takes its
     * side. `ownName` keeps the catalogue's spelling, which is what a place
     * tag is compared with.
     *
     * @returns {Array<Object>}  shallow copies of the two bundles, `name` set
     */
    function distinctNames(dataA, dataB) {
        var suffix = ['', ''];
        if (dataA.name === dataB.name) {
            suffix = dataA.type !== dataB.type
                ? [dataA, dataB].map(function (d) {
                    return P.t(d.type === 'publications' ? 'Islamic publications' : 'Newspaper articles');
                })
                : dataA.scope !== dataB.scope
                    ? [dataA, dataB].map(function (d) {
                        return P.t(d.scope === 'country' ? 'Whole country' : 'Single newspaper');
                    })
                    : ['A', 'B'];
        }
        return [dataA, dataB].map(function (d, i) {
            return Object.assign({}, d, {
                ownName: d.name,
                name: suffix[i] ? d.name + ' (' + suffix[i] + ')' : d.name
            });
        });
    }

    /**
     * How often each corpus tags a name, read from the bundles' `*_counts`
     * maps: every name in ANY corpus's top list, with its true count, so a
     * name missing from the map is a real 0. Older bundles carry the top
     * lists alone; there, a name outside a list has no known count, and
     * `of` answers null instead of the 0 the panels used to claim.
     *
     * @param {'subjects'|'spatial'} listKey
     * @returns {{exact: boolean, a: function(string): ?number, b: function(string): ?number}}
     */
    function tagCounts(dataA, dataB, listKey) {
        var mapKey = listKey === 'subjects' ? 'subject_counts' : 'place_counts';
        var exact = Boolean(dataA[mapKey] && dataB[mapKey]);
        function reader(data) {
            var known = {};
            (data[listKey] || []).forEach(function (e) { known[e.name] = e.count; });
            var full = exact ? data[mapKey] : {};
            return function (name) {
                if (Object.prototype.hasOwnProperty.call(full, name)) return full[name];
                if (Object.prototype.hasOwnProperty.call(known, name)) return known[name];
                return exact ? 0 : null;
            };
        }
        return { exact: exact, a: reader(dataA), b: reader(dataB) };
    }

    CN.distinctNames = distinctNames;
    CN.tagCounts = tagCounts;
    CN.compareColors = compareColors;
    CN.nextUid = nextUid;
    CN.buildSelect = buildSelect;
})();
