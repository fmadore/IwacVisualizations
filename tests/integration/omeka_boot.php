<?php
declare(strict_types=1);

use IwacVisualizations\Site\BlockRegistry;
use Laminas\Http\PhpEnvironment\Request;
use Laminas\Http\Response;
use Laminas\Mvc\MvcEvent;
use Laminas\Router\Http\RouteMatch;
use Omeka\Module\Manager as OmekaModuleManager;

$omekaPath = rtrim((string) getenv('OMEKA_PATH'), '/\\');
if ($omekaPath === '' || !is_file($omekaPath . '/bootstrap.php')) {
    fwrite(STDERR, "OMEKA_PATH must point to an extracted Omeka S distribution.\n");
    exit(2);
}

$expectedOmekaVersion = trim((string) getenv('EXPECTED_OMEKA_VERSION'));
$expectedPhpSeries = trim((string) getenv('EXPECTED_PHP_SERIES'));
if ($expectedOmekaVersion === '' || !preg_match('/^\d+\.\d+\.\d+$/', $expectedOmekaVersion)) {
    fwrite(STDERR, "EXPECTED_OMEKA_VERSION must be an exact semantic version.\n");
    exit(2);
}
if ($expectedPhpSeries === '' || !preg_match('/^\d+\.\d+$/', $expectedPhpSeries)) {
    fwrite(STDERR, "EXPECTED_PHP_SERIES must be a major.minor version.\n");
    exit(2);
}

// A warning or a deprecation the module raises fails the run, not just prints.
require dirname(__DIR__) . '/lib/strict-errors.php';
require $omekaPath . '/bootstrap.php';
$config = require $omekaPath . '/application/config/application.config.php';
$application = \Omeka\Mvc\Application::init($config);
$services = $application->getServiceManager();

$failures = [];
$checks = 0;
function checkIntegration(bool $condition, string $message): void
{
    global $failures, $checks;
    $checks++;
    if (!$condition) {
        $failures[] = $message;
    }
}

$actualPhpSeries = PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION;
checkIntegration(
    $actualPhpSeries === $expectedPhpSeries,
    "CI booted PHP {$actualPhpSeries}; expected {$expectedPhpSeries}"
);
checkIntegration(
    \Omeka\Module::VERSION === $expectedOmekaVersion,
    sprintf(
        'CI booted Omeka S %s; expected %s',
        \Omeka\Module::VERSION,
        $expectedOmekaVersion
    )
);

$moduleManager = $services->get('Omeka\\ModuleManager');
$registered = $moduleManager->getModule('IwacVisualizations');
checkIntegration(
    $registered->getState() === OmekaModuleManager::STATE_ACTIVE,
    'IwacVisualizations was not loaded as an installed active module'
);
checkIntegration(
    $registered->getIni('version') === $registered->getDb('version'),
    'module.ini and installed database versions disagree'
);
checkIntegration(
    $services->get('ModuleManager')->getModule('IwacVisualizations') instanceof \IwacVisualizations\Module,
    'Laminas did not instantiate the module class'
);

$blockLayouts = $services->get('Omeka\\BlockLayoutManager');
// Blocks that deliberately get no bare legacy alias — mirrors $noLegacyAlias
// in config/module.config.php. `timeline` shipped after the move to `iwac-`
// names (no stored layout carries it), and Omeka's own Timeline module
// registers a `timeline` block an alias would shadow. For these, what must
// hold is that this module never claims the bare name.
$noLegacyAlias = ['timeline'];
$blockLayoutConfig = $services->get('Config')['block_layouts'] ?? [];
foreach (BlockRegistry::BLOCKS as $slug => $definition) {
    $name = $definition['invokable'];
    $expectedClass = $definition['class'];
    checkIntegration($blockLayouts->has('iwac-' . $name), "prefixed page-block service missing: {$name}");
    if ($blockLayouts->has('iwac-' . $name)) {
        checkIntegration($blockLayouts->get('iwac-' . $name) instanceof $expectedClass,
            "prefixed service resolves the wrong class: {$name}");
    }
    if (in_array($name, $noLegacyAlias, true)) {
        checkIntegration(
            !isset($blockLayoutConfig['aliases'][$name]) && !isset($blockLayoutConfig['invokables'][$name]),
            "the module must not register the bare `{$name}` block name (it would shadow Omeka's Timeline module)"
        );
        continue;
    }
    checkIntegration($blockLayouts->has($name), "page-block service missing: {$name}");
    if ($blockLayouts->has($name)) {
        checkIntegration(
            $blockLayouts->get($name) instanceof $expectedClass,
            "page-block service resolves the wrong class: {$name}"
        );
    }
}

$resourceLayouts = $services->get('Omeka\\ResourcePageBlockLayoutManager');
checkIntegration($resourceLayouts->has('visualizations'), 'resource visualizations service missing');
checkIntegration($resourceLayouts->has('itemSetDashboard'), 'item-set dashboard service missing');
checkIntegration(get_class($resourceLayouts->get('visualizations')) === get_class($resourceLayouts->get('iwac-visualizations')),
    'legacy resource alias resolves a different class');

$controllers = $services->get('ControllerManager');
checkIntegration(
    $controllers->has('IwacVisualizations\\Controller\\Site\\Embed'),
    'embed controller service missing'
);
checkIntegration(
    $controllers->has('IwacVisualizations\\Controller\\Admin\\Data'),
    'admin data controller service missing'
);

$router = $services->get('Router');
$routeCases = [
    '/s/test/iwac-embed/collection-overview/panel-0' => 'site/iwac-embed/block/panel',
    '/admin/iwac-visualizations/sync' => 'admin/iwac-visualizations/sync',
];
foreach ($routeCases as $path => $expectedName) {
    $request = new Request();
    $request->setUri('https://example.test' . $path);
    $match = $router->match($request);
    checkIntegration($match !== null, "route did not match: {$path}");
    if ($match) {
        checkIntegration($match->getMatchedRouteName() === $expectedName, "wrong route name: {$path}");
    }
}

$renderer = $services->get('ViewRenderer');
// Both shapes of block template: the registry-shell blocks' shared
// `_generic`, and the one block that keeps its own.
foreach (['collection-overview', 'on-this-day'] as $templateSlug) {
    $templatePartial = BlockRegistry::partialFor($templateSlug);
    $resolved = $renderer->resolver()->resolve($templatePartial, $renderer);
    checkIntegration(
        is_string($resolved) && is_file($resolved),
        "module page-block template {$templatePartial} did not resolve"
    );
}

// Hydrate the site/page/block rows seeded by CI through Omeka's real API and
// render the registered layout. This reaches beyond service resolution into
// Doctrine mapping, representations, view helpers, nested module partials and
// the final HTML contract on every supported matrix target.
$api = $services->get('Omeka\\ApiManager');
$site = $api->read('sites', 1)->getContent();
$page = $api->read('site_pages', 1)->getContent();
$seededBlocks = $page->blocks();
checkIntegration(count($seededBlocks) === 1, 'seeded page did not hydrate exactly one block');
if (count($seededBlocks) === 1) {
    $seededBlock = $seededBlocks[0];
    checkIntegration(
        $seededBlock->layout() === 'collectionOverview',
        'seeded page block hydrated with the wrong layout'
    );
    $services->get('ViewHelperManager')->get('currentSite')->setSite($site);
    $renderedBlock = $blockLayouts->get('collectionOverview')->render($renderer, $seededBlock);
    $decodedBlock = html_entity_decode($renderedBlock, ENT_QUOTES | ENT_HTML5, 'UTF-8');
    checkIntegration(
        preg_match('~<script type="application/json" class="iwac-vis-lazy-manifest">(.*?)</script>~s', $renderedBlock, $manifestMatch) === 1,
        'seeded overview did not emit its lazy-loader manifest'
    );
    $manifestPayload = json_decode($manifestMatch[1] ?? '', true);
    checkIntegration(
        !empty($manifestPayload['scripts']) && !empty($manifestPayload['mjs']),
        'seeded overview is missing its chart scripts or MapLibre import'
    );
    checkIntegration(
        strpos($decodedBlock, 'class="iwac-vis-block iwac-vis-overview"') !== false,
        'seeded collection overview did not render its module wrapper: '
            . substr(preg_replace('/\s+/', ' ', $renderedBlock), 0, 240)
    );
    checkIntegration(
        strpos($renderedBlock, 'data-embed-slug="collection-overview"') !== false,
        'seeded collection overview did not render its embed contract'
    );
    // Item links and embed URLs are built from the router's site root.
    checkIntegration(
        substr(rtrim((string) $site->siteUrl(), '/'), -7) === '/s/test'
            && strpos($decodedBlock, 'data-site-base="' . rtrim((string) $site->siteUrl(), '/') . '"') !== false
            && strpos($decodedBlock, 'data-embed-base="' . rtrim((string) $site->siteUrl(), '/') . '"') !== false,
        'seeded collection overview did not print the router-built site root'
    );
    $settings = $services->get('Omeka\\Settings');
    $previousSync = $settings->get('iwacvis_last_sync');
    try {
        $generation = str_repeat('a', 64);
        $settings->set('iwacvis_last_sync', ['generation' => $generation, 'time' => '2026-09-10T00:00:00Z']);
        $snapshotBlock = $blockLayouts->get('iwac-collectionOverview')->render($renderer, $seededBlock);
        $decodedSnapshot = html_entity_decode($snapshotBlock, ENT_QUOTES | ENT_HTML5, 'UTF-8');
        checkIntegration(strpos($decodedSnapshot, 'data-generation="generations/' . $generation . '"') !== false,
            'active generation did not reach the rendered block');
    } finally {
        $settings->set('iwacvis_last_sync', $previousSync);
    }
}

// ---------------------------------------------------------------------------
// EmbedController::blockAction across its parameter matrix (Tier 8 / B3 (4)).
//
// Every branch in that method reads a request the module does not control:
// a route `:block` that may be anything a URL can carry, an optional
// `:panel`, and two query parameters. Three of those four are validated,
// and until now nothing exercised the validation - the suite proved the
// controller service RESOLVED and that one route MATCHED, which is a
// different claim.
//
// It runs here rather than in tests/php/run.php on purpose: `params()`,
// `layout()` and `getResponse()` are real Laminas plugins reading a real
// MvcEvent, and stubbing them would only test the stubs. The slug list
// comes from BlockRegistry so it cannot drift from the whitelist.
$embedController = $controllers->get('IwacVisualizations\Controller\Site\Embed');

/**
 * Dispatch blockAction the way Omeka does, and report what came back: the
 * status code, the view template, and the layout variables the embed
 * layout renders from.
 *
 * `dispatch()` and not a direct `blockAction()` call, because the request
 * and the response the controller reads are its OWN properties - set only
 * by dispatch - not the ones on the event. Calling the action directly
 * would hand it a blank request, and every ?theme assertion
 * below would pass by reading nothing. A fresh Response per call keeps a
 * 404 from one case leaking into the next.
 */
// Resolved once, outside the closure: Omeka's shared controller-plugin manager
// registers `translate` (core config, 4.0+); the per-dispatch manager below
// does not.
$translatePlugin = $services->get('ControllerPluginManager')->get('translate');
// Likewise `viewHelpers()`, through which a configured block (a preset, a
// timeline) turns its URL's choice into template variables. Stateless: it
// hands back the shared view-helper manager.
$viewHelpersPlugin = $services->get('ControllerPluginManager')->get('viewHelpers');
$dispatchEmbed = function (array $routeParams, array $queryParams) use ($embedController, $translatePlugin, $viewHelpersPlugin) {
    $request = new Request();
    $request->setQuery(new \Laminas\Stdlib\Parameters($queryParams));
    $response = new Response();

    $event = new MvcEvent();
    // `action` is what onDispatch() reads to pick the method.
    $event->setRouteMatch(new RouteMatch($routeParams + ['action' => 'block']));
    // The layout plugin refuses to work without one, which is also how the
    // real dispatch supplies it.
    $event->setViewModel(new \Laminas\View\Model\ViewModel());
    $embedController->setEvent($event);

    // A FRESH plugin manager per dispatch. `Layout` caches the first event
    // it is asked for and never looks again (`Plugin\Layout::getEvent()`),
    // and the application's ControllerPluginManager is shared - so reusing
    // it would write every later dispatch's layout variables onto the FIRST
    // dispatch's view model, and every ?theme assertion here
    // would read null and look like a controller bug. `blockAction` needs
    // `layout()` and `params()`, which a bare PluginManager registers itself,
    // and `translate()` for the tab title (1.76.0), which only Omeka's own
    // manager registers — so that one plugin is borrowed from the shared
    // manager. It is stateless (a translator wrapper), unlike `Layout`.
    $embedPlugins = new \Laminas\Mvc\Controller\PluginManager(new \Laminas\ServiceManager\ServiceManager());
    $embedPlugins->setService('translate', $translatePlugin);
    $embedPlugins->setService('viewHelpers', $viewHelpersPlugin);
    $embedController->setPluginManager($embedPlugins);

    $view = $embedController->dispatch($request, $response);
    return [
        'status'    => $response->getStatusCode(),
        'template'  => $view->getTemplate(),
        'slug'      => $view->getVariable('slug'),
        'variables' => $view->getVariable('variables'),
        'layout'   => $event->getViewModel()->getVariables(),
        'headers'  => $response->getHeaders(),
    ];
};

// The plain case is a block that needs nothing in its URL. The configured
// ones (a preset, a timeline) 404 without their choice - section 6 - so the
// registry's first row, the timeline since 1.97.0, cannot stand in for it.
$firstEmbeddable = null;
foreach (array_keys(BlockRegistry::embeddable()) as $slug) {
    if (BlockRegistry::embedParam($slug) === null) {
        $firstEmbeddable = $slug;
        break;
    }
}
checkIntegration(is_string($firstEmbeddable) && $firstEmbeddable !== '', 'no embeddable block to dispatch');

// 1. A whitelisted slug, no panel, no query: the plain case.
$got = $dispatchEmbed(['block' => $firstEmbeddable], []);
checkIntegration($got['status'] === 200, 'a whitelisted embed did not return 200');
checkIntegration(
    $got['template'] === 'iwac-visualizations/embed/block',
    'a whitelisted embed rendered the wrong template: ' . $got['template']
);
checkIntegration($got['slug'] === $firstEmbeddable, 'the embed view did not receive its slug');
checkIntegration(
    ($got['layout']['embedPanel'] ?? null) === '',
    'a whole-block embed was given a panel'
);
checkIntegration(
    ($got['layout']['embedTheme'] ?? null) === '',
    'no ?theme still set a colour mode'
);
checkIntegration(
    strpos((string) $got['headers']->get('Cache-Control')->getFieldValue(), 'max-age=300') !== false,
    'an embed response was not marked cacheable'
);

// 2. Every slug NOT on the whitelist must 404 and choose the not-found
// template - including the traversal attempts, since this same map is the
// directory guard for `common/block-layout/<slug>`.
//
// These go through blockAction() DIRECTLY rather than through dispatch().
// Once the action sets a 404 status, Laminas' own dispatch listeners replace
// the result with the framework's `error/404` model before dispatch()
// returns - which is the right thing to happen in production, and means the
// returned template says nothing about what the module decided. Calling the
// action is what tests the module's decision; the status assertion below
// still covers the outcome. A fresh controller per call because the response
// is a controller property and a 404 would otherwise leak into the next one.
$rejectedSlugs = [
    '',
    'not-a-block',
    'collection-overview/../../../etc/passwd',
    '../config/database.ini',
    'COLLECTION-OVERVIEW',
    'collection_overview',
];
foreach ($rejectedSlugs as $slug) {
    $rejectController = $controllers->get('IwacVisualizations\Controller\Site\Embed');
    $rejectEvent = new MvcEvent();
    $rejectEvent->setRouteMatch(new RouteMatch(['block' => $slug, 'action' => 'block']));
    $rejectEvent->setViewModel(new \Laminas\View\Model\ViewModel());
    $rejectController->setEvent($rejectEvent);
    $rejectView = $rejectController->blockAction();

    checkIntegration(
        $rejectController->getResponse()->getStatusCode() === 404,
        "embed slug '{$slug}' did not 404"
    );
    checkIntegration(
        $rejectView->getTemplate() === 'iwac-visualizations/embed/not-found',
        "embed slug '{$slug}' chose '" . var_export($rejectView->getTemplate(), true)
            . "', not the not-found template"
    );
    checkIntegration(
        $rejectView->terminate(),
        "embed slug '{$slug}' did not mark its not-found view terminal"
    );
}

// 3. ?theme: only the two known modes survive; anything else falls back to
// the empty string, which the layout renders as light.
$themeCases = [
    'dark' => 'dark',
    'light' => 'light',
    'DARK' => 'dark',      // lowercased before the comparison
    'Light' => 'light',
    'sepia' => '',
    '1' => '',
    'dark; --x: url(javascript:1)' => '',
    '' => '',
];
foreach ($themeCases as $given => $expected) {
    $got = $dispatchEmbed(['block' => $firstEmbeddable], ['theme' => $given]);
    checkIntegration(
        ($got['layout']['embedTheme'] ?? null) === $expected,
        "?theme={$given} became '" . ($got['layout']['embedTheme'] ?? 'NULL') . "', expected '{$expected}'"
    );
}

// 4. ?primary is not read: an embed takes its colours from the site's theme
// settings only (theme issue #27). Not even a valid hex reaches the layout.
foreach (['ce4115', '#abc', '</style><script>alert(1)</script>'] as $given) {
    $got = $dispatchEmbed(['block' => $firstEmbeddable], ['primary' => $given]);
    checkIntegration(
        ($got['layout']['embedPrimary'] ?? null) === null,
        "?primary={$given} still reached the layout"
    );
}

// 5. :panel is opaque - embed.js enumerates the names client-side and the
// route constraint is the only validation - but it must reach the layout
// and the title unchanged, and an absent one must stay empty.
$got = $dispatchEmbed(['block' => $firstEmbeddable, 'panel' => 'panel-3'], []);
checkIntegration(
    ($got['layout']['embedPanel'] ?? null) === 'panel-3',
    'the :panel segment did not reach the layout'
);
checkIntegration(
    strpos((string) ($got['layout']['embedTitle'] ?? ''), 'panel-3') !== false,
    'the panel name did not reach the embed title'
);
checkIntegration(
    $got['slug'] === $firstEmbeddable,
    'a single-panel embed changed the block slug'
);

// 6. The whitelist and the registry are the same list, in both directions -
// this is the guard that stopped v1.21 from shipping a 500ing embed.
foreach (array_keys(BlockRegistry::embeddable()) as $slug) {
    $param = BlockRegistry::embedParam($slug);
    $got = $dispatchEmbed(['block' => $slug], []);
    if ($param === null) {
        checkIntegration($got['status'] === 200, "registry block '{$slug}' is not dispatchable as an embed");
    } else {
        // A configured block renders the choice its URL names and nothing
        // else: no default preset, no first timeline.
        checkIntegration($got['status'] === 404, "configured block '{$slug}' rendered without its ?{$param}=");
    }
    // The partial the embed view will actually reach for. Since H5 that is
    // `_generic` for the twenty blocks whose registry row declares a shell,
    // and a per-slug template for the one that does more than declare -
    // `BlockRegistry::partialFor()`, the rule embed/block.phtml and the block
    // layouts both call, asserted here because a block that resolves to
    // nothing 500s every embed of it (v1.21).
    $partial = BlockRegistry::partialFor($slug);
    $resolvedPartial = $renderer->resolver()->resolve($partial, $renderer);
    checkIntegration(
        is_string($resolvedPartial) && is_file($resolvedPartial),
        "embeddable block '{$slug}' has no {$partial} template"
    );
}

// The pipeline with its preset: 200, the preset's words handed to the
// template, and the preset named in the frame's title. A preset that does
// not exist is a 404, not the default diagram.
$got = $dispatchEmbed(['block' => 'pipeline-explainer'], ['preset' => 'ocr']);
checkIntegration($got['status'] === 200, 'the pipeline embed with ?preset=ocr did not return 200');
checkIntegration(
    (($got['variables'] ?? [])['content']['preset'] ?? null) === 'ocr',
    'the pipeline embed did not hand its template the requested preset'
);
checkIntegration(
    strpos((string) ($got['layout']['embedTitle'] ?? ''), ' — ') !== false,
    'the pipeline embed title does not name its preset'
);
$got = $dispatchEmbed(['block' => 'pipeline-explainer'], ['preset' => 'no-such-preset']);
checkIntegration($got['status'] === 404, 'a pipeline embed naming an unknown preset did not 404');

// 7. The snippet gallery: indexAction, dispatched and RENDERED. It was the
// one action nothing exercised, and the one that broke - after the bundling
// commit its helper script was a 404, `IWACVis.embed` never existed, and the
// page rendered no snippets for months with no error anywhere. So beyond the
// controller's decisions, every script the rendered page enqueues must be a
// file the module ships, and none of it may be inline.
$galleryController = $controllers->get('IwacVisualizations\Controller\Site\Embed');
$galleryPlugins = new \Laminas\Mvc\Controller\PluginManager(new \Laminas\ServiceManager\ServiceManager());
$galleryCurrentSite = new \Omeka\Mvc\Controller\Plugin\CurrentSite();
$galleryCurrentSite->setSite($site);
$galleryPlugins->setService('currentSite', $galleryCurrentSite);
// A configured block is listed once per choice, which it is asked for
// through the view helpers.
$galleryPlugins->setService('viewHelpers', $viewHelpersPlugin);
$galleryController->setPluginManager($galleryPlugins);
// What Omeka's MvcListeners do for every /s/<site>/ route before the
// controller runs: point the site-settings service at the site, so the
// gallery's siteSetting('locale') can pick the page's shared-core variant.
$services->get('Omeka\Settings\Site')->setTargetId($site->id());
$services->get('ViewHelperManager')->get('currentSite')->setSite($site);
$galleryEvent = new MvcEvent();
$galleryEvent->setRouteMatch(new RouteMatch(['action' => 'index']));
$galleryEvent->setViewModel(new \Laminas\View\Model\ViewModel());
$galleryController->setEvent($galleryEvent);
$galleryResponse = new Response();
$galleryView = $galleryController->dispatch(new Request(), $galleryResponse);
checkIntegration($galleryResponse->getStatusCode() === 200, 'the embed gallery did not return 200');
checkIntegration(
    $galleryView->getTemplate() === 'iwac-visualizations/embed/index',
    'the embed gallery rendered the wrong template: ' . var_export($galleryView->getTemplate(), true)
);
// One card per zero-configuration block, and one per choice of a configured
// block: each Pipeline Explainer preset, each synced timeline (none here,
// unless the fixture site has a data generation with timelines).
$galleryCards = array_map(
    static fn (array $card): string => $card['slug'] . ($card['query'] ? '?' . http_build_query($card['query']) : ''),
    (array) $galleryView->getVariable('cards')
);
$expectedCards = [];
foreach (array_keys(BlockRegistry::embeddable()) as $slug) {
    $param = BlockRegistry::embedParam($slug);
    if ($param === null) {
        $expectedCards[] = $slug;
        continue;
    }
    $class = BlockRegistry::get($slug)['class'];
    foreach (array_keys($class::embedVariants($services->get('ViewHelperManager'))) as $value) {
        $expectedCards[] = $slug . '?' . http_build_query([$param => $value]);
    }
}
checkIntegration(
    $galleryCards === $expectedCards,
    'the embed gallery does not list exactly the embeddable blocks and their choices: ' . json_encode($galleryCards)
);
checkIntegration(
    in_array('pipeline-explainer?preset=ocr', $galleryCards, true),
    'the embed gallery lost the Pipeline Explainer presets'
);
checkIntegration($galleryView->getVariable('siteSlug') === $site->slug(), 'the embed gallery lost its site slug');
checkIntegration(
    ($galleryEvent->getViewModel()->getVariable('isGallery')) === true,
    'the embed gallery did not mark its layout as the gallery'
);
checkIntegration(
    strpos((string) $galleryResponse->getHeaders()->get('Cache-Control')->getFieldValue(), 'max-age=300') !== false,
    'the embed gallery was not marked cacheable'
);
try {
    $galleryHtml = html_entity_decode($renderer->render($galleryView), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    checkIntegration(strpos($galleryHtml, '<script') === false,
        'the embed gallery emits inline script, which a `script-src \'self\'` policy refuses');
    checkIntegration(strpos($galleryHtml, 'data-label-copy=') !== false,
        'the embed gallery lost the translated labels its script reads');
    foreach (array_unique(array_column((array) $galleryView->getVariable('cards'), 'slug')) as $slug) {
        checkIntegration(strpos($galleryHtml, 'data-slug="' . $slug . '"') !== false,
            "the embed gallery has no card for '{$slug}'");
    }
    checkIntegration(strpos($galleryHtml, 'data-query="preset=ocr"') !== false,
        'the embed gallery cards do not carry their configured choice');
    // The cards' site root is the one Omeka's router assembles for the site
    // (IWAC-SEO#8 may replace that route), not a hand-built `/s/<slug>`.
    checkIntegration(strpos($galleryHtml, 'data-site-base="' . rtrim((string) $site->siteUrl(), '/') . '"') !== false,
        'the embed gallery cards do not carry the router-built site root');
    // Attribute values are entity-escaped (`/` as `&#x2F;`); compare decoded.
    $galleryScripts = html_entity_decode(
        (string) $renderer->plugin('headScript')->toString(),
        ENT_QUOTES | ENT_HTML5,
        'UTF-8'
    );
    // shared-core is built per locale; the fixture site's locale is en_US.
    foreach (['js/dist/shared-core.en.min.js', 'js/dist/shared-embed-gallery.min.js'] as $needed) {
        checkIntegration(strpos($galleryScripts, $needed) !== false, "the embed gallery does not load {$needed}");
    }
    preg_match_all('~/modules/IwacVisualizations/asset/([^"?\s]+)~', $galleryScripts, $galleryAssets);
    foreach (array_unique($galleryAssets[1]) as $assetPath) {
        checkIntegration(
            is_file(dirname(__DIR__, 2) . '/asset/' . $assetPath),
            "a page enqueues asset/{$assetPath}, which the module does not ship"
        );
    }
} catch (\Throwable $e) {
    checkIntegration(false, 'the embed gallery failed to render: ' . $e->getMessage());
}

// Exercise the real Laminas response headers around the embed framing policy.
$response = new Response();
$response->getHeaders()->addHeaderLine('X-Frame-Options', 'SAMEORIGIN');
$response->getHeaders()->addHeaderLine('X-Frame-Options', 'DENY');
$response->getHeaders()->addHeaderLine(
    'Content-Security-Policy',
    "default-src 'self'; frame-ancestors 'self'; img-src data:"
);
$response->getHeaders()->addHeaderLine(
    'Content-Security-Policy',
    "script-src 'self'"
);
$routeMatch = new RouteMatch([]);
$routeMatch->setMatchedRouteName('site/iwac-embed/block');
$event = new MvcEvent();
$event->setRouteMatch($routeMatch);
$event->setResponse($response);
(new \IwacVisualizations\Module())->relaxEmbedFraming($event);
checkIntegration(!$response->getHeaders()->has('X-Frame-Options'), 'embed response retained X-Frame-Options');
$cspValues = [];
foreach ($response->getHeaders() as $header) {
    if (strcasecmp($header->getFieldName(), 'Content-Security-Policy') === 0) {
        // Older Laminas HTTP releases append a final semicolon while parsing a
        // generic CSP header. Normalize that syntactic difference only.
        $cspValues[] = rtrim(trim($header->getFieldValue()), ';');
    }
}
checkIntegration(
    $cspValues === [
        "default-src 'self'; frame-ancestors *; img-src data:",
        "script-src 'self'; frame-ancestors *",
    ],
    'embed response did not preserve and relax its existing CSP: '
        . json_encode($cspValues)
);

// ---------------------------------------------------------------------------
// Stale-sync recovery, against the real job table.
//
// When the admin ticks "retry an interrupted sync" and no worker holds the
// data lock, the controller dispatches a new job - and must also close the
// dead one. It used to leave it `in_progress` / `stopping`, so
// `findRunningSync()` returned it forever: every later pull needed the
// recovery box again and the admin page reported a sync that never ended.
// The decision table itself is pure and covered in tests/php/run.php; this
// covers the write - through the controller the factory builds, so the
// entity manager injection is part of what is tested.
$entityManager = $services->get('Omeka\\EntityManager');
$dataController = $controllers->get('IwacVisualizations\\Controller\\Admin\\Data');
$retire = new ReflectionMethod($dataController, 'retireStaleSync');
$staleJobs = [];
$makeJob = function (string $status) use ($entityManager, &$staleJobs): int {
    $job = new \Omeka\Entity\Job();
    $job->setClass(\IwacVisualizations\Job\SyncData::class);
    $job->setArgs([]);
    $job->setStatus($status);
    $entityManager->persist($job);
    $entityManager->flush();
    $staleJobs[] = $job;
    return (int) $job->getId();
};
// Re-read from the database, not the identity map: the point is what was
// flushed. Through the ORM rather than raw DBAL, whose fetch API differs
// across the Omeka versions the matrix boots.
$jobRow = function (int $id) use ($entityManager): array {
    $job = $entityManager->find(\Omeka\Entity\Job::class, $id);
    if (!$job) {
        return [];
    }
    $entityManager->refresh($job);
    return ['status' => $job->getStatus(), 'ended' => $job->getEnded(), 'log' => $job->getLog()];
};
try {
    foreach (['in_progress', 'stopping', 'starting'] as $staleStatus) {
        $staleId = $makeJob($staleStatus);
        checkIntegration($retire->invoke($dataController, $staleId) === true,
            "a stale '{$staleStatus}' sync was not retired");
        $row = $jobRow($staleId);
        checkIntegration(($row['status'] ?? null) === \Omeka\Entity\Job::STATUS_ERROR,
            "a retired '{$staleStatus}' sync is still '" . ($row['status'] ?? 'missing') . "'");
        checkIntegration(!empty($row['ended']), "a retired '{$staleStatus}' sync has no end time");
        checkIntegration(strpos((string) ($row['log'] ?? ''), 'admin recovery') !== false,
            "a retired '{$staleStatus}' sync does not say why in its own log");
        checkIntegration($retire->invoke($dataController, $staleId) === false,
            'retiring an already-retired sync did something');
    }
    // A job that finished between the page load and the submission is left
    // exactly as it ended.
    $finishedId = $makeJob(\Omeka\Entity\Job::STATUS_COMPLETED);
    checkIntegration($retire->invoke($dataController, $finishedId) === false, 'a completed sync was retired');
    checkIntegration(($jobRow($finishedId)['status'] ?? null) === \Omeka\Entity\Job::STATUS_COMPLETED,
        'retiring rewrote a completed sync');
    checkIntegration($retire->invoke($dataController, 999999999) === false, 'a missing job was "retired"');
} catch (\Throwable $e) {
    checkIntegration(false, 'stale-sync recovery threw: ' . $e->getMessage());
} finally {
    foreach ($staleJobs as $staleJob) {
        $entityManager->remove($staleJob);
    }
    $entityManager->flush();
}

if ($failures) {
    fwrite(STDERR, "\nOmeka integration tests failed:\n");
    foreach ($failures as $failure) {
        fwrite(STDERR, '  - ' . $failure . "\n");
    }
    exit(1);
}

echo sprintf(
    "Omeka integration passed: %d checks on Omeka %s / PHP %s\n",
    $checks,
    \Omeka\Module::VERSION,
    PHP_VERSION
);
