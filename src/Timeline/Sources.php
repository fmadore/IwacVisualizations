<?php
declare(strict_types=1);

namespace IwacVisualizations\Timeline;

use IwacVisualizations\Site\ItemValue;

/**
 * The documents a timeline draws on, for the source list under the block.
 *
 * The sheet stores media URLs, not item ids, but every image's caption cites
 * its document with a link to the IWAC item — `<a href="https://islam.zmo.de/
 * s/westafrica/item/8397">“El Hadj Alidou Kouanda…”, <i>Sidwaya</i>, …</a>` —
 * so the caption is where an event names its source. Links in the prose are
 * not sources: they point at index entries (places, people, organisations).
 * Resolving them needs neither the data generation nor a sheet column.
 *
 * A link may name the site with or without the `/s/` prefix, and the item by
 * its numeric id or by its `dcterms:identifier` (`/item/iwac-article-0000123`):
 * IWAC-SEO#8 makes both the public URL shapes, behind switches, so all four
 * forms are read as the same citation. An identifier is resolved through the
 * API, in one search for all of them; one that names no readable item drops
 * out, like a private one.
 */
final class Sources
{
    /**
     * An IWAC item page: `/s/<site>/item/<key>` or `/<site>/item/<key>`, never
     * the admin's or the API's own paths, which share the second shape.
     * Group 1 is the key: digits, or an IWAC accession number in any case
     * (`iwac-<kind>-<7 digits>`, the shape IWAC-SEO's routes accept; records
     * carry other identifiers too, Wikidata or ORCID, never in a page URL).
     */
    private const ITEM_LINK = '~href="https?://islam\.zmo\.de/(?:s/)?(?!(?:admin|api)/)[^/"?#]+/item/([0-9]+|(?i:iwac-[a-z]+-[0-9]{7}))/?"~';

    /** The property an identifier link is resolved on. */
    public const IDENTIFIER_TERM = 'dcterms:identifier';

    /**
     * IWAC-theme's masonry: MiniMasonry and the script that packs every
     * `.media-embed.layout-masonry` wall with it (the Media embed block's
     * "Masonry" template loads the same two). Without them the theme's
     * stylesheet still lays the wall out in CSS columns.
     */
    public const THEME_SCRIPTS = ['js/minimasonry.min.js', 'js/dist/media-masonry.min.js'];

    /**
     * The theme scripts to enqueue: both, when the site's theme ships them,
     * else none — a site on another theme gets no requests that would 404.
     *
     * @param string|null $themeRoot the site theme's directory on disk
     * @return string[] paths for `assetUrl()`, relative to the theme's asset/
     */
    public static function themeScripts(?string $themeRoot): array
    {
        if ($themeRoot === null) {
            return [];
        }
        foreach (self::THEME_SCRIPTS as $script) {
            if (!is_readable(rtrim($themeRoot, '/\\') . '/asset/' . $script)) {
                return [];
            }
        }
        return self::THEME_SCRIPTS;
    }

    /**
     * Item id => the ids of the events whose caption cites it, in the order
     * given (the first citation first).
     *
     * @param array{events?: array[]} $timeline
     * @return array<int, string[]>
     */
    public static function itemIds(array $timeline): array
    {
        $cited = [];
        foreach (self::citations($timeline) as [$key, $event]) {
            if (is_int($key)) {
                $cited[$key][] = $event;
            }
        }
        return self::distinct($cited);
    }

    /**
     * Identifier => the ids of the events whose caption cites the item by its
     * identifier rather than its number, in the order given.
     *
     * @param array{events?: array[]} $timeline
     * @return array<string, string[]>
     */
    public static function identifiers(array $timeline): array
    {
        $cited = [];
        foreach (self::citations($timeline) as [$key, $event]) {
            if (is_string($key)) {
                $cited[$key][] = $event;
            }
        }
        return self::distinct($cited);
    }

    /**
     * Every item link in the captions, in order: [key, event id], the key an
     * int for a numeric link and a string for an identifier link.
     *
     * @param array{events?: array[]} $timeline
     * @return list<array{0: int|string, 1: string}>
     */
    private static function citations(array $timeline): array
    {
        $citations = [];
        foreach ($timeline['events'] ?? [] as $event) {
            $caption = (string) ($event['media']['captionHtml'] ?? '');
            if ($caption === '' || !preg_match_all(self::ITEM_LINK, $caption, $match)) {
                continue;
            }
            foreach ($match[1] as $key) {
                $citations[] = [ctype_digit($key) ? (int) $key : $key, (string) $event['id']];
            }
        }
        return $citations;
    }

    /**
     * @template K of array-key
     * @param array<K, string[]> $cited
     * @return array<K, string[]>
     */
    private static function distinct(array $cited): array
    {
        return array_map(static function (array $events) {
            return array_values(array_unique($events));
        }, $cited);
    }

    /**
     * The cited items by id, in first-citation order, identifier links
     * resolved: [item id => citing event ids, the items the identifier search
     * already returned, by id]. An identifier no readable item carries drops
     * out; one that resolves to an item also cited by number merges with it.
     *
     * @param array{events?: array[]} $timeline
     * @return array{0: array<int, string[]>, 1: array<int, object>}
     */
    private static function resolve(array $timeline, object $api): array
    {
        $identifiers = array_keys(self::identifiers($timeline));
        if (!$identifiers) {
            return [self::itemIds($timeline), []];
        }
        $byIdentifier = self::lookup($identifiers, $api);
        $cited = [];
        $items = [];
        foreach (self::citations($timeline) as [$key, $event]) {
            if (is_string($key)) {
                $item = $byIdentifier[strtolower($key)] ?? null;
                if ($item === null) {
                    continue;
                }
                $key = (int) $item->id();
                $items[$key] = $item;
            }
            $cited[$key][] = $event;
        }
        return [self::distinct($cited), $items];
    }

    /**
     * The readable items carrying any of `$identifiers` as a
     * `dcterms:identifier` value, keyed by that value lower-cased (MySQL
     * compares them without case), from ONE search: the rows are joined by
     * `or`, so Omeka reuses a single values join for them.
     *
     * @param string[] $identifiers
     * @return array<string, object>
     */
    private static function lookup(array $identifiers, object $api): array
    {
        $property = [];
        foreach (array_values($identifiers) as $index => $identifier) {
            $property[] = ['joiner' => $index === 0 ? 'and' : 'or', 'property' => self::IDENTIFIER_TERM,
                'type' => 'eq', 'text' => $identifier];
        }
        $wanted = array_flip(array_map('strtolower', $identifiers));
        $found = [];
        foreach ($api->search('items', ['property' => $property])->getContent() as $item) {
            foreach ((array) $item->value(self::IDENTIFIER_TERM, ['all' => true]) as $value) {
                $text = strtolower(ItemValue::text($value));
                if (isset($wanted[$text]) && !isset($found[$text])) {
                    $found[$text] = $item;
                }
            }
        }
        return $found;
    }

    /**
     * The scholarship the exhibit recommends, as authored (`references` in
     * the bundle, from config/timelines.json): positive item ids, each once,
     * minus any the events' captions already cite — a work that is a source
     * is listed with the sources.
     *
     * @param array{events?: array[], references?: mixed} $timeline
     * @param array<int, string[]>|null $cited the captions' citations by id,
     *     identifier links resolved (`resolve()`); the numeric links alone
     *     when null
     * @return int[]
     */
    public static function referenceIds(array $timeline, ?array $cited = null): array
    {
        $ids = [];
        foreach (is_array($timeline['references'] ?? null) ? $timeline['references'] : [] as $id) {
            if (is_int($id) && $id > 0) {
                $ids[$id] = true;
            }
        }
        return array_keys(array_diff_key($ids, $cited ?? self::itemIds($timeline)));
    }

    /**
     * One card per cited item the API returns — a private or deleted item
     * simply drops out — ordered by the item's own date (a dateless item
     * last), then by its first citation.
     *
     * @param array{events?: array[]} $timeline
     * @param object $api Omeka's `api` view helper (its search())
     * @param callable|null $language item => BCP 47 code or '': IWAC-theme's
     *     ResourceLanguage helper when the site's theme has it, so a French
     *     title on the English site is read as French (WCAG 3.1.2)
     * @return array<int, array{id: int, url: string, title: string, lang: string, thumbnail: string, creators: string[], publisher: string, date: string, events: string[]}>
     */
    public static function cards(array $timeline, object $api, string $locale, ?callable $language = null): array
    {
        [$cited, $known] = self::resolve($timeline, $api);
        return self::build($cited, self::fetch(array_keys($cited), $api, $known), $locale, $language);
    }

    /**
     * The scientific references under the sources, as cards of the same
     * shape (`events` is empty: no event cites them). A reference names its
     * authors in `bibo:authorList`, its journal or press in
     * `dcterms:publisher`.
     *
     * @param array{events?: array[], references?: mixed} $timeline
     * @return array<int, array{id: int, url: string, title: string, lang: string, thumbnail: string, creators: string[], publisher: string, date: string, events: string[]}>
     */
    public static function referenceCards(array $timeline, object $api, string $locale, ?callable $language = null): array
    {
        [$cited, $known] = self::resolve($timeline, $api);
        $referenced = array_fill_keys(self::referenceIds($timeline, $cited), []);
        return self::build($referenced, self::fetch(array_keys($referenced), $api, $known), $locale, $language);
    }

    /**
     * Both lists — `cards()` and `referenceCards()` — from ONE API search
     * (two when a caption cites an item by identifier): the two id sets are
     * disjoint (a cited reference is listed with the sources), so a single
     * read of their union serves both.
     *
     * @param array{events?: array[], references?: mixed} $timeline
     * @return array{sources: array<int, array>, references: array<int, array>}
     */
    public static function lists(array $timeline, object $api, string $locale, ?callable $language = null): array
    {
        [$cited, $known] = self::resolve($timeline, $api);
        $referenced = array_fill_keys(self::referenceIds($timeline, $cited), []);
        $items = self::fetch(array_merge(array_keys($cited), array_keys($referenced)), $api, $known);
        return [
            'sources' => self::build($cited, $items, $locale, $language),
            'references' => self::build($referenced, $items, $locale, $language),
        ];
    }

    /**
     * The readable items among `$ids`, by id, in one search — none when
     * there is nothing to ask for. A private or deleted item is absent. An
     * item in `$known` (the identifier search returned it) is not read again.
     *
     * @param int[] $ids
     * @param array<int, object> $known
     * @return array<int, object>
     */
    private static function fetch(array $ids, object $api, array $known = []): array
    {
        $items = array_intersect_key($known, array_flip($ids));
        $missing = array_values(array_diff($ids, array_keys($items)));
        if (!$missing) {
            return $items;
        }
        foreach ($api->search('items', ['id' => $missing])->getContent() as $item) {
            $items[(int) $item->id()] = $item;
        }
        return $items;
    }

    /**
     * @param array<int, string[]> $cited item id => citing event ids, in order
     * @param array<int, object> $items the readable items, by id (`fetch()`)
     * @return array<int, array{id: int, url: string, title: string, lang: string, thumbnail: string, creators: string[], publisher: string, date: string, events: string[]}>
     */
    private static function build(array $cited, array $items, string $locale, ?callable $language): array
    {
        if (!$cited) {
            return [];
        }
        $order = array_flip(array_keys($cited));
        $cards = [];
        foreach ($cited as $id => $events) {
            $item = $items[$id] ?? null;
            if ($item === null) {
                continue;
            }
            $date = ItemValue::text($item->value('dcterms:date'));
            $creators = self::names($item, 'dcterms:creator') ?: self::names($item, 'bibo:authorList');
            $cards[] = [
                'id' => $id,
                'url' => (string) $item->url(),
                'title' => (string) $item->displayTitle(),
                'lang' => $language ? self::subtag((string) $language($item)) : '',
                // `large` (800px): a card is 15rem or wider, and a press page
                // keeps its own proportions in the masonry wall.
                'thumbnail' => (string) ($item->thumbnailDisplayUrl('large') ?? ''),
                'creators' => $creators,
                'publisher' => ItemValue::text($item->value('dcterms:publisher')),
                'date' => self::dateLabel($date, $locale),
                'sortDate' => $date,
                'events' => $events,
            ];
        }
        usort($cards, static function (array $a, array $b) use ($order) {
            return (($a['sortDate'] === '') <=> ($b['sortDate'] === ''))
                ?: strcmp($a['sortDate'], $b['sortDate'])
                ?: ($order[$a['id']] <=> $order[$b['id']]);
        });
        return array_map(static function (array $card) {
            unset($card['sortDate']);
            return $card;
        }, $cards);
    }

    /** @return string[] the term's non-empty values, as text */
    private static function names(object $item, string $term): array
    {
        return array_values(array_filter(array_map(
            [ItemValue::class, 'text'],
            (array) $item->value($term, ['all' => true])
        ), static function (string $name): bool {
            return $name !== '';
        }));
    }

    /** A bare language subtag ("fr", "dyu"), or '' for anything else. */
    private static function subtag(string $code): string
    {
        return preg_match('/^[a-z]{2,3}$/D', $code) ? $code : '';
    }

    /** An ISO date at its own precision, in the timeline's words; anything else as given. */
    private static function dateLabel(string $value, string $locale): string
    {
        $patterns = ['day' => '/^\d{4}-\d{2}-\d{2}$/D', 'month' => '/^\d{4}-\d{2}$/D', 'year' => '/^\d{4}$/D'];
        foreach ($patterns as $precision => $pattern) {
            if (preg_match($pattern, $value)) {
                return Catalog::dateLabel(['value' => $value, 'precision' => $precision], $locale) ?: $value;
            }
        }
        return $value;
    }
}
