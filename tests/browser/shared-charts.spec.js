'use strict';

// What the shared chart builders put on the canvas, read off the SVG
// renderer: which names are printed, and whether they are whole.

const { test, expect } = require('@playwright/test');

const NAMES = ['Roch Marc Christian Kaboré', 'Islam', 'Conseil supérieur islamique', 'Hadj', 'Ramadan',
    'Blaise Compaoré', 'Fédération des associations islamiques', 'Ouagadougou', 'Tabaski', 'Mouvement sunnite',
    'Laïcité', 'Bobo-Dioulasso', 'Organisation de la conférence', 'Zéphirin Diabré', 'Coopération arabo-africaine',
    'Maouloud', 'Imam', 'Mosquée', 'Pèlerinage', 'Cotonou'];

/** Paint `build(IWACVis, NAMES)` in the fixture's host and return its texts. */
async function paint(page, { width, height = 320, query = '', build }) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/tests/browser/fixtures/chart-layout.html' + query);
    return page.evaluate(async ([source, names, h]) => {
        await window.themeReady;
        const host = document.getElementById('host');
        host.style.height = 'auto';
        host.style.minHeight = '';
        const sheet = document.createElement('style');
        sheet.textContent = '#host { min-height: ' + h + 'px; }';
        document.head.appendChild(sheet);
        const option = (0, eval)('(' + source + ')')(window.IWACVis, names);
        window.chart = window.IWACVis.registerChart(host, (_el, chart) => chart.setOption(option, true),
            { renderer: 'svg' });
        window.chart.setOption({ animation: false });
        await document.fonts.ready;
        await new Promise((resolve) => setTimeout(resolve, 100));
        const box = host.querySelector('svg').getBoundingClientRect();
        return {
            height: host.clientHeight,
            canvas: { left: box.left, right: box.right },
            texts: Array.from(host.querySelectorAll('svg text')).map((node) => {
                const r = node.getBoundingClientRect();
                return { text: node.textContent, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
            }),
        };
    }, [String(build), NAMES, height]);
}

for (const width of [360, 1000]) {
    test(`at ${width}px a ranking names every bar, whole, and grows to hold them`, async ({ page }) => {
        const drawn = await paint(page, { width,
            build: (ns, names) => ns.chartOptions.horizontalBar(names.map((name, i) => ({ name, count: 3000 - i * 140 }))) });
        expect(drawn.height).toBeGreaterThanOrEqual(22 * NAMES.length);
        const labels = drawn.texts.filter((l) => NAMES.some((n) => n.slice(0, 4) === l.text.slice(0, 4)));
        expect(labels.length).toBe(NAMES.length);
        labels.sort((a, b) => a.top - b.top);
        labels.forEach((l, i) => {
            expect(l.left, l.text).toBeGreaterThanOrEqual(drawn.canvas.left);
            if (i) expect(l.top, l.text + ' clears the one above').toBeGreaterThanOrEqual(labels[i - 1].bottom - 2);
        });
        // The figures along the axis (the lowest line of text) stay apart.
        const floor = Math.max(...drawn.texts.map((l) => l.top));
        const ticks = drawn.texts.filter((l) => l.top > floor - 3).sort((a, b) => a.left - b.left);
        expect(ticks.length).toBeGreaterThanOrEqual(3);
        ticks.slice(1).forEach((tick, i) => expect(tick.left - ticks[i].right).toBeGreaterThan(3));
    });
}

const PIE = (ns) => ns.chartOptions.pie([['People', 5400], ['Organisations', 2100], ['Places', 1200],
    ['Events', 80], ['Other', 30]].map(([name, count]) => ({ name, count })));

test('a donut on a phone names its slices in the legend, with their shares', async ({ page }) => {
    const drawn = await paint(page, { width: 360, build: PIE });
    expect(drawn.texts.map((l) => l.text).sort()).toEqual(
        ['Events: 0.9%', 'Organisations: 23.8%', 'Other: 0.3%', 'People: 61.3%', 'Places: 13.6%']);
    await expect(page.locator('#host svg path[fill="none"][stroke]')).toHaveCount(0);
});

test('on a wide panel only a labelled slice has a leader line', async ({ page }) => {
    await paint(page, { width: 900, build: PIE });
    await expect(page.locator('#host svg path[fill="none"][stroke]')).toHaveCount(3);
});

test('a matrix on a phone names every column', async ({ page }) => {
    const drawn = await paint(page, { width: 390,
        build: (ns, names) => {
            const cells = [];
            names.forEach((_, x) => names.forEach((__, y) => cells.push([x, y, (x * y) % 9])));
            return ns.chartOptions.heatmapMatrix({ xLabels: names.map((n) => 'x ' + n), yLabels: names, cells });
        } });
    const columns = drawn.texts.filter((l) => l.text.startsWith('x '));
    expect(columns.length).toBe(NAMES.length);
    columns.forEach((l) => expect(l.bottom - l.top, 'upright').toBeGreaterThan(l.right - l.left));
});

test('on a phone the value axis name stands clear of its figures', async ({ page }) => {
    const drawn = await paint(page, { width: 360,
        build: (ns) => ns.chartOptions.timeline({ years: [2000, 2001, 2002], countries: ['Togo'],
            series: { Togo: [12000, 9000, 15000] } }) });
    const name = drawn.texts.find((l) => l.text === 'Count');
    const figures = drawn.texts.filter((l) => /^\d+\u202f000$/.test(l.text));
    expect(figures.length).toBeGreaterThan(1);
    expect(name.left).toBeGreaterThanOrEqual(drawn.canvas.left);
    figures.forEach((l) => expect(name.right).toBeLessThanOrEqual(l.left));
});

test('event names never print over one another, and the year’s tooltip has them in full', async ({ page }) => {
    const drawn = await paint(page, { width: 1000, height: 420,
        build: (ns) => {
            const years = Array.from({ length: 60 }, (_, i) => 1961 + i);
            return ns.panels.buildAnnotatedTimeline({ years, seriesNames: ['a'], series: { a: years.map((_, i) => i + 1) },
                colors: { a: '#123456' }, showEvents: true, events: { period_events: [], point_events:
                    [1991, 2012, 2013, 2014, 2014, 2015, 2016, 2020].map((year, i) => ({ year, scope: 'global',
                        label_en: 'Event ' + i + ' with a name too long to be drawn along its line' })) } });
        } });
    const names = drawn.texts.filter((l) => l.text.startsWith('Event ')).sort((a, b) => a.left - b.left);
    expect(names.length).toBeGreaterThanOrEqual(4);
    names.forEach((l, i) => {
        expect(l.right).toBeLessThanOrEqual(drawn.canvas.right);
        if (i) expect(l.left).toBeGreaterThanOrEqual(names[i - 1].right - 1);
    });
    await page.evaluate(() => window.chart.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: 53 }));
    await expect(page.getByText('Event 4 with a name too long to be drawn along its line')).toBeVisible();
});

test('the legend’s All / Inverse buttons are square', async ({ page }) => {
    await paint(page, { width: 900, build: (ns) => ({
        legend: ns.chartOptions._legend({ selector: true }), xAxis: { data: ['a'] }, yAxis: {},
        series: [{ name: 's', type: 'bar', data: [1] }] }) });
    const label = await page.evaluate(() => window.chart.getOption().legend[0].selectorLabel);
    expect(label.borderRadius).toBe(0);
});

test('a table header lines up by the same class as its figures', async ({ page }) => {
    await paint(page, { width: 900, build: () => ({ xAxis: { data: ['a'] }, yAxis: {}, series: [] }) });
    const classes = await page.evaluate(() => {
        const table = window.IWACVis.panels.buildTable({
            columns: [{ key: 'a', label: 'A', render: 'number' }, { key: 'b', label: 'B', render: () => null }],
            rows: [{ a: 1, b: 2 }] });
        const root = table.root || table;
        return Array.from(root.querySelectorAll('th')).map((th) => th.className);
    });
    expect(classes[0]).toContain('iwac-vis-table__header--number');
    expect(classes[1]).toContain('iwac-vis-table__header--custom');
});

// The font is the reader's: a label budget counted in characters held in the
// fixture's face at 390px and ran off the canvas in a wider one, or at 320px.
// The heights are the panel's own (iwac-core.css): a taller one draws a wider circle.
for (const width of [280, 320, 360, 390, 430, 599, 600, 700, 768, 900]) {
    test(`at ${width}px a chord diagram keeps its names on the canvas, in any font`, async ({ page }) => {
        for (const fontSize of [11, 13]) {
            const drawn = await paint(page, { width, height: width < 600 ? 520 : 640, build: `(ns, names) => {
                const n = names.slice(0, 15);
                const option = ns.chartOptions.chord({ names: n,
                    matrix: n.map((_, i) => n.map((__, j) => (i === j ? 0 : 1 + (i * j) % 5))) });
                option.series[0].label.fontSize = ${fontSize};
                return option;
            }` });
            expect(drawn.texts.length).toBe(15);
            drawn.texts.forEach((l) => {
                expect(l.left, l.text).toBeGreaterThanOrEqual(drawn.canvas.left);
                expect(l.right, l.text).toBeLessThanOrEqual(drawn.canvas.right);
                expect(l.text.replace('…', '').length, l.text).toBeGreaterThanOrEqual(4);
            });
        }
    });
}

test('the growth chart’s month name clears its slanted months on a phone', async ({ page }) => {
    const drawn = await paint(page, { width: 390,
        build: (ns) => {
            const months = Array.from({ length: 40 }, (_, i) => (2020 + Math.floor(i / 12)) + '-' + String(i % 12 + 1).padStart(2, '0'));
            return ns.chartOptions.growthBar({ months, monthly_additions: months.map(() => 3), cumulative_total: months.map((_, i) => 3 * i) });
        } });
    const name = drawn.texts.find((l) => l.text === 'Month');
    const months = drawn.texts.filter((l) => / 20\d\d$/.test(l.text));
    expect(months.length).toBeGreaterThan(3);
    months.forEach((l) => expect(l.bottom, l.text).toBeLessThanOrEqual(name.top + 2));
});

test('stacked bars by country name every country on a phone', async ({ page }) => {
    const drawn = await paint(page, { width: 360,
        build: (ns) => {
            const categories = ['Bénin', 'Burkina Faso', 'Niger', "Côte d'Ivoire", 'Togo', 'Nigeria'];
            return ns.chartOptions.stackedBar({ categories, stackKeys: ['a'], series: { a: [3, 4, 5, 6, 7, 8] } });
        } });
    for (const name of ['Bénin', 'Burkina Faso', 'Niger', "Côte d'Ivoire", 'Togo', 'Nigeria']) {
        const label = drawn.texts.find((l) => l.text === name);
        expect(label, name).toBeTruthy();
        expect(label.left, name).toBeGreaterThanOrEqual(drawn.canvas.left);
    }
});
