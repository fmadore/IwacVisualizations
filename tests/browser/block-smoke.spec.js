'use strict';

/**
 * Every block and item dashboard, rendered whole from the generators' own
 * golden output (tests/golden), on a desktop and on a phone.
 *
 * The other specs pin one behaviour of one block. Eighteen bundles had none,
 * and the defects readers met were nearly all in those: a matrix squeezed to
 * half the height its stylesheet asks for, bars without names, figures with
 * their last digits cut off, an internal series name in a legend. None of it
 * throws, so nothing failed. This asks the same few questions of all of them.
 *
 * What to render comes from `BlockRegistry` through render-block-smoke.php,
 * so a new block is covered the day it is registered; `NO_DATA` below is the
 * list of those that have no golden bundle to draw.
 */

const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;

const ROOT = path.resolve(__dirname, '../..');
const GOLDEN = path.join(ROOT, 'tests', 'golden');
const PLAN = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'block-smoke.json'), 'utf8'));
const WCAG_A_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const VIEWPORTS = { desktop: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } };

/** Published path under files/iwac-visualizations/ → file on disk. */
const DATA = new Map();
for (const generator of fs.readdirSync(GOLDEN)) {
    const base = path.join(GOLDEN, generator);
    if (!fs.statSync(base).isDirectory()) continue;
    for (const file of fs.readdirSync(base, { recursive: true })) {
        const full = path.join(base, String(file));
        if (fs.statSync(full).isFile()) DATA.set(String(file).split(path.sep).join('/'), full);
    }
}
for (const sidecar of ['scary-terms-events.json', 'laicite-events.json']) {
    DATA.set(sidecar, path.join(ROOT, 'asset', 'data', sidecar));
}

/** Blocks whose bundles have no golden output. Shrink this list, never grow it. */
const NO_DATA = ['entity-networks', 'laicite', 'periodicals-landscape', 'references-overview', 'semantic-landscape'];

/** One item per declaration-only dashboard. */
const ITEMS = { person: 1001, entity: 1101, publication: 6000, reference: 7000 };

/**
 * The golden corpus is a few dozen rows, so its figures never test a layout.
 * The live collection's do.
 */
function atProductionScale(name, body) {
    if (!name.startsWith('compare-newspapers/') || name.endsWith('index.json')) return body;
    const data = JSON.parse(body);
    if (data.summary) data.summary.total_words = 5576936;
    return JSON.stringify(data);
}

function pageHtml(entry, { lang, theme, slug, item }) {
    const script = (src) => `<script src="${src}"></script>`;
    const scripts = [];
    if (entry.echarts) scripts.push(script('/node_modules/echarts/dist/echarts.min.js'));
    if (entry.maplibre) scripts.push(script('/tests/browser/fixtures/maplibre-stub.js'));
    if (entry.d3) {
        for (const lib of ['dispatch', 'quadtree', 'timer', 'force']) {
            scripts.push(script(`/node_modules/d3-${lib}/dist/d3-${lib}.min.js`));
        }
    }
    for (const bundle of entry.scripts) {
        scripts.push(script('/asset/' + (typeof bundle === 'string' ? bundle : bundle[lang])));
    }
    const data = { 'base-path': '', 'site-base': '/s/iwac', 'embed-slug': slug, 'embed-base': '/s/iwac' };
    if (item) data['item-id'] = item;
    const attrs = Object.entries(data).map(([key, value]) => `data-${key}="${value}"`).join(' ');
    return `<!doctype html>
<html lang="${lang}" data-theme="${theme}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${slug}</title>
<link rel="stylesheet" href="/asset/css/iwac-embed-tokens.min.css">
<link rel="stylesheet" href="/asset/css/iwac-core.min.css">
<link rel="stylesheet" href="/asset/css/iwac-embed.min.css">
<style>
/* MapLibre's own size for a control button (maplibre-gl.css), which every button of ours has to beat. */
.maplibregl-ctrl-group button { width: 29px; height: 29px; padding: 0; border: 0; display: block; }
.maplibregl-ctrl-top-right { position: absolute; top: 0; right: 0; }
.maplibregl-ctrl-top-left { position: absolute; top: 0; left: 0; }
</style>
${entry.css.map((name) => `<link rel="stylesheet" href="/asset/css/${name}.min.css">`).join('\n')}
</head>
<body class="iwac-embed-body" data-theme="${theme}"><main><h1>IWAC</h1>${item ? '' : '<h2>Section</h2>'}
<div class="iwac-vis-block ${entry.blockClass}" ${attrs}>${item ? '<h2>Visualisations</h2>' : ''}<div class="${entry.loadingClass}">…</div></div>
</main>${scripts.join('\n')}</body></html>`;
}

async function openBlock(page, slug, entry, options) {
    const problems = [];
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
        // A 404 on data the block treats as optional is reported by the browser, not by us.
        if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) {
            problems.push(`console: ${message.text()}`);
        }
    });
    await page.route('**/tests/browser/smoke/**', (route) => route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: pageHtml(entry, { slug, ...options }),
    }));
    await page.route('**/files/iwac-visualizations/**', (route) => {
        const name = decodeURIComponent(new URL(route.request().url()).pathname)
            .replace('/files/iwac-visualizations/', '');
        const file = DATA.get(name);
        return file
            ? route.fulfill({ contentType: 'application/json', body: atProductionScale(name, fs.readFileSync(file, 'utf8')) })
            : route.fulfill({ status: 404, body: 'Not found' });
    });
    // The module's assets sit under /modules/ on a site and at the root here.
    await page.route('**/modules/IwacVisualizations/**', (route) => {
        const url = route.request().url().replace('/modules/IwacVisualizations', '');
        return route.continue({ url });
    });
    await page.goto(`/tests/browser/smoke/${slug}`);
    const block = page.locator('.iwac-vis-block');
    await expect(block.locator('.iwac-vis-panel, .iwac-vis-chart, table').first()).toBeAttached();
    // Lazy panels build as they come into view: walk the page, then settle.
    await page.evaluate(async () => {
        for (let y = 0; y < document.documentElement.scrollHeight; y += 400) {
            window.scrollTo(0, y);
            await new Promise((resolve) => setTimeout(resolve, 30));
        }
        window.scrollTo(0, 0);
    });
    await page.waitForLoadState('networkidle');
    await expect(block.locator('.iwac-vis-loading:visible')).toHaveCount(0);
    return problems;
}

/** Everything measurable about the drawn block, in one trip to the page. */
function audit(page) {
    return page.evaluate(() => {
        const findings = [];
        const block = document.querySelector('.iwac-vis-block');
        const name = (el) => {
            const panel = el.closest('.iwac-vis-panel');
            const title = panel && panel.querySelector('h2, h3, h4, h5');
            return `${title ? title.textContent.trim().slice(0, 50) : ''} <${el.className || el.tagName}>`;
        };
        const visible = (el) => el.getClientRects().length > 0;

        const root = document.documentElement;
        if (root.scrollWidth > root.clientWidth) {
            // Name the outermost elements past the edge that nothing scrolls or clips.
            const clipped = (el) => {
                for (let p = el.parentElement; p; p = p.parentElement) {
                    if (getComputedStyle(p).overflowX !== 'visible') return true;
                }
                return false;
            };
            const wide = [...block.querySelectorAll('*')].filter((el) => visible(el)
                && el.getBoundingClientRect().right > root.clientWidth + 1 && !clipped(el));
            findings.push(`the page scrolls sideways (${root.scrollWidth} > ${root.clientWidth}): `
                + wide.slice(0, 3).map(name).join(', '));
        }
        block.querySelectorAll('.iwac-vis-error').forEach((el) => {
            if (visible(el)) findings.push(`error state: ${name(el)}`);
        });

        // What a reader reads: no internal key, no failed interpolation.
        const text = block.innerText;
        const raw = text.match(/__\w+__|\bundefined\b|\bNaN\b|\[object |\{\w+\}|\b[a-z]+(?:_[a-z0-9]+){2,}\b|\b[a-z]+\.[a-z]+_[a-z_]+\b/g);
        if (raw) findings.push(`raw text: ${[...new Set(raw)].join(', ')}`);

        // A figure cut short is a different figure.
        block.querySelectorAll('*').forEach((el) => {
            if (el.children.length || !visible(el) || !/^[\d\s.,%\u00a0\u202f]+$/.test(el.textContent.trim() || 'x')) return;
            if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible') {
                findings.push(`clipped figure "${el.textContent.trim()}": ${name(el)}`);
            }
        });

        // A stylesheet's height for a chart host is the one it gets.
        const wanted = new Map();
        const walk = (rules) => {
            for (const rule of rules) {
                if (rule.media && !window.matchMedia(rule.media.mediaText).matches) continue;
                if (rule.cssRules && rule.cssRules.length && !rule.selectorText) { walk(rule.cssRules); continue; }
                const min = rule.style && /^\d+px$/.test(rule.style.minHeight) && parseFloat(rule.style.minHeight);
                if (!min) continue;
                block.querySelectorAll('.iwac-vis-chart').forEach((el) => {
                    if (el.matches(rule.selectorText)) wanted.set(el, min);
                });
            }
        };
        for (const sheet of document.styleSheets) {
            if (sheet.href && sheet.href.includes('/blocks/')) walk(sheet.cssRules);
        }
        wanted.forEach((min, el) => {
            if (visible(el) && parseFloat(getComputedStyle(el).minHeight) < min) {
                findings.push(`height rule overridden (${getComputedStyle(el).minHeight} < ${min}px): ${name(el)}`);
            }
        });

        // Charts: something is drawn, every bar has its name, no internal series is listed.
        (window.echarts ? [...block.querySelectorAll('.iwac-vis-chart')] : []).forEach((el) => {
            const chart = window.echarts.getInstanceByDom(el);
            if (!chart || !visible(el) || !chart.getOption()) return;
            const model = chart.getModel();
            const option = chart.getOption();
            const barred = (option.series || []).some((s) => s.type === 'bar');
            model.eachComponent('yAxis', (axisModel) => {
                const axis = axisModel.axis;
                if (!barred || !axis || axis.type !== 'category' || !axisModel.get('axisLabel.show')) return;
                const rows = axis.scale.getExtent()[1] - axis.scale.getExtent()[0] + 1;
                const labels = axis.getViewLabels().length;
                if (labels < rows) findings.push(`${labels} of ${rows} bars named: ${name(el)}`);
            });
            (option.legend || []).forEach((legend) => {
                if (legend.show === false) return;
                const listed = legend.data && legend.data.length ? legend.data : (option.series || []).map((s) => s.name);
                const internal = listed.map((d) => (d && d.name) || d).filter((d) => /^__/.test(String(d)));
                if (internal.length) findings.push(`internal series in the legend (${internal}): ${name(el)}`);
            });
        });
        return findings;
    });
}

const CASES = [
    ...Object.entries(PLAN.blocks)
        .filter(([slug]) => !NO_DATA.includes(slug))
        .map(([slug, entry]) => ({ slug, entry })),
    ...Object.entries(PLAN.dashboards)
        .map(([kind, entry]) => ({ slug: `item-${kind}`, entry, item: ITEMS[kind] })),
];

test('the no-data list names registered blocks that really have no golden bundle', () => {
    for (const slug of NO_DATA) expect(Object.keys(PLAN.blocks)).toContain(slug);
});

for (const { slug, entry, item } of CASES) {
    for (const [device, viewport] of Object.entries(VIEWPORTS)) {
        // English on the desktop, French on the phone: the longer strings on
        // the narrower screen, and both dictionaries read.
        const lang = device === 'phone' ? 'fr' : 'en';
        test(`${slug} (${device}, ${lang}) draws whole`, async ({ page }) => {
            test.slow();
            await page.setViewportSize(viewport);
            const problems = await openBlock(page, slug, entry, { lang, theme: 'light', item });
            expect(await audit(page)).toEqual([]);
            expect(problems).toEqual([]);
        });
    }

    test(`${slug} (dark) has no serious WCAG A/AA violation and an unbroken outline`, async ({ page }) => {
        test.slow();
        await openBlock(page, slug, entry, { lang: 'en', theme: 'dark', item });
        const wcag = await new AxeBuilder({ page }).withTags(WCAG_A_AA).analyze();
        const outline = await new AxeBuilder({ page }).withRules(['heading-order', 'empty-table-header']).analyze();
        const blocking = [...wcag.violations.filter((v) => ['serious', 'critical'].includes(v.impact)), ...outline.violations]
            .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
        expect(blocking).toEqual([]);
    });
}
