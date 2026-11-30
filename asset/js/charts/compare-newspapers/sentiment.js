/**
 * IWAC Visualizations — Compare Newspapers block: sentiment panel.
 *
 * Split out of compare-newspapers.js. Builds the AI sentiment
 * comparison (articles only) — an axis + model toolbar driving one
 * horizontal bar chart per corpus, with placeholders for unrated
 * sides. Hangs off IWACVis.compareNewspapers.
 */
(function () {
    'use strict';

    var ns = window.IWACVis;
    if (!ns || !ns.panels) {
        console.warn('IWACVis compare-newspapers/sentiment: missing panels — check script load order');
        return;
    }
    var P = ns.panels;
    var CN = ns.compareNewspapers = ns.compareNewspapers || {};

    // Model ids come from the PAYLOAD's own `sentiment.models` map, never
    // from a constant here — a hardcoded list silently stops matching the
    // moment the rater panel changes upstream, and the module ships
    // separately from its data, so that window is routine rather than
    // exceptional. P.sentimentModelLabel supplies the display names.
    //
    // Union of both corpora: A and B are independent bundles and may have
    // been generated against different rater panels, in which case the
    // picker should offer everything either side can answer rather than
    // silently intersecting them down to nothing.
    function modelKeys(dataA, dataB) {
        var seen = {};
        var out = [];
        [dataA, dataB].forEach(function (d) {
            var models = ((d || {}).sentiment || {}).models || {};
            Object.keys(models).forEach(function (key) {
                if (seen[key]) return;
                seen[key] = true;
                out.push(key);
            });
        });
        return out;
    }

    /**
     * Each measure's grades in reading order — the generator's order, most
     * positive / most central / least subjective first, "Non applicable"
     * and "Non abordé" last. Both sides draw this order, so a grade sits on
     * the same row in A and in B; it used to be each side's own entry
     * order, which could differ between the two charts (issue #56). A label
     * outside the list keeps its place after the known ones.
     */
    var GRADE_ORDER = {
        polarite: ['Très positif', 'Positif', 'Neutre', 'Négatif', 'Très négatif', 'Non applicable'],
        centralite: ['Très central', 'Central', 'Secondaire', 'Marginal', 'Non abordé'],
        subjectivite: ['1', '2', '3', '4', '5']
    };

    /**
     * One side's entries for a measure as {labels, counts, shares, total}:
     * the grades in GRADE_ORDER, each with its count and its share of the
     * side's own rated total. Pass `labels` to align a side to an order
     * already decided (the union of both sides), so a grade one corpus never
     * received still holds its row, at 0.
     */
    function gradeShares(entries, axis, labels) {
        var counts = {};
        var seen = [];
        var total = 0;
        (entries || []).forEach(function (e) {
            var key = String(e.label);
            if (counts[key] == null) seen.push(key);
            counts[key] = (counts[key] || 0) + (e.count || 0);
            total += e.count || 0;
        });
        if (!labels) {
            var known = GRADE_ORDER[axis] || [];
            labels = known.filter(function (k) { return counts[k] != null; })
                .concat(seen.filter(function (k) { return known.indexOf(k) < 0; }));
        }
        return {
            labels: labels,
            counts: labels.map(function (k) { return counts[k] || 0; }),
            shares: labels.map(function (k) {
                return total ? Math.round(1000 * (counts[k] || 0) / total) / 10 : 0;
            }),
            total: total
        };
    }

    /** The grades either side carries, in GRADE_ORDER. */
    function unionLabels(entryLists, axis) {
        var merged = [];
        entryLists.forEach(function (entries) {
            (entries || []).forEach(function (e) { merged.push({ label: e.label, count: 0 }); });
        });
        return gradeShares(merged, axis).labels;
    }

    /**
     * Shares on one scale for both corpora, counts in the tooltip. The
     * chart plotted raw counts on an x-axis each side sized for itself, so a
     * paper of 2,000 articles and one of 200 drew bars of the same length
     * for very different stances, and nothing on screen said so (issue
     * #56). `max` is the shared axis end, chosen by the caller across both
     * sides.
     */
    function sentimentOption(side, max, color) {
        return {
            grid: { left: 8, right: 48, top: 24, bottom: 8, containLabel: true },
            tooltip: {
                trigger: 'axis',
                axisPointer: { type: 'shadow' },
                formatter: function (params) {
                    var p = params && params[0];
                    if (!p) return '';
                    var i = p.dataIndex;
                    return '<strong>' + P.escapeHtml(p.axisValue) + '</strong><br>'
                        + P.t('cmp_sentiment_share', { pct: P.formatPercent(side.shares[i], 1), count: side.counts[i] })
                        + '<br>' + P.t('cmp_sentiment_rated', { count: side.total });
                }
            },
            xAxis: {
                type: 'value',
                min: 0,
                max: max,
                axisLabel: { formatter: function (v) { return P.formatPercent(v, 0); } }
            },
            yAxis: {
                type: 'category',
                inverse: true,
                data: side.labels.map(function (k) { return P.t(k) || k; }),
                axisTick: { show: false },
                axisLabel: { width: 140, overflow: 'truncate' }
            },
            series: [{
                type: 'bar',
                itemStyle: { color: color, borderRadius: 0 },
                label: { show: true, position: 'right',
                         formatter: function (p) { return P.formatPercent(p.value, 1); } },
                data: side.shares
            }],
            // The table carries both numbers: the share the bar draws and
            // the count it is a share of.
            iwacRows: function () {
                return {
                    columns: [
                        { label: P.t('Category'), numeric: false },
                        { label: P.t('cmp_sentiment_share_col'), numeric: true },
                        { label: P.t('Articles'), numeric: true }
                    ],
                    rows: side.labels.map(function (k, i) {
                        return [P.t(k) || k, side.shares[i], side.counts[i]];
                    })
                };
            },
            animationDuration: 500
        };
    }

    /** A shared axis end: the larger side's largest share, up to the next 10. */
    function sharedMax(sides) {
        var top = 0;
        sides.forEach(function (side) {
            side.shares.forEach(function (v) { if (v > top) top = v; });
        });
        return Math.min(100, Math.max(10, Math.ceil(top / 10) * 10));
    }

    CN.sentimentGrades = { order: GRADE_ORDER, shares: gradeShares, union: unionLabels,
        option: sentimentOption, max: sharedMax };

    function buildSentiment(dataA, dataB) {
        var hasA = dataA.type === 'articles' && dataA.sentiment && dataA.sentiment.models;
        var hasB = dataB.type === 'articles' && dataB.sentiment && dataB.sentiment.models;
        if (!hasA && !hasB) return null;

        var sentimentModels = modelKeys(hasA ? dataA : null, hasB ? dataB : null);
        if (!sentimentModels.length) return null;

        var panel = P.el('div', 'iwac-vis-panel iwac-vis-panel--wide');
        panel.appendChild(P.el('h4', null, P.t('AI sentiment comparison')));
        panel.appendChild(P.el('p', 'iwac-vis-panel-desc',
            P.t('cmp_sentiment_desc')));

        // Toolbar — axis + model picker
        var toolbar = P.el('div', 'iwac-vis-compare-sentiment__toolbar');
        // Shared selects: the `.iwac-vis-control` skin, label wiring and a
        // stable `data-iwac-control` handle. These two were the last selects
        // in the module rendering as the browser's default (S19).
        var axisSelect = CN.buildSelect({
            label: P.t('Axis'),
            name: 'cmp-sent-axis',
            idPrefix: 'iwac-cmp-sent-axis-',
            options: [
                { value: 'polarite',     label: P.t('Polarity') },
                { value: 'centralite',   label: P.t('Centrality') },
                { value: 'subjectivite', label: P.t('Subjectivity') }
            ],
            onChange: rerenderAll
        });
        var modelSelect = CN.buildSelect({
            label: P.t('Model'),
            name: 'cmp-sent-model',
            idPrefix: 'iwac-cmp-sent-model-',
            options: sentimentModels.map(function (key) {
                return { value: key, label: P.sentimentModelLabel(key) };
            }),
            onChange: rerenderAll
        });

        toolbar.appendChild(axisSelect);
        toolbar.appendChild(modelSelect);
        panel.appendChild(toolbar);

        var wrap = P.el('div', 'iwac-vis-compare-sentiment');
        panel.appendChild(wrap);

        // The rated sides, in A / B order (filled by makeSide).
        var sides = [];

        // A side's colour is read each time its chart is painted, never
        // captured here: a theme swap repaints, and both corpus colours
        // differ between light and dark.
        function colorA() { return CN.compareColors().a; }
        function colorB() { return CN.compareColors().b; }

        function makeSide(side, data, color) {
            var col = P.el('div', 'iwac-vis-compare-sentiment__col');
            col.dataset.side = side;
            col.appendChild(P.el('div', 'iwac-vis-eyebrow iwac-vis-compare-sentiment__heading', data.name));
            var host = P.el('div', 'iwac-vis-compare-sentiment__chart');
            col.appendChild(host);
            wrap.appendChild(col);

            // In `sides` before the chart paints: the first paint already
            // reads both sides to fix the shared scale.
            var entry = { host: host, chart: null, data: data, color: color };
            sides.push(entry);
            entry.chart = ns.registerChart(host, function (el, instance) {
                renderSentiment(instance, data, color);
            });
            return entry;
        }

        function entriesFor(data) {
            var axis = axisSelect.control.value;     // polarite | centralite | subjectivite
            var model = modelSelect.control.value;   // a key of the payload's sentiment.models
            return (((data.sentiment || {}).models || {})[model] || {})[axis] || [];
        }

        /**
         * Both sides' grades for the current measure and model, aligned to
         * one order and measured on one axis. Read afresh on every paint,
         * so the side painted second never uses a stale scale.
         */
        function layout() {
            var axis = axisSelect.control.value;
            var lists = sides.map(function (s) { return entriesFor(s.data); });
            var labels = unionLabels(lists, axis);
            var shaped = lists.map(function (entries) {
                return entries.length ? gradeShares(entries, axis, labels) : null;
            });
            return {
                bySide: shaped,
                max: sharedMax(shaped.filter(Boolean))
            };
        }

        function renderSentiment(instance, data, color) {
            if (!instance || instance.isDisposed()) return;
            var idx = -1;
            sides.forEach(function (s, i) { if (s.data === data) idx = i; });
            var shape = layout();
            var side = idx >= 0 ? shape.bySide[idx] : null;
            if (!side) {
                instance.setOption(P.emptyChartOption('Not rated'), true);
                return;
            }
            instance.setOption(sentimentOption(side, shape.max, color()), true);
        }

        if (hasA) makeSide('A', dataA, colorA);
        else {
            var placeA = P.el('div', 'iwac-vis-compare-sentiment__col');
            placeA.dataset.side = 'A';
            placeA.appendChild(P.el('div', 'iwac-vis-eyebrow iwac-vis-compare-sentiment__heading', dataA.name));
            placeA.appendChild(P.buildEmptyState('Sentiment only on articles'));
            wrap.appendChild(placeA);
        }
        if (hasB) makeSide('B', dataB, colorB);
        else {
            var placeB = P.el('div', 'iwac-vis-compare-sentiment__col');
            placeB.dataset.side = 'B';
            placeB.appendChild(P.el('div', 'iwac-vis-eyebrow iwac-vis-compare-sentiment__heading', dataB.name));
            placeB.appendChild(P.buildEmptyState('Sentiment only on articles'));
            wrap.appendChild(placeB);
        }

        // A side painted as soon as it registered had only itself to scale
        // against; now that both exist, repaint them on the shared axis.
        if (sides.length > 1) rerenderAll();

        // One table for both corpora: the toolbar binds the first chart
        // only, so the CSV used to carry side A alone (issue #50).
        if (P.setJoinedPanelRows) {
            P.setJoinedPanelRows(panel, sides.map(function (s) {
                return { label: s.data.name, el: s.host };
            }));
        }

        function rerenderAll() {
            sides.forEach(function (s) {
                var live = ns.getLiveChart ? ns.getLiveChart(s.host) : s.chart;
                if (live) renderSentiment(live, s.data, s.color);
            });
        }

        return panel;
    }

    CN.buildSentiment = buildSentiment;
})();
