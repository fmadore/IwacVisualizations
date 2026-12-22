'use strict';

/**
 * A page small enough for a block panel: the DOM calls the panels make, and
 * the module's own shared scripts run for real on top of it, so a block test
 * reads what a visitor would (`t()` with the shipped dictionaries, the real
 * select, table and chip builders). ECharts and MapLibre are not here:
 * `registerChart` keeps every option it is given, and `themeSwap()` re-runs
 * the callbacks the way dashboard-core does on a light/dark toggle.
 */

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const ROOT = join(__dirname, '..', '..', '..');
const JS = join(ROOT, 'asset', 'js');

function matches(el, selector) {
    return selector.split(',').some((part) => {
        const compound = part.trim();
        const tag = /^[a-z][\w-]*/i.exec(compound);
        if (tag && el.tagName !== tag[0].toUpperCase()) return false;
        const classes = [...compound.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
        const attrs = [...compound.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)];
        return classes.every((c) => el.className.split(/\s+/).includes(c))
            && attrs.every(([, name, value]) => (value === undefined
                ? name in el.attrs : el.attrs[name] === value));
    });
}

function makeDocument(lang) {
    const doc = { activeElement: null, readyState: 'complete' };

    class El {
        constructor(tag) {
            this.tagName = String(tag).toUpperCase();
            this.children = [];
            this.attrs = {};
            this.listeners = {};
            this.style = { setProperty(k, v) { this[k] = v; } };
            this.dataset = {};
            this.className = '';
            this.parentNode = null;
            this.ownerDocument = doc;
            this.hidden = false;
            this.text = '';
            if (this.tagName === 'INPUT') this.value = '';
            this.offsetHeight = 0;
            this.clientWidth = 800;
        }

        get classList() {
            const self = this;
            const list = () => self.className.split(/\s+/).filter(Boolean);
            return {
                add(...c) { self.className = [...new Set([...list(), ...c])].join(' '); },
                remove(...c) { self.className = list().filter((x) => !c.includes(x)).join(' '); },
                contains(c) { return list().includes(c); },
                toggle(c, on) {
                    const next = on === undefined ? !this.contains(c) : on;
                    if (next) this.add(c); else this.remove(c);
                    return next;
                },
            };
        }

        get childNodes() { return this.children; }

        get firstChild() { return this.children[0] || null; }

        get nextSibling() {
            const list = this.parentNode ? this.parentNode.children : [];
            return list[list.indexOf(this) + 1] || null;
        }

        get options() { return this.children; }

        get textContent() { return this.text + this.children.map((c) => c.textContent).join(''); }

        set textContent(v) { this.children = []; this.text = v == null ? '' : String(v); }

        get innerHTML() { return ''; }

        set innerHTML(v) {
            // As a browser does: focus inside a removed subtree is lost.
            if (this.contains(doc.activeElement) && doc.activeElement !== this) doc.activeElement = doc.body;
            this.children.forEach((c) => { c.parentNode = null; });
            this.children = [];
            this.text = v ? String(v).replace(/<[^>]*>/g, '') : '';
        }

        appendChild(child) { return this.insertBefore(child, null); }

        insertBefore(child, ref) {
            if (child.parentNode) child.parentNode.removeChild(child);
            const at = ref ? this.children.indexOf(ref) : -1;
            if (at === -1) this.children.push(child); else this.children.splice(at, 0, child);
            child.parentNode = this;
            return child;
        }

        removeChild(child) {
            if (child.contains(doc.activeElement)) doc.activeElement = doc.body;
            this.children = this.children.filter((c) => c !== child);
            child.parentNode = null;
            return child;
        }

        replaceChild(next, prev) {
            this.insertBefore(next, prev);
            this.removeChild(prev);
            return prev;
        }

        remove() { if (this.parentNode) this.parentNode.removeChild(this); }

        setAttribute(k, v) { this.attrs[k] = String(v); }

        getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }

        hasAttribute(k) { return k in this.attrs; }

        removeAttribute(k) { delete this.attrs[k]; }

        addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }

        removeEventListener() {}

        /** Test side: run the listeners of one event type. */
        fire(type, event) {
            (this.listeners[type] || []).slice().forEach((fn) => fn({
                target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...event,
            }));
        }

        focus() { doc.activeElement = this; }

        contains(node) {
            for (let n = node; n; n = n.parentNode) if (n === this) return true;
            return false;
        }

        closest(selector) {
            for (let n = this; n; n = n.parentNode) if (matches(n, selector)) return n;
            return null;
        }

        querySelectorAll(selector) {
            const out = [];
            (function walk(el) {
                el.children.forEach((c) => { if (c.tagName) { if (matches(c, selector)) out.push(c); walk(c); } });
            }(this));
            return out;
        }

        querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }

        getBoundingClientRect() { return { top: 0, left: 0, width: 800, height: 400 }; }
    }

    doc.createElement = (tag) => new El(tag);
    doc.createElementNS = (ns, tag) => new El(tag);
    doc.createTextNode = (text) => {
        const node = { textContent: String(text), contains: () => false, parentNode: null };
        return node;
    };
    doc.documentElement = new El('html');
    doc.documentElement.setAttribute('lang', lang);
    doc.body = new El('body');
    doc.activeElement = doc.body;
    doc.documentElement.appendChild(doc.body);
    doc.contains = (node) => doc.documentElement.contains(node);
    doc.querySelectorAll = (s) => doc.documentElement.querySelectorAll(s);
    doc.querySelector = (s) => doc.documentElement.querySelector(s);
    doc.addEventListener = () => {};
    return doc;
}

const SHARED = [
    'iwac-i18n.js',
    'charts/shared/panels.js',
    'charts/shared/icons.js',
    'charts/shared/panels-controls.js',
    'charts/shared/pagination.js',
    'charts/shared/store.js',
    'charts/shared/chart-options.js',
    'charts/shared/table.js',
    'charts/shared/facet-buttons.js',
];

/**
 * @param {string[]} files   scripts under asset/js/charts/, in bundle order
 * @param {Object} [opts]    { lang, url, before(ns, window) }
 */
function loadBlock(files, opts = {}) {
    const document = makeDocument(opts.lang || 'en');
    const charts = [];
    const url = new URL(opts.url || 'https://example.org/page');
    const window = {
        document,
        location: url,
        history: { replaceState() {}, pushState() {} },
        addEventListener() {},
        removeEventListener() {},
        matchMedia: () => ({ matches: false, addEventListener() {} }),
        IWACVis: {
            chartsLoaded: true,
            getPalette: () => ['#111', '#222', '#333'],
            getChartTokens: () => ({}),
            getEntityTypeColor: () => '#444',
            registerChart(host, render) {
                const chart = {
                    host,
                    options: [],
                    handlers: {},
                    get option() { return this.options[this.options.length - 1]; },
                    setOption(option) { this.options.push(option); },
                    on(type, fn) { this.handlers[type] = fn; },
                    off() {},
                    resize() {},
                    dispatchAction() {},
                    isDisposed: () => false,
                    getWidth: () => 800,
                    render: () => render(host, chart),
                };
                charts.push(chart);
                chart.render();
                return chart;
            },
            getLiveChart: (host) => charts.filter((c) => c.host === host).pop() || null,
            disposeWithin() {},
        },
    };
    window.window = window;
    const context = vm.createContext({
        window, document, console, URL, URLSearchParams, setTimeout, clearTimeout, Promise,
        history: window.history, location: url, AbortController,
        ...opts.globals,
    });
    const run = (file) => vm.runInContext(readFileSync(join(JS, file), 'utf8'), context, { filename: file });
    SHARED.forEach(run);
    if (opts.before) opts.before(window.IWACVis, window);
    files.forEach((file) => run('charts/' + file));

    return {
        ns: window.IWACVis,
        P: window.IWACVis.panels,
        document,
        charts,
        host(tag = 'div') {
            const el = document.createElement(tag);
            document.body.appendChild(el);
            return el;
        },
        themeSwap() { charts.forEach((c) => c.render()); },
    };
}

/** Values built inside the vm carry its own Array and Object. */
const plain = (value) => JSON.parse(JSON.stringify(value));

const golden = (...parts) => JSON.parse(
    readFileSync(join(ROOT, 'tests', 'golden', ...parts), 'utf8'));

module.exports = { loadBlock, plain, golden };
