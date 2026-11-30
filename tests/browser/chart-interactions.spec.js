'use strict';

/**
 * Chart interactions issue #50 found broken by reading the call chain, held
 * here on the real bundles and real ECharts:
 *
 *   - Press Bylines and Distinctive Vocabulary wrote their tooltips onto
 *     R.withMedia's `{ baseOption, media }` wrapper, where ECharts never
 *     reads them; the bars also lacked their pointer cursor.
 *   - Both semantic landscapes borrowed `.iwac-vis-graph-host` for its
 *     height, which also told the panel toolbar to stand down.
 *   - Scary Terms' Map view left its places rows provider (and the map as
 *     the download target) on the one shared panel for every other view.
 *
 * The article map popup is in article-dashboard.spec.js; the calendar
 * heatmap's Day rows and the joined multi-chart tables are unit tests
 * (tests/js/calendar-heatmap.test.js, chart-rows.test.js), and the guard
 * that reports a key set beside `baseOption` is in lifecycle.test.js —
 * every page here fails on the console error it prints.
 */

const { test, expect } = require('@playwright/test');
const { readFileSync } = require('node:fs');

const FIXTURE = '/tests/browser/fixtures/chart-interactions.html';

function watch(page) {
    const problems = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error' || msg.type() === 'warning') problems.push(`${msg.type()}: ${msg.text()}`);
    });
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
    return problems;
}

async function ready(page, block, query = '') {
    await page.goto(`${FIXTURE}?block=${block}${query}`);
    await expect(page.locator('.iwac-vis-block .iwac-vis-loading')).toHaveCount(0);
}

/** The resolved tooltip of the chart in `selector`, called with `params`. */
function tooltipText(page, selector, params) {
    return page.evaluate(([sel, p]) => {
        const chart = window.echarts.getInstanceByDom(document.querySelector(sel));
        const opt = chart.getOption();
        const tip = opt.tooltip[0];
        return { html: tip.formatter(p), confine: !!tip.confine, cursor: opt.series[0].cursor || null };
    }, [selector, params]);
}

test('Press Bylines: the byline tooltip and the pointer reach the chart', async ({ page }) => {
    const problems = watch(page);
    await ready(page, 'press-bylines');
    const sel = '.iwac-vis-bylines-top > .iwac-vis-chart';
    await expect(page.locator(`${sel} canvas`)).toBeVisible();

    const tip = await tooltipText(page, sel, [{ dataIndex: 1, name: 'Awa Traoré', value: { value: 140 } }]);
    // Before the fix this was the builder's default: "Awa Traoré<br/>140".
    expect(tip.html).toContain('<strong>Awa Traoré</strong>');
    expect(tip.html).toContain('Recorded here: 2019–2020');
    expect(tip.html).toContain('Newspapers: Sidwaya');
    expect(tip.html).toContain('Frequent subjects: Hajj');
    expect(tip.cursor, 'bars that navigate show a pointer').toBe('pointer');

    // And a real hover on the top bar opens it.
    // The chart sits below the fold; aim at the first bar's centre as
    // ECharts lays it out rather than at a guessed fraction of the host.
    const chart = page.locator(sel);
    await chart.scrollIntoViewIfNeeded();
    const point = await page.evaluate((s) => {
        const c = window.echarts.getInstanceByDom(document.querySelector(s));
        const first = c.getOption().series[0].data[0];
        return c.convertToPixel({ seriesIndex: 0 }, [(first.value ?? first) / 2, 0]);
    }, sel);
    const box = await chart.boundingBox();
    await page.mouse.move(box.x + point[0], box.y + point[1]);
    await expect(page.getByText('Recorded here: 2018–2020')).toBeVisible();

    expect(problems).toEqual([]);
});

test('Distinctive Vocabulary: a burst tooltip carries its strength and mentions', async ({ page }) => {
    const problems = watch(page);
    await ready(page, 'distinctive-vocabulary');
    const sel = '.iwac-vis-keyness__bursts';
    await expect(page.locator(`${sel} canvas`)).toBeVisible();

    // Rows are sorted by strength: Hajj (4.2) first.
    const tip = await tooltipText(page, sel, { dataIndex: 0 });
    expect(tip.html).toContain('<strong>Hajj</strong>');
    expect(tip.html).toContain('Burst: 2005–2007');
    expect(tip.html).toContain('120 of the subject’s 300 articles fall in this burst');
    expect(tip.html).toContain('Burst strength 4.2');
    expect(tip.confine, 'in-panel: the panel goes fullscreen').toBe(true);

    expect(problems).toEqual([]);
});

test('Semantic Landscape: the panel has its PNG / Table / CSV toolbar again', async ({ page }) => {
    const problems = watch(page);
    await ready(page, 'semantic-landscape');
    const panel = page.locator('.iwac-vis-landscape-root .iwac-vis-panel');
    await expect(panel.locator('.iwac-vis-chart canvas')).toBeVisible();

    // Still the 640px reservation, now through the modifier class.
    const host = panel.locator('.iwac-vis-chart');
    await expect(host).toHaveClass(/iwac-vis-chart--landscape/);
    await expect(host).not.toHaveClass(/iwac-vis-graph-host/);
    expect((await host.boundingBox()).height).toBeGreaterThanOrEqual(519);

    await expect(panel.getByRole('button', { name: 'Download chart' })).toBeVisible();
    await panel.getByRole('button', { name: 'View as table' }).click();
    // C.landscape's own rows: titles linked to their items, not coordinates.
    const table = panel.locator('.iwac-vis-panel-table');
    await expect(table.getByRole('link', { name: 'La mosquée de Porto-Novo' })).toHaveAttribute('href', '/s/iwac/item/101');
    await expect(table.locator('tbody tr')).toHaveCount(6);

    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Download CSV' }).click();
    const csv = readFileSync(await (await download).path(), 'utf8');
    expect(csv).toContain('Élections au Togo');

    expect(problems).toEqual([]);
});

test('Scary Terms: leaving the Map view gives Table, CSV and Download back to the chart', async ({ page }) => {
    await ready(page, 'scary-terms');
    const panel = page.locator('.iwac-vis-scary-panel');
    await expect(panel.locator('.iwac-vis-scary-chart canvas')).toBeVisible();
    const target = () => page.evaluate(() => {
        const bar = document.querySelector('.iwac-vis-scary-panel > .iwac-vis-panel-toolbar');
        const el = bar && bar._iwacDownloadTarget;
        return el ? (el.classList.contains('iwac-vis-scary-map') ? 'map' : 'chart') : null;
    });
    expect(await target()).toBe('chart');

    // Map: the places are the table, the map is the image.
    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await expect(page.locator('.iwac-vis-scary-map canvas.maplibregl-canvas')).toBeVisible();
    await panel.getByRole('button', { name: 'View as table' }).click();
    const table = panel.locator('.iwac-vis-panel-table');
    await expect(table.getByRole('link', { name: 'Cotonou' })).toHaveAttribute('href', '/s/iwac/item/7001');
    expect(await target()).toBe('map');

    // Another view: the open table follows the chart, not the places.
    await page.getByRole('button', { name: 'All countries' }).click();
    await expect(table).toContainText('radical');
    await expect(table).not.toContainText('Cotonou');
    expect(await target()).toBe('chart');
    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Download CSV' }).click();
    const csv = readFileSync(await (await download).path(), 'utf8');
    expect(csv).toContain('extrémiste');
    expect(csv).not.toContain('Lomé');

    // And back: the map's rows return with it.
    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await expect(table.getByRole('link', { name: 'Lomé' })).toBeVisible();
    expect(await target()).toBe('map');
});
