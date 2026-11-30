#!/usr/bin/env node
/**
 * Simplify the admin-boundary GeoJSON the browser draws — and check it in CI.
 *
 * WHY THIS EXISTS (issue #61)
 * ---------------------------
 * Spatial Exploration fetches one boundary file per country level, and those
 * files were the surveyed originals: Burkina Faso's prefectures alone were
 * 2.1 MB, several times the vertices of the whole countries file, at zooms
 * where most of them are sub-pixel. The browser now gets a simplified copy.
 *
 * Two copies, not one, because the Python generator does point-in-polygon on
 * these shapes (`generate_spatial_exploration.py`, country focus): a place
 * near a border must land in the same unit whatever the browser draws. So
 *
 *   scripts/geo/admin-boundaries/*.geojson     full resolution — Python reads
 *                                              these; export-ignored with the
 *                                              rest of scripts/
 *   asset/geo/admin-boundaries/*.geojson       simplified — what ships and what
 *                                              map.js fetches
 *
 * Simplification is mapshaper's, topology-aware: shared borders are one arc,
 * simplified once, so neighbouring units never gap or overlap. `keep-shapes`
 * keeps every unit (a small prefecture must not vanish: its count would have
 * nowhere to draw). The feature list and properties are untouched — counts
 * are keyed by `properties.name`, and `--check` asserts the copies agree.
 *
 *   node scripts/build-geo.js            # rewrite the simplified copies
 *   node scripts/build-geo.js --check    # fail if a copy is missing or stale
 */
'use strict';

const { readdirSync, readFileSync, writeFileSync, existsSync } = require('fs');
const { join } = require('path');
const mapshaper = require('mapshaper');
const { printFailure } = require('./lib/report');

const ROOT = join(__dirname, '..');
const SOURCE = join(ROOT, 'scripts', 'geo', 'admin-boundaries');
const TARGET = join(ROOT, 'asset', 'geo', 'admin-boundaries');

/*  Visvalingam with a fixed tolerance in metres, not a percentage, so every
 *  file comes out at the same on-screen fidelity whatever its source density.
 *  At the country view (zoom 6–7, ~1 km a pixel) the tolerance is far below a
 *  pixel; zoomed in to a prefecture it is still a few pixels at most.
 *  Precision 0.0001° (~11 m) is what the sources already carried. */
const COMMANDS = '-simplify interval=150 keep-shapes -o format=geojson precision=0.0001';

async function simplify(name) {
    const input = readFileSync(join(SOURCE, name), 'utf8');
    const out = await mapshaper.applyCommands(`-i ${name} ${COMMANDS} ${name}`, { [name]: input });
    return String(out[name]).trimEnd() + '\n';
}

function names(geojson) {
    return JSON.parse(geojson).features.map((f) => (f.properties || {}).name);
}

async function main() {
    const check = process.argv.includes('--check');
    const sources = readdirSync(SOURCE).filter((f) => f.endsWith('.geojson')).sort();
    const shipped = existsSync(TARGET)
        ? readdirSync(TARGET).filter((f) => f.endsWith('.geojson')).sort()
        : [];
    const problems = [];

    for (const extra of shipped.filter((f) => !sources.includes(f))) {
        problems.push(`asset/geo/admin-boundaries/${extra}: no full-resolution source in scripts/geo/admin-boundaries/`);
    }

    let before = 0;
    let after = 0;
    for (const name of sources) {
        const source = readFileSync(join(SOURCE, name), 'utf8');
        const simplified = await simplify(name);
        const sourceNames = JSON.stringify(names(source));
        if (JSON.stringify(names(simplified)) !== sourceNames) {
            problems.push(`${name}: simplification changed the feature list or its names`);
            continue;
        }
        before += Buffer.byteLength(source);
        after += Buffer.byteLength(simplified);
        const target = join(TARGET, name);
        if (check) {
            if (!existsSync(target)) {
                problems.push(`asset/geo/admin-boundaries/${name}: missing`);
            } else if (readFileSync(target, 'utf8') !== simplified) {
                problems.push(`asset/geo/admin-boundaries/${name}: stale (the source or the settings changed)`);
            }
        } else {
            writeFileSync(target, simplified);
            const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
            console.log(`  ${name.padEnd(36)} ${kb(Buffer.byteLength(source)).padStart(8)} -> ${kb(Buffer.byteLength(simplified)).padStart(7)}`);
        }
    }

    if (problems.length) {
        printFailure(`geo guard: ${problems.length} problem(s)`, problems,
            '\nRegenerate the browser copies with: npm run build:geo\n');
        process.exit(1);
    }
    const mb = (n) => (n / 1048576).toFixed(2);
    console.log(check
        ? `✓ geo guard: ${sources.length} boundary files, every browser copy is the simplified source`
        : `✓ geo build: ${sources.length} files, ${mb(before)} MB -> ${mb(after)} MB`);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
