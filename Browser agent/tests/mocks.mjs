/**
 * Shared in-memory test mocks for Browser Swarm MV3 Extension tests.
 * Zero external dependencies — Node.js built-ins only.
 */

export function createEventEmitter() {
  const listeners = new Set();
  return {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
    hasListener(fn) {
      return listeners.has(fn);
    },
    _emit(...args) {
      for (const fn of [...listeners]) {
        fn(...args);
      }
    },
    _emitAsync(...args) {
      const results = [];
      for (const fn of [...listeners]) {
        results.push(fn(...args));
      }
      return results;
    },
    _count() {
      return listeners.size;
    }
  };
}

function createMemoryStorageArea(initialData = {}) {
  const store = new Map(Object.entries(structuredClone(initialData)));

  return {
    _store: store,
    async get(keys) {
      if (keys === null || keys === undefined) {
        return Object.fromEntries(
          [...store.entries()].map(([k, v]) => [k, structuredClone(v)])
        );
      }
      if (typeof keys === 'string') {
        return store.has(keys) ? { [keys]: structuredClone(store.get(keys)) } : {};
      }
      if (Array.isArray(keys)) {
        const out = {};
        for (const k of keys) {
          if (store.has(k)) out[k] = structuredClone(store.get(k));
        }
        return out;
      }
      if (typeof keys === 'object') {
        const out = {};
        for (const [k, fallback] of Object.entries(keys)) {
          out[k] = store.has(k) ? structuredClone(store.get(k)) : structuredClone(fallback);
        }
        return out;
      }
      return {};
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) {
        store.set(k, structuredClone(v));
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        store.delete(k);
      }
    },
    async clear() {
      store.clear();
    }
  };
}

export function createMockChrome(options = {}) {
  const {
    initialLocalStorage = {},
    initialSessionStorage = {},
    disableSessionStorage = false,
    initialTabs = [
      {
        id: 1,
        windowId: 1,
        active: true,
        url: 'https://example.com',
        title: 'Example Domain',
        favIconUrl: 'https://example.com/favicon.ico',
        status: 'complete'
      }
    ],
    orphanTargets = [],
    newTabLoadDelayMs = 0,
    onTabMessage = null,
    onDebuggerCommand = null
  } = options;

  let nextTabId = Math.max(1, ...initialTabs.map((t) => t.id)) + 1;
  let nextGroupId = 1;
  const tabsMap = new Map(initialTabs.map((t) => [t.id, { ...t }]));
  const tabGroupsMap = new Map();
  const alarmsMap = new Map();
  const injectedTabs = new Set(options.preInjectedTabs ?? []);
  const attachedTabs = new Map();
  const extraTargets = new Map(
    orphanTargets.map((t) => [t.tabId, { type: 'page', attached: true, ...t }])
  );

  const calls = {
    debuggerAttach: [],
    debuggerDetach: [],
    debuggerCommands: [],
    tabsCreate: [],
    tabsUpdate: [],
    tabsRemove: [],
    tabsGroup: [],
    tabGroupsUpdate: [],
    tabsSendMessage: [],
    executeScript: [],
    setPanelBehavior: [],
    alarmsCreate: [],
    alarmsClear: []
  };

  const onUpdated = createEventEmitter();
  const onRemoved = createEventEmitter();
  const onDetach = createEventEmitter();
  const onMessage = createEventEmitter();
  const onConnect = createEventEmitter();
  const onInstalled = createEventEmitter();
  const onStartup = createEventEmitter();
  const onAlarm = createEventEmitter();

  const localArea = createMemoryStorageArea(initialLocalStorage);
  const sessionArea = disableSessionStorage
    ? undefined
    : createMemoryStorageArea(initialSessionStorage);

  const chromeApi = {
    _calls: calls,
    _tabs: tabsMap,
    _tabGroups: tabGroupsMap,
    _alarms: alarmsMap,
    _injectedTabs: injectedTabs,
    _attachedTabs: attachedTabs,
    storage: {
      local: localArea,
      ...(sessionArea ? { session: sessionArea } : {})
    },
    sidePanel: {
      async setPanelBehavior(behavior) {
        calls.setPanelBehavior.push(behavior);
      }
    },
    tabs: {
      onUpdated,
      onRemoved,
      async get(tabId) {
        const tab = tabsMap.get(tabId);
        if (!tab) throw new Error(`No tab with id: ${tabId}.`);
        return { ...tab };
      },
      async query(queryInfo = {}) {
        return [...tabsMap.values()]
          .filter((tab) => {
            if (queryInfo.active !== undefined && tab.active !== queryInfo.active) return false;
            if (queryInfo.windowId !== undefined && tab.windowId !== queryInfo.windowId) return false;
            if (queryInfo.groupId !== undefined && tab.groupId !== queryInfo.groupId) return false;
            return true;
          })
          .map((t) => ({ ...t }));
      },
      async group(groupOptions = {}) {
        const rawIds = Array.isArray(groupOptions.tabIds)
          ? groupOptions.tabIds
          : groupOptions.tabIds != null
            ? [groupOptions.tabIds]
            : [];
        if (rawIds.length === 0) {
          throw new Error('tabIds cannot be empty');
        }
        for (const id of rawIds) {
          if (!tabsMap.has(id)) {
            throw new Error(`No tab with id: ${id}.`);
          }
        }
        let groupId = groupOptions.groupId;
        if (groupId != null) {
          if (!tabGroupsMap.has(groupId)) {
            throw new Error(`No group with id: ${groupId}.`);
          }
        } else {
          groupId = nextGroupId++;
          tabGroupsMap.set(groupId, {
            id: groupId,
            windowId: 1,
            title: '',
            color: 'grey',
            collapsed: false
          });
        }
        for (const id of rawIds) {
          tabsMap.get(id).groupId = groupId;
        }
        calls.tabsGroup.push({ groupId, tabIds: [...rawIds] });
        return groupId;
      },
      async create(createProperties = {}) {
        const id = nextTabId++;
        const initialStatus = newTabLoadDelayMs > 0 ? 'loading' : 'complete';
        const tab = {
          id,
          windowId: createProperties.windowId ?? 1,
          active: createProperties.active ?? true,
          url: createProperties.url ?? 'about:blank',
          title: createProperties.url ?? 'New Tab',
          favIconUrl: '',
          status: initialStatus
        };
        if (tab.active) {
          for (const existing of tabsMap.values()) {
            existing.active = false;
          }
        }
        tabsMap.set(id, tab);
        calls.tabsCreate.push(createProperties);

        if (newTabLoadDelayMs > 0) {
          setTimeout(() => {
            const current = tabsMap.get(id);
            if (current) {
              current.status = 'complete';
              onUpdated._emit(id, { status: 'complete' }, { ...current });
            }
          }, newTabLoadDelayMs);
        }

        return { ...tab };
      },
      async update(tabId, updateProperties = {}) {
        const tab = tabsMap.get(tabId);
        if (!tab) throw new Error(`No tab with id: ${tabId}.`);
        calls.tabsUpdate.push({ tabId, ...updateProperties });

        if (updateProperties.url !== undefined) {
          tab.url = updateProperties.url;
          if (newTabLoadDelayMs > 0) {
            tab.status = 'loading';
            setTimeout(() => {
              const current = tabsMap.get(tabId);
              if (current) {
                current.status = 'complete';
                onUpdated._emit(tabId, { status: 'complete' }, { ...current });
              }
            }, newTabLoadDelayMs);
          } else {
            tab.status = 'complete';
            onUpdated._emit(tabId, { status: 'complete' }, { ...tab });
          }
        }
        if (updateProperties.active !== undefined) {
          tab.active = updateProperties.active;
        }
        return { ...tab };
      },
      async remove(tabIdOrIds) {
        const isBatch = Array.isArray(tabIdOrIds);
        const ids = isBatch ? [...tabIdOrIds] : [tabIdOrIds];
        calls.tabsRemove.push(isBatch ? [...ids] : tabIdOrIds);
        const affectedGroups = new Set();
        for (const tabId of ids) {
          const existing = tabsMap.get(tabId);
          if (existing?.groupId != null) {
            affectedGroups.add(existing.groupId);
          }
          tabsMap.delete(tabId);
          injectedTabs.delete(tabId);
          onRemoved._emit(tabId, { windowId: 1, isWindowClosing: false });
        }
        for (const groupId of affectedGroups) {
          const stillHasTabs = [...tabsMap.values()].some((t) => t.groupId === groupId);
          if (!stillHasTabs) {
            tabGroupsMap.delete(groupId);
          }
        }
      },
      async sendMessage(tabId, message) {
        calls.tabsSendMessage.push({ tabId, message });
        if (!tabsMap.has(tabId)) {
          throw new Error(`No tab with id: ${tabId}.`);
        }
        if (!injectedTabs.has(tabId)) {
          throw new Error('Could not establish connection. Receiving end does not exist.');
        }
        if (onTabMessage) {
          return await onTabMessage(tabId, message, tabsMap.get(tabId));
        }
        return { ok: true };
      }
    },
    tabGroups: {
      async get(groupId) {
        const group = tabGroupsMap.get(groupId);
        if (!group) throw new Error(`No group with id: ${groupId}.`);
        return { ...group };
      },
      async query(queryInfo = {}) {
        return [...tabGroupsMap.values()]
          .filter((g) => {
            if (queryInfo.title !== undefined && g.title !== queryInfo.title) return false;
            if (queryInfo.color !== undefined && g.color !== queryInfo.color) return false;
            return true;
          })
          .map((g) => ({ ...g }));
      },
      async update(groupId, updateProperties = {}) {
        const group = tabGroupsMap.get(groupId);
        if (!group) throw new Error(`No group with id: ${groupId}.`);
        if (updateProperties.title !== undefined) group.title = String(updateProperties.title);
        if (updateProperties.color !== undefined) group.color = String(updateProperties.color);
        if (updateProperties.collapsed !== undefined) group.collapsed = Boolean(updateProperties.collapsed);
        calls.tabGroupsUpdate.push({ groupId, ...updateProperties });
        return { ...group };
      }
    },
    alarms: {
      onAlarm,
      async create(name, alarmInfo = {}) {
        const alarm = {
          name: String(name),
          periodInMinutes: alarmInfo.periodInMinutes,
          scheduledTime: Date.now() + (Number(alarmInfo.delayInMinutes ?? alarmInfo.periodInMinutes ?? 1) * 60000)
        };
        alarmsMap.set(alarm.name, alarm);
        calls.alarmsCreate.push({ name: alarm.name, alarmInfo: { ...alarmInfo } });
      },
      async clear(name) {
        const existed = alarmsMap.delete(String(name));
        calls.alarmsClear.push(String(name));
        return existed;
      },
      async get(name) {
        const alarm = alarmsMap.get(String(name));
        return alarm ? { ...alarm } : undefined;
      },
      async getAll() {
        return [...alarmsMap.values()].map((a) => ({ ...a }));
      },
      async clearAll() {
        alarmsMap.clear();
        return true;
      }
    },
    scripting: {
      async executeScript(injection) {
        calls.executeScript.push(injection);
        const tabId = injection?.target?.tabId;
        if (tabId !== undefined) {
          injectedTabs.add(tabId);
        }
        return [{ result: undefined }];
      }
    },
    debugger: {
      onDetach: {
        addListener: onDetach.addListener.bind(onDetach),
        removeListener: onDetach.removeListener.bind(onDetach),
        hasListener: onDetach.hasListener.bind(onDetach),
        _emit(source, reason = 'target_closed') {
          if (source?.tabId !== undefined) {
            attachedTabs.delete(source.tabId);
            extraTargets.delete(source.tabId);
          }
          onDetach._emit(source, reason);
        }
      },
      async attach(target, requiredVersion) {
        const tabId = target?.tabId;
        if (attachedTabs.has(tabId)) {
          throw new Error(`Another debugger is already attached to the tab with id: ${tabId}`);
        }
        attachedTabs.set(tabId, { tabId, version: requiredVersion });
        calls.debuggerAttach.push({ target: { ...target }, requiredVersion });
      },
      async detach(target) {
        const tabId = target?.tabId;
        const wasAttached = attachedTabs.has(tabId) || extraTargets.has(tabId);
        if (!wasAttached) {
          throw new Error(`Debugger is not attached to the tab with id: ${tabId}`);
        }
        attachedTabs.delete(tabId);
        extraTargets.delete(tabId);
        calls.debuggerDetach.push({ target: { ...target } });
      },
      async sendCommand(target, method, commandParams = {}) {
        const tabId = target?.tabId;
        if (!attachedTabs.has(tabId)) {
          throw new Error(`Debugger is not attached to the tab with id: ${tabId}`);
        }
        const entry = { tabId, method, params: structuredClone(commandParams) };
        calls.debuggerCommands.push(entry);
        if (onDebuggerCommand) {
          return await onDebuggerCommand(entry);
        }
        return {};
      },
      async getTargets() {
        const targets = [];
        for (const [tabId] of attachedTabs.entries()) {
          const tab = tabsMap.get(tabId);
          targets.push({
            id: `target-${tabId}`,
            type: 'page',
            tabId,
            attached: true,
            url: tab?.url ?? 'https://example.com'
          });
        }
        for (const [tabId, target] of extraTargets.entries()) {
          if (!attachedTabs.has(tabId)) {
            targets.push({ id: `orphan-${tabId}`, ...target });
          }
        }
        return targets;
      }
    },
    runtime: {
      lastError: null,
      onMessage,
      onConnect,
      onInstalled,
      onStartup,
      getURL(p) {
        return `chrome-extension://test-ext/${String(p).replace(/^\/+/, '')}`;
      },
      async sendMessage(message) {
        let response;
        for (const fn of [...onMessage._emitAsync(message, {}, (res) => {
          response = res;
        })]) {
          await fn;
        }
        return response;
      }
    }
  };

  return chromeApi;
}

export function createMockFetch(handlerOrQueue) {
  const calls = [];
  const queue = Array.isArray(handlerOrQueue) ? [...handlerOrQueue] : null;

  async function fetchMock(url, options = {}) {
    let bodyJson = null;
    if (typeof options.body === 'string') {
      try {
        bodyJson = JSON.parse(options.body);
      } catch {
        bodyJson = null;
      }
    }
    const callRecord = {
      url: String(url),
      method: options.method ?? 'GET',
      headers: options.headers ? { ...options.headers } : {},
      body: options.body ?? null,
      bodyJson
    };
    calls.push(callRecord);

    if (options.signal?.aborted) {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    }

    let spec;
    if (typeof handlerOrQueue === 'function') {
      spec = await handlerOrQueue(callRecord, calls.length - 1);
    } else if (queue) {
      spec = queue.shift();
      if (!spec) {
        throw new Error(`Mock fetch queue exhausted on call #${calls.length} (${url})`);
      }
    }

    if (spec instanceof Error) {
      throw spec;
    }

    const status = spec?.status ?? 200;
    const headersObj = {};
    for (const [k, v] of Object.entries(spec?.headers ?? {})) {
      headersObj[k.toLowerCase()] = String(v);
    }
    const rawBody =
      typeof spec?.body === 'string' ? spec.body : JSON.stringify(spec?.body ?? {});

    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: spec?.statusText ?? (status === 200 ? 'OK' : 'Error'),
      headers: {
        get(name) {
          return headersObj[String(name).toLowerCase()] ?? null;
        }
      },
      async text() {
        return rawBody;
      },
      async json() {
        return JSON.parse(rawBody);
      }
    };
  }

  fetchMock.calls = calls;
  return fetchMock;
}

class MockStyleMap {
  constructor() {
    this._props = new Map();
    this.cssText = '';
  }
  setProperty(name, value) {
    this._props.set(name, String(value));
  }
  getPropertyValue(name) {
    return this._props.get(name) ?? '';
  }
  removeProperty(name) {
    this._props.delete(name);
  }
}

export class MockElement {
  constructor({
    tagName = 'DIV',
    id = '',
    className = '',
    attributes = {},
    text = '',
    value = '',
    type = '',
    role = '',
    placeholder = '',
    ariaLabel = '',
    href = '',
    disabled = false,
    contentEditable = 'inherit',
    rect = { left: 10, top: 10, width: 100, height: 32 },
    computedStyle = {}
  } = {}) {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.className = className;
    this._attrs = new Map(Object.entries(attributes));
    if (id) this._attrs.set('id', id);
    if (type) this._attrs.set('type', type);
    if (role) this._attrs.set('role', role);
    if (placeholder) this._attrs.set('placeholder', placeholder);
    if (ariaLabel) this._attrs.set('aria-label', ariaLabel);
    if (href) this._attrs.set('href', href);
    if (contentEditable === 'true' || contentEditable === true) {
      this._attrs.set('contenteditable', 'true');
    }
    if (disabled) this._attrs.set('disabled', '');

    this.textContent = text;
    this.innerText = text;
    this.value = value;
    this.type = type;
    this.placeholder = placeholder;
    this.href = href;
    this.disabled = Boolean(disabled);
    this.contentEditable = String(contentEditable);
    this.children = [];
    this.childNodes = this.children;
    this.parentElement = null;
    this.parentNode = null;
    this.shadowRoot = null;
    this.style = new MockStyleMap();
    this.isConnected = true;
    this._innerHTML = '';

    const left = rect.left ?? rect.x ?? 0;
    const top = rect.top ?? rect.y ?? 0;
    const width = rect.width ?? rect.w ?? 0;
    const height = rect.height ?? rect.h ?? 0;
    this._rect = {
      left,
      top,
      right: rect.right ?? left + width,
      bottom: rect.bottom ?? top + height,
      width,
      height,
      x: left,
      y: top
    };

    this._computedStyle = {
      display: 'block',
      visibility: 'visible',
      opacity: '1',
      pointerEvents: 'auto',
      ...computedStyle
    };
  }

  get innerHTML() {
    return this._innerHTML;
  }

  set innerHTML(val) {
    this._innerHTML = String(val);
    if (val === '') {
      this.children.length = 0;
    }
  }

  appendChild(child) {
    if (child.parentElement) {
      child.parentElement.removeChild(child);
    }
    child.parentElement = this;
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentElement = null;
      child.parentNode = null;
    }
    return child;
  }

  replaceChildren(...nodes) {
    for (const c of [...this.children]) {
      this.removeChild(c);
    }
    for (const n of nodes) {
      this.appendChild(n);
    }
  }

  remove() {
    if (this.parentElement) {
      this.parentElement.removeChild(this);
    }
  }

  setAttribute(name, value) {
    const key = String(name).toLowerCase();
    const str = String(value);
    this._attrs.set(key, str);
    if (key === 'id') this.id = str;
    if (key === 'class') this.className = str;
    if (key === 'type') this.type = str;
    if (key === 'href') this.href = str;
    if (key === 'placeholder') this.placeholder = str;
    if (key === 'contenteditable') this.contentEditable = str;
    if (key === 'disabled') this.disabled = true;
  }

  getAttribute(name) {
    const key = String(name).toLowerCase();
    return this._attrs.has(key) ? this._attrs.get(key) : null;
  }

  hasAttribute(name) {
    return this._attrs.has(String(name).toLowerCase());
  }

  removeAttribute(name) {
    const key = String(name).toLowerCase();
    this._attrs.delete(key);
    if (key === 'disabled') this.disabled = false;
  }

  getBoundingClientRect() {
    return { ...this._rect };
  }

  attachShadow({ mode = 'open' } = {}) {
    const root = new MockShadowRoot(this, mode);
    this.shadowRoot = root;
    return root;
  }

  contains(other) {
    if (!other) return false;
    if (other === this) return true;
    for (const child of this.children) {
      if (child.contains(other)) return true;
    }
    return false;
  }

  matches(selector) {
    return matchesSingleSelector(this, selector);
  }

  closest(selector) {
    let cur = this;
    while (cur) {
      if (cur instanceof MockElement && cur.matches(selector)) return cur;
      cur = cur.parentElement || cur.host || null;
    }
    return null;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector) {
    const results = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (matchesSelectorList(child, selector)) {
          results.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return results;
  }
}

class MockShadowRoot extends MockElement {
  constructor(host, mode) {
    super({ tagName: '#SHADOW-ROOT' });
    this.host = host;
    this.mode = mode;
    this.adoptedStyleSheets = [];
  }
}

function matchesSingleSelector(el, sel) {
  const s = sel.trim();
  if (!s) return false;
  if (s.startsWith('#')) {
    return el.id === s.slice(1);
  }
  if (s.startsWith('.')) {
    return el.className.split(/\s+/).includes(s.slice(1));
  }
  const attrOnly = s.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
  if (attrOnly) {
    const [, attr, expected] = attrOnly;
    if (!el.hasAttribute(attr)) return false;
    return expected === undefined ? true : el.getAttribute(attr) === expected;
  }
  const tagAttr = s.match(/^([a-zA-Z0-9_-]+)\[([^=\]]+)(?:="([^"]*)")?\]$/);
  if (tagAttr) {
    const [, tag, attr, expected] = tagAttr;
    if (el.tagName.toLowerCase() !== tag.toLowerCase()) return false;
    if (!el.hasAttribute(attr)) return false;
    return expected === undefined ? true : el.getAttribute(attr) === expected;
  }
  return el.tagName.toLowerCase() === s.toLowerCase();
}

function matchesSelectorList(el, selectorList) {
  const parts = String(selectorList)
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.some((part) => matchesSingleSelector(el, part));
}

export function createMockDom({
  url = 'https://example.com/page',
  title = 'Mock Page',
  viewport = { width: 1280, height: 720 },
  scrollY = 0,
  scrollHeight = 1440,
  elements = []
} = {}) {
  const documentElement = new MockElement({
    tagName: 'HTML',
    rect: { left: 0, top: 0, width: viewport.width, height: scrollHeight }
  });
  documentElement.scrollHeight = scrollHeight;
  documentElement.clientHeight = viewport.height;
  documentElement.clientWidth = viewport.width;

  const head = new MockElement({ tagName: 'HEAD' });
  const body = new MockElement({
    tagName: 'BODY',
    rect: { left: 0, top: 0, width: viewport.width, height: scrollHeight }
  });
  body.scrollHeight = scrollHeight;
  documentElement.appendChild(head);
  documentElement.appendChild(body);

  for (const el of elements) {
    const node = el instanceof MockElement ? el : new MockElement(el);
    body.appendChild(node);
  }

  class MockCSSStyleSheet {
    constructor() {
      this.cssText = '';
    }
    replaceSync(text) {
      this.cssText = String(text);
    }
  }

  const parsedUrl = new URL(url);

  const documentMock = {
    title,
    documentElement,
    head,
    body,
    scrollingElement: {
      scrollHeight,
      scrollTop: scrollY
    },
    createElement(tag) {
      return new MockElement({ tagName: tag });
    },
    getElementById(id) {
      const search = (node) => {
        if (node.id === id) return node;
        for (const child of node.children) {
          const found = search(child);
          if (found) return found;
        }
        return null;
      };
      return search(documentElement);
    },
    querySelector(selector) {
      return documentElement.querySelector(selector);
    },
    querySelectorAll(selector) {
      return documentElement.querySelectorAll(selector);
    }
  };

  const windowMock = {
    innerWidth: viewport.width,
    innerHeight: viewport.height,
    scrollY,
    pageYOffset: scrollY,
    location: {
      href: url,
      pathname: parsedUrl.pathname,
      origin: parsedUrl.origin,
      hostname: parsedUrl.hostname
    },
    getComputedStyle(el) {
      return el?._computedStyle ?? {
        display: 'block',
        visibility: 'visible',
        opacity: '1',
        pointerEvents: 'auto'
      };
    },
    CSSStyleSheet: MockCSSStyleSheet
  };

  return {
    window: windowMock,
    document: documentMock,
    CSSStyleSheet: MockCSSStyleSheet
  };
}
