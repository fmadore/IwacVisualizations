<?php
declare(strict_types=1);

require_once __DIR__ . '/../../src/Site/ExhibitionCatalog.php';
require_once __DIR__ . '/../../src/Site/BlockLayout/ExhibitionIndex.php';

use IwacVisualizations\Site\BlockLayout\ExhibitionIndex;
use IwacVisualizations\Site\BlockRegistry;
use IwacVisualizations\Site\ExhibitionCatalog;

// ---------------------------------------------------------------------------
// Exhibitions index block (`iwac-exhibitionIndex`): catalogue, visibility,
// single-query public thumbnail lookup, admin featured selection and template.
// ---------------------------------------------------------------------------

// 1. Catalogue definitions: the five paths, EN/FR slugs and public item IDs.
check(
    ExhibitionCatalog::ids() === [
        'hajj-bf',
        'integrisme-cote-d-ivoire',
        'secularism',
        'student-activism-bf',
        'albani-zaria-sermons',
    ],
    'exhibition index: canonical five-exhibition order drifted'
);
$expectedPaths = [
    'hajj-bf'                  => ['en' => 'hajj-bf',                  'fr' => 'hadj-bf',                         'itemId' => 8397],
    'integrisme-cote-d-ivoire' => ['en' => 'integrisme-cote-d-ivoire', 'fr' => 'integrisme-cote-d-ivoire',        'itemId' => 6259],
    'secularism'               => ['en' => 'secularism',               'fr' => 'laicite',                         'itemId' => 77904],
    'student-activism-bf'      => ['en' => 'student-activism-bf',      'fr' => 'militantisme-islamique-etudiant', 'itemId' => 8464],
    'albani-zaria-sermons'     => ['en' => 'albani-zaria-sermons',     'fr' => 'sermons-albani-zaria',            'itemId' => 15850],
];
foreach ($expectedPaths as $id => $want) {
    $def = ExhibitionCatalog::EXHIBITIONS[$id] ?? null;
    check(
        is_array($def)
            && ($def['slugs']['en'] ?? null) === $want['en']
            && ($def['slugs']['fr'] ?? null) === $want['fr']
            && ($def['itemId'] ?? null) === $want['itemId'],
        "exhibition index: slugs or public item id drifted for '$id'"
    );
}

// Local fakes implementing Omeka's visibility surface (`isPublic`, `thumbnail`,
// `primaryMedia`, `thumbnailDisplayUrl`, `siteUrl`).
$makePage = static function (string $slug, string $title, bool $public = true, string $site = 'westafrica'): object {
    return new class ($slug, $title, $public, $site) {
        public function __construct(
            private string $slug,
            private string $title,
            private bool $public,
            private string $site
        ) {}
        public function slug(): string { return $this->slug; }
        public function title(): string { return $this->title; }
        public function isPublic(): bool { return $this->public; }
        public function siteUrl(): string { return '/s/' . $this->site . '/page/' . $this->slug; }
    };
};

$makeMedia = static function (bool $public): object {
    return new class ($public) {
        public function __construct(private bool $public) {}
        public function isPublic(): bool { return $this->public; }
    };
};

$makeItem = static function (
    int $id,
    string $title,
    ?string $thumb,
    bool $public = true,
    ?object $primaryMedia = null,
    ?object $asset = null
): object {
    return new class ($id, $title, $thumb, $public, $primaryMedia, $asset) {
        public function __construct(
            private int $id,
            private string $title,
            private ?string $thumb,
            private bool $public,
            private ?object $primaryMedia,
            private ?object $asset
        ) {}
        public function id(): int { return $this->id; }
        public function displayTitle(): string { return $this->title; }
        public function isPublic(): bool { return $this->public; }
        public function thumbnail(): ?object { return $this->asset; }
        public function primaryMedia(): ?object { return $this->primaryMedia; }
        public function thumbnailDisplayUrl(string $type): ?string { return $this->thumb; }
    };
};

$makeApi = static function (array $items, bool $throw = false): object {
    return new class ($items, $throw) {
        public array $queries = [];
        public function __construct(private array $items, private bool $throw) {}
        public function search(string $resource, array $query = []): object
        {
            $this->queries[] = [$resource, $query];
            if ($this->throw) {
                throw new \RuntimeException('API unavailable');
            }
            $ids = array_map('intval', (array) ($query['id'] ?? []));
            $found = array_values(array_filter(
                $this->items,
                static fn (object $item): bool => in_array($item->id(), $ids, true)
            ));
            return new class ($found) {
                public function __construct(private array $content) {}
                public function getContent(): array { return $this->content; }
            };
        }
    };
};

$markedTranslate = static fn (string $text): string => '«' . $text . '»';
$publicMedia = $makeMedia(true);
$privateMedia = $makeMedia(false);
$publicAsset = new \stdClass();

// 2. Bilingual page resolution (EN + FR) and strict published-only filtering.
$enPages = [
    $makePage('hajj-bf', 'The Hajj in Burkina Faso', true, 'westafrica'),
    $makePage('integrisme-cote-d-ivoire', '“Intégrisme” in Côte d’Ivoire', true, 'westafrica'),
    $makePage('secularism', 'Secularism', false, 'westafrica'), // unpublished draft — must drop out
    $makePage('student-activism-bf', 'Student Activism in Burkina Faso', true, 'westafrica'),
    $makePage('albani-zaria-sermons', '', true, 'westafrica'), // blank page title -> translated fallback
    $makePage('about', 'About', true, 'westafrica'), // unrelated page
    // A page object lacking `isPublic()` must fail closed.
    new class {
        public function slug(): string { return 'secularism'; }
        public function siteUrl(): string { return '/s/westafrica/page/secularism'; }
    },
];
$items = [
    $makeItem(8397, 'El Hadj Alidou Kouanda', '/files/large/8397.jpg', true, $publicMedia),
    $makeItem(6259, 'Private record leaked by privileged API', '/files/large/6259.jpg', false, $publicMedia),
    $makeItem(77904, 'Unreferenced because page unpublished', '/files/large/77904.jpg', true, $publicMedia),
    $makeItem(8464, 'Public item with private primary media', '/files/large/8464.jpg', true, $privateMedia),
    $makeItem(15850, 'Public item with explicit thumbnail asset', 'https://islam.zmo.de/files/large/15850.jpg', true, $privateMedia, $publicAsset),
];
$api = $makeApi($items);
$built = ExhibitionCatalog::build($enPages, $api, 'en', null, 'h2', $markedTranslate);

check($built['count'] === 4 && $built['lead']['id'] === 'hajj-bf' && count($built['others']) === 3,
    'exhibition index: unpublished destination page must be excluded from lead and others');
check(
    $api->queries === [[
        'items',
        [
            'id'        => [8397, 6259, 8464, 15850],
            'is_public' => true,
            'limit'     => 4,
        ],
    ]],
    'exhibition index: thumbnails must load in one bounded public search with limit, no page param and only published destinations: '
        . json_encode($api->queries)
);
check(!array_key_exists('page', $api->queries[0][1]), 'exhibition index: API query must not send a page parameter');
check($built['lead']['number'] === '01' && $built['lead']['url'] === '/s/westafrica/page/hajj-bf'
    && $built['lead']['thumbnail'] === '/files/large/8397.jpg'
    && $built['lead']['caption'] === 'El Hadj Alidou Kouanda',
    'exhibition index: featured Hajj story lost its URL, public thumbnail or source caption');
check($built['others'][0]['id'] === 'integrisme-cote-d-ivoire' && $built['others'][0]['thumbnail'] === ''
    && $built['others'][0]['caption'] === '',
    'exhibition index: a private item must never expose its thumbnail or title');
check($built['others'][1]['id'] === 'student-activism-bf' && $built['others'][1]['thumbnail'] === '',
    'exhibition index: an item with private primary media and no asset must skip its thumbnail');
check($built['others'][2]['id'] === 'albani-zaria-sermons'
    && $built['others'][2]['thumbnail'] === 'https://islam.zmo.de/files/large/15850.jpg'
    && $built['others'][2]['title'] === '«The Sermons of Shaykh Albani Zaria»',
    'exhibition index: explicit thumbnail asset and blank-title translation fallback failed');

// Every translatable string reaches the translator.
foreach (array_merge([$built['lead']], $built['others']) as $entry) {
    check(preg_match('/^«.+»$/u', $entry['format']) === 1
        && preg_match('/^«.+»$/u', $entry['description']) === 1,
        "exhibition index: format or description bypassed translate() for {$entry['id']}");
}
check(preg_match('/^«.+»$/u', $built['others'][2]['period']) === 1,
    'exhibition index: translatable period ("Recordings") bypassed translate()');

// 3. French site slugs resolve in full and honour admin-selected featured story.
$frPages = [
    $makePage('hadj-bf', 'Le hadj au Burkina Faso', true, 'afrique_ouest'),
    $makePage('integrisme-cote-d-ivoire', '« Intégrisme » en Côte d’Ivoire', true, 'afrique_ouest'),
    $makePage('laicite', 'Laïcité', true, 'afrique_ouest'),
    $makePage('militantisme-islamique-etudiant', 'Militantisme islamique étudiant', true, 'afrique_ouest'),
    $makePage('sermons-albani-zaria', 'Sermons d’Albani Zaria', true, 'afrique_ouest'),
];
$frApi = $makeApi([
    $makeItem(8397, 'Sidwaya 2001', '/files/large/8397.jpg', true, $publicMedia),
    $makeItem(6259, 'Presse 1990', '/files/large/6259.jpg', true, $publicMedia),
    $makeItem(77904, 'Laïcité', '/files/large/77904.jpg', true, $publicMedia),
    $makeItem(8464, 'AEEMB 1988', '/files/large/8464.jpg', true, $publicMedia),
    $makeItem(15850, 'Albani', '/files/large/15850.jpg', true, $publicMedia),
]);
$frBuilt = ExhibitionCatalog::build($frPages, $frApi, 'fr', 'secularism', 'h3', $markedTranslate);
check($frBuilt['count'] === 5 && $frBuilt['lead']['id'] === 'secularism' && $frBuilt['lead']['url'] === '/s/afrique_ouest/page/laicite',
    'exhibition index: French slug resolution or admin-selected featured promotion failed');
check(array_column($frBuilt['others'], 'id') === [
    'hajj-bf',
    'integrisme-cote-d-ivoire',
    'student-activism-bf',
    'albani-zaria-sermons',
], 'exhibition index: non-featured exhibitions must keep canonical order');
check(array_column(array_merge([$frBuilt['lead']], $frBuilt['others']), 'number') === ['01', '02', '03', '04', '05'],
    'exhibition index: display numbering drifted');
check($frBuilt['leadLevel'] === 'h3' && $frBuilt['entryLevel'] === 'h4',
    'exhibition index: heading level progression drifted');
check(preg_match('/^«.+»$/u', $frBuilt['lead']['period']) === 1
    && preg_match('/^«.+»$/u', $frBuilt['lead']['place']) === 1,
    'exhibition index: translatable period/place on secularism bypassed translate()');

// 4. Fallback when admin-selected feature is unpublished, API throws, or zero pages exist.
$fallbackFeature = ExhibitionCatalog::build(
    [$makePage('laicite', 'Laïcité', true, 'afrique_ouest')],
    $makeApi([], true),
    'fr',
    'hajj-bf',
    '<script>',
    $markedTranslate
);
check($fallbackFeature['count'] === 1 && $fallbackFeature['lead']['id'] === 'secularism'
    && $fallbackFeature['lead']['thumbnail'] === ''
    && $fallbackFeature['others'] === []
    && $fallbackFeature['leadLevel'] === 'h2'
    && $fallbackFeature['entryLevel'] === 'h3',
    'exhibition index: unpublished default feature, API failure or unsafe heading level did not degrade cleanly');

$emptyApi = $makeApi($items);
$emptyBuilt = ExhibitionCatalog::build([$makePage('hajj-bf', 'Draft', false)], $emptyApi, 'en', null, null, $markedTranslate);
check($emptyBuilt['count'] === 0 && $emptyBuilt['lead'] === null && $emptyApi->queries === [],
    'exhibition index: zero published pages must make zero API queries');

// 5. Thumbnail URL sanitation and no hardcoded fallback file paths.
foreach (['/files/large/a.jpg', 'https://islam.zmo.de/files/large/a.jpg'] as $safe) {
    check(ExhibitionCatalog::safeThumbnailUrl($safe) === $safe, "exhibition index: safe thumbnail URL refused: $safe");
}
foreach (['', '//evil.example/a.jpg', 'javascript:alert(1)', 'https://user:pass@example.org/a.jpg', "https://islam.zmo.de/a.jpg\n"] as $unsafe) {
    check(ExhibitionCatalog::safeThumbnailUrl($unsafe) === '', 'exhibition index: unsafe thumbnail URL accepted: ' . json_encode($unsafe));
}
$catalogSrc = (string) file_get_contents(__DIR__ . '/../../src/Site/ExhibitionCatalog.php');
check(strpos($catalogSrc, '/files/') === false, 'exhibition index: catalog must never hardcode file URLs');

// 6. Registration, admin options, template contract and zero dead CSS classes.
check(ExhibitionIndex::SLUG === 'exhibition-index', 'exhibition index: BlockLayout::SLUG drifted');
$adminOptions = ExhibitionCatalog::adminFeaturedOptions($markedTranslate);
check(array_keys($adminOptions) === ExhibitionCatalog::ids(), 'exhibition index: admin featured options drifted');
foreach ($adminOptions as $optId => $optLabel) {
    check(preg_match('/^«.+»$/u', $optLabel) === 1, "exhibition index: admin option '$optId' bypassed translate()");
}
$row = BlockRegistry::get('exhibition-index');
check(is_array($row) && ($row['invokable'] ?? null) === 'exhibitionIndex' && ($row['label'] ?? null) === 'Exhibitions',
    'exhibition index: BlockRegistry row drifted');
check(BlockRegistry::embedParam('exhibition-index') === null, 'exhibition index: unexpected embedParam');
$tplPath = __DIR__ . '/../../view/common/block-layout/exhibition-index.phtml';
$cssPath = __DIR__ . '/../../asset/css/blocks/exhibition-index.css';
$tplSrc = (string) file_get_contents($tplPath);
$cssSrc = (string) file_get_contents($cssPath);
foreach (["'embedSlug'   => 'exhibition-index'", "'embedWhole'  => true", "'echarts' => false", "'blockCss' => 'exhibition-index'"] as $needle) {
    check(strpos($tplSrc, $needle) !== false, "exhibition-index.phtml missing $needle");
}
check(strpos($tplSrc, "'bundle'") === false, 'exhibition-index.phtml must remain server-rendered with no JS bundle');
check(strpos($cssSrc, '!important') === false, 'exhibition-index.css must not use !important');
preg_match_all('/\.(iwac-vis-exhibitions[A-Za-z0-9_-]*)/', $cssSrc, $cssClasses);
$deadCss = [];
foreach (array_unique($cssClasses[1]) as $cls) {
    if (!preg_match('/\b' . preg_quote($cls, '/') . '\b/', $tplSrc)) {
        $deadCss[] = $cls;
    }
}
check($deadCss === [], 'exhibition-index.css declares classes unused by its template: ' . implode(', ', $deadCss));

// Render the production template with the shell's asset loading stubbed.
$indexView = new class {
    public function plugin(string $name): callable
    {
        return static fn (string $text): string => htmlspecialchars($text, ENT_QUOTES, 'UTF-8');
    }

    public function translate(string $text): string
    {
        return $text;
    }

    public function partial(string $name, array $params): string
    {
        return $params['prerendered'];
    }

    public function render(string $path, array $model): string
    {
        $instance = 'index-fixture';
        ob_start();
        require $path;
        return (string) ob_get_clean();
    }
};
$front = $indexView->render($tplPath, $frBuilt);
check(substr_count($front, '<article ') === 5 && substr_count($front, '<img ') === 5
    && substr_count($front, '<a ') === 5, 'exhibitions: one story, thumbnail and link per public page');
check(str_contains($front, '<h3 class="iwac-vis-exhibitions__lead-title">')
    && substr_count($front, '<h4 ') === 4, 'exhibitions: heading setting is applied throughout');
check(preg_match('/lead-title.*lead-plate.*lead-lede/s', $front) === 1,
    'exhibitions: the featured facsimile comes between the headline and introductory prose');
$single = $indexView->render($tplPath, $fallbackFeature);
check(str_contains($single, '1 exhibition') && !str_contains($single, '<img ')
    && !str_contains($single, 'More exhibitions'), 'exhibitions: a single unillustrated story stands alone');
$empty = $indexView->render($tplPath, $emptyBuilt);
check(str_contains($empty, 'No published exhibitions') && !str_contains($empty, '<a '),
    'exhibitions: a site without public pages renders an empty state without links');
