/**
 * IWAC Visualizations — Collection Overview: the collection-growth chart.
 *
 * `C.growthBar` used to sit in the shared charts bundle
 * (chart-options-bar.js), which every chart page loads, while only this
 * block draws it. It lives beside the block now and still attaches to
 * `IWACVis.chartOptions`, so `growth.js` did not change. Loaded before
 * that panel in the block's bundle (asset/js/bundles.json).
 */
(function () {
    'use strict';

    var ns = window.IWACVis = window.IWACVis || {};
    var P = ns.panels;
    var C = ns.chartOptions;
    if (!P || !C) {
        console.warn('IWACVis.collection-overview/growth-bar: panels.js and the shared chart options must load first');
        return;
    }

    var t = P.t;
    var R = ns.responsive;

    /* ----------------------------------------------------------------- */
    /*  Growth bar (monthly additions + cumulative line, dual axis)       */
    /* ----------------------------------------------------------------- */

    /**
     * @param {Object} growth { months: [...], monthly_additions: [...], cumulative_total: [...] }
     */
    C.growthBar = function (growth) {
        // The bundle lists the months that added something. A quiet month adds
        // 0 and leaves the total where it stood; skipped, it made the
        // collection look as if it never paused.
        var filled = P.fillMonths(growth.months || [], [growth.monthly_additions || []]);
        var months = filled.periods;
        var monthly = filled.columns[0];
        var standing = P.fillMonths(growth.months || [], [growth.cumulative_total || []], null).columns[0];
        var last = 0;
        var cumulative = standing.map(function (total) {
            if (total != null) last = total;
            return last;
        });
        var barDef = C._barDefaults('vertical');
        var dataZoom = C._dataZoom(months.length, { threshold: 24 });
        var useZoom = dataZoom.length > 0;

        var base = {
            // left + right gutters hold the two rotated axis names (Monthly
            // on the left, Cumulative on the right); bottom widened for the
            // x-axis name to clear any slider.
            grid: C._grid({ left: 64, right: 64, bottom: useZoom ? 64 : 44 }),
            tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
            legend: {
                top: 4,
                itemWidth: 12,
                itemHeight: 10,
                data: [t('Monthly additions'), t('Cumulative total')]
            },
            xAxis: {
                type: 'category',
                data: months,
                // "mai 2024", not the raw "2024-05" the bundle keys months by.
                axisLabel: {
                    formatter: function (v) { return ns.formatYearMonth ? ns.formatYearMonth(v, 'short') : v; }
                },
                name: t('Month'),
                nameLocation: 'middle',
                nameGap: useZoom ? 34 : 26
            },
            yAxis: [
                Object.assign({ type: 'value' }, C._valueAxisName(t('Monthly'))),
                Object.assign({ type: 'value', splitLine: { show: false } }, C._valueAxisName(t('Cumulative')))
            ],
            dataZoom: dataZoom,
            series: [
                {
                    name: t('Monthly additions'),
                    type: 'bar',
                    yAxisIndex: 0,
                    data: monthly,
                    barMaxWidth: barDef.barMaxWidth - 8,
                    itemStyle: { borderRadius: barDef.borderRadius.slice() }
                },
                {
                    name: t('Cumulative total'),
                    type: 'line',
                    yAxisIndex: 1,
                    data: cumulative,
                    smooth: false,
                    symbol: 'none',
                    lineStyle: { width: 2 }
                }
            ]
        };

        // Dual-axis chart is the most cramped on phones: rotate the long
        // "YYYY-MM" month labels, shrink fonts, and keep both rotated axis
        // names close. Custom media (not R.valueChartMedia) because the
        // yAxis is a two-element array that must be merged element-wise.
        var growthMedia = [{
            query: { maxWidth: R ? R.below('sm') : 599 },
            option: {
                grid: { left: 44, right: 44, top: 56, bottom: useZoom ? 64 : 56, containLabel: true },
                xAxis: {
                    nameGap: useZoom ? 28 : 24,
                    axisLabel: { rotate: 45, fontSize: P.AXIS_FONT_SM, hideOverlap: true }
                },
                yAxis: [
                    { nameGap: 28, nameTextStyle: { fontSize: P.AXIS_FONT_SM }, axisLabel: { fontSize: P.AXIS_FONT_SM } },
                    { nameGap: 28, nameTextStyle: { fontSize: P.AXIS_FONT_SM }, axisLabel: { fontSize: P.AXIS_FONT_SM } }
                ]
            }
        }];
        if (useZoom) {
            growthMedia[0].option.dataZoom = [{ bottom: 4, height: 14 }];
        }

        return R && R.withMedia
            ? R.withMedia(base, growthMedia)
            : base;
    };
})();
