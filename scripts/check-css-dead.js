#!/usr/bin/env node
/**
 * Guard: a class this module's CSS styles must be a class something builds.
 *
 * WHY THIS EXISTS
 * ---------------
 * A rule for a class nobody writes is invisible: it costs bytes on every page
 * that loads the sheet, it survives every refactor because nothing references
 * it, and it misleads the next reader into thinking a component exists. The
 * 2026-09-05 audit (C4) found four — `.iwac-vis-scary-details-list`,
 * `.iwac-vis-article__body`, `.iwac-vis-entity__body`,
 * `.iwac-vis-sent-axis__verdict--differ` — left behind by three different
 * renames.
 *
 * THE HARD PART, AND HOW IT IS HANDLED
 * ------------------------------------
 * Sixteen other unmatched names are NOT dead: they are composed at runtime,
 * `'iwac-vis-table__cell--' + (col.render || 'text')` and friends, so the
 * full class never appears in any source. A detector that reported those
 * would be noise, and a detector tuned to silence them by lowering its
 * standards would report nothing.
 *
 * So COMPOSED_PREFIXES is an allowlist of the stems a template literal or a
 * concatenation actually builds, each with the file that builds it. A class
 * starting with one of those is assumed live. Adding a prefix is a deliberate
 * act with a reason attached; the alternative — a blanket "ignore anything
 * with a modifier" — would have hidden all four real findings. A stem must be
 * as narrow as the composition (the modifier separator included), and it must
 * itself appear in the source as a whole token — the string the concatenation
 * starts from — so a stem nothing builds any more fails the guard.
 *
 * WHAT COUNTS AS A USE (issue #44)
 * --------------------------------
 * Whole tokens only: `.iwac-vis-foo` is not used because `iwac-vis-foo-bar`
 * is. The sources are asset/js, view/ and src/ — not tests/, whose fixtures
 * and specs copy class names from the code they test and so made every class
 * they mentioned look alive.
 *
 * Usage: node scripts/check-css-dead.js
 */
'use strict';

const { readFileSync } = require('fs');
const { join, relative } = require('path');
const { walkFiles } = require('./lib/fs');
const { fail } = require('./lib/report');

const ROOT = join(__dirname, '..');
const CSS_DIR = join(ROOT, 'asset', 'css');
const SEARCH_DIRS = [
    join(ROOT, 'asset', 'js'),
    join(ROOT, 'view'),
    join(ROOT, 'src'),
];

/**
 * Class stems built by string concatenation or a template literal, so the
 * whole name is never written anywhere. Each entry names where.
 */
const COMPOSED_PREFIXES = [
    ['iwac-vis-table__cell--', 'shared/table.js — `--' + '${render}` and `--card-${role}`'],
    ['iwac-vis-table__header--', 'shared/table.js — `--${kindOf(col)}`'],
    ['iwac-vis-sent-axis__verdict--', 'visualizations/article.phtml — `--<?= $v[0] ?>` (agree / close / differ)'],
    ['iwac-vis-otd-clippings__plate--r', 'on-this-day/clippings.js — `--r${ratio}`'],
    ['iwac-vis-albani__strip-cell--', 'albani-sermons/vocabulary.js — `--${stripBin(rate)}`'],
    ['iwac-vis-albani__sig-word--', 'albani-sermons/keyness.js — `--${size step}`'],
];

const TOKEN = /iwac-vis-[A-Za-z0-9_-]+/g;

/** Every file under `dir`; a directory that does not exist yields none. */
function walk(dir) {
    return walkFiles(dir, { tolerant: true });
}

/** Every `.iwac-vis-…` class a stylesheet declares, with where. */
function declaredClasses() {
    const found = new Map();
    for (const file of walk(CSS_DIR)) {
        if (!file.endsWith('.css') || file.endsWith('.min.css')) continue;
        const src = readFileSync(file, 'utf8');
        const lines = src.split(/\r?\n/);
        lines.forEach((line, i) => {
            // Selector lines only — a class inside a comment or a value is not
            // a declaration.
            if (line.trim().startsWith('*') || line.trim().startsWith('/*')) return;
            for (const m of line.matchAll(/\.(iwac-vis-[A-Za-z0-9_-]+)/g)) {
                if (!found.has(m[1])) {
                    found.set(m[1], `${relative(ROOT, file).replace(/\\/g, '/')}:${i + 1}`);
                }
            }
        });
    }
    return found;
}

/** Everything the rest of the module says, as one haystack. */
function haystack() {
    let text = '';
    for (const dir of SEARCH_DIRS) {
        for (const file of walk(dir)) {
            // `.svelte`: a component's markup writes its classes like a template.
            if (/\.(js|svelte|phtml|php|json|html)$/.test(file) && !file.endsWith('.min.js')) {
                text += readFileSync(file, 'utf8') + '\n';
            }
        }
    }
    // The CSS itself does not count as a use — that is the whole question.
    return text;
}

/**
 * The declared classes nothing builds, and the composed stems nothing starts
 * from. `declared` maps class → where; a use is a whole token of `text`.
 */
function findDead(declared, text, prefixes) {
    const used = new Set(text.match(TOKEN) || []);
    const dead = [];
    for (const [cls, where] of declared) {
        if (used.has(cls)) continue;
        if (prefixes.some(([prefix]) => cls.startsWith(prefix))) continue;
        dead.push({ cls, where });
    }
    const staleStems = prefixes
        .filter(([prefix]) => !used.has(prefix))
        .map(([prefix, why]) => `${prefix}  (${why})`);
    return { dead, staleStems };
}

// Self-test: the loopholes issue #44 closed must stay closed, or the guard
// passes by construction.
{
    const seed = findDead(
        new Map([['iwac-vis-foo', 'seed'], ['iwac-vis-bar--x', 'seed']]),
        "el.className = 'iwac-vis-foo-bar'; c = 'iwac-vis-bar--' + kind;",
        [['iwac-vis-bar--', 'seed'], ['iwac-vis-gone-', 'seed']]
    );
    const names = seed.dead.map((d) => d.cls).join(', ');
    if (names !== 'iwac-vis-foo' || seed.staleStems.length !== 1) {
        fail('dead-CSS guard: self-test failed — the matcher cannot be trusted', [
            `dead: ${names || '(none)'} (expected iwac-vis-foo)`,
            `stale stems: ${seed.staleStems.length} (expected 1)`,
        ], '');
    }
}

const declared = declaredClasses();
const { dead, staleStems } = findDead(declared, haystack(), COMPOSED_PREFIXES);

if (staleStems.length) {
    fail(
        `dead-CSS guard: ${staleStems.length} COMPOSED_PREFIXES stem(s) nothing builds`,
        staleStems,
        '\n  No source writes these stems as a whole token any more. Remove the entry,'
        + '\n  or narrow it to the string the concatenation actually starts from.\n'
    );
}

if (dead.length) {
    fail(
        `dead-CSS guard: ${dead.length} class(es) styled but never built`,
        dead.map(({ cls, where }) => `.${cls}  (${where})`),
        '\n  Nothing in asset/js, view/ or src/ writes these class names (tests/ does not'
        + '\n  count: a fixture that copies a class does not make it live).'
        + '\n  Delete the rule, or — if the name is composed at runtime — add its'
        + '\n  stem to COMPOSED_PREFIXES in this file, with the file that builds it.\n'
    );
}

console.log(`✓ dead-CSS guard: ${declared.size} module classes, every one built somewhere`);
