<?php
declare(strict_types=1);

namespace IwacVisualizations\Site;

/**
 * The one place a page block is described.
 *
 * A block used to be declared in four unreconciled places: the invokable name
 * in `config/module.config.php`, the label + description + partial path in its
 * `BlockLayout` subclass, a SECOND copy of the label in
 * `EmbedController::BLOCKS`, and the `embedSlug` string in its template.
 * Nothing cross-checked them, and the failure mode was real: v1.21 shipped
 * `press-reprints` registered under the embed slug `press-reprints-detector`
 * while its partial was `press-reprints.phtml`, so every embed of that block
 * 500'd on a missing view script until v1.22.0.
 *
 * Now the slug is the spine. It is simultaneously:
 *   - the key of this table,
 *   - the `data-embed-slug` the block emits,
 *   - the embed route segment (`/s/:site/iwac-embed/<slug>`),
 *   - for the one block without a `shell` row, its partial name
 *     (`common/block-layout/<slug>`) — see `partialFor()`.
 *
 * `scripts/check-blocks.js` (part of `npm run build`) asserts that the config
 * invokables, the `BlockLayout` subclasses, the templates and this table all
 * still agree, so the next drift fails the build instead of the page.
 *
 * The `invokable` name stays literal in `config/module.config.php`: module
 * config is read while Omeka is still bootstrapping, before this class is
 * reliably autoloadable, so deriving it there would be fragile. The lint
 * script closes that loop instead.
 *
 * Labels and descriptions keep their `// @translate` markers here — that is
 * what Omeka's gettext extraction reads, and the msgids are unchanged from
 * when they lived on the subclasses, so `language/fr.po` keeps working.
 */
final class BlockRegistry
{
    /**
     * slug => [invokable, class, label, description, embedParam, shell].
     *
     * `shell` is the array `_generic` hands to `common/iwac-block-shell`:
     * `assets` (forwarded to `common/iwac-assets` — `blockCss`, `needs`,
     * `bundle`; a `needs` flag must be in `AssetPlan::FLAGS`), `blockClass`,
     * `loading` and the shell's other optional variables. Only those keys
     * reach anything: a `blockCss` one level too high is silently dropped,
     * which is how Periodicals Overview shipped without its stylesheet.
     * `tests/php/run.php` checks every key against what the partials read.
     * A row with no `shell` renders through its own template.
     *
     * Every block embeds: it is listed in the snippet gallery and served by
     * the `/iwac-embed/:block` route (tests/php/run.php fails on one that
     * cannot be). The route renders without `$block`, so a configured block
     * names its configuration in the URL: `embedParam` is that query
     * parameter, and its class implements `ConfiguredEmbed` to list the
     * choices and render one (`?timeline=hajj-bf`, `?preset=ocr`).
     */
    const BLOCKS = [
        'iwac-timeline' => [
            'invokable'   => 'timeline',
            'class'       => BlockLayout\IwacTimeline::class,
            'label'       => 'IWAC Timeline', // @translate
            'description' => 'Present an illustrated historical narrative with a date axis and a complete reading view.', // @translate
            'embedParam'  => 'timeline',
        ],
        'albani-sermons' => [
            'invokable'   => 'albaniSermons',
            'class'       => BlockLayout\AlbaniSermons::class,
            'label'       => 'Albani Zaria Sermons', // @translate
            'description' => 'Present the transcribed sermons and lessons of Shaykh Muhammad Auwal Albani Zaria as a guided exhibition: the recordings, their Hausa and Arabic vocabulary, the words used near terms for youth and for democracy and politics, the passages where the two meet, and the vocabulary that sets each recording apart. Passages are quoted only from public transcripts.', // @translate
            // Its own template (view/common/block-layout/albani-sermons.phtml):
            // it reads the block's Sections setting.
        ],
        'audiovisual-overview' => [
            'invokable'   => 'audiovisualOverview',
            'class'       => BlockLayout\AudiovisualOverview::class,
            'label'       => 'Audiovisual Overview', // @translate
            'description' => 'Compare collected recordings by source, country, duration and publication year, and see which catalogue fields are available.', // @translate
            'shell'       => [
                'assets' => [
                    'needs' => [
                        'chartOptions' => true,
                        // Also pulls faceted-chart.js, which the dual-measure panel uses.
                        'facetButtons' => true,
                        'table'        => true,
                    ],
                    'bundle' => 'audiovisual-overview',
                ],
                'blockClass' => 'iwac-vis-audiovisual-overview',
                'loading'    => 'Loading audiovisual overview', // @translate
            ],
        ],
        'collection-overview' => [
            'invokable'   => 'collectionOverview',
            'class'       => BlockLayout\CollectionOverview::class,
            'label'       => 'Collection Overview', // @translate
            'description' => 'Explore the collection by date, country, language, document type and source, with views of catalogue growth and frequently indexed entries.', // @translate
            'shell'       => [
                'assets' => [
                    'blockCss' => 'collection-overview',
                    'needs' => [
                        'maplibre'     => true,
                        'chartOptions' => true,
                        'facetButtons' => true,
                        'table'        => true,
                    ],
                    'bundle' => 'collection-overview',
                ],
                'blockClass' => 'iwac-vis-overview',
                'loading'    => 'Loading collection overview', // @translate
            ],
        ],
        // Configured (a heading level), so it keeps its own template; it
        // names nothing else, so its embed needs no parameter.
        'collection-intro' => [
            'invokable'   => 'collectionIntro',
            'class'       => BlockLayout\CollectionIntro::class,
            'label'       => 'Collection Introduction', // @translate
            'description' => 'Introduce the collection in five short animated chapters: what it holds, the countries it comes from, the years it covers, its languages and most frequently indexed entries, and the scholarship it gathers (left out of the animation when the data carries no bibliography). A guided reading for a homepage or an About page, with figures from the Collection Overview data; use the Collection Overview block to explore those data in depth.', // @translate
        ],
        'compare-newspapers' => [
            'invokable'   => 'compareNewspapers',
            'class'       => BlockLayout\CompareNewspapers::class,
            'label'       => 'Compare Newspapers', // @translate
            'description' => 'Compare two selections of newspaper articles or Islamic periodical issues by publication year, catalogue tags, vocabulary and available AI ratings. Choose a country or a single publication for each selection.', // @translate
            'shell'       => [
                'assets' => [
                    'blockCss' => 'compare-newspapers',
                    'needs' => [
                        'chartOptions' => true,
                        'maplibre'     => true,
                    ],
                    // The bundle: shared helpers (side colors + uid counter) first, then
                    // one module per panel, then the orchestrator, which dispatches into
                    // them via IWACVis.compareNewspapers. The file list and its order
                    // live in asset/js/bundles.json.
                    'bundle' => 'compare-newspapers',
                ],
                'blockClass' => 'iwac-vis-compare-newspapers',
                'loading'    => 'Loading newspaper comparison', // @translate
            ],
        ],
        'distinctive-vocabulary' => [
            'invokable'   => 'distinctiveVocabulary',
            'class'       => BlockLayout\DistinctiveVocabulary::class,
            'label'       => 'Distinctive Vocabulary', // @translate
            'description' => 'Find words used at higher relative rates in one country or decade than in the remaining newspaper articles. A second view identifies periods of increased use of subject tags. Statistical thresholds are explained alongside the charts.', // @translate
            'shell'       => [
                'assets' => [
                    'blockCss' => 'distinctive-vocabulary',
                    'needs' => [
                        'chartOptions' => true,
                        // Country / Decade switch on the keyness section.
                        'facetButtons' => true,
                    ],
                    'bundle' => 'distinctive-vocabulary',
                ],
                'blockClass' => 'iwac-vis-keyness',
                'loading'    => 'Loading distinctive vocabulary', // @translate
            ],
        ],
        'entity-networks' => [
            'invokable'   => 'entityNetworks',
            'class'       => BlockLayout\EntityNetworks::class,
            'label'       => 'Entity Networks', // @translate
            'description' => 'Explore links between people, organisations, places, subjects and events recorded on the same items. Shared records indicate catalogue associations, which require interpretation through the sources.', // @translate
            'shell'       => [
                'assets' => [
                    'blockCss' => 'entity-networks',
                    'needs' => [
                        // d3-force and MapLibre draw everything (issue #52).
                        'echarts' => false,
                        'maplibre' => true,
                        // The selected entry's neighbourhood graph.
                        'd3' => true,
                        'facetButtons' => true,
                    ],
                    'bundle' => 'entity-networks',
                ],
                'blockClass' => 'iwac-vis-networks',
                'loading'    => 'Loading entity networks', // @translate
            ],
        ],
        // Server-rendered editorial index of the five exhibitions (featured
        // choice + heading level), so it keeps its own template and needs no
        // embed parameter.
        'exhibition-index' => [
            'invokable'   => 'exhibitionIndex',
            'class'       => BlockLayout\ExhibitionIndex::class,
            'label'       => 'Exhibitions', // @translate
            'description' => 'Present the five curated IWAC exhibitions as an editorial broadsheet front with a featured lead story, archival page scans and links resolved strictly from published pages on the current site.', // @translate
        ],
        'index-overview' => [
            'invokable'   => 'indexOverview',
            'class'       => BlockLayout\IndexOverview::class,
            'label'       => 'Index Overview', // @translate
            'description' => 'Explore the catalogue index and the use of subject and place tags over time. Counts describe recorded associations rather than word occurrences in the original texts.', // @translate
            'shell'       => [
                'assets' => [
                    'blockCss' => 'index-overview',
                    'needs' => [
                        'maplibre'     => true,
                        'chartOptions' => true,
                        'facetButtons' => true,
                        'table'        => true,
                    ],
                    'bundle' => 'index-overview',
                ],
                'blockClass' => 'iwac-vis-index-overview',
                'loading'    => 'Loading index overview', // @translate
            ],
        ],
        'laicite' => [
            'invokable'   => 'laicite',
            'class'       => BlockLayout\Laicite::class,
            'label'       => 'Laïcité', // @translate
            'description' => 'Explore a dossier selected through the Laïcité subject tag and vocabulary in titles and available full text, including YouTube transcripts. Compare source types, terms in context, associated entries and AI ratings. Descriptive fields are excluded from vocabulary counts; extracts follow each field’s public status.', // @translate
            'shell'       => [
                'assets' => [
                    // Five sheets, in cascade order: the shell every view sits
                    // in, then the views. One 1,458-line file meant a change to
                    // the concordance scrolled past the arenas (C5).
                    'blockCss' => [
                        'laicite-shell',
                        'laicite-overview',
                        'laicite-concordance',
                        'laicite-lexicon',
                        'laicite-context',
                    ],
                    'needs' => [
                        'chartOptions' => true,
                        'facetButtons' => true,
                        // Timeline view — the annotated time series shared with Scary
                        // Terms; concordance view — the shared KWIC renderer; map
                        // view — the MapLibre stack.
                        'timeline'     => true,
                        'concordance'  => true,
                        'maplibre'     => true,
                        // The per-corpus table is built by hand (row-header + meter),
                        // but it borrows shared/table.js's card-role tagging so it
                        // collapses into labelled records on a phone like every other
                        // table in the module.
                        'table'        => true,
                    ],
                    // The bundle: i18n strings + stateless builders + the fourteen view
                    // modules + the controls row, then the orchestrator (which aliases
                    // the builders and reads the registered translations). The file
                    // list and its order live in asset/js/bundles.json.
                    'bundle' => 'laicite',
                ],
                'blockClass' => 'iwac-vis-laicite',
                'loading'    => 'Loading laïcité dossier', // @translate
            ],
        ],
        'lexical-metrics' => [
            'invokable'   => 'lexicalMetrics',
            'class'       => BlockLayout\LexicalMetrics::class,
            'label'       => 'Press Language', // @translate
            'description' => 'Compare estimated reading ease, vocabulary diversity and article length over time and by newspaper. Measures use extracted text; the charts explain the scores and their limitations.', // @translate
            'shell'       => [
                'assets' => [
                    'needs' => [
                        'chartOptions' => true,
                    ],
                    'bundle' => 'lexical-metrics',
                ],
                'blockClass' => 'iwac-vis-lexical-metrics',
                'loading'    => 'Loading press language metrics', // @translate
            ],
        ],
        'on-this-day' => [
            'invokable'   => 'onThisDay',
            'class'       => BlockLayout\OnThisDay::class,
            'label'       => 'On This Day', // @translate
            'description' => 'Show articles and periodical issues published on today’s date in earlier years. Switch between Gregorian and converted Islamic-calendar dates, and between list, decade, clipping and front-page layouts, with day-by-day navigation in the front page. Only records with suitable dates can appear.', // @translate
        ],
        'org-cooccurrence' => [
            'invokable'   => 'orgCooccurrence',
            'class'       => BlockLayout\OrgCooccurrence::class,
            'label'       => 'Islamic Organisations Co-occurrence', // @translate
            'description' => 'Compare pairs of words found near the names of selected Islamic organisations in newspaper articles. Darker cells indicate pairs found together in more articles.', // @translate
            'shell'       => [
                'assets' => [
                    'blockCss' => 'org-cooccurrence',
                    'needs' => [
                        'chartOptions' => true,
                    ],
                    'bundle' => 'org-cooccurrence',
                ],
                'blockClass' => 'iwac-vis-orgcooc',
                'loading'    => 'Loading organisation co-occurrences', // @translate
            ],
        ],
        'periodicals-landscape' => [
            'invokable'   => 'periodicalsLandscape',
            'class'       => BlockLayout\PeriodicalsLandscape::class,
            'label'       => 'Periodicals Semantic Landscape', // @translate
            'description' => 'Explore Islamic periodical issues arranged by an AI comparison of their tables of contents. Nearby points suggest issues to compare; positions and distances are approximate.', // @translate
            'shell'       => [
                'assets' => [
                    'needs' => [
                        // C.landscape — the UMAP scatter option the three landscape
                        // views share.
                        'chartOptions' => true,
                        'facetButtons' => true,
                    ],
                    'bundle' => 'semantic-landscape',
                ],
                'blockClass' => 'iwac-vis-periodicals-landscape',
                'loading'    => 'Loading semantic landscape', // @translate
            ],
        ],
        'periodicals-overview' => [
            'invokable'   => 'periodicalsOverview',
            'class'       => BlockLayout\PeriodicalsOverview::class,
            'label'       => 'Periodicals Overview', // @translate
            'description' => 'Explore Islamic periodical holdings by year, publication, country, language and catalogue subject, with vocabulary and statistically modelled themes. Gaps in the collection do not establish gaps in publication.', // @translate
            'shell'       => [
                'assets' => [
                    'blockCss' => 'periodicals-overview',
                    'needs' => [
                        'chartOptions' => true,
                    ],
                    'bundle' => 'periodicals-overview',
                ],
                'blockClass' => 'iwac-vis-periodicals-overview',
                'loading'    => 'Loading periodicals overview', // @translate
            ],
        ],
        // Configured (a preset and a heading level), so it keeps its own
        // template; an embed names the preset and takes the default level.
        'pipeline-explainer' => [
            'invokable'   => 'pipelineExplainer',
            'class'       => BlockLayout\PipelineExplainer::class,
            'label'       => 'Pipeline Explainer', // @translate
            'description' => 'Explain one IWAC processing workflow — topic modelling, OCR with AI, entity extraction and metadata enrichment, the Albani Zaria sermons analysis, tables of contents for Islamic publications, Ask AI, press attitudes, embeddings and reprint detection, or how places reach the maps — as a short animated diagram with captions. It uses illustrative examples and requests no data.', // @translate
            'embedParam'  => 'preset',
        ],
        'press-bylines' => [
            'invokable'   => 'pressBylines',
            'class'       => BlockLayout\PressBylines::class,
            'label'       => 'Press Bylines', // @translate
            'description' => 'Explore recorded journalists and press agencies, the share of articles with a byline, and their representation over time. A missing byline may reflect incomplete cataloguing.', // @translate
            'shell'       => [
                'assets' => [
                    'blockCss' => 'press-bylines',
                    'needs' => [
                        'chartOptions' => true,
                    ],
                    'bundle' => 'press-bylines',
                ],
                'blockClass' => 'iwac-vis-press-bylines',
                'loading'    => 'Loading press bylines', // @translate
            ],
        ],
        'press-reprints' => [
            'invokable'   => 'pressReprints',
            'class'       => BlockLayout\PressReprints::class,
            'label'       => 'Press Reprints', // @translate
            'description' => 'Find articles from different newspapers with highly similar AI text representations. These candidate pairs may indicate shared dispatches, communiqués or reprints; read both articles before concluding that copying occurred.', // @translate
            'shell'       => [
                'assets' => [
                    'blockCss' => 'press-reprints',
                    'needs' => [
                        'chartOptions' => true,
                        'table'        => true,
                    ],
                    'bundle' => 'press-reprints',
                ],
                'blockClass' => 'iwac-vis-reprints',
                'loading'    => 'Loading press reprints', // @translate
            ],
        ],
        'references-overview' => [
            'invokable'   => 'referencesOverview',
            'class'       => BlockLayout\ReferencesOverview::class,
            'label'       => 'References Overview', // @translate
            'description' => 'Explore the bibliography by publication date, type, language, associated country, author and subject. Additional views show authorship links, available full text, modelled themes and text similarity.', // @translate
            'shell'       => [
                'assets' => [
                    'needs' => [
                        'chartOptions' => true,
                        'maplibre'     => true,
                        // The author network's force graph (shared/graph-panel.js).
                        'd3'           => true,
                        // "Color by" switch on the semantic-landscape panel,
                        // language switch on the topics panel.
                        'facetButtons' => true,
                    ],
                    'bundle' => 'references-overview',
                ],
                'blockClass' => 'iwac-vis-references-overview',
                'loading'    => 'Loading references overview', // @translate
            ],
        ],
        'scary-terms' => [
            'invokable'   => 'scaryTerms',
            'class'       => BlockLayout\ScaryTerms::class,
            'label'       => 'Scary Terms', // @translate
            'description' => 'Explore selected vocabulary associated with radicalism and extremism in newspaper articles: occurrences, trends, countries, term pairs, surrounding vocabulary and tagged places. Counts describe language use, not the extremism of the people discussed.', // @translate
            'shell'       => [
                'assets' => [
                    'blockCss' => 'scary-terms',
                    'needs' => [
                        'chartOptions' => true,
                        // Word cloud view (issue #4) — the shared facet bar;
                        // Map view (issue #3) — the MapLibre stack.
                        'facetButtons' => true,
                        'maplibre'     => true,
                        // Trends view (issue #2) — the annotated time series now lives
                        // in shared/, shared with the Laïcité block (issue #14).
                        'timeline'     => true,
                    ],
                    // The bundle: i18n strings + stateless builders + the three view
                    // modules + the controls row, then the orchestrator (which aliases
                    // the builders and reads the registered translations). The file
                    // list and its order live in asset/js/bundles.json.
                    'bundle' => 'scary-terms',
                ],
                'blockClass' => 'iwac-vis-scary',
                'loading'    => 'Loading scary terms', // @translate
            ],
        ],
        'semantic-landscape' => [
            'invokable'   => 'semanticLandscape',
            'class'       => BlockLayout\SemanticLandscape::class,
            'label'       => 'Semantic Landscape', // @translate
            'description' => 'Explore newspaper articles arranged by an AI comparison of their full texts, with colours for country, decade or modelled topic. Nearby points suggest texts to compare; distances are approximate.', // @translate
            'shell'       => [
                'assets' => [
                    'needs' => [
                        // C.landscape — the UMAP scatter option the three landscape
                        // views share.
                        'chartOptions' => true,
                        'facetButtons' => true,
                    ],
                    'bundle' => 'semantic-landscape',
                ],
                'blockClass' => 'iwac-vis-semantic-landscape',
                'loading'    => 'Loading semantic landscape', // @translate
            ],
        ],
        'sentiment-atlas' => [
            'invokable'   => 'sentimentAtlas',
            'class'       => BlockLayout\SentimentAtlas::class,
            'label'       => 'Sentiment Atlas', // @translate
            'description' => 'Compare AI assessments of tone towards Islam and Muslims, their prominence in articles, and subjectivity. Views show changes over time, differences between sources and model agreement. Ratings require checking against the texts, especially for subjectivity.', // @translate
            'shell'       => [
                'assets' => [
                    'needs' => [
                        'maplibre'     => true,
                        'chartOptions' => true,
                        'facetButtons' => true,
                    ],
                    'bundle' => 'sentiment-atlas',
                ],
                'blockClass' => 'iwac-vis-sentiment-atlas',
                'loading'    => 'Loading sentiment atlas', // @translate
            ],
        ],
        'spatial-exploration' => [
            'invokable'   => 'spatialExploration',
            'class'       => BlockLayout\SpatialExploration::class,
            'label'       => 'Spatial Exploration', // @translate
            'description' => 'Map places linked through catalogue records, with filters for countries and associated people, organisations, subjects or events. Only places with coordinates appear; the map does not include every location mentioned in the texts.', // @translate
            'shell'       => [
                'assets' => [
                    'blockCss' => 'spatial-exploration',
                    'needs' => [
                        // A MapLibre map and DOM pickers only (issue #52).
                        'echarts' => false,
                        'maplibre' => true,
                    ],
                    'bundle' => 'spatial-exploration',
                ],
                'blockClass' => 'iwac-vis-spatial',
                'loading'    => 'Loading spatial exploration', // @translate
            ],
        ],
        'term-trends' => [
            'invokable'   => 'termTrends',
            'class'       => BlockLayout\TermTrends::class,
            'label'       => 'Term Trends', // @translate
            'description' => 'Compare the number or share of dated newspaper articles containing selected words. Search the frequent-word vocabulary and compare up to eight terms. Each word counts once per article, and only articles with usable processed text enter the calculation.', // @translate
            'shell'       => [
                'assets' => [
                    'blockCss' => 'term-trends',
                    'needs' => [
                        'chartOptions' => true,
                    ],
                    'bundle' => 'term-trends',
                ],
                'blockClass' => 'iwac-vis-ngram',
                'loading'    => 'Loading term trends', // @translate
            ],
        ],
        'topic-explorer' => [
            'invokable'   => 'topicExplorer',
            'class'       => BlockLayout\TopicExplorer::class,
            'label'       => 'Topic Explorer', // @translate
            'description' => 'Explore the themes a statistical topic model identifies in newspaper articles. Select a theme to examine its publication dates, countries, newspapers and example articles. Modelled themes differ from catalogue subject tags.', // @translate
            'shell'       => [
                'assets' => [
                    'blockCss' => 'topic-explorer',
                    'needs' => [
                        'chartOptions' => true,
                        'layout'       => true,
                        // Weighting switch on the topics-over-time panel (dominant
                        // topic vs probability-weighted prevalence).
                        'facetButtons' => true,
                        // The topic map is drawn by calling the BUILDER directly
                        // (`ns.chartOptions.treemap`, which `chartOptions` above already
                        // supplies), not by dispatching a layout slot. The per-topic
                        // detail slots (calendar heatmap, horizontal bar, similar items)
                        // are what `layout` is for: the shared-layout bundle carries
                        // every renderer.
                    ],
                    'bundle' => 'topic-explorer',
                ],
                'blockClass'   => 'iwac-vis-topic-explorer',
                'loading'      => 'Loading Topic Explorer', // @translate
                'loadingClass' => 'iwac-vis-topic-explorer__loading',
            ],
        ],
    ];

    /** Every registered slug, in declaration order. */
    public static function slugs(): array
    {
        return array_keys(self::BLOCKS);
    }

    /** One block's row, or null for an unknown slug. */
    public static function get(string $slug): ?array
    {
        return self::BLOCKS[$slug] ?? null;
    }

    /**
     * The partial a registered block renders through.
     *
     * A row with a `shell` declares its whole asset declaration here and
     * renders through `_generic`; a row without one has its own
     * `common/block-layout/<slug>.phtml`, because it does more than declare
     * (today only `on-this-day`, which reads its layout setting). The block
     * layouts, the embed view and the integration suite all ask this one
     * method, so the routing rule cannot drift between them.
     *
     * Throws on an unknown slug rather than building a path from it: the
     * slug reaches here from a URL on the embed route, and only registered
     * slugs may name a partial.
     */
    public static function partialFor(string $slug): string
    {
        $row = self::get($slug);
        if ($row === null) {
            throw new \InvalidArgumentException('Unknown IWAC block: ' . $slug);
        }
        return empty($row['shell'])
            ? 'common/block-layout/' . $slug
            : 'common/block-layout/_generic';
    }

    /**
     * The query parameter that names a configured block's configuration in
     * its embed URL, or null for a block that needs none.
     */
    public static function embedParam(string $slug): ?string
    {
        $param = self::get($slug)['embedParam'] ?? null;
        return is_string($param) && $param !== '' ? $param : null;
    }

    /**
     * `slug => label` for every block — all of them embed — as the embed
     * whitelist and the snippet gallery's listing. Doubles as the
     * directory-traversal guard for `common/block-layout/<slug>`, since only
     * known slugs resolve.
     */
    public static function embeddable(): array
    {
        return array_map(static fn (array $row): string => $row['label'], self::BLOCKS);
    }
}
