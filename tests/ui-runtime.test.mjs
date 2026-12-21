import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { buildInjectScript } from '../sidecars/recent_chats/lib/ui-inject.mjs';

function splitSelectors(sel) {
  return String(sel).split(',').map(s => s.trim()).filter(Boolean);
}

function matchesSingle(el, sel) {
  if (!el || el.nodeType !== 1) return false;
  let rest = sel.trim();
  if (!rest) return false;

  const attrs = [];
  rest = rest.replace(/\[([^\]=]+)(?:="([^"]*)")?\]/g, (_m, k, v) => {
    attrs.push([k.trim(), v]);
    return '';
  });
  const classes = [];
  rest = rest.replace(/\.([a-zA-Z0-9_-]+)/g, (_m, c) => {
    classes.push(c);
    return '';
  });
  let id = null;
  rest = rest.replace(/#([a-zA-Z0-9_-]+)/g, (_m, i) => {
    id = i;
    return '';
  });
  const tag = rest.trim().toLowerCase();
  if (tag && tag !== '*' && el.tagName.toLowerCase() !== tag) return false;
  if (id && el.getAttribute('id') !== id) return false;
  for (const c of classes) {
    const list = String(el.className || '').split(/\s+/).filter(Boolean);
    if (!list.includes(c)) return false;
  }
  for (const [k, v] of attrs) {
    if (!el.hasAttribute(k)) return false;
    if (v !== undefined && el.getAttribute(k) !== v) return false;
  }
  return true;
}

function createFakeDom() {
  const listeners = new Map();

  class FakeStyle {
    constructor() {
      this._props = new Map();
    }
    setProperty(k, v) { this._props.set(k, String(v)); }
    getPropertyValue(k) { return this._props.get(k) || ''; }
  }

  class FakeNode {
    constructor(nodeType) {
      this.nodeType = nodeType;
      this.parentNode = null;
      this.childNodes = [];
    }
    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }
    get firstChild() { return this.childNodes[0] || null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? (this.parentNode.childNodes[idx + 1] || null) : null;
    }
    get lastElementChild() {
      for (let i = this.childNodes.length - 1; i >= 0; i--) {
        if (this.childNodes[i].nodeType === 1) return this.childNodes[i];
      }
      return null;
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === doc.documentElement || cur === doc.body || cur === doc.head) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    appendChild(child) {
      if (!child) return child;
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    insertBefore(child, ref) {
      if (!ref) return this.appendChild(child);
      if (child.parentNode) child.parentNode.removeChild(child);
      const idx = this.childNodes.indexOf(ref);
      child.parentNode = this;
      if (idx === -1) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
  }

  class FakeText extends FakeNode {
    constructor(text) {
      super(3);
      this.textContent = String(text);
    }
  }

  class FakeElement extends FakeNode {
    constructor(tagName) {
      super(1);
      this.tagName = String(tagName).toUpperCase();
      this.attrs = new Map();
      this.style = new FakeStyle();
      this._listeners = new Map();
      this._rect = { left: 0, top: 0, right: 200, bottom: 32, width: 200, height: 32 };
      this._textContent = '';
      this.scrollTop = 0;
      this.checked = false;
      this.value = '';
      this.focused = false;
      this.selected = false;
    }
    get className() { return this.attrs.get('class') || ''; }
    set className(v) { this.attrs.set('class', String(v || '')); }
    get id() { return this.attrs.get('id') || ''; }
    set id(v) { this.attrs.set('id', String(v || '')); }
    get href() { return this.attrs.get('href') || ''; }
    set href(v) { this.attrs.set('href', String(v || '')); }
    get textContent() {
      if (this.childNodes.length === 0) return this._textContent;
      return this.childNodes.map(c => c.textContent || '').join('');
    }
    set textContent(v) {
      this.childNodes = [];
      this._textContent = String(v ?? '');
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    hasAttribute(k) { return this.attrs.has(k); }
    removeAttribute(k) { this.attrs.delete(k); }
    getBoundingClientRect() {
      return typeof this._rect === 'function' ? this._rect() : { ...this._rect };
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const arr = this._listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    }
    dispatchEvent(ev) {
      ev.target = ev.target || this;
      let cur = this;
      while (cur) {
        ev.currentTarget = cur;
        const arr = cur._listeners?.get(ev.type);
        if (arr) {
          for (const fn of [...arr]) fn.call(cur, ev);
        }
        if (!ev.bubbles) break;
        cur = cur.parentNode;
      }
      return !ev.defaultPrevented;
    }
    click() {
      this.dispatchEvent({ type: 'click', button: 0, bubbles: true, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} });
    }
    focus() {
      doc.activeElement = this;
      this.focused = true;
    }
    blur() {
      if (doc.activeElement === this) doc.activeElement = null;
      this.focused = false;
    }
    select() {
      this.selected = true;
    }
    closest(sel) {
      const parts = splitSelectors(sel);
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (parts.some(p => matchesSingle(cur, p))) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(sel) {
      const parts = splitSelectors(sel);
      const out = [];
      const visit = node => {
        for (const ch of node.childNodes) {
          if (ch.nodeType === 1) {
            if (parts.some(p => matchesSingle(ch, p))) out.push(ch);
            visit(ch);
          }
        }
      };
      visit(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
  }

  const doc = {
    documentElement: new FakeElement('html'),
    head: new FakeElement('head'),
    body: new FakeElement('body'),
    activeElement: null,
    createElement: tag => new FakeElement(tag),
    createElementNS: (_ns, tag) => new FakeElement(tag),
    createTextNode: text => new FakeText(text),
    getElementById: id => doc.documentElement.querySelector(`#${id}`),
    querySelector: sel => doc.documentElement.querySelector(sel),
    querySelectorAll: sel => doc.documentElement.querySelectorAll(sel),
    hasFocus: () => true,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchEvent(ev) {
      const arr = listeners.get(ev.type);
      if (!arr) return;
      for (const fn of [...arr]) fn.call(doc, ev);
    }
  };
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  return { doc, FakeElement, FakeText };
}

function createFakeReact(doc) {
  const Fragment = Symbol('Fragment');
  class Component {
    constructor(props) {
      this.props = props;
      this.state = null;
    }
    setState(partial) {
      const next = typeof partial === 'function' ? partial(this.state, this.props) : partial;
      this.state = { ...(this.state || {}), ...(next || {}) };
    }
  }

  const createElement = (type, props, ...children) => {
    const flat = children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false && c !== true);
    const mergedProps = { ...(props || {}) };
    if (flat.length === 1) mergedProps.children = flat[0];
    else if (flat.length > 1) mergedProps.children = flat;
    return { $$el: true, type, props: mergedProps };
  };

  const isComponentClass = type => (
    typeof type === 'function' && Boolean(type.prototype && type.prototype.isReactComponent !== false && (type.prototype instanceof Component || typeof type.prototype.render === 'function'))
  );

  const renderInto = (vnode, parentEl, errorBoundaryStack, ctxMap, instances, pathKey) => {
    if (vnode === null || vnode === undefined || vnode === false || vnode === true) return;
    if (typeof vnode === 'string' || typeof vnode === 'number') {
      parentEl.appendChild(doc.createTextNode(String(vnode)));
      return;
    }
    if (Array.isArray(vnode)) {
      for (let i = 0; i < vnode.length; i++) {
        renderInto(vnode[i], parentEl, errorBoundaryStack, ctxMap, instances, `${pathKey}[${i}]`);
      }
      return;
    }
    const { type, props = {} } = vnode;
    const myKey = props.key !== undefined ? `${pathKey}#${String(props.key)}` : pathKey;
    if (type === Fragment) {
      if (props.children !== undefined) renderInto(props.children, parentEl, errorBoundaryStack, ctxMap, instances, `${myKey}:F`);
      return;
    }
    if (type && type.$$typeof === 'provider') {
      const nextCtx = new Map(ctxMap);
      nextCtx.set(type, props.value);
      if (props.children !== undefined) renderInto(props.children, parentEl, errorBoundaryStack, nextCtx, instances, `${myKey}:P`);
      return;
    }
    if (typeof type === 'string') {
      const el = doc.createElement(type);
      for (const [k, v] of Object.entries(props)) {
        if (k === 'children' || k === 'key' || k === 'ref' || v === undefined || v === null || v === false) continue;
        if (k === 'className') el.className = String(v);
        else if (k === 'style' && typeof v === 'object') {
          for (const [sk, sv] of Object.entries(v)) el.style.setProperty(sk, sv);
        } else if (k === 'onClick') el.addEventListener('click', v);
        else if (k === 'onContextMenu') el.addEventListener('contextmenu', v);
        else if (k === 'onPointerDown') el.addEventListener('pointerdown', v);
        else if (k === 'onChange') el.addEventListener('change', v);
        else if (k === 'checked') el.checked = Boolean(v);
        else if (k === 'value') el.value = String(v);
        else if (v === true) el.setAttribute(k, '');
        else el.setAttribute(k, String(v));
      }
      parentEl.appendChild(el);
      if (props.children !== undefined) renderInto(props.children, el, errorBoundaryStack, ctxMap, instances, `${myKey}:${type}`);
      return;
    }

    const handleBoundaryError = (err, parentCtx) => {
      const boundary = errorBoundaryStack[errorBoundaryStack.length - 1];
      if (!boundary) throw err;
      if (typeof boundary.constructor?.getDerivedStateFromError === 'function') {
        boundary.state = { ...(boundary.state || {}), ...boundary.constructor.getDerivedStateFromError(err) };
      }
      if (typeof boundary.componentDidCatch === 'function') {
        boundary.componentDidCatch(err, {});
      }
      const fallback = boundary.render();
      renderInto(fallback, parentEl, errorBoundaryStack.slice(0, -1), parentCtx, instances, `${myKey}:FB`);
    };

    if (isComponentClass(type)) {
      let inst = instances.get(myKey);
      if (!inst || inst.constructor !== type) {
        inst = new type(props);
        instances.set(myKey, inst);
      } else {
        inst.props = props;
      }
      const hasBoundary = typeof type.getDerivedStateFromError === 'function' || typeof inst.componentDidCatch === 'function';
      const nextStack = hasBoundary ? [...errorBoundaryStack, inst] : errorBoundaryStack;
      try {
        const out = inst.render();
        renderInto(out, parentEl, nextStack, ctxMap, instances, `${myKey}:C`);
      } catch (err) {
        handleBoundaryError(err, ctxMap);
      }
      return;
    }

    if (typeof type === 'function') {
      try {
        const out = type(props, ctxMap);
        if (out !== undefined) renderInto(out, parentEl, errorBoundaryStack, ctxMap, instances, `${myKey}:fn`);
      } catch (err) {
        handleBoundaryError(err, ctxMap);
      }
    }
  };

  let rootCount = 0;
  const activeRoots = new Set();
  const uncaughtErrors = [];
  const React = { Fragment, Component, createElement };
  const ReactDOM = {
    flushSync: fn => fn(),
    createRoot(container) {
      const instances = new Map();
      const rootObj = {
        id: ++rootCount,
        container,
        unmounted: false,
        render(vnode) {
          if (rootObj.unmounted) return;
          while (container.firstChild) container.removeChild(container.firstChild);
          // Match React 18/19: uncaught render errors are NOT catchable by try/catch around root.render();
          // without an ErrorBoundary the root blanks out and reports an uncaught error.
          try {
            renderInto(vnode, container, [], new Map(), instances, 'root');
          } catch (err) {
            while (container.firstChild) container.removeChild(container.firstChild);
            uncaughtErrors.push(err);
          }
        },
        unmount() {
          if (rootObj.unmounted) return;
          rootObj.unmounted = true;
          instances.clear();
          activeRoots.delete(rootObj);
          while (container.firstChild) container.removeChild(container.firstChild);
        }
      };
      activeRoots.add(rootObj);
      return rootObj;
    },
    _activeRoots: activeRoots,
    _uncaughtErrors: uncaughtErrors
  };
  return { React, ReactDOM };
}

function createTestEnv({ withReact = true, summaries, setupSidebar } = {}) {
  const { doc } = createFakeDom();
  const { React, ReactDOM } = createFakeReact(doc);

  let nowMs = Date.UTC(2026, 11, 21, 15, 0, 0);
  const storeListeners = new Set();
  const state = {
    trajectorySummaries: {
      summaries: summaries || {
        'cid-1': {
          summary: 'First Chat',
          lastModifiedTime: { seconds: Math.floor((nowMs - 60000) / 1000), nanos: 0 },
          workspaces: [{ workspaceFolderAbsoluteUri: 'file:///Users/dev/alpha' }]
        },
        'cid-2': {
          summary: 'Second Chat',
          lastModifiedTime: { seconds: Math.floor((nowMs - 120000) / 1000), nanos: 0 },
          workspaces: [{ workspaceFolderAbsoluteUri: 'file:///Users/dev/beta' }]
        }
      }
    },
    sidebarProjects: { projects: [] },
    conversation: { localLastViewedTimes: {} }
  };
  const store = {
    getState: () => state,
    dispatch: () => {},
    subscribe: fn => {
      storeListeners.add(fn);
      return () => storeListeners.delete(fn);
    }
  };
  const notifyStore = () => { for (const fn of [...storeListeners]) fn(); };

  const sidebar = doc.createElement('aside');
  sidebar.setAttribute('role', 'navigation');
  sidebar.setAttribute('aria-label', 'Sidebar');
  const outer = doc.createElement('div');
  const wrapper = doc.createElement('div');
  const convList = doc.createElement('div');
  convList.setAttribute('data-testid', 'conversation-list-sidebar');
  wrapper.appendChild(convList);
  outer.appendChild(wrapper);
  sidebar.appendChild(outer);
  doc.body.appendChild(sidebar);

  let providerReadCount = 0;
  const providerFiber = {
    tag: 10,
    type: { $$typeof: 'provider' },
    get memoizedProps() {
      providerReadCount++;
      return { value: { store } };
    },
    return: null
  };
  convList.__reactFiber$test = providerFiber;

  if (typeof setupSidebar === 'function') {
    setupSidebar({ doc, convList, outer, sidebar, providerFiber, React });
  }

  let nextTimerId = 1;
  const intervals = new Map();
  const timeouts = new Map();
  const origSetTimeout = setTimeout;
  const origClearTimeout = clearTimeout;
  const origSetInterval = setInterval;
  const origClearInterval = clearInterval;
  const windowListeners = new Map();

  const win = {
    location: { pathname: '/c/cid-1', assign() {} },
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = windowListeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    setTimeout: origSetTimeout,
    clearTimeout: origClearTimeout
  };

  const sandbox = {
    document: doc,
    window: win,
    navigator: { language: 'zh-CN' },
    localStorage: {
      _m: new Map(),
      getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
      setItem(k, v) { this._m.set(k, String(v)); }
    },
    location: win.location,
    getComputedStyle: el => {
      if (el === outer) return { display: 'flex', flexDirection: 'column' };
      return {
        display: 'block',
        flexDirection: 'row',
        paddingLeft: '8px',
        paddingRight: '8px',
        borderRadius: '7px',
        fontSize: '14px',
        fontWeight: '400',
        lineHeight: '20px',
        fontFamily: 'sans-serif',
        color: 'rgb(200,200,200)',
        backgroundColor: 'rgba(30,30,30,1)',
        boxShadow: 'none'
      };
    },
    fetch: async () => ({ ok: false }),
    setTimeout: (fn, ms) => {
      const id = nextTimerId++;
      const t = origSetTimeout(() => { timeouts.delete(id); fn(); }, ms);
      timeouts.set(id, t);
      return id;
    },
    clearTimeout: id => {
      const t = timeouts.get(id);
      if (t) { origClearTimeout(t); timeouts.delete(id); }
    },
    setInterval: (fn, ms) => {
      const id = nextTimerId++;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearInterval: id => {
      intervals.delete(id);
    },
    Date: class FakeDate extends Date {
      constructor(...args) {
        super(...(args.length ? args : [nowMs]));
      }
      static now() { return nowMs; }
    },
    URLSearchParams,
    Map,
    Set,
    Math,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Promise,
    Error,
    encodeURIComponent,
    decodeURIComponent
  };
  if (withReact) {
    sandbox.React = React;
    sandbox.ReactDOM = ReactDOM;
  }
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  return {
    doc,
    win,
    convList,
    outer,
    providerFiber,
    React,
    ReactDOM,
    state,
    notifyStore,
    intervals,
    sandbox,
    runIntervals(msFilter) {
      for (const entry of [...intervals.values()]) {
        if (msFilter === undefined || entry.ms === msFilter) entry.fn();
      }
    },
    advanceNow(ms) { nowMs += ms; },
    getProviderReads: () => providerReadCount,
    resetProviderReads: () => { providerReadCount = 0; },
    mount(settings = {}) {
      const script = buildInjectScript({
        apiBase: 'http://127.0.0.1:54321',
        token: 'tok',
        version: '1.0.0',
        settings: { enabled: true, position: 'bottom', ...settings },
        bundleHash: 'hash1'
      });
      return vm.runInContext(script, sandbox);
    },
    cleanup() {
      sandbox.__agyRecentChats?.dispose?.();
      for (const t of timeouts.values()) origClearTimeout(t);
      timeouts.clear();
      intervals.clear();
    }
  };
}

test('walkFiber does not leak sibling asChild component as HoverTrigger', () => {
  const renderedTriggers = [];
  const RightHoverTrigger = ({ children }) => {
    renderedTriggers.push('RIGHT');
    return children;
  };
  const WrongSiblingTrigger = ({ children }) => {
    renderedTriggers.push('WRONG_SIBLING');
    return children;
  };
  const FakeHoverRoot = ({ children }) => children;
  const FakeHoverContent = () => null;
  const FakeStatus = () => null;
  const FakeSectionHeader = ({ title, onToggle }) => ({
    $$el: true, type: 'button', props: { 'data-testid': 'agy-rc-section-header', onClick: onToggle, children: title }
  });
  const FakeSidebarRow = () => null;

  const env = createTestEnv({
    setupSidebar({ doc, convList, providerFiber }) {
      const secEl = doc.createElement('div');
      secEl.setAttribute('data-testid', 'section-header');
      secEl.__reactFiber$test = {
        tag: 5,
        child: {
          type: FakeSectionHeader,
          memoizedProps: { isCollapsible: true, isCollapsed: false }
        },
        return: providerFiber
      };
      convList.appendChild(secEl);

      // Build row fiber where HoverRoot has a SIBLING with asChild: true (should NOT be captured!)
      const rowEl = doc.createElement('div');
      rowEl.setAttribute('data-testid', 'conversation-row-sidebar');
      const statusFiber = {
        type: FakeStatus,
        memoizedProps: { cascadeId: 'cid-1', timestamp: 'idleOnly' },
        child: null,
        sibling: null
      };
      const hoverContentFiber = {
        type: FakeHoverContent,
        memoizedProps: { cascadeId: 'cid-1', sections: null },
        child: null,
        sibling: null
      };
      const wrongSibling = {
        type: WrongSiblingTrigger,
        memoizedProps: { asChild: true },
        child: null,
        sibling: null
      };
      const rightTrigFiber = {
        type: RightHoverTrigger,
        memoizedProps: { asChild: true },
        child: null,
        sibling: null
      };
      const hoverRootFiber = {
        type: FakeHoverRoot,
        memoizedProps: { scrollSuppression: { isScrolling: () => false }, disabled: false },
        child: hoverContentFiber,
        sibling: wrongSibling
      };
      hoverContentFiber.return = hoverRootFiber;
      hoverContentFiber.sibling = statusFiber;
      // Place RightHoverTrigger deeper so BFS from HoverRoot hits wrongSibling FIRST if sibling of rootFiber is scanned!
      statusFiber.child = rightTrigFiber;
      const rowFiber = {
        type: FakeSidebarRow,
        memoizedProps: { cascadeId: 'cid-1', surface: 'sidebar' },
        child: hoverRootFiber,
        return: providerFiber
      };
      hoverRootFiber.return = rowFiber;
      rowEl.__reactFiber$test = { tag: 5, return: rowFiber };
      convList.appendChild(rowEl);
    }
  });

  try {
    env.mount({ showHoverPreview: true });
    assert.ok(renderedTriggers.length > 0, 'Expected HoverTrigger to render');
    assert.equal(renderedTriggers.includes('WRONG_SIBLING'), false, 'walkFiber leaked into rootFiber.sibling');
    assert.ok(renderedTriggers.includes('RIGHT'));
  } finally {
    env.cleanup();
  }
});

test('throwing native components are isolated by ErrorBoundary with graceful fallback', () => {
  const ThrowingSectionHeader = () => { throw new Error('boom header'); };
  const ThrowingStatus = () => { throw new Error('boom status'); };
  const ThrowingHoverContent = () => { throw new Error('boom hover'); };
  const FakeHoverRoot = ({ children }) => children;
  const FakeHoverTrigger = ({ children }) => children;
  const FakeSidebarRow = () => null;

  const env = createTestEnv({
    setupSidebar({ doc, convList, providerFiber }) {
      const secEl = doc.createElement('div');
      secEl.setAttribute('data-testid', 'section-header');
      secEl.__reactFiber$test = {
        tag: 5,
        child: {
          type: ThrowingSectionHeader,
          memoizedProps: { isCollapsible: true, isCollapsed: false }
        },
        return: providerFiber
      };
      convList.appendChild(secEl);

      const rowEl = doc.createElement('div');
      rowEl.setAttribute('data-testid', 'conversation-row-sidebar');
      const statusFiber = { type: ThrowingStatus, memoizedProps: { cascadeId: 'cid-1', timestamp: 'idleOnly' }, child: null, sibling: null };
      const hoverContentFiber = { type: ThrowingHoverContent, memoizedProps: { cascadeId: 'cid-1', sections: null }, child: null, sibling: null };
      const trigFiber = { type: FakeHoverTrigger, memoizedProps: { asChild: true }, child: null, sibling: null };
      const hoverRootFiber = {
        type: FakeHoverRoot,
        memoizedProps: { scrollSuppression: { isScrolling: () => false }, disabled: false },
        child: trigFiber,
        sibling: null
      };
      trigFiber.return = hoverRootFiber;
      trigFiber.sibling = hoverContentFiber;
      hoverContentFiber.return = hoverRootFiber;
      hoverContentFiber.sibling = statusFiber;
      const rowFiber = { type: FakeSidebarRow, memoizedProps: { cascadeId: 'cid-1', surface: 'sidebar' }, child: hoverRootFiber, return: providerFiber };
      hoverRootFiber.return = rowFiber;
      rowEl.__reactFiber$test = { tag: 5, return: rowFiber };
      convList.appendChild(rowEl);
    }
  });

  try {
    assert.doesNotThrow(() => env.mount({ showHoverPreview: true }));
    assert.equal(env.ReactDOM._uncaughtErrors.length, 0, 'Expected ErrorBoundary to catch native component errors');
    const sec = env.doc.querySelector('[data-testid="agy-rc-section"]');
    assert.ok(sec, 'Section should stay mounted');
    assert.ok(env.doc.querySelector('[data-testid="agy-rc-toggle"]'), 'Fallback header toggle should render when native SectionHeader throws');
    const items = env.doc.querySelectorAll('[data-testid="agy-rc-item"]');
    assert.equal(items.length, 2, 'Both rows should still render when native Status/Hover throw');
  } finally {
    env.cleanup();
  }
});

test('rapid right-clicks never leak menu hosts, dispose suppresses late click, and failed open closes quick settings', async () => {
  let clickCount = 0;
  let delayedKebab = false;
  let renderSidebarRow = true;

  const FakeSidebarRow = ({ cascadeId }) => {
    if (!renderSidebarRow) return null;
    if (delayedKebab) {
      // Simulate async mount where kebab button isn't present on first synchronous querySelector
      return null;
    }
    return {
      $$el: true,
      type: 'button',
      props: {
        'data-testid': 'conversation-kebab',
        'data-cid': cascadeId,
        onClick: () => { clickCount++; }
      }
    };
  };

  const env = createTestEnv({
    setupSidebar({ doc, convList, providerFiber }) {
      const rowEl = doc.createElement('div');
      rowEl.setAttribute('data-testid', 'conversation-row-sidebar');
      const rowFiber = {
        type: FakeSidebarRow,
        memoizedProps: { cascadeId: 'cid-1', surface: 'sidebar' },
        child: null,
        return: providerFiber
      };
      rowEl.__reactFiber$test = { tag: 5, return: rowFiber };
      convList.appendChild(rowEl);
    }
  });

  try {
    env.mount({ showHoverPreview: false });
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const items = env.doc.querySelectorAll('[data-testid="agy-rc-item"]');
    assert.equal(items.length, 2);

    // Part A: Rapid double right-click with delayed trigger
    delayedKebab = true;
    const origCreateRoot = env.ReactDOM.createRoot.bind(env.ReactDOM);
    let tempHostCount = 0;
    env.ReactDOM.createRoot = container => {
      const r = origCreateRoot(container);
      if (container.getAttribute('data-agy-recent-root') === 'native-menu') {
        const myNum = ++tempHostCount;
        // Inject kebab button asynchronously (10ms later) so mountAndTrigger hits its 25ms await
        setTimeout(() => {
          if (container.isConnected) {
            const btn = env.doc.createElement('button');
            btn.setAttribute('data-testid', 'conversation-kebab');
            btn.addEventListener('click', () => { clickCount += myNum; });
            container.appendChild(btn);
          }
        }, 5);
      }
      return r;
    };

    items[0].dispatchEvent({ type: 'contextmenu', clientX: 50, clientY: 60, bubbles: true, preventDefault() {}, stopPropagation() {} });
    items[1].dispatchEvent({ type: 'contextmenu', clientX: 80, clientY: 90, bubbles: true, preventDefault() {}, stopPropagation() {} });
    await wait(80);
    const hostsAfterRace = env.doc.querySelectorAll('[data-agy-recent-root="native-menu"]').length;
    assert.equal(hostsAfterRace, 1, `Expected only 1 active native-menu host after rapid double right-click, got ${hostsAfterRace}`);
    assert.equal(clickCount, 2, `Expected only the second menu click to fire, got clickCount=${clickCount}`);

    // Part B: dispose() during the 25ms trigger wait must NOT click trigger
    clickCount = 0;
    items[0].dispatchEvent({ type: 'contextmenu', clientX: 40, clientY: 50, bubbles: true, preventDefault() {}, stopPropagation() {} });
    env.sandbox.__agyRecentChats.dispose();
    await wait(60);
    assert.equal(clickCount, 0, 'Expected dispose() to suppress late trigger.click()');
    assert.equal(env.doc.querySelectorAll('[data-agy-recent-root="native-menu"]').length, 0);

    // Part C: Failed menu mount after quickSettingsOpen=true must close quick-settings UI
    env.ReactDOM.createRoot = origCreateRoot;
    delayedKebab = false;
    renderSidebarRow = false;
    env.mount({ showHoverPreview: false });
    const gearBtn = env.doc.querySelector('[data-testid="agy-rc-gear"]');
    assert.ok(gearBtn);
    gearBtn.click();
    assert.ok(env.doc.querySelector('[data-testid="agy-rc-quick-settings"]'), 'Quick settings should be open');
    const rowAgain = env.doc.querySelectorAll('[data-testid="agy-rc-item"]')[0];
    rowAgain.dispatchEvent({ type: 'contextmenu', clientX: 40, clientY: 50, bubbles: true, preventDefault() {}, stopPropagation() {} });
    await wait(60);
    assert.equal(env.doc.querySelector('[data-testid="agy-rc-quick-settings"]'), null, 'Quick settings should close even if menu mount fails');
  } finally {
    env.cleanup();
  }
});

test('probeNativeKitAsync retries after transient failure cooldown and fast-path avoids redundant provider walks', async () => {
  let probeCalls = 0;
  const FakeStatus = () => ({ $$el: true, type: 'span', props: { 'data-testid': 'native-status-ok' } });
  const FakeSectionHeader = ({ title, onToggle }) => ({
    $$el: true, type: 'button', props: { 'data-testid': 'agy-rc-section-header', onClick: onToggle, children: title }
  });
  const FakeHoverRoot = ({ children }) => children;
  const FakeHoverTrigger = ({ children }) => children;
  const FakeHoverContent = () => null;
  const FakeSidebarRow = () => null;

  let lastProbeHost = null;
  let testDoc = null;
  let testProviderFiber = null;
  const FakeSidebarList = () => {
    probeCalls++;
    if (probeCalls >= 2 && lastProbeHost && testDoc) {
      const secEl = testDoc.createElement('div');
      secEl.setAttribute('data-testid', 'section-header');
      secEl.__reactFiber$test = { tag: 5, child: { type: FakeSectionHeader, memoizedProps: { isCollapsible: true, isCollapsed: false } }, return: testProviderFiber };
      lastProbeHost.appendChild(secEl);

      const rowEl = testDoc.createElement('div');
      rowEl.setAttribute('data-testid', 'conversation-row-sidebar');
      const statusFiber = { type: FakeStatus, memoizedProps: { cascadeId: 'cid-1', timestamp: 'idleOnly' }, child: null, sibling: null };
      const hcFiber = { type: FakeHoverContent, memoizedProps: { cascadeId: 'cid-1', sections: null }, child: null, sibling: null };
      const trigFiber = { type: FakeHoverTrigger, memoizedProps: { asChild: true }, child: null, sibling: null };
      const hrFiber = { type: FakeHoverRoot, memoizedProps: { scrollSuppression: null, disabled: false }, child: trigFiber, sibling: null };
      trigFiber.return = hrFiber;
      trigFiber.sibling = hcFiber;
      hcFiber.return = hrFiber;
      hcFiber.sibling = statusFiber;
      const rf = { type: FakeSidebarRow, memoizedProps: { cascadeId: 'cid-1', surface: 'sidebar' }, child: hrFiber, return: testProviderFiber };
      hrFiber.return = rf;
      rowEl.__reactFiber$test = { tag: 5, return: rf };
      lastProbeHost.appendChild(rowEl);
    }
    return null;
  };

  const env = createTestEnv({
    setupSidebar({ doc, convList, providerFiber }) {
      testDoc = doc;
      testProviderFiber = providerFiber;
      const listFiber = {
        type: FakeSidebarList,
        memoizedProps: { items: [], surface: 'sidebar' },
        return: providerFiber
      };
      convList.__reactFiber$test = listFiber;

      const origDocCreate = doc.createElement.bind(doc);
      doc.createElement = tag => {
        const el = origDocCreate(tag);
        const origSetAttr = el.setAttribute.bind(el);
        el.setAttribute = (k, v) => {
          origSetAttr(k, v);
          if (k === 'data-agy-recent-root' && v === 'native-probe') lastProbeHost = el;
        };
        return el;
      };
    }
  });

  try {
    env.mount({ showHoverPreview: true });
    await new Promise(r => setTimeout(r, 120));
    assert.equal(probeCalls, 1, 'Initial probe should have run once');
    assert.equal(env.doc.querySelector('[data-testid="native-status-ok"]'), null);

    // Advance past cooldown and trigger refresh
    env.advanceNow(4000);
    env.sandbox.__agyRecentChats.refresh();
    await new Promise(r => setTimeout(r, 120));
    assert.equal(probeCalls, 2, 'Probe should retry after transient failure cooldown');
    assert.ok(env.doc.querySelector('[data-testid="native-status-ok"]'), 'Native StatusComp should mount after retry succeeds');

    // Fast-path: calling refresh-free store notification with unchanged slices should NOT read providers repeatedly
    env.resetProviderReads();
    env.notifyStore();
    await new Promise(r => setTimeout(r, 130));
    assert.equal(env.getProviderReads(), 0, 'Unchanged store notification should reuse cached subscribedStore without walking Fiber providers');
  } finally {
    env.cleanup();
  }
});

test('inline rename overlay follows scrolled row and unrelated late dialog does not keep watchTimer alive', async () => {
  let showRenameInput = false;
  let currentRowTop = 100;

  const FakeSidebarRow = () => {
    const children = [{ $$el: true, type: 'button', props: { 'data-testid': 'conversation-kebab', onClick: () => {} } }];
    if (showRenameInput) {
      children.push({ $$el: true, type: 'input', props: { type: 'text', value: 'My Chat' } });
    }
    return { $$el: true, type: 'div', props: { children } };
  };

  const env = createTestEnv({
    setupSidebar({ doc, convList, providerFiber }) {
      const rowEl = doc.createElement('div');
      rowEl.setAttribute('data-testid', 'conversation-row-sidebar');
      rowEl.__reactFiber$test = {
        tag: 5,
        return: { type: FakeSidebarRow, memoizedProps: { cascadeId: 'cid-1', surface: 'sidebar' }, child: null, return: providerFiber }
      };
      convList.appendChild(rowEl);
    }
  });

  try {
    env.mount({ showHoverPreview: false });
    const row = env.doc.querySelectorAll('[data-testid="agy-rc-item"]')[0];
    row._rect = () => ({ left: 10, top: currentRowTop, right: 230, bottom: currentRowTop + 32, width: 220, height: 32 });

    // Open menu with rename input active
    showRenameInput = true;
    row.dispatchEvent({ type: 'contextmenu', clientX: 50, clientY: 110, bubbles: true, preventDefault() {}, stopPropagation() {} });
    await new Promise(r => setTimeout(r, 40));
    const liveRow = env.doc.querySelector('[data-conversation-id="cid-1"]');
    liveRow._rect = () => ({ left: 10, top: currentRowTop, right: 230, bottom: currentRowTop + 32, width: 220, height: 32 });

    env.runIntervals(60);
    const host = env.doc.querySelector('[data-testid="agy-rc-native-menu-host"]');
    assert.ok(host);
    assert.equal(host.getAttribute('data-mode'), 'rename');
    assert.equal(host.style.top, '100px');

    // Simulate sidebar scroll moving the row down to y=240
    currentRowTop = 240;
    env.runIntervals(60);
    assert.equal(host.style.top, '240px', 'Expected inline rename overlay to follow scrolled row rect');

    // Now test unrelated late dialog: remove rename input, let menu close past 2 ticks with no menu/dialog, then mount unrelated dialog
    const inp = host.querySelector('input');
    if (inp && inp.parentNode) inp.parentNode.removeChild(inp);
    env.runIntervals(60); // transitions out of inlineEditing, idleTicks=0
    env.runIntervals(60); // idleTicks=1
    env.runIntervals(60); // idleTicks=2
    // Add an unrelated dialog AFTER the brief 2-tick grace window
    const unrelatedDialog = env.doc.createElement('div');
    unrelatedDialog.setAttribute('role', 'dialog');
    env.doc.body.appendChild(unrelatedDialog);
    for (let i = 0; i < 8; i++) env.runIntervals(60);
    assert.equal(
      env.doc.querySelector('[data-testid="agy-rc-native-menu-host"]'),
      null,
      'Unrelated dialog opened after menu/rename ended must not keep watchTimer alive'
    );
  } finally {
    env.cleanup();
  }
});

test('running scheduled row does not double-render clock icon and fallback relative time refreshes every minute', async () => {
  const statusPropsSeen = [];
  const FakeStatus = props => {
    statusPropsSeen.push(props);
    return { $$el: true, type: 'span', props: { 'data-testid': 'native-status' } };
  };
  const nowSec = Math.floor(Date.UTC(2026, 11, 21, 15, 0, 0) / 1000);
  const runningScheduledSummaries = {
    'cid-sched-run': {
      summary: 'Scheduled Running',
      status: 2,
      lastModifiedTime: { seconds: nowSec - 60, nanos: 0 },
      trajectoryMetadata: { sourceMetadata: { payload: { case: 'schedule' } } },
      workspaces: [{ workspaceFolderAbsoluteUri: 'file:///Users/dev/alpha' }]
    }
  };

  // Part A: Native StatusComp with showRelativeTime=true
  const envNative = createTestEnv({
    summaries: runningScheduledSummaries,
    setupSidebar({ doc, convList, providerFiber }) {
      const rowEl = doc.createElement('div');
      rowEl.setAttribute('data-testid', 'conversation-row-sidebar');
      const statusFiber = { type: FakeStatus, memoizedProps: { cascadeId: 'cid-sched-run', timestamp: 'idleOnly' }, child: null, sibling: null };
      const rf = { type: () => null, memoizedProps: { cascadeId: 'cid-sched-run', surface: 'sidebar' }, child: statusFiber, return: providerFiber };
      rowEl.__reactFiber$test = { tag: 5, return: rf };
      convList.appendChild(rowEl);
    }
  });
  try {
    envNative.mount({ showRelativeTime: true, includeScheduled: true });
    assert.equal(envNative.doc.querySelectorAll('.agy-rc-clock').length, 0, 'Running scheduled row must not overlay clock icon next to spinner');
    assert.ok(statusPropsSeen.length >= 1);
    assert.equal(statusPropsSeen[0].showScheduled, false);
  } finally {
    envNative.cleanup();
  }

  // Part B: Fallback mode (no native StatusComp) relative time must advance when minute bucket advances
  const envFallback = createTestEnv({
    summaries: {
      'cid-idle': {
        summary: 'Idle Chat',
        lastModifiedTime: { seconds: nowSec - 60, nanos: 0 },
        workspaces: [{ workspaceFolderAbsoluteUri: 'file:///Users/dev/alpha' }]
      }
    }
  });
  try {
    envFallback.mount({ showRelativeTime: true, showHoverPreview: false });
    const t1 = envFallback.doc.querySelector('.agy-rc-time')?.textContent;
    assert.equal(t1, '1m');

    envFallback.advanceNow(120000);
    envFallback.runIntervals(5000);
    await new Promise(r => setTimeout(r, 120));
    const t2 = envFallback.doc.querySelector('.agy-rc-time')?.textContent;
    assert.equal(t2, '3m', 'Fallback relative time must update after minute bucket changes');
  } finally {
    envFallback.cleanup();
  }
});

test('pure-DOM fallback renders empty/show-more/show-less without dead gear button, and HoverRoot receives scrollSuppression', () => {
  // Part A: Pure-DOM fallback empty state + no dead gear button
  const envEmpty = createTestEnv({ withReact: false, summaries: {} });
  try {
    envEmpty.mount();
    assert.ok(envEmpty.doc.querySelector('.agy-rc-empty'), 'Fallback should show empty state');
    assert.equal(envEmpty.doc.querySelector('[data-testid="agy-rc-gear"]'), null, 'Fallback should omit dead gear button');
  } finally {
    envEmpty.cleanup();
  }

  // Part B: Pure-DOM fallback show-more / show-less
  const nowSec = Math.floor(Date.UTC(2026, 11, 21, 15, 0, 0) / 1000);
  const many = {};
  for (let i = 0; i < 12; i++) {
    many[`cid-${i}`] = {
      summary: `Chat ${i}`,
      lastModifiedTime: { seconds: nowSec - i * 60, nanos: 0 },
      workspaces: [{ workspaceFolderAbsoluteUri: 'file:///Users/dev/alpha' }]
    };
  }
  const envMany = createTestEnv({ withReact: false, summaries: many });
  try {
    envMany.mount({ defaultLimit: 10 });
    const moreBtn = envMany.doc.querySelector('[data-testid="agy-rc-show-more"]');
    assert.ok(moreBtn, 'Fallback should render show-more button');
    assert.equal(envMany.doc.querySelectorAll('[data-testid="agy-rc-item"]').length, 10);
    moreBtn.click();
    assert.equal(envMany.doc.querySelectorAll('[data-testid="agy-rc-item"]').length, 12);
    const lessBtn = envMany.doc.querySelector('[data-testid="agy-rc-show-less"]');
    assert.ok(lessBtn, 'Fallback should render show-less button after expanding');
  } finally {
    envMany.cleanup();
  }

  // Part C: HoverRoot receives captured scrollSuppression
  const sentinelScroll = { isScrolling: () => false, subscribe: () => () => {} };
  const hoverRootPropsSeen = [];
  const FakeHoverRoot = props => { hoverRootPropsSeen.push(props); return props.children; };
  const FakeHoverTrigger = ({ children }) => children;
  const FakeHoverContent = () => null;
  const envHover = createTestEnv({
    setupSidebar({ doc, convList, providerFiber }) {
      const rowEl = doc.createElement('div');
      rowEl.setAttribute('data-testid', 'conversation-row-sidebar');
      const hcFiber = { type: FakeHoverContent, memoizedProps: { cascadeId: 'cid-1', sections: null }, child: null, sibling: null };
      const trigFiber = { type: FakeHoverTrigger, memoizedProps: { asChild: true }, child: null, sibling: hcFiber };
      const hrFiber = {
        type: FakeHoverRoot,
        memoizedProps: { scrollSuppression: sentinelScroll, disabled: false },
        child: trigFiber,
        sibling: null
      };
      trigFiber.return = hrFiber;
      hcFiber.return = hrFiber;
      const rf = { type: () => null, memoizedProps: { cascadeId: 'cid-1', surface: 'sidebar' }, child: hrFiber, return: providerFiber };
      hrFiber.return = rf;
      rowEl.__reactFiber$test = { tag: 5, return: rf };
      convList.appendChild(rowEl);
    }
  });
  try {
    envHover.mount({ showHoverPreview: true });
    assert.ok(hoverRootPropsSeen.length > 0);
    assert.equal(hoverRootPropsSeen[0].scrollSuppression, sentinelScroll, 'HoverRoot should receive captured scrollSuppression');
  } finally {
    envHover.cleanup();
  }
});

test('P0-1: quick settings patch updates UI immediately even when Redux state is unchanged', async () => {
  const nowSec = Math.floor(Date.UTC(2026, 11, 21, 15, 0, 0) / 1000);
  const env = createTestEnv({
    summaries: {
      'cid-1': {
        summary: 'First Chat',
        lastModifiedTime: { seconds: nowSec - 60, nanos: 0 },
        workspaces: [{ workspaceFolderAbsoluteUri: 'file:///Users/dev/alpha' }]
      },
      'cid-sched': {
        summary: 'Scheduled Job',
        lastModifiedTime: { seconds: nowSec - 30, nanos: 0 },
        trajectoryMetadata: { sourceMetadata: { payload: { case: 'schedule' } } },
        workspaces: [{ workspaceFolderAbsoluteUri: 'file:///Users/dev/beta' }]
      }
    }
  });
  try {
    env.mount({ includeScheduled: false });
    assert.equal(env.doc.querySelectorAll('[data-testid="agy-rc-item"]').length, 1);

    const gearBtn = env.doc.querySelector('[data-testid="agy-rc-gear"]');
    gearBtn.click();
    const pop = env.doc.querySelector('[data-testid="agy-rc-quick-settings"]');
    assert.ok(pop);
    const checks = pop.querySelectorAll('input');
    assert.equal(checks.length, 1, 'Only includeScheduled checkbox should remain exposed');
    const schedCheck = checks[0];
    schedCheck.checked = true;
    schedCheck.dispatchEvent({ type: 'change', target: schedCheck, bubbles: true });
    await new Promise(r => setTimeout(r, 20));
    assert.equal(env.doc.querySelectorAll('[data-testid="agy-rc-item"]').length, 2, 'Expected quick setting toggle to render immediately without waiting for Redux change');
  } finally {
    env.cleanup();
  }
});

test('P0-2: replacing Store Provider unsubscribes old store and renders new store chats', () => {
  const env = createTestEnv();
  try {
    env.mount({ showHoverPreview: false });
    assert.equal(env.doc.querySelectorAll('[data-testid="agy-rc-item"]').length, 2);
    assert.equal(env.doc.querySelectorAll('[data-testid="agy-rc-item"]')[0].textContent.includes('First Chat'), true);

    const newListeners = new Set();
    const newState = {
      trajectorySummaries: {
        summaries: {
          'new-1': {
            summary: 'Fresh Store Chat',
            lastModifiedTime: { seconds: Math.floor(Date.UTC(2026, 11, 21, 14, 59, 0) / 1000), nanos: 0 },
            workspaces: [{ workspaceFolderAbsoluteUri: 'file:///Users/dev/gamma' }]
          }
        }
      },
      sidebarProjects: { projects: [] },
      conversation: { localLastViewedTimes: {} }
    };
    const newStore = {
      getState: () => newState,
      dispatch: () => {},
      subscribe: fn => { newListeners.add(fn); return () => newListeners.delete(fn); }
    };
    env.convList.__reactFiber$test = {
      tag: 10,
      type: { $$typeof: 'provider' },
      memoizedProps: { value: { store: newStore } },
      return: null
    };

    env.runIntervals(5000);
    assert.equal(newListeners.size, 1, 'Expected new store to be subscribed');
    const items = env.doc.querySelectorAll('[data-testid="agy-rc-item"]');
    assert.equal(items.length, 1);
    assert.ok(items[0].textContent.includes('Fresh Store Chat'), 'Expected UI to reflect new store conversations');
  } finally {
    env.cleanup();
  }
});

test('P0-3: titlebar menu fallback only clicks [data-testid="titlebar-more-actions"], never unrelated buttons', async () => {
  let wrongBtnClicks = 0;
  let rightBtnClicks = 0;
  const FakeTitlebarWrapper = () => ({
    $$el: true,
    type: 'div',
    props: {
      children: [
        { $$el: true, type: 'button', props: { onClick: () => { wrongBtnClicks++; }, children: 'Wrong' } },
        { $$el: true, type: 'button', props: { 'data-testid': 'titlebar-more-actions', onClick: () => { rightBtnClicks++; }, children: 'More' } }
      ]
    }
  });

  const env = createTestEnv({
    setupSidebar({ doc, convList, providerFiber }) {
      const tbBtn = doc.createElement('button');
      tbBtn.setAttribute('data-testid', 'titlebar-more-actions');
      tbBtn.__reactFiber$test = {
        tag: 5,
        return: { type: FakeTitlebarWrapper, memoizedProps: { cascadeId: 'cid-1' }, return: providerFiber }
      };
      convList.appendChild(tbBtn);
    }
  });
  try {
    env.mount({ showHoverPreview: false });
    const row = env.doc.querySelectorAll('[data-testid="agy-rc-item"]')[0];
    row.dispatchEvent({ type: 'contextmenu', clientX: 50, clientY: 60, bubbles: true, preventDefault() {}, stopPropagation() {} });
    await new Promise(r => setTimeout(r, 80));
    assert.equal(wrongBtnClicks, 0, 'Must never click an unrelated button ahead of titlebar-more-actions');
    assert.equal(rightBtnClicks, 1, 'Expected titlebar-more-actions button to be clicked');
  } finally {
    env.cleanup();
  }
});

test('P0-4: synchronous partial flushSync probe does not lock nativeKitProbePromise and poll timer auto-recovers', async () => {
  let probeCalls = 0;
  let lastProbeHost = null;
  let testDoc = null;
  let testProviderFiber = null;
  const FakeSidebarRow = () => null;
  const FakeStatus = () => ({ $$el: true, type: 'span', props: { 'data-testid': 'recovered-status' } });
  const FakeSectionHeader = ({ title, onToggle }) => ({
    $$el: true, type: 'button', props: { 'data-testid': 'agy-rc-section-header', onClick: onToggle, children: title }
  });
  const FakeHoverRoot = ({ children }) => children;
  const FakeHoverTrigger = ({ children }) => children;
  const FakeHoverContent = () => null;

  const FakeSidebarList = () => {
    probeCalls++;
    if (lastProbeHost && testDoc) {
      const rowEl = testDoc.createElement('div');
      rowEl.setAttribute('data-testid', 'conversation-row-sidebar');
      if (probeCalls === 1) {
        // First synchronous probe yields ONLY SidebarRow (missing StatusComp & Hover)
        rowEl.__reactFiber$test = {
          tag: 5,
          return: { type: FakeSidebarRow, memoizedProps: { cascadeId: 'cid-1', surface: 'sidebar' }, child: null, return: testProviderFiber }
        };
      } else {
        const secEl = testDoc.createElement('div');
        secEl.setAttribute('data-testid', 'section-header');
        secEl.__reactFiber$test = { tag: 5, child: { type: FakeSectionHeader, memoizedProps: { isCollapsible: true, isCollapsed: false } }, return: testProviderFiber };
        lastProbeHost.appendChild(secEl);

        const statusFiber = { type: FakeStatus, memoizedProps: { cascadeId: 'cid-1', timestamp: 'idleOnly' }, child: null, sibling: null };
        const hcFiber = { type: FakeHoverContent, memoizedProps: { cascadeId: 'cid-1', sections: null }, child: null, sibling: null };
        const trigFiber = { type: FakeHoverTrigger, memoizedProps: { asChild: true }, child: null, sibling: null };
        const hrFiber = { type: FakeHoverRoot, memoizedProps: { scrollSuppression: null, disabled: false }, child: trigFiber, sibling: null };
        trigFiber.return = hrFiber;
        trigFiber.sibling = hcFiber;
        hcFiber.return = hrFiber;
        hcFiber.sibling = statusFiber;
        const rf = { type: FakeSidebarRow, memoizedProps: { cascadeId: 'cid-1', surface: 'sidebar' }, child: hrFiber, return: testProviderFiber };
        hrFiber.return = rf;
        rowEl.__reactFiber$test = { tag: 5, return: rf };
      }
      lastProbeHost.appendChild(rowEl);
    }
    return null;
  };

  const env = createTestEnv({
    setupSidebar({ doc, convList, providerFiber }) {
      testDoc = doc;
      testProviderFiber = providerFiber;
      convList.__reactFiber$test = {
        type: FakeSidebarList,
        memoizedProps: { items: [], surface: 'sidebar' },
        return: providerFiber
      };
      const origCreate = doc.createElement.bind(doc);
      doc.createElement = tag => {
        const el = origCreate(tag);
        const origSet = el.setAttribute.bind(el);
        el.setAttribute = (k, v) => {
          origSet(k, v);
          if (k === 'data-agy-recent-root' && v === 'native-probe') lastProbeHost = el;
        };
        return el;
      };
    }
  });
  try {
    env.mount({ showHoverPreview: true });
    await new Promise(r => setTimeout(r, 40));
    assert.equal(probeCalls, 1);

    // Advance past cooldown and let 5s pollTimer auto-recover (NO manual refresh()!)
    env.advanceNow(4000);
    env.runIntervals(5000);
    await new Promise(r => setTimeout(r, 120));
    assert.equal(probeCalls, 2, 'Expected pollTimer to retry after sync partial probe');
    assert.ok(env.doc.querySelector('[data-testid="recovered-status"]'));
  } finally {
    env.cleanup();
  }
});

test('P1-1 & P1-2: menu ownership rejects unrelated menus, failed second right-click clears first row highlight', async () => {
  let failSecond = false;
  const FakeSidebarRow = ({ cascadeId }) => (
    failSecond && cascadeId === 'cid-2'
      ? null
      : { $$el: true, type: 'button', props: { 'data-testid': 'conversation-kebab', onClick: () => {} } }
  );
  const env = createTestEnv({
    setupSidebar({ doc, convList, providerFiber }) {
      const rowEl = doc.createElement('div');
      rowEl.setAttribute('data-testid', 'conversation-row-sidebar');
      rowEl.__reactFiber$test = {
        tag: 5,
        return: { type: FakeSidebarRow, memoizedProps: { cascadeId: 'cid-1', surface: 'sidebar' }, child: null, return: providerFiber }
      };
      convList.appendChild(rowEl);
    }
  });
  try {
    env.mount({ showHoverPreview: false });
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const items = env.doc.querySelectorAll('[data-testid="agy-rc-item"]');
    items[0].dispatchEvent({ type: 'contextmenu', clientX: 50, clientY: 60, bubbles: true, preventDefault() {}, stopPropagation() {} });
    await wait(50);

    // Add an UNRELATED menu owned by a different container
    const foreignMenu = env.doc.createElement('div');
    foreignMenu.setAttribute('role', 'menu');
    foreignMenu._rect = { left: 10, top: 10, width: 120, height: 100 };
    foreignMenu.__reactFiber$test = { tag: 3, stateNode: { containerInfo: env.doc.body }, return: null };
    env.doc.body.appendChild(foreignMenu);

    for (let i = 0; i < 25; i++) env.runIntervals(60);
    assert.equal(env.doc.querySelector('[data-testid="agy-rc-native-menu-host"]'), null, 'Unrelated menu must not keep host alive');

    // Open menu on A, then right-click B which fails -> A must NOT stay highlighted
    items[0].dispatchEvent({ type: 'contextmenu', clientX: 50, clientY: 60, bubbles: true, preventDefault() {}, stopPropagation() {} });
    await wait(50);
    failSecond = true;
    const liveB = env.doc.querySelector('[data-conversation-id="cid-2"]');
    liveB.dispatchEvent({ type: 'contextmenu', clientX: 50, clientY: 90, bubbles: true, preventDefault() {}, stopPropagation() {} });
    await wait(80);
    const liveA = env.doc.querySelector('[data-conversation-id="cid-1"]');
    assert.equal(liveA.getAttribute('data-menu-open'), null, 'Row A highlight must clear when right-clicking row B fails');
  } finally {
    env.cleanup();
  }
});

test('P1-3: inline rename closes when target row disappears (collapsed/filtered)', async () => {
  const FakeSidebarRow = () => ({
    $$el: true,
    type: 'div',
    props: {
      children: [
        { $$el: true, type: 'button', props: { 'data-testid': 'conversation-kebab', onClick: () => {} } },
        { $$el: true, type: 'input', props: { type: 'text', value: 'Edit me' } }
      ]
    }
  });
  const env = createTestEnv({
    setupSidebar({ doc, convList, providerFiber }) {
      const rowEl = doc.createElement('div');
      rowEl.setAttribute('data-testid', 'conversation-row-sidebar');
      rowEl.__reactFiber$test = {
        tag: 5,
        return: { type: FakeSidebarRow, memoizedProps: { cascadeId: 'cid-1', surface: 'sidebar' }, child: null, return: providerFiber }
      };
      convList.appendChild(rowEl);
    }
  });
  try {
    env.mount({ showHoverPreview: false });
    const row = env.doc.querySelector('[data-conversation-id="cid-1"]');
    row.dispatchEvent({ type: 'contextmenu', clientX: 50, clientY: 60, bubbles: true, preventDefault() {}, stopPropagation() {} });
    await new Promise(r => setTimeout(r, 40));
    env.runIntervals(60);
    assert.ok(env.doc.querySelector('[data-testid="agy-rc-native-menu-host"]'));

    // Collapse the section so target row is removed from DOM
    const toggle = env.doc.querySelector('[data-testid="agy-rc-toggle"]');
    toggle.click();
    env.runIntervals(60);
    assert.equal(env.doc.querySelector('[data-testid="agy-rc-native-menu-host"]'), null, 'Rename overlay must close when target row disappears');
  } finally {
    env.cleanup();
  }
});

test('P1-7: pure-DOM fallback restores status dots, relative time, and top resize handle', () => {
  const nowSec = Math.floor(Date.UTC(2026, 11, 21, 15, 0, 0) / 1000);
  const env = createTestEnv({
    withReact: false,
    summaries: {
      'c-run': { summary: 'Running', status: 2, lastModifiedTime: { seconds: nowSec - 60, nanos: 0 }, workspaces: [{ workspaceFolderAbsoluteUri: 'file:///Users/dev/a' }] },
      'c-idle': { summary: 'Idle', status: 1, lastModifiedTime: { seconds: nowSec - 180, nanos: 0 }, workspaces: [{ workspaceFolderAbsoluteUri: 'file:///Users/dev/a' }] }
    }
  });
  try {
    env.mount({ position: 'top', showRelativeTime: true });
    assert.ok(env.doc.querySelector('[data-testid="agy-rc-resize"]'), 'Fallback top mode should render resize handle');
    assert.ok(env.doc.querySelector('.agy-rc-fallback-dot[data-state="running"]'), 'Fallback should render running indicator');
    assert.equal(env.doc.querySelector('.agy-rc-time')?.textContent, '3m', 'Fallback should render relative timestamp');
    env.sandbox.__agyRecentChats.applyUpdate({
      showBanner: true,
      latestVersion: '2.0.0',
      releaseUrl: 'https://github.com/Zer0liang/agy-recent-chats/releases/tag/v2.0.0'
    });
    const pill = env.doc.querySelector('[data-testid="agy-rc-update-pill"]');
    assert.ok(pill, 'Fallback should render update pill when update is available');
    assert.equal(pill.textContent, '↑ v2.0.0');
  } finally {
    env.cleanup();
  }
});

test('P1-4 & P1-5: root ErrorBoundary catches throwing Provider and falls back cleanly; single-row throw does not blacklist StatusComp globally', async () => {
  // Part A: Throwing Provider is caught by root ErrorBoundary and falls back to DOM
  const ThrowingProviderWrapper = () => { throw new Error('provider boom'); };
  const envProv = createTestEnv({
    setupSidebar({ convList, providerFiber }) {
      const origCreate = convList.ownerDocument?.createElement;
      void origCreate;
      providerFiber.return = {
        tag: 10,
        type: ThrowingProviderWrapper,
        memoizedProps: { value: {} },
        return: null
      };
    }
  });
  try {
    envProv.mount({ showHoverPreview: false });
    await new Promise(r => setTimeout(r, 30));
    assert.equal(envProv.ReactDOM._uncaughtErrors.length, 0, 'Root ErrorBoundary must catch throwing Provider');
    assert.equal(envProv.doc.querySelectorAll('[data-testid="agy-rc-item"]').length, 2, 'Should fall back to DOM rendering after Provider throws');
  } finally {
    envProv.cleanup();
  }

  // Part B: Single crashing row must NOT blacklist StatusComp for healthy rows
  let statusCalls = 0;
  const FlakyStatus = ({ cascadeId }) => {
    statusCalls++;
    if (cascadeId === 'cid-1') throw new Error('single bad row');
    return { $$el: true, type: 'span', props: { 'data-testid': 'healthy-status-' + cascadeId } };
  };
  const envRow = createTestEnv({
    setupSidebar({ doc, convList, providerFiber }) {
      const rowEl = doc.createElement('div');
      rowEl.setAttribute('data-testid', 'conversation-row-sidebar');
      const statusFiber = { type: FlakyStatus, memoizedProps: { cascadeId: 'cid-1', timestamp: 'idleOnly' }, child: null, sibling: null };
      rowEl.__reactFiber$test = {
        tag: 5,
        return: { type: () => null, memoizedProps: { cascadeId: 'cid-1', surface: 'sidebar' }, child: statusFiber, return: providerFiber }
      };
      convList.appendChild(rowEl);
    }
  });
  try {
    envRow.mount({ showHoverPreview: false });
    assert.ok(statusCalls >= 2);
    assert.ok(envRow.doc.querySelector('[data-testid="healthy-status-cid-2"]'), 'Healthy row must keep native StatusComp');
    envRow.sandbox.__agyRecentChats.refresh();
    assert.ok(envRow.doc.querySelector('[data-testid="healthy-status-cid-2"]'), 'Single-row failure must not blacklist StatusComp on next render');
  } finally {
    envRow.cleanup();
  }
});

test('P0-4 direct DOM capture on pollTimer triggers re-render when native rows appear later', () => {
  const FakeStatus = () => ({ $$el: true, type: 'span', props: { 'data-testid': 'late-native-status' } });
  const FakeSectionHeader = ({ title, onToggle }) => ({
    $$el: true, type: 'button', props: { 'data-testid': 'agy-rc-section-header', onClick: onToggle, children: title }
  });
  const FakeHoverRoot = ({ children }) => children;
  const FakeHoverTrigger = ({ children }) => children;
  const FakeHoverContent = () => null;
  const FakeSidebarRow = () => null;

  const env = createTestEnv();
  try {
    env.mount({ showHoverPreview: true });
    assert.equal(env.doc.querySelectorAll('[data-testid="late-native-status"]').length, 0);

    // Later, native section header + conversation row appear in sidebar DOM
    const secEl = env.doc.createElement('div');
    secEl.setAttribute('data-testid', 'section-header');
    secEl.__reactFiber$test = { tag: 5, child: { type: FakeSectionHeader, memoizedProps: { isCollapsible: true, isCollapsed: false } }, return: env.providerFiber };
    env.convList.appendChild(secEl);

    const rowEl = env.doc.createElement('div');
    rowEl.setAttribute('data-testid', 'conversation-row-sidebar');
    const statusFiber = { type: FakeStatus, memoizedProps: { cascadeId: 'cid-1', timestamp: 'idleOnly' }, child: null, sibling: null };
    const hcFiber = { type: FakeHoverContent, memoizedProps: { cascadeId: 'cid-1', sections: null }, child: null, sibling: null };
    const trigFiber = { type: FakeHoverTrigger, memoizedProps: { asChild: true }, child: null, sibling: null };
    const hrFiber = { type: FakeHoverRoot, memoizedProps: { scrollSuppression: null, disabled: false }, child: trigFiber, sibling: null };
    trigFiber.return = hrFiber;
    trigFiber.sibling = hcFiber;
    hcFiber.return = hrFiber;
    hcFiber.sibling = statusFiber;
    const rf = { type: FakeSidebarRow, memoizedProps: { cascadeId: 'cid-1', surface: 'sidebar' }, child: hrFiber, return: env.providerFiber };
    hrFiber.return = rf;
    rowEl.__reactFiber$test = { tag: 5, return: rf };
    env.convList.appendChild(rowEl);

    env.runIntervals(5000);
    assert.equal(env.doc.querySelectorAll('[data-testid="late-native-status"]').length, 2, 'pollTimer direct DOM capture must re-render section');
  } finally {
    env.cleanup();
  }
});
