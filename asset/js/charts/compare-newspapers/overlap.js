/**
 * IWAC Visualizations — Compare Newspapers block: overlap columns.
 *
 * Split out of compare-newspapers.js. Builds the three-column panel of
 * clickable tags (only-A / shared / only-B) used twice per comparison —
 * once for subject overlap, once for spatial coverage overlap. Hangs
 * off IWACVis.compareNewspapers.
 */
(function () {
    'use strict';

    var ns = window.IWACVis;
    if (!ns || !ns.panels) {
        console.warn('IWACVis compare-newspapers/overlap: missing panels — check script load order');
        return;
    }
    var P = ns.panels;
    var CN = ns.compareNewspapers = ns.compareNewspapers || {};

    var DEFAULT_TOP_OVERLAP = 12;

    /**
     * The names of both top lists, sorted into shared / A alone / B alone by
     * the counts `CN.tagCounts` can vouch for. With the full counts, "alone"
     * means the other corpus never uses the tag. With an older bundle's
     * lists it can only mean "outside the other's list", and the panel says
     * that instead (`counts.exact`).
     */
    function computeOverlap(listA, listB, counts, topN) {
        var ids = {};
        (listA || []).concat(listB || []).forEach(function (e) {
            ids[e.name] = ids[e.name] || e.o_id || null;
        });

        var shared = [];
        var onlyA = [];
        var onlyB = [];

        Object.keys(ids).forEach(function (name) {
            var a = counts.a(name);
            var b = counts.b(name);
            if (a && b) {
                shared.push({ name: name, countA: a, countB: b, combined: a + b, o_id: ids[name] });
            } else if (a) {
                onlyA.push({ name: name, count: a, o_id: ids[name] });
            } else if (b) {
                onlyB.push({ name: name, count: b, o_id: ids[name] });
            }
        });

        shared.sort(function (a, b) { return b.combined - a.combined; });
        onlyA.sort(function (a, b) { return b.count - a.count; });
        onlyB.sort(function (a, b) { return b.count - a.count; });

        return {
            shared: shared.slice(0, topN),
            onlyA: onlyA.slice(0, topN),
            onlyB: onlyB.slice(0, topN),
            sharedTotal: shared.length,
            onlyATotal: onlyA.length,
            onlyBTotal: onlyB.length
        };
    }

    function buildOverlapList(items, kind, ctx) {
        var ul = P.el('ul', 'iwac-vis-compare-overlap__list');
        items.forEach(function (item) {
            // Wrap each tag in an <a> when the o:id resolved — that points
            // to the authority-record page for the entity (Lieu / Sujet /
            // Personne / etc.), matching what the rest of the theme does
            // for index links.
            var tag;
            if (item.o_id && ctx && ctx.siteBase) {
                tag = P.el('a', 'iwac-vis-compare-overlap__tag');
                tag.href = P.itemUrl(ctx.siteBase, item.o_id);
            } else {
                tag = P.el('li', 'iwac-vis-compare-overlap__tag');
            }
            tag.appendChild(P.el('strong', null, item.name));
            if (kind === 'shared') {
                tag.appendChild(P.el('span', null, ' \u00b7\u00a0'
                    + P.formatNumber(item.countA) + ' / ' + P.formatNumber(item.countB)));
            } else {
                tag.appendChild(P.el('span', null, ' \u00b7\u00a0' + P.formatNumber(item.count)));
            }
            if (tag.tagName.toLowerCase() === 'a') {
                var li = P.el('li');
                li.style.listStyle = 'none';
                li.style.margin = '0';
                li.appendChild(tag);
                ul.appendChild(li);
            } else {
                ul.appendChild(tag);
            }
        });
        return ul;
    }

    /** @param {'subjects'|'spatial'} listKey  which tags the panel compares */
    function buildOverlapPanel(titleKey, listKey, dataA, dataB, ctx) {
        var panel = P.el('div', 'iwac-vis-panel iwac-vis-panel--wide');
        panel.appendChild(P.el('h2', null, P.t(titleKey)));
        var counts = CN.tagCounts(dataA, dataB, listKey);
        panel.appendChild(P.el('p', 'iwac-vis-panel-desc',
            P.t(counts.exact ? 'compare.overlap_desc' : 'compare.overlap_desc_lists')));
        var grid = P.el('div', 'iwac-vis-compare-overlap');
        panel.appendChild(grid);

        var overlap = computeOverlap(dataA[listKey], dataB[listKey], counts, DEFAULT_TOP_OVERLAP);

        function makeCol(kind, titleText, total, items) {
            var col = P.el('div', 'iwac-vis-compare-overlap__col');
            col.dataset.kind = kind;
            var title = P.el('div', 'iwac-vis-eyebrow iwac-vis-compare-overlap__title', titleText);
            title.appendChild(P.el('span', 'iwac-vis-compare-overlap__count',
                ' \u00b7\u00a0' + P.formatNumber(total)));
            col.appendChild(title);
            if (items.length === 0) {
                col.appendChild(P.el('div', 'iwac-vis-compare-overlap__empty',
                    P.t(kind === 'shared' ? 'No overlap' : 'compare.none_alone')));
            } else {
                col.appendChild(buildOverlapList(items, kind, ctx));
            }
            return col;
        }

        grid.appendChild(makeCol('only-a',
            P.t(counts.exact ? 'compare.only_in' : 'compare.only_list', { name: dataA.name }),
            overlap.onlyATotal, overlap.onlyA));
        grid.appendChild(makeCol('shared',
            P.t('Shared'), overlap.sharedTotal, overlap.shared));
        grid.appendChild(makeCol('only-b',
            P.t(counts.exact ? 'compare.only_in' : 'compare.only_list', { name: dataB.name }),
            overlap.onlyBTotal, overlap.onlyB));

        return panel;
    }

    CN.computeOverlap = computeOverlap;
    CN.buildOverlapPanel = buildOverlapPanel;
})();
