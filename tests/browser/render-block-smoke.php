<?php
/**
 * Regenerate the plan the block smoke test renders from:
 *
 *     php tests/browser/render-block-smoke.php > tests/browser/fixtures/block-smoke.json
 *
 * One entry per page block that renders through `_generic` (its registry
 * row's `shell`) and per declaration-only item dashboard: the wrapper class,
 * the stylesheets and the bundles, all read from `BlockRegistry`,
 * `Visualizations::DASHBOARDS` and `AssetPlan`, so the smoke test loads what
 * the site loads and a new block joins it without anybody listing it.
 * `tests/php/run.php` fails on a stale file.
 */
require_once __DIR__ . '/../../src/Site/AssetPlan.php';
require_once __DIR__ . '/../../src/Site/BlockRegistry.php';

use IwacVisualizations\Site\AssetPlan;
use IwacVisualizations\Site\BlockRegistry;
use IwacVisualizations\Site\ResourcePageBlockLayout\Visualizations;

if (!interface_exists('Omeka\Site\ResourcePageBlockLayout\ResourcePageBlockLayoutInterface')) {
    eval('namespace Omeka\Site\ResourcePageBlockLayout; interface ResourcePageBlockLayoutInterface {}');
}
require_once __DIR__ . '/../../src/Site/ResourcePageBlockLayout/Visualizations.php';

function blockSmokeEntry(array $shell): array
{
    $assets = $shell['assets'];
    $needs = $assets['needs'] ?? [];
    return [
        'blockClass' => $shell['blockClass'],
        'loadingClass' => trim('iwac-vis-loading ' . ($shell['loadingClass'] ?? '')),
        'css' => array_merge(
            empty($needs['maplibre']) ? [] : ['iwac-maplibre'],
            array_map(static fn (string $name): string => 'blocks/' . $name, (array) ($assets['blockCss'] ?? []))
        ),
        'echarts' => $needs['echarts'] ?? true,
        'maplibre' => !empty($needs['maplibre']),
        'd3' => !empty($needs['d3']),
        'scripts' => array_map([AssetPlan::class, 'bundlePath'], AssetPlan::bundles($needs, $assets['bundle'] ?? null)),
    ];
}

function blockSmokePlan(): string
{
    $plan = ['blocks' => [], 'dashboards' => []];
    foreach (BlockRegistry::BLOCKS as $slug => $row) {
        if (isset($row['shell'])) {
            $plan['blocks'][$slug] = blockSmokeEntry($row['shell']);
        }
    }
    foreach (Visualizations::DASHBOARDS as $name => $row) {
        $plan['dashboards'][$name] = blockSmokeEntry($row);
    }
    return json_encode($plan, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR) . "\n";
}

if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    echo blockSmokePlan();
}
