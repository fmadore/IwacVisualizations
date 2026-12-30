<?php
declare(strict_types=1);

namespace IwacVisualizations\Site\BlockLayout;

use IwacVisualizations\Site\Locale;
use IwacVisualizations\Timeline\Sources;
use IwacVisualizations\View\Helper\BatchReads;
use Laminas\Form\Element\MultiCheckbox;
use Laminas\View\Renderer\PhpRenderer;
use Omeka\Api\Representation\SitePageBlockRepresentation;
use Omeka\Api\Representation\SitePageRepresentation;
use Omeka\Api\Representation\SiteRepresentation;

/**
 * Albani Zaria sermons page block (issue #31). Label and description
 * resolve from `IwacVisualizations\Site\BlockRegistry::BLOCKS['albani-sermons']`.
 *
 * Its one setting is which sections it shows, so the exhibition can be
 * spread over a page and its sub-pages instead of one very long scroll.
 * Nothing ticked means every section: a block saved before the setting
 * existed renders as it always did.
 *
 * A block showing only some sections also learns where the others are: it
 * finds the pages of its site with an Albani block and hands the template a
 * list of pages and the sections each shows. The contents, the "How this
 * was made" link and the previous/next links at the foot use it, so an
 * editor only places blocks and never types a link. Ticking "Landing
 * page" (`overview`) needs no other page at all: the block holds the
 * whole exhibition as a summary and seven chapters, one at a time. The embed
 * route has no block and renders every section.
 */
class AlbaniSermons extends AbstractIwacBlockLayout
{
    const SLUG = 'albani-sermons';

    /**
     * The sections in page order. Keys must match `SECTIONS` in
     * asset/js/charts/albani-sermons.js (tests/php/run.php checks it); the
     * labels are the sections' English headings.
     */
    const SECTIONS = [
        'corpus'     => 'The recordings', // @translate
        'vocabulary' => 'Vocabulary', // @translate
        'entities'   => 'People and places', // @translate
        'youth'      => 'Youth', // @translate
        'politics'   => 'Democracy and politics', // @translate
        'overlap'    => 'Where youth meets politics', // @translate
        'keyness'    => 'What sets a recording apart', // @translate
        'rhetoric'   => 'Style and rhetoric', // @translate
        'method'     => 'How this exhibition was made', // @translate
        'references' => 'Scientific references', // @translate
    ];

    /**
     * The landing page's chapters, by their address key
     * (`?albani.chapter=<key>`). Must match `CHAPTERS` in
     * asset/js/charts/albani-sermons.js (tests/php/run.php checks it): the
     * server reads the key to render the reference list and to keep the
     * Pipeline Explainer to the landing page itself.
     */
    const CHAPTERS = ['recordings', 'vocabulary', 'entities', 'themes', 'rhetoric', 'method', 'references'];

    /**
     * The scholarship on Albani Zaria the exhibition recommends: IWAC
     * reference items, rendered as a ledger by the `references` section
     * (newest last, by the item's own date). Read through the API, so a
     * private or deleted item simply drops out. Like a timeline's
     * `references` in config/timelines.json, edit the list here.
     */
    const REFERENCES = [
        231105, // Thurston 2016, Salafism in Nigeria: the main study
        231106, // Thurston 2015, "Nigeria's Mainstream Salafis between Boko Haram and the State"
        231108, // Sounaye 2021, "Révolution salafiste en Afrique de l'Ouest"
        230958, // Sounaye 2026, "Salafi Revolution in West Africa"
        231100, // Thurston 2017, Boko Haram: The History of an African Jihadist Movement
        231102, // Renne 2018, Veils, Turbans, and Islamic Reform in Northern Nigeria
        231111, // Thurston 2020, "Sectarian Triangles"
        231110, // Thurston 2021, "Salafism and Violence in the African Sahel and Northern Nigeria"
        5345,   // Sounaye 2020, "Cross-Border Preaching between Northern Nigeria and Niger"
        231103, // Ben Amara 2020, The Izala Movement in Nigeria
    ];

    /**
     * Not a section: makes the block a landing page — a card per chapter
     * and collection figures, each chapter opening on the same page
     * at `?albani.chapter=<key>` (the chapters are `CHAPTERS` in the JS).
     * Listed first in the form; the JS knows it as `OVERVIEW`.
     */
    const OVERVIEW = 'overview';

    /**
     * The layout names a stored block may carry: the module registers
     * `iwac-albaniSermons` and keeps the bare name as an alias for blocks
     * saved before the rename (config/module.config.php). v2.7.0 compared
     * against the bare name alone, so no page ever found another.
     */
    const LAYOUTS = ['iwac-albaniSermons', 'albaniSermons'];

    public function form(PhpRenderer $view, SiteRepresentation $site,
        ?SitePageRepresentation $page = null, ?SitePageBlockRepresentation $block = null)
    {
        $options = [self::OVERVIEW => $view->translate('Landing page: a summary, with each chapter one click away')]; // @translate
        foreach (self::SECTIONS as $key => $label) {
            $options[$key] = $view->translate($label);
        }

        $select = new MultiCheckbox('o:block[__blockIndex__][o:data][sections]');
        $select->setLabel('Sections'); // @translate
        $select->setOption('info', 'Which sections this block shows. Leave all unticked to show the whole '
            . 'exhibition. To spread it over sub-pages, add this block to each page with the sections that '
            . 'page should show: the contents and the links between pages follow by themselves. Or tick '
            . '"Landing page" alone: the block shows the figures and a card for each '
            . 'chapter, and opens the chapter a reader picks on the same page, with no other page to '
            . 'create.'); // @translate
        $select->setValueOptions($options);
        // A saved block that ticked everything reads back as "all", so the
        // form shows what is stored rather than an equivalent.
        $select->setValue(self::sectionsOf($block));
        // Nothing ticked is a valid answer ("all"), so the element must not
        // insist on a value.
        $select->setUseHiddenElement(true);

        return parent::form($view, $site, $page, $block) . $view->formRow($select);
    }

    /**
     * What a block shows, in page order — `overview` first when ticked, then
     * its sections — with keys the JS no longer knows dropped. An empty list
     * means every section (nothing ticked, or every section and no summary).
     *
     * @return string[]
     */
    public static function sectionsOf(?object $block): array
    {
        $value = $block && method_exists($block, 'dataValue') ? $block->dataValue('sections', []) : [];
        $value = is_array($value) ? array_map('strval', $value) : [];
        $keys = array_values(array_intersect(array_keys(self::SECTIONS), $value));
        $overview = in_array(self::OVERVIEW, $value, true);
        if (!$overview && count($keys) === count(self::SECTIONS)) {
            return [];
        }
        return $overview ? array_merge([self::OVERVIEW], $keys) : $keys;
    }

    /**
     * Order and tidy the pages that hold Albani blocks: each page's sections
     * as one list (several blocks on a page add up; "all" is every key),
     * pages with nothing dropped, and the pages sorted by their first
     * section so the previous/next links follow the exhibition's order.
     *
     * Pure, so tests/php/run.php can exercise it without Omeka.
     *
     * @param array<int, array{url: string, title: string, current: bool, sections: array<int, string[]>}> $pages
     *        each page's blocks' section lists, as `sectionsOf()` returns them
     * @return array<int, array{url: string, title: string, current: bool, sections: string[]}>
     */
    public static function pageMap(array $pages): array
    {
        // The summary sorts first: a landing page opens the exhibition.
        $known = array_merge([self::OVERVIEW], array_keys(self::SECTIONS));
        $order = array_flip($known);
        $out = [];
        foreach ($pages as $page) {
            $keys = [];
            foreach ($page['sections'] as $blockSections) {
                $keys = array_merge($keys, $blockSections === [] ? array_keys(self::SECTIONS) : $blockSections);
            }
            $keys = array_values(array_intersect($known, $keys));
            if ($keys === []) {
                continue;
            }
            $out[] = [
                'url'      => $page['url'],
                'title'    => $page['title'],
                'current'  => $page['current'],
                'sections' => $keys,
            ];
        }
        usort($out, function (array $a, array $b) use ($order): int {
            return $order[$a['sections'][0]] <=> $order[$b['sections'][0]];
        });
        return $out;
    }

    /**
     * The pages of this block's site that hold Albani blocks, for a block
     * that shows only some sections. Empty for a block that shows them all,
     * which needs no links elsewhere, and on any failure: the block then
     * links only within its own page.
     *
     * @return array<int, array{url: string, title: string, current: bool, sections: string[]}>
     */
    private function sitePages(PhpRenderer $view, SitePageBlockRepresentation $block): array
    {
        if (self::sectionsOf($block) === []) {
            return [];
        }
        // Omeka 4.2.1 documents page() as returning the site; it returns the
        // page. Checked, so PHPStan reads the real type and a future core
        // that changes it degrades to same-page links instead of a fatal.
        $current = $block->page();
        if (!$current instanceof SitePageRepresentation) {
            return [];
        }
        try {
            $batch = $view->getHelperPluginManager()->get('iwacBatchReads');
            $pages = $batch instanceof BatchReads
                ? $batch->pagesWithBlocks((int) $current->site()->id(), self::LAYOUTS)
                : [];
        } catch (\Throwable $e) {
            return [];
        }
        $found = [];
        foreach ($pages as $page) {
            $sections = [];
            foreach ($page->blocks() as $other) {
                if (in_array($other->layout(), self::LAYOUTS, true)) {
                    $sections[] = self::sectionsOf($other);
                }
            }
            $found[] = [
                'url'      => $page->siteUrl(),
                'title'    => $page->title(),
                'current'  => $page->id() === $current->id(),
                'sections' => $sections,
            ];
        }
        return self::pageMap($found);
    }

    /**
     * The chapter `?albani.chapter=` opens, or '' for none or an unknown
     * key (the JS then shows the landing page too). PHP turns the dot of a
     * query name into an underscore, so both spellings are read.
     *
     * @param array<string, mixed> $query the request's query parameters
     */
    public static function chapterIn(array $query): string
    {
        foreach (['albani.chapter', 'albani_chapter'] as $name) {
            $key = $query[$name] ?? null;
            if (is_string($key) && in_array($key, self::CHAPTERS, true)) {
                return $key;
            }
        }
        return '';
    }

    /**
     * The request's query parameters, through Omeka's `params` view helper
     * (none when a renderer lacks it, as tests/integration's does).
     *
     * @return array<string, mixed>
     */
    public static function query(PhpRenderer $view): array
    {
        try {
            $params = $view->plugin('params');
        } catch (\Throwable $e) {
            return [];
        }
        return method_exists($params, 'fromQuery') ? (array) $params->fromQuery() : [];
    }

    /**
     * Whether this block shows the one-section chapter `$key` (the
     * references): every section when nothing is ticked, the ticked ones
     * otherwise — and on a landing page, the chapter the address opens.
     *
     * @param string[] $sections what `sectionsOf()` returns
     */
    public static function shows(array $sections, string $key, string $chapter): bool
    {
        if ($sections === []) {
            return true;
        }
        if (in_array($key, $sections, true)) {
            return true;
        }
        // The references chapter holds the references section alone.
        return in_array(self::OVERVIEW, $sections, true) && $chapter === $key;
    }

    /**
     * Whether a page holds an Albani landing block with one of its chapters
     * open: the page then reads as that chapter, and the Pipeline Explainer
     * placed on it stays on the landing page itself.
     *
     * @param object $page the block's page (SitePageRepresentation)
     * @param array<string, mixed> $query the request's query parameters
     */
    public static function chapterOpenOn(object $page, array $query): bool
    {
        if (self::chapterIn($query) === '' || !method_exists($page, 'blocks')) {
            return false;
        }
        foreach ($page->blocks() as $other) {
            if (in_array($other->layout(), self::LAYOUTS, true)
                && in_array(self::OVERVIEW, self::sectionsOf($other), true)) {
                return true;
            }
        }
        return false;
    }

    public function render(PhpRenderer $view, SitePageBlockRepresentation $block,
        $templateViewScript = null)
    {
        $sections = self::sectionsOf($block);
        $chapter = self::chapterIn(self::query($view));
        return $view->partial($templateViewScript ?: $this->templateViewScript(), [
            'block'      => $block,
            'sections'   => $sections,
            'pages'      => $this->sitePages($view, $block),
            'recordingsChapter' => $chapter === 'recordings' && in_array(self::OVERVIEW, $sections, true),
            'references' => self::shows($sections, 'references', $chapter)
                ? $this->referenceCards($view)
                : [],
        ]);
    }

    /**
     * The `REFERENCES` items the reader may see, in the timeline's card
     * shape (Timeline\Sources), for the ledger the template prints.
     *
     * @return array<int, array<string, mixed>>
     */
    private function referenceCards(PhpRenderer $view): array
    {
        $helpers = $view->getHelperPluginManager();
        $language = $helpers->has('ResourceLanguage') ? $helpers->get('ResourceLanguage') : null;
        try {
            return Sources::referenceCards(['references' => self::REFERENCES], $view->api(),
                Locale::language($helpers->get('siteSetting')('locale'), $helpers->get('setting')('locale')),
                $language, $helpers->get('iwacBatchReads'));
        } catch (\Throwable $e) {
            return [];
        }
    }
}
