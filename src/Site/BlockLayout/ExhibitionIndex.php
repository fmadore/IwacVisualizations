<?php
declare(strict_types=1);

namespace IwacVisualizations\Site\BlockLayout;

use IwacVisualizations\Site\ExhibitionCatalog;
use IwacVisualizations\Site\Locale;
use Laminas\Form\Element\Select;
use Laminas\View\Renderer\PhpRenderer;
use Omeka\Api\Representation\SitePageBlockRepresentation;
use Omeka\Api\Representation\SitePageRepresentation;
use Omeka\Api\Representation\SiteRepresentation;

/**
 * Exhibitions index page block (`iwac-exhibitionIndex`).
 *
 * Server-renders the bilingual journal-contents front for IWAC's five curated
 * exhibitions without requiring client-side JavaScript. Destination links are
 * resolved strictly from published pages of the block's site, and documentary
 * thumbnails are fetched in one bounded public API search.
 *
 * Two optional admin settings: which exhibition leads the front (defaulting to
 * the Hajj chronology) and the heading level so the block fits the surrounding
 * page outline.
 */
class ExhibitionIndex extends AbstractIwacBlockLayout
{
    const SLUG = 'exhibition-index';

    public function form(
        PhpRenderer $view,
        SiteRepresentation $site,
        ?SitePageRepresentation $page = null,
        ?SitePageBlockRepresentation $block = null
    ) {
        $featured = new Select('o:block[__blockIndex__][o:data][featured]');
        $featured->setLabel('Featured exhibition'); // @translate
        $featured->setOption(
            'info',
            'Which exhibition opens the page as the lead story. If that destination page is unpublished on this site, the first published exhibition leads instead.' // @translate
        );
        $featured->setValueOptions(ExhibitionCatalog::adminFeaturedOptions(
            static fn (string $text): string => $view->translate($text)
        ));
        $featured->setValue(ExhibitionCatalog::featuredId(
            $block ? (string) $block->dataValue('featured', '') : null
        ));

        $levels = [];
        foreach (ExhibitionCatalog::HEADING_LEVELS as $level) {
            $levels[$level] = strtoupper($level);
        }
        $heading = new Select('o:block[__blockIndex__][o:data][heading_level]');
        $heading->setLabel('Title heading level'); // @translate
        $heading->setOption(
            'info',
            'Match the page outline: H2 when the block opens the page, one level below the heading of the section it sits in otherwise.' // @translate
        );
        $heading->setValueOptions($levels);
        $heading->setValue(ExhibitionCatalog::headingLevel(
            $block ? (string) $block->dataValue('heading_level', '') : null
        ));

        return parent::form($view, $site, $page, $block)
            . $view->formRow($featured)
            . $view->formRow($heading);
    }

    public function render(
        PhpRenderer $view,
        SitePageBlockRepresentation $block,
        $templateViewScript = null
    ) {
        $model = self::resolveForView(
            $view,
            $block,
            (string) $block->dataValue('featured', ''),
            (string) $block->dataValue('heading_level', '')
        );

        return $view->partial($templateViewScript ?: $this->templateViewScript(), [
            'block'    => $block,
            'model'    => $model,
            'instance' => 'exhibitions-' . $block->id(),
        ]);
    }

    /**
     * Resolve the block's published exhibitions and public thumbnails from the
     * current site and Omeka API.
     *
     * Used both by `render()` (passing `$block`, so destination pages come
     * directly from `$block->page()->site()->pages()`) and by the template when
     * invoked without `$block` (on the embed route or from a theme override),
     * where `$view->currentSite()` supplies the site when available.
     *
     * @return array{
     *     leadLevel: string,
     *     entryLevel: string,
     *     count: int,
     *     lead: array<string, string>|null,
     *     others: array<int, array<string, string>>
     * }
     */
    public static function resolveForView(
        PhpRenderer $view,
        ?SitePageBlockRepresentation $block = null,
        string $featured = '',
        string $headingLevel = ''
    ): array {
        $helpers = $view->getHelperPluginManager();

        $site = null;
        if ($block !== null) {
            // Omeka 4.2.1's docblock types page() inaccurately; verify at
            // runtime so PHPStan reads SitePageRepresentation cleanly.
            $page = $block->page();
            if ($page instanceof SitePageRepresentation) {
                $site = $page->site();
            }
        } elseif ($helpers->has('currentSite')) {
            try {
                $candidate = $view->currentSite();
                if (is_object($candidate)) {
                    $site = $candidate;
                }
            } catch (\Throwable $e) {
                $site = null;
            }
        }

        $sitePages = ($site !== null && method_exists($site, 'pages'))
            ? $site->pages()
            : [];

        $api = null;
        if ($helpers->has('api')) {
            try {
                $candidateApi = $view->api();
                if (is_object($candidateApi)) {
                    $api = $candidateApi;
                }
            } catch (\Throwable $e) {
                $api = null;
            }
        }

        $siteLocale = null;
        if ($helpers->has('siteSetting')) {
            try {
                $siteLocale = $view->siteSetting('locale');
            } catch (\Throwable $e) {
                $siteLocale = null;
            }
        }
        $globalLocale = null;
        if ($helpers->has('setting')) {
            try {
                $setting = $helpers->get('setting');
                if (is_callable($setting)) {
                    $globalLocale = $setting('locale');
                }
            } catch (\Throwable $e) {
                $globalLocale = null;
            }
        }
        $locale = Locale::language($siteLocale, $globalLocale);

        return ExhibitionCatalog::build(
            $sitePages,
            $api,
            $locale,
            $featured,
            $headingLevel,
            static fn (string $text): string => $view->translate($text)
        );
    }
}
