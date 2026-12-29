/**
 * IWAC Visualizations — Interactive controls
 *
 * Part of the `IWACVis.panels` namespace, split out of the ~1,000-line
 * panels.js in v1.23.0 along its own section boundaries — the same split the
 * chart-options family already uses. Each part extends the same `P` object,
 * so load order among them does not matter; only that panels.js itself loads
 * first (it creates the namespace) and that all of them load before any block
 * controller.
 *
 * The reusable control widgets: a labelled `<select>` (with in-place option
 * updates), a search box with a suggestion dropdown, the interval state
 * machine behind the animated year scrubbers, and — since v1.60.0 — the
 * segmented "pick one of N" group, the year slider that announces the year,
 * and the focus-restoring remount helper the blocks' controls rows use.
 */
(function () {
    'use strict';

    var ns = window.IWACVis = window.IWACVis || {};
    var P = ns.panels = ns.panels || {};

    /* ----------------------------------------------------------------- */
    /*  AI sentiment model labels                                         */
    /* ----------------------------------------------------------------- */
    //
    // Display names for the sentiment model ids, which are the Hugging
    // Face column prefixes (scripts/iwac_utils.py SENTIMENT_MODELS) and
    // the keys every precomputed sentiment payload is keyed on.
    //
    // BOTH generations are listed, and that is the point. The module
    // ships independently of its data (issue #7: code goes out as a
    // release, data as a CI-built archive the admin pulls separately), so
    // there is always a window in which a freshly-updated module is
    // reading a bundle generated before the change. When the rater panel
    // moved from the generation-1 vendor slots to the generation-2 model
    // ids, three panels held a hardcoded list of the new ids, matched
    // nothing in the deployed bundle, and rendered "no data available"
    // over payloads that were full of perfectly good numbers.
    //
    // So: panels take their model list from the payload's own `models`
    // array and come here only for a label. An id with no entry gets a
    // readable fallback rather than being dropped — an unknown model is
    // still a model, and hiding it would repeat the same failure.
    var SENTIMENT_MODEL_LABELS = {
        "gpt_5_6_luna": "GPT-5.6 Luna",
        "mistral_small_2603": "Mistral Small 4",
        "deepseek_v4_flash_0731": "DeepSeek V4 Flash",
        "gemma_4_31b_it": "Gemma 4 31B",
        "qwen3_8_27b": "Qwen3.8 27B",
        "claude_haiku_5_5": "Claude Haiku 5.5",
        "gemini_3_flash_preview": "Gemini 3 Flash",
        "gpt_5_mini": "GPT-5 mini",
        "ministral_14b_2512": "Ministral 14B",
        "gemini": "Gemini (2026-01)",
        "chatgpt": "ChatGPT (2026-01)",
        "mistral": "Mistral (2026-01)"
    };

    /**
     * Display name for a sentiment model id. Falls back to the id with
     * separators normalised, so an id added upstream before this table
     * knows about it still reads as a name.
     *
     * @param {string} key  model id / HF column prefix
     * @returns {string}
     */
    P.sentimentModelLabel = function (key) {
        if (!key) return '';
        return SENTIMENT_MODEL_LABELS[key] || String(key).replace(/_/g, ' ');
    };

    /**
     * Labelled `<select>` control: `<div><label>text:</label><select>…</select></div>`
     * with a generated id wiring the label to the select. Replaces the
     * near-identical builders that org-cooccurrence and the three
     * scary-terms selectors each hand-rolled. Class names stay caller-
     * supplied because each block's stylesheet targets its own tokens.
     *
     * @param {Object} cfg
     * @param {string} cfg.label   already-translated label (rendered "label:", or as is with `cfg.colon: false`)
     * @param {Array<{value:string, label:string}>} cfg.options
     * @param {string} [cfg.current]   option value to preselect
     * @param {function(string):void} cfg.onChange  fires with the new value
     * @param {string} [cfg.groupClass='iwac-vis-select-group']
     * @param {string} [cfg.labelClass='iwac-vis-select-label']
     * @param {string} [cfg.selectClass='iwac-vis-select']
     * @param {string} [cfg.idPrefix='iwac-vis-sel-']  select-id prefix
     * @returns {HTMLElement} the group element
     */
    /**
     * Keep one panel's country facet in step with the block's shared one.
     *
     * **The problem.** Five collection-overview panels each built their own
     * Country facet, so picking Bénin on the timeline left the Gantt, the
     * languages bar, the map and the word cloud on "All countries" — the
     * reader had to make the same choice five times, and any two panels could
     * silently disagree about what they were showing. The laïcité dossier
     * holds four separate country keys for the same reason.
     *
     * **The contract.** A panel says how to READ its current country and how
     * to APPLY one; it calls `publish` from its own facet's onChange. This
     * does the rest, including the loop guard — a facet bar's `setActive`
     * fires its own `onChange`, so applying a value from the store would
     * otherwise publish it straight back.
     *
     * A panel that cannot honour a country (no per-country slice for it)
     * simply does not link, and keeps whatever it shows.
     *
     * @param {Object} cfg
     * @param {Object} cfg.store  block store holding `cfg.key`
     * @param {string} [cfg.key='country']
     * @param {function(): (string|null)} cfg.read   the panel's current value
     * @param {function((string|null)): void} cfg.apply  move the panel to a value
     * @returns {{ publish: function((string|null)): void }}
     */
    P.linkFacet = function (cfg) {
        cfg = cfg || {};
        var store = cfg.store;
        var key = cfg.key || 'country';
        if (!store || typeof cfg.read !== 'function' || typeof cfg.apply !== 'function') {
            return { publish: function () {} };
        }
        var applying = false;

        store.subscribe(function () {
            var next = store.state[key] || null;
            if (next === (cfg.read() || null)) return;
            applying = true;
            try { cfg.apply(next); }
            finally { applying = false; }
        }, { keys: [key] });

        var api = {
            publish: function (value) {
                if (applying) return;
                var patch = {};
                patch[key] = value || null;
                store.patch(patch);
            }
        };

        // Adopt whatever the block already holds, so a panel that renders
        // late — a lazy map, a deferred word cloud — opens on the current
        // selection rather than on "all".
        //
        // DEFERRED by a microtask, because `apply` typically reaches back for
        // the object this function is still returning: the caller writes
        // `var link = P.linkFacet({ apply: … })` and its `apply` calls
        // `link.publish`. Adopting synchronously would run that before the
        // assignment, which is a ReferenceError in strict mode and a silent
        // no-op behind an `if (link)` guard — neither being what the caller
        // meant.
        var initial = store.state[key] || null;
        if (initial) {
            Promise.resolve().then(function () {
                if ((cfg.read() || null) === initial) return;
                if ((store.state[key] || null) !== initial) return;   // moved on
                applying = true;
                try { cfg.apply(initial); }
                finally { applying = false; }
            });
        }

        return api;
    };

    /**
     * The block-level chip that says a shared facet is active, and clears it.
     *
     * Without it a linked selection is invisible until you look at a panel:
     * the reader picked Bénin somewhere, every panel narrowed, and nothing
     * says so at the top of the block or offers a way back.
     *
     * @param {Object} cfg
     * @param {Object} cfg.store
     * @param {string} [cfg.key='country']
     * @param {string} cfg.label  e.g. "Filtered to {value}", already translated
     * @param {HTMLElement|function():HTMLElement} [cfg.focusTarget]  where
     *   keyboard focus goes once Clear has hidden the bar; by default the
     *   block's first visible `data-iwac-control`, else the block itself
     * @returns {HTMLElement} a host that hides itself when nothing is set
     */
    P.buildLinkedFilterBar = function (cfg) {
        cfg = cfg || {};
        var store = cfg.store;
        var key = cfg.key || 'country';
        var host = P.el('div', 'iwac-vis-linked-filter');
        host.setAttribute('role', 'status');
        host.setAttribute('aria-live', 'polite');
        if (!store) { host.hidden = true; return host; }
        var handle = 'linked-filter-clear:' + key;

        function isShown(el) {
            return !!(el && el.getClientRects && el.getClientRects().length);
        }

        // Clear hides the bar, and the button with it: focus would fall to
        // <body>, a page-top restart for a keyboard reader. Hand it to a
        // control that stays.
        function fallbackFocus() {
            var target = typeof cfg.focusTarget === 'function'
                ? cfg.focusTarget() : cfg.focusTarget;
            var scope = host.closest ? host.closest('.iwac-vis-block') : null;
            scope = scope || host.parentNode;
            if (!target && scope) {
                var controls = scope.querySelectorAll('[data-iwac-control]');
                for (var i = 0; i < controls.length && !target; i++) {
                    if (!host.contains(controls[i]) && !controls[i].disabled
                            && isShown(controls[i])) {
                        target = controls[i];
                    }
                }
                if (!target) {
                    target = scope;
                    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
                }
            }
            if (!target) return;
            try { target.focus({ preventScroll: true }); }
            catch (e) { /* not focusable after all */ }
        }

        function paint() {
            var doc = host.ownerDocument || document;
            var hadFocus = host.contains(doc.activeElement);
            // Same filter, new value (Bénin → Togo while on Clear): the
            // shared remount helper puts focus back on the new button.
            P.withFocusRestored(host, function () {
                var value = store.state[key];
                host.innerHTML = '';
                host.hidden = !value;
                if (!value) return;
                host.appendChild(P.el('span', 'iwac-vis-linked-filter__label',
                    P.t(cfg.labelKey || 'linked_filter', { value: value })));
                var clear = P.el('button', 'iwac-vis-btn iwac-vis-btn--sm iwac-vis-linked-filter__clear',
                    P.t('Clear'));
                clear.type = 'button';
                clear.setAttribute('data-iwac-control', handle);
                clear.addEventListener('click', function () {
                    var patch = {};
                    patch[key] = null;
                    store.patch(patch);
                });
                host.appendChild(clear);
            });
            if (hadFocus && !host.contains(doc.activeElement)) fallbackFocus();
        }

        store.subscribe(paint, { keys: [key] });
        paint();
        return host;
    };

    P.buildSelectControl = function (cfg) {
        var group = P.el('div', cfg.groupClass || 'iwac-vis-select-group');
        var label = P.el('label', cfg.labelClass || 'iwac-vis-select-label',
            // `colon: false` for a label set as a heading-style eyebrow,
            // which takes no "Label:" run-in.
            cfg.colon === false ? cfg.label : P.labelColon(cfg.label));
        // `.iwac-vis-control` carries the shared control skin (padding, surface,
        // radius, focus ring) from iwac-core.css; the block class that follows
        // is layout only. Core used to enumerate every block's private control
        // class instead, so adding a control meant editing the shared sheet.
        var select = P.el('select', 'iwac-vis-control ' + (cfg.selectClass || 'iwac-vis-select'));
        var selectId = (cfg.idPrefix || 'iwac-vis-sel-')
            + Math.random().toString(36).slice(2, 8);
        select.id = selectId;
        label.htmlFor = selectId;
        // A stable handle, for `P.withFocusRestored` to find the same control
        // again after a remount — the random id above is new every time.
        var name = cfg.name || cfg.idPrefix;
        if (name) select.setAttribute('data-iwac-control', name);
        P.setSelectOptions(select, cfg.options, cfg.current);
        select.addEventListener('change', function () {
            cfg.onChange(select.value);
        });
        group.appendChild(label);
        group.appendChild(select);
        // The select itself, for in-place updates: a block's `sync()` writes
        // `group.control.value` or repopulates through `group.setOptions`
        // instead of rebuilding the row — which is what keeps a focused
        // select focused (the arrow keys fire `change` on every step).
        group.control = select;
        group.setOptions = function (options, current) {
            return P.setSelectOptions(select, options, current);
        };
        return group;
    };

    /**
     * Replace a `<select>`'s options in place, keeping the current value
     * where it survives and falling back to the first option otherwise.
     * Returns the value that ended up selected.
     *
     * @param {HTMLSelectElement} select
     * @param {Array<{value:string, label:string}>} options
     * @param {string} [current]  value to select (default: keep)
     * @returns {string}
     */
    P.setSelectOptions = function (select, options, current) {
        var want = current != null ? String(current) : String(select.value || '');
        select.innerHTML = '';
        var values = [];
        (options || []).forEach(function (o) {
            var opt = P.el('option', null, o.label);
            opt.value = o.value;
            values.push(String(o.value));
            select.appendChild(opt);
        });
        if (values.indexOf(want) === -1) want = values.length ? values[0] : '';
        select.value = want;
        return want;
    };

    /* ----------------------------------------------------------------- */
    /*  Focus-safe remounts                                               */
    /* ----------------------------------------------------------------- */

    /**
     * Run a DOM rebuild and put keyboard focus back where it was.
     *
     * A controls row that rebuilds itself from inside its own change handler
     * destroys the element the reader is interacting with — and for a
     * `<select>`, whose `change` fires on the first arrow key in Chrome and
     * Firefox, that meant the list could not be traversed by keyboard at all.
     * Blocks now remount only on a change of view, through this: the focused
     * control is remembered by its `data-iwac-control` handle (every shared
     * control writes one), the rebuild runs, and the control carrying the
     * same handle in the new tree takes focus — with the caret where it was,
     * for a text input.
     *
     * @param {HTMLElement} container  the subtree being rebuilt
     * @param {function(): void} rebuild
     */
    P.withFocusRestored = function (container, rebuild) {
        var doc = container && container.ownerDocument || document;
        var active = doc.activeElement;
        var handle = null;
        var selection = null;
        if (active && container && container.contains(active)) {
            handle = active.getAttribute ? active.getAttribute('data-iwac-control') : null;
            if (handle && typeof active.selectionStart === 'number') {
                try { selection = [active.selectionStart, active.selectionEnd]; }
                catch (e) { selection = null; }
            }
        }
        rebuild();
        if (!handle) return;
        // A handle carries option keys ("country:Côte d'Ivoire"), so it is
        // escaped for the quoted selector.
        var next = container.querySelector('[data-iwac-control="'
            + handle.replace(/["\\]/g, '\\$&') + '"]');
        // Moving the same switch to a new parent can blur it. Check focus
        // after the rebuild, even if the DOM node itself was reused.
        if (!next || next === doc.activeElement || !doc.contains(next)) return;
        try {
            next.focus({ preventScroll: true });
            if (selection && typeof next.setSelectionRange === 'function') {
                next.setSelectionRange(selection[0], selection[1]);
            }
        } catch (e) { /* not focusable after all */ }
    };

    /* ----------------------------------------------------------------- */
    /*  Segmented control — "pick one of N"                               */
    /* ----------------------------------------------------------------- */

    /**
     * One accessible vocabulary for a group of exclusive toggle buttons:
     * `role="group"` with a name, one button per option carrying
     * `aria-pressed`, all of them in the tab order, arrow keys moving focus
     * within the group. This is the module's established pattern for chart
     * switchers (the rationale is at collection-overview/entities.js — a
     * chart facet is not a tab: nothing it controls is a tabpanel), and it
     * replaces the three vocabularies that had grown beside it: a tablist
     * with no tabpanels, a radiogroup whose buttons carried aria-checked AND
     * aria-pressed, and a bare `--active` class announcing nothing.
     *
     * Class names default to the shared `.iwac-vis-tabs` family and may be
     * overridden per block so existing stylesheets keep matching.
     *
     * A button the caller disables (an option with nothing behind it right
     * now) is skipped by the arrow keys, Home and End, the way a disabled
     * radio is: focus never lands where Enter would do nothing.
     *
     * @param {Object} cfg
     * @param {Array<{key:string, label:string}>} cfg.options
     * @param {string} [cfg.active]      initially pressed key
     * @param {function(string):void} cfg.onChange  fires with the new key
     *   (not on `set()`, and not when the pressed button is pressed again)
     * @param {string} [cfg.label]       visible label rendered before the buttons
     * @param {string} [cfg.ariaLabel]   accessible name when there is no visible label
     * @param {string} [cfg.labelledBy]  id of an existing label element
     * @param {boolean} [cfg.arrowKeys=true]
     * @param {string} [cfg.name]        `data-iwac-control` handle prefix
     * @param {{root?:string, btn?:string, active?:string, label?:string}} [cfg.classes]
     * @returns {{root: HTMLElement, set: function(string):void,
     *            get: function():string, buttons: Object<string, HTMLButtonElement>}}
     */
    P.buildSegmented = function (cfg) {
        cfg = cfg || {};
        var classes = cfg.classes || {};
        // `null` for btn / active means "no class at all" — a stylesheet
        // that targets `button[aria-pressed="true"]` needs neither.
        var activeClass = classes.active === undefined ? 'iwac-vis-tab--active' : classes.active;
        var root = P.el('div', classes.root || 'iwac-vis-tabs');
        root.setAttribute('role', 'group');
        var name = cfg.name || 'segmented';
        if (cfg.label) {
            var labelEl = P.el('span', classes.label || 'iwac-vis-tabs__label', cfg.label);
            labelEl.id = 'iwac-vis-seg-' + name.replace(/[^\w-]/g, '-') + '-'
                + Math.random().toString(36).slice(2, 7);
            root.appendChild(labelEl);
            root.setAttribute('aria-labelledby', labelEl.id);
        } else if (cfg.labelledBy) {
            root.setAttribute('aria-labelledby', cfg.labelledBy);
        } else if (cfg.ariaLabel) {
            root.setAttribute('aria-label', cfg.ariaLabel);
        }

        var active = cfg.active;
        var buttons = {};
        var order = [];

        function paint() {
            order.forEach(function (key) {
                var on = key === active;
                buttons[key].setAttribute('aria-pressed', on ? 'true' : 'false');
                if (activeClass) buttons[key].classList.toggle(activeClass, on);
            });
        }

        (cfg.options || []).forEach(function (o) {
            var btn = P.el('button', classes.btn === undefined ? 'iwac-vis-tab' : classes.btn, o.label);
            btn.type = 'button';
            btn.setAttribute('data-iwac-control', name + ':' + o.key);
            btn.addEventListener('click', function () {
                if (o.key === active) return;
                active = o.key;
                paint();
                if (typeof cfg.onChange === 'function') cfg.onChange(o.key);
            });
            buttons[o.key] = btn;
            order.push(o.key);
            root.appendChild(btn);
        });

        if (cfg.arrowKeys !== false) {
            root.addEventListener('keydown', function (e) {
                var idx = -1;
                for (var i = 0; i < order.length; i++) {
                    if (buttons[order[i]] === e.target) { idx = i; break; }
                }
                if (idx === -1 || !order.length) return;
                var start, step;
                switch (e.key) {
                    case 'ArrowRight': case 'ArrowDown': start = idx + 1; step = 1; break;
                    case 'ArrowLeft':  case 'ArrowUp':   start = idx - 1; step = -1; break;
                    case 'Home': start = 0; step = 1; break;
                    case 'End':  start = order.length - 1; step = -1; break;
                    default: return;
                }
                e.preventDefault();
                // Walk (wrapping) to the first enabled button; at most one lap.
                for (var n = 0; n < order.length; n++) {
                    var key = order[(((start + step * n) % order.length) + order.length) % order.length];
                    if (!buttons[key].disabled) { buttons[key].focus(); return; }
                }
            });
        }

        paint();
        return {
            root: root,
            buttons: buttons,
            /** Reflect a key set elsewhere (URL, another control); silent. */
            set: function (key) {
                if (key === active) return;
                active = key;
                paint();
            },
            get: function () { return active; }
        };
    };

    /* ----------------------------------------------------------------- */
    /*  Year slider                                                       */
    /* ----------------------------------------------------------------- */

    /**
     * A range input over an array of years that ANNOUNCES the year.
     *
     * Both year scrubbers (scary-terms race, keywords attention map) were
     * `min=0 max=years.length-1` inputs labelled "Year": the visible label
     * beside them said 1973 while a screen reader said "Year, 12 of 64",
     * because a range input announces its numeric value and nothing told it
     * otherwise. `aria-valuetext` is exactly the attribute for this, and it
     * is rewritten on every move — the reader's own, and the playback tick
     * through `set()`.
     *
     * @param {Object} cfg
     * @param {Array<number>} cfg.years
     * @param {number} [cfg.index=0]
     * @param {function(number):void} cfg.onInput  new index, on the reader's
     *   own moves only (never from `set()`)
     * @param {string} [cfg.label]   accessible name (default t('Year'))
     * @param {string} [cfg.name]    `data-iwac-control` handle
     * @param {HTMLElement} [cfg.into]  append the edges + input into this
     *   element instead of a new row (for a row that also holds a play
     *   button and a label)
     * @param {string} [cfg.fillVar]  CSS custom property to write the
     *   0–100% progress into, for a filled-track style
     * @param {{row?:string, edge?:string, input?:string}} [cfg.classes]
     * @returns {{root: HTMLElement, input: HTMLInputElement,
     *            set: function(number):void, get: function():number}}
     */
    P.buildYearSlider = function (cfg) {
        cfg = cfg || {};
        var classes = cfg.classes || {};
        var years = cfg.years || [];
        var last = Math.max(0, years.length - 1);
        var root = cfg.into || P.el('div', classes.row || 'iwac-vis-year-slider');
        var input = P.el('input', classes.input || 'iwac-vis-year-slider__input');
        input.type = 'range';
        input.min = '0';
        input.max = String(last);
        input.step = '1';
        input.setAttribute('aria-label', cfg.label || P.t('Year'));
        input.setAttribute('data-iwac-control', cfg.name || 'year-slider');

        function clamp(idx) {
            idx = parseInt(idx, 10);
            if (isNaN(idx)) idx = 0;
            return Math.max(0, Math.min(last, idx));
        }

        function paint(idx) {
            input.value = String(idx);
            input.setAttribute('aria-valuetext', String(years[idx] != null ? years[idx] : ''));
            if (cfg.fillVar) {
                var pct = last > 0 ? (idx / last) * 100 : 0;
                input.style.setProperty(cfg.fillVar, pct + '%');
            }
        }

        var current = clamp(cfg.index || 0);
        paint(current);
        input.addEventListener('input', function () {
            current = clamp(input.value);
            paint(current);
            if (typeof cfg.onInput === 'function') cfg.onInput(current);
        });

        root.appendChild(P.el('span', classes.edge || 'iwac-vis-year-slider__edge',
            String(years[0] != null ? years[0] : '')));
        root.appendChild(input);
        root.appendChild(P.el('span', classes.edge || 'iwac-vis-year-slider__edge',
            String(years[last] != null ? years[last] : '')));

        return {
            root: root,
            input: input,
            set: function (idx) {
                current = clamp(idx);
                paint(current);
            },
            get: function () { return current; }
        };
    };

    /**
     * Debounced search input + anchored suggestion dropdown — the widget
     * term-trends and the entity-networks toolbar each hand-rolled.
     * Matching/ranking stays at the call site via `getMatches`; the
     * helper owns the shared mechanics: 120 ms debounce, empty state,
     * item buttons (label + optional detail), the WAI-ARIA combobox +
     * listbox semantics (arrow keys walk the suggestions through
     * aria-activedescendant, Enter takes the highlighted one or else the
     * first, Escape closes, a polite status announces the count), close on
     * focusout, and a SELF-CLEANING document-level outside-click
     * close (it removes itself once the widget leaves the DOM, so block
     * re-inits can't stack listeners).
     *
     * NOT for filterable list boxes (spatial-exploration's picker keeps
     * its always-visible role=listbox — different widget).
     *
     * Styled by the shared `.iwac-vis-search` family in iwac-core.css; its
     * results are `.iwac-vis-list-item` rows, the same row the Entity
     * Networks sidebar and the spatial picker list. The two callers used to
     * pass their own class family each and restyle the same dropdown twice.
     *
     * @param {Object} cfg
     * @param {string} cfg.placeholder  translated placeholder + aria-label
     * @param {function(string):Array<{label:string, detail?:string}>} cfg.getMatches
     *   Query (trimmed, non-empty) → ranked matches, already capped.
     *   Extra properties on a match ride through to onPick untouched.
     * @param {function(Object):void} cfg.onPick  chosen match (input is
     *   cleared and the dropdown closed before this fires)
     * @param {string} [cfg.emptyText]  "no matches" row (default t('No matches'))
     * @param {boolean} [cfg.openOnFocus=false]  re-open on input focus
     * @param {Object} [cfg.classes]  override any of the shared class names
     *   { root, input, dropdown, item, name, count, empty } — typically just
     *   `root`, to add a block hook for the widget's place in its row
     * @returns {{root:HTMLElement, input:HTMLInputElement,
     *            close:function():void, clear:function():void}}
     */
    var SEARCH_CLASSES = {
        root:     'iwac-vis-search',
        input:    'iwac-vis-search__input',
        dropdown: 'iwac-vis-search__results',
        item:     'iwac-vis-list-item iwac-vis-search__item',
        name:     'iwac-vis-list__name',
        count:    'iwac-vis-list-item__count',
        empty:    'iwac-vis-search__empty'
    };

    var searchUid = 0;

    P.buildSearchDropdown = function (cfg) {
        var classes = Object.assign({}, SEARCH_CLASSES, cfg.classes || {});
        var listId = 'iwac-vis-search-' + (++searchUid) + '-'
            + Math.random().toString(36).slice(2, 8);
        var wrap = P.el('div', classes.root);
        // The WAI-ARIA combobox pattern: the input keeps focus throughout
        // and points at the highlighted suggestion with
        // aria-activedescendant, so the options are never tab stops.
        var input = P.el('input', 'iwac-vis-control ' + classes.input);
        input.type = 'search';
        input.placeholder = cfg.placeholder;
        input.setAttribute('aria-label', cfg.placeholder);
        input.setAttribute('role', 'combobox');
        input.setAttribute('aria-autocomplete', 'list');
        input.setAttribute('aria-expanded', 'false');
        input.setAttribute('aria-controls', listId);
        input.setAttribute('autocomplete', 'off');
        var dropdown = P.el('div', classes.dropdown);
        dropdown.id = listId;
        dropdown.setAttribute('aria-label', cfg.placeholder);
        dropdown.style.display = 'none';
        // What a sighted reader sees as the list opens — how many
        // suggestions, or none — said once, politely.
        var status = P.el('div', 'iwac-vis-sr iwac-vis-search__status');
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        status.setAttribute('aria-atomic', 'true');
        wrap.appendChild(input);
        wrap.appendChild(dropdown);
        wrap.appendChild(status);

        var options = [];     // the option elements of the current list
        var active = -1;      // index of the highlighted option, -1 = none
        var timer = null;

        function isOpen() { return dropdown.style.display !== 'none'; }

        function setActive(i) {
            if (active >= 0 && options[active]) {
                options[active].setAttribute('aria-selected', 'false');
            }
            active = (i >= 0 && i < options.length) ? i : -1;
            if (active === -1) {
                input.removeAttribute('aria-activedescendant');
                return;
            }
            var opt = options[active];
            opt.setAttribute('aria-selected', 'true');
            input.setAttribute('aria-activedescendant', opt.id);
            if (typeof opt.scrollIntoView === 'function') {
                try { opt.scrollIntoView({ block: 'nearest' }); }
                catch (e) { /* old engines: no options object */ }
            }
        }

        function close() {
            if (timer) { clearTimeout(timer); timer = null; }
            setActive(-1);
            dropdown.style.display = 'none';
            input.setAttribute('aria-expanded', 'false');
            status.textContent = '';
        }

        function pick(m) {
            input.value = '';
            // Focus first: the option the reader activated is about to be
            // hidden, and focus inside a hidden list falls to <body>.
            var doc = wrap.ownerDocument || document;
            if (doc.activeElement !== input) {
                try { input.focus({ preventScroll: true }); }
                catch (e) { /* detached */ }
            }
            close();
            cfg.onPick(m);
        }

        function renderResults() {
            if (timer) { clearTimeout(timer); timer = null; }
            var query = (input.value || '').trim();
            setActive(-1);
            options = [];
            dropdown.innerHTML = '';
            if (!query) {
                close();
                return;
            }
            var matches = cfg.getMatches(query) || [];
            if (!matches.length) {
                // No listbox to expand: a listbox must own options, so the
                // empty row is a plain note and the status says it aloud.
                var emptyText = cfg.emptyText || P.t('No matches');
                dropdown.removeAttribute('role');
                dropdown.appendChild(P.el('div', classes.empty, emptyText));
                dropdown.style.display = '';
                input.setAttribute('aria-expanded', 'false');
                status.textContent = emptyText;
                return;
            }
            dropdown.setAttribute('role', 'listbox');
            matches.forEach(function (m, i) {
                var item = P.el('button', classes.item);
                item.type = 'button';
                item.id = listId + '-opt-' + i;
                item.tabIndex = -1;
                item.setAttribute('role', 'option');
                item.setAttribute('aria-selected', 'false');
                item.appendChild(P.el('span', classes.name, m.label));
                if (m.detail != null) {
                    item.appendChild(P.el('span', classes.count, m.detail));
                }
                // Keep focus in the input on a press: otherwise the input
                // blurs first (WebKit does not focus a clicked button), the
                // list closes on focusout, and the click never lands.
                item.addEventListener('mousedown', function (e) { e.preventDefault(); });
                item.addEventListener('click', function () { pick(m); });
                dropdown.appendChild(item);
                options.push(item);
            });
            dropdown.style.display = '';
            input.setAttribute('aria-expanded', 'true');
            status.textContent = P.t('search_results_count', { count: matches.length });
        }

        input.addEventListener('input', function () {
            if (timer) clearTimeout(timer);
            timer = setTimeout(renderResults, 120);
        });
        input.addEventListener('keydown', function (e) {
            var n;
            if (e.key === 'Enter') {
                e.preventDefault();
                // A query typed faster than the debounce, or a list closed
                // with Escape, is matched now: Enter always means "take the
                // highlighted suggestion, else the first".
                if (timer || !isOpen()) renderResults();
                var target = active >= 0 ? options[active] : options[0];
                if (target) target.click();
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (!isOpen() || timer) {
                    renderResults();
                    if (!options.length) return;
                    setActive(e.key === 'ArrowDown' ? 0 : options.length - 1);
                    return;
                }
                n = options.length;
                if (!n) return;
                if (e.key === 'ArrowDown') setActive(active < 0 ? 0 : (active + 1) % n);
                else setActive(active <= 0 ? n - 1 : active - 1);
            } else if ((e.key === 'Home' || e.key === 'End') && isOpen() && active >= 0) {
                // Only while browsing the list: otherwise Home/End keep
                // moving the caret in the text, as in any search field.
                e.preventDefault();
                setActive(e.key === 'Home' ? 0 : options.length - 1);
            } else if (e.key === 'Escape' && isOpen()) {
                // An open list is the innermost thing to dismiss: Escape
                // closes it and stops there, rather than also leaving a
                // fullscreen overlay the widget sits in (P.bindFullscreen),
                // or clearing the query as a search field's Escape does.
                e.preventDefault();
                close();
                e.stopPropagation();
            }
        });
        if (cfg.openOnFocus) input.addEventListener('focus', renderResults);

        // Tabbing away closes the list; a press on an option keeps focus in
        // the input (above), so relatedTarget only lands inside on purpose.
        wrap.addEventListener('focusout', function (e) {
            if (e.relatedTarget && wrap.contains(e.relatedTarget)) return;
            close();
        });

        document.addEventListener('click', function onDocClick(e) {
            if (!document.body.contains(wrap)) {
                document.removeEventListener('click', onDocClick);
                return;
            }
            if (!wrap.contains(e.target)) close();
        });

        return {
            root: wrap,
            input: input,
            close: close,
            clear: function () {
                input.value = '';
                close();
            }
        };
    };

    /**
     * Interval state machine for year-scrubbing playback (bar-chart race,
     * animated choropleth). Owns only the timer semantics the panels kept
     * re-implementing — rewind-at-end on play, auto-stop at the last
     * frame, silent vs announced stops. The DOM (buttons, slider, labels)
     * stays per-panel: the two consumers ship deliberately different
     * control shells.
     *
     * @param {Object} cfg
     * @param {number}   cfg.tickMs    interval between frames
     * @param {function():boolean} cfg.isAtEnd   true when on the last frame
     * @param {function():void}    cfg.rewind    jump back to frame 0
     * @param {function():void}    cfg.advance   step one frame (called per tick)
     * @param {function():void}    [cfg.onPlay]  after the interval starts
     * @param {function():void}    [cfg.onStop]  after an ANNOUNCED stop —
     *   skipped by stop(true), which panels use mid-scrub so re-rendering
     *   controls doesn't steal the slider's focus.
     * @returns {{playing():boolean, play():void, stop(silent?:boolean):void,
     *            toggle():void}}
     */
    P.createPlaybackTimer = function (cfg) {
        var timer = null;
        var api = {
            playing: function () { return timer != null; },
            stop: function (silent) {
                if (timer) {
                    window.clearInterval(timer);
                    timer = null;
                }
                if (!silent && cfg.onStop) cfg.onStop();
            },
            play: function () {
                if (cfg.isAtEnd()) cfg.rewind();
                if (timer) window.clearInterval(timer);
                timer = window.setInterval(function () {
                    if (cfg.isAtEnd()) {
                        api.stop();
                        return;
                    }
                    cfg.advance();
                }, cfg.tickMs);
                if (cfg.onPlay) cfg.onPlay();
            },
            toggle: function () {
                if (timer) api.stop(); else api.play();
            }
        };
        return api;
    };

    /* ----------------------------------------------------------------- */
    /*  Window disclosure — "showing N of M", with a way out              */
    /* ----------------------------------------------------------------- */

    /**
     * A stated row window plus the control that escapes it.
     *
     * Charts that hold more rows than a panel can show have to window them,
     * and ECharts' `dataZoom` does that silently: the newspaper Gantt drew 20
     * of 82 press runs behind a thin slider with no count anywhere, so the
     * honest reading of its default state was "IWAC holds about a dozen
     * newspapers". A window is fine. An UNSTATED window is a false claim about
     * the size of the collection, which on a collection's own overview page is
     * the one thing the page must not get wrong.
     *
     * So: say how many of how many, and offer the rest. The note is a
     * `role="status"` live region because the count changes when a facet
     * narrows the data, and the button carries `aria-expanded` because that is
     * exactly what it does.
     *
     * @param {Object} cfg
     * @param {number} cfg.windowSize      rows visible while collapsed
     * @param {number} cfg.total           rows available
     * @param {function(boolean):void} cfg.onToggle  receives the new expanded state
     * @param {string} [cfg.noteKey]       collapsed note, gets {shown} + {total}
     * @param {string} [cfg.allKey]        expanded note, gets {total}
     * @param {string} [cfg.showAllKey]    expand button, gets {total}
     * @param {string} [cfg.showTopKey]    collapse button, gets {shown}
     * @returns {{root: HTMLElement, update: function(number): void,
     *            isExpanded: function(): boolean}}
     */
    P.buildWindowDisclosure = function (cfg) {
        var windowSize = cfg.windowSize || 20;
        var total = cfg.total || 0;
        var expanded = false;

        var root = P.el('div', 'iwac-vis-window-note');
        var text = P.el('p', 'iwac-vis-window-note__text');
        text.setAttribute('role', 'status');
        text.setAttribute('aria-live', 'polite');
        var btn = P.el('button', 'iwac-vis-window-note__toggle');
        btn.type = 'button';
        root.appendChild(text);
        root.appendChild(btn);

        function shown() {
            return Math.min(windowSize, total);
        }

        function paint() {
            // Nothing is being hidden — say nothing. A disclosure that fires
            // on a 6-row chart trains the reader to ignore it on an 82-row one.
            var windowed = total > windowSize;
            root.hidden = !windowed;
            btn.hidden = !windowed;
            if (!windowed) {
                expanded = false;
                text.textContent = '';
                return;
            }
            text.textContent = expanded
                ? P.t(cfg.allKey || 'window_all', { total: P.formatNumber(total) })
                : P.t(cfg.noteKey || 'window_note', {
                    shown: P.formatNumber(shown()),
                    total: P.formatNumber(total)
                });
            btn.textContent = expanded
                ? P.t(cfg.showTopKey || 'window_show_top', { shown: P.formatNumber(windowSize) })
                : P.t(cfg.showAllKey || 'window_show_all', { total: P.formatNumber(total) });
            btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
        }

        btn.addEventListener('click', function () {
            expanded = !expanded;
            paint();
            if (typeof cfg.onToggle === 'function') cfg.onToggle(expanded);
        });

        paint();

        return {
            root: root,
            /**
             * New row count (a facet narrowed or widened the data). Collapses
             * back when the remaining rows all fit — leaving the chart
             * "expanded" over 4 rows would strand a tall empty panel.
             */
            update: function (newTotal) {
                total = newTotal || 0;
                if (total <= windowSize) expanded = false;
                paint();
                return expanded;
            },
            isExpanded: function () { return expanded; }
        };
    };
})();
