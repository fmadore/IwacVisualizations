/**
 * IWAC Visualizations — Index Overview: All-keywords table
 *
 * Searchable + paginated table of every keyword in the current
 * dataset (subjects or spatial). Columns: keyword / occurrences /
 * articles / action. The "action" cell toggles the row in/out of the
 * compare-mode selection, which flips the chart into compare view
 * automatically.
 *
 * Rebuilt on every state change so:
 *   - switching type repopulates the table from the new dataset
 *   - Add/Remove buttons reflect the current selection set
 *   - the "disabled" state of Add respects MAX_SELECTED
 */
(function () {
    'use strict';

    var ns = window.IWACVis = window.IWACVis || {};
    var P = ns.panels;
    if (!P || !P.buildTable) {
        console.warn('IWACVis.index-overview/keywords-table: missing dependencies');
        return;
    }

    var PAGE_SIZE = 20;

    function render(host, state) {
        host.innerHTML = '';

        var controls = P.el('div', 'iwac-vis-toolbar iwac-vis-index-table-controls');

        var searchInput = P.el('input', 'iwac-vis-control iwac-vis-index-table-search');
        searchInput.type = 'search';
        searchInput.placeholder = P.t('Search keywords');
        searchInput.setAttribute('aria-label', P.t('Search keywords'));
        controls.appendChild(searchInput);

        host.appendChild(controls);

        var tableHost = P.el('div');
        host.appendChild(tableHost);

        var query = '';
        // Build a stub table; we'll replace it whenever state changes.
        var tableApi = null;

        function allKeywordsRows() {
            var d = state.currentData();
            var list = (d && d.all_keywords) || [];
            var snap = state.get();
            var selectedSet = {};
            snap.selected.forEach(function (k) { selectedSet[k] = true; });
            var maxReached = snap.selected.length >= state.MAX_SELECTED;
            var q = P.foldAccents(query.trim());
            var ids = {};
            list.forEach(function (item, i) { ids[item.keyword] = i; });

            return list
                .filter(function (item) {
                    return !q || P.foldAccents(item.keyword).indexOf(q) !== -1;
                })
                .map(function (item) {
                    var isSelected = !!selectedSet[item.keyword];
                    return {
                        keyword: item.keyword,
                        total: item.total,
                        articles: item.articles,
                        __id: ids[item.keyword],
                        __selected: isSelected,
                        __charted: isSelected || state.canChart(item.keyword),
                        __disabled: !isSelected && maxReached
                    };
                });
        }

        function buildTable() {
            var rows = allKeywordsRows();
            if (tableApi && tableApi.root && tableApi.root.parentNode) {
                tableApi.root.parentNode.removeChild(tableApi.root);
            }
            tableApi = P.buildTable({
                columns: [
                    { key: 'keyword',  label: P.t('Keyword') },
                    { key: 'total',    label: P.t('Occurrences'), render: 'number', width: '130px' },
                    { key: 'articles', label: P.t('Articles'),    render: 'number', width: '120px' },
                    {
                        key: '__action',
                        label: P.t('Compare'),
                        width: '110px',
                        // The table builds this cell from the row it is
                        // already holding — no page arithmetic, nothing to
                        // re-attach after a pagination click.
                        render: buildActionCell,
                        card: 'action'
                    }
                ],
                rows: rows,
                pageSize: PAGE_SIZE,
                emptyMessage: P.t('No data available')
            });
            tableHost.appendChild(tableApi.root);
        }

        /** The Add / Remove button for one keyword row. */
        function buildActionCell(row, td) {
            if (!row.__charted) {
                // A button here used to add a tag the chart has no
                // year-by-year count for, and nothing was drawn.
                td.appendChild(P.el('span', 'iwac-vis-muted', P.t('index.not_charted')));
                return;
            }
            var btn = P.el('button', 'iwac-vis-btn iwac-vis-btn--sm',
                row.__selected ? P.t('Remove') : P.t('Add'));
            btn.type = 'button';
            btn.setAttribute('aria-label',
                P.labelled(row.__selected ? P.t('Remove') : P.t('Add'), row.keyword));
            btn.setAttribute('data-iwac-control', 'kw-row:' + row.__id);
            if (row.__disabled) btn.disabled = true;
            btn.addEventListener('click', function () {
                state.toggleKeyword(row.keyword, !row.__selected);
            });
            td.appendChild(btn);
        }

        searchInput.addEventListener('input', P.debounce(function () {
            query = searchInput.value || '';
            // Lightweight path: just update rows, keep current page 0
            if (tableApi) tableApi.update(allKeywordsRows(), 0);
        }, 120));

        buildTable();

        // The page the reader is on survives everything but a change of
        // field: adding a keyword from page 4 used to land back on page 1,
        // with the focus gone.
        var type = state.get().type;
        state.subscribe(function () {
            var next = state.get().type;
            var page = next === type ? undefined : 0;
            type = next;
            P.withFocusRestored(tableHost, function () {
                tableApi.update(allKeywordsRows(), page);
            });
        });
    }

    ns.indexOverview = ns.indexOverview || {};
    ns.indexOverview.keywordsTable = { render: render };
})();
