/**
 * IWAC Visualizations — Entity Networks block (orchestrator)
 *
 * Fetches `asset/data/entity-networks-global.json` (the co-occurrence
 * entity graph with precomputed ForceAtlas2 positions), builds the
 * mode facet (Entities | Places), the toolbar (type chips, min-weight
 * select, node search) and the graph + details layout, then delegates
 * rendering to the two modules under `asset/js/charts/entity-networks/`:
 *
 *   - graph.js   — MapLibre GL graph renderer (abstract + geo modes)
 *   - details.js — selection sidebar
 *   - ego.js     — the selected entry's interactive neighbourhood graph,
 *                  shown in place of the map on the sidebar's request
 *
 * The geographic place network (entity-networks-spatial.json) is
 * fetched lazily on the first switch to "Places".
 */
(function () {
    'use strict';

    var ns = window.IWACVis;
    if (!ns || !ns.panels || !ns.entityNetworks ||
        !ns.entityNetworks.graph || !ns.entityNetworks.details ||
        !ns.entityNetworks.ego) {
        console.warn('IWACVis entity networks: missing panel modules — check script load order');
        return;
    }
    var P = ns.panels;
    var EN = ns.entityNetworks;

    var SEARCH_CAP = 10;

    var fold = P.foldAccents;

    /** Decode the generator's compact node rows into objects. */
    function decodeGlobal(payload) {
        return {
            types: payload.types,
            weightMin: (payload._meta && payload._meta.weight_min) || 2,
            nodes: payload.nodes.map(function (r) {
                return {
                    id: r[0], label: r[1], type: r[2], count: r[3],
                    degree: r[4], strength: r[5], lng: r[6], lat: r[7], rank: r[8]
                };
            }),
            edges: payload.edges
        };
    }

    function decodeSpatial(payload) {
        return {
            types: null,
            weightMin: (payload._meta && payload._meta.weight_min) || 2,
            bounds: payload.bounds,
            nodes: payload.nodes.map(function (r, i) {
                return {
                    id: r[0], label: r[1], lng: r[2], lat: r[3],
                    count: r[4], degree: r[5], rank: i
                };
            }),
            edges: payload.edges
        };
    }


    /**
     * How many links a network can open on and still show its structure. A
     * property of the canvas, not of the corpus: about this many hairlines
     * over ~800 × 580 px leave the clusters visible, where the 135,515 of
     * 2026-12 drew one grey disc. Which minimum reaches it is read out of
     * each payload's own weights.
     */
    var READABLE_LINKS = 4000;
    var STEPS = [3, 4, 5, 7, 10, 15, 20, 30, 50, 75, 100, 200, 500, 1000];

    function linksAtLeast(data, min) {
        return data.edges.reduce(function (n, e) { return n + (e[2] >= min ? 1 : 0); }, 0);
    }

    /** The minimums worth offering: all links, then the steps that keep some. */
    function weightSteps(data) {
        return [data.weightMin].concat(STEPS.filter(function (step) {
            return step > data.weightMin && linksAtLeast(data, step) > 0;
        }));
    }

    /** The lowest step at which the network is readable, else the highest. */
    function defaultMin(data) {
        var steps = weightSteps(data);
        for (var i = 0; i < steps.length; i++) {
            if (linksAtLeast(data, steps[i]) <= READABLE_LINKS) return steps[i];
        }
        return steps[steps.length - 1];
    }

    EN.weightSteps = weightSteps;
    EN.defaultMin = defaultMin;

    function build(container, ctx, base, globalData) {
        container.innerHTML = '';
        var root = P.el('div', 'iwac-vis-networks-root');
        container.appendChild(root);

        /* ----------------------------------------------------------- */
        /*  Layout skeleton                                              */
        /* ----------------------------------------------------------- */

        // Fullscreen expands THIS element, not the bare canvas: the graph is
        // read through the toolbar above it and the details sidebar beside
        // it, and both are inside the layout. One block-level toggle does it
        // (below) — neither map carries MapLibre's own control.
        var layout = P.el('div', 'iwac-vis-layout--sidebar-end iwac-vis-networks-layout');
        var main = P.el('div', 'iwac-vis-networks-main');
        var aside = P.el('aside', 'iwac-vis-aside iwac-vis-networks-aside');
        layout.appendChild(main);
        layout.appendChild(aside);

        var graphPanel = P.buildPanel(
            'iwac-vis-panel iwac-vis-panel--wide iwac-vis-networks-graph-panel',
            P.t('Co-occurrence network'),
            P.t('networks_description'),
            // The block's only panel, straight under the page's <h1>: a
            // section of the page, like Collection Overview's panels.
            { heading: 'h2' }
        );
        main.appendChild(graphPanel.panel);

        var abstractWrap = P.el('div', 'iwac-vis-map iwac-vis-networks-canvas');
        var geoWrap = P.el('div', 'iwac-vis-map iwac-vis-networks-canvas');
        geoWrap.style.display = 'none';
        graphPanel.chart.appendChild(abstractWrap);
        graphPanel.chart.appendChild(geoWrap);

        // The neighbourhood close-up takes the map's place rather than
        // squeezing into the sidebar: the force graph needs the canvas'
        // width to separate 25 labelled points. Its own heading names it
        // for the export and for a screen reader.
        var egoWrap = P.el('div', 'iwac-vis-networks-ego');
        egoWrap.hidden = true;
        var egoBar = P.el('div', 'iwac-vis-networks-ego__bar');
        var egoBack = P.el('button', 'iwac-vis-btn iwac-vis-networks-ego__back',
            P.t('Back to the full network'));
        egoBack.type = 'button';
        var egoTitle = P.el('h3', 'iwac-vis-networks-ego__title');
        egoBar.appendChild(egoBack);
        egoBar.appendChild(egoTitle);
        var egoCaption = P.el('p', 'iwac-vis-muted iwac-vis-networks-ego__caption');
        var egoHost = P.el('div', 'iwac-vis-networks-ego__graph');
        egoWrap.appendChild(egoBar);
        egoWrap.appendChild(egoCaption);
        egoWrap.appendChild(egoHost);
        graphPanel.chart.appendChild(egoWrap);

        root.appendChild(layout);

        /* ----------------------------------------------------------- */
        /*  Details sidebar                                              */
        /* ----------------------------------------------------------- */

        var details = EN.details.render(aside, {
            siteBase: ctx.siteBase,
            onJump: function (index) {
                // In the close-up too: the map follows the selection behind
                // it, and the new selection redraws the neighbourhood.
                activeGraph().focusNode(index);
            },
            onHover: function (index) {
                activeGraph().highlight(index);
            },
            onToggleEgo: function (on) { setEgo(on); }
        });

        // What the sidebar says is what the map draws: the links left at the
        // current minimum, out of the links there are.
        function overviewFor(data, isGeo) {
            if (!data) { details.setOverview('', ''); return; }
            var min = currentMin(data);
            var shown = linksAtLeast(data, min);
            var all = shown === data.edges.length;
            var stats = P.t((isGeo ? 'network_stats_places' : 'network_stats_entities')
                + (all ? '' : '_shown'), {
                nodes: P.formatNumber(data.nodes.length),
                links: P.formatNumber(data.edges.length),
                shown: P.formatNumber(shown)
            });
            var note = P.t(all ? 'network_links_note' : 'network_links_note_min', { count: min });
            details.setOverview(stats, note);
        }

        /* ----------------------------------------------------------- */
        /*  Graphs (abstract eager, geo lazy)                            */
        /* ----------------------------------------------------------- */

        // The view and its minimum link strength, in the address
        // (`?net.view=places&net.min=10`). `min` is null until the reader
        // (or the address) picks one: the network then opens on the minimum
        // `defaultMin` reads out of the data.
        var store = P.createStore({ mode: 'entities', min: null }, {
            reduce: function (state, touched) {
                // A minimum belongs to one network's scale of weights.
                return touched.indexOf('mode') !== -1 && touched.indexOf('min') === -1
                    ? { min: null } : null;
            }
        });
        P.bindUrlState(store, {
            prefix: 'net',
            root: container,
            keys: [
                { key: 'mode', param: 'view', values: ['entities', 'places'] },
                { key: 'min', parse: function (raw) { return parseInt(raw, 10); },
                  validate: function (n) { return n >= 1 && n <= 9999; } }
            ]
        });
        var mode = store.state.mode;

        function currentMin(data) {
            return Math.max(data.weightMin, store.state.min || defaultMin(data));
        }

        var spatialData = null;
        var spatialPromise = null;

        var selected = null;
        var egoActive = false;

        function showDetails() {
            var data = activeData();
            details.showSelection(selected, data && data.types, {
                ego: egoActive,
                min: activeGraph().getWeightMin()
            });
            if (!selected) overviewFor(data, mode === 'places');
        }

        function handleSelect(selection) {
            selected = selection;
            if (!selection) {
                setEgo(false);
            } else if (egoActive) {
                renderEgo();
            }
            showDetails();
        }

        /* ----------------------------------------------------------- */
        /*  Neighbourhood close-up                                       */
        /* ----------------------------------------------------------- */

        function mapWrap() {
            return mode === 'places' ? geoWrap : abstractWrap;
        }

        /** Draw the selection's neighbourhood; false when there is none. */
        function renderEgo() {
            var data = activeData();
            if (!selected || !data) return false;
            var payload = EN.ego.build(data, selected, {
                weightMin: activeGraph().getWeightMin() || data.weightMin
            });
            var count = payload.nodes.length - 1;
            var label = selected.node.label;
            egoTitle.textContent = P.t('neighbourhood_title', { label: label });
            egoCaption.textContent = P.t('neighbourhood_caption', { label: label, count: count });
            return !!EN.ego.mount(egoHost, ctx, payload, {
                panel: egoWrap,
                downloadName: 'iwac-neighbourhood.png',
                ariaLabel: P.t('neighbourhood_aria', { label: label })
            });
        }

        function setEgo(on) {
            on = !!on && !!selected;
            if (on && !renderEgo()) on = false;
            var changed = on !== egoActive;
            egoActive = on;
            egoWrap.hidden = !on;
            mapWrap().style.display = on ? 'none' : '';
            if (!on) {
                while (egoHost.firstChild) egoHost.removeChild(egoHost.firstChild);
                // Hidden while the close-up showed: let the canvas re-read
                // its size, or MapLibre draws into a stale one.
                activeGraph().resize();
            }
            if (changed) {
                showDetails();
                // The sidebar button that opened it was just re-rendered;
                // the way back is where keyboard focus belongs now.
                if (on) egoBack.focus({ preventScroll: true });
            }
        }

        egoBack.addEventListener('click', function () {
            setEgo(false);
            // The control that opened the close-up is the natural landing
            // point on the way back.
            var opener = aside.querySelector('.iwac-vis-networks-details__ego');
            if (opener) opener.focus({ preventScroll: true });
        });

        // `EN.graph.create` is MapLibre-gated and always returns a controller:
        // it holds the map spinner in `abstractWrap` until the library's ESM
        // import settles, replays these calls, and shows the error banner only
        // if the import actually fails. The overview text and the toolbar below
        // describe the DATA, which is already here, so they paint immediately.
        var abstractGraph = EN.graph.create(abstractWrap, {
            mode: 'abstract',
            onSelect: handleSelect
        });
        var geoGraph = null;

        abstractGraph.setData(globalData);
        abstractGraph.setWeightMin(currentMin(globalData));

        function activeGraph() {
            return mode === 'places' && geoGraph ? geoGraph : abstractGraph;
        }

        function activeData() {
            return mode === 'places' ? spatialData : globalData;
        }

        // The panel toolbar's Download button binds to one canvas; with
        // two stacked map canvases (Entities / Places) it must follow
        // the visible one, or it would export the hidden graph. Retargeted
        // in place: removing and re-adding the button moved it to the end
        // of the toolbar on every mode switch.
        function retargetDownload(visibleEl) {
            if (P.setDownloadTarget) P.setDownloadTarget(graphPanel.panel, visibleEl);
        }

        /* ----------------------------------------------------------- */
        /*  Toolbar: download, table + CSV, fullscreen                   */
        /* ----------------------------------------------------------- */

        // Built here rather than left to the maps' auto-attach, so the
        // buttons exist (and sit in the usual order, fullscreen last) before
        // MapLibre has landed; the maps' own registration then finds them.
        if (P.addDownloadButton) P.addDownloadButton(graphPanel.panel, abstractWrap);
        if (P.addTableButtons) P.addTableButtons(graphPanel.panel, abstractWrap);
        if (P.addFullscreenButton) {
            P.addFullscreenButton(graphPanel.panel, {
                target: layout,
                stateClass: 'iwac-vis-networks-layout--fullscreen',
                // The canvas changes size with the layout; MapLibre only
                // notices a window resize on its own.
                onResize: function () { activeGraph().resize(); }
            });
        }

        // "View as table" / "Download CSV": the graph's own nodes, as the
        // reader currently filters them. Without rows the two buttons sat
        // permanently disabled — the map registers no ECharts option for
        // the table to read back.
        function tableRows() {
            var data = activeData();
            if (!data) return null;
            var isGeo = mode === 'places';
            var nodes = data.nodes.filter(function (n) {
                return isGeo || enabledTypes.indexOf(n.type) !== -1;
            }).sort(function (a, b) { return (b.count || 0) - (a.count || 0); });
            if (!nodes.length) return null;
            var columns = [{ label: P.t(isGeo ? 'Place' : 'Entry'), numeric: false }];
            if (!isGeo) columns.push({ label: P.t('Type'), numeric: false });
            columns.push({ label: P.t('Items'), numeric: true });
            columns.push({ label: P.t('Links'), numeric: true });
            return {
                columns: columns,
                rows: nodes.map(function (n) {
                    var row = [ctx.siteBase && n.id
                        ? { text: n.label, href: P.itemUrl(ctx.siteBase, n.id) }
                        : n.label];
                    if (!isGeo) {
                        var type = data.types && data.types[n.type];
                        row.push(type ? P.t('entity_type_' + type) : '');
                    }
                    row.push(n.count || 0, n.degree || 0);
                    return row;
                })
            };
        }

        function rowsChanged() {
            if (P.panelRowsChanged) P.panelRowsChanged(graphPanel.panel);
        }

        // The Places network failed to load: said in its place, with a way
        // to try again. It used to be a console message, and the reader was
        // left looking at the entities under a pressed "Places" button.
        var placesError = null;
        function setPlacesError(err) {
            if (placesError) { placesError.remove(); placesError = null; }
            if (!err) return;
            abstractWrap.style.display = 'none';
            placesError = P.buildFetchErrorState(err, null, function () {
                setPlacesError(null);
                abstractWrap.style.display = '';
                showPlaces();
            });
            graphPanel.chart.appendChild(placesError);
        }

        function showPlaces() {
            if (spatialData) {
                geoWrap.style.display = '';
                abstractWrap.style.display = 'none';
                if (!geoGraph) {
                    geoGraph = EN.graph.create(geoWrap, {
                        mode: 'geo',
                        onSelect: handleSelect
                    });
                    geoGraph.setData(spatialData);
                } else {
                    geoGraph.resize();
                }
                retargetDownload(geoWrap);
                syncToolbar();
                rowsChanged();
                return;
            }
            overviewFor(null);
            chipsWrap.style.display = 'none';
            if (!spatialPromise) {
                graphPanel.chart.classList.add('iwac-vis-networks-loading');
                spatialPromise = P.fetchJSON(base + 'entity-networks-spatial.json')
                    .then(function (payload) {
                        spatialData = decodeSpatial(payload);
                        graphPanel.chart.classList.remove('iwac-vis-networks-loading');
                        if (mode === 'places') showPlaces();
                    })
                    .catch(function (err) {
                        console.error('IWACVis entity networks (spatial):', err);
                        graphPanel.chart.classList.remove('iwac-vis-networks-loading');
                        spatialPromise = null;
                        if (mode === 'places') setPlacesError(err);
                    });
            }
        }

        function showEntities() {
            setPlacesError(null);
            abstractWrap.style.display = '';
            geoWrap.style.display = 'none';
            abstractGraph.resize();
            retargetDownload(abstractWrap);
            syncToolbar();
            rowsChanged();
        }

        /* ----------------------------------------------------------- */
        /*  Mode facet + toolbar                                         */
        /* ----------------------------------------------------------- */

        var facetBar = P.buildFacetButtons({
            facets: [
                { key: 'entities', label: P.t('Entities') },
                { key: 'places', label: P.t('Places') }
            ],
            activeKey: mode,
            onChange: function (evt) {
                if (evt.facet === mode) return;
                setEgo(false);
                selected = null;
                mode = evt.facet;
                store.set('mode', mode);
                details.showSelection(null, null);
                if (mode === 'places') {
                    showPlaces();
                } else {
                    showEntities();
                }
                // Places may still be loading: the table empties now and
                // fills when they land, rather than listing the other mode.
                rowsChanged();
            }
        });
        graphPanel.panel.insertBefore(facetBar.root, graphPanel.chart);

        var toolbar = P.el('div', 'iwac-vis-toolbar iwac-vis-networks-toolbar');
        graphPanel.panel.insertBefore(toolbar, graphPanel.chart);

        // --- Type chips (abstract mode only) --------------------------
        // The shared `.iwac-vis-type-chip` — the item-page graphs' legend
        // control — coloured through `--iwac-vis-entity-color` from the
        // theme's `--type-entity-*` tokens, so a type is the same colour here
        // as on every item page and in IwacSearch. The colour is a custom property, not an inline
        // background, which is what lets the off state grey the swatch in
        // plain CSS; `paintChips` re-reads it on a theme swap.
        var enabledTypes = globalData.types.map(function (_t, i) { return i; });
        var chipsWrap = P.el('div', 'iwac-vis-chip-row iwac-vis-networks-typechips');
        chipsWrap.setAttribute('role', 'group');
        chipsWrap.setAttribute('aria-label', P.t('Filter by entity type'));
        var chipButtons = [];
        globalData.types.forEach(function (type, idx) {
            var chip = P.el('button', 'iwac-vis-type-chip');
            chip.type = 'button';
            chip.setAttribute('aria-pressed', 'true');
            chip.appendChild(P.el('span', 'iwac-vis-type-chip__swatch'));
            chip.appendChild(P.el('span', null, P.t('entity_type_' + type)));
            chip.addEventListener('click', function () {
                var pos = enabledTypes.indexOf(idx);
                if (pos === -1) {
                    enabledTypes.push(idx);
                } else if (enabledTypes.length > 1) {
                    enabledTypes.splice(pos, 1);
                } else {
                    return; // never allow zero enabled types
                }
                chip.classList.toggle('iwac-vis-type-chip--off', enabledTypes.indexOf(idx) === -1);
                chip.setAttribute('aria-pressed', enabledTypes.indexOf(idx) === -1 ? 'false' : 'true');
                abstractGraph.setTypeFilter(enabledTypes);
                rowsChanged();
            });
            chipButtons.push(chip);
            chipsWrap.appendChild(chip);
        });
        toolbar.appendChild(chipsWrap);
        // The two single-line controls wrap as one row: apart, a narrow
        // column put the search box alone under the other two.
        var tools = P.el('div', 'iwac-vis-networks-tools');
        toolbar.appendChild(tools);

        function paintChips() {
            chipButtons.forEach(function (chip, idx) {
                chip.style.setProperty('--iwac-vis-entity-color',
                    ns.getEntityTypeColor(globalData.types[idx]));
            });
        }
        paintChips();
        if (typeof ns.registerRenderer === 'function') ns.registerRenderer(chipsWrap, paintChips);

        // --- Min-weight select ----------------------------------------
        // The shared select (control skin, label wiring, a stable
        // `data-iwac-control` handle) in the toolbar's inline label row.
        var weightGroup = P.buildSelectControl({
            label: P.t('Min. link strength'),
            name: 'networks-weight',
            idPrefix: 'iwac-vis-networks-weight-',
            options: [],
            groupClass: 'iwac-vis-toolbar__label',
            labelClass: 'iwac-vis-networks-toolbar__label',
            selectClass: 'iwac-vis-networks-toolbar__select',
            onChange: function (value) {
                store.set('min', parseInt(value, 10) || null);
            }
        });
        tools.appendChild(weightGroup);

        function applyMin() {
            var data = activeData();
            if (!data) return;
            activeGraph().setWeightMin(currentMin(data));
            if (!selected) overviewFor(data, mode === 'places');
        }

        function fillWeightOptions() {
            var data = activeData() || globalData;
            var current = currentMin(data);
            var steps = weightSteps(data);
            // A minimum from the address need not be one of the steps.
            if (steps.indexOf(current) === -1) {
                steps = steps.concat(current).sort(function (a, b) { return a - b; });
            }
            weightGroup.setOptions(steps.map(function (value) {
                return {
                    value: String(value),
                    label: value === data.weightMin ? P.t('All links') : '≥ ' + P.formatNumber(value)
                };
            }), String(current));
        }

        // --- Node search (shared debounced dropdown) ---------------------
        // The shared `.iwac-vis-search` skin; the root keeps a block hook
        // for the one thing that is the block's own — its place in the row.
        var search = P.buildSearchDropdown({
            placeholder: P.t('Find in network'),
            openOnFocus: true,
            classes: { root: 'iwac-vis-search iwac-vis-networks-search' },
            getMatches: function (query) {
                query = fold(query);
                var data = activeData();
                if (!data) return [];
                // Every match, ranked: the exact name, then names starting
                // with the query, then the rest, each by size. The first ten
                // in payload order used to win, so "Burkina Faso" opened
                // "Relations Côte d'Ivoire-Burkina Faso" — or was not listed.
                var hits = [];
                for (var i = 0; i < data.nodes.length; i++) {
                    var folded = fold(data.nodes[i].label);
                    var at = folded.indexOf(query);
                    if (at === -1) continue;
                    var exact = folded === query;
                    hits.push({ i: i, tier: exact ? 0 : (at === 0 ? 1 : 2) });
                }
                hits.sort(function (a, b) {
                    return (a.tier - b.tier) ||
                        ((data.nodes[b.i].count || 0) - (data.nodes[a.i].count || 0));
                });
                return hits.slice(0, SEARCH_CAP).map(function (h) {
                    return {
                        label: data.nodes[h.i].label,
                        detail: P.formatNumber(data.nodes[h.i].count),
                        index: h.i
                    };
                });
            },
            onPick: function (m) {
                activeGraph().focusNode(m.index);
            }
        });
        tools.appendChild(search.root);

        function syncToolbar() {
            chipsWrap.style.display = mode === 'entities' ? '' : 'none';
            fillWeightOptions();
            applyMin();
            search.clear();
        }

        fillWeightOptions();
        overviewFor(globalData, false);
        if (mode === 'places') showPlaces();
        // Back and Forward change the state under the controls.
        store.subscribe(function () {
            if (store.state.mode !== mode) { facetBar.setActive(store.state.mode); return; }
            fillWeightOptions();
            applyMin();
        });
        if (P.setPanelRows) P.setPanelRows(graphPanel.panel, tableRows);
    }

    P.bootBlock({
        selector:       '.iwac-vis-networks',
        warnLabel:      'IWACVis entity networks',
        requireECharts: false,
        dataFile:       'entity-networks-global.json',
        render:         function (container, data, ctx) {
            build(container, ctx, ctx.dataBase, decodeGlobal(data));
        }
    });
})();
