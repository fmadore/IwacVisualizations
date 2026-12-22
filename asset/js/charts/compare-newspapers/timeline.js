/**
 * IWAC Visualizations — Compare Newspapers block: timeline panel.
 *
 * Split out of compare-newspapers.js. Builds the overlapping items-per-
 * year line chart from the earliest year of either corpus to the latest,
 * empty years kept at 0. Hangs off
 * IWACVis.compareNewspapers.
 */
(function () {
    'use strict';

    var ns = window.IWACVis;
    if (!ns || !ns.panels) {
        console.warn('IWACVis compare-newspapers/timeline: missing panels — check script load order');
        return;
    }
    var P = ns.panels;
    var C = ns.chartOptions;
    var CN = ns.compareNewspapers = ns.compareNewspapers || {};

    function buildTimeline(dataA, dataB) {
        var panel = P.el('div', 'iwac-vis-panel iwac-vis-panel--wide');
        panel.appendChild(P.el('h2', null, P.t('Timeline (items per year)')));
        panel.appendChild(P.el('p', 'iwac-vis-panel-desc', P.t('compare.timeline_desc')));
        var host = P.el('div', 'iwac-vis-chart');
        panel.appendChild(host);

        // Read inside the render callback, never here: a theme swap re-runs
        // the callback, and both corpus colours differ between light and dark.
        var colorA, colorB;

        var yearSet = {};
        (dataA.timeline.years || []).forEach(function (y) { yearSet[y] = true; });
        (dataB.timeline.years || []).forEach(function (y) { yearSet[y] = true; });
        var held = Object.keys(yearSet).map(Number).sort(function (a, b) { return a - b; });

        function toSeries(d) {
            var yearToCount = {};
            (d.timeline.years || []).forEach(function (y, i) {
                yearToCount[y] = d.timeline.counts[i];
            });
            return held.map(function (y) { return yearToCount[y] || 0; });
        }

        // The bundles list the years that hold something. Plotted as they
        // come, a silent decade had the width of one year. Straight
        // segments, too: a spline drew counts no year has.
        var axis = P.fillYears(held, [toSeries(dataA), toSeries(dataB)], 0);
        var years = axis.periods;

        ns.registerChart(host, function (el, instance) {
            var cc = CN.compareColors();
            colorA = cc.a;
            colorB = cc.b;
            instance.setOption({
                grid: { left: 48, right: 24, top: 48, bottom: 48, containLabel: true },
                tooltip: { trigger: 'axis' },
                legend: { top: 4, itemWidth: 14, itemHeight: 10 },
                xAxis: {
                    type: 'category',
                    data: years,
                    name: P.t('Year'),
                    nameLocation: 'middle',
                    nameGap: 28
                },
                yAxis: { type: 'value', name: P.t('Count'), minInterval: 1 },
                dataZoom: C._dataZoom(years.length, { threshold: 30 }),
                series: [
                    {
                        name: dataA.name,
                        type: 'line',
                        symbolSize: 5,
                        lineStyle: { width: 2, color: colorA },
                        itemStyle: { color: colorA },
                        areaStyle: { color: colorA, opacity: 0.18 },
                        data: axis.columns[0]
                    },
                    {
                        name: dataB.name,
                        type: 'line',
                        symbolSize: 5,
                        lineStyle: { width: 2, color: colorB },
                        itemStyle: { color: colorB },
                        areaStyle: { color: colorB, opacity: 0.18 },
                        data: axis.columns[1]
                    }
                ]
            });
        });

        return panel;
    }

    CN.buildTimeline = buildTimeline;
})();
