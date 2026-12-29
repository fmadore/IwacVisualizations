<?php
declare(strict_types=1);

namespace IwacVisualizations\Site;

/**
 * Curated catalogue and visibility-safe resolver for the Exhibitions front block.
 *
 * Keeps the five exhibitions' slugs, representative public item IDs, editorial
 * datelines and bilingual descriptions in one pure class (mirroring
 * `CollectionIntroText` and `PipelinePresets`), so PHP behavioral tests can
 * exercise every visibility, thumbnail, ordering and translation invariant
 * without booting Omeka.
 *
 * Visibility rules enforced here:
 *   - Destination links come ONLY from published pages (`isPublic() === true`)
 *     returned by the site's pages collection. Unpublished or missing pages
 *     drop out completely.
 *   - Documentary thumbnails come ONLY from one bounded Omeka API search
 *     (`id`, `is_public => true`, `limit`, no `page` parameter, never N+1).
 *     Private items, items whose primary media is private (when no explicit
 *     thumbnail asset is set), and unavailable thumbnails are skipped cleanly;
 *     no hardcoded image files or private metadata are ever exposed.
 */
final class ExhibitionCatalog
{
    /** Default exhibition that leads the broadsheet front when published. */
    const DEFAULT_FEATURED = 'hajj-bf';

    /** Heading levels an editor may choose for the lead exhibition title. */
    const HEADING_LEVELS = ['h2', 'h3', 'h4'];

    /**
     * h2: the Exhibitions page itself carries the <h1>, so the lead exhibition
     * and the "More exhibitions" divider open directly beneath it at h2, with
     * the secondary exhibitions at h3.
     */
    const DEFAULT_HEADING_LEVEL = 'h2';

    /**
     * The five curated exhibitions in canonical display order.
     *
     * Every translatable literal sits on its own line ending in `// @translate`
     * so `scripts/extract-pot.js` extracts every msgid reliably. Invariant
     * spans (`1940–2013`, `1970–2016`) and proper place names
     * shared identically by English and French (`Burkina Faso`, `Côte d’Ivoire`,
     * `Nigeria`) are kept out of the PO catalogue deliberately.
     */
    const EXHIBITIONS = [
        'hajj-bf' => [
            'slugs'           => ['en' => 'hajj-bf', 'fr' => 'hadj-bf'],
            'itemId'          => 8397,
            'title'           => 'The Hajj in Burkina Faso', // @translate
            'format'          => 'Chronology', // @translate
            'period'          => '1940–2013',
            'translatePeriod' => false,
            'place'           => 'Burkina Faso',
            'translatePlace'  => false,
            'description'     => 'How did travel to Mecca change from overland journeys to organised flights?', // @translate
        ],
        'integrisme-cote-d-ivoire' => [
            'slugs'           => ['en' => 'integrisme-cote-d-ivoire', 'fr' => 'integrisme-cote-d-ivoire'],
            'itemId'          => 6259,
            'title'           => '“Intégrisme” in the Ivorian Press', // @translate
            'format'          => 'Press dossier', // @translate
            'period'          => '1990s', // @translate
            'translatePeriod' => true,
            'place'           => 'Côte d’Ivoire',
            'translatePlace'  => false,
            'description'     => 'Trace the political uses of the term “intégrisme” in debates of the 1990s.', // @translate
        ],
        'secularism' => [
            'slugs'           => ['en' => 'secularism', 'fr' => 'laicite'],
            'itemId'          => 77904,
            'title'           => 'Secularism and Laïcité', // @translate
            'format'          => 'Thematic dossier', // @translate
            'period'          => 'Six decades', // @translate
            'translatePeriod' => true,
            'place'           => 'West Africa', // @translate
            'translatePlace'  => true,
            'description'     => 'Compare six decades of debate on religion in public life.', // @translate
        ],
        'student-activism-bf' => [
            'slugs'           => ['en' => 'student-activism-bf', 'fr' => 'militantisme-islamique-etudiant'],
            'itemId'          => 8464,
            'title'           => 'Muslim Student Activism in Burkina Faso', // @translate
            'format'          => 'Chronology', // @translate
            'period'          => '1970–2016',
            'translatePeriod' => false,
            'place'           => 'Burkina Faso',
            'translatePlace'  => false,
            'description'     => 'From the first groups of young Muslims to the thirtieth anniversary of the AEEMB.', // @translate
        ],
        'albani-zaria-sermons' => [
            'slugs'           => ['en' => 'albani-zaria-sermons', 'fr' => 'sermons-albani-zaria'],
            'itemId'          => 15850,
            'title'           => 'The Sermons of Shaykh Albani Zaria', // @translate
            'format'          => 'Hausa sermons', // @translate
            'period'          => 'Recordings', // @translate
            'translatePeriod' => true,
            'place'           => 'Nigeria',
            'translatePlace'  => false,
            'description'     => 'Explore the preacher’s vocabulary and rhetorical techniques in his Hausa sermons.', // @translate
        ],
    ];

    /**
     * Canonical exhibition keys in declaration order.
     *
     * @return string[]
     */
    public static function ids(): array
    {
        return array_keys(self::EXHIBITIONS);
    }

    /** Valid featured exhibition key, or the default (`hajj-bf`). */
    public static function featuredId(?string $value): string
    {
        return is_string($value) && isset(self::EXHIBITIONS[$value])
            ? $value
            : self::DEFAULT_FEATURED;
    }

    /** Whitelisted heading level (`h2`–`h4`), never interpolated raw. */
    public static function headingLevel(?string $level): string
    {
        return in_array($level, self::HEADING_LEVELS, true)
            ? $level
            : self::DEFAULT_HEADING_LEVEL;
    }

    /** Secondary exhibition heading level, one step below the section heading. */
    public static function secondaryHeadingLevel(string $leadLevel): string
    {
        $valid = self::headingLevel($leadLevel);
        return 'h' . min(6, (int) substr($valid, 1) + 1);
    }

    /**
     * Value options for the admin block form's "Featured exhibition" selector.
     *
     * @param callable(string): string $translate
     * @return array<string, string>
     */
    public static function adminFeaturedOptions(callable $translate): array
    {
        $options = [];
        foreach (self::EXHIBITIONS as $id => $def) {
            $options[$id] = $translate($def['title']);
        }
        return $options;
    }

    /**
     * Match curated exhibitions against published pages on the current site.
     *
     * Fails closed: a page that does not report `isPublic() === true`, or lacks
     * a non-empty `siteUrl()`, is never resolved. When both EN and FR slugs
     * somehow exist on one site, the site's active language wins.
     *
     * @param iterable<mixed> $sitePages SitePageRepresentation instances from `$site->pages()`
     * @param string $locale `en` or `fr`
     * @return array<string, array{url: string, title: string}> keyed by canonical exhibition id
     */
    public static function resolvePages(iterable $sitePages, string $locale): array
    {
        $lang = in_array($locale, Locale::LANGUAGES, true) ? $locale : 'en';
        $fallbackLang = Locale::other($lang);

        $publishedBySlug = [];
        foreach ($sitePages as $page) {
            if (!is_object($page)) {
                continue;
            }
            if (!method_exists($page, 'isPublic') || $page->isPublic() !== true) {
                continue;
            }
            if (!method_exists($page, 'slug') || !method_exists($page, 'siteUrl')) {
                continue;
            }
            $slug = strtolower(trim((string) $page->slug()));
            if ($slug === '' || isset($publishedBySlug[$slug])) {
                continue;
            }
            $url = trim((string) $page->siteUrl());
            if ($url === '') {
                continue;
            }
            $title = method_exists($page, 'title') ? trim((string) $page->title()) : '';
            $publishedBySlug[$slug] = [
                'url'   => $url,
                'title' => $title,
            ];
        }

        if (!$publishedBySlug) {
            return [];
        }

        $resolved = [];
        foreach (self::EXHIBITIONS as $id => $def) {
            $candidates = array_values(array_unique([
                strtolower($def['slugs'][$lang]),
                strtolower($def['slugs'][$fallbackLang]),
            ]));
            foreach ($candidates as $slug) {
                if (isset($publishedBySlug[$slug])) {
                    $resolved[$id] = $publishedBySlug[$slug];
                    break;
                }
            }
        }
        return $resolved;
    }

    /**
     * Look up public Omeka thumbnails for `$itemIds` in ONE bounded API search.
     *
     * Passes `id`, `is_public => true` and `limit => count($ids)` with no
     * `page` parameter (avoiding count-query overhead and N+1 reads). Re-checks
     * each returned item's public flag and primary-media visibility so a
     * privileged admin session can never leak a private record or private file.
     * On any API error or missing thumbnail, the item is simply skipped.
     *
     * @param int[] $itemIds
     * @param object|null $api Omeka `api` view helper or ApiManager exposing `search()`
     * @return array<int, array{url: string, caption: string}>
     */
    public static function fetchThumbnails(array $itemIds, ?object $api): array
    {
        if ($api === null || !method_exists($api, 'search')) {
            return [];
        }
        $ids = [];
        foreach ($itemIds as $id) {
            if (is_int($id) && $id > 0) {
                $ids[$id] = true;
            }
        }
        $uniqueIds = array_keys($ids);
        if (!$uniqueIds) {
            return [];
        }

        try {
            $response = $api->search('items', [
                'id'        => $uniqueIds,
                'is_public' => true,
                'limit'     => count($uniqueIds),
            ]);
            if (!is_object($response) || !method_exists($response, 'getContent')) {
                return [];
            }
            $content = $response->getContent();
            if (!is_iterable($content)) {
                return [];
            }
        } catch (\Throwable $e) {
            return [];
        }

        $thumbnails = [];
        foreach ($content as $item) {
            if (!is_object($item) || !method_exists($item, 'id')) {
                continue;
            }
            $itemId = (int) $item->id();
            if (!isset($ids[$itemId])) {
                continue;
            }
            $url = self::publicThumbnailUrl($item);
            if ($url === '') {
                continue;
            }
            $caption = method_exists($item, 'displayTitle')
                ? trim((string) $item->displayTitle())
                : '';
            $thumbnails[$itemId] = [
                'url'     => $url,
                'caption' => $caption,
            ];
        }
        return $thumbnails;
    }

    /**
     * Extract a public thumbnail URL from an item representation, or '' when
     * the item or its primary media is private or has no usable derivative.
     */
    private static function publicThumbnailUrl(object $item): string
    {
        if (!method_exists($item, 'isPublic') || $item->isPublic() !== true) {
            return '';
        }
        // When no explicit public thumbnail asset is assigned to the item,
        // verify the primary media itself is public so a logged-in admin does
        // not render a private media file's thumbnail on a public page.
        $hasAsset = method_exists($item, 'thumbnail') && $item->thumbnail() !== null;
        if (!$hasAsset && method_exists($item, 'primaryMedia')) {
            $media = $item->primaryMedia();
            if ($media === null) {
                return '';
            }
            if (is_object($media) && method_exists($media, 'isPublic') && $media->isPublic() !== true) {
                return '';
            }
        }
        if (!method_exists($item, 'thumbnailDisplayUrl')) {
            return '';
        }
        $url = (string) $item->thumbnailDisplayUrl('large');
        if ($url === '') {
            $url = (string) $item->thumbnailDisplayUrl('medium');
        }
        return self::safeThumbnailUrl($url);
    }

    /**
     * Allow same-origin relative paths and plain http(s) URLs without embedded
     * credentials or control characters; refuse everything else.
     */
    public static function safeThumbnailUrl(string $url): string
    {
        if ($url === '' || preg_match('/[\x00-\x1F\x7F\s]/', $url) === 1) {
            return '';
        }
        if (str_starts_with($url, '/') && !str_starts_with($url, '//')) {
            return $url;
        }
        $parts = parse_url($url);
        if (!is_array($parts)) {
            return '';
        }
        $scheme = strtolower((string) ($parts['scheme'] ?? ''));
        if ($scheme !== 'https' && $scheme !== 'http') {
            return '';
        }
        if (empty($parts['host']) || isset($parts['user']) || isset($parts['pass'])) {
            return '';
        }
        return $url;
    }

    /**
     * Build the complete server-rendered view model for the Exhibitions block.
     *
     * @param iterable<mixed> $sitePages
     * @param object|null $api
     * @param string $locale `en` or `fr`
     * @param string|null $featured admin-selected exhibition key (defaults to `hajj-bf`)
     * @param string|null $headingLevel admin-selected heading level (`h2`–`h4`)
     * @param callable(string): string $translate
     * @return array{
     *     leadLevel: string,
     *     entryLevel: string,
     *     count: int,
     *     lead: array<string, string>|null,
     *     others: array<int, array<string, string>>
     * }
     */
    public static function build(
        iterable $sitePages,
        ?object $api,
        string $locale,
        ?string $featured,
        ?string $headingLevel,
        callable $translate
    ): array {
        $leadLevel = self::headingLevel($headingLevel);
        $entryLevel = self::secondaryHeadingLevel($leadLevel);
        $resolvedPages = self::resolvePages($sitePages, $locale);

        if (!$resolvedPages) {
            return [
                'leadLevel'  => $leadLevel,
                'entryLevel' => $entryLevel,
                'count'      => 0,
                'lead'       => null,
                'others'     => [],
            ];
        }

        // Order: requested featured exhibition first (when published), then the
        // remaining published exhibitions in canonical order. If the chosen
        // feature is unpublished, the first published exhibition leads.
        $preferredId = self::featuredId($featured);
        $orderedIds = [];
        if (isset($resolvedPages[$preferredId])) {
            $orderedIds[] = $preferredId;
        }
        foreach (array_keys($resolvedPages) as $id) {
            if ($id !== $preferredId) {
                $orderedIds[] = $id;
            }
        }

        $itemIds = [];
        foreach ($orderedIds as $id) {
            $itemIds[] = self::EXHIBITIONS[$id]['itemId'];
        }
        $thumbnails = self::fetchThumbnails($itemIds, $api);

        $entries = [];
        foreach ($orderedIds as $index => $id) {
            $def = self::EXHIBITIONS[$id];
            $page = $resolvedPages[$id];
            $thumb = $thumbnails[$def['itemId']] ?? null;
            $entries[] = [
                'id'          => $id,
                'number'      => sprintf('%02d', $index + 1),
                'url'         => $page['url'],
                'title'       => $page['title'] !== '' ? $page['title'] : $translate($def['title']),
                'format'      => $translate($def['format']),
                'period'      => $def['translatePeriod'] ? $translate($def['period']) : $def['period'],
                'place'       => $def['translatePlace'] ? $translate($def['place']) : $def['place'],
                'description' => $translate($def['description']),
                'thumbnail'   => $thumb ? $thumb['url'] : '',
                'caption'     => $thumb ? $thumb['caption'] : '',
            ];
        }

        return [
            'leadLevel'  => $leadLevel,
            'entryLevel' => $entryLevel,
            'count'      => count($entries),
            'lead'       => $entries[0],
            'others'     => array_slice($entries, 1),
        ];
    }
}
