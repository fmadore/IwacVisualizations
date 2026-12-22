<?php
declare(strict_types=1);

/**
 * The documents under a timeline, read from a real database: what the unit
 * tests' fakes cannot show is which items a visitor may see, how a real
 * identifier is matched, and how many queries it takes.
 */
// A warning or a deprecation the module raises fails the run, not just prints.
require dirname(__DIR__) . '/lib/strict-errors.php';
require rtrim((string) getenv('OMEKA_PATH'), '/\\') . '/bootstrap.php';

use IwacVisualizations\Site\BlockLayout\AlbaniSermons;
use IwacVisualizations\Timeline\Sources;

$application = \Omeka\Mvc\Application::init(require OMEKA_PATH . '/application/config/application.config.php');
$services = $application->getServiceManager();
$entityManager = $services->get('Omeka\EntityManager');
$connection = $entityManager->getConnection();
$failures = [];
$checks = 0;
$check = static function (bool $condition, string $message) use (&$failures, &$checks): void {
    $checks++;
    if (!$condition) {
        $failures[] = $message;
    }
};

$services->get('Omeka\Settings\Site')->setTargetId(1);
$helpers = $services->get('ViewHelperManager');
$helpers->get('currentSite')->setSite($services->get('Omeka\ApiManager')->read('sites', 1)->getContent());
$renderer = $services->get('ViewRenderer');
$batch = $helpers->get('iwacBatchReads');

// Everything below is written in one transaction and rolled back.
$connection->beginTransaction();
try {
    /** The property of a term, made when the fixture schema has no vocabularies. */
    $property = static function (string $prefix, string $name) use ($entityManager): \Omeka\Entity\Property {
        $vocabulary = $entityManager->getRepository(\Omeka\Entity\Vocabulary::class)->findOneBy(['prefix' => $prefix]);
        if (!$vocabulary) {
            $vocabulary = new \Omeka\Entity\Vocabulary();
            $vocabulary->setPrefix($prefix);
            $vocabulary->setNamespaceUri('http://example.org/' . $prefix . '/');
            $vocabulary->setLabel($prefix);
            $entityManager->persist($vocabulary);
            $entityManager->flush();
        }
        $found = $entityManager->getRepository(\Omeka\Entity\Property::class)
            ->findOneBy(['vocabulary' => $vocabulary, 'localName' => $name]);
        if (!$found) {
            $found = new \Omeka\Entity\Property();
            $found->setVocabulary($vocabulary);
            $found->setLocalName($name);
            $found->setLabel($name);
            $entityManager->persist($found);
            $entityManager->flush();
        }
        return $found;
    };
    $terms = ['identifier' => $property('dcterms', 'identifier'), 'creator' => $property('dcterms', 'creator'),
        'date' => $property('dcterms', 'date'), 'title' => $property('dcterms', 'title')];
    /** @param array<string, array<string|\Omeka\Entity\Item>> $values */
    $item = static function (string $title, array $values = [], bool $public = true) use ($entityManager, $terms): \Omeka\Entity\Item {
        $item = new \Omeka\Entity\Item();
        $item->setTitle($title);
        $item->setIsPublic($public);
        $item->setCreated(new DateTime('now'));
        foreach (['title' => [$title]] + $values as $term => $list) {
            foreach ($list as $content) {
                $value = new \Omeka\Entity\Value();
                $value->setResource($item);
                $value->setProperty($terms[$term]);
                $value->setType(is_string($content) ? 'literal' : 'resource:item');
                is_string($content) ? $value->setValue($content) : $value->setValueResource($content);
                $item->getValues()->add($value);
            }
        }
        $entityManager->persist($item);
        return $item;
    };
    $private = $item('Private author', [], false);
    $events = [];
    $expected = [];
    // Two identifiers on every item: the case where one join per identifier
    // multiplies the rows instead of adding to them.
    for ($i = 0; $i < 70; $i++) {
        $article = $item('Article ' . $i, [
            'identifier' => [sprintf('IWAC-article-%07d', 9000000 + $i), 'Q' . (77000000 + $i)],
            'creator' => $i ? [$item('Author ' . $i)] : [$private, $item('Author 0')],
            'date' => [sprintf('19%02d-02-01', 10 + $i)],
        ]);
        $expected[] = $article;
        $events[] = ['id' => 'e' . $i, 'media' => ['captionHtml' => sprintf(
            '<a href="https://islam.zmo.de/westafrica/item/iwac-article-%07d">x</a>', 9000000 + $i)]];
    }
    $hidden = $item('Hidden article', ['identifier' => ['iwac-article-9999001']], false);
    foreach (['9999001', '9999002'] as $gone) {
        $events[] = ['id' => 'gone-' . $gone, 'media' => ['captionHtml' =>
            '<a href="https://islam.zmo.de/s/westafrica/item/iwac-article-' . $gone . '">x</a>']];
    }
    $entityManager->flush();
    $events[] = ['id' => 'by-number', 'media' => ['captionHtml' =>
        '<a href="https://islam.zmo.de/s/westafrica/item/' . $expected[0]->getId() . '">x</a>']];
    $events[] = ['id' => 'hidden-number', 'media' => ['captionHtml' =>
        '<a href="https://islam.zmo.de/s/westafrica/item/' . $hidden->getId() . '">x</a>']];
    $ids = array_map(static fn($article) => (int) $article->getId(), $expected);
    $pages = [];
    foreach (['one', 'two', 'three', 'four'] as $n => $slug) {
        $sitePage = new \Omeka\Entity\SitePage();
        $sitePage->setSite($entityManager->find(\Omeka\Entity\Site::class, 1));
        $sitePage->setSlug('albani-' . $slug);
        $sitePage->setTitle($slug);
        $sitePage->setIsPublic($slug !== 'four');
        $sitePage->setCreated(new DateTime('now'));
        $entityManager->persist($sitePage);
        // Three hold the exhibition, one of them not published; one does not.
        foreach ($slug === 'two' ? ['html'] : ['html', $n ? 'albaniSermons' : 'iwac-albaniSermons'] as $position => $layout) {
            $siteBlock = new \Omeka\Entity\SitePageBlock();
            $siteBlock->setPage($sitePage);
            $siteBlock->setLayout($layout);
            $siteBlock->setPosition($position + 1);
            $siteBlock->setData($layout === 'html' ? ['html' => 'x'] : ['sections' => [$n ? 'youth' : 'corpus']]);
            $entityManager->persist($siteBlock);
        }
        $pages[$slug] = $sitePage;
    }
    $entityManager->flush();
    $pageIds = array_map(static fn($sitePage) => $sitePage->getId(), $pages);
    $entityManager->clear();

    $log = new \Doctrine\DBAL\Logging\DebugStack();
    $connection->getConfiguration()->setSQLLogger($log);
    $lists = Sources::lists(['events' => $events], $renderer->plugin('api'), 'fr', null, $batch);
    $queries = array_column($log->queries, 'sql');
    $cards = $lists['sources'];

    $check(array_column($cards, 'id') === $ids, 'an anonymous visitor does not get exactly the public items, in date order: '
        . json_encode(array_column($cards, 'id')));
    $check(($cards[0]['events'] ?? null) === ['e0', 'by-number'], 'an item cited by identifier and by number is not one card');
    $check(($cards[0]['creators'] ?? null) === ['Author 0'], 'a card names a private author, or loses a public one: '
        . json_encode($cards[0]['creators'] ?? null));
    $check(($cards[0]['date'] ?? null) === '1er février 1910', 'a card misdates its document: ' . ($cards[0]['date'] ?? ''));
    $media = count(array_filter($queries, static fn(string $sql): bool => (bool) preg_match('/FROM media \w+ INNER JOIN resource/', $sql)));
    $check(count($queries) - $media <= 12, sprintf('70 cards took %d queries beside the %d for their thumbnails', count($queries) - $media, $media));
    $check(max(array_map(static fn(string $sql): int => substr_count($sql, 'JOIN `value` ') + substr_count($sql, 'JOIN value '), $queries)) <= 1,
        'the identifier lookup joins the values table more than once');

    // The other pages of the exhibition, for a visitor: one query, and an
    // unpublished page stays unknown.
    $log->queries = [];
    $found = $batch->pagesWithBlocks(1, AlbaniSermons::LAYOUTS);
    $layouts = [];
    foreach ($found as $sitePage) {
        $layouts[$sitePage->slug()] = array_map(static fn($siteBlock) => $siteBlock->layout(), $sitePage->blocks());
    }
    $check($layouts === ['albani-one' => ['html', 'iwac-albaniSermons'], 'albani-three' => ['html', 'albaniSermons']],
        'the pages of the exhibition are not the published ones, whole: ' . json_encode($layouts));
    $check(count($log->queries) === 1, 'finding the pages of the exhibition took ' . count($log->queries) . ' queries');
    $entityManager->clear();
    $siteBlock = $entityManager->getRepository(\Omeka\Entity\SitePageBlock::class)
        ->findOneBy(['page' => $pageIds['one'], 'layout' => 'iwac-albaniSermons']);
    $html = html_entity_decode($services->get('Omeka\BlockLayoutManager')->get('iwac-albaniSermons')->render($renderer,
        new \Omeka\Api\Representation\SitePageBlockRepresentation($siteBlock, $services)), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    $check(preg_match('/data-pages="(\[.*?\])"/', $html, $match) === 1
        && array_column((array) json_decode($match[1], true), 'sections') === [['corpus'], ['youth']],
        'the block does not link the pages of the exhibition: ' . ($match[1] ?? 'no data-pages'));
} finally {
    $connection->rollBack();
}

if ($failures) {
    fwrite(STDERR, implode("\n", $failures) . "\n");
    exit(1);
}
echo "Timeline sources: $checks real-database checks passed.\n";
