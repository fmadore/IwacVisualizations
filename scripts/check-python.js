#!/usr/bin/env node
/**
 * ruff over the Python — the local half of the `Lint (PHP/Python)` workflow.
 *
 * Why this exists: `npm run lint` covered the JS/CSS side only, so a commit
 * touching a generator could pass everything runnable locally and still turn
 * CI red. That happened in v1.24.0 and again in v1.24.1 - two unused imports
 * in generate_keyness.py, exactly the class of thing this catches in a
 * second, found only after the push.
 *
 * WAS PYFLAKES, IS RUFF (Tier 8 / B2 (3)). Same standard: ruff.toml selects
 * `F` (ruff's pyflakes port) and `E9`, which is the previous gate rule for
 * rule - no file had to change to pass. What the swap buys is that ruff owns
 * its own file discovery, so the rule set, the exclusions and the
 * per-file-ignores live in a checked-in config both this script and CI read,
 * rather than in an argument list that has to be kept identical in two
 * places. The old invocation passed `scripts/` explicitly and had already
 * drifted once: it linted the generators and never `tests/python/`.
 *
 * The pyflakes fallback for venvs that predated the swap is gone (issue
 * #60): CI lints with ruff alone, so a second checker locally could only
 * pass what CI fails, and its pin in tests/python/requirements.txt was
 * installed in CI for nothing.
 *
 * Deliberately NON-FATAL when ruff is not installed. Wiring a hard Python
 * dependency into `npm run build` would break the JS-only workflow for anyone
 * without it, and a check nobody can run is worse than one that skips loudly.
 * CI installs ruff explicitly and enforces there, so a skip locally costs a
 * round trip at worst; a hard failure would cost every asset build.
 */
'use strict';

const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');

/** Candidate interpreters, most-specific first. */
function candidates() {
    const list = [];
    // `$PYTHON` first: on Windows a bare `python` can be the Store shim,
    // which exits 9009 rather than running anything, and a machine with
    // several interpreters may have the data stack in only one of them. This
    // used to hard-code one contributor's absolute install path — harmless
    // for them, meaningless for anyone else, and silently skipped rather
    // than reported.
    if (process.env.PYTHON) list.push(process.env.PYTHON);
    // A project virtualenv, if there is one — `scripts/README.md` tells
    // contributors to create exactly this.
    list.push(
        path.join(ROOT, '.venv', 'Scripts', 'python.exe'),   // Windows
        path.join(ROOT, '.venv', 'bin', 'python')            // POSIX
    );
    list.push('python3', 'python', 'py');
    return list;
}

/** Does `<exe> -m <mod> --version` work? */
function has(exe, mod) {
    const probe = spawnSync(exe, ['-m', mod, '--version'], { encoding: 'utf8' });
    return !probe.error && probe.status === 0;
}

function report(result, label, scope) {
    const out = `${result.stdout || ''}${result.stderr || ''}`.trim();
    if (result.status === 0) {
        console.log(`✓ ${label}: ${scope} clean`);
        return 0;
    }
    console.error(out || `${label} failed with no output`);
    console.error(
        `
✗ ${label}: see above. `
        + 'The same check runs in the Lint (PHP/Python) workflow.'
    );
    return 1;
}

function run() {
    // From the repo root, so ruff reads ruff.toml (rule set and file
    // discovery) and covers tests/python/ as well as the generators.
    for (const exe of candidates()) {
        if (!has(exe, 'ruff')) continue;
        return report(
            spawnSync(exe, ['-m', 'ruff', 'check', '.'], { encoding: 'utf8', cwd: ROOT }),
            'ruff', 'every Python file under ruff.toml'
        );
    }

    console.log(
        '• python lint SKIPPED: no interpreter with ruff found. '
        + 'Install it with `pip install ruff==0.16.10` to catch unused imports '
        + 'and undefined names before CI does.'
    );
    return 0;
}

process.exit(run());
