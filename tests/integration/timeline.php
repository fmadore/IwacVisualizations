<?php
declare(strict_types=1);

// A warning or a deprecation the module raises fails the run, not just prints.
require dirname(__DIR__) . '/lib/strict-errors.php';
require rtrim((string) getenv('OMEKA_PATH'), '/\\') . '/bootstrap.php';
$application = \Omeka\Mvc\Application::init(require OMEKA_PATH . '/application/config/application.config.php');
$services = $application->getServiceManager();
$settings = $services->get('Omeka\Settings');
$previousSync = $settings->get('iwacvis_last_sync');
$generation = str_repeat('b', 64);
$directory = rtrim($services->get('Omeka\File\Store')->getLocalPath(''), '/\\')
    . '/iwac-visualizations/generations/' . $generation . '/timelines';
mkdir($directory, 0775, true);
$fixture = json_decode(file_get_contents(__DIR__ . '/../fixtures/timeline.json'), true);
// Independently assert PHP purification rather than trusting the Python output.
$fixture['title']['textHtml'] .= '<script>alert(1)</script><a href="javascript:alert(1)">Unsafe URL</a>'
    . '<a href="https://islam.zmo.de/s/westafrica/item/1">An item</a>';
file_put_contents($directory . '/history.en.json', json_encode($fixture));
file_put_contents($directory . '/index.json', json_encode(['schemaVersion' => 1, 'timelines' => [
    ['slug' => 'history', 'locales' => ['en' => ['title' => 'A history', 'file' => 'history.en.json']]],
]]));
try {
    $settings->set('iwacvis_last_sync', ['generation' => $generation, 'time' => '2026-10-01T00:00:00Z']);
    $api = $services->get('Omeka\ApiManager');
    $site = $api->read('sites', 1)->getContent();
    $page = $api->read('site_pages', 1)->getContent();
    $services->get('ViewHelperManager')->get('currentSite')->setSite($site);
    // As Omeka's MVC listener does for a site request; the page block and
    // the embed both read the site's language.
    $services->get('Omeka\Settings\Site')->setTargetId($site->id());
    $renderer = $services->get('ViewRenderer');
    $entity = new \Omeka\Entity\SitePageBlock();
    $entity->setPage($services->get('Omeka\EntityManager')->find(\Omeka\Entity\SitePage::class, 1));
    $entity->setLayout('iwac-timeline');
    $entity->setData(['timeline' => 'history', 'locale' => 'en', 'layout' => 'narrative']);
    $block = new \Omeka\Api\Representation\SitePageBlockRepresentation($entity, $services);
    $handler = $services->get('Omeka\BlockLayoutManager')->get('iwac-timeline');
    $html = $handler->render($renderer, $block);
    foreach (['data-timeline="history"', 'data-event-id="intro"', 'data-event-id="range"', 'timeline.en.min.js'] as $needle) {
        if (strpos($html, $needle) === false) throw new RuntimeException('Timeline render missing ' . $needle);
    }
    if (strpos($html, '<script>alert') !== false || strpos($html, 'javascript:') !== false || strpos($html, 'echarts@') !== false) {
        throw new RuntimeException('Timeline rendered unsafe HTML or fetched an unused chart library.');
    }
    if (strpos($html, '<a href="https://islam.zmo.de/s/westafrica/item/1" target="_blank" rel="noopener">') === false) {
        throw new RuntimeException('A link to an IWAC item does not open in a new tab.');
    }
    // Its words carry their language, and the labels around them do not: on a
    // French page this English timeline still says "Lien vers cet événement".
    if (!preg_match('~<section class="iwac-vis-timeline__reading" aria-labelledby="[^"]+">~', $html)
        || !preg_match('~<h2 id="[^"]+" lang="en">~', $html)
        || preg_match('~<(?:h3|p|a|span)[^>]*\\blang="en"[^>]*>\\s*(?:Introduction|Documents in this timeline|Link to this event)~', $html)) {
        throw new RuntimeException('The timeline marks its own labels, or not its words, with its language.');
    }
    // The fixture timeline exists in English only: a block set to French
    // reads it in English rather than printing "temporarily unavailable".
    $entity->setData(['timeline' => 'history', 'locale' => 'fr', 'layout' => 'narrative']);
    $otherLanguage = $handler->render($renderer, new \Omeka\Api\Representation\SitePageBlockRepresentation($entity, $services));
    if (strpos($otherLanguage, 'data-timeline="history"') === false || strpos($otherLanguage, 'iwac-vis-timeline-unavailable') !== false) {
        throw new RuntimeException('A timeline in the other language only did not render on the page.');
    }
    $entity->setData(['timeline' => 'history', 'locale' => 'en', 'layout' => 'narrative']);
    $form = $handler->form($renderer, $site, $page, $block);
    if (strpos($form, 'value="history" selected') === false && strpos($form, 'selected="selected" value="history"') === false) {
        throw new RuntimeException('Timeline editor did not retain the catalogue selection: ' . $form);
    }
    // The embed names the timeline in its URL (`?timeline=history`).
    $helpers = $services->get('ViewHelperManager');
    $timelineEmbed = \IwacVisualizations\Site\BlockLayout\IwacTimeline::class;
    if ($timelineEmbed::embedVariants($helpers) !== ['history' => 'A history']) {
        throw new RuntimeException('The timeline embed gallery does not list the synced timeline: '
            . json_encode($timelineEmbed::embedVariants($helpers)));
    }
    foreach (['no-such-timeline', '../history', ''] as $stranger) {
        if ($timelineEmbed::embedVariables($helpers, $stranger) !== null) {
            throw new RuntimeException('A timeline embed rendered for ' . json_encode($stranger));
        }
    }
    $embed = html_entity_decode($renderer->partial(
        \IwacVisualizations\Site\BlockRegistry::partialFor('iwac-timeline'),
        ['block' => null, 'slug' => 'iwac-timeline'] + $timelineEmbed::embedVariables($helpers, 'history')
    ), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    foreach (['data-timeline="history"', 'data-event-id="intro"', 'data-embed-slug="iwac-timeline"',
        'data-embed-query="timeline=history"', 'data-embed-whole=""'] as $needle) {
        if (strpos($embed, $needle) === false) throw new RuntimeException('Timeline embed missing ' . $needle);
    }
    echo "Native timeline: registered editor, active generation, purified reading view, asset plan and embed passed.\n";
} finally {
    $settings->set('iwacvis_last_sync', $previousSync);
    unlink($directory . '/history.en.json');
    unlink($directory . '/index.json');
    rmdir($directory);
    rmdir(dirname($directory));
}
