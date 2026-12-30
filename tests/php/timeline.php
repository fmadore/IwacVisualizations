<?php
require_once __DIR__ . '/../../src/Timeline/Catalog.php';
require_once __DIR__ . '/../../src/Timeline/Migration.php';
require_once __DIR__ . '/../../src/Site/ItemValue.php';
require_once __DIR__ . '/../../src/Timeline/Sources.php';
require_once __DIR__ . '/../lib/fake-items.php';

use IwacVisualizations\Tests\FakeApi;
use IwacVisualizations\Tests\FakeBatch;
use IwacVisualizations\Tests\FakeItem;
use IwacVisualizations\Tests\FakeValue;
use IwacVisualizations\Timeline\Catalog;
use IwacVisualizations\Timeline\Migration;
use IwacVisualizations\Timeline\Sources;

foreach ([
    'From the overland road to the organised hajj, 1940–2013' => ['From the overland road to the organised hajj', '1940–2013'],
    'De la route terrestre au hadj organisé, 1940-2013' => ['De la route terrestre au hadj organisé', '1940–2013'],
    'From the first Muslim youth groups to the AEEMB at thirty, 1970–2016' => ['From the first Muslim youth groups to the AEEMB at thirty', '1970–2016'],
    'Des premiers regroupements de jeunes musulmans aux trente ans de l’AEEMB, 1970–2016' => ['Des premiers regroupements de jeunes musulmans aux trente ans de l’AEEMB', '1970–2016'],
    'A history in the sources' => ['A history in the sources', ''],
] as $introHeading => $expectedHeading) {
    check(Catalog::introHeading($introHeading) === $expectedHeading,
        'timeline introduction should separate a terminal period from its subtitle');
}

check(Catalog::validDate(['value' => '2000-02-29', 'precision' => 'day']), 'leap date rejected');
check(!Catalog::validDate(['value' => '1900-02-29', 'precision' => 'day']), 'invalid leap date accepted');
check(!Catalog::validDate(['value' => '1970-02', 'precision' => 'year']), 'precision mismatch accepted');
check(Catalog::dateLabel(['value' => '1996-04', 'precision' => 'month'], 'fr') === 'avril 1996', 'French partial date changed');
check(Catalog::dateLabel(['value' => '1994-11-01', 'precision' => 'day'], 'fr') === '1er novembre 1994'
    && Catalog::dateLabel(['value' => '1994-11-11', 'precision' => 'day'], 'fr') === '11 novembre 1994'
    && Catalog::dateLabel(['value' => '1994-11-01', 'precision' => 'day'], 'en') === 'November 1, 1994',
    'French writes the first of the month as an ordinal, and only the first');
check(Catalog::safeUrl('javascript:alert(1)') === '', 'unsafe media URL accepted');
check(Catalog::safeUrl('https://user:pass@example.com/a.jpg') === '', 'URL credentials accepted');
// The axis card's thumbnail, and the introduction's collage (issue #30).
$image = static function (string $id, string $url, string $caption = '') {
    return ['id' => $id, 'headline' => "Event $id", 'displayDate' => '', 'start' => ['value' => '1970', 'precision' => 'year'],
        'media' => ['type' => 'image', 'url' => $url, 'thumbnail' => '', 'captionHtml' => $caption]];
};
check(Catalog::thumbnail(['type' => 'image', 'url' => 'https://islam.zmo.de/files/large/abc.jpg'])
    === 'https://islam.zmo.de/files/square/abc.jpg', 'an IWAC image must use its square derivative');
check(Catalog::thumbnail(['type' => 'image', 'url' => 'https://example.org/a.jpg', 'thumbnail' => 'https://example.org/t.jpg'])
    === 'https://example.org/t.jpg', "another host's image must use the sheet's thumbnail");
check(Catalog::thumbnail(['type' => 'map', 'url' => 'https://www.google.com/maps/x']) === '', 'a map has no thumbnail');
check(Catalog::thumbnail(null) === '', 'no media, no thumbnail');
check(Catalog::leadImage(['type' => 'image', 'url' => 'https://islam.zmo.de/files/medium/abc.jpg'])
    === 'https://islam.zmo.de/files/large/abc.jpg', 'the lead clipping must use the large derivative');
check(Catalog::leadImage(['type' => 'image', 'url' => 'https://example.org/a.jpg', 'thumbnail' => 'https://example.org/t.jpg'])
    === 'https://example.org/a.jpg', "another host's lead image must be the image itself, not its thumbnail");
check(Catalog::leadImage(['type' => 'map', 'url' => 'https://www.google.com/maps/x']) === '', 'a map has no lead image');
$pictured = static function (int $count, int $plain = 0) use ($image) {
    $events = [];
    for ($i = 0; $i < $count; $i++) {
        $events[] = $image("e$i", "https://islam.zmo.de/files/large/$i.jpg");
        if ($i < $plain) $events[] = ['id' => "t$i", 'media' => null];
    }
    return $events;
};
check(Catalog::collage([['id' => 'a', 'media' => null], ['id' => 'b', 'media' => ['type' => 'link', 'url' => 'https://x.org']]]) === [],
    'a timeline without images must have no collage');
foreach ([1 => 1, 2 => 2, 3 => 3, 4 => 3, 5 => 3, 6 => 6, 8 => 6, 9 => 9, 15 => 9] as $available => $expected) {
    check(count(Catalog::collage($pictured($available, 3))) === $expected,
        "$available images must make a collage of $expected (a mosaic without a hole)");
}
$spread = array_column(Catalog::collage($pictured(15)), 'id');
check(count(array_unique($spread)) === 9 && $spread[0] === 'e0' && end($spread) === 'e14',
    'the collage must spread over the whole chronology, first and last included');
check($spread === array_values(array_filter(array_column($pictured(15), 'id'), static fn ($id) => in_array($id, $spread, true))),
    'the collage must keep the chronological order');

// The source list: items cited in image captions, resolved through the API.
$sourceTimeline = ['events' => [
    $image('later', 'https://islam.zmo.de/files/large/1.jpg',
        '<a href="https://islam.zmo.de/s/westafrica/item/8377" title="x">Savadogo, “Ces Burkinabè oubliés”</a>'),
    $image('earlier', 'https://islam.zmo.de/files/large/2.jpg',
        '<a href="https://islam.zmo.de/s/afrique_ouest/item/6738/">“Départ des pèlerins”</a> and <a href="https://islam.zmo.de/s/westafrica/item/8377">again</a>'),
    ['id' => 'prose', 'media' => null, 'textHtml' => '<a href="https://islam.zmo.de/s/westafrica/item/277">Arabia</a>'],
    $image('private', 'https://islam.zmo.de/files/large/3.jpg', '<a href="https://islam.zmo.de/s/westafrica/item/999">Private</a>'),
    $image('foreign', 'https://islam.zmo.de/files/large/4.jpg',
        '<a href="https://example.org/s/x/item/5">Elsewhere</a> <a href="https://islam.zmo.de/s/westafrica/item-set/2201">Sidwaya</a>'),
]];
check(Sources::itemIds($sourceTimeline) === [8377 => ['later', 'earlier'], 6738 => ['earlier'], 999 => ['private']],
    'only IWAC item links in captions are sources — not prose, item sets or other hosts');
check(Sources::itemIds(['events' => [['id' => 'a', 'media' => null]]]) === [], 'no captions, no sources');
$sidwaya = new FakeValue('Sidwaya');
$api = new FakeApi([
    new FakeItem(8377, 'Ces Burkinabè oubliés du Soudan', [
        'dcterms:date' => [new FakeValue('2001-02-20')], 'dcterms:publisher' => [$sidwaya],
        'dcterms:creator' => [new FakeValue('', new FakeItem(1, 'Kimségninga Savadogo'))],
    ], 'https://islam.zmo.de/files/large/8377.jpg'),
    new FakeItem(6738, 'Départ des Pélerins pour la Mecque', [
        'dcterms:date' => [new FakeValue('1962-04')], 'dcterms:publisher' => [new FakeValue('Carrefour africain')],
    ]),
    new FakeItem(277, 'Arabie saoudite'),
]);
$french = static fn ($item) => $item->id() === 8377 ? 'fr' : 'not a tag';
$cards = Sources::cards($sourceTimeline, $api, 'fr', $french);
check($api->queries === [['items', ['id' => [8377, 6738, 999]]]], 'the source list must read its items in one API search');
check(array_column($cards, 'id') === [6738, 8377], 'sources must be ordered by date, and a private item must drop out');
check($cards[1] === ['id' => 8377, 'url' => '/s/westafrica/item/8377', 'title' => 'Ces Burkinabè oubliés du Soudan',
    'lang' => 'fr', 'thumbnail' => 'https://islam.zmo.de/files/large/8377.jpg', 'creators' => ['Kimségninga Savadogo'],
    'publisher' => 'Sidwaya', 'date' => '20 février 2001', 'events' => ['later', 'earlier']],
    'a source card must carry its title, linked creator, newspaper and date in the timeline language: ' . json_encode($cards[1]));
check($cards[0]['date'] === 'avril 1962' && $cards[0]['lang'] === '' && $cards[0]['thumbnail'] === '',
    'a month stays a month; an invalid language tag and a missing thumbnail stay empty');
check(Sources::cards(['events' => []], $api, 'en') === [] && count($api->queries) === 1,
    'a timeline citing nothing must not query the API');
$dateless = Sources::cards(['events' => [$image('a', 'u', '<a href="https://islam.zmo.de/s/w/item/277">x</a>'),
    $image('b', 'u', '<a href="https://islam.zmo.de/s/w/item/6738">y</a>')]], $api, 'en');
check(array_column($dateless, 'id') === [6738, 277] && $dateless[0]['date'] === 'April 1962',
    'a dateless source must come last');
// IWAC-SEO#8: a caption may link the site without `/s/`, and the item by its
// identifier. {with /s/, without} x {numeric, identifier, unknown identifier}.
$matrix = ['events' => [
    $image('s-num', 'u', '<a href="https://islam.zmo.de/s/westafrica/item/6738">a</a>'),
    $image('bare-num', 'u', '<a href="https://islam.zmo.de/afrique_ouest/item/8377/">b</a>'),
    $image('s-ident', 'u', '<a href="https://islam.zmo.de/s/westafrica/item/iwac-article-0000123">c</a>'),
    $image('bare-ident', 'u', '<a href="https://islam.zmo.de/westafrica/item/IWAC-ARTICLE-0000456">d</a>'),
    $image('s-unknown', 'u', '<a href="https://islam.zmo.de/s/westafrica/item/iwac-article-9999999">e</a>'),
    $image('bare-unknown', 'u', '<a href="https://islam.zmo.de/westafrica/item/iwac-article-8888888/">f</a>'),
    // The same item by number, after its identifier: one card, both events.
    $image('again', 'u', '<a href="https://islam.zmo.de/westafrica/item/123">g</a>'),
    $image('not-pages', 'u', '<a href="https://islam.zmo.de/admin/item/5">h</a> <a href="https://islam.zmo.de/westafrica/item-set/iwac-collection-0000012">i</a>'
        . ' <a href="https://example.org/westafrica/item/5">j</a> <a href="https://islam.zmo.de/westafrica/item/search">k</a>'
        . ' <a href="https://islam.zmo.de/s/westafrica/item/Q12345">l</a>'),
]];
check(Sources::itemIds($matrix) === [6738 => ['s-num'], 8377 => ['bare-num'], 123 => ['again']],
    'numeric links must be read with and without /s/ — and never the admin, an item set, another host or a non-IWAC key: '
    . json_encode(Sources::itemIds($matrix)));
check(Sources::identifiers($matrix) === ['iwac-article-0000123' => ['s-ident'], 'IWAC-ARTICLE-0000456' => ['bare-ident'],
    'iwac-article-9999999' => ['s-unknown'], 'iwac-article-8888888' => ['bare-unknown']],
    'identifier links must be read with and without /s/: ' . json_encode(Sources::identifiers($matrix)));
$identified = static fn (string $identifier) => ['dcterms:identifier' => [new FakeValue($identifier)]];
$matrixItems = [
    new FakeItem(6738, 'Départ des Pélerins', ['dcterms:date' => [new FakeValue('1962-04')]]),
    new FakeItem(8377, 'Ces Burkinabè oubliés', ['dcterms:date' => [new FakeValue('2001-02-20')]]),
    new FakeItem(123, 'Identified', ['dcterms:date' => [new FakeValue('1980')]] + $identified('iwac-article-0000123')),
    new FakeItem(456, 'Upper-cased link', ['dcterms:date' => [new FakeValue('1990')]] + $identified('iwac-article-0000456')),
];
$matrixApi = new FakeApi($matrixItems);
$matrixBatch = new FakeBatch($matrixItems);
$matrixCards = Sources::cards($matrix, $matrixApi, 'en', null, $matrixBatch);
check(array_column($matrixCards, 'id') === [6738, 123, 456, 8377],
    'every resolvable form must make a card, and an unknown identifier must drop out: ' . json_encode(array_column($matrixCards, 'id')));
check($matrixCards[1]['events'] === ['s-ident', 'again'],
    'an item cited by identifier and by number must be one card carrying both events');
check($matrixBatch->calls === [
    ['itemIdsByIdentifier', ['iwac-article-0000123', 'IWAC-ARTICLE-0000456', 'iwac-article-9999999', 'iwac-article-8888888']],
    ['itemValues', [6738, 8377, 123, 456]],
], 'the identifiers must be resolved, and the values of the readable items loaded, in one call each: ' . json_encode($matrixBatch->calls));
check($matrixApi->queries === [['items', ['id' => [6738, 8377, 123, 456]]]],
    'every cited item must be read in one API search by id: ' . json_encode($matrixApi->queries));
check(array_column(Sources::cards($matrix, new FakeApi($matrixItems), 'en'), 'id') === [6738, 123, 8377],
    'without the batch reads the numeric links must still make their cards');
// A reference a caption cites by identifier is listed with the sources only.
$identRefItems = [new FakeItem(123, 'Identified', $identified('iwac-article-0000123')), new FakeItem(77, 'Other')];
$identRefs = Sources::lists(['events' => [$matrix['events'][2]], 'references' => [123, 77]],
    new FakeApi($identRefItems), 'en', null, new FakeBatch($identRefItems));
check(array_column($identRefs['sources'], 'id') === [123] && array_column($identRefs['references'], 'id') === [77],
    'a reference cited by identifier must not be listed twice: ' . json_encode($identRefs));
// Scientific references: authored item ids, minus any a caption already cites.
$referenceTimeline = $sourceTimeline + ['references' => [5037, 8377, 'x', 0, -2, 5037, 4983, 999, 1234]];
check(Sources::referenceIds($referenceTimeline) === [5037, 4983, 1234],
    'references must be distinct positive ids, without the ones the captions cite');
check(Sources::referenceIds($sourceTimeline) === [] && Sources::referenceIds(['references' => 'x']) === [],
    'a timeline without a list of references has none');
$referenceApi = new FakeApi([
    new FakeItem(5037, "L'érosion de l'autorité musulmane à Ouagadougou", [
        'dcterms:date' => [new FakeValue('2016')],
        'dcterms:publisher' => [new FakeValue('Canadian Journal of African Studies')],
        'bibo:authorList' => [new FakeValue('Adrienne Vanvyve')],
    ]),
    new FakeItem(4983, 'Une nation pluraliste?', [
        'dcterms:date' => [new FakeValue('2009')],
        'dcterms:creator' => [new FakeValue('Louis Audet Gosselin')],
        'bibo:authorList' => [new FakeValue('Not used')],
    ]),
]);
$references = Sources::referenceCards($referenceTimeline, $referenceApi, 'en');
check($referenceApi->queries === [['items', ['id' => [5037, 4983, 1234]]]], 'references must be read in one API search');
check(array_column($references, 'id') === [4983, 5037], 'references must be ordered by date, a private one dropped');
check($references[1]['creators'] === ['Adrienne Vanvyve'] && $references[1]['publisher'] === 'Canadian Journal of African Studies'
    && $references[1]['date'] === '2016' && $references[1]['events'] === [],
    'a reference names its authors from bibo:authorList and its journal: ' . json_encode($references[1]));
check($references[0]['creators'] === ['Louis Audet Gosselin'], 'dcterms:creator wins over bibo:authorList when present');
check(Sources::referenceCards($sourceTimeline, $referenceApi, 'en') === [] && count($referenceApi->queries) === 1,
    'no references, no API search');
// The block reads both lists through one search of their union (issue #59),
// and each list is exactly what its own reader returns.
$bothApi = new FakeApi(array_merge(
    [new FakeItem(8377, 'Ces Burkinabè oubliés du Soudan', ['dcterms:date' => [new FakeValue('2001-02-20')]])],
    [new FakeItem(5037, "L'érosion de l'autorité musulmane à Ouagadougou", ['dcterms:date' => [new FakeValue('2016')]]),
     new FakeItem(4983, 'Une nation pluraliste?', ['dcterms:date' => [new FakeValue('2009')]])]
));
$both = Sources::lists($referenceTimeline, $bothApi, 'en');
check($bothApi->queries === [['items', ['id' => [8377, 6738, 999, 5037, 4983, 1234]]]],
    'both lists must be read in one API search: ' . json_encode($bothApi->queries));
check($both['sources'] === Sources::cards($referenceTimeline, $bothApi, 'en')
    && $both['references'] === Sources::referenceCards($referenceTimeline, $bothApi, 'en'),
    'the merged read must give each list exactly what its own reader does');
check(array_column($both['sources'], 'id') === [8377] && array_column($both['references'], 'id') === [4983, 5037],
    'a reference must not land in the sources, nor a source in the references');
check(Sources::lists(['events' => []], $bothApi, 'en') === ['sources' => [], 'references' => []]
    && count($bothApi->queries) === 3, 'a timeline citing nothing must not query the API');
$themeRoot = sys_get_temp_dir() . '/iwac-timeline-theme-' . getmypid();
@mkdir($themeRoot . '/asset/js/dist', 0777, true);
check(Sources::themeScripts(null) === [] && Sources::themeScripts($themeRoot) === [],
    'a theme without the masonry scripts must get no script tags');
touch($themeRoot . '/asset/js/minimasonry.min.js');
check(Sources::themeScripts($themeRoot) === [], 'half the masonry pair must not be enqueued');
touch($themeRoot . '/asset/js/dist/media-masonry.min.js');
check(Sources::themeScripts($themeRoot) === Sources::THEME_SCRIPTS, "IWAC-theme's masonry scripts must be enqueued");
unlink($themeRoot . '/asset/js/dist/media-masonry.min.js');
unlink($themeRoot . '/asset/js/minimasonry.min.js');
rmdir($themeRoot . '/asset/js/dist');
rmdir($themeRoot . '/asset/js');
rmdir($themeRoot . '/asset');
rmdir($themeRoot);

$html = '<p><iframe src="https://cdn.knightlab.com/libs/timeline3/latest/embed/index.html?source=known&amp;lang=en"></iframe></p>';
$block = ['o:layout' => 'html', 'o:data' => ['html' => $html], 'o:layout_data' => ['grid_column_span' => '12'], 'o:attachment' => []];
$replacement = Migration::replacement($block, 'known', 'history', 'en');
check($replacement['o:layout'] === 'iwac-timeline', 'legacy embed did not migrate');
check($replacement['o:layout_data'] === $block['o:layout_data'], 'migration altered block placement');
check(Migration::replacement($replacement, 'known', 'history', 'en') === null, 'migration not idempotent');
foreach ([$html . '<p>Keep this prose</p>', $html . '<img src="keep.jpg">', str_replace('cdn.knightlab.com', 'evil.example', $html), $html . $html] as $unsafe) {
    try {
        Migration::replacement(array_replace($block, ['o:data' => ['html' => $unsafe]]), 'known', 'history', 'en');
        check(false, 'migration accepted changed or mixed-content embed');
    } catch (RuntimeException $e) {
        check(true, 'unsafe migration rejected');
    }
}
$temporary = sys_get_temp_dir() . '/iwac-timeline-' . bin2hex(random_bytes(6));
mkdir($temporary . '/timelines', 0700, true);
try {
    $payload = json_decode(file_get_contents(__DIR__ . '/../fixtures/timeline.json'), true);
    file_put_contents($temporary . '/timelines/index.json', json_encode(['schemaVersion' => 1, 'timelines' => [
        ['slug' => 'history', 'locales' => ['en' => ['file' => '../untrusted.json']]],
    ]]));
    file_put_contents($temporary . '/timelines/history.en.json', json_encode($payload));
    $called = 0;
    $catalog = new Catalog($temporary, static function ($html) use (&$called) { $called++; return strip_tags($html, '<p><blockquote><a>'); });
    check($catalog->load('../history', 'en') === null, 'catalogue traversal accepted');
    check($catalog->load('history', 'de') === null, 'unknown locale accepted');
    check($catalog->load('history', 'en')['title']['id'] === 'intro', 'catalogue did not use its fixed safe filename');
    check($called >= count($payload['events']) + 1, 'render boundary did not sanitize every event');
    // The purified-timeline cache: a second page view (a new Catalog, as a
    // new request builds) reads what the first purified, and purifies nothing.
    $cacheDir = $temporary . '/cache/fp';
    $counting = static function ($html) use (&$called) { $called++; return strip_tags($html, '<p><blockquote><a>'); };
    $called = 0;
    $first = (new Catalog($temporary, $counting, $cacheDir))->load('history', 'en');
    $firstCalls = $called;
    check($firstCalls > 0 && count(glob($cacheDir . '/history.en.*.json')) === 1, 'a purified timeline was not cached');
    check(!glob($cacheDir . '/.*.tmp'), 'the cache left a temporary file behind');
    $called = 0;
    $second = (new Catalog($temporary, $counting, $cacheDir))->load('history', 'en');
    check($called === 0 && $second === $first, 'a cached timeline was purified again, or read back differently');
    check($second === (new Catalog($temporary, $counting))->load('history', 'en'), 'the cache changed what a timeline renders');
    // An entry that does not match the source event for event is a miss.
    $entry = glob($cacheDir . '/history.en.*.json')[0];
    file_put_contents($entry, json_encode(['title' => ['id' => 'intro'], 'events' => []]));
    $called = 0;
    check((new Catalog($temporary, $counting, $cacheDir))->load('history', 'en') === $first && $called === $firstCalls,
        'a cache entry that does not match its source was used');
    file_put_contents($entry, 'not json');
    $called = 0;
    check((new Catalog($temporary, $counting, $cacheDir))->load('history', 'en') === $first && $called === $firstCalls,
        'a corrupt cache entry was used');
    // A changed source is a different entry: never a stale answer.
    $edited = $payload;
    $edited['title']['textHtml'] = '<p>Edited</p>';
    file_put_contents($temporary . '/timelines/history.en.json', json_encode($edited));
    check(strpos((new Catalog($temporary, $counting, $cacheDir))->load('history', 'en')['title']['textHtml'], 'Edited') !== false,
        'a replaced source was answered from the cache');
    check(count(glob($cacheDir . '/history.en.*.json')) === 2, 'a replaced source did not get its own cache entry');
    // A cache that cannot be written costs a purification, not the timeline.
    file_put_contents($temporary . '/not-a-directory', '');
    check((new Catalog($temporary, $counting, $temporary . '/not-a-directory/fp'))->load('history', 'en') !== null,
        'an unwritable cache broke the timeline');
    file_put_contents($temporary . '/timelines/history.en.json', json_encode($payload));
    $payload['events'][0]['start']['value'] = '1970-99';
    file_put_contents($temporary . '/timelines/history.en.json', json_encode($payload));
    $invalid = new Catalog($temporary, 'strip_tags');
    check($invalid->load('history', 'en') === null, 'malformed date rendered');
} finally {
    \IwacVisualizations\Data\Deployment::removeTree($temporary);
}

// The cache lives in the work root, one directory per generation, and goes
// with its generation: prune() removes a cache whose generation is gone.
$store = sys_get_temp_dir() . '/iwac-timeline-store-' . bin2hex(random_bytes(6));
$kept = str_repeat('a', 64);
$gone = str_repeat('c', 64);
$deployment = new \IwacVisualizations\Data\Deployment($store . '/iwac-visualizations');
try {
    check($deployment->timelineCacheDir($kept) === $store . '/iwac-visualizations.tmp/timeline-cache/' . $kept,
        'the timeline cache moved out of the work root');
    try {
        $deployment->timelineCacheDir('../x');
        check(false, 'a timeline cache path was built from a non-generation');
    } catch (RuntimeException $e) {
        check(true, 'non-generation cache refused');
    }
    mkdir($store . '/iwac-visualizations/generations/' . $kept, 0777, true);
    mkdir($deployment->timelineCacheDir($kept) . '/fp', 0777, true);
    mkdir($deployment->timelineCacheDir($gone) . '/fp', 0777, true);
    mkdir($store . '/iwac-visualizations.tmp/timeline-cache/not-a-generation', 0777, true);
    $deployment->prune([$kept], time());
    check(is_dir($deployment->timelineCacheDir($kept)), "prune() removed a live generation's timeline cache");
    check(!file_exists($deployment->timelineCacheDir($gone)), "prune() kept the timeline cache of a generation that is gone");
    check(is_dir($store . '/iwac-visualizations.tmp/timeline-cache/not-a-generation'), 'prune() removed something that is not a cache of ours');
} finally {
    \IwacVisualizations\Data\Deployment::removeTree($store);
}

// The browser spec drives a fixture rendered from the templates; a stale one
// would test markup the site no longer prints.
$timelineFixture = dirname(__DIR__) . '/browser/fixtures/timeline.html';
$freshTimeline = shell_exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(dirname(__DIR__) . '/browser/render-timeline.php'));
check(is_string($freshTimeline) && is_readable($timelineFixture)
    && str_replace("\r\n", "\n", $freshTimeline) === str_replace("\r\n", "\n", (string) file_get_contents($timelineFixture)),
    'timeline.html is stale — php tests/browser/render-timeline.php > tests/browser/fixtures/timeline.html');
// Its twin with local media is the page Lighthouse budgets.
$lighthouseFixture = dirname(__DIR__) . '/browser/fixtures/timeline-lighthouse.html';
$freshLighthouse = shell_exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(dirname(__DIR__) . '/browser/render-timeline.php') . ' --local-media');
check(is_string($freshLighthouse) && is_readable($lighthouseFixture)
    && str_replace("\r\n", "\n", $freshLighthouse) === str_replace("\r\n", "\n", (string) file_get_contents($lighthouseFixture)),
    'timeline-lighthouse.html is stale — php tests/browser/render-timeline.php --local-media > tests/browser/fixtures/timeline-lighthouse.html');
check(strpos((string) $freshLighthouse, 'example.org') === false, 'the Lighthouse timeline fixture still cites example.org media');
foreach (['archive.jpg', 'archive-page.jpg'] as $image) {
    check(is_readable(dirname(__DIR__) . '/browser/fixtures/media/' . $image), "the Lighthouse timeline fixture's $image is missing");
}
