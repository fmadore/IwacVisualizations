/**
 * IWAC Visualizations — Term Trends page block (orchestrator)
 *
 * The "IWAC Ngram viewer" (ROADMAP 9.6): plot the per-year document
 * frequency of ANY frequent lemma in the articles subset. Distinct from
 * Keyword Explorer (item tagging) and Scary Terms (fixed vocabulary) —
 * this is full-text.
 *
 * Data: `term-trends-index.json` (search index + per-year article totals)
 * up front; per-letter shards `term-trends/{a..z,0}.json` fetched lazily
 * when a term is first selected. Both built by
 * `scripts/generate_term_trends.py`.
 *
 * UI: search box with a suggestion dropdown, removable term chips (max 8),
 * absolute-count vs share-of-articles toggle, multi-line chart. The picks
 * and the measure are URL-addressable (`?ngram.terms=islam,religion`).
 *
 * Load order: after shared/panels.js + shared/chart-options*.js.
 */
(function () {
    'use strict';

    var ns = window.IWACVis;
    if (!ns || !ns.panels || !ns.chartOptions) {
        console.warn('IWACVis term-trends: missing panels or chartOptions — check script load order');
        return;
    }
    var P = ns.panels;
    var C = ns.chartOptions;

    var MAX_SELECTED = 8;
    var SUGGESTION_LIMIT = 12;
    // A share of one to four articles is noise drawn at the scale of a trend
    // (1964 reached 100 % on three articles): under this many articles a year
    // is a gap in share mode, as in Press Language (issue #56). Counts are
    // drawn whatever their base.
    var MIN_ARTICLES_PER_YEAR = 5;
    // Default picks for the empty state — the first of these present in
    // the vocabulary are preselected so the block never opens blank.
    var DEFAULT_TERMS = ['islam', 'musulman', 'religion'];

    if (ns.addTranslations) {
        ns.addTranslations('en', {
            'ngram.title':           'Term trends',
            'ngram.description':     'Number or share of each year’s articles containing a selected word. Only dated articles with usable processed text enter the calculation, and repeated uses count once per article. Search among the {n} most frequent dictionary forms: “terroriste” and “terroristes” count together. Changes reflect the collected texts and may also be affected by text-recognition errors.',
            'ngram.search':          'Search a term…',
            'ngram.no_matches':      'No matching term',
            'ngram.selected':        'Terms (up to {max})',
            'ngram.clear':           'Clear',
            'ngram.remove':          'Remove {term}',
            'ngram.limit':           'You can chart up to {max} terms. Remove one to add “{term}”.',
            'ngram.gap_note':        'In shares, a year with fewer than {min} articles is left as a gap.',
            'ngram.too_few':         'Too few articles to show a share ({total}; the minimum is {min})',
            'ngram.mode_label':      'Measure',
            'ngram.mode_share':      'Share of articles',
            'ngram.mode_count':      'Article count',
            'ngram.axis_share':      '% of articles',
            'ngram.axis_count':      'Articles',
            'ngram.tip_share':       '{pct}% of {total} articles',
            'ngram.tip_count':       '{count} of {total} articles',
            'ngram.empty':           'Search for a term above to chart it.',
            'ngram.in_articles':     'in {count} articles',
            'ngram.in_articles_one': 'in {count} article'
        });
        ns.addTranslations('fr', {
            'ngram.title':           'Tendances lexicales',
            'ngram.description':     'Nombre ou part des articles de chaque année contenant un mot sélectionné. Le calcul porte sur les articles datés dont le texte traité est exploitable\u202f; les répétitions comptent une seule fois par article. La recherche couvre les {n} formes de dictionnaire les plus fréquentes\u00a0: «\u00a0terroriste\u00a0» et «\u00a0terroristes\u00a0» sont comptés ensemble. Les variations reflètent les textes collectés et peuvent aussi subir l’effet des erreurs de reconnaissance du texte.',
            'ngram.search':          'Rechercher un terme…',
            'ngram.no_matches':      'Aucun terme correspondant',
            'ngram.selected':        'Termes (jusqu’à {max})',
            'ngram.clear':           'Effacer',
            'ngram.remove':          'Retirer {term}',
            'ngram.limit':           'Le graphique accepte {max} termes au plus. Retirez-en un pour ajouter «\u00a0{term}\u00a0».',
            'ngram.gap_note':        'En part des articles, une année comptant moins de {min} articles reste vide.',
            'ngram.too_few':         'Trop peu d’articles pour afficher une part ({total}\u202f; le minimum est de {min})',
            'ngram.mode_label':      'Mesure',
            'ngram.mode_share':      'Part des articles',
            'ngram.mode_count':      'Nombre d’articles',
            'ngram.axis_share':      '% des articles',
            'ngram.axis_count':      'Articles',
            'ngram.tip_share':       '{pct}\u202f% de {total} articles',
            'ngram.tip_count':       '{count} articles sur {total}',
            'ngram.empty':           'Recherchez un terme ci-dessus pour le tracer.',
            'ngram.in_articles':     'dans {count} articles',
            'ngram.in_articles_one': 'dans {count} article'
        });
    }

    /**
     * The picker's suggestions for an accent-folded query: prefix matches
     * first, then substring matches, each most-frequent-first (the index is
     * frequency-sorted). The scan stops once `limit` prefixes are found,
     * never on substring matches: it used to stop at 3 × `limit` matches of
     * either kind, so `aire` — 55 frequent words contain it — never reached
     * `aire` itself, its only prefix match.
     */
    function matchTerms(terms, foldedTerms, query, limit) {
        var prefix = [];
        var infix = [];
        for (var i = 0; i < terms.length && prefix.length < limit; i++) {
            var pos = foldedTerms[i].indexOf(query);
            if (pos === 0) prefix.push(terms[i]);
            else if (pos > 0 && infix.length < limit) infix.push(terms[i]);
        }
        return prefix.concat(infix).slice(0, limit);
    }

    /** Each year's share of its articles, in %, thin years left as gaps. */
    function shareSeries(counts, totals) {
        return C.maskThinPoints(counts.map(function (count, i) {
            return totals[i] ? Math.round(10000 * count / totals[i]) / 100 : null;
        }), totals, MIN_ARTICLES_PER_YEAR);
    }
    ns.termTrends = { matchTerms: matchTerms, shareSeries: shareSeries };

    /** Client-side twin of generate_term_trends.py::shard_key. NFD puts
     *  the base letter first, so the accent-folded initial is simply the
     *  first char of the decomposition — no combining-mark stripping. */
    function shardKey(term) {
        if (!term) return '0';
        var c = term.charAt(0).normalize('NFD').charAt(0).toLowerCase();
        return (c >= 'a' && c <= 'z') ? c : '0';
    }


    function buildLayout(container, index, dataBase) {
        var years = index.years || [];
        var totals = index.totals || [];
        var terms = index.terms || [];   // [[term, total], ...] sorted desc
        var termTotals = {};
        terms.forEach(function (pair) { termTotals[pair[0]] = pair[1]; });

        container.innerHTML = '';
        var root = P.el('div', 'iwac-vis-ngram-root');
        container.appendChild(root);

        var header = P.el('div', 'iwac-vis-block-header iwac-vis-ngram-header');
        header.appendChild(P.el('h2', 'iwac-vis-block-header__title', P.t('ngram.title')));
        header.appendChild(P.el('p', 'iwac-vis-block-header__desc',
            P.t('ngram.description', { n: P.formatNumber(terms.length) })
                + ' ' + P.t('ngram.gap_note', { min: MIN_ARTICLES_PER_YEAR })));
        root.appendChild(header);

        var state = {
            selected: [],          // ordered term strings
            mode: 'share'          // 'share' | 'count'
        };
        var store = P.createStore(state);
        // The Ngram viewer's whole value is the shareable address:
        // `?ngram.terms=islam,laïcité&ngram.mode=count`. Unknown terms are
        // dropped on the way in; the cap applies as it does to the picker.
        var url = P.bindUrlState ? P.bindUrlState(store, {
            prefix: 'ngram',
            root: container,
            keys: [
                { key: 'selected', param: 'terms',
                  parse: function (raw) {
                      var out = [];
                      String(raw).split(',').forEach(function (term) {
                          term = term.trim();
                          if (term && out.indexOf(term) === -1
                                  && Object.prototype.hasOwnProperty.call(termTotals, term)
                                  && out.length < MAX_SELECTED) {
                              out.push(term);
                          }
                      });
                      return out;
                  } },
                { key: 'mode', values: ['share', 'count'] }
            ]
        }) : null;
        var seriesCache = {};      // term -> counts array
        var shardPromises = {};    // shard key -> Promise<shard object>

        // --- Controls ---------------------------------------------------
        var controls = P.el('div', 'iwac-vis-ngram-controls');
        root.appendChild(controls);

        var foldedTerms = null;    // P.foldAccents of each index term
        var search = P.buildSearchDropdown({
            placeholder: P.t('ngram.search'),
            emptyText: P.t('ngram.no_matches'),
            // The shared `.iwac-vis-search` skin, plus a hook for the box's
            // share of the controls row.
            classes: { root: 'iwac-vis-search iwac-vis-ngram-search' },
            getMatches: function (query) {
                // Accent-insensitive on both sides, so `laicite` finds
                // `laïcité` and `benin` finds `bénin`. The folded index is
                // built once, on the first keystroke.
                query = P.foldAccents(query);
                if (!foldedTerms) {
                    foldedTerms = terms.map(function (pair) {
                        return P.foldAccents(pair[0]);
                    });
                }
                return matchTerms(terms, foldedTerms, query, SUGGESTION_LIMIT)
                    .map(function (pair) {
                        return {
                            label: pair[0],
                            // A number, so t() picks "1 article" itself.
                            detail: P.t('ngram.in_articles', { count: pair[1] })
                        };
                    });
            },
            onPick: function (m) {
                addTerm(m.label);
                search.input.focus();
            }
        });
        controls.appendChild(search.root);

        // A toggle group, announced as one: the pair chooses how the same
        // series is expressed, and `--active` alone said so only in colour.
        var modeTabs = P.buildSegmented({
            name: 'ngram-mode',
            ariaLabel: P.t('ngram.mode_label'),
            options: [
                { key: 'share', label: P.t('ngram.mode_share') },
                { key: 'count', label: P.t('ngram.mode_count') }
            ],
            active: state.mode,
            classes: { root: 'iwac-vis-tabs iwac-vis-ngram-mode' },
            onChange: function (key) { store.patch({ mode: key }); }
        });
        controls.appendChild(modeTabs.root);
        if (url && P.buildCopyLinkButton) {
            controls.appendChild(P.buildCopyLinkButton({ href: url.href }));
        }

        var chipsRow = P.el('div', 'iwac-vis-ngram-chips');
        root.appendChild(chipsRow);

        // Says why a ninth pick did nothing. Its own node, outside the chips
        // row: a live region that is rebuilt with its text already in it is
        // not announced.
        var notice = P.el('p', 'iwac-vis-muted iwac-vis-ngram-notice');
        notice.setAttribute('role', 'status');
        root.appendChild(notice);

        // --- Chart panel --------------------------------------------------
        var panel = P.el('div', 'iwac-vis-panel iwac-vis-ngram-panel');
        var chartEl = P.el('div', 'iwac-vis-chart iwac-vis-ngram-chart');
        panel.appendChild(chartEl);
        root.appendChild(panel);

        var currentInstance = null;
        ns.registerChart(chartEl, function (el, instance) {
            currentInstance = instance;
            draw();
        });

        // --- Shard loading ------------------------------------------------
        function loadTerm(term) {
            if (seriesCache[term]) return Promise.resolve(seriesCache[term]);
            var key = shardKey(term);
            if (!shardPromises[key]) {
                // A rejected fetch is evicted, so one network blip does
                // not break every term under that letter until reload.
                shardPromises[key] = P.fetchJSON(dataBase + 'term-trends/' + key + '.json')
                    .catch(function (err) {
                        delete shardPromises[key];
                        throw err;
                    });
            }
            return shardPromises[key].then(function (shard) {
                Object.keys(shard).forEach(function (t) {
                    seriesCache[t] = shard[t];
                });
                return seriesCache[term] || null;
            });
        }

        /** Fetch a term's series, then redraw if it is still selected. */
        function ensureLoaded(term) {
            loadTerm(term).then(function () {
                if (state.selected.indexOf(term) !== -1) draw();
            }).catch(function (err) {
                console.warn('IWACVis term-trends: shard load failed', err);
                removeTerm(term);
            });
        }

        function addTerm(term) {
            if (state.selected.indexOf(term) !== -1) return;
            if (state.selected.length >= MAX_SELECTED) {
                notice.textContent = P.t('ngram.limit', { max: MAX_SELECTED, term: term });
                return;
            }
            store.patch({ selected: state.selected.concat([term]) });
            ensureLoaded(term);
        }

        function removeTerm(term) {
            if (state.selected.indexOf(term) === -1) return;
            store.patch({ selected: state.selected.filter(function (t) { return t !== term; }) });
        }

        // --- Chips -----------------------------------------------------------
        function renderChips() {
            // Pressing a chip removes the chip that has the focus. Hand it to
            // the one that takes its place, or to the search box when the
            // row empties, instead of dropping it on <body>.
            var before = Array.prototype.slice.call(chipsRow.querySelectorAll('button'));
            var focusedAt = before.indexOf(document.activeElement);
            notice.textContent = '';
            chipsRow.innerHTML = '';
            chipsRow.appendChild(P.el('span', 'iwac-vis-ngram-chips__label',
                P.t('ngram.selected', { max: MAX_SELECTED })));
            state.selected.forEach(function (term) {
                var chip = P.el('button', 'iwac-vis-chip', term);
                chip.appendChild(P.icon('x'));
                chip.type = 'button';
                chip.setAttribute('aria-label', P.t('ngram.remove', { term: term }));
                chip.addEventListener('click', function () { removeTerm(term); });
                chipsRow.appendChild(chip);
            });
            if (state.selected.length > 1) {
                // `--sm`: it shares a line with the 28px term chips.
                var clear = P.el('button', 'iwac-vis-btn iwac-vis-btn--sm iwac-vis-btn--ghost',
                    P.t('ngram.clear'));
                clear.type = 'button';
                clear.addEventListener('click', function () {
                    store.patch({ selected: [] });
                });
                chipsRow.appendChild(clear);
            }
            if (focusedAt !== -1) {
                var chips = chipsRow.querySelectorAll('.iwac-vis-chip');
                (chips[Math.min(focusedAt, chips.length - 1)] || search.input)
                    .focus({ preventScroll: true });
            }
        }

        // --- Chart -----------------------------------------------------------
        function draw() {
            if (!currentInstance || currentInstance.isDisposed()) return;
            var ready = state.selected.filter(function (t) { return seriesCache[t]; });
            if (!ready.length) {
                currentInstance.setOption(P.emptyChartOption('ngram.empty'),
                    { notMerge: true });
                return;
            }
            var share = state.mode === 'share';
            var series = ready.map(function (term) {
                var counts = seriesCache[term] || [];
                var data = share ? shareSeries(counts, totals) : counts;
                return {
                    name: term,
                    type: 'line',
                    showSymbol: false,
                    symbol: 'circle',
                    symbolSize: 4,
                    lineStyle: { width: 2 },
                    emphasis: { focus: 'series' },
                    connectNulls: false,
                    data: data
                };
            });

            var dataZoom = C._dataZoom(years.length, { threshold: 30 });
            var option = {
                grid: C._grid({ left: 64, top: 56, bottom: 56 }),
                // Up to twelve series: isolating one meant clicking off
                // eleven others before the selector existed.
                legend: C._legend({ itemWidth: 14, itemHeight: 3, selector: true }),
                tooltip: {
                    trigger: 'axis',
                    confine: true,
                    formatter: C.sortedAxisTooltip({
                        row: function (p, i) {
                            var total = totals[i] || 0;
                            return p.marker + ' ' + P.labelled(P.escapeHtml(p.seriesName), share
                                ? P.t('ngram.tip_share', {
                                    pct: P.formatDecimal(p.value, 1), total: P.formatNumber(total) })
                                : P.t('ngram.tip_count', {
                                    count: p.value || 0,
                                    total: P.formatNumber(total) }));
                        },
                        footer: function (i) {
                            var total = totals[i] || 0;
                            return share && total < MIN_ARTICLES_PER_YEAR
                                ? P.t('ngram.too_few', { total: total, min: MIN_ARTICLES_PER_YEAR })
                                : '';
                        }
                    })
                },
                xAxis: {
                    type: 'category',
                    boundaryGap: false,
                    data: years.map(String),
                    name: P.t('Year'),
                    nameLocation: 'middle',
                    nameGap: 28
                },
                yAxis: Object.assign({ type: 'value' },
                    C._valueAxisName(share ? P.t('ngram.axis_share') : P.t('ngram.axis_count')),
                    share ? { axisLabel: C._percentAxisLabel() } : {}),
                dataZoom: dataZoom,
                series: series,
                animationDuration: 400
            };
            var R = ns.responsive;
            if (R && R.withMedia) {
                option = R.withMedia(option,
                    R.valueChartMedia({ hasZoom: dataZoom.length > 0 }));
            }
            // A merge where the chart's shape is unchanged: adding a term
            // used to reset the 65-year window to 0–100 and drop every
            // legend toggle. The empty-state title above is a different
            // shape, so the first real paint after it is still a rebuild.
            if (ns.repaint) ns.repaint(currentInstance, option, { lazyUpdate: true });
            else currentInstance.setOption(option, { notMerge: true, lazyUpdate: true });
        }

        // --- Wiring ----------------------------------------------------------
        store.subscribe(function () {
            renderChips();
            draw();
        }, { keys: ['selected'] });
        store.subscribe(function () {
            modeTabs.set(state.mode);
            draw();
        }, { keys: ['mode'] });

        // --- Boot ------------------------------------------------------------
        renderChips();
        if (state.selected.length) {
            // Restored from the URL: the picks are already in the state,
            // they only need their series.
            state.selected.forEach(ensureLoaded);
        } else {
            var defaults = DEFAULT_TERMS.filter(function (t) {
                return Object.prototype.hasOwnProperty.call(termTotals, t);
            });
            if (!defaults.length) {
                defaults = terms.slice(0, 3).map(function (pair) { return pair[0]; });
            }
            defaults.forEach(addTerm);
        }
    }

    P.bootBlock({
        selector:       '.iwac-vis-ngram',
        warnLabel:      'IWACVis term-trends',
        requireECharts: true,
        dataFile:       'term-trends-index.json',
        render:         function (container, index, ctx) {
            buildLayout(container, index, ctx.dataBase);
        }
    });
})();
