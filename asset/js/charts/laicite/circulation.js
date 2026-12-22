/**
 * IWAC Visualizations — Laïcité block: circulation (issue #19 D).
 *
 * Near-duplicate laïcité articles printed by different outlets.
 *
 * The question none of the other views can answer: does this coverage
 * *circulate*? A communiqué printed verbatim by eleven papers, a wire
 * dispatch picked up across a border, and eleven newsrooms independently
 * covering the same controversy are indistinguishable on a per-year item
 * count — and they are not the same finding. It bears directly on the
 * argument the dossier backs: a claim about the volume of debate is
 * weaker if the volume is one press release printed eleven times.
 *
 * Three parts, in the order the question is actually asked:
 *   1. a headline share — how much of the dossier is duplicated at all;
 *   2. duplication per decade, so the timeline's ridges can be read
 *      against it;
 *   3. the pairs themselves, because "trust me, they're duplicates" is
 *      not an argument a reader can check.
 *
 * The detection floor is the Press Reprints block's own threshold, so a
 * "reprint" means the same thing in both places.
 */
(function () {
    'use strict';

    var ns = window.IWACVis;
    if (!ns || !ns.panels) {
        console.warn('IWACVis.laicite circulation: missing panels — check load order');
        return;
    }
    var P = ns.panels;
    var C = ns.chartOptions;
    var L = ns.laicite = ns.laicite || {};

    /**
     * Duplication per decade, as a share of that decade's scanned
     * articles rather than a count.
     *
     * A share, because the corpus grows steadily: raw counts would peak
     * wherever the dossier is largest and report corpus growth under
     * another name — the same reasoning that made the arenas view use
     * shares. The share is what can be laid beside the timeline's
     * Ivorian 1993–2001 ridge and answer whether it is many voices or
     * one text moving between titles.
     */
    function decadeOption(bundle) {
        var byDecade = bundle.by_decade || {};
        var decades = Object.keys(byDecade).sort();
        if (!decades.length) return P.emptyChartOption();

        var palette = (ns.getPalette && ns.getPalette()) || [];
        var R = ns.responsive;
        var option = {
            // 64px left: the rotated axis name needs the gutter, and
            // R.valueChartMedia narrows it on a phone.
            grid: C._grid({ left: 64, top: 24, bottom: 44 }),
            tooltip: {
                trigger: 'axis',
                confine: true,
                axisPointer: { type: 'shadow' },
                formatter: function (params) {
                    if (!params || !params.length) return '';
                    var p = params[0];
                    return C.itemTooltip(p.axisValue,
                        P.t('laicite.circulation_decade_tooltip', {
                            count: byDecade[decades[p.dataIndex]] || 0
                        }));
                }
            },
            xAxis: { type: 'category', data: decades.map(P.decadeLabel) },
            yAxis: Object.assign({ type: 'value' },
                C._valueAxisName(P.t('laicite.circulation_axis'))),
            series: [{
                type: 'bar',
                itemStyle: { color: palette[0] },
                data: decades.map(function (d) { return byDecade[d] || 0; })
            }]
        };
        return R && R.withMedia
            ? R.withMedia(option, R.valueChartMedia({ hasZoom: false }))
            : option;
    }

    /**
     * A similarity score as the Press Reprints view prints it: the cosine
     * itself, on its 0–1 scale, to three decimals. It used to go out as
     * `cosine × 100` with a percent sign, which reads as a probability of
     * copying — the one thing the score is not — and was the last view
     * still doing so after #28 moved the others (issue #56).
     */
    function formatScore(value) {
        return P.formatNumber(value, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
    }
    L.formatSimilarityScore = formatScore;

    /** The outlet pairs that share copy most often. */
    function buildLinkList(bundle) {
        var links = (bundle.links || []).slice(0, 15);
        var wrap = P.el('div', 'iwac-vis-laicite-circ-links');
        if (!links.length) return wrap;
        wrap.appendChild(P.el('h5', null, P.t('laicite.circulation_links_title')));
        var list = P.el('ul', 'iwac-vis-laicite-circ-link-list');
        links.forEach(function (row) {
            var li = P.el('li', 'iwac-vis-laicite-circ-link');
            li.appendChild(P.el('span', 'iwac-vis-laicite-circ-link-pair',
                row[0] + ' ⇄ ' + row[1]));
            li.appendChild(P.el('span', 'iwac-vis-laicite-circ-link-n',
                P.t('laicite.circulation_pairs_n', { count: row[2] })));
            list.appendChild(li);
        });
        wrap.appendChild(list);
        return wrap;
    }

    /**
     * The individual pairs. Shown, not just counted: a near-duplicate
     * claim is checkable only if the reader can open both sides and look.
     */
    function buildPairList(bundle, siteBase) {
        var pairs = bundle.pairs || [];
        var wrap = P.el('div', 'iwac-vis-laicite-circ-pairs');
        if (!pairs.length) return wrap;
        wrap.appendChild(P.el('h5', null, P.t('laicite.circulation_pairs_title')));
        wrap.appendChild(P.el('p', 'iwac-vis-panel-desc',
            P.t('laicite.circulation_pairs_desc', {
                listed: P.formatNumber(bundle.listed || pairs.length),
                total: P.formatNumber(bundle.total_pairs || pairs.length)
            })));

        var list = P.el('ul', 'iwac-vis-laicite-circ-pair-list');
        pairs.forEach(function (pair) {
            var li = P.el('li', 'iwac-vis-laicite-circ-pair');
            li.appendChild(P.el('span', 'iwac-vis-laicite-circ-sim',
                P.t('laicite.circulation_similarity', {
                    value: formatScore(pair.similarity)
                })));
            ['a', 'b'].forEach(function (side) {
                var item = pair[side] || {};
                var row = P.el('div', 'iwac-vis-laicite-circ-side');
                var title = item.title || '';
                if (siteBase && item.o_id) {
                    var link = P.el('a', 'iwac-vis-laicite-circ-title', title);
                    link.href = P.itemUrl(siteBase, item.o_id);
                    row.appendChild(link);
                } else {
                    row.appendChild(P.el('span', 'iwac-vis-laicite-circ-title', title));
                }
                var meta = [item.newspaper, item.year ? String(item.year) : '']
                    .filter(Boolean).join(' · ');
                if (meta) row.appendChild(P.el('span', 'iwac-vis-laicite-circ-meta', meta));
                li.appendChild(row);
            });
            list.appendChild(li);
            if (pair.text_check) {
                var check = pair.text_check;
                var evidence = P.el('details');
                evidence.appendChild(P.el('summary', null, P.t('laicite.research_reuse')));
                evidence.appendChild(P.el('p', null, P.t('laicite.research_reuse_' + check.status)));
                if (check.status === 'compared') {
                    evidence.appendChild(P.el('p', null, P.t('laicite.research_reuse_scores', {
                        sequence: L.formatDecimal(100 * check.sequence_ratio),
                        grams: L.formatDecimal(100 * check.fivegram_jaccard)
                    })));
                    evidence.appendChild(P.el('blockquote', null, check.excerpt_a));
                    evidence.appendChild(P.el('blockquote', null, check.excerpt_b));
                }
                li.appendChild(evidence);
            }

        });
        wrap.appendChild(list);
        return wrap;
    }

    /**
     * @param {Object} cfg {bundle, siteBase}
     * @returns {{root: HTMLElement, mount: function():void}}
     */
    L.buildCirculation = function (cfg) {
        var bundle = cfg.bundle || {};
        var root = P.el('div', 'iwac-vis-laicite-circulation');
        var mounts = [];

        var panel = P.el('div', 'iwac-vis-panel');
        panel.appendChild(P.el('h4', null, P.t('laicite.circulation_title')));
        panel.appendChild(P.el('p', 'iwac-vis-panel-desc',
            P.t('laicite.circulation_desc')));

        var scanned = bundle.scanned || 0;
        var reprinted = bundle.reprinted_items || 0;

        if (!scanned) {
            panel.appendChild(P.buildNoDataState());
            root.appendChild(panel);
            return { root: root, mount: function () {} };
        }

        // Headline first: one number that answers the question, with both
        // sides of the fraction on screen so the share is checkable.
        panel.appendChild(P.buildSummaryCards([
            { value: reprinted, labelKey: 'laicite.circulation_kpi_items' },
            { value: scanned, labelKey: 'laicite.circulation_kpi_scanned' },
            { value: L.formatPercent(L.pct(reprinted, scanned)), text: true,
              labelKey: 'laicite.circulation_kpi_share' },
            { value: bundle.total_pairs || 0, labelKey: 'laicite.circulation_kpi_pairs' }
        ]));

        // The floor and its blind spot, stated where the numbers are —
        // this counts only pairs where BOTH copies made the dossier, so
        // it is a floor and never a census.
        panel.appendChild(P.el('p', 'iwac-vis-panel-desc iwac-vis-laicite-circ-note',
            P.t('laicite.circulation_note', {
                threshold: formatScore(bundle.threshold || 0)
            })));

        if (!reprinted) {
            // A real and reportable answer, not an empty state: this
            // coverage is not syndicated copy.
            panel.appendChild(P.el('p', 'iwac-vis-laicite-circ-none',
                P.t('laicite.circulation_none')));
            root.appendChild(panel);
            return { root: root, mount: function () {} };
        }

        root.appendChild(panel);

        var decadePanel = P.buildPanel('iwac-vis-panel iwac-vis-laicite-circ-decade',
            P.t('laicite.circulation_decade_title'),
            P.t('laicite.circulation_decade_desc'));
        root.appendChild(decadePanel.panel);
        mounts.push(function () {
            ns.registerChart(decadePanel.chart, function (el, instance) {
                instance.setOption(decadeOption(bundle), { notMerge: true });
            });
        });

        var listPanel = P.el('div', 'iwac-vis-panel');
        listPanel.appendChild(buildLinkList(bundle));
        listPanel.appendChild(buildPairList(bundle, cfg.siteBase));
        root.appendChild(listPanel);

        return {
            root: root,
            mount: function () { mounts.forEach(function (fn) { fn(); }); }
        };
    };
})();
