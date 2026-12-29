<?php
declare(strict_types=1);

// Dependency-free behavioral smoke tests. Minimal framework stubs let the
// module's pure contracts run on CI without bundling Omeka's Laminas/PSR
// dependencies inside the module (which would collide with Omeka at runtime).

namespace Laminas\Mvc {
    class MvcEvent {}
}

namespace Laminas\Mvc\Controller {
    abstract class AbstractActionController {}
}

namespace Laminas\EventManager {
    interface SharedEventManagerInterface {}

    class Event
    {
        private $params;

        public function __construct(array $params = [])
        {
            $this->params = $params;
        }

        public function getParam(string $name)
        {
            return $this->params[$name] ?? null;
        }

        public function setParam(string $name, $value): void
        {
            $this->params[$name] = $value;
        }
    }
}

namespace Omeka\Module {
    abstract class AbstractModule
    {
        public function onBootstrap(\Laminas\Mvc\MvcEvent $event): void {}
    }
}

namespace Omeka\Job {
    /**
     * Enough of Omeka's AbstractJob for SyncData::perform() to run: the
     * service locator, the job entity it reads an id from, the argument bag
     * and the stop flag. Real Omeka gives all four; stubbing them is what
     * lets the archive handling be tested without a database (B3 (1)).
     */
    abstract class AbstractJob
    {
        protected $job;
        private $services;
        private $args;
        public $stopAfter = null;
        public $stopCalls = 0;

        public function __construct($services = null, array $args = [], $job = null)
        {
            $this->services = $services;
            $this->args = $args;
            $this->job = $job;
        }

        public function getServiceLocator()
        {
            return $this->services;
        }

        public function getArg($name, $default = null)
        {
            return $this->args[$name] ?? $default;
        }

        /**
         * False, unless a test asked to stop at the Nth call - which is how
         * the "stop requested before swap" branch is reached deliberately
         * rather than by timing.
         */
        public function shouldStop()
        {
            $this->stopCalls++;
            return $this->stopAfter !== null && $this->stopCalls > $this->stopAfter;
        }
    }
}

namespace Omeka\Api\Representation {
    abstract class AbstractResourceEntityRepresentation {}
}

namespace Laminas\View\Renderer {
    class PhpRenderer
    {
        public $lastPartial;
        public $lastVariables;

        public function partial(string $name, array $variables = []): string
        {
            $this->lastPartial = $name;
            $this->lastVariables = $variables;
            return $name;
        }
    }
}

namespace Omeka\Site\ResourcePageBlockLayout {
    interface ResourcePageBlockLayoutInterface
    {
        public function getLabel(): string;
        public function getCompatibleResourceNames(): array;
        public function render(
            \Laminas\View\Renderer\PhpRenderer $view,
            \Omeka\Api\Representation\AbstractResourceEntityRepresentation $resource
        ): string;
    }
}

namespace Omeka\Site\BlockLayout {
    // Enough of core's base class to load the module's block layouts for
    // their pure statics (AlbaniSermons::pageMap, ::sectionsOf).
    abstract class AbstractBlockLayout {}
}

namespace {
    use IwacVisualizations\Controller\Admin\DataController;
    use IwacVisualizations\Job\SyncData;
    use IwacVisualizations\Module;
    use IwacVisualizations\Mvc\EmbedFramingListener;
    use IwacVisualizations\Sentiment\Centralite;
    use IwacVisualizations\Sentiment\Polarite;
    use IwacVisualizations\Sentiment\Subjectivite;
    use IwacVisualizations\Site\AssetPlan;
    use IwacVisualizations\Site\BlockRegistry;
    use IwacVisualizations\Site\PipelinePresets;
    use IwacVisualizations\Site\CollectionIntroText;
    use IwacVisualizations\Site\EmbedBrand;
    use IwacVisualizations\Site\ItemValue;
    use IwacVisualizations\Site\Locale;
    use IwacVisualizations\Site\ResourcePageBlockLayout\SentimentExtractor;
    use IwacVisualizations\Site\ResourcePageBlockLayout\Visualizations;
    use Laminas\EventManager\Event;
    use Laminas\View\Renderer\PhpRenderer;
    use Omeka\Api\Representation\AbstractResourceEntityRepresentation;

    $root = dirname(__DIR__, 2);
    // A warning or deprecation the module raises fails the run, not just prints.
    require $root . '/tests/lib/strict-errors.php';
    require $root . '/src/Sentiment/Polarite.php';
    require $root . '/src/Sentiment/Centralite.php';
    require $root . '/src/Sentiment/Subjectivite.php';
    require $root . '/src/Mvc/EmbedFramingListener.php';
    // Do not preload ModelRegistry: constructing Module must work before its
    // namespace autoloader is registered during a real Omeka cold boot.
    require $root . '/Module.php';
    $coldModule = new \IwacVisualizations\Module();
    require $root . '/src/Site/BlockRegistry.php';
    require $root . '/src/Site/AssetPlan.php';
    require $root . '/src/Site/PipelinePresets.php';
    require $root . '/src/Site/BlockLayout/AbstractIwacBlockLayout.php';
    require $root . '/src/Site/BlockLayout/AlbaniSermons.php';
    require $root . '/src/Site/BlockLayout/CollectionIntro.php';
    require $root . '/src/Site/CollectionIntroText.php';
    require $root . '/src/Site/EmbedBrand.php';
    require $root . '/src/Site/ItemValue.php';
    require $root . '/src/Site/Locale.php';
    require $root . '/src/Site/ResourcePageBlockLayout/SentimentExtractor.php';
    require $root . '/src/Site/ResourcePageBlockLayout/Visualizations.php';
    require $root . '/src/Controller/Admin/DataController.php';
    require $root . '/src/Data/Deployment.php';
    require $root . '/src/Data/Manifest.php';
    require $root . '/src/Job/SyncData.php';

    $failures = [];
    $checks = 0;

    function check(bool $condition, string $message): void
    {
        global $failures, $checks;
        $checks++;
        if (!$condition) {
            $failures[] = $message;
        }
    }

    final class FakeLinkedResource
    {
        private $id;
        private $title;

        public function __construct(int $id, string $title)
        {
            $this->id = $id;
            $this->title = $title;
        }

        public function id(): int
        {
            return $this->id;
        }

        /** How many times any linked resource was asked for its title. */
        public static int $titleReads = 0;

        public function displayTitle(): string
        {
            self::$titleReads++;
            return $this->title;
        }
    }

    final class FakeValue
    {
        private $text;
        private $resource;

        public function __construct(string $text = '', $resource = null)
        {
            $this->text = $text;
            $this->resource = $resource;
        }

        public function valueResource()
        {
            return $this->resource;
        }

        public function __toString(): string
        {
            return $this->text;
        }
    }

    final class FakeItem extends AbstractResourceEntityRepresentation
    {
        public $calls = [];
        private $values;

        public function __construct(array $values)
        {
            $this->values = $values;
        }

        public function value(string $property, array $options = [])
        {
            $this->calls[$property] = ($this->calls[$property] ?? 0) + 1;
            if (!array_key_exists($property, $this->values)) {
                throw new \RuntimeException('Property absent from test template');
            }
            return $this->values[$property];
        }
    }

    final class FakeTemplate
    {
        private $id;

        public function __construct(int $id)
        {
            $this->id = $id;
        }

        public function id(): int
        {
            return $this->id;
        }
    }

    final class FakeTemplateResource extends AbstractResourceEntityRepresentation
    {
        private $template;

        public function __construct(?int $templateId)
        {
            $this->template = $templateId === null ? null : new FakeTemplate($templateId);
        }

        public function resourceTemplate()
        {
            return $this->template;
        }
    }

    // Controlled-vocabulary lookup and default metadata filtering.
    check(Polarite::fromItemId(78040)?->label() === 'Negative', 'polarity item mapping drifted');

    // The three sentiment axes are enums (Tier 8 / H4). What matters is not
    // that a `match` compiles but that the closed set still holds the same
    // vocabulary: the item ids the dataset points at, one label and one
    // ordinal per case, and NOTHING outside the set resolving to a rating.
    check(count(Polarite::cases()) === 6, 'the polarity vocabulary changed size');
    check(count(Centralite::cases()) === 5, 'the centrality vocabulary changed size');
    check(count(Subjectivite::cases()) === 5, 'the subjectivity vocabulary changed size');
    check(
        array_map(static fn ($c) => $c->value, Polarite::cases())
            === [78031, 78038, 78039, 78040, 78041, 78042],
        'the polarity item ids drifted from the controlled vocabulary'
    );
    check(
        array_map(static fn ($c) => $c->value, Centralite::cases())
            === [78048, 78049, 78050, 78051, 78052],
        'the centrality item ids drifted from the controlled vocabulary'
    );
    check(
        array_map(static fn ($c) => $c->value, Subjectivite::cases())
            === [78043, 78044, 78045, 78046, 78047],
        'the subjectivity item ids drifted from the controlled vocabulary'
    );
    // Every label distinct: the article partial keys its display on them.
    foreach ([Polarite::class, Centralite::class, Subjectivite::class] as $enum) {
        $labels = array_map(static fn ($c) => $c->label(), $enum::cases());
        check(count(array_unique($labels)) === count($labels), "$enum has duplicate labels");
        check(!in_array('', $labels, true), "$enum has an empty label");
    }
    // The two rated scales run 1..5 with no gaps; polarity adds the
    // deliberate off-scale 0.
    check(
        array_values(array_diff(
            array_map(static fn ($c) => $c->ordinal(), Polarite::cases()), [0]
        )) === [5, 4, 3, 2, 1],
        'the polarity scale is no longer a gapless 1-5 plus the off-scale 0'
    );
    check(
        array_map(static fn ($c) => $c->ordinal(), Centralite::cases()) === [5, 4, 3, 2, 1],
        'the centrality scale is no longer a gapless 1-5'
    );
    check(
        Polarite::fromItemId(78042)?->ordinal() === 0,
        '"Not applicable" stopped being off the scale'
    );
    // An id outside the vocabulary must resolve to nothing, not to a rating.
    foreach ([null, 0, -1, 78030, 78053, 999999] as $stranger) {
        check(Polarite::fromItemId($stranger) === null, "polarity accepted item id " . var_export($stranger, true));
        check(Centralite::fromItemId($stranger) === null, "centrality accepted item id " . var_export($stranger, true));
        check(Subjectivite::fromItemId($stranger) === null, "subjectivity accepted item id " . var_export($stranger, true));
    }
    check(
        Subjectivite::fromItemId(78045)?->info() === ['score' => 3, 'label' => 'Mixed'],
        'the subjectivity info shape the article partial reads changed'
    );
    check(Centralite::fromItemId(78048)?->ordinal() === 5, 'centrality scale drifted');
    // The five `Module::get*` shims these used to go through are gone, as is
    // the deprecated CSP alias, and nothing may call them back into existence.
    foreach (['getCentraliteLabel', 'getPolariteLabel', 'getSubjectiviteInfo',
        'getCentraliteNumeric', 'getPolariteNumeric', 'relaxFrameAncestorsPolicies'] as $gone) {
        check(!method_exists(Module::class, $gone), "Module::$gone() is back; call the owning class");
    }

    $csp = EmbedFramingListener::relaxFrameAncestorsPolicies([
        "default-src 'self'; frame-ancestors 'self'; img-src data:",
        "script-src 'none', default-src https:; frame-ancestors https://slides.example",
    ]);
    check(
        $csp[0] === "default-src 'self'; frame-ancestors *; img-src data:",
        'existing CSP directives were not preserved while relaxing framing'
    );
    check(
        $csp[1] === "script-src 'none'; frame-ancestors *, default-src https:; frame-ancestors *",
        'every policy in a CSP policy list must relax frame-ancestors'
    );
    // A second policy that opens with a valueless directive is still a
    // policy (issue #59): it was swallowed into the frame-ancestors value
    // and dropped, at the end of the field, before a `;` and before a `,`.
    $valueless = EmbedFramingListener::relaxFrameAncestorsPolicies([
        "default-src 'self'; frame-ancestors 'self', upgrade-insecure-requests",
        "frame-ancestors 'none', upgrade-insecure-requests; img-src data:",
        "frame-ancestors 'self', block-all-mixed-content, img-src https://cdn.example",
        "frame-ancestors 'self' https://a.example, https://b.example",
    ]);
    check(
        $valueless[0] === "default-src 'self'; frame-ancestors *, upgrade-insecure-requests; frame-ancestors *",
        'a valueless directive ending the field must start its own policy: ' . $valueless[0]
    );
    check(
        $valueless[1] === "frame-ancestors *, upgrade-insecure-requests; img-src data:; frame-ancestors *",
        'a valueless directive before `;` must start its own policy: ' . $valueless[1]
    );
    check(
        $valueless[2] === "frame-ancestors *, block-all-mixed-content; frame-ancestors *, img-src https://cdn.example; frame-ancestors *",
        'a valueless directive before `,` must start its own policy: ' . $valueless[2]
    );
    check(
        $valueless[3] === "frame-ancestors *",
        'a scheme-qualified source after a comma is not a directive name: ' . $valueless[3]
    );
    check(
        EmbedFramingListener::relaxFrameAncestorsPolicies([]) === ['frame-ancestors *'],
        'missing CSP did not receive a framing policy'
    );

    // Both annotation generations must stay out of the default metadata
    // table: generation 1 still exists on many items, so hiding only the
    // models the panel renders would dump its raw ratings back onto the
    // page the moment the panel's model set changes.
    $event = new Event(['values' => [
        'dcterms:title' => ['kept'],
        'iwac:geminiPolarite' => ['hidden'],
        'iwac:mistralSubjectiviteJustification' => ['hidden'],
        'iwac:gpt56LunaPolarite' => ['hidden'],
        'iwac:deepseekV4Flash0731SubjectiviteJustification' => ['hidden'],
        'iwac:deepseekV4FlashCentralite' => ['hidden'],
        // Gemma joined the panel mid-campaign. A stem missing from
        // SENTIMENT_MODEL_STEMS is not a quiet degradation: its six raw
        // rating rows, justification prose included, appear on every
        // article the run has reached.
        'iwac:gemma431bItCentraliteJustification' => ['hidden'],
        'iwac:qwen3827bPolariteJustification' => ['hidden'],
        'iwac:claudeHaiku55SubjectiviteJustification' => ['hidden'],
        'iwac:claudeHaiku55Polarite' => ['hidden'],
    ]]);
    (new Module())->filterSentimentValues($event);
    $filtered = $event->getParam('values');
    check(isset($filtered['dcterms:title']), 'ordinary metadata was removed');
    check(count($filtered) === 1, 'a sentiment property survived the metadata filter');

    // The extractor should resolve every property once, not repeat Omeka
    // value lookups for an ID and then again for its display label.
    $item = new FakeItem([
        'iwac:gpt56LunaPolarite' => [new FakeValue('', new FakeLinkedResource(78040, 'Négatif'))],
        'iwac:gpt56LunaCentralite' => [new FakeValue('', new FakeLinkedResource(78048, 'Très central'))],
        'iwac:gpt56LunaSubjectiviteScore' => [new FakeValue('', new FakeLinkedResource(78047, 'Très subjectif'))],
        'iwac:gpt56LunaPolariteJustification' => [new FakeValue('polarity reason')],
        'iwac:gpt56LunaCentraliteJustification' => [new FakeValue('centrality reason')],
        'iwac:gpt56LunaSubjectiviteJustification' => [new FakeValue('subjectivity reason')],
    ]);
    FakeLinkedResource::$titleReads = 0;
    $bundle = SentimentExtractor::fromItem($item);
    check($bundle['gpt56Luna']['polarite'] === 'Negative', 'extractor polarity label is wrong');
    // The label and scale position come from the linked item's id; asking
    // each linked resource for its title would hydrate it for nothing.
    check(FakeLinkedResource::$titleReads === 0, 'extractor hydrated a linked resource for its title');
    check(!array_key_exists('polarite_fr', $bundle['gpt56Luna'])
        && !array_key_exists('centralite_fr', $bundle['gpt56Luna']), 'extractor still emits the unread *_fr labels');
    check($bundle['gpt56Luna']['polarite_numeric'] === 2, 'extractor polarity score is wrong');
    check($bundle['gpt56Luna']['centralite_numeric'] === 5, 'extractor centrality score is wrong');
    check($bundle['gpt56Luna']['subjectivite_score'] === 5, 'extractor subjectivity score is wrong');
    check($bundle['gpt56Luna']['rated'] === true, 'rated model was marked empty');
    check($bundle['deepseekV4Flash0731']['rated'] === false, 'empty model was marked rated');
    check(SentimentExtractor::hasAny($bundle), 'rated bundle was considered empty');
    foreach ($item->calls as $property => $count) {
        check($count === 1, $property . ' was read more than once');
    }

    // Every model the panel renders must have its display chrome, and
    // every logo it names must exist — a missing file renders as a
    // broken image in every sentiment lane on the site.
    foreach (SentimentExtractor::MODELS as $model) {
        check(isset(SentimentExtractor::MODEL_INFO[$model]), "MODEL_INFO is missing '$model'");
        $logo = $root . '/asset/img/ai-logos/' . SentimentExtractor::MODEL_INFO[$model]['logo'];
        check(is_readable($logo), "logo for '$model' is missing: $logo");
    }

    // Registry/dispatch contracts used by both normal blocks and embeds.
    check(count(BlockRegistry::slugs()) === 26, 'page-block registry count drifted');
    check(BlockRegistry::get('albani-sermons')['invokable'] === 'albaniSermons', 'albani-sermons registry entry drifted');
    check(BlockRegistry::get('laicite')['invokable'] === 'laicite', 'laicite registry entry drifted');
    check(isset(BlockRegistry::embeddable()['press-reprints']), 'press-reprints embed disappeared');
    check(BlockRegistry::get('collection-overview')['invokable'] === 'collectionOverview', 'registry invokable drifted');

    // H5: twenty blocks declare their whole shell in the registry and
    // render through `_generic`; `on-this-day`, which does more than declare,
    // keeps its own template. Both halves are asserted, because a block with
    // NEITHER renders nothing and a block with BOTH renders the wrong one.
    //
    // The keys are checked too, against what the partials actually read: a
    // key one level off is not an error anywhere, it is just never read.
    // Periodicals Overview shipped for releases with `blockCss` beside
    // `assets` instead of inside it, and so without its stylesheet.
    $shellKeys = [   // view/common/iwac-block-shell.phtml
        'assets', 'blockClass', 'heading', 'headingLevel', 'loading', 'loadingClass',
        'prerendered', 'append', 'noscript', 'data',
    ];
    $assetKeys = ['blockCss', 'needs', 'bundle'];   // view/common/iwac-assets.phtml
    $shellRows = 0;
    $ownTemplate = 0;
    foreach (BlockRegistry::slugs() as $slug) {
        $row = BlockRegistry::get($slug);
        $tpl = $root . '/view/common/block-layout/' . $slug . '.phtml';
        if (!empty($row['shell'])) {
            $shellRows++;
            check(!is_readable($tpl), "$slug: has a registry shell AND a $slug.phtml");
            check(!isset($row['shell']['embedSlug']),
                "$slug: shell declares embedSlug, which _generic already supplies");
            check(isset($row['shell']['assets']['bundle']),
                "$slug: shell names no bundle");
            check(BlockRegistry::partialFor($slug) === 'common/block-layout/_generic',
                "$slug: has a shell but does not route to _generic");
            foreach (array_keys($row['shell']) as $key) {
                check(in_array($key, $shellKeys, true),
                    "$slug: shell key '$key' is read by nothing (iwac-block-shell does not know it)");
            }
            $assets = $row['shell']['assets'] ?? [];
            foreach (array_keys($assets) as $key) {
                check(in_array($key, $assetKeys, true),
                    "$slug: assets key '$key' is read by nothing (iwac-assets does not know it)");
            }
            foreach (array_keys($assets['needs'] ?? []) as $flag) {
                check(in_array($flag, AssetPlan::FLAGS, true),
                    "$slug: needs flag '$flag' is not in AssetPlan::FLAGS");
            }
            foreach ((array) ($assets['blockCss'] ?? []) as $sheet) {
                check(is_readable($root . '/asset/css/blocks/' . $sheet . '.css'),
                    "$slug: blockCss '$sheet' has no asset/css/blocks/$sheet.css");
                check(is_readable($root . '/asset/css/blocks/' . $sheet . '.min.css'),
                    "$slug: blockCss '$sheet' has no committed asset/css/blocks/$sheet.min.css");
            }
            // Every rendering path must accept the declaration: an unknown
            // flag or bundle throws at render time, on the live page.
            try {
                AssetPlan::bundles($assets['needs'] ?? [], $assets['bundle'] ?? null);
                check(true, "$slug: asset plan accepted");
            } catch (\RuntimeException $e) {
                check(false, "$slug: asset plan refused: " . $e->getMessage());
            }
        } else {
            $ownTemplate++;
            check(is_readable($tpl), "$slug: no registry shell and no $slug.phtml");
            check(BlockRegistry::partialFor($slug) === 'common/block-layout/' . $slug,
                "$slug: has no shell but does not route to its own template");
        }
    }
    check($shellRows === 20, "expected 20 generic blocks, found $shellRows");
    check($ownTemplate === 6, "expected 6 blocks with their own template (on-this-day, iwac-timeline, pipeline-explainer, collection-intro, albani-sermons, exhibition-index), found $ownTemplate");
    // Every block embeds. The two configured ones name their configuration in
    // the URL; their classes turn it into template variables, and their own
    // templates must say so on the wrapper (embedSlug, embedQuery,
    // embedWhole), since they have no panels to carry per-panel buttons.
    check(count(BlockRegistry::embeddable()) === count(BlockRegistry::slugs()),
        'a page block is not embeddable: ' . implode(', ', array_diff(BlockRegistry::slugs(), array_keys(BlockRegistry::embeddable()))));
    check(BlockRegistry::embedParam('pipeline-explainer') === 'preset', 'the pipeline embed lost its ?preset=');
    check(BlockRegistry::embedParam('iwac-timeline') === 'timeline', 'the timeline embed lost its ?timeline=');
    check(BlockRegistry::embedParam('laicite') === null, 'a zero-configuration block grew an embed parameter');
    check(BlockRegistry::embedParam('not-a-block') === null, 'embedParam() answered for an unknown slug');
    foreach (BlockRegistry::slugs() as $slug) {
        if (BlockRegistry::embedParam($slug) === null) {
            continue;
        }
        $row = BlockRegistry::get($slug);
        $class = substr($row['class'], strrpos($row['class'], '\\') + 1);
        $source = (string) file_get_contents($root . '/src/Site/BlockLayout/' . $class . '.php');
        check(preg_match('/class ' . $class . ' extends \w+ implements ConfiguredEmbed\b/', $source) === 1,
            "$slug names an embed parameter but $class does not implement ConfiguredEmbed");
        check(empty($row['shell']), "$slug is configured but declares a registry shell");
        $template = (string) file_get_contents($root . '/view/common/block-layout/' . $slug . '.phtml');
        foreach (["'embedSlug' => '$slug'", "'embedQuery' => '" . BlockRegistry::embedParam($slug) . "=' . rawurlencode(", "'embedWhole' => true"] as $needle) {
            check(strpos($template, $needle) !== false, "$slug.phtml lost $needle");
        }
    }

    // Albani Zaria: the Sections setting. The PHP list is the JS list, in
    // the same order, or a ticked box would name a section the page cannot
    // build; a saved value is read defensively; and the page map orders an
    // exhibition spread over pages by its first section.
    $albaniJs = (string) file_get_contents($root . '/asset/js/charts/albani-sermons.js');
    preg_match_all("/\{ key: '([a-z]+)', heading:/", $albaniJs, $albaniKeys);
    check($albaniKeys[1] === array_keys(\IwacVisualizations\Site\BlockLayout\AlbaniSermons::SECTIONS),
        'AlbaniSermons::SECTIONS and SECTIONS in albani-sermons.js disagree: ' . implode(',', $albaniKeys[1]));
    $albaniBlock = new class ([]) {
        public function __construct(private mixed $value) {}
        public function set(mixed $value): self { $this->value = $value; return $this; }
        public function dataValue(string $key, mixed $default = null): mixed { return $key === 'sections' ? $this->value : $default; }
    };
    $sectionsOf = [\IwacVisualizations\Site\BlockLayout\AlbaniSermons::class, 'sectionsOf'];
    check($sectionsOf(null) === [], 'albani: no block is every section');
    check($sectionsOf($albaniBlock->set('')) === [], 'albani: an empty saved value is every section');
    check($sectionsOf($albaniBlock->set(['method', 'retired', 'youth'])) === ['youth', 'method'],
        'albani: sections are read in page order, unknown keys dropped');
    check($sectionsOf($albaniBlock->set(array_keys(\IwacVisualizations\Site\BlockLayout\AlbaniSermons::SECTIONS))) === [],
        'albani: every box ticked reads back as every section');
    $albaniMap = \IwacVisualizations\Site\BlockLayout\AlbaniSermons::pageMap([
        ['url' => '/p/method', 'title' => 'Method', 'current' => false, 'sections' => [['method']]],
        ['url' => '/p/none', 'title' => 'None', 'current' => false, 'sections' => [['retired-only-keys-are-dropped-earlier'], []]],
        ['url' => '/p/themes', 'title' => 'Themes', 'current' => true, 'sections' => [['politics'], ['youth', 'overlap']]],
        ['url' => '/p/index', 'title' => 'Index', 'current' => false, 'sections' => [['corpus']]],
    ]);
    check(array_column($albaniMap, 'url') === ['/p/none', '/p/index', '/p/themes', '/p/method'],
        'albani: pages sort by their first section; a block with every section starts at the recordings: ' . implode(',', array_column($albaniMap, 'url')));
    check($albaniMap[2]['sections'] === ['youth', 'politics', 'overlap'] && $albaniMap[2]['current'] === true,
        'albani: a page\'s blocks add up, in page order, and keep the current flag');
    check(\IwacVisualizations\Site\BlockLayout\AlbaniSermons::pageMap([
        ['url' => '/p/x', 'title' => 'X', 'current' => false, 'sections' => [['nope']]],
    ]) === [], 'albani: a page whose blocks name nothing known is dropped');
    // The landing page's summary: read first, never mistaken for "all",
    // and sorted ahead of every section; both stored layout names count.
    check($sectionsOf($albaniBlock->set(['corpus', 'overview'])) === ['overview', 'corpus'],
        'albani: the summary is read first');
    check($sectionsOf($albaniBlock->set(['overview'])) === ['overview'],
        'albani: a summary alone is a landing page, not the whole exhibition');
    check($sectionsOf($albaniBlock->set(array_merge(['overview'], array_keys(\IwacVisualizations\Site\BlockLayout\AlbaniSermons::SECTIONS))))[0] === 'overview',
        'albani: every section plus the summary keeps the summary');
    $albaniLanding = \IwacVisualizations\Site\BlockLayout\AlbaniSermons::pageMap([
        ['url' => '/p/vocab', 'title' => 'V', 'current' => false, 'sections' => [['vocabulary']]],
        ['url' => '/p/land', 'title' => 'L', 'current' => true, 'sections' => [['overview', 'corpus']]],
    ]);
    check(array_column($albaniLanding, 'url') === ['/p/land', '/p/vocab'] && $albaniLanding[0]['sections'] === ['overview', 'corpus'],
        'albani: the landing page opens the exhibition');
    check(\IwacVisualizations\Site\BlockLayout\AlbaniSermons::LAYOUTS === ['iwac-albaniSermons', 'albaniSermons'],
        'albani: both stored layout names are matched (v2.7.0 matched only the alias)');
    // The chapters the server reads from the address are the JS's, and the
    // reference ledger and the Pipeline Explainer follow the open chapter.
    $albani = \IwacVisualizations\Site\BlockLayout\AlbaniSermons::class;
    preg_match_all("/\{ key: '([a-z]+)',\s+title: 'albani_chapter_/", $albaniJs, $albaniChapters);
    check($albaniChapters[1] === $albani::CHAPTERS,
        'AlbaniSermons::CHAPTERS and CHAPTERS in albani-sermons.js disagree: ' . implode(',', $albaniChapters[1]));
    check($albani::chapterIn(['albani_chapter' => 'references']) === 'references'
        && $albani::chapterIn(['albani.chapter' => 'themes']) === 'themes'
        && $albani::chapterIn(['albani_chapter' => 'nope']) === ''
        && $albani::chapterIn(['albani_chapter' => ['references']]) === ''
        && $albani::chapterIn([]) === '',
        'albani: the open chapter is a known key, under either spelling of the parameter');
    check($albani::shows([], 'references', '') && $albani::shows(['method', 'references'], 'references', '')
        && !$albani::shows(['method'], 'references', 'references')
        && !$albani::shows(['overview'], 'references', '')
        && !$albani::shows(['overview'], 'references', 'method')
        && $albani::shows(['overview'], 'references', 'references'),
        'albani: the references render with every section, when ticked, or in their chapter of a landing page');
    $albaniPage = static function (array $blocks): object {
        return new class ($blocks) {
            public function __construct(private array $blocks) {}
            public function blocks(): array { return $this->blocks; }
        };
    };
    $albaniLayoutBlock = static function (string $layout, mixed $sections): object {
        return new class ($layout, $sections) {
            public function __construct(private string $layout, private mixed $sections) {}
            public function layout(): string { return $this->layout; }
            public function dataValue(string $key, mixed $default = null): mixed { return $key === 'sections' ? $this->sections : $default; }
        };
    };
    $landingPage = $albaniPage([$albaniLayoutBlock('pipelineExplainer', []), $albaniLayoutBlock('iwac-albaniSermons', ['overview'])]);
    check($albani::chapterOpenOn($landingPage, ['albani_chapter' => 'vocabulary'])
        && !$albani::chapterOpenOn($landingPage, [])
        && !$albani::chapterOpenOn($landingPage, ['albani_chapter' => 'nope'])
        && !$albani::chapterOpenOn($albaniPage([$albaniLayoutBlock('iwac-albaniSermons', ['corpus'])]), ['albani_chapter' => 'vocabulary'])
        && !$albani::chapterOpenOn($albaniPage([$albaniLayoutBlock('pipelineExplainer', [])]), ['albani_chapter' => 'vocabulary']),
        'albani: a chapter is open only beside a landing block, under a known key');
    check($albani::REFERENCES === array_values(array_unique(array_filter($albani::REFERENCES, 'is_int'))),
        'albani: REFERENCES are distinct item ids');
    $albaniConfig = (string) file_get_contents($root . '/config/module.config.php');
    check(strpos($albaniConfig, "'albaniSermons' => Site\BlockLayout\AlbaniSermons::class") !== false
        && strpos($albaniConfig, "\$name = 'iwac-' . \$legacy;") !== false,
        'albani: the registered layout names changed; update AlbaniSermons::LAYOUTS');

    // Pipeline explainer: every stage a preset names is a drawing its Svelte
    // component draws, every string reaches the translator, and a saved
    // setting the block no longer knows falls back instead of failing.
    $artFiles = [
        'topic-modelling'   => 'TopicArt.svelte',
        'ocr'               => 'OcrArt.svelte',
        'entity-enrichment' => 'EntityArt.svelte',
        'albani-sermons'    => 'AlbaniArt.svelte',
        'issue-contents'    => 'IssueArt.svelte',
        'ask-ai'            => 'AskArt.svelte',
        'press-attitudes'   => 'SentimentArt.svelte',
        'embeddings'        => 'EmbeddingArt.svelte',
        'places-map'        => 'PlacesArt.svelte',
    ];
    check(array_keys($artFiles) === PipelinePresets::ids(), 'a pipeline preset has no drawing component');
    check(array_keys(PipelinePresets::LABELS) === PipelinePresets::ids(), 'every pipeline preset needs an admin label');
    foreach (PipelinePresets::PRESETS as $id => $preset) {
        $svelte = (string) @file_get_contents($root . '/asset/js/svelte/pipeline-explainer/' . ($artFiles[$id] ?? ''));
        preg_match_all("/kind === '([a-z-]+)'/", $svelte, $drawn);
        $arts = [];
        foreach ($preset['routes'] as $route) {
            check(count($route['stages']) >= 3 && count($route['stages']) <= 5,
                "$id/{$route['id']}: a route has 3 to 5 stages, or its columns stop fitting");
            check(count($preset['routes']) === 1 || isset($route['title']),
                "$id/{$route['id']}: a preset with several routes titles each one");
            foreach ($route['stages'] as $stage) {
                check(in_array($stage['art'], $drawn[1], true),
                    "$id: stage art '{$stage['art']}' is not drawn by {$artFiles[$id]}");
                check(!isset($arts[$stage['art']]), "$id: stage art '{$stage['art']}' is used twice");
                $arts[$stage['art']] = true;
            }
        }
        foreach (array_unique($drawn[1]) as $kind) {
            check(isset($arts[$kind]), "$id: {$artFiles[$id]} draws '$kind', which no stage uses");
        }
    }
    $marked = static fn (string $text): string => '«' . $text . '»';
    $content = PipelinePresets::content('ocr', 'h2', $marked);
    check($content['preset'] === 'ocr' && $content['headingLevel'] === 'h2' && $content['routeHeadingLevel'] === 'h3',
        'pipeline content: preset or heading levels drifted');
    $strings = [$content['title'], $content['lede'], $content['caveat'], $content['example']];
    foreach ($content['routes'] as $route) {
        $strings[] = $route['title'];
        foreach ($route['stages'] as $stage) {
            array_push($strings, $stage['name'], $stage['caption']);
            if ($stage['note'] !== '') $strings[] = $stage['note'];
        }
    }
    foreach ($content['labels'] as $label) $strings[] = $label;
    $untranslated = array_filter($strings, static fn ($s) => !preg_match('/^«.+»$/u', $s));
    check(!$untranslated, 'pipeline content: strings that bypass translate(): ' . implode(' | ', $untranslated));
    check(PipelinePresets::content('retired-preset', '<script>', $marked)['preset'] === PipelinePresets::DEFAULT_PRESET,
        'pipeline content: an unknown preset must fall back to the default');
    check(PipelinePresets::headingLevel('<script>') === PipelinePresets::DEFAULT_HEADING_LEVEL,
        'pipeline content: the heading level is printed unescaped, so it must be whitelisted');
    // The browser spec drives fixtures rendered from the template; a stale one
    // would test markup the site no longer prints.
    foreach (['en', 'fr'] as $locale) {
        $fixture = $root . "/tests/browser/fixtures/pipeline-explainer.$locale.html";
        $fresh = shell_exec(escapeshellarg(PHP_BINARY) . ' '
            . escapeshellarg($root . '/tests/browser/render-pipeline-explainer.php') . ' ' . $locale);
        check(is_string($fresh) && is_readable($fixture)
            && str_replace("\r\n", "\n", $fresh) === str_replace("\r\n", "\n", (string) file_get_contents($fixture)),
            "pipeline-explainer.$locale.html is stale — php tests/browser/render-pipeline-explainer.php $locale > tests/browser/fixtures/pipeline-explainer.$locale.html");
    }
    $fresh = shell_exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($root . '/tests/browser/render-block-smoke.php'));
    check(is_string($fresh) && json_decode($fresh, true) !== null
        && json_decode($fresh, true) === json_decode((string) @file_get_contents($root . '/tests/browser/fixtures/block-smoke.json'), true),
        'block-smoke.json is stale — php tests/browser/render-block-smoke.php > tests/browser/fixtures/block-smoke.json');
    // Collection Introduction: every string reaches the translator, each
    // chapter names a figure the component draws, the heading level is
    // whitelisted, and the block embeds whole without a parameter.
    $intro = CollectionIntroText::content('h3', $marked);
    check($intro['headingLevel'] === 'h3' && $intro['chapterHeadingLevel'] === 'h4',
        'collection intro: heading levels drifted');
    check(array_column($intro['chapters'], 'id') === ['what', 'where', 'when', 'voices', 'references'],
        'collection intro: the chapters are what, where, when, voices and references, in that order');
    // Only the bibliography may drop out (its data section is newer than the
    // block), and it must stay last, so leaving it out never renumbers the
    // others; the lede must not count the chapters, a number that changes
    // with the data.
    check(array_keys(array_filter(array_column($intro['chapters'], 'optional', 'id'))) === ['references'],
        'collection intro: only the references chapter is optional');

    $introSvelte = (string) @file_get_contents($root . '/asset/js/svelte/collection-intro/Intro.svelte');
    foreach ($intro['chapters'] as $chapter) {
        check(preg_match('/\b' . $chapter['id'] . ': \w+Plate\b/', $introSvelte) === 1,
            "collection intro: chapter '{$chapter['id']}' has no plate in Intro.svelte");
    }
    $strings = [$intro['title'], $intro['lede']];
    foreach ($intro['chapters'] as $chapter) array_push($strings, $chapter['heading'], $chapter['text']);
    foreach ($intro['labels'] as $label) $strings[] = $label;
    $untranslated = array_filter($strings, static fn ($s) => !preg_match('/^«.+»$/u', $s));
    check(!$untranslated, 'collection intro: strings that bypass translate(): ' . implode(' | ', $untranslated));
    // The placeholders the client substitutes must survive translation.
    $fr = [];
    if (preg_match_all('/^msgid "((?:[^"\\\\]|\\\\.)*)"\nmsgstr "((?:[^"\\\\]|\\\\.)*)"/m',
        (string) file_get_contents($root . '/language/fr.po'), $pairs, PREG_SET_ORDER)) {
        foreach ($pairs as $pair) $fr[stripcslashes($pair[1])] = stripcslashes($pair[2]);
    }
    foreach (CollectionIntroText::LABELS as $key => $label) {
        if (!preg_match_all('/\{\w+\}/', $label, $tokens)) continue;
        foreach ($tokens[0] as $token) {
            check(strpos($fr[$label] ?? '', $token) !== false, "collection intro: the French for '$key' lost $token");
        }
    }
    $frLede = $fr[CollectionIntroText::TEXT['lede']] ?? '';
    check($frLede !== '' && !preg_match('/\b(four|five|4|5)\b/i', CollectionIntroText::TEXT['lede'])
        && !preg_match('/\b(quatre|cinq)\b/iu', $frLede),
        'collection intro: the lede counts its chapters, which an optional chapter makes false');
    check(CollectionIntroText::content('<script>', $marked)['headingLevel'] === CollectionIntroText::DEFAULT_HEADING_LEVEL,
        'collection intro: the heading level is printed unescaped, so it must be whitelisted');
    check(BlockRegistry::embedParam('collection-intro') === null, 'the collection intro grew an embed parameter');
    $introTemplate = (string) file_get_contents($root . '/view/common/block-layout/collection-intro.phtml');
    foreach (["'embedSlug' => 'collection-intro'", "'embedWhole' => true", "'echarts' => false", "'liveIndexCount'"] as $needle) {
        check(strpos($introTemplate, $needle) !== false, "collection-intro.phtml lost $needle");
    }
    // Live Omeka public index count contract: exact public classes, limit => 0,
    // no pagination side effects, and graceful null fallback on failure.
    check(CollectionIntroText::INDEX_CLASS_IDS === [94, 9, 96, 54, 244],
        'collection intro: INDEX_CLASS_IDS drifted from [94, 9, 96, 54, 244]');
    foreach (['almanacHeading', 'words', 'pages', 'references', 'sources', 'documentTypes', 'audiovisualMinutes',
        'languages', 'asOf', 'asOfLiveIndex', 'asOfLiveIndexNoDate', 'asOfSnapshotNoDate'] as $labelKey) {
        check(isset(CollectionIntroText::LABELS[$labelKey]), "collection intro: missing label '$labelKey'");
    }
    $spyApi = new class {
        public array $calls = [];
        public function search(string $resource, array $query = []): object
        {
            $this->calls[] = [$resource, $query];
            return new class {
                public function getTotalResults(): int { return 4217; }
            };
        }
    };
    check(CollectionIntroText::liveIndexCountFromApi($spyApi) === 4217,
        'collection intro: liveIndexCountFromApi() did not return the API total');
    check($spyApi->calls === [[
        'items',
        ['is_public' => true, 'resource_class_id' => [94, 9, 96, 54, 244], 'limit' => 0],
    ]], 'collection intro: liveIndexCountFromApi() changed its API query or touched pagination');
    $zeroApi = new class {
        public function search(string $resource, array $query = []): object
        {
            return new class {
                public function getTotalResults(): int { return 0; }
            };
        }
    };
    $badApi = new class {
        public function search(string $resource, array $query = []): object
        {
            throw new \RuntimeException('api down');
        }
    };
    check(CollectionIntroText::liveIndexCountFromApi($zeroApi) === null,
        'collection intro: zero live index count must fall back to snapshot');
    check(CollectionIntroText::liveIndexCountFromApi($badApi) === null,
        'collection intro: throwing API must fall back to snapshot');
    check(CollectionIntroText::liveIndexCountFromApi(new \stdClass()) === null,
        'collection intro: object without search() must fall back to snapshot');
    $liveView = new class ($spyApi) extends PhpRenderer {
        public bool $paginationTouched = false;
        public function __construct(private object $api) {}
        public function getHelperPluginManager(): object
        {
            return new class {
                public function has(string $name): bool { return $name === 'api'; }
            };
        }
        public function api(): object { return $this->api; }
        public function pagination(): void { $this->paginationTouched = true; }
    };
    $noApiView = new class extends PhpRenderer {
        public bool $apiCalled = false;
        public function getHelperPluginManager(): object
        {
            return new class {
                public function has(string $name): bool { return false; }
            };
        }
        public function api(): object { $this->apiCalled = true; return new \stdClass(); }
    };
    $throwingView = new class ($badApi) extends PhpRenderer {
        public function __construct(private object $api) {}
        public function getHelperPluginManager(): object
        {
            return new class {
                public function has(string $name): bool { return $name === 'api'; }
            };
        }
        public function api(): object { return $this->api; }
    };
    check(\IwacVisualizations\Site\BlockLayout\CollectionIntro::liveIndexCount($liveView) === 4217 && !$liveView->paginationTouched,
        'collection intro: CollectionIntro::liveIndexCount() must read the API without pagination side effects');
    check(\IwacVisualizations\Site\BlockLayout\CollectionIntro::liveIndexCount($noApiView) === null && !$noApiView->apiCalled,
        'collection intro: CollectionIntro::liveIndexCount() must guard missing api helper');
    check(\IwacVisualizations\Site\BlockLayout\CollectionIntro::liveIndexCount($throwingView) === null,
        'collection intro: CollectionIntro::liveIndexCount() must catch API errors cleanly');
    foreach (['en', 'fr'] as $locale) {
        $fixture = $root . "/tests/browser/fixtures/collection-intro.$locale.html";
        $fresh = shell_exec(escapeshellarg(PHP_BINARY) . ' '
            . escapeshellarg($root . '/tests/browser/render-collection-intro.php') . ' ' . $locale);
        check(is_string($fresh) && is_readable($fixture)
            && str_replace("\r\n", "\n", $fresh) === str_replace("\r\n", "\n", (string) file_get_contents($fixture)),
            "collection-intro.$locale.html is stale — php tests/browser/render-collection-intro.php $locale > tests/browser/fixtures/collection-intro.$locale.html");
    }
    check(is_readable($root . '/view/common/block-layout/_generic.phtml'),
        '_generic.phtml is missing — twenty-one blocks render through it');
    // The periodicals sheet, specifically: the row that lost it.
    check(
        (BlockRegistry::get('periodicals-overview')['shell']['assets']['blockCss'] ?? null) === 'periodicals-overview',
        'periodicals-overview no longer declares its stylesheet inside `assets`'
    );
    // partialFor() builds a view path from a slug that arrives in a URL on
    // the embed route, so it must answer only for registered slugs.
    foreach (['', 'not-a-block', '../config/database.ini', 'collection-overview/../x', '_generic'] as $stranger) {
        try {
            BlockRegistry::partialFor($stranger);
            check(false, "partialFor() built a partial path for '$stranger'");
        } catch (\InvalidArgumentException $e) {
            check(true, 'unknown slug refused');
        }
    }
    check(!method_exists(BlockRegistry::class, 'slugForClass'), 'BlockRegistry::slugForClass() is back with no caller');

    $visualizations = new Visualizations();
    $view = new PhpRenderer();
    $rendered = $visualizations->render($view, new FakeTemplateResource(15));
    check(
        $rendered === 'common/resource-page-block-layout/visualizations/minimal-item',
        'photograph template no longer dispatches to minimal-item'
    );
    check($visualizations->render($view, new FakeTemplateResource(999)) === '', 'unknown template should render nothing');
    // The embed route asks the same question: an item whose template has no
    // dashboard is a 404 there, not an empty frame.
    check(Visualizations::partialFor(new FakeTemplateResource(999)) === null, 'partialFor() answered for an unmapped template');
    check(Visualizations::partialFor(new FakeTemplateResource(5))
        === 'common/resource-page-block-layout/visualizations/_dashboard', 'partialFor() lost the person dashboard');

    // Every dashboard offers its panels for embedding, and takes the title
    // the embed route hands it instead of "Visualisations": the keys come
    // from Visualizations::shell(), so check what it returns...
    $mark = static fn (string $s): string => '«' . $s . '»';
    $shell = Visualizations::shell('item', 42, null, $mark, ['blockClass' => 'x', 'data' => ['subset' => 'images']]);
    check($shell['heading'] === '«Visualisations»' && $shell['embedSlug'] === 'item/42' && $shell['headingLevel'] === 'h2',
        'Visualizations::shell(): the page heading, embed slug or h2 drifted');
    check($shell['data'] === ['item-id' => 42, 'subset' => 'images'] && $shell['blockClass'] === 'x',
        "Visualizations::shell(): the id must lead the dashboard's own data attributes, which it keeps");
    $shell = Visualizations::shell('item-set', 7, 'Sidwaya', $mark);
    check($shell['heading'] === 'Sidwaya' && $shell['embedSlug'] === 'item-set/7' && $shell['data'] === ['item-set-id' => 7],
        "Visualizations::shell(): an item set's embed heading, slug or id attribute drifted");
    // ...and that every dashboard goes through it: a DASHBOARDS row through
    // _dashboard.phtml, any other through its own partial calling shell().
    $dashboardKeys = ['assets', 'blockClass', 'loading', 'loadingClass'];
    foreach (array_unique(Visualizations::TEMPLATE_PARTIALS) as $name) {
        $row = Visualizations::DASHBOARDS[$name] ?? null;
        $file = $root . '/view/common/resource-page-block-layout/visualizations/' . $name . '.phtml';
        if ($row !== null) {
            check(!is_readable($file), "$name: has a DASHBOARDS row AND a $name.phtml");
            check(array_keys($row) === $dashboardKeys, "$name: a DASHBOARDS row has exactly the keys " . implode(', ', $dashboardKeys));
            check(isset($row['assets']['bundle']) && array_diff(array_keys($row['assets']), $assetKeys) === [],
                "$name: DASHBOARDS assets name no bundle, or carry a key iwac-assets does not read");
            try {
                AssetPlan::bundles($row['assets']['needs'] ?? [], $row['assets']['bundle']);
                check(true, "$name: asset plan accepted");
            } catch (\RuntimeException $e) {
                check(false, "$name: asset plan refused: " . $e->getMessage());
            }
            foreach ((array) ($row['assets']['blockCss'] ?? []) as $sheet) {
                check(is_readable($root . '/asset/css/blocks/' . $sheet . '.css'), "$name: blockCss '$sheet' does not exist");
            }
        } else {
            check(strpos((string) @file_get_contents($file), "Visualizations::shell('item', (int) \$resource->id(), \$embedHeading ?? null,") !== false,
                "$name.phtml does not take its common keys (embed slug, embed heading) from Visualizations::shell()");
        }
    }
    check(strpos((string) file_get_contents($root . '/view/common/resource-page-block-layout/item-set-dashboard.phtml'),
        "Visualizations::shell('item-set', (int) \$resource->id(), \$embedHeading ?? null,") !== false,
        'item-set-dashboard.phtml does not take its common keys from Visualizations::shell()');
    // The loading messages reach the translator through their markers.
    $visualizationsSource = (string) file_get_contents($root . '/src/Site/ResourcePageBlockLayout/Visualizations.php');
    foreach (Visualizations::DASHBOARDS as $name => $row) {
        check(strpos($visualizationsSource, "'loading'      => '" . $row['loading'] . "', // @translate") !== false,
            "$name: the DASHBOARDS loading message lost its @translate marker");
    }

    // Class 38 spans two templates since 2026-08-12: 19 (deposited
    // recordings) and 23 (YouTube uploads). Template 23 went unmapped at
    // first, so every YouTube item page rendered the block as nothing.
    check(
        $visualizations->render($view, new FakeTemplateResource(23))
            === 'common/resource-page-block-layout/visualizations/minimal-item',
        'YouTube video template (23) no longer dispatches to minimal-item'
    );
    check(
        $visualizations->render($view, new FakeTemplateResource(19))
            === 'common/resource-page-block-layout/visualizations/minimal-item',
        'video recording template (19) no longer dispatches to minimal-item'
    );

    // Every mapped template must resolve to a partial that exists on
    // disk. A template added to the map with a typo'd or missing partial
    // 500s the item page rather than rendering nothing, which is the
    // failure mode the block's "unmapped templates are silent" rule does
    // NOT protect against.
    foreach (Visualizations::TEMPLATE_PARTIALS as $templateId => $partial) {
        $file = isset(Visualizations::DASHBOARDS[$partial]) ? '_dashboard' : $partial;
        $path = $root . '/view/common/resource-page-block-layout/visualizations/' . $file . '.phtml';
        check(is_readable($path), "template $templateId maps to a missing partial: $file.phtml");
        check(
            $visualizations->render($view, new FakeTemplateResource((int) $templateId))
                === 'common/resource-page-block-layout/visualizations/' . $file,
            "template $templateId did not dispatch to $file"
        );
        check(Visualizations::dashboardForTemplate((int) $templateId) === $partial, "template $templateId lost its dashboard name");
    }
    check(Visualizations::dashboardForTemplate(null) === null && Visualizations::dashboardForTemplate(999) === null,
        'dashboardForTemplate() answered for no template or an unmapped one');

    // A template routed to the minimal dashboard needs a subset to read;
    // the two maps sat in two files once, and a sixth minimal template
    // would have rendered `data-subset=""`.
    check(
        array_keys(Visualizations::MINIMAL_SUBSETS)
            === array_keys(Visualizations::TEMPLATE_PARTIALS, 'minimal-item', true),
        'MINIMAL_SUBSETS and the minimal-item rows of TEMPLATE_PARTIALS name different templates'
    );

    // A value's display text: a linked resource's title, else the literal,
    // else the URI (minimal-item's channel, the timeline's source cards).
    $uriValue = new class {
        public function valueResource() { return null; }
        public function value() { return '  '; }
        public function uri() { return ' https://example.org/a '; }
    };
    check(ItemValue::text(new FakeValue('', new FakeLinkedResource(1, ' Channel '))) === 'Channel',
        "ItemValue::text(): a linked resource must read as its title");
    check(ItemValue::text($uriValue) === 'https://example.org/a', 'ItemValue::text(): a blank label must fall back to the URI');
    check(ItemValue::text(null) === '' && ItemValue::text('x') === '', 'ItemValue::text(): no value must read as ""');

    // One rule for the site's language: the site's locale, else the
    // installation's, else English — <html lang> keeps any language, the
    // timeline and the UI bundles only the two the module ships.
    check(Locale::code('fr_FR', 'en_US') === 'fr' && Locale::code('', 'fr_CA') === 'fr' && Locale::code(null, 'fr') === 'fr',
        'Locale::code(): a blank site locale must fall through to the installation locale');
    check(Locale::code(' ', null) === 'en' && Locale::code() === 'en' && Locale::code(false, 5) === 'en',
        'Locale::code(): no locale must read as en');
    check(Locale::code('de_DE') === 'de' && Locale::code('FR') === 'fr' && Locale::code('ast') === 'ast',
        'Locale::code(): the primary subtag must be kept, lowercased');
    check(Locale::language('', 'fr_FR') === 'fr' && Locale::language('de_DE', 'fr') === 'en' && Locale::language(null, null) === 'en',
        'Locale::language(): must agree with code() for en/fr and fall back to en otherwise');
    check(Locale::other('fr') === 'en' && Locale::other('en') === 'fr', 'Locale::other() drifted');
    foreach (['view/iwac-visualizations/layout/embed.phtml', 'view/iwac-visualizations/embed/index.phtml',
        'view/iwac-visualizations/embed/not-found.phtml', 'src/Site/BlockLayout/IwacTimeline.php'] as $file) {
        $source = (string) file_get_contents($root . '/' . $file);
        check(strpos($source, "'locale') ?:") === false && strpos($source, "siteSetting('locale', 'en')") === false
            && preg_match('/Locale::(code|language)\(/', $source) === 1,
            "$file resolves the site language by its own rule instead of Site\\Locale");
    }

    // The watch link is an outbound link: https, a YouTube host exactly,
    // nothing a browser could parse differently from PHP.
    foreach ([
        'https://www.youtube.com/watch?v=abc', 'https://youtube.com/watch?v=abc', 'https://m.youtube.com/watch?v=abc',
        'https://youtu.be/abc', 'HTTPS://WWW.YouTube.com/watch?v=abc',
    ] as $url) {
        check(ItemValue::watchUrl($url) === $url, "watchUrl() refused $url");
    }
    foreach ([
        '', 'http://www.youtube.com/watch?v=abc', 'https://youtube.com.evil.example/watch', 'https://evilyoutube.com/x',
        'https://www.youtube.com.evil.example/', 'https://evil.example/#@www.youtube.com/', 'https://user:pw@www.youtube.com/w',
        'https://www.youtube.com@evil.example/', 'https://www.youtube.com\\@evil.example/', 'https://www.youtube.com:8443/w',
        'javascript://www.youtube.com/%0aalert(1)', "https://www.youtube.com/watch?v=a\nb", 'https://www.youtube.com /x',
        '//www.youtube.com/watch', 'www.youtube.com/watch?v=abc', 'https://youtube.com./x',
    ] as $url) {
        check(ItemValue::watchUrl($url) === '', 'watchUrl() accepted ' . json_encode($url));
    }

    // The manifest path rule, in one place.
    foreach (['collection-overview.json', 'timelines/hajj-burkina.fr.json', 'on-this-day/h/01-01.json', 'a_b-c.json'] as $path) {
        check(\IwacVisualizations\Data\Manifest::isPath($path), "manifest path refused: $path");
    }
    foreach (['', '.json', '../x.json', 'a/../x.json', 'a/./x.json', '/abs.json', 'a//b.json', 'a..json', '.hidden.json',
        'x.json/', 'x.txt', 'x.JSON', 'a\\b.json', "x.json\n", 'C:/x.json', 5, null, ['x.json']] as $path) {
        check(!\IwacVisualizations\Data\Manifest::isPath($path), 'manifest path accepted: ' . json_encode($path));
    }

    // ZIP extraction boundary.
    foreach ([
        'collection-overview.json',
        'article-dashboards/123.json',
        'on-this-day/h/01-01.json',
    ] as $safe) {
        check(SyncData::isSafeArchiveEntryPath($safe), 'safe ZIP path rejected: ' . $safe);
    }
    foreach ([
        '',
        '/absolute.json',
        '../escape.json',
        'nested/../../escape.json',
        'C:/windows.json',
        'nested\\windows.json',
        "nul\0byte.json",
    ] as $unsafe) {
        check(!SyncData::isSafeArchiveEntryPath($unsafe), 'unsafe ZIP path accepted: ' . $unsafe);
    }
    check(SyncData::isSafeUnixArchiveAttributes(0100644 << 16), 'regular ZIP entry rejected');
    check(SyncData::isSafeUnixArchiveAttributes(0040755 << 16), 'ZIP directory rejected');
    check(!SyncData::isSafeUnixArchiveAttributes(0120777 << 16), 'ZIP symlink accepted');
    check(!SyncData::isSafeUnixArchiveAttributes(0140777 << 16), 'ZIP socket accepted');
    check(
        SyncData::releaseUrlForTag('data')
            === 'https://github.com/fmadore/IwacVisualizations/releases/download/data/iwac-data.zip',
        'default sync release URL drifted'
    );
    check(
        SyncData::releaseUrlForTag('data-build-123-1')
            === 'https://github.com/fmadore/IwacVisualizations/releases/download/data-build-123-1/iwac-data.zip',
        'immutable release URL drifted'
    );
    // Every tag regenerate-data.yml publishes: the moving pointer, the
    // immutable run tags, and a versioned snapshot under an operator's name.
    foreach (['data', 'data-build-123-1', 'data-build-26131785412-2', 'snapshot-2026.10', 'v2.0.0', 'Data_2026', 'a'] as $tag) {
        check(SyncData::isValidTag($tag), "a release tag the workflow can publish was refused: $tag");
    }
    // An explicit tag is refused unless it is one plain path segment: it is
    // spliced into the download URL, and job arguments can be dispatched
    // outside the admin form.
    foreach (['', ' data', 'data ', '../foreign host', '..', '.', 'a..b', '.hidden', 'trailing.', '-x', 'x-',
        'data/../../evil', 'data%2F..', "data\n", 'data?x=1', 'data#x', 'a b', 'données', str_repeat('a', 101)] as $tag) {
        check(!SyncData::isValidTag($tag), 'release tag accepted: ' . json_encode($tag));
        try {
            SyncData::releaseUrlForTag($tag);
            check(false, 'a download URL was built for release tag ' . json_encode($tag));
        } catch (\RuntimeException $e) {
            check(true, 'invalid release tag refused');
        }
    }

    // ...and the job refuses one itself, before any request: the form is
    // not the only way to dispatch it.
    $tagProbe = new class extends SyncData {
        public function probe(string $tag): string { return $this->resolveTag($tag, '/nonexistent/release.json', null); }
        protected function download(string $url, string $dest, $logger): void { throw new \LogicException('network: ' . $url); }
    };
    check($tagProbe->probe('data-build-9-1') === 'data-build-9-1', 'resolveTag() did not keep a valid explicit tag');
    foreach (['../foreign host', 'data/../../evil', 'a..b'] as $tag) {
        try {
            $tagProbe->probe($tag);
            check(false, 'resolveTag() accepted ' . json_encode($tag));
        } catch (\RuntimeException $e) {
            check(true, 'resolveTag() refused an invalid explicit tag');
        } catch (\LogicException $e) {
            check(false, 'resolveTag() made a request for ' . json_encode($tag));
        }
    }

    // A redirect (GitHub hands the asset to another host) must stay HTTPS.
    $syncSource = (string) file_get_contents($root . '/src/Job/SyncData.php');
    check(preg_match('/CURLOPT_PROTOCOLS\s*=> CURLPROTO_HTTPS,/', $syncSource) === 1
        && preg_match('/CURLOPT_REDIR_PROTOCOLS\s*=> CURLPROTO_HTTPS,/', $syncSource) === 1,
        'the data download no longer restricts curl, and its redirects, to HTTPS');

    // The checksum sidecar: only a well-formed digest that names THIS archive
    // counts, in either sha256sum column format; anything else is "no digest".
    $hex = str_repeat('a', 64);
    check(
        SyncData::expectedDigestFromSidecar($hex . "  iwac-data.zip\n") === $hex,
        'sha256sum sidecar not parsed'
    );
    check(
        SyncData::expectedDigestFromSidecar(strtoupper($hex) . " *iwac-data.zip") === $hex,
        'binary-mode sidecar not parsed (or digest not normalised to lower case)'
    );
    check(
        SyncData::expectedDigestFromSidecar("garbage\n" . $hex . "  ./iwac-data.zip") === $hex,
        'sidecar with a leading path or a preceding junk line rejected'
    );
    check(SyncData::expectedDigestFromSidecar($hex . "  other.zip") === null, 'digest for another asset accepted');
    check(SyncData::expectedDigestFromSidecar('<html><body>Not Found</body></html>') === null, 'HTML error page accepted as a digest');
    check(SyncData::expectedDigestFromSidecar(str_repeat('b', 63) . "  iwac-data.zip") === null, 'short digest accepted');
    check(SyncData::expectedDigestFromSidecar('') === null, 'empty sidecar accepted');

    check(
        in_array('stopping', DataController::ACTIVE_STATUSES, true),
        'a stopping sync is not treated as active'
    );
    // The recovery decision. Only a sync that is running, that the admin
    // asked to recover AND that no worker holds the lock for may be replaced;
    // every other running case is refused.
    foreach ([
        [false, false, false, DataController::DECISION_DISPATCH],
        [false, true,  true,  DataController::DECISION_DISPATCH],
        [true,  false, true,  DataController::DECISION_REFUSE],
        [true,  true,  false, DataController::DECISION_REFUSE],
        [true,  false, false, DataController::DECISION_REFUSE],
        [true,  true,  true,  DataController::DECISION_RECOVER],
    ] as [$running, $asked, $lockFree, $expected]) {
        check(
            DataController::syncDecision($running, $asked, $lockFree) === $expected,
            sprintf('sync decision (running=%d, recover=%d, lock free=%d) is not %s', $running, $asked, $lockFree, $expected)
        );
    }

    // The release pointer: only the immutable tag shape the workflow writes
    // survives, because the result is spliced into the download URL.
    check(
        SyncData::tagFromPointer('{"tag":"data-build-123-1"}') === 'data-build-123-1',
        'a well-formed release pointer was rejected'
    );
    foreach ([
        '',
        'not json',
        '[]',
        '"data-build-1-1"',
        '{"tag":5}',
        '{"tag":""}',
        '{"tag":"data"}',
        '{"tag":"data-build-1-1/../../evil"}',
        '{"tag":"data-build-1-1\\n"}',
        '{"other":"data-build-1-1"}',
    ] as $pointer) {
        try {
            SyncData::tagFromPointer($pointer);
            check(false, 'release pointer accepted: ' . $pointer);
        } catch (\RuntimeException $e) {
            check(true, 'malformed release pointer refused');
        }
    }

    // A 404 names what was missing: the pointer lives on `data`, the archive
    // and its checksum on the immutable release.
    $pointerHint = SyncData::notFoundHint(SyncData::RELEASE_BASE . 'data/latest.json');
    check(strpos($pointerHint, 'latest.json pointer') !== false, 'a missing pointer is not named as the pointer');
    $archiveHint = SyncData::notFoundHint(SyncData::releaseUrlForTag('data-build-123-1'));
    check(strpos($archiveHint, 'data-build-123-1/iwac-data.zip') !== false, 'a missing archive is not named with its release');
    check(strpos($archiveHint, '`data` release') === false, 'a missing archive still points at the `data` release');

    // The data contract: the generators write one number into manifest.json
    // and the module reads another; if they drift, every sync of the next
    // data release is refused (or, worse, a wrong one accepted).
    check(
        preg_match('/^DATA_CONTRACT = (\d+)\s*$/m', (string) file_get_contents($root . '/scripts/validate_data.py'), $contract) === 1
            && (int) $contract[1] === \IwacVisualizations\Data\Manifest::DATA_CONTRACT,
        'scripts/validate_data.py DATA_CONTRACT and Data\Manifest::DATA_CONTRACT disagree'
    );

    // SyncData::perform() against real ZIP fixtures. Kept in its own file:
    // it needs a dozen fakes and a temp-directory lifecycle, which would
    // dwarf the pure contracts above.
    require __DIR__ . '/sync_data_archive.php';
    check(AssetPlan::bundles([], null) === ['shared-core'], 'minimal asset plan gained unnecessary libraries');
    check(AssetPlan::bundles(['table' => true, 'facetButtons' => true, 'maplibre' => true], null)
        === ['shared-core', 'shared-ui', 'shared-map'], 'asset plan lost dependency ordering or deduplication');
    // pagination.js rides shared-core, so a block that only pages (Compare
    // Newspapers) must not download shared-ui for it.
    check(AssetPlan::bundles(['chartOptions' => true, 'maplibre' => true], 'compare-newspapers')
        === ['shared-core', 'shared-charts', 'shared-map', 'blocks/compare-newspapers'],
        'Compare Newspapers plans a shared bundle it does not use');
    $bundleManifest = AssetPlan::manifest();
    check(in_array('charts/shared/pagination.js', $bundleManifest['shared']['core'], true),
        'pagination.js left shared-core: restore a flag that loads it');
    // panels-map.js (the MapLibre gate, count bubbles, feature-state hover)
    // lives in shared-map, so every bundle that calls one of its helpers must
    // be planned with `maplibre`. Comments are stripped first: a docblock
    // naming P.withMaplibre is not a call.
    $mapHelper = '~\bP\.(?:whenMaplibre|withMaplibre|deferMaplibre|attachFeatureStateHover|buildCountFeatures)\b~';
    $callsMapHelper = static function (string $name) use ($bundleManifest, $root, $mapHelper): bool {
        $entry = $bundleManifest['blocks'][$name];
        $files = array_is_list($entry) ? $entry : ($entry['files'] ?? []);
        foreach ($entry['uses'] ?? [] as $set) {
            $files = array_merge($files, $bundleManifest['panels'][$set]);
        }
        foreach ($files as $file) {
            $js = (string) file_get_contents($root . '/asset/js/' . $file);
            $js = preg_replace(['~/\*.*?\*/~s', '~^\s*//.*$~m'], '', $js);
            if (preg_match($mapHelper, $js) === 1) return true;
        }
        return false;
    };
    $mapDeclarations = [];
    foreach (BlockRegistry::BLOCKS as $slug => $row) {
        if (isset($row['shell']['assets']['bundle'])) $mapDeclarations[$slug] = $row['shell']['assets'];
    }
    foreach (Visualizations::DASHBOARDS as $name => $row) $mapDeclarations["dashboard $name"] = $row['assets'];
    // The templates with their own markup, read from source: each declares
    // its bundle and needs in one iwac-assets call.
    foreach (glob($root . '/view/common/{block-layout,resource-page-block-layout/visualizations}/*.phtml', GLOB_BRACE) as $tpl) {
        $src = (string) file_get_contents($tpl);
        if (preg_match("~'bundle'\s*=>\s*'([a-z0-9-]+)'~", $src, $b) === 1) {
            $mapDeclarations[basename($tpl)] = [
                'bundle' => $b[1],
                'needs' => preg_match("~'maplibre'\s*=>\s*true~", $src) === 1 ? ['maplibre' => true] : [],
            ];
        }
    }
    $mapConsumers = 0;
    foreach ($mapDeclarations as $where => $assets) {
        if (!$callsMapHelper($assets['bundle'])) continue;
        $mapConsumers++;
        check(in_array('shared-map', AssetPlan::bundles($assets['needs'] ?? [], $assets['bundle']), true),
            "$where: its bundle calls a shared-map helper (panels-map.js) but does not need 'maplibre'");
    }
    check($mapConsumers >= 10, "the shared-map consumer check found only $mapConsumers bundles: its file walk is broken");
    check(AssetPlan::bundles(['echarts' => false, 'd3' => true], null)
        === ['shared-core', 'shared-d3'], 'the CDN-only flags changed which bundles load');
    // A Svelte block reads the runtime from shared-svelte, loaded once per
    // page however many Svelte blocks it carries — derived from the manifest
    // entry, not from a flag the block could forget.
    check(AssetPlan::bundles([], 'collection-intro') === ['shared-core', 'shared-svelte', 'blocks/collection-intro']
        && AssetPlan::bundles([], 'pipeline-explainer') === ['shared-core', 'shared-svelte', 'blocks/pipeline-explainer'],
        'a Svelte block no longer loads the shared Svelte runtime ahead of its bundle');
    check(!in_array('shared-svelte', AssetPlan::bundles(['table' => true], 'index-overview'), true),
        'a block without Svelte loads the shared Svelte runtime');
    check(is_file($root . '/asset/js/dist/shared-svelte.min.js'), 'asset/js/dist/shared-svelte.min.js is not built');
    try {
        AssetPlan::bundles([], 'unknown-bundle');
        check(false, 'unknown bundle was accepted');
    } catch (\RuntimeException $e) {
        check(true, 'unknown bundle rejected');
    }
    // An unknown flag is a typo or a removed flag, and either way the block
    // would load without what it asked for. `renderers` and `wordcloud` (the
    // echarts-wordcloud plugin, dropped once C.wordcloud laid the clouds out
    // itself) are the removed ones.
    foreach (['renderers', 'wordcloud', 'mapLibre', 'chartoptions', 0] as $flag) {
        try {
            AssetPlan::bundles([$flag => true], null);
            check(false, "unknown needs flag '$flag' was accepted");
        } catch (\RuntimeException $e) {
            check(true, 'unknown needs flag rejected');
        }
    }
    // scripts/check-blocks.js reads FLAGS out of the source, so its literal
    // shape is part of the contract: one flat list of single-quoted names.
    $assetPlanSource = (string) file_get_contents($root . '/src/Site/AssetPlan.php');
    check(
        preg_match("~public const FLAGS = \[\s*((?:'[A-Za-z0-9]+',\s*)+)\];~", $assetPlanSource, $flagsMatch) === 1
            && preg_match_all("~'([A-Za-z0-9]+)'~", $flagsMatch[1], $flagNames) === count(AssetPlan::FLAGS)
            && $flagNames[1] === AssetPlan::FLAGS,
        'AssetPlan::FLAGS is no longer a flat list of single-quoted strings'
    );

    // V-03: an embed overrides the brand only when its seed differs from the
    // theme's stock one, and always as a SEED (iwac-embed.css derives it).
    $seeds = EmbedBrand::seeds();
    check(($seeds['primary'] ?? '') === '#1c2f9e', 'config/theme-seeds.php lost the stock primary seed');
    check(($seeds['secondary'] ?? '') === '#85253a', 'config/theme-seeds.php lost the stock secondary seed');
    check(EmbedBrand::accents('#1C2F9E', '#85253a') === ['primary' => '', 'secondary' => ''],
        'the stock seeds must not override the embed token sheet');
    check(EmbedBrand::accents('1c2f9e', '') === ['primary' => '', 'secondary' => ''],
        'a bare stock seed must not override either');
    // The theme reads its pre-redesign defaults, stored by any settings save
    // before 2.33, as unset (IWAC-theme BrandSeeds); so does the embed.
    check(EmbedBrand::accents('#E64A19', '#394f68') === ['primary' => '', 'secondary' => ''],
        'the legacy orange/slate settings must count as unset');
    check(EmbedBrand::accents('e64a19', '394F68') === ['primary' => '', 'secondary' => ''],
        'bare legacy settings must count as unset too');
    check(EmbedBrand::accents('#e64a1a', '')['primary'] === '#e64a1a',
        'a value one step off the legacy orange is a deliberate choice and must override');
    check(EmbedBrand::accents('#123456', '#abc')['primary'] === '#123456', 'a tuned seed must override');
    check(EmbedBrand::accents('#123456', '#abc')['secondary'] === '#aabbcc', 'a short secondary must expand');
    check(EmbedBrand::accents('red; color: x', '')['primary'] === '', 'a non-hex setting must be refused');
    // An embed follows the site's theme: no URL parameter recolours it (#27).
    $accentsParams = (new ReflectionMethod(EmbedBrand::class, 'accents'))->getParameters();
    check(array_map(static fn ($p) => $p->getName(), $accentsParams) === ['themePrimary', 'themeSecondary', 'seeds'],
        'EmbedBrand::accents() takes the theme settings only');

    // The embed loads the theme's self-hosted fonts.css when the site's theme
    // ships it, and otherwise no webfont at all (the system stack; #34).
    check(($seeds['fontsCss'] ?? '') === 'asset/css/fonts.css', 'config/theme-seeds.php lost the theme fontsCss');
    check(!array_key_exists('fontsUrl', $seeds), 'config/theme-seeds.php still carries the deprecated fontsUrl');
    $themeRoot = sys_get_temp_dir() . '/iwac-vis-theme-' . getmypid();
    @mkdir($themeRoot . '/asset/css', 0777, true);
    check(EmbedBrand::themeFontsAsset($themeRoot) === null, 'a theme without fonts.css must load no webfont');
    file_put_contents($themeRoot . '/asset/css/fonts.css', '');
    check(EmbedBrand::themeFontsAsset($themeRoot) === 'css/fonts.css',
        "the embed must load the theme's own fonts.css when the theme ships it");
    check(EmbedBrand::themeFontsAsset(null) === null, 'no site theme must load no webfont');
    check(EmbedBrand::themeFontsAsset($themeRoot, ['fontsCss' => 'asset/../config.php']) === null,
        'a fontsCss outside asset/css/ must be refused');
    unlink($themeRoot . '/asset/css/fonts.css');
    rmdir($themeRoot . '/asset/css');
    rmdir($themeRoot . '/asset');
    rmdir($themeRoot);
    $embedLayout = (string) file_get_contents($root . '/view/iwac-visualizations/layout/embed.phtml');
    // French puts a no-break space before the colon, so the colon is part of the
    // sentence the catalogue translates, not glued on after it.
    check(strpos($embedLayout, "translate('Source: %s')") !== false
        && strpos((string) file_get_contents($root . '/language/fr.po'), "msgid \"Source: %s\"\nmsgstr \"Source\u{00A0}: %s\"") !== false,
        'the embed footer\'s "Source:" is not one translatable sentence');
    check(strpos($embedLayout, 'fonts.bunny.net') === false && strpos($embedLayout, 'WEBFONT_') === false,
        'the embed layout must make no third-party font request');

    // V-15: embeds carry Omeka's session cookie, so a shared cache must not
    // keep them.
    $embedSource = (string) file_get_contents($root . '/src/Controller/Site/EmbedController.php');
    check(strpos($embedSource, "'Cache-Control', 'private, max-age=300'") !== false
        && strpos($embedSource, "'public, max-age") === false,
        'embed responses must be cacheable by the browser only (private)');

    require __DIR__ . '/timeline.php';
    require __DIR__ . '/exhibition_index.php';

    if ($failures) {
        fwrite(STDERR, "\nPHP behavioral tests failed:\n");
        foreach ($failures as $failure) {
            fwrite(STDERR, '  - ' . $failure . "\n");
        }
        exit(1);
    }

    echo sprintf("PHP behavioral tests passed: %d checks\n", $checks);
}
