'use strict';
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const tokens = require('../../tokens.json');
const URL = '/tests/browser/fixtures/timeline.html';

/** A tokens.json hex colour as getComputedStyle prints it. */
function rgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

/**
 * Switch the theme and wait until the page has finished repainting for it.
 *
 * Every timeline button eases its background over --transition-fast (150ms)
 * while its text colour flips at once, so an axe scan that starts inside that
 * window reads the dark ink on a still-light ground (1.23:1 on the markers)
 * and fails: under a loaded run it did. Wait for every running transition to
 * finish, then for a marker to show the theme's own --surface.
 */
async function switchTheme(page, root, theme) {
    await page.evaluate(value => { document.body.dataset.theme = value; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))));
    await expect(root.locator('.iwac-vis-timeline__marker').first())
        .toHaveCSS('background-color', rgb(tokens[theme]['--surface']));
}

async function ready(page, suffix = '') {
    await page.route('https://example.org/**', route => route.abort());
    await page.goto(URL + suffix);
    await expect(page.locator('[data-instance="block-1"]')).toHaveAttribute('data-timeline-ready', 'true');
    return page.locator('[data-instance="block-1"]');
}

test('narrative order, chronological reading view, keyboard, print and theme state', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const root = await ready(page);
    await expect(root.locator('[data-event-id]:visible')).toHaveAttribute('data-event-id', 'intro');
    // The toolbar's step (above the stage) and the closing one share a name.
    await root.getByRole('button', { name: 'Next event', exact: true }).first().click();
    await expect(root.locator('[data-event-id]:visible')).toHaveAttribute('data-event-id', 'later');
    await root.locator('.iwac-vis-timeline__events').focus();
    await page.keyboard.press('ArrowRight');
    await expect(root.locator('[data-event-id]:visible')).toHaveAttribute('data-event-id', 'range');
    await page.getByRole('button', { name: 'Theme', exact: true }).click();
    await expect(root.locator('[data-event-id]:visible')).toHaveAttribute('data-event-id', 'range');
    // A key outside the timeline cannot advance it.
    await page.keyboard.press('ArrowRight');
    await expect(root.locator('[data-event-id]:visible')).toHaveAttribute('data-event-id', 'range');
    await root.getByRole('button', { name: 'All events', exact: true }).click();
    expect(await root.locator('[data-event-id]:visible').evaluateAll(nodes => nodes.map(n => n.dataset.eventId)))
        .toEqual(['intro', 'range', 'first', 'same', 'later']);
    await root.getByRole('button', { name: 'Narrative', exact: true }).click();
    await page.emulateMedia({ media: 'print' });
    await expect(root.locator('[data-event-id]:visible')).toHaveCount(5);
    await expect(root.locator('.iwac-vis-timeline__controls')).toBeHidden();
    expect(await page.evaluate(() => typeof window.echarts)).toBe('undefined');
    expect(errors).toEqual([]);
});

test('stable stage, event picker, fullscreen and new-tab links', async ({ page }) => {
    const root = await ready(page);
    const stage = root.locator('.iwac-vis-timeline__events');
    const toolbar = root.locator('.iwac-vis-timeline__controls');
    // The introduction's collage is left out of the shared cell once the
    // reader moves on, so it cannot size every event to its own height.
    const intro = root.locator('.iwac-vis-timeline__event').first();
    await toolbar.getByRole('button', { name: 'Next event', exact: true }).click();
    await expect(intro).toHaveCSS('display', 'none');
    const heights = [];
    const tops = [];
    for (let i = 0; i < 3; i++) {
        heights.push(await stage.evaluate(node => node.getBoundingClientRect().height));
        tops.push(await root.locator('.iwac-vis-timeline__axis').evaluate(node => node.getBoundingClientRect().top));
        await toolbar.getByRole('button', { name: 'Next event', exact: true }).click();
    }
    // Every event shares one cell: nothing below the stage moves.
    expect(new Set(heights).size).toBe(1);
    expect(new Set(tops).size).toBe(1);
    // A step from the toolbar keeps focus there; the picker lists every event.
    const picker = root.locator('.iwac-vis-timeline__menu-toggle');
    await expect(picker).toHaveAttribute('aria-expanded', 'false');
    await picker.click();
    await expect(picker).toHaveAttribute('aria-expanded', 'true');
    await expect(root.locator('[data-menu-event]')).toHaveCount(5);
    await expect(root.locator('[data-menu-event][aria-current="true"]')).toBeFocused();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(picker).toHaveAttribute('aria-expanded', 'false');
    await expect(picker).toBeFocused();
    await expect(root.locator('[data-event-id]:visible')).toHaveAttribute('data-event-id', 'later');
    await picker.click();
    await page.keyboard.press('Escape');
    await expect(picker).toHaveAttribute('aria-expanded', 'false');
    // Fullscreen: the browser may refuse it headless; the overlay is the same state.
    const full = root.getByRole('button', { name: 'Toggle fullscreen', exact: true });
    await full.click();
    await expect(full).toHaveAttribute('aria-pressed', 'true');
    await expect(root).toHaveClass(/iwac-vis-timeline--fullscreen/);
    await full.click();
    await expect(full).toHaveAttribute('aria-pressed', 'false');
    // Links that leave the exhibit open in a new tab and say so.
    const outgoing = root.locator('a[target="_blank"]');
    expect(await outgoing.count()).toBeGreaterThan(0);
    for (const link of await outgoing.all()) {
        await expect(link).toHaveAttribute('rel', /noopener/);
        await expect(link).toHaveAttribute('aria-describedby', 'block-1-new-tab');
    }
    await expect(root.locator('.iwac-vis-timeline__permalink svg.iwac-vis-icon').first()).toBeAttached();
    // The axis draws a card per dated event, headed by that event's headline;
    // a thumbnail that cannot load leaves a text card, never a broken image.
    const headlines = await root.locator('.iwac-vis-timeline__event:not(#block-1-intro) h3')
        .evaluateAll(nodes => nodes.map(node => node.textContent).sort());
    expect(await root.locator('.iwac-vis-timeline__marker-headline')
        .evaluateAll(nodes => nodes.map(node => node.textContent).sort())).toEqual(headlines);
    await expect(root.locator('.iwac-vis-timeline__marker img')).toHaveCount(0);
});

test('the toolbar copies the current event’s link; the permalink stays for the list view', async ({ page }) => {
    await page.addInitScript(() => {
        window.copied = [];
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: text => { window.copied.push(text); return Promise.resolve(); } },
        });
    });
    const root = await ready(page);
    const toolbar = root.locator('.iwac-vis-timeline__controls');
    await toolbar.getByRole('button', { name: 'Next event', exact: true }).click();
    // Beside fullscreen, and no longer at the end of the narrative's copy.
    // The event's link, the embed code (block-1 is embeddable) and fullscreen.
    await expect(root.locator('.iwac-vis-timeline__actions > button')).toHaveCount(3);
    await expect(root.locator('.iwac-vis-timeline__event.is-current .iwac-vis-timeline__permalink')).toBeHidden();
    await toolbar.getByRole('button', { name: 'Copy link to this event', exact: true }).click();
    const page_ = page.url().split('#')[0];
    expect(await page.evaluate(() => window.copied)).toEqual([`${page_}#timeline=history&slide=later&block=block-1`]);
    // The module's confirmation: a check for a moment, read out by the status region.
    await expect(toolbar.getByRole('button', { name: 'Link copied', exact: true })).toBeVisible();
    await expect(root.locator('[role="status"]')).toHaveText('Link copied');
    await expect(toolbar.getByRole('button', { name: 'Copy link to this event', exact: true })).toBeVisible({ timeout: 4000 });
    await root.getByRole('button', { name: 'All events', exact: true }).click();
    await expect(root.locator('.iwac-vis-timeline__permalink').first()).toBeVisible();
});

test('the copy-embed button sits in the toolbar, not at the block’s foot', async ({ page }) => {
    await page.addInitScript(() => {
        window.copied = [];
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: text => { window.copied.push(text); return Promise.resolve(); } },
        });
    });
    const root = await ready(page);
    const actions = root.locator('.iwac-vis-timeline__controls .iwac-vis-timeline__actions');
    const embed = actions.getByRole('button', { name: 'Copy embed code', exact: true });
    await expect(embed).toBeVisible();
    // Between the event's link and fullscreen.
    expect(await actions.locator('button').evaluateAll(buttons => buttons.map(b => b.getAttribute('aria-label'))))
        .toEqual(['Copy link to this event', 'Copy embed code', 'Toggle fullscreen']);
    await expect(root.locator('.iwac-vis-embed-whole')).toHaveCount(0);
    // A block that is not embeddable gets no button.
    await expect(page.locator('[data-instance="block-2"] .iwac-vis-embed-btn')).toHaveCount(0);
    await embed.click();
    const snippet = (await page.evaluate(() => window.copied))[0];
    expect(snippet).toContain('/s/iwac/iwac-embed/iwac-timeline?timeline=history');
    expect(snippet).toContain('title="A history in the sources, 1970–1990"');
});

test('the introduction shows the clippings the events cite, each a link to its event', async ({ page }) => {
    const root = await ready(page);
    const intro = root.locator('#block-1-intro');
    await expect(intro.getByRole('list', { name: 'Documents in this timeline' })).toBeVisible();
    const tiles = intro.locator('.iwac-vis-timeline__collage a');
    // The fixture has one image, so one tile; Catalog::collage() picks up to nine.
    await expect(tiles).toHaveCount(1);
    await expect(tiles.first()).toHaveAccessibleName('1970 – 1980 · An overlapping period');
    await tiles.first().click();
    await expect(root.locator('[data-event-id]:visible')).toHaveAttribute('data-event-id', 'range');
    await expect(page).toHaveURL(/#timeline=history&slide=range&block=block-1$/);
});

test('the source list follows the timeline in the theme’s masonry markup', async ({ page }) => {
    const root = await ready(page);
    const sources = root.getByRole('region', { name: 'Sources', exact: true });
    await expect(sources).toBeVisible();
    expect(await root.evaluate(node => Boolean(node.querySelector('.iwac-vis-timeline__axis')
        .compareDocumentPosition(node.querySelector('.iwac-vis-timeline__sources')) & Node.DOCUMENT_POSITION_FOLLOWING)))
        .toBe(true);
    const cards = sources.locator('.media-embed.layout-masonry > .item.resource');
    await expect(cards).toHaveCount(1);
    // The thumbnail repeats the title's link, so only the title is reachable.
    await expect(cards.getByRole('link')).toHaveCount(1);
    await expect(cards.getByRole('heading', { level: 3, name: 'Archival document' })).toBeVisible();
    await expect(cards.locator('.caption')).toHaveText('A. Reporter, Carrefour africain, March 14, 1970');
});

test('deep links distinguish repeated instances and respond to hash changes', async ({ page }) => {
    const first = await ready(page, '#timeline=history&slide=first&block=block-2');
    const second = page.locator('[data-instance="block-2"]');
    await expect(first.locator('[data-event-id]:visible')).toHaveAttribute('data-event-id', 'intro');
    await expect(second.locator('[data-event-id]:visible')).toHaveAttribute('data-event-id', 'first');
    await page.evaluate(() => { location.hash = 'timeline=history&slide=range&block=block-1'; });
    await expect(first.locator('[data-event-id]:visible')).toHaveAttribute('data-event-id', 'range');
    await expect(second.locator('[data-event-id]:visible')).toHaveAttribute('data-event-id', 'first');
    await first.locator('[data-timeline-marker="first"]').click();
    await page.keyboard.press('End');
    await expect(first.locator('[aria-current="step"]')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(first.locator('[data-event-id]:visible')).toHaveAttribute('data-event-id', 'intro');
    await expect(first.locator('.iwac-vis-timeline__events')).toBeFocused();
});

test('mobile targets, swipe, reduced motion and no horizontal page overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const root = await ready(page);
    const stage = root.locator('.iwac-vis-timeline__events');
    await stage.dispatchEvent('pointerdown', { pointerType: 'touch', clientX: 250, clientY: 100 });
    await stage.dispatchEvent('pointerup', { pointerType: 'touch', clientX: 100, clientY: 105 });
    await expect(root.locator('[data-event-id]:visible')).toHaveAttribute('data-event-id', 'later');
    const targets = await root.locator('button:visible, select:visible').evaluateAll(nodes => nodes.map(node => {
        const box = node.getBoundingClientRect(); return { w: box.width, h: box.height };
    }));
    expect(targets.every(box => box.w >= 44 && box.h >= 44)).toBe(true);
    // Both views stay on a single line beside the actions toggle.
    expect(await root.locator('.iwac-vis-timeline__view').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height)))
        .toEqual([44, 44]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await root.locator('[data-timeline-marker="later"]').evaluate(node => parseFloat(getComputedStyle(node).transitionDuration))).toBeLessThanOrEqual(0.001);
});

test('mobile actions are local to each timeline and keyboard dismissible', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async text => { window.copied = text; } },
    }));
    const root = await ready(page);
    await root.locator('.iwac-vis-timeline__controls').getByRole('button', { name: 'Next event' }).click();
    const toggle = root.getByRole('button', { name: 'More actions', exact: true });
    const panel = root.locator('.iwac-vis-timeline__actions');
    await expect(toggle).toBeVisible();
    await expect(toggle.locator('svg.iwac-vis-icon')).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-controls', await panel.getAttribute('id'));
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toBeHidden();
    await toggle.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(panel.locator('button:visible')).toHaveCount(3);
    await expect(page.locator('[data-instance="block-2"] .iwac-vis-timeline__actions')).toBeHidden();
    await page.keyboard.press('Tab');
    await expect(panel.locator('button:focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    await expect(panel).toBeHidden();
    await toggle.click();
    await panel.getByRole('button', { name: 'Copy link to this event' }).click();
    await expect(root.locator('[role="status"]')).toHaveText('Link copied');
    expect(await page.evaluate(() => window.copied)).toContain('#timeline=history&slide=later&block=block-1');
    await root.locator('.iwac-vis-timeline__menu-toggle').click();
    await expect(panel).toBeHidden();
    await expect(root.locator('.iwac-vis-timeline__menu-panel')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(toggle).toBeHidden();
    await expect(panel.locator('button:visible')).toHaveCount(3);
});

test('mobile fullscreen fallback keeps a way back when the embed action is unavailable', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => Object.defineProperty(document, 'fullscreenEnabled', { value: false }));
    await ready(page);
    const root = page.locator('[data-instance="block-2"]');
    const more = root.getByRole('button', { name: 'More actions', exact: true });
    await more.click();
    await expect(root.locator('.iwac-vis-timeline__actions button:visible')).toHaveCount(2);
    const full = root.locator('.iwac-vis-timeline__fullscreen');
    await full.click();
    await expect(full).toHaveAttribute('aria-pressed', 'true');
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await more.click();
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();
    await expect(full).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(full).toHaveAttribute('aria-pressed', 'false');
    await expect(more).toBeFocused();
});

test('French timeline fits two toolbar rows at 320px with labelled actions in dark mode', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.route('**/fixtures/timeline.html', async route => {
        const response = await route.fetch();
        const body = (await response.text()).replace('<html lang="en">', '<html lang="fr">')
            .replaceAll('.en.min.js', '.fr.min.js');
        await route.fulfill({ response, body });
    });
    const root = await ready(page);
    await switchTheme(page, root, 'dark');
    const toggle = root.getByRole('button', { name: 'Autres actions', exact: true });
    await expect(toggle).toBeVisible();
    const views = root.locator('.iwac-vis-timeline__views');
    expect(await views.evaluate(el => el.offsetTop)).toBe(await toggle.evaluate(el => el.parentElement.offsetTop));
    await toggle.click();
    const actions = root.locator('.iwac-vis-timeline__actions button:visible');
    await expect(actions).toHaveCount(3);
    for (const action of await actions.all()) {
        const box = await action.boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(320);
        expect(box.height).toBeGreaterThanOrEqual(44);
    }
    await expect(actions.first()).toHaveAccessibleName('Copier le lien vers cet événement');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('the mobile event picker uses the toolbar width and opens into available space', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 640 });
    await ready(page);
    const root = page.locator('[data-instance="block-2"]');
    const header = root.locator('.iwac-vis-timeline__header');
    await expect(header.getByRole('heading', { name: 'A history in the sources', exact: true })).toBeVisible();
    await expect(header.locator('.iwac-vis-timeline__period')).toHaveText('1970–1990');
    const toolbar = root.locator('.iwac-vis-timeline__controls');
    const picker = root.locator('.iwac-vis-timeline__menu-toggle');
    const panel = root.locator('.iwac-vis-timeline__menu-panel');
    const trigger = await picker.boundingBox();
    expect(trigger.width).toBeCloseTo((await toolbar.boundingBox()).width, 0);

    for (const placement of ['below', 'above']) {
        await picker.evaluate((element, position) => {
            const rect = element.getBoundingClientRect();
            window.scrollBy(0, position === 'below' ? rect.top - 24 : rect.bottom - innerHeight + 24);
        }, placement);
        await picker.click();
        await expect(panel).toHaveAttribute('data-placement', placement);
        const panelBox = await panel.boundingBox();
        expect(panelBox.y).toBeGreaterThanOrEqual(0);
        expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(640);
        await page.keyboard.press('End');
        await expect(panel.locator('button').last()).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(picker).toBeFocused();
    }
});

test('complete reading view and native links work with JavaScript disabled', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
    const page = await context.newPage();
    await page.route('https://example.org/**', route => route.abort());
    await page.goto(URL);
    const root = page.locator('[data-instance="block-1"]');
    await expect(root.locator('[data-event-id]:visible')).toHaveCount(5);
    await expect(root.locator('.iwac-vis-timeline__controls')).toHaveCount(0);
    await expect(root.locator('[data-event-link="first"]')).toHaveAttribute('href', '#block-1-first');
    await root.locator('[data-event-link="first"]').click();
    await expect(page).toHaveURL(/#block-1-first$/);
    await context.close();
});

for (const theme of ['light', 'dark']) {
    test(`timeline accessible in ${theme} mode, including ranges and failed media`, async ({ page }) => {
        const root = await ready(page, '#timeline=history&slide=range');
        await switchTheme(page, root, theme);
        await expect(root.locator('.iwac-vis-timeline__image-link')).toContainText('Archival page');
        const result = await new AxeBuilder({ page }).include('[data-instance="block-1"]')
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
        expect(result.violations).toEqual([]);
    });
}
