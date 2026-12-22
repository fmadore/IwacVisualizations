/**
 * IWAC Visualizations — Collection Overview: Recent additions panel
 *
 * Reads `data.recent_additions` (list of up to 100 items) and renders a
 * paginated, thumbnail-enabled table using P.buildTable. URLs are built
 * on the client from ctx.siteBase + '/item/' + o_id, so the link respects
 * the current Omeka site locale (afrique_ouest / westafrica) automatically.
 */
(function () {
    'use strict';

    var ns = window.IWACVis = window.IWACVis || {};
    var P = ns.panels;
    if (!P || !P.buildTable) {
        console.warn('IWACVis.collection-overview/recent-additions: missing dependencies');
        return;
    }

    /**
     * The columns this batch can fill. The newest hundred records are often
     * one import of one type: a hundred bibliographic references carry
     * neither an image nor a source, and the table was a column of grey
     * placeholder boxes beside an empty one. An image column needs an image
     * in at least half the rows, a source column one source.
     */
    function columnsFor(items) {
        function having(key) {
            return items.filter(function (it) { return !!it[key]; }).length;
        }
        var columns = [];
        if (having('thumbnail') * 2 >= items.length) {
            // Named: an empty <th> is a column a screen reader announces as nothing (axe).
            columns.push({ key: 'thumbnail', label: P.t('Image'), render: 'thumbnail', width: '72px' });
        }
        columns.push({ key: 'title', label: P.t('Title'), render: 'link', linkKey: 'url' });
        if (having('type')) {
            columns.push({ key: 'type', label: P.t('Type'), render: 'badge', i18nPrefix: 'item_type_', width: '160px' });
        }
        if (having('source')) columns.push({ key: 'source', label: P.t('Source') });
        columns.push({ key: 'added_date', label: P.t('Added'), render: 'date', width: '140px' });
        return columns;
    }

    function render(chartEl, data, ctx) {
        var items = (data && data.recent_additions) || [];
        if (items.length === 0) {
            chartEl.appendChild(P.buildEmptyState('No recent additions'));
            return;
        }

        var siteBase = ctx && ctx.siteBase ? ctx.siteBase : '';
        var enriched = items.map(function (it) {
            var copy = {};
            for (var k in it) { if (Object.prototype.hasOwnProperty.call(it, k)) copy[k] = it[k]; }
            copy.url = it.o_id != null && siteBase ? P.itemUrl(siteBase, it.o_id) : '';
            return copy;
        });

        var tbl = P.buildTable({
            columns: columnsFor(enriched),
            rows: enriched,
            pageSize: 20,
            emptyMessage: P.t('No recent additions'),
            className: 'iwac-vis-table--recent'
        });

        chartEl.appendChild(tbl.root);
    }

    ns.collectionOverview = ns.collectionOverview || {};
    ns.collectionOverview.recentAdditions = { render: render, columnsFor: columnsFor };
})();
