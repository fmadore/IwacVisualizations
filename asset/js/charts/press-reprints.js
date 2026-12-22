/**
 * IWAC Visualizations — Press Reprints page block (orchestrator)
 *
 * Near-duplicate article pairs across different newspapers (ROADMAP
 * 9.9): syndicated wire copy, shared communiqués, straight reprints.
 * Loads `press-reprints.json` (built by `scripts/generate_reprints.py`
 * via embedding cosine similarity, confirmed or extended by word-trigram
 * overlap of the two OCR texts — see the AI-provenance note in the
 * block description) and renders:
 *
 *   - summary cards — published pairs, newspapers involved, median
 *     day gap, articles scanned
 *   - circulation network — newspapers as nodes (country-colored),
 *     edge width = number of shared texts
 *   - the pair table — similarity, shared wording, day gap, both articles linked to
 *     their IWAC items
 *
 * Load order: after shared/panels.js + chart-options*.js + table.js.
 */
(function () {
    'use strict';

    var ns = window.IWACVis;
    if (!ns || !ns.panels || !ns.chartOptions) {
        console.warn('IWACVis press reprints: missing panels or chartOptions — check script load order');
        return;
    }
    var P = ns.panels;
    var C = ns.chartOptions;

    if (ns.addTranslations) {
        ns.addTranslations('en', {
            'reprints.title':          'Possible press reprints and shared copy',
            'reprints.description':    'Pairs of articles from different newspapers whose AI representations of their full texts are near-identical, or similar with much of their wording in common (runs of three words). These matches may identify agency dispatches, shared communiqués or reprints; a pair found by its representation alone can also reflect similar subject matter. Read both articles before concluding that a text was copied or identifying a source.',
            'reprints.card_pairs':     'Candidate article pairs',
            'reprints.card_papers':    'Newspapers involved',
            'reprints.card_gap':       'Median gap (days)',
            'reprints.card_scanned':   'Articles compared',
            'reprints.network_title':  'Circulation network',
            'reprints.network_desc':   'Each point is a newspaper. Thicker lines indicate more candidate article pairs shared by two newspapers; larger points indicate involvement in more pairs. Colours show the newspaper’s country. The same article can occur in several pairs, and links do not show a direction of copying.',
            'reprints.network_tip':    '{a} ↔ {b}: {n} candidate pairs',
            'reprints.node_tip':       '{name}: {n} candidate pairs',
            'reprints.table_title':    'Candidate article pairs',
            'reprints.table_desc':     'Candidate pairs ranked by similarity score, on a 0–1 scale and not a probability of copying. Shared wording is the share of three-word runs the two texts have in common; a dash means a text could not be compared. Publication-date gaps can help investigate circulation, but do not distinguish agency dispatches from reprints on their own. “Found by” says whether a pair qualified on its representation alone (near-identical text) or needed enough wording in common as well (shared wording).',
            'reprints.col_sim':        'Similarity',
            'reprints.col_words':      'Shared wording',
            'reprints.col_match':      'Found by',
            'reprints.match_semantic': 'Near-identical text',
            'reprints.match_lexical':  'Shared wording',
            'reprints.col_gap':        'Gap (days)',
            'reprints.col_article_a':  'Article A',
            'reprints.col_paper_a':    'Newspaper A',
            'reprints.col_article_b':  'Article B',
            'reprints.col_paper_b':    'Newspaper B',
            'reprints.truncated':      'Showing the {n} highest-scoring pairs. Additional pairs above the matching threshold are omitted from this view.',
            'reprints.truncated_of':   'The table lists the {n} highest-scoring of {total} candidate pairs.'
        });
        ns.addTranslations('fr', {
            'reprints.title':          'Reprises de presse et textes communs possibles',
            'reprints.description':    'Paires d’articles de journaux différents dont les représentations des textes intégraux produites par IA sont quasi identiques, ou similaires avec une grande part de formulations communes (suites de trois mots). Ces rapprochements peuvent signaler des dépêches d’agence, des communiqués communs ou des reprises ; une paire repérée par sa seule représentation peut aussi refléter des sujets proches. Lisez les deux articles avant de conclure à une reprise ou d’en identifier la source.',
            'reprints.card_pairs':     'Paires d’articles candidates',
            'reprints.card_papers':    'Journaux concernés',
            'reprints.card_gap':       'Écart médian (jours)',
            'reprints.card_scanned':   'Articles comparés',
            'reprints.network_title':  'Réseau de circulation',
            'reprints.network_desc':   'Chaque point correspond à un journal. Les lignes épaisses indiquent davantage de paires d’articles candidates entre deux journaux\u202f; les grands points indiquent une participation à davantage de paires. Les couleurs indiquent le pays du journal. Un article peut figurer dans plusieurs paires et les liens n’indiquent pas le sens d’une reprise.',
            'reprints.network_tip':    '{a} ↔ {b}\u00a0: {n} paires candidates',
            'reprints.node_tip':       '{name}\u00a0: {n} paires candidates',
            'reprints.table_title':    'Paires d’articles candidates',
            'reprints.table_desc':     'Paires candidates classées par score de similarité, sur une échelle de 0 à 1, qui ne donne pas une probabilité de reprise. Les formulations communes indiquent la part des suites de trois mots partagées par les deux textes ; un tiret signale qu’un texte n’a pas pu être comparé. L’écart entre les dates de publication aide à étudier la circulation, mais ne suffit pas à distinguer une dépêche d’agence d’une reprise. La colonne «\u00a0Repérage\u00a0» indique si une paire a été retenue sur sa seule représentation (texte quasi identique) ou grâce à une part suffisante de formulations communes.',
            'reprints.col_sim':        'Similarité',
            'reprints.col_words':      'Formulations communes',
            'reprints.col_match':      'Repérage',
            'reprints.match_semantic': 'Texte quasi identique',
            'reprints.match_lexical':  'Formulations communes',
            'reprints.col_gap':        'Écart (jours)',
            'reprints.col_article_a':  'Article A',
            'reprints.col_paper_a':    'Journal A',
            'reprints.col_article_b':  'Article B',
            'reprints.col_paper_b':    'Journal B',
            'reprints.truncated':      'Affichage des {n} paires aux scores les plus élevés. D’autres paires dépassant le seuil de similarité sont omises de cette vue.',
            'reprints.truncated_of':   'Le tableau présente les {n} paires aux scores les plus élevés, sur {total} paires candidates.'
        });
    }

    /**
     * How many pairs the comparison found — not how many the table lists,
     * which is capped by the generator. `pairs_found` names it; bundles built
     * before that key carry the same number as `cross_newspaper_pairs`, and a
     * truncated bundle with neither can only say "at least".
     */
    function pairsFound(data) {
        var s = data.stats || {};
        if (s.pairs_found != null) return s.pairs_found;
        if (s.cross_newspaper_pairs != null) return s.cross_newspaper_pairs;
        return data.truncated ? null : s.published_pairs;
    }

    function pairsCard(data) {
        var found = pairsFound(data);
        return found != null
            ? { value: found, labelKey: 'reprints.card_pairs' }
            : {
                value: P.formatNumber((data.stats || {}).published_pairs || 0) + '+',
                text: true,
                labelKey: 'reprints.card_pairs'
            };
    }

    /** What put a pair in the list, for the reader. */
    function matchLabel(pair) {
        if (pair.test === 'lexical') return P.t('reprints.match_lexical');
        return pair.test === 'semantic' ? P.t('reprints.match_semantic') : '—';
    }

    function truncationNote(data, shown) {
        var found = pairsFound(data);
        return found != null
            ? P.t('reprints.truncated_of', { n: P.formatNumber(shown), total: P.formatNumber(found) })
            : P.t('reprints.truncated', { n: P.formatNumber(shown) });
    }
    ns.pressReprints = {
        pairsFound: pairsFound, pairsCard: pairsCard,
        matchLabel: matchLabel, truncationNote: truncationNote
    };

    function buildLayout(container, data, ctx) {
        container.innerHTML = '';
        var root = P.el('div', 'iwac-vis-overview-root iwac-vis-reprints-root');
        container.appendChild(root);

        var header = P.el('div', 'iwac-vis-block-header iwac-vis-reprints-header');
        header.appendChild(P.el('h3', 'iwac-vis-block-header__title', P.t('reprints.title')));
        header.appendChild(P.el('p', 'iwac-vis-block-header__desc',
            P.t('reprints.description')));
        root.appendChild(header);

        var s = data.stats || {};
        root.appendChild(P.buildSummaryCards([
            pairsCard(data),
            { value: s.newspapers_involved,       labelKey: 'reprints.card_papers' },
            { value: s.median_day_gap,            labelKey: 'reprints.card_gap' },
            { value: s.articles_with_embeddings,  labelKey: 'reprints.card_scanned' }
        ]));

        var grid = P.buildChartsGrid();
        root.appendChild(grid);

        var networkPanel = P.buildPanel(
            'iwac-vis-panel iwac-vis-panel--wide iwac-vis-reprints-network',
            P.t('reprints.network_title'), P.t('reprints.network_desc'));
        grid.appendChild(networkPanel.panel);

        var tablePanel = P.buildPanel(
            'iwac-vis-panel iwac-vis-panel--wide',
            P.t('reprints.table_title'), P.t('reprints.table_desc'));
        grid.appendChild(tablePanel.panel);

        renderNetwork(networkPanel, data);
        renderTable(tablePanel, data, ctx);
    }

    /* --------------------------------------------------------------- */
    /*  Circulation network — newspapers as nodes, shared-text edges     */
    /* --------------------------------------------------------------- */

    function renderNetwork(panel, data) {
        var papers = data.newspapers || [];
        var links = data.links || [];
        if (!papers.length || !links.length) {
            panel.chart.appendChild(P.buildEmptyState());
            return;
        }
        var maxPairs = Math.max.apply(null, papers.map(function (p) { return p.pairs || 1; }));
        var maxLink = Math.max.apply(null, links.map(function (l) { return l[2] || 1; }));

        // The shared graph toolbar replaces the generic panel toolbar.
        if (panel.panel && panel.panel.setAttribute) {
            panel.panel.setAttribute('data-iwac-no-panel-toolbar', '1');
        }

        var chart = ns.registerChart(panel.chart, function (el, chart) {
            var tokens = ns.getChartTokens();
            var nodes = papers.map(function (p) {
                return {
                    id: p.name,
                    name: p.name,
                    value: p.pairs,
                    symbolSize: 12 + Math.sqrt((p.pairs || 1) / maxPairs) * 30,
                    itemStyle: { color: C._countryColor(p.country || '') },
                    label: { show: true, position: 'right', fontSize: 11 }
                };
            });
            var edges = links.map(function (l) {
                return {
                    source: l[0],
                    target: l[1],
                    value: l[2],
                    lineStyle: {
                        width: 1 + (l[2] / maxLink) * 6,
                        color: tokens.border,
                        curveness: 0.15
                    }
                };
            });
            chart.setOption({
                // The graph chrome makes this panel fullscreen-capable.
                tooltip: C._inPanelTooltip({
                    formatter: function (p) {
                        if (p.dataType === 'edge') {
                            return P.t('reprints.network_tip', {
                                a: P.escapeHtml(p.data.source),
                                b: P.escapeHtml(p.data.target),
                                n: P.formatNumber(p.data.value || 0)
                            });
                        }
                        return P.t('reprints.node_tip', {
                            name: P.escapeHtml(p.data.name || ''),
                            n: P.formatNumber(p.data.value || 0)
                        });
                    }
                }),
                series: [Object.assign(
                    // The shared frozen-force skeleton owns the circular
                    // seed + layoutAnimation:false pairing (load-bearing —
                    // see C._forceGraphBase).
                    C._forceGraphBase({ gravity: 0.1 }),
                    {
                        data: nodes,
                        links: edges,
                        emphasis: {
                            focus: 'adjacency',
                            lineStyle: { width: 8 }
                        }
                    }
                )]
            }, true);
        });

        // Shared graph chrome (zoom / reset / PNG download / fullscreen);
        // no click-through: nodes are newspapers, not linkable items.
        if (chart) {
            P.buildGraphPanelToolbar(panel, chart, {
                downloadName: 'iwac-press-reprints-network.png'
            });
        }
    }

    /* --------------------------------------------------------------- */
    /*  Pair table                                                       */
    /* --------------------------------------------------------------- */

    function renderTable(panel, data, ctx) {
        var pairs = data.pairs || [];
        if (!pairs.length) {
            panel.chart.appendChild(P.buildEmptyState());
            return;
        }
        var rows = pairs.map(function (p) {
            return {
                // Pre-formatted: the shared number renderer would show a
                // missing day gap as "0", which reads as same-day.
                sim: (p.similarity != null) ? P.formatNumber(p.similarity, { minimumFractionDigits: 3, maximumFractionDigits: 3 }) : '',
                // Null when either OCR text was missing, and absent from
                // bundles built before the lexical check existed.
                words: (p.lexical_jaccard != null) ? P.formatPercent(p.lexical_jaccard * 100, 0) : '—',
                match: matchLabel(p),
                gap: (p.day_gap != null) ? String(p.day_gap) : '—',
                titleA: p.a.title || ('#' + p.a.o_id),
                hrefA: ctx.siteBase ? (P.itemUrl(ctx.siteBase, p.a.o_id) || null) : null,
                paperA: p.a.newspaper,
                titleB: p.b.title || ('#' + p.b.o_id),
                hrefB: ctx.siteBase ? (P.itemUrl(ctx.siteBase, p.b.o_id) || null) : null,
                paperB: p.b.newspaper
            };
        });
        var table = P.buildTable({
            columns: [
                { key: 'sim',    label: P.t('reprints.col_sim'),       width: '6rem' },
                { key: 'words',  label: P.t('reprints.col_words'),     width: '7rem' },
                { key: 'match',  label: P.t('reprints.col_match'),     width: '8rem' },
                { key: 'gap',    label: P.t('reprints.col_gap'),       width: '6rem' },
                // Both articles are labelled lines of their own: the pair is
                // the finding, so promoting one of them to the record's
                // headline would state a precedence the data does not have.
                { key: 'titleA', label: P.t('reprints.col_article_a'), render: 'link', linkKey: 'hrefA', card: 'row' },
                { key: 'paperA', label: P.t('reprints.col_paper_a') },
                { key: 'titleB', label: P.t('reprints.col_article_b'), render: 'link', linkKey: 'hrefB', card: 'row' },
                { key: 'paperB', label: P.t('reprints.col_paper_b') }
            ],
            rows: rows,
            pageSize: 10
        });
        panel.chart.classList.add('iwac-vis-reprints-tablehost');
        panel.chart.appendChild(table.root);
        if (data.truncated) {
            panel.panel.appendChild(P.el('p', 'iwac-vis-reprints-note',
                truncationNote(data, pairs.length)));
        }
    }

    P.bootBlock({
        selector:       '.iwac-vis-reprints',
        warnLabel:      'IWACVis press reprints',
        requireECharts: true,
        dataFile:       'press-reprints.json',
        render:         buildLayout
    });
})();
