/**
 * IWAC Visualizations — Compare Newspapers block: top-subjects panel.
 *
 * Split out of compare-newspapers.js. Builds the grouped horizontal
 * bar chart of the combined top-15 subjects across both corpora.
 * Hangs off IWACVis.compareNewspapers.
 */
(function () {
    'use strict';

    var ns = window.IWACVis;
    if (!ns || !ns.panels) {
        console.warn('IWACVis compare-newspapers/subjects: missing panels — check script load order');
        return;
    }
    var P = ns.panels;
    var CN = ns.compareNewspapers = ns.compareNewspapers || {};

    function buildTopSubjects(dataA, dataB) {
        var panel = P.el('div', 'iwac-vis-panel iwac-vis-panel--wide');
        panel.appendChild(P.el('h2', null, P.t('Top subjects (combined top 15)')));
        panel.appendChild(P.el('p', 'iwac-vis-panel-desc', P.t('compare.subjects_desc')));
        var counts = CN.tagCounts(dataA, dataB, 'subjects');
        if (!counts.exact) {
            panel.appendChild(P.el('p', 'iwac-vis-panel-desc iwac-vis-panel-desc--footnote',
                P.t('compare.subjects_unknown')));
        }
        var host = P.el('div', 'iwac-vis-chart');
        panel.appendChild(host);

        // Read inside the render callback, never here: a theme swap re-runs
        // the callback, and both corpus colours differ between light and dark.
        var colorA, colorB;

        var names = {};
        [dataA, dataB].forEach(function (d) {
            (d.subjects || []).forEach(function (e) { names[e.name] = true; });
        });
        function combined(n) { return (counts.a(n) || 0) + (counts.b(n) || 0); }
        var allNames = Object.keys(names);
        allNames.sort(function (a, b) { return combined(b) - combined(a); });
        var top = allNames.slice(0, 15).reverse();

        ns.registerChart(host, function (el, instance) {
            var cc = CN.compareColors();
            colorA = cc.a;
            colorB = cc.b;
            instance.setOption({
                // Two bars and a name to a row, under the legend.
                iwacMinHeight: ns.chartOptions.barRowsHeight(top.length) + 28,
                grid: { left: 8, right: 48, top: 36, bottom: 8, containLabel: true },
                tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
                legend: { top: 4, itemWidth: 14, itemHeight: 10 },
                xAxis: { type: 'value' },
                yAxis: {
                    type: 'category',
                    data: top,
                    axisTick: { show: false },
                    // Every bar named: ECharts drops every other label on
                    // a phone, where the chart is shorter.
                    axisLabel: { interval: 0, width: 160, overflow: 'truncate' }
                },
                series: [
                    {
                        name: dataA.name,
                        type: 'bar',
                        itemStyle: { color: colorA, borderRadius: 0 },
                        data: top.map(counts.a)
                    },
                    {
                        name: dataB.name,
                        type: 'bar',
                        itemStyle: { color: colorB, borderRadius: 0 },
                        data: top.map(counts.b)
                    }
                ]
            });
        });

        return panel;
    }

    CN.buildTopSubjects = buildTopSubjects;
})();
