(function (globalScope) {
  'use strict';

  const guardTarget =
    typeof window !== 'undefined' && window
      ? window
      : globalScope.window || globalScope;
  if (guardTarget.__kursorInjected) return;
  guardTarget.__kursorInjected = true;

  const SELECTOR =
    'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [contenteditable="true"], summary';
  const HOST_ID = 'kursor-vision-root';
  const LEGACY_HOST_ID = 'swarm-vision-root';
  const LAYER_ATTR = 'data-swarm-overlay-layer';
  const STYLE_ATTR = 'data-swarm-style';
  const DEFAULT_MAX_ELEMENTS = 75;
  const DEFAULT_SCAN_PAGE_TEXT_CHARS = 3500;
  const DEFAULT_EXTRACT_TEXT_CHARS = 6000;
  const CURSOR_IDLE_MS = 15000;
  const CURSOR_COMPLETE_PULSE_MS = 220;
  const CURSOR_FADE_MS = 260;
  const RIPPLE_DURATION_MS = 560;

  const DEFAULT_AGENT_COLORS = {
    commander: '#0284C7',
    'worker-1': '#10B981',
    'worker-2': '#F59E0B',
    'worker-3': '#8B5CF6',
    'worker-4': '#EC4899',
    'worker-5': '#0EA5E9'
  };

  function getCaveatFontUrl() {
    try {
      if (
        typeof chrome !== 'undefined' &&
        chrome &&
        chrome.runtime &&
        typeof chrome.runtime.getURL === 'function'
      ) {
        return chrome.runtime.getURL('fonts/caveat-600.woff2');
      }
    } catch (_err) {
      // Extension runtime URL helper unavailable in isolated test contexts.
    }
    return '';
  }

  function buildOverlayCss() {
    const fontUrl = getCaveatFontUrl();
    const fontFaceBlock = fontUrl
      ? `
    @font-face {
      font-family: 'Caveat';
      font-style: normal;
      font-weight: 600;
      font-display: swap;
      src: url('${fontUrl}') format('woff2');
    }
`
      : '';

    return `${fontFaceBlock}
    :host {
      all: initial;
      position: fixed !important;
      inset: 0 !important;
      width: 100vw !important;
      height: 100vh !important;
      pointer-events: none !important;
      z-index: 2147483647 !important;
      display: block !important;
      visibility: visible !important;
      opacity: 1 !important;
      font-family: 'JetBrains Mono', ui-monospace, 'SFMono-Regular', 'Cascadia Code', Consolas, monospace;
    }

    [${LAYER_ATTR}] {
      position: fixed;
      inset: 0;
      width: 100vw;
      height: 100vh;
      pointer-events: none;
      overflow: hidden;
    }

    .swarm-som-badge {
      position: fixed;
      box-sizing: border-box;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 17px;
      height: 17px;
      padding: 0 5px;
      border-radius: 5px;
      background: rgba(2, 132, 199, 0.78);
      backdrop-filter: blur(4px);
      color: #FFFFFF;
      border: 1px solid rgba(255, 255, 255, 0.28);
      box-shadow: 0 2px 6px rgba(15, 23, 42, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.22);
      font-family: 'JetBrains Mono', ui-monospace, 'SFMono-Regular', 'Cascadia Code', Consolas, monospace;
      font-size: 10.5px;
      font-weight: 700;
      line-height: 1;
      letter-spacing: -0.02em;
      opacity: 0.92;
      pointer-events: none;
      user-select: none;
      z-index: 10;
    }

    .swarm-target-ring {
      position: fixed;
      box-sizing: border-box;
      border: 2px solid var(--swarm-ring-color, #10B981);
      border-radius: 7px;
      background: rgba(16, 185, 129, 0.10);
      background: color-mix(in srgb, var(--swarm-ring-color, #10B981) 12%, transparent);
      box-shadow: 0 0 0 2px rgba(15, 23, 42, 0.08), 0 0 16px color-mix(in srgb, var(--swarm-ring-color, #10B981) 42%, transparent);
      pointer-events: none;
      z-index: 20;
      animation: swarm-ring-pulse 1.2s ease-in-out infinite;
    }

    .swarm-click-ripple {
      position: fixed;
      box-sizing: border-box;
      width: 36px;
      height: 36px;
      margin-left: -18px;
      margin-top: -18px;
      border-radius: 50%;
      border: 2px solid var(--swarm-ripple-color, #10B981);
      background: rgba(16, 185, 129, 0.18);
      background: color-mix(in srgb, var(--swarm-ripple-color, #10B981) 20%, transparent);
      pointer-events: none;
      z-index: 35;
      transform: scale(0.25);
      opacity: 0.85;
      animation: swarm-click-ripple 520ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }

    .swarm-agent-cursor {
      position: fixed;
      left: 0;
      top: 0;
      width: 0;
      height: 0;
      pointer-events: none;
      z-index: 40;
      opacity: 1;
      will-change: transform, opacity, scale;
      transition: transform 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 240ms ease;
    }

    .swarm-agent-cursor.is-completing {
      animation: swarm-cursor-complete 220ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }

    .swarm-agent-cursor.is-completing .swarm-cursor-pill {
      box-shadow: 0 0 0 4px rgba(16, 185, 129, 0.28), 0 6px 18px rgba(15, 23, 42, 0.26);
    }

    .swarm-agent-cursor.is-fading {
      opacity: 0;
    }

    .swarm-cursor-svg {
      position: absolute;
      left: -2px;
      top: -2px;
      width: 24px;
      height: 24px;
      overflow: visible;
      filter: drop-shadow(0 2px 5px rgba(15, 23, 42, 0.38));
      pointer-events: none;
    }

    .swarm-cursor-pill,
    .swarm-action-pill {
      position: absolute;
      left: 16px;
      top: 15px;
      box-sizing: border-box;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      max-width: 260px;
      padding: 3px 12px 4px 10px;
      border-radius: 999px;
      background: #10B981;
      color: #FFFFFF;
      border: 1.5px solid rgba(255, 255, 255, 0.9);
      box-shadow: 0 4px 14px rgba(15, 23, 42, 0.24), 0 1px 3px rgba(15, 23, 42, 0.16);
      font-family: 'Caveat', cursive, sans-serif;
      font-weight: 600;
      font-size: 16px;
      line-height: 1.15;
      letter-spacing: 0.01em;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      pointer-events: none;
      user-select: none;
      z-index: 41;
    }

    .swarm-agent-cursor.is-flipped-x .swarm-cursor-pill {
      left: auto;
      right: 6px;
    }

    .swarm-agent-cursor.is-flipped-y .swarm-cursor-pill {
      top: -30px;
    }

    .swarm-action-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: currentColor;
      opacity: 0.85;
      flex: 0 0 auto;
    }

    .swarm-cursor-pill-text {
      overflow: hidden;
      text-overflow: ellipsis;
    }

    @keyframes swarm-ring-pulse {
      0% {
        box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.08), 0 0 10px color-mix(in srgb, var(--swarm-ring-color, #10B981) 35%, transparent);
      }
      50% {
        box-shadow: 0 0 0 4px color-mix(in srgb, var(--swarm-ring-color, #10B981) 20%, transparent), 0 0 22px color-mix(in srgb, var(--swarm-ring-color, #10B981) 60%, transparent);
      }
      100% {
        box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.08), 0 0 10px color-mix(in srgb, var(--swarm-ring-color, #10B981) 35%, transparent);
      }
    }

    @keyframes swarm-click-ripple {
      0% {
        transform: scale(0.25);
        opacity: 0.85;
      }
      100% {
        transform: scale(1.75);
        opacity: 0;
      }
    }

    @keyframes swarm-cursor-complete {
      0% {
        scale: 1;
        opacity: 1;
      }
      55% {
        scale: 1.16;
        opacity: 1;
      }
      100% {
        scale: 0.96;
        opacity: 0.92;
      }
    }
  `;
  }

  const elementRegistry = new Map();
  const activeCursors = new Map();
  const rippleTimers = new Set();
  const dismissedConsentButtons = typeof WeakSet === 'function' ? new WeakSet() : new Set();

  function getWin() {
    return globalScope.window || globalScope;
  }

  function getDoc() {
    const win = getWin();
    return globalScope.document || (win && win.document) || null;
  }

  function unrefTimer(timer) {
    if (timer && typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  function addClass(el, className) {
    if (!el || !className) return;
    if (el.classList && typeof el.classList.add === 'function') {
      el.classList.add(className);
      return;
    }
    const parts = String(el.className || '').split(/\s+/).filter(Boolean);
    if (!parts.includes(className)) {
      parts.push(className);
      el.className = parts.join(' ');
    }
  }

  function removeClass(el, className) {
    if (!el || !className) return;
    if (el.classList && typeof el.classList.remove === 'function') {
      el.classList.remove(className);
      return;
    }
    const parts = String(el.className || '').split(/\s+/).filter(Boolean);
    el.className = parts.filter((c) => c !== className).join(' ');
  }

  function removeNode(node) {
    if (!node) return;
    if (typeof node.remove === 'function') {
      node.remove();
      return;
    }
    if (node.parentNode && typeof node.parentNode.removeChild === 'function') {
      node.parentNode.removeChild(node);
    }
  }

  function getViewportSize() {
    const doc = getDoc();
    const win = getWin();
    const docEl = doc && doc.documentElement ? doc.documentElement : null;
    const scrollEl = doc && doc.scrollingElement ? doc.scrollingElement : null;
    const vw = Number(
      globalScope.innerWidth ||
        (win && win.innerWidth) ||
        (docEl && docEl.clientWidth) ||
        (scrollEl && scrollEl.clientWidth) ||
        1280
    );
    const vh = Number(
      globalScope.innerHeight ||
        (win && win.innerHeight) ||
        (docEl && docEl.clientHeight) ||
        (scrollEl && scrollEl.clientHeight) ||
        800
    );
    return {
      width: vw > 0 ? vw : 1280,
      height: vh > 0 ? vh : 800
    };
  }

  function setImportantStyle(style, cssProp, value, jsProp) {
    if (!style) return;
    if (jsProp) {
      style[jsProp] = value;
    }
    if (typeof style.setProperty === 'function') {
      style.setProperty(cssProp, value, 'important');
    }
  }

  function applyHostStyles(host) {
    if (!host || !host.style) return;
    const s = host.style;
    setImportantStyle(s, 'position', 'fixed', 'position');
    setImportantStyle(s, 'inset', '0', 'inset');
    setImportantStyle(s, 'top', '0', 'top');
    setImportantStyle(s, 'left', '0', 'left');
    setImportantStyle(s, 'width', '100vw', 'width');
    setImportantStyle(s, 'height', '100vh', 'height');
    setImportantStyle(s, 'pointer-events', 'none', 'pointerEvents');
    setImportantStyle(s, 'z-index', '2147483647', 'zIndex');
    setImportantStyle(s, 'display', 'block', 'display');
    setImportantStyle(s, 'visibility', 'visible', 'visibility');
    setImportantStyle(s, 'opacity', '1', 'opacity');
    setImportantStyle(s, 'margin', '0', 'margin');
    setImportantStyle(s, 'padding', '0', 'padding');
    setImportantStyle(s, 'border', '0', 'border');
    setImportantStyle(s, 'background', 'transparent', 'background');
    setImportantStyle(s, 'transform', 'none', 'transform');
  }

  function attachOverlayStyles(doc, shadowRoot) {
    if (!shadowRoot) return;
    if (shadowRoot.__swarmStylesAttached) return;

    const cssText = buildOverlayCss();
    let applied = false;
    if (
      typeof globalScope.CSSStyleSheet === 'function' &&
      typeof globalScope.CSSStyleSheet.prototype.replaceSync === 'function' &&
      'adoptedStyleSheets' in shadowRoot
    ) {
      try {
        const sheet = new globalScope.CSSStyleSheet();
        sheet.replaceSync(cssText);
        shadowRoot.adoptedStyleSheets = [sheet];
        applied = true;
      } catch (_err) {
        applied = false;
      }
    }

    if (!applied && doc && typeof doc.createElement === 'function') {
      const hasStyle =
        typeof shadowRoot.querySelector === 'function' &&
        shadowRoot.querySelector(`style[${STYLE_ATTR}]`);
      if (!hasStyle) {
        const styleEl = doc.createElement('style');
        if (typeof styleEl.setAttribute === 'function') {
          styleEl.setAttribute(STYLE_ATTR, 'true');
        }
        styleEl.textContent = cssText;
        shadowRoot.appendChild(styleEl);
      }
    }

    shadowRoot.__swarmStylesAttached = true;
  }

  function ensureOverlayLayer() {
    const doc = getDoc();
    if (!doc) return null;

    const mountTarget = doc.documentElement || doc.body;
    let host = typeof doc.getElementById === 'function' ? doc.getElementById(HOST_ID) : null;
    if (!host && typeof doc.createElement === 'function') {
      host = doc.createElement('div');
      host.id = HOST_ID;
      applyHostStyles(host);
      if (mountTarget && typeof mountTarget.appendChild === 'function') {
        mountTarget.appendChild(host);
      }
    } else if (host) {
      applyHostStyles(host);
      if (
        doc.documentElement &&
        host.parentNode !== doc.documentElement &&
        typeof doc.documentElement.appendChild === 'function'
      ) {
        doc.documentElement.appendChild(host);
      }
    }

    if (!host) return null;

    let shadowRoot = host.shadowRoot || host.__swarmShadowRoot || null;
    if (!shadowRoot && typeof host.attachShadow === 'function') {
      shadowRoot = host.attachShadow({ mode: 'open' });
      host.__swarmShadowRoot = shadowRoot;
    }

    if (!shadowRoot) return null;

    attachOverlayStyles(doc, shadowRoot);

    let layer =
      shadowRoot.__swarmOverlayLayer ||
      (typeof shadowRoot.querySelector === 'function'
        ? shadowRoot.querySelector(`[${LAYER_ATTR}]`)
        : null);

    if (!layer && typeof doc.createElement === 'function') {
      layer = doc.createElement('div');
      if (typeof layer.setAttribute === 'function') {
        layer.setAttribute(LAYER_ATTR, 'true');
      }
      shadowRoot.appendChild(layer);
    }

    if (layer) {
      shadowRoot.__swarmOverlayLayer = layer;
    }

    return { host, shadowRoot, layer };
  }

  function clearChildren(node) {
    if (!node) return;
    if (Array.isArray(node.children)) {
      while (node.firstChild && typeof node.removeChild === 'function') {
        node.removeChild(node.firstChild);
      }
    }
    if (typeof node.replaceChildren === 'function') {
      node.replaceChildren();
      return;
    }
    while (node.firstChild && typeof node.removeChild === 'function') {
      node.removeChild(node.firstChild);
    }
    if ('innerHTML' in node) {
      node.innerHTML = '';
    }
  }

  function removeElementsByAttr(layer, attrName, expectedValue) {
    if (!layer) return;
    const selector =
      expectedValue !== undefined
        ? `[${attrName}="${String(expectedValue)}"]`
        : `[${attrName}]`;
    if (typeof layer.querySelectorAll === 'function') {
      const matches = layer.querySelectorAll(selector);
      for (let i = 0; i < matches.length; i += 1) {
        const node = matches[i];
        if (typeof node.remove === 'function') {
          node.remove();
        } else if (typeof layer.removeChild === 'function') {
          layer.removeChild(node);
        }
      }
      return;
    }
    if (Array.isArray(layer.childNodes)) {
      for (let i = layer.childNodes.length - 1; i >= 0; i -= 1) {
        const child = layer.childNodes[i];
        const attrVal =
          child &&
          (typeof child.getAttribute === 'function'
            ? child.getAttribute(attrName)
            : child.attributes && child.attributes[attrName]);
        const matchesAttr =
          expectedValue !== undefined ? attrVal === String(expectedValue) : attrVal != null;
        if (matchesAttr && typeof layer.removeChild === 'function') {
          layer.removeChild(child);
        }
      }
    }
  }

  function clearCursorTimers(entry) {
    if (!entry) return;
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
    if (entry.completeTimer) {
      clearTimeout(entry.completeTimer);
      entry.completeTimer = null;
    }
    if (entry.fadeTimer) {
      clearTimeout(entry.fadeTimer);
      entry.fadeTimer = null;
    }
  }

  function removeCursorImmediate(agentId) {
    const entry = activeCursors.get(agentId);
    if (!entry) return;
    clearCursorTimers(entry);
    removeNode(entry.el);
    activeCursors.delete(agentId);
  }

  function fadeOutCursor(agentId) {
    const entry = activeCursors.get(agentId);
    if (!entry) return;
    clearCursorTimers(entry);
    removeClass(entry.el, 'is-completing');
    addClass(entry.el, 'is-fading');
    entry.fadeTimer = setTimeout(() => {
      entry.fadeTimer = null;
      if (activeCursors.get(agentId) === entry) {
        removeNode(entry.el);
        activeCursors.delete(agentId);
      }
    }, CURSOR_FADE_MS);
    unrefTimer(entry.fadeTimer);
  }

  function completeAndFadeOutCursor(agentId) {
    const entry = activeCursors.get(agentId);
    if (!entry) return;
    clearCursorTimers(entry);
    removeClass(entry.el, 'is-fading');
    addClass(entry.el, 'is-completing');
    entry.completeTimer = setTimeout(() => {
      entry.completeTimer = null;
      if (activeCursors.get(agentId) === entry) {
        removeClass(entry.el, 'is-completing');
        fadeOutCursor(agentId);
      }
    }, CURSOR_COMPLETE_PULSE_MS);
    unrefTimer(entry.completeTimer);
  }

  function scheduleCursorIdleFade(entry) {
    if (!entry) return;
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
    entry.idleTimer = setTimeout(() => {
      entry.idleTimer = null;
      if (activeCursors.get(entry.agentId) === entry) {
        fadeOutCursor(entry.agentId);
      }
    }, CURSOR_IDLE_MS);
    unrefTimer(entry.idleTimer);
  }

  function clearAllTimers() {
    for (const entry of activeCursors.values()) {
      clearCursorTimers(entry);
    }
    for (const timer of rippleTimers) {
      clearTimeout(timer);
    }
    rippleTimers.clear();
  }

  function clearScanArtifacts(layer) {
    elementRegistry.clear();
    if (layer) {
      removeElementsByAttr(layer, 'data-swarm-badge');
      removeElementsByAttr(layer, 'data-swarm-target');
      removeElementsByAttr(layer, 'data-swarm-ripple');
    }
    for (const timer of rippleTimers) {
      clearTimeout(timer);
    }
    rippleTimers.clear();
  }

  function clearOverlay(payload) {
    const opts = payload && typeof payload === 'object' ? payload : {};
    const targetAgentId =
      opts.agentId !== undefined && opts.agentId !== null && String(opts.agentId).trim() !== ''
        ? normalizeText(opts.agentId, 32)
        : '';

    const overlay = ensureOverlayLayer();
    const layer = overlay ? overlay.layer : null;

    if (targetAgentId) {
      if (layer) {
        removeElementsByAttr(layer, 'data-swarm-target-agent', targetAgentId);
      }
      if (opts.fadeOut === false) {
        removeCursorImmediate(targetAgentId);
      } else if (activeCursors.has(targetAgentId)) {
        completeAndFadeOutCursor(targetAgentId);
      }
      return { ok: true, agentId: targetAgentId };
    }

    if (opts.fadeOut === true && activeCursors.size > 0) {
      elementRegistry.clear();
      if (layer) {
        removeElementsByAttr(layer, 'data-swarm-badge');
        removeElementsByAttr(layer, 'data-swarm-target');
        removeElementsByAttr(layer, 'data-swarm-ripple');
      }
      for (const timer of rippleTimers) {
        clearTimeout(timer);
      }
      rippleTimers.clear();
      for (const agentId of Array.from(activeCursors.keys())) {
        completeAndFadeOutCursor(agentId);
      }
      return { ok: true, fadeOut: true, completing: true };
    }

    elementRegistry.clear();
    clearAllTimers();
    activeCursors.clear();
    if (layer) {
      clearChildren(layer);
    }
    return { ok: true };
  }

  function isInsideOverlayHost(el, host) {
    if (!el) return false;
    if (el === host || el.id === HOST_ID || el.id === LEGACY_HOST_ID) return true;
    if (typeof el.closest === 'function') {
      try {
        if (el.closest(`#${HOST_ID}`) || el.closest(`#${LEGACY_HOST_ID}`)) return true;
      } catch (_err) {
        // Ignore selector errors on non-standard mock nodes.
      }
    }
    if (host && typeof host.contains === 'function') {
      try {
        if (host.contains(el)) return true;
      } catch (_err) {
        // Ignore non-Node mock containment checks.
      }
    }
    if (host && host.shadowRoot && typeof host.shadowRoot.contains === 'function') {
      try {
        if (host.shadowRoot.contains(el)) return true;
      } catch (_err) {
        // Ignore non-Node mock containment checks.
      }
    }
    let cursor = el.parentNode || null;
    while (cursor) {
      if (
        cursor === host ||
        cursor.id === HOST_ID ||
        cursor.id === LEGACY_HOST_ID ||
        (host && cursor === host.shadowRoot)
      ) {
        return true;
      }
      cursor = cursor.parentNode || cursor.host || null;
    }
    return false;
  }

  function normalizeText(value, maxLen) {
    const clean = String(value == null ? '' : value)
      .replace(/\s+/g, ' ')
      .trim();
    return maxLen > 0 ? clean.slice(0, maxLen) : clean;
  }

  function getAttr(el, name) {
    if (!el) return '';
    if (typeof el.getAttribute === 'function') {
      const val = el.getAttribute(name);
      return val == null ? '' : String(val);
    }
    if (el.attributes && el.attributes[name] != null) {
      return String(el.attributes[name]);
    }
    return '';
  }

  function readElementRect(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return null;
    const raw = el.getBoundingClientRect();
    if (!raw) return null;

    const left = Number(raw.left !== undefined ? raw.left : raw.x);
    const top = Number(raw.top !== undefined ? raw.top : raw.y);
    const width = Number(
      raw.width !== undefined ? raw.width : Number(raw.right) - Number(left)
    );
    const height = Number(
      raw.height !== undefined ? raw.height : Number(raw.bottom) - Number(top)
    );
    const right = Number(raw.right !== undefined ? raw.right : left + width);
    const bottom = Number(raw.bottom !== undefined ? raw.bottom : top + height);

    if (
      !Number.isFinite(left) ||
      !Number.isFinite(top) ||
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      !Number.isFinite(right) ||
      !Number.isFinite(bottom)
    ) {
      return null;
    }

    return { left, top, right, bottom, width, height };
  }

  function getClassNameString(el) {
    if (!el) return '';
    if (typeof el.className === 'string') return el.className;
    if (el.className && typeof el.className.baseVal === 'string') return el.className.baseVal;
    return getAttr(el, 'class');
  }

  function getElementStyle(el) {
    if (!el) return null;
    const win = getWin();
    const getStyleFn =
      typeof globalScope.getComputedStyle === 'function'
        ? globalScope.getComputedStyle
        : win && typeof win.getComputedStyle === 'function'
          ? win.getComputedStyle.bind(win)
          : null;
    return getStyleFn ? getStyleFn(el) : el.style || null;
  }

  function isStyleHidden(style) {
    if (!style) return false;
    if (style.display === 'none') return true;
    if (style.visibility === 'hidden' || style.visibility === 'collapse') return true;
    if (style.opacity !== undefined && style.opacity !== '' && Number(style.opacity) === 0) {
      return true;
    }
    return false;
  }

  function isElementVisible(el, rect, vw, vh) {
    if (!rect) return false;
    if (rect.width < 4 || rect.height < 4) return false;
    if (rect.bottom <= 0 || rect.top >= vh || rect.right <= 0 || rect.left >= vw) {
      return false;
    }

    if (isStyleHidden(getElementStyle(el))) {
      return false;
    }

    let ancestor = el.parentElement || el.parentNode || null;
    let depth = 0;
    while (ancestor && depth < 32) {
      const aTag = String(ancestor.tagName || '').toLowerCase();
      if (!aTag || aTag === '#document' || aTag === '#shadow-root') break;
      if (isStyleHidden(getElementStyle(ancestor))) {
        return false;
      }
      if (aTag === 'body' || aTag === 'html') break;
      ancestor = ancestor.parentElement || ancestor.parentNode || null;
      depth += 1;
    }

    return true;
  }

  function extractValuePreview(el, tag, inputType) {
    if (tag === 'input' && inputType === 'password') {
      const rawPwd =
        el.value !== undefined && el.value !== null
          ? String(el.value)
          : getAttr(el, 'value');
      return rawPwd.length > 0 ? '***' : '';
    }

    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      const rawVal =
        el.value !== undefined && el.value !== null
          ? String(el.value)
          : getAttr(el, 'value');
      return normalizeText(rawVal, 60);
    }

    if (el.isContentEditable || getAttr(el, 'contenteditable') === 'true') {
      return normalizeText(el.innerText !== undefined ? el.innerText : el.textContent, 60);
    }

    return '';
  }

  function extractVisibleText(el, tag, inputType) {
    if (tag === 'input') {
      if (inputType === 'button' || inputType === 'submit' || inputType === 'reset') {
        const btnVal =
          el.value !== undefined && el.value !== null
            ? String(el.value)
            : getAttr(el, 'value');
        return normalizeText(btnVal, 80);
      }
      return '';
    }

    const rawText = el.innerText !== undefined ? el.innerText : el.textContent;
    return normalizeText(rawText, 80);
  }

  function renderBadge(doc, layer, id, rect, vw, vh) {
    if (!doc || !layer || typeof doc.createElement !== 'function') return;
    const badge = doc.createElement('div');
    badge.className = 'swarm-som-badge';
    if (typeof badge.setAttribute === 'function') {
      badge.setAttribute('data-swarm-badge', String(id));
    }
    badge.textContent = String(id);
    if (badge.style) {
      const badgeLeft = Math.max(0, Math.min(Math.max(0, vw - 26), Math.round(rect.x)));
      const badgeTop = Math.max(0, Math.min(Math.max(0, vh - 20), Math.round(rect.y)));
      badge.style.left = `${badgeLeft}px`;
      badge.style.top = `${badgeTop}px`;
    }
    if (typeof layer.appendChild === 'function') {
      layer.appendChild(badge);
    }
  }

  function computeDomHash(url, elements) {
    let urlPathname = '';
    if (url) {
      if (typeof URL === 'function') {
        try {
          urlPathname = new URL(String(url), 'https://localhost').pathname || '/';
        } catch (_err) {
          urlPathname =
            String(url)
              .replace(/^[a-zA-Z][a-zA-Z\d+.-]*:\/\/[^/?#]*/, '')
              .split(/[?#]/)[0] || '/';
        }
      } else {
        urlPathname =
          String(url)
            .replace(/^[a-zA-Z][a-zA-Z\d+.-]*:\/\/[^/?#]*/, '')
            .split(/[?#]/)[0] || '/';
      }
    }

    const list = Array.isArray(elements) ? elements : [];
    const serialized = list
      .map((e) => {
        const tag = String(e && e.tag ? e.tag : '');
        const role = String(e && e.role ? e.role : '');
        const type = String(e && e.type ? e.type : '');
        const text = String(e && e.text ? e.text : '').slice(0, 24);
        const rx = e && e.rect && Number.isFinite(Number(e.rect.x)) ? Number(e.rect.x) : 0;
        const ry = e && e.rect && Number.isFinite(Number(e.rect.y)) ? Number(e.rect.y) : 0;
        return `${tag}:${role}:${type}:${text}:${Math.round(rx / 16)},${Math.round(ry / 16)}`;
      })
      .join(';');

    const input = `${urlPathname}|${serialized}`;
    let hash = 0x811c9dc5;
    for (let i = 0; i < input.length; i += 1) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  function computeScrollPercent() {
    const doc = getDoc();
    const win = getWin();
    const docEl = doc && doc.documentElement ? doc.documentElement : null;
    const body = doc && doc.body ? doc.body : null;
    const scrollEl = doc && doc.scrollingElement ? doc.scrollingElement : docEl;

    const scrollHeight = Math.max(
      Number((scrollEl && scrollEl.scrollHeight) || 0),
      Number((docEl && docEl.scrollHeight) || 0),
      Number((body && body.scrollHeight) || 0)
    );
    const innerHeight = Number(
      globalScope.innerHeight ||
        (win && win.innerHeight) ||
        (scrollEl && scrollEl.clientHeight) ||
        (docEl && docEl.clientHeight) ||
        0
    );
    const scrollY = Number(
      globalScope.scrollY !== undefined
        ? globalScope.scrollY
        : globalScope.pageYOffset !== undefined
          ? globalScope.pageYOffset
          : win && win.scrollY !== undefined
            ? win.scrollY
            : win && win.pageYOffset !== undefined
              ? win.pageYOffset
              : (scrollEl && scrollEl.scrollTop) ||
                (docEl && docEl.scrollTop) ||
                (body && body.scrollTop) ||
                0
    );

    const maxScroll = Math.max(0, scrollHeight - innerHeight);
    if (maxScroll === 0) return 0;
    return Math.min(100, Math.max(0, Math.round((scrollY / maxScroll) * 100)));
  }

  function collapsePageWhitespace(str) {
    return String(str || '').replace(/\s+/g, ' ').trim();
  }

  function normalizePageTextOutput(str) {
    return String(str || '')
      .replace(/[^\S\n]+/g, ' ')
      .replace(/ *\n+ */g, '\n')
      .trim();
  }

  function isIgnoredTextTag(tag) {
    return (
      tag === 'script' ||
      tag === 'style' ||
      tag === 'noscript' ||
      tag === 'svg' ||
      tag === 'template'
    );
  }

  function hasTableDescendant(node, host) {
    if (!node || isInsideOverlayHost(node, host)) return false;
    const children = node.children || [];
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      if (!child || isInsideOverlayHost(child, host)) continue;
      const tag = String(child.tagName || '').toLowerCase();
      if (isIgnoredTextTag(tag)) continue;
      if (tag === 'table' || hasTableDescendant(child, host)) {
        return true;
      }
    }
    return false;
  }

  function collectFallbackTreeText(node, host, out) {
    if (!node || isInsideOverlayHost(node, host)) return;
    if (node.nodeType === 3) {
      const textVal = collapsePageWhitespace(node.nodeValue || node.textContent || '');
      if (textVal) out.push(textVal);
      return;
    }
    const tag = String(node.tagName || '').toLowerCase();
    if (isIgnoredTextTag(tag)) {
      return;
    }
    const own = collapsePageWhitespace(node.innerText || node.textContent || '');
    const children = node.children || [];
    if (children.length === 0) {
      if (own) out.push(own);
      return;
    }
    if (node.nodeType === 1 && own) {
      out.push(own);
      return;
    }
    if (own) {
      out.push(own);
    }
    for (let i = 0; i < children.length; i += 1) {
      collectFallbackTreeText(children[i], host, out);
    }
  }

  function readNodeProseText(node, host) {
    if (!node || isInsideOverlayHost(node, host)) return '';
    const parts = [];
    collectFallbackTreeText(node, host, parts);
    return collapsePageWhitespace(parts.join(' '));
  }

  function collectTableRows(node, host, inThead, rows) {
    if (!node || isInsideOverlayHost(node, host)) return;
    const tag = String(node.tagName || '').toLowerCase();
    if (isIgnoredTextTag(tag)) return;

    if (tag === 'tr') {
      const cells = [];
      let hasTh = false;
      const rowChildren = node.children || [];
      for (let i = 0; i < rowChildren.length; i += 1) {
        const cell = rowChildren[i];
        if (!cell || isInsideOverlayHost(cell, host)) continue;
        const cellTag = String(cell.tagName || '').toLowerCase();
        if (cellTag === 'th' || cellTag === 'td') {
          if (cellTag === 'th') hasTh = true;
          const cellText = readNodeProseText(cell, host);
          cells.push(cellText || '-');
        }
      }
      if (cells.length > 0) {
        rows.push({ cells, isHeader: inThead || hasTh });
      }
      return;
    }

    const nextInThead = inThead || tag === 'thead';
    const children = node.children || [];
    for (let i = 0; i < children.length; i += 1) {
      collectTableRows(children[i], host, nextInThead, rows);
    }
  }

  function formatTableAsMarkdown(tableEl, host) {
    const rows = [];
    collectTableRows(tableEl, host, false, rows);
    if (rows.length === 0) return '';

    const lines = [];
    const headerRow = rows[0];
    lines.push(`| ${headerRow.cells.join(' | ')} |`);
    if (headerRow.isHeader) {
      const sep = headerRow.cells.map(() => '---').join(' | ');
      lines.push(`| ${sep} |`);
    }
    for (let i = 1; i < rows.length; i += 1) {
      lines.push(`| ${rows[i].cells.join(' | ')} |`);
    }
    return lines.join('\n');
  }

  function collectStructuredBlocks(node, host, blocks) {
    if (!node || isInsideOverlayHost(node, host)) return;
    if (node.nodeType === 3) {
      const clean = collapsePageWhitespace(node.nodeValue || node.textContent || '');
      if (clean) blocks.push({ type: 'prose', text: clean });
      return;
    }

    const tag = String(node.tagName || '').toLowerCase();
    if (isIgnoredTextTag(tag)) return;

    if (tag === 'table') {
      const mdTable = formatTableAsMarkdown(node, host);
      if (mdTable) {
        blocks.push({ type: 'table', text: mdTable });
      } else {
        const fallback = readNodeProseText(node, host);
        if (fallback) blocks.push({ type: 'prose', text: fallback });
      }
      return;
    }

    if (!hasTableDescendant(node, host)) {
      const clean = readNodeProseText(node, host);
      if (clean) blocks.push({ type: 'prose', text: clean });
      return;
    }

    if (node.nodeType !== 1) {
      const own = collapsePageWhitespace(node.innerText || node.textContent || '');
      if (own) blocks.push({ type: 'prose', text: own });
    }

    const childList =
      node.nodeType === 1 && node.childNodes && node.childNodes.length > 0
        ? node.childNodes
        : node.children || [];
    for (let i = 0; i < childList.length; i += 1) {
      collectStructuredBlocks(childList[i], host, blocks);
    }
  }

  function readContainerCleanText(el, host) {
    if (!el || isInsideOverlayHost(el, host)) return '';
    const blocks = [];
    collectStructuredBlocks(el, host, blocks);
    if (blocks.length === 0) return '';

    const segments = [];
    let proseBuffer = [];
    for (let i = 0; i < blocks.length; i += 1) {
      const block = blocks[i];
      if (block.type === 'table') {
        if (proseBuffer.length > 0) {
          segments.push(collapsePageWhitespace(proseBuffer.join(' ')));
          proseBuffer = [];
        }
        segments.push(block.text);
      } else {
        proseBuffer.push(block.text);
      }
    }
    if (proseBuffer.length > 0) {
      segments.push(collapsePageWhitespace(proseBuffer.join(' ')));
    }

    return normalizePageTextOutput(segments.filter(Boolean).join('\n'));
  }

  function extractPageText(maxChars = DEFAULT_SCAN_PAGE_TEXT_CHARS, options = {}) {
    const doc = getDoc();
    if (!doc) return '';
    const limit =
      Number.isFinite(Number(maxChars)) && Number(maxChars) > 0
        ? Math.floor(Number(maxChars))
        : DEFAULT_SCAN_PAGE_TEXT_CHARS;
    const host =
      typeof doc.getElementById === 'function' ? doc.getElementById(HOST_ID) : null;

    const primaryContainer =
      typeof doc.querySelector === 'function'
        ? doc.querySelector('main, article, #mw-content-text, body')
        : null;
    const container = primaryContainer || doc.body || doc.documentElement;
    const fullText = readContainerCleanText(container, host);
    if (!fullText) return '';
    if (fullText.length <= limit) return fullText;

    const scrollPercent =
      options && Number.isFinite(Number(options.scrollPercent))
        ? Number(options.scrollPercent)
        : computeScrollPercent();

    if (scrollPercent > 5) {
      let summaryText = '';
      if (typeof doc.querySelector === 'function') {
        const summaryEl = doc.querySelector(
          'table, .infobox, [class*="infobox"], [class*="summary"], h1'
        );
        if (summaryEl && !isInsideOverlayHost(summaryEl, host)) {
          summaryText = readContainerCleanText(summaryEl, host);
        }
      }
      const headBudget = Math.min(Math.floor(limit * 0.3), 1000);
      const headSlice = normalizePageTextOutput((summaryText || fullText).slice(0, headBudget));
      const remainingBudget = Math.max(200, limit - (headSlice ? headSlice.length + 5 : 0));
      const maxOffset = Math.max(0, fullText.length - remainingBudget);
      const startIdx = Math.min(
        maxOffset,
        Math.max(0, Math.round((scrollPercent / 100) * maxOffset))
      );
      const windowSlice = normalizePageTextOutput(
        fullText.slice(startIdx, startIdx + remainingBudget)
      );
      if (headSlice && startIdx > headBudget / 2) {
        return normalizePageTextOutput(`${headSlice} ... ${windowSlice}`.slice(0, limit));
      }
      return normalizePageTextOutput(windowSlice.slice(0, limit));
    }

    return normalizePageTextOutput(fullText.slice(0, limit));
  }

  function extractText(options) {
    const doc = getDoc();
    const win = getWin();
    const url = String(
      (globalScope.location && globalScope.location.href) ||
        (win && win.location && win.location.href) ||
        (doc && doc.URL) ||
        ''
    );
    const title = String((doc && doc.title) || '');
    const overlay = ensureOverlayLayer();
    const host = overlay ? overlay.host : null;
    if (!options || options.autoDismissConsent !== false) {
      autoDismissConsentBanners(doc, host);
    }
    const scrollPercent = computeScrollPercent();
    const maxChars =
      options && Number.isFinite(Number(options.maxChars)) && Number(options.maxChars) > 0
        ? Math.floor(Number(options.maxChars))
        : DEFAULT_EXTRACT_TEXT_CHARS;
    const pageText = extractPageText(maxChars, { scrollPercent });
    return {
      ok: true,
      url,
      title,
      scrollPercent,
      pageText
    };
  }

  function toViewportRect(rawRect, vw, vh) {
    const visLeft = Math.max(0, rawRect.left);
    const visTop = Math.max(0, rawRect.top);
    const visRight = Math.min(vw, rawRect.right);
    const visBottom = Math.min(vh, rawRect.bottom);
    const visCx = (visLeft + visRight) / 2;
    const visCy = (visTop + visBottom) / 2;

    const cx = Math.max(1, Math.min(Math.max(1, vw - 1), Math.round(visCx)));
    const cy = Math.max(1, Math.min(Math.max(1, vh - 1), Math.round(visCy)));

    return {
      x: Math.round(rawRect.left),
      y: Math.round(rawRect.top),
      w: Math.round(rawRect.width),
      h: Math.round(rawRect.height),
      cx,
      cy
    };
  }

  const CONSENT_CONTAINER_RE =
    /cookie|consent|gdpr|onetrust|cookiebot|didomi|trustarc|quantcast|privacy[-_ ]?(?:banner|modal|popup|notice|dialog)|cmp[-_ ]?(?:banner|modal|popup|container|box)|cc[-_ ]?(?:window|banner)/i;
  const CONSENT_DISMISS_RE =
    /\b(?:accept\s+all|accept|allow\s+all|i\s+agree|agree|reject\s+all|decline|dismiss|got\s+it|close|continue\s+without\s+accepting)\b/i;
  const CONSENT_REJECT_RE =
    /\b(?:delete|remove|buy|pay|checkout|purchase|order|sign[\s-]?in|log[\s-]?in|submit|subscribe|settings|preferences|customize|customise|manage|privacy\s+policy)\b/i;

  function findConsentOrModalContainer(el) {
    let cur = el ? el.parentElement || el.parentNode : null;
    let depth = 0;

    while (cur && depth < 24) {
      const cTag = String(cur.tagName || '').toLowerCase();
      if (!cTag || cTag === 'body' || cTag === 'html' || cTag === '#document') break;

      if (!isStyleHidden(getElementStyle(cur))) {
        const roleVal = getAttr(cur, 'role').toLowerCase();
        const ariaModalVal = getAttr(cur, 'aria-modal').toLowerCase();
        const hasOpenAttr =
          typeof cur.hasAttribute === 'function'
            ? cur.hasAttribute('open')
            : getAttr(cur, 'open') !== '';
        const isOpenDialog = cTag === 'dialog' && (cur.open === true || hasOpenAttr);

        if (
          roleVal === 'dialog' ||
          roleVal === 'alertdialog' ||
          ariaModalVal === 'true' ||
          isOpenDialog
        ) {
          return cur;
        }

        const containerSig = [
          cur.id || getAttr(cur, 'id'),
          getClassNameString(cur),
          getAttr(cur, 'aria-label'),
          getAttr(cur, 'data-testid')
        ]
          .filter(Boolean)
          .join(' ');
        if (containerSig && CONSENT_CONTAINER_RE.test(containerSig)) {
          return cur;
        }
      }

      cur = cur.parentElement || cur.parentNode || null;
      depth += 1;
    }

    return null;
  }

  function autoDismissConsentBanners(doc, host) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return 0;
    const viewport = getViewportSize();
    const vw = viewport.width;
    const vh = viewport.height;
    const candidates = doc.querySelectorAll(SELECTOR);
    const dismissedContainers = new Set();
    let dismissedCount = 0;

    for (let i = 0; i < candidates.length; i += 1) {
      const el = candidates[i];
      if (!el || isInsideOverlayHost(el, host)) continue;
      if (dismissedConsentButtons.has(el)) continue;

      const tag = String(el.tagName || '').toLowerCase();
      if (!tag) continue;
      const role = normalizeText(getAttr(el, 'role'), 40).toLowerCase();
      const attrType = getAttr(el, 'type').toLowerCase();
      const propType =
        el.type !== undefined && el.type !== null ? String(el.type).toLowerCase() : '';
      const inputType = tag === 'input' ? attrType || propType || 'text' : attrType;

      const isActionable =
        tag === 'button' ||
        role === 'button' ||
        tag === 'a' ||
        (tag === 'input' && (inputType === 'button' || inputType === 'submit'));
      if (!isActionable) continue;

      const disabled = Boolean(el.disabled || getAttr(el, 'aria-disabled') === 'true');
      if (disabled) continue;

      const rawRect = readElementRect(el);
      if (!isElementVisible(el, rawRect, vw, vh)) continue;

      const container = findConsentOrModalContainer(el);
      if (!container || dismissedContainers.has(container)) continue;

      const textLabel = extractVisibleText(el, tag, inputType);
      const ariaLabel = normalizeText(
        getAttr(el, 'aria-label') ||
          (el.ariaLabel !== undefined ? el.ariaLabel : '') ||
          getAttr(el, 'title'),
        80
      );
      const combinedLabel = normalizeText(textLabel || ariaLabel, 80);
      if (!combinedLabel || combinedLabel.length > 64) continue;
      if (CONSENT_REJECT_RE.test(combinedLabel)) continue;
      if (!CONSENT_DISMISS_RE.test(combinedLabel)) continue;

      dismissedConsentButtons.add(el);
      dismissedContainers.add(container);
      if (typeof el.click === 'function') {
        try {
          el.click();
          dismissedCount += 1;
        } catch (_err) {
          // Ignore click handler errors on third-party consent widgets.
        }
      }
    }

    return dismissedCount;
  }

  function classifyScanPriority(el, record) {
    let cur = el;
    let depth = 0;
    let isConsentBanner = false;
    let isHighZFixedOverlay = false;

    while (cur && depth < 24) {
      const cTag = String(cur.tagName || '').toLowerCase();
      if (!cTag || cTag === 'body' || cTag === 'html' || cTag === '#document') break;

      const roleVal = getAttr(cur, 'role').toLowerCase();
      const ariaModalVal = getAttr(cur, 'aria-modal').toLowerCase();
      const isOpenDialog =
        cTag === 'dialog' && (cur.open === true || getAttr(cur, 'open') !== '');

      if (roleVal === 'dialog' || roleVal === 'alertdialog' || ariaModalVal === 'true' || isOpenDialog) {
        if (!isStyleHidden(getElementStyle(cur))) {
          return 0;
        }
      }

      const containerSig = [
        cur.id || getAttr(cur, 'id'),
        getClassNameString(cur),
        getAttr(cur, 'aria-label'),
        getAttr(cur, 'data-testid')
      ]
        .filter(Boolean)
        .join(' ');
      if (containerSig && CONSENT_CONTAINER_RE.test(containerSig)) {
        isConsentBanner = true;
      }

      if (cTag !== 'header' && cTag !== 'nav') {
        const style = getElementStyle(cur);
        if (style && (style.position === 'fixed' || style.position === 'sticky')) {
          const zVal = Number(style.zIndex);
          if (Number.isFinite(zVal) && zVal >= 500) {
            isHighZFixedOverlay = true;
          }
        }
      }

      cur = cur.parentElement || cur.parentNode || null;
      depth += 1;
    }

    if (isConsentBanner) return 1;
    if (isHighZFixedOverlay) return 2;

    const hasLabel = Boolean(
      record.text ||
        record.ariaLabel ||
        record.placeholder ||
        record.valuePreview ||
        record.href
    );
    return hasLabel ? 3 : 4;
  }

  function scanDom(options) {
    const doc = getDoc();
    const win = getWin();
    const viewport = getViewportSize();
    const vw = viewport.width;
    const vh = viewport.height;
    const url = String(
      (globalScope.location && globalScope.location.href) ||
        (win && win.location && win.location.href) ||
        (doc && doc.URL) ||
        ''
    );
    const title = String((doc && doc.title) || '');

    const overlay = ensureOverlayLayer();
    const host = overlay ? overlay.host : null;
    const layer = overlay ? overlay.layer : null;
    clearScanArtifacts(layer);

    const dismissedConsentCount =
      !options || options.autoDismissConsent !== false
        ? autoDismissConsentBanners(doc, host)
        : 0;

    const scrollPercent = computeScrollPercent();
    const pageText = extractPageText(DEFAULT_SCAN_PAGE_TEXT_CHARS, { scrollPercent });

    if (!doc || typeof doc.querySelectorAll !== 'function') {
      return {
        ok: true,
        url,
        title,
        domHash: computeDomHash(url, []),
        scrollPercent,
        viewport,
        pageText,
        elements: [],
        dismissedConsentCount
      };
    }

    const maxElements =
      options && Number.isFinite(Number(options.maxElements)) && Number(options.maxElements) > 0
        ? Math.floor(Number(options.maxElements))
        : DEFAULT_MAX_ELEMENTS;

    const candidates = doc.querySelectorAll(SELECTOR);
    const buckets = [[], [], [], [], []];

    for (let i = 0; i < candidates.length; i += 1) {
      const el = candidates[i];
      if (!el || isInsideOverlayHost(el, host)) continue;

      const tag = String(el.tagName || '').toLowerCase();
      if (!tag) continue;

      const attrType = getAttr(el, 'type').toLowerCase();
      const propType =
        el.type !== undefined && el.type !== null ? String(el.type).toLowerCase() : '';
      const inputType = tag === 'input' ? attrType || propType || 'text' : attrType;

      if (tag === 'input' && inputType === 'hidden') continue;

      const rawRect = readElementRect(el);
      if (!isElementVisible(el, rawRect, vw, vh)) continue;

      const rect = toViewportRect(rawRect, vw, vh);
      const role = normalizeText(getAttr(el, 'role'), 40).toLowerCase();
      const text = extractVisibleText(el, tag, inputType);
      const placeholder = normalizeText(
        el.placeholder !== undefined ? el.placeholder : getAttr(el, 'placeholder'),
        60
      );
      const ariaLabel = normalizeText(
        getAttr(el, 'aria-label') ||
          (el.ariaLabel !== undefined ? el.ariaLabel : '') ||
          getAttr(el, 'title'),
        60
      );
      const rawHref =
        tag === 'a'
          ? typeof el.href === 'string'
            ? el.href
            : el.href && typeof el.href.baseVal === 'string'
              ? el.href.baseVal || getAttr(el, 'href')
              : getAttr(el, 'href')
          : '';
      const href = tag === 'a' ? normalizeText(rawHref, 120) : '';
      const disabled = Boolean(el.disabled || getAttr(el, 'aria-disabled') === 'true');
      const valuePreview = extractValuePreview(el, tag, inputType);

      const record = {
        id: 0,
        tag,
        role,
        type: inputType,
        text,
        placeholder,
        ariaLabel,
        href,
        rect,
        disabled,
        valuePreview
      };

      const priority = classifyScanPriority(el, record);
      buckets[priority].push({ el, record });
    }

    const prioritized = buckets[0]
      .concat(buckets[1], buckets[2], buckets[3], buckets[4])
      .slice(0, maxElements);
    const elements = [];

    for (let i = 0; i < prioritized.length; i += 1) {
      const id = i + 1;
      const { el, record } = prioritized[i];
      record.id = id;
      elements.push(record);
      elementRegistry.set(id, { element: el, rect: record.rect });
      renderBadge(doc, layer, id, record.rect, vw, vh);
    }

    return {
      ok: true,
      url,
      title,
      domHash: computeDomHash(url, elements),
      scrollPercent,
      viewport,
      pageText,
      elements,
      dismissedConsentCount
    };
  }

  function normalizeTargetRect(payload) {
    const raw = payload && payload.rect ? payload.rect : null;
    if (raw && Number.isFinite(Number(raw.x)) && Number.isFinite(Number(raw.y))) {
      const x = Math.round(Number(raw.x));
      const y = Math.round(Number(raw.y));
      const w = Math.max(0, Math.round(Number(raw.w !== undefined ? raw.w : raw.width || 0)));
      const h = Math.max(0, Math.round(Number(raw.h !== undefined ? raw.h : raw.height || 0)));
      const cx = Number.isFinite(Number(raw.cx)) ? Math.round(Number(raw.cx)) : Math.round(x + w / 2);
      const cy = Number.isFinite(Number(raw.cy)) ? Math.round(Number(raw.cy)) : Math.round(y + h / 2);
      return { x, y, w, h, cx, cy };
    }

    const elementId = payload && payload.elementId !== undefined ? Number(payload.elementId) : NaN;
    const entry = Number.isFinite(elementId) ? elementRegistry.get(elementId) : null;
    if (entry) {
      const isConnected = !entry.element || entry.element.isConnected !== false;
      const liveRect = isConnected ? readElementRect(entry.element) : null;
      if (liveRect && liveRect.width > 0 && liveRect.height > 0) {
        const viewport = getViewportSize();
        return toViewportRect(liveRect, viewport.width, viewport.height);
      }
      if (entry.rect) {
        return entry.rect;
      }
    }

    return { x: 0, y: 0, w: 0, h: 0, cx: 0, cy: 0 };
  }

  function hasFiniteCoord(val) {
    return val !== undefined && val !== null && val !== '' && Number.isFinite(Number(val));
  }

  function normalizeAgentKey(agentId) {
    return String(agentId || '')
      .trim()
      .toLowerCase()
      .replace(/[\s_]+/g, '-')
      .replace(/^(?:worker|kursor|agent)-?(\d+)$/, 'worker-$1');
  }

  function getDefaultAgentColor(agentId) {
    const key = normalizeAgentKey(agentId);
    return DEFAULT_AGENT_COLORS[key] || '#10B981';
  }

  function formatDefaultAgentLabel(agentId) {
    const raw = normalizeText(agentId, 32);
    if (!raw) return 'Kursor 1';
    const normalized = normalizeAgentKey(raw);
    if (normalized === 'commander') return 'Commander';
    const workerMatch = normalized.match(/^(?:worker|kursor|agent)-?(\d+)$/i);
    if (workerMatch) return `Kursor ${workerMatch[1]}`;
    return raw;
  }

  function normalizeColor(color, fallback) {
    const str = typeof color === 'string' ? color.trim() : '';
    if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(str)) {
      return str;
    }
    if (/^(?:rgb|hsl)a?\(\s*[0-9.%\s,/]+\)$/.test(str)) {
      return str;
    }
    return fallback || '#10B981';
  }

  function getContrastTextColor(color) {
    const hex = String(color || '').trim();
    const m6 = hex.match(/^#([0-9a-fA-F]{6})$/);
    const m3 = hex.match(/^#([0-9a-fA-F]{3})$/);
    let r;
    let g;
    let b;
    if (m6) {
      r = parseInt(m6[1].slice(0, 2), 16);
      g = parseInt(m6[1].slice(2, 4), 16);
      b = parseInt(m6[1].slice(4, 6), 16);
    } else if (m3) {
      r = parseInt(m3[1][0] + m3[1][0], 16);
      g = parseInt(m3[1][1] + m3[1][1], 16);
      b = parseInt(m3[1][2] + m3[1][2], 16);
    } else {
      return '#FFFFFF';
    }
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.62 ? '#0F172A' : '#FFFFFF';
  }

  function formatCursorPillText(agentLabel, actionLabel) {
    const cleanAgent = normalizeText(agentLabel, 32);
    const cleanAction = normalizeText(actionLabel, 48);
    if (cleanAgent && cleanAction) {
      if (cleanAction.toLowerCase().startsWith(cleanAgent.toLowerCase())) {
        return cleanAction;
      }
      return `${cleanAgent} • ${cleanAction}`;
    }
    return cleanAgent || cleanAction || 'Working';
  }

  function createSvgElement(doc, tag) {
    if (doc && typeof doc.createElementNS === 'function') {
      return doc.createElementNS('http://www.w3.org/2000/svg', tag);
    }
    return doc && typeof doc.createElement === 'function' ? doc.createElement(tag) : null;
  }

  function createCometArrowSvg(doc, color) {
    const svg = createSvgElement(doc, 'svg');
    if (!svg) return null;
    if (typeof svg.setAttribute === 'function') {
      svg.setAttribute('class', 'swarm-cursor-svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', '24');
      svg.setAttribute('height', '24');
      svg.setAttribute('aria-hidden', 'true');
    }

    const path = createSvgElement(doc, 'path');
    if (path && typeof path.setAttribute === 'function') {
      path.setAttribute('d', 'M2.2 2.2 L9.4 20.4 L12.4 13.2 L19.8 10.6 Z');
      path.setAttribute('fill', color);
      path.setAttribute('stroke', '#FFFFFF');
      path.setAttribute('stroke-width', '1.8');
      path.setAttribute('stroke-linejoin', 'round');
      path.setAttribute('stroke-linecap', 'round');
    }
    if (path && typeof svg.appendChild === 'function') {
      svg.appendChild(path);
    }

    return { svg, path };
  }

  function spawnClickRipple(doc, layer, x, y, color) {
    if (!doc || !layer || typeof doc.createElement !== 'function') return null;
    const ripple = doc.createElement('div');
    ripple.className = 'swarm-click-ripple';
    if (typeof ripple.setAttribute === 'function') {
      ripple.setAttribute('data-swarm-ripple', 'true');
    }
    if (ripple.style) {
      ripple.style.left = `${Math.round(x)}px`;
      ripple.style.top = `${Math.round(y)}px`;
      ripple.style.borderColor = color;
      if (typeof ripple.style.setProperty === 'function') {
        ripple.style.setProperty('--swarm-ripple-color', color);
      }
    }
    if (typeof layer.appendChild === 'function') {
      layer.appendChild(ripple);
    }
    const timer = setTimeout(() => {
      rippleTimers.delete(timer);
      removeNode(ripple);
    }, RIPPLE_DURATION_MS);
    unrefTimer(timer);
    rippleTimers.add(timer);
    return ripple;
  }

  function createCursorEntry(doc, layer, agentId, agentLabel, color) {
    const el = doc.createElement('div');
    el.className = 'swarm-agent-cursor';
    if (typeof el.setAttribute === 'function') {
      el.setAttribute('data-swarm-cursor', agentId);
    }

    const svgParts = createCometArrowSvg(doc, color);
    if (svgParts && svgParts.svg && typeof el.appendChild === 'function') {
      el.appendChild(svgParts.svg);
    }

    const pillEl = doc.createElement('div');
    pillEl.className = 'swarm-cursor-pill swarm-action-pill';
    if (typeof pillEl.setAttribute === 'function') {
      pillEl.setAttribute('data-swarm-cursor-pill', agentId);
    }

    const dotEl = doc.createElement('span');
    dotEl.className = 'swarm-action-dot';
    const labelEl = doc.createElement('span');
    labelEl.className = 'swarm-cursor-pill-text';

    if (typeof pillEl.appendChild === 'function') {
      pillEl.appendChild(dotEl);
      pillEl.appendChild(labelEl);
    }
    if (typeof el.appendChild === 'function') {
      el.appendChild(pillEl);
    }
    if (typeof layer.appendChild === 'function') {
      layer.appendChild(el);
    }

    return {
      agentId,
      agentLabel,
      color,
      actionLabel: '',
      x: 0,
      y: 0,
      el,
      svgEl: svgParts ? svgParts.svg : null,
      pathEl: svgParts ? svgParts.path : null,
      pillEl,
      dotEl,
      labelEl,
      idleTimer: null,
      completeTimer: null,
      fadeTimer: null
    };
  }

  function updateCursor(payload) {
    const opts = payload && typeof payload === 'object' ? payload : {};
    const doc = getDoc();
    const overlay = ensureOverlayLayer();
    const layer = overlay ? overlay.layer : null;
    const viewport = getViewportSize();

    const agentId = normalizeText(opts.agentId || 'worker-1', 32) || 'worker-1';
    const agentLabel =
      normalizeText(opts.agentLabel || formatDefaultAgentLabel(agentId), 32) || 'Kursor 1';
    const color = normalizeColor(opts.color, getDefaultAgentColor(agentId));
    const actionLabel = normalizeText(opts.actionLabel || '', 48);

    const existing = activeCursors.get(agentId) || null;
    const x = hasFiniteCoord(opts.x)
      ? Math.max(0, Math.min(viewport.width, Math.round(Number(opts.x))))
      : existing
        ? existing.x
        : Math.round(viewport.width * 0.5);
    const y = hasFiniteCoord(opts.y)
      ? Math.max(0, Math.min(viewport.height, Math.round(Number(opts.y))))
      : existing
        ? existing.y
        : Math.round(viewport.height * 0.45);

    if (!doc || !layer || typeof doc.createElement !== 'function') {
      return { ok: true, agentId, x, y, color };
    }

    let entry = existing;
    if (!entry) {
      entry = createCursorEntry(doc, layer, agentId, agentLabel, color);
      activeCursors.set(agentId, entry);
    } else if (entry.el && entry.el.parentNode !== layer && typeof layer.appendChild === 'function') {
      layer.appendChild(entry.el);
    }

    if (entry.completeTimer) {
      clearTimeout(entry.completeTimer);
      entry.completeTimer = null;
    }
    if (entry.fadeTimer) {
      clearTimeout(entry.fadeTimer);
      entry.fadeTimer = null;
    }
    removeClass(entry.el, 'is-completing');
    removeClass(entry.el, 'is-fading');

    entry.agentLabel = agentLabel;
    entry.color = color;
    entry.actionLabel = actionLabel;
    entry.x = x;
    entry.y = y;

    if (entry.el && entry.el.style) {
      entry.el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }

    if (x > Math.max(120, viewport.width - 220)) {
      addClass(entry.el, 'is-flipped-x');
    } else {
      removeClass(entry.el, 'is-flipped-x');
    }

    if (y > Math.max(60, viewport.height - 48)) {
      addClass(entry.el, 'is-flipped-y');
    } else {
      removeClass(entry.el, 'is-flipped-y');
    }

    if (entry.pathEl && typeof entry.pathEl.setAttribute === 'function') {
      entry.pathEl.setAttribute('fill', color);
    }

    const pillText = formatCursorPillText(agentLabel, actionLabel);
    if (entry.labelEl) {
      entry.labelEl.textContent = pillText;
    } else if (entry.pillEl) {
      entry.pillEl.textContent = pillText;
    }

    if (entry.pillEl && entry.pillEl.style) {
      entry.pillEl.style.background = color;
      entry.pillEl.style.color = getContrastTextColor(color);
    }

    if (opts.ripple === true) {
      spawnClickRipple(doc, layer, x, y, color);
    }

    scheduleCursorIdleFade(entry);

    return { ok: true, agentId, agentLabel, color, actionLabel, x, y };
  }

  function highlightTarget(payload) {
    const opts = payload && typeof payload === 'object' ? payload : {};
    const doc = getDoc();
    const overlay = ensureOverlayLayer();
    const layer = overlay ? overlay.layer : null;
    const rect = normalizeTargetRect(opts);

    const agentId = normalizeText(opts.agentId || 'worker-1', 32) || 'worker-1';
    const agentLabel =
      normalizeText(opts.agentLabel || formatDefaultAgentLabel(agentId), 32) || 'Kursor 1';
    const color = normalizeColor(opts.color, getDefaultAgentColor(agentId));
    const actionLabel = normalizeText(opts.actionLabel || 'Target', 48);

    if (layer) {
      removeElementsByAttr(layer, 'data-swarm-target-agent', agentId);
    }

    if (doc && layer && typeof doc.createElement === 'function') {
      if (rect.w > 0 && rect.h > 0) {
        const ring = doc.createElement('div');
        ring.className = 'swarm-target-ring';
        if (typeof ring.setAttribute === 'function') {
          ring.setAttribute('data-swarm-target', 'ring');
          ring.setAttribute('data-swarm-target-agent', agentId);
        }
        if (ring.style) {
          ring.style.left = `${rect.x}px`;
          ring.style.top = `${rect.y}px`;
          ring.style.width = `${rect.w}px`;
          ring.style.height = `${rect.h}px`;
          ring.style.borderColor = color;
          if (typeof ring.style.setProperty === 'function') {
            ring.style.setProperty('--swarm-ring-color', color);
          }
        }
        if (typeof layer.appendChild === 'function') {
          layer.appendChild(ring);
        }
      }
    }

    const cursorX =
      rect.w > 0 || rect.h > 0
        ? rect.cx
        : hasFiniteCoord(opts.x)
          ? Number(opts.x)
          : rect.cx;
    const cursorY =
      rect.w > 0 || rect.h > 0
        ? rect.cy
        : hasFiniteCoord(opts.y)
          ? Number(opts.y)
          : rect.cy;

    updateCursor({
      agentId,
      agentLabel,
      color,
      actionLabel,
      x: cursorX,
      y: cursorY,
      ripple: opts.showRipple !== false
    });

    return { ok: true, rect, agentId, color };
  }

  function startTask(payload) {
    const opts = payload && typeof payload === 'object' ? payload : {};
    const viewport = getViewportSize();
    const agentId = normalizeText(opts.agentId || 'commander', 32) || 'commander';
    const agentLabel =
      normalizeText(opts.agentLabel || formatDefaultAgentLabel(agentId), 32) || 'Commander';
    const color = normalizeColor(opts.color, getDefaultAgentColor(agentId));
    const actionLabel = normalizeText(opts.actionLabel || opts.label || 'Working', 48);
    const x = hasFiniteCoord(opts.x)
      ? Number(opts.x)
      : Math.round(viewport.width * 0.5);
    const y = hasFiniteCoord(opts.y)
      ? Number(opts.y)
      : Math.round(viewport.height * 0.45);

    return updateCursor({
      agentId,
      agentLabel,
      color,
      actionLabel,
      x,
      y,
      ripple: opts.ripple === true
    });
  }

  function resolveMoveCoordinates(opts) {
    if (opts.rect && typeof opts.rect === 'object') {
      const r = normalizeTargetRect(opts);
      if (r.w > 0 || r.h > 0 || Number.isFinite(Number(opts.rect.cx)) || Number.isFinite(Number(opts.rect.x))) {
        return { x: r.cx, y: r.cy };
      }
    }

    if (opts.elementId !== undefined && opts.elementId !== null) {
      const r = normalizeTargetRect(opts);
      if (r.w > 0 || r.h > 0 || r.cx !== 0 || r.cy !== 0) {
        return { x: r.cx, y: r.cy };
      }
    }

    const doc = getDoc();
    if (typeof opts.selector === 'string' && opts.selector.trim() && doc && typeof doc.querySelector === 'function') {
      try {
        const targetEl = doc.querySelector(opts.selector.trim());
        const liveRect = readElementRect(targetEl);
        if (liveRect) {
          const viewport = getViewportSize();
          const r = toViewportRect(liveRect, viewport.width, viewport.height);
          return { x: r.cx, y: r.cy };
        }
      } catch (_err) {
        // Ignore invalid selectors.
      }
    }

    if (hasFiniteCoord(opts.x) && hasFiniteCoord(opts.y)) {
      return { x: Number(opts.x), y: Number(opts.y) };
    }

    return {};
  }

  function moveCursor(payload) {
    const opts = payload && typeof payload === 'object' ? payload : {};
    const defaultAgentId = activeCursors.has('commander')
      ? 'commander'
      : activeCursors.size > 0
        ? activeCursors.keys().next().value
        : 'commander';
    const agentId = normalizeText(opts.agentId || defaultAgentId, 32) || defaultAgentId;
    const agentLabel =
      normalizeText(opts.agentLabel || formatDefaultAgentLabel(agentId), 32) ||
      formatDefaultAgentLabel(agentId);
    const color = normalizeColor(opts.color, getDefaultAgentColor(agentId));
    const actionLabel = normalizeText(opts.actionLabel || opts.label || '', 48);
    const coords = resolveMoveCoordinates(opts);
    const hasTargetCoords = hasFiniteCoord(coords.x) && hasFiniteCoord(coords.y);
    const shouldRipple =
      opts.ripple !== undefined ? opts.ripple === true : hasTargetCoords;

    return updateCursor({
      agentId,
      agentLabel,
      color,
      actionLabel,
      x: coords.x,
      y: coords.y,
      ripple: shouldRipple
    });
  }

  function endTask(payload) {
    const opts = payload && typeof payload === 'object' ? payload : {};
    return clearOverlay({
      agentId: opts.agentId,
      fadeOut: opts.fadeOut !== false
    });
  }

  function handleVisionMessage(message) {
    if (!message || typeof message.type !== 'string') {
      return { ok: false, error: 'Invalid vision message' };
    }

    switch (message.type) {
      case 'SCAN_DOM':
        return scanDom(message.options || (message.payload && message.payload.options));
      case 'EXTRACT_TEXT':
        return extractText(message.options || (message.payload && message.payload.options));
      case 'HIGHLIGHT_TARGET':
        return highlightTarget(message.payload || message);
      case 'UPDATE_CURSOR':
        return updateCursor(message.payload || message);
      case 'SWARM_TASK_START':
        return startTask(message.payload || message);
      case 'SWARM_CURSOR_MOVE':
        return moveCursor(message.payload || message);
      case 'SWARM_TASK_END':
        return endTask(message.payload || message);
      case 'CLEAR_OVERLAY': {
        const clearPayload =
          message.payload !== undefined
            ? message.payload
            : message.agentId !== undefined || message.fadeOut !== undefined
              ? { agentId: message.agentId, fadeOut: message.fadeOut }
              : undefined;
        return clearOverlay(clearPayload);
      }
      case 'CLEAR_OVERLAYS': {
        const basePayload =
          message.payload && typeof message.payload === 'object'
            ? message.payload
            : message.agentId !== undefined || message.fadeOut !== undefined
              ? { agentId: message.agentId, fadeOut: message.fadeOut }
              : {};
        return clearOverlay({
          ...basePayload,
          fadeOut: basePayload.fadeOut !== false
        });
      }
      default:
        return { ok: false, error: `Unknown vision message type: ${message.type}` };
    }
  }

  const SUPPORTED_VISION_MESSAGES = new Set([
    'SCAN_DOM',
    'EXTRACT_TEXT',
    'HIGHLIGHT_TARGET',
    'UPDATE_CURSOR',
    'CLEAR_OVERLAY',
    'CLEAR_OVERLAYS',
    'SWARM_TASK_START',
    'SWARM_CURSOR_MOVE',
    'SWARM_TASK_END'
  ]);

  if (!globalScope.__SWARM_VISION_LISTENER_ATTACHED__) {
    if (
      typeof chrome !== 'undefined' &&
      chrome.runtime &&
      chrome.runtime.onMessage &&
      typeof chrome.runtime.onMessage.addListener === 'function'
    ) {
      chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (!message || !SUPPORTED_VISION_MESSAGES.has(message.type)) {
          return false;
        }
        try {
          sendResponse(handleVisionMessage(message));
        } catch (err) {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          });
        }
        return false;
      });
      globalScope.__SWARM_VISION_LISTENER_ATTACHED__ = true;
    }
  }

  const visionApi = {
    scanDom,
    extractText,
    extractPageText,
    computeDomHash,
    computeScrollPercent,
    highlightTarget,
    updateCursor,
    startTask,
    moveCursor,
    endTask,
    clearOverlay,
    autoDismissConsentBanners,
    ensureOverlay: ensureOverlayLayer,
    ensureOverlayLayer,
    handleVisionMessage,
    getActiveCursors: () => Array.from(activeCursors.keys()),
    SELECTOR
  };

  globalScope.__KURSOR_VISION__ = visionApi;
  globalScope.__SWARM_DOM_VISION__ = visionApi;
  globalScope.__SWARM_VISION__ = visionApi;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = visionApi;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
