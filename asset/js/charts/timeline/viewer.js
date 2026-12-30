(function () {
    'use strict';
    var ns = window.IWACVis;
    var P = ns.panels;
    var M = ns.timelineModel;
    /**
     * The whole timeline's copy-embed button, or null inside an embed, on a
     * block that is not embeddable, or where embed.js did not load.
     */
    function embedButton(root) {
        var E = ns.embed;
        if (!E || !E.makeButton) return null;
        if (document.body && document.body.classList.contains('iwac-embed-body')) return null;
        var block = root.closest('[data-embed-slug]');
        if (!block) return null;
        var slug = block.getAttribute('data-embed-slug');
        var base = block.getAttribute('data-embed-base') || block.getAttribute('data-site-base') || '';
        var heading = root.querySelector('.iwac-vis-timeline__header h2');
        var period = root.querySelector('.iwac-vis-timeline__period');
        var title = heading ? heading.textContent.trim() : document.title;
        var btn = E.makeButton({
            src: function () { return E.url(base, slug, '', E.stateQuery(block)); },
            snippetTitle: period ? title + ', ' + period.textContent.trim() : title,
            height: 900
        });
        btn.classList.add('iwac-vis-timeline__embed');
        return btn;
    }

    ns.enhanceTimeline = function (root) {
        if (root.dataset.timelineReady) return;
        var articles = Array.from(root.querySelectorAll('[data-event-id]'));
        if (!articles.length) return;
        articles.sort(function (a, b) { return Number(a.dataset.order) - Number(b.dataset.order); });
        var ids = articles.map(function (el) { return el.dataset.eventId; });
        var slug = root.dataset.timeline;
        var instance = root.dataset.instance;
        var view = root.dataset.layout === 'list' ? 'list' : 'narrative';
        var current = Math.max(0, ids.indexOf(root.dataset.startSlide || 'intro'));
        var section = root.querySelector('.iwac-vis-timeline__reading');
        var stage = root.querySelector('.iwac-vis-timeline__events');
        var headline = function (article) { return article.querySelector('h3').textContent; };
        var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');

        function button(label, className, icon, iconAfter) {
            var el = P.el('button', className);
            el.type = 'button';
            if (!icon) {
                el.textContent = ns.t(label);
                return el;
            }
            el.append(P.icon(icon), P.el('span', '', ns.t(label)));
            if (iconAfter) el.appendChild(el.firstChild);
            return el;
        }

        /*  One toolbar above the stage carries every control a reader uses
         *  repeatedly — the view, the step buttons, the event picker, the
         *  event's link and fullscreen — so none of them moves when an
         *  event changes. */
        var toolbar = P.el('div', 'iwac-vis-timeline__controls');
        var views = P.el('div', 'iwac-vis-timeline__views');
        views.setAttribute('role', 'group');
        views.setAttribute('aria-label', ns.t('timeline_views'));
        var narrative = button('timeline_narrative', 'iwac-vis-timeline__view');
        var all = button('timeline_all_events', 'iwac-vis-timeline__view');
        views.append(narrative, all);
        var pager = P.el('div', 'iwac-vis-timeline__pager');
        var previous = P.iconButton('chevron-left', ns.t('timeline_previous'), null, 'iwac-vis-timeline__step');
        var next = P.iconButton('chevron-right', ns.t('timeline_next'), null, 'iwac-vis-timeline__step');
        var menu = ns.createTimelineMenu(instance, articles.map(function (article, i) {
            return i === 0 ? { id: ids[i], date: '', headline: ns.t('timeline_intro') }
                : { id: ids[i], date: article.dataset.dateLabel, headline: headline(article) };
        }), function (id) { choose(id, true, view === 'list' ? 'list' : 'top'); });
        pager.append(menu.element, previous, next);
        // The event's address, copied as an absolute URL. It replaces the
        // "Link to this event" at the end of the copy in the narrative view,
        // which moved with the length of the prose; the list view and a page
        // without JavaScript keep that link (CSS hides it here).
        var copyLink = P.iconButton('link', ns.t('timeline_copy_link'), null, 'iwac-vis-timeline__copy-link');
        var fullscreen = P.iconButton('maximize', ns.t('Toggle fullscreen'), null, 'iwac-vis-timeline__fullscreen');
        var actionsMenu = P.el('div', 'iwac-vis-timeline__actions-menu');
        var actionsToggle = P.iconButton('ellipsis', ns.t('timeline_more_actions'), null, 'iwac-vis-timeline__actions-toggle');
        actionsToggle.setAttribute('aria-expanded', 'false');
        actionsToggle.setAttribute('aria-controls', instance + '-actions');
        var actions = P.el('div', 'iwac-vis-timeline__actions');
        actions.id = instance + '-actions';
        actions.append(copyLink);
        // The copy-embed control rides the toolbar with the other actions
        // (the template sets `data-embed-own`, so embed.js adds none at the
        // block's foot, under the axis and the source list).
        var embed = embedButton(root);
        if (embed) {
            embed.dataset.copiedLabel = ns.t('Copied!');
            actions.append(embed);
        }
        actions.append(fullscreen);
        actionsMenu.append(actionsToggle, actions);
        toolbar.append(pager, views, actionsMenu);
        section.insertBefore(toolbar, stage);
        var stopFittingActions;

        // On narrow containers (≤ 767px) the three secondary actions fold
        // behind `actionsToggle`; on wide ones the toggle is hidden and
        // `.iwac-vis-timeline__actions` lays its direct buttons out inline.
        function isDisclosureVisible() {
            return actionsToggle.getClientRects().length > 0;
        }

        function isActionsOpen() {
            return actionsToggle.getAttribute('aria-expanded') === 'true';
        }

        function outsideActions(event) {
            if (!actionsMenu.contains(event.target)) closeActions(false);
        }

        function onActionsKey(event) {
            if (event.key !== 'Escape' || !isActionsOpen()) return;
            if (!isDisclosureVisible()) {
                closeActions(false);
                return;
            }
            if (menu.element.contains(event.target)) return;
            event.preventDefault();
            event.stopPropagation();
            closeActions(true);
        }

        function openActions() {
            if (!isDisclosureVisible() || isActionsOpen()) return;
            menu.close(false);
            actionsToggle.setAttribute('aria-expanded', 'true');
            stopFittingActions = ns.fitTimelineDisclosure(actionsToggle, actions, actions);
            document.addEventListener('pointerdown', outsideActions, true);
            document.addEventListener('focusin', outsideActions, true);
            document.addEventListener('keydown', onActionsKey, true);
        }

        function closeActions(returnFocus) {
            if (!isActionsOpen()) return;
            actionsToggle.setAttribute('aria-expanded', 'false');
            stopFittingActions();
            document.removeEventListener('pointerdown', outsideActions, true);
            document.removeEventListener('focusin', outsideActions, true);
            document.removeEventListener('keydown', onActionsKey, true);
            if (returnFocus && isDisclosureVisible()) {
                actionsToggle.focus({ preventScroll: true });
            }
        }

        actionsToggle.addEventListener('click', function () {
            if (isActionsOpen()) closeActions(true); else openActions();
        });
        var actionsResize = typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver(function () {
                if (isActionsOpen() && !isDisclosureVisible()) closeActions(false);
            })
            : null;
        if (actionsResize) actionsResize.observe(root);

        // The same steps after the event, for a reader who has scrolled to its end.
        var navigation = P.el('div', 'iwac-vis-timeline__navigation');
        var previousEnd = button('timeline_previous', 'iwac-vis-timeline__previous', 'chevron-left');
        var nextEnd = button('timeline_next', 'iwac-vis-timeline__next', 'chevron-right', true);
        var progress = P.el('span', 'iwac-vis-timeline__progress');
        navigation.append(previousEnd, progress, nextEnd);
        section.appendChild(navigation);
        var status = P.el('span', 'iwac-vis-sr iwac-vis-timeline__status');
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        status.setAttribute('aria-atomic', 'true');
        section.appendChild(status);
        stage.tabIndex = 0;
        var axis = ns.createTimelineAxis(section, articles.slice(1).map(function (article) {
            return { id: article.dataset.eventId, start: article.dataset.start, end: article.dataset.end,
                order: Number(article.dataset.order), date: article.dataset.dateLabel, headline: headline(article),
                thumb: article.dataset.thumb, media: article.dataset.media,
                label: article.dataset.dateLabel + ' · ' + headline(article) };
        }), function (id) { view = 'narrative'; choose(id, true, 'below'); });

        var newTab = P.el('span', 'iwac-vis-sr iwac-vis-timeline__status', ns.t('timeline_new_tab'));
        newTab.id = instance + '-new-tab';
        newTab.hidden = true;
        section.appendChild(newTab);
        root.querySelectorAll('a[target="_blank"]').forEach(function (link) {
            link.setAttribute('aria-describedby', newTab.id);
        });

        P.bindFullscreen(fullscreen, root, {
            stateClass: 'iwac-vis-timeline--fullscreen',
            onChange: function (full) {
                P.setIcon(fullscreen, full ? 'minimize' : 'maximize');
                if (full && !isDisclosureVisible() && document.activeElement === actionsToggle) {
                    fullscreen.focus({ preventScroll: true });
                } else if (!full && isDisclosureVisible() && actions.contains(document.activeElement)) {
                    actionsToggle.focus({ preventScroll: true });
                }
                axis.update(ids[current], true);
            }
        });
        fullscreen.addEventListener('click', function () {
            if (isActionsOpen()) closeActions(true);
        });

        function render(announce) {
            root.dataset.view = view;
            articles.forEach(function (article, i) { article.classList.toggle('is-current', i === current); });
            narrative.setAttribute('aria-pressed', String(view === 'narrative'));
            all.setAttribute('aria-pressed', String(view === 'list'));
            previous.disabled = previousEnd.disabled = current === 0;
            next.disabled = nextEnd.disabled = current === articles.length - 1;
            navigation.hidden = view === 'list';
            axis.element.hidden = view === 'list';
            var text = current === 0 ? ns.t('timeline_intro')
                : ns.t('timeline_progress').replace('{current}', String(current)).replace('{total}', String(articles.length - 1));
            progress.textContent = text;
            menu.update(ids[current], text);
            axis.update(ids[current], announce);
            if (announce) status.textContent = text + ' · ' + headline(articles[current]);
        }

        /**
         * A step taken from below the stage (the closing pager, the axis)
         * turns the page: when the event's start has scrolled away, bring
         * the toolbar and heading back, as a book reader would. A step from
         * the toolbar never scrolls — the toolbar is already where the
         * reader is looking, and the stage below it keeps one height.
         */
        function reveal(origin) {
            var behavior = reduceMotion && reduceMotion.matches ? 'auto' : 'smooth';
            if (origin === 'list') {
                articles[current].scrollIntoView({ block: 'start', behavior: behavior });
            } else if (origin === 'below' && stage.getBoundingClientRect().top < 0) {
                toolbar.scrollIntoView({ block: 'start', behavior: behavior });
            }
        }

        // The timeline embeds: a sandboxed iframe throws on replaceState,
        // and a missing History API is the same case. Either way the
        // address bar stays as it is (shared/store.js guards it alike).
        function publishFragment(fragment) {
            var h = window.history;
            if (!h || typeof h.replaceState !== 'function') return;
            try {
                h.replaceState(h.state, '', fragment);
            } catch (e) { /* sandboxed or cross-origin frame */ }
        }

        function choose(id, publish, origin) {
            var index = ids.indexOf(id);
            if (index < 0) return;
            current = index;
            if (publish) publishFragment(M.fragment(slug, id, instance));
            render(publish);
            reveal(origin);
            var stranded = [previous, next, previousEnd, nextEnd].indexOf(document.activeElement) !== -1
                && document.activeElement.disabled;
            if (stranded) stage.focus({ preventScroll: true });
        }

        function step(delta, origin) {
            choose(ids[Math.max(0, Math.min(ids.length - 1, current + delta))], true, origin);
        }

        /**
         * Copy the current event's address and confirm it the module's way: the
         * link icon turns into a check for a moment. The button is icon-only, so
         * its name carries the confirmation and the block's status region reads
         * it out.
         */
        var copiedTimer = null;
        function copyEventLink() {
            var url = location.href.split('#')[0] + M.fragment(slug, ids[current], instance);
            var done = function () {
                var label = ns.t('Link copied');
                P.setIcon(copyLink, 'check');
                copyLink.setAttribute('aria-label', label);
                copyLink.title = label;
                copyLink.classList.add('is-copied');
                status.textContent = label;
                clearTimeout(copiedTimer);
                copiedTimer = setTimeout(function () {
                    P.setIcon(copyLink, 'link');
                    copyLink.setAttribute('aria-label', ns.t('timeline_copy_link'));
                    copyLink.title = ns.t('timeline_copy_link');
                    copyLink.classList.remove('is-copied');
                }, 1800);
            };
            // embed.js (shared core) falls back to execCommand off HTTPS, and
            // rejects when both refuse: then the reader copies it by hand.
            ns.embed.copyToClipboard(url).then(done, function () { ns.embed.offerManualCopy(url); });
        }

        function followHash() {
            var first = Array.from(document.querySelectorAll('.iwac-vis-timeline'))
                .find(function (el) { return el.dataset.timeline === slug; }) === root;
            var id = M.linkedEvent(location.hash, slug, instance, ids, first);
            if (id) { view = 'narrative'; choose(id, false); }
        }
        previous.addEventListener('click', function () { step(-1, 'top'); });
        next.addEventListener('click', function () { step(1, 'top'); });
        previousEnd.addEventListener('click', function () { step(-1, 'below'); });
        nextEnd.addEventListener('click', function () { step(1, 'below'); });
        copyLink.addEventListener('click', copyEventLink);
        narrative.addEventListener('click', function () { view = 'narrative'; render(false); });
        all.addEventListener('click', function () { view = 'list'; render(false); });
        // The permalinks and the introduction's collage. A collage tile turns
        // the page like the closing steps do: on a phone it sits below the
        // prose, and the event it opens should be read from its start.
        root.querySelectorAll('[data-event-link]').forEach(function (link) {
            var origin = link.closest('.iwac-vis-timeline__collage') ? 'below' : undefined;
            link.href = M.fragment(slug, link.dataset.eventLink, instance);
            link.addEventListener('click', function (event) {
                if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                if (origin) view = 'narrative';
                choose(link.dataset.eventLink, true, origin);
            });
        });
        root.addEventListener('keydown', function (event) {
            if (view !== 'narrative' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
                || event.target.closest('input, select, textarea, a, [contenteditable="true"], .iwac-vis-timeline__menu')
                || (isActionsOpen() && actionsMenu.contains(event.target))) return;
            var index = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: ids.length - 1 }[event.key];
            if (index === undefined) return;
            event.preventDefault();
            // Arrow/Home/End on an axis marker retain visible keyboard focus.
            var marker = event.target.closest('[data-timeline-marker]');
            choose(ids[Math.max(0, Math.min(ids.length - 1, index))], true);
            if (marker) {
                var selected = root.querySelector('[data-timeline-marker][aria-current="step"]');
                if (selected) selected.focus({ preventScroll: true });
                else stage.focus({ preventScroll: true });
            }
        });
        var touch = null;
        stage.addEventListener('pointerdown', function (event) {
            if (event.pointerType !== 'touch' || view !== 'narrative'
                || event.target.closest('a, button, input, select, textarea')) return;
            touch = { x: event.clientX, y: event.clientY, id: event.pointerId };
        });
        stage.addEventListener('pointercancel', function () { touch = null; });
        stage.addEventListener('pointerup', function (event) {
            if (!touch || touch.id !== event.pointerId) return;
            var dx = event.clientX - touch.x;
            var dy = event.clientY - touch.y;
            touch = null;
            if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) step(dx < 0 ? 1 : -1, 'below');
        });
        // Image failures preserve caption/citation and an ordinary source link.
        root.querySelectorAll('img').forEach(function (img) {
            function failedImage() {
                img.hidden = true;
                if (!img.parentElement.querySelector('span')) img.parentElement.appendChild(P.el('span', '', img.alt));
            }
            img.addEventListener('error', failedImage);
            if (img.complete && !img.naturalWidth) failedImage();
        });
        window.addEventListener('hashchange', followHash);
        root.dataset.timelineReady = 'true';
        followHash();
        render(false);
        // Page blocks are normally static; tests/admin previews can dispose explicitly.
        return {
            destroy: function () {
                axis.destroy();
                menu.close(false);
                closeActions(false);
                if (actionsResize) actionsResize.disconnect();
                clearTimeout(copiedTimer);
                window.removeEventListener('hashchange', followHash);
            }
        };
    };
}());
