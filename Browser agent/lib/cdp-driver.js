const CDP_PROTOCOL_VERSION = '1.3';

const KEY_DEFINITIONS = {
  Enter: {
    key: 'Enter',
    code: 'Enter',
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13,
    text: '\r',
    unmodifiedText: '\r'
  },
  Escape: {
    key: 'Escape',
    code: 'Escape',
    windowsVirtualKeyCode: 27,
    nativeVirtualKeyCode: 27
  },
  Tab: {
    key: 'Tab',
    code: 'Tab',
    windowsVirtualKeyCode: 9,
    nativeVirtualKeyCode: 9
  },
  Backspace: {
    key: 'Backspace',
    code: 'Backspace',
    windowsVirtualKeyCode: 8,
    nativeVirtualKeyCode: 8
  },
  Delete: {
    key: 'Delete',
    code: 'Delete',
    windowsVirtualKeyCode: 46,
    nativeVirtualKeyCode: 46
  },
  Space: {
    key: ' ',
    code: 'Space',
    windowsVirtualKeyCode: 32,
    nativeVirtualKeyCode: 32,
    text: ' ',
    unmodifiedText: ' '
  },
  ArrowDown: {
    key: 'ArrowDown',
    code: 'ArrowDown',
    windowsVirtualKeyCode: 40,
    nativeVirtualKeyCode: 40
  },
  ArrowUp: {
    key: 'ArrowUp',
    code: 'ArrowUp',
    windowsVirtualKeyCode: 38,
    nativeVirtualKeyCode: 38
  },
  ArrowLeft: {
    key: 'ArrowLeft',
    code: 'ArrowLeft',
    windowsVirtualKeyCode: 37,
    nativeVirtualKeyCode: 37
  },
  ArrowRight: {
    key: 'ArrowRight',
    code: 'ArrowRight',
    windowsVirtualKeyCode: 39,
    nativeVirtualKeyCode: 39
  },
  Home: {
    key: 'Home',
    code: 'Home',
    windowsVirtualKeyCode: 36,
    nativeVirtualKeyCode: 36
  },
  End: {
    key: 'End',
    code: 'End',
    windowsVirtualKeyCode: 35,
    nativeVirtualKeyCode: 35
  },
  PageUp: {
    key: 'PageUp',
    code: 'PageUp',
    windowsVirtualKeyCode: 33,
    nativeVirtualKeyCode: 33
  },
  PageDown: {
    key: 'PageDown',
    code: 'PageDown',
    windowsVirtualKeyCode: 34,
    nativeVirtualKeyCode: 34
  },
  'Ctrl+A': {
    modifiers: 2,
    key: 'a',
    code: 'KeyA',
    windowsVirtualKeyCode: 65,
    nativeVirtualKeyCode: 65
  }
};

const KEY_ALIASES = {
  esc: 'Escape',
  return: 'Enter',
  del: 'Delete',
  spacebar: 'Space'
};

const MODIFIER_FLAGS = {
  alt: 1,
  ctrl: 2,
  control: 2,
  meta: 4,
  cmd: 4,
  command: 4,
  shift: 8
};

function shortSettle(ms) {
  const delay = Math.max(0, Number(ms) || 0);
  if (delay === 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, delay));
}

function isNotAttachedError(err) {
  const msg = String(err?.message || err || '');
  return /not attached|no tab with given id|target closed/i.test(msg);
}

function isAlreadyAttachedError(err) {
  const msg = String(err?.message || err || '');
  return /another debugger is already attached/i.test(msg);
}

function isRetryableDetachError(err) {
  const msg = String(err?.message || err || '');
  return /debugger is not attached|cannot access a chrome:\/\/ url/i.test(msg);
}

function parseFiniteCoord(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.round(value) : NaN;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const num = Number(value);
    return Number.isFinite(num) ? Math.round(num) : NaN;
  }
  return NaN;
}

function normalizeOwnedTabIds(ownedTabIds) {
  if (ownedTabIds == null) {
    return null;
  }
  if (ownedTabIds instanceof Set) {
    return ownedTabIds;
  }
  if (typeof ownedTabIds[Symbol.iterator] === 'function') {
    return new Set(ownedTabIds);
  }
  throw new TypeError('ownedTabIds must be a Set or iterable of tab IDs');
}

function resolveKeySpec(keyName) {
  const alias = KEY_ALIASES[keyName.toLowerCase()];
  const lookupName = alias ?? keyName;

  const matchedKey = Object.keys(KEY_DEFINITIONS).find(
    (k) => k.toLowerCase() === lookupName.toLowerCase()
  );
  if (matchedKey) {
    return KEY_DEFINITIONS[matchedKey];
  }

  if (lookupName.includes('+')) {
    const parts = lookupName.split('+').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      let modifiers = 0;
      for (let i = 0; i < parts.length - 1; i++) {
        const flag = MODIFIER_FLAGS[parts[i].toLowerCase()];
        if (!flag) {
          return null;
        }
        modifiers |= flag;
      }
      const baseSpec = resolveKeySpec(parts[parts.length - 1]);
      if (!baseSpec) {
        return null;
      }
      const hasNonShiftModifier = (modifiers & ~8) !== 0;
      const resolved = {
        ...baseSpec,
        modifiers: (baseSpec.modifiers ?? 0) | modifiers
      };
      if (hasNonShiftModifier) {
        delete resolved.text;
        delete resolved.unmodifiedText;
      }
      return resolved;
    }
  }

  if (lookupName.length === 1) {
    const charCode = lookupName.toUpperCase().charCodeAt(0);
    let code = '';
    if (/^[a-z]$/i.test(lookupName)) {
      code = `Key${lookupName.toUpperCase()}`;
    } else if (/^[0-9]$/.test(lookupName)) {
      code = `Digit${lookupName}`;
    }
    return {
      key: lookupName,
      code,
      windowsVirtualKeyCode: charCode,
      nativeVirtualKeyCode: charCode,
      text: lookupName,
      unmodifiedText: lookupName
    };
  }

  return null;
}

export class CdpDriver {
  constructor(chromeApi = globalThis.chrome, options = {}) {
    this.chrome = chromeApi;
    this.attachedTabs = new Set();
    this.pendingAttaches = new Map();
    this.ownedTabIds = null;
    this.isOwnedTab = null;

    if (options && (typeof options !== 'object' || Object.keys(options).length > 0)) {
      this._applyOwnershipOptions(options);
    }

    this._onDetachHandler = (source) => {
      const tabId = source?.tabId;
      if (tabId != null) {
        this.attachedTabs.delete(tabId);
        this.pendingAttaches.delete(tabId);
      }
    };

    if (typeof this.chrome?.debugger?.onDetach?.addListener === 'function') {
      this.chrome.debugger.onDetach.addListener(this._onDetachHandler);
    }
  }

  _applyOwnershipOptions(options) {
    if (options == null) {
      return;
    }
    if (typeof options === 'function') {
      this.isOwnedTab = options;
      return;
    }
    if (options instanceof Set) {
      this.ownedTabIds = options;
      return;
    }
    if (typeof options === 'object') {
      if (options.ownedTabIds !== undefined) {
        this.ownedTabIds = normalizeOwnedTabIds(options.ownedTabIds);
      }
      if (options.isOwnedTab !== undefined) {
        if (options.isOwnedTab !== null && typeof options.isOwnedTab !== 'function') {
          throw new TypeError('isOwnedTab must be a function or null');
        }
        this.isOwnedTab = options.isOwnedTab;
      }
    }
  }

  /**
   * Configures or clears the tab ownership validator used to isolate CDP commands.
   */
  setOwnedTabValidator(validatorOrOptions) {
    if (validatorOrOptions == null) {
      this.ownedTabIds = null;
      this.isOwnedTab = null;
      return;
    }
    if (typeof validatorOrOptions === 'function') {
      this.ownedTabIds = null;
      this.isOwnedTab = validatorOrOptions;
      return;
    }
    if (validatorOrOptions instanceof Set) {
      this.ownedTabIds = validatorOrOptions;
      this.isOwnedTab = null;
      return;
    }
    if (typeof validatorOrOptions === 'object') {
      this.ownedTabIds = null;
      this.isOwnedTab = null;
      this._applyOwnershipOptions(validatorOrOptions);
      return;
    }
    throw new TypeError('Owned tab validator must be a function, Set, options object, or null');
  }

  _hasOwnershipValidator() {
    return this.ownedTabIds !== null || typeof this.isOwnedTab === 'function';
  }

  async _assertOwnedTab(tabId, operation = '') {
    if (tabId == null) {
      throw new Error('tabId is required for CDP access');
    }
    if (!this._hasOwnershipValidator()) {
      return;
    }
    // Evaluate async isOwnedTab first so session-storage rehydration can populate shared ownedTabIds.
    const allowedByFn = typeof this.isOwnedTab === 'function'
      ? Boolean(await this.isOwnedTab(tabId))
      : true;
    const allowedBySet = this.ownedTabIds ? this.ownedTabIds.has(tabId) : true;
    if (!allowedBySet || !allowedByFn) {
      const suffix = operation ? ` (${operation})` : '';
      const err = new Error(`Blocked CDP access to unowned tabId ${tabId}${suffix}`);
      err.code = 'UNOWNED_TAB_BLOCKED';
      throw err;
    }
  }

  _requireDebugger() {
    if (!this.chrome?.debugger) {
      throw new Error('chrome.debugger API is unavailable');
    }
    return this.chrome.debugger;
  }

  async attach(tabId) {
    if (tabId == null) {
      throw new Error('tabId is required for CDP attach');
    }
    await this._assertOwnedTab(tabId);

    if (this.attachedTabs.has(tabId)) {
      return;
    }
    if (this.pendingAttaches.has(tabId)) {
      return this.pendingAttaches.get(tabId);
    }

    const dbg = this._requireDebugger();
    const attachPromise = (async () => {
      try {
        await dbg.attach({ tabId }, CDP_PROTOCOL_VERSION);
        this.attachedTabs.add(tabId);
      } catch (err) {
        if (isAlreadyAttachedError(err)) {
          this.attachedTabs.add(tabId);
          return;
        }
        throw err;
      } finally {
        this.pendingAttaches.delete(tabId);
      }
    })();

    this.pendingAttaches.set(tabId, attachPromise);
    return attachPromise;
  }

  async detach(tabId) {
    if (tabId == null) {
      return;
    }
    this.attachedTabs.delete(tabId);
    this.pendingAttaches.delete(tabId);

    const dbg = this.chrome?.debugger;
    if (!dbg || typeof dbg.detach !== 'function') {
      return;
    }

    try {
      await dbg.detach({ tabId });
    } catch (err) {
      if (!isNotAttachedError(err)) {
        throw err;
      }
    }
  }

  async detachAll() {
    const tabIds = new Set([...this.attachedTabs, ...this.pendingAttaches.keys()]);
    const dbg = this.chrome?.debugger;

    if (dbg && typeof dbg.getTargets === 'function') {
      try {
        const targets = await dbg.getTargets();
        if (Array.isArray(targets)) {
          for (const target of targets) {
            if (target?.attached && target.tabId != null) {
              tabIds.add(target.tabId);
            }
          }
        }
      } catch {
        // Ignore target enumeration errors during cleanup
      }
    }

    await Promise.allSettled([...tabIds].map((tabId) => this.detach(tabId)));
    this.attachedTabs.clear();
    this.pendingAttaches.clear();
  }

  async sendCommand(tabId, method, params = {}) {
    await this._assertOwnedTab(tabId);
    if (!this.attachedTabs.has(tabId)) {
      await this.attach(tabId);
    }
    const dbg = this._requireDebugger();
    try {
      return await dbg.sendCommand({ tabId }, method, params);
    } catch (err) {
      if (isRetryableDetachError(err)) {
        this.attachedTabs.delete(tabId);
        await this.attach(tabId);
        try {
          return await dbg.sendCommand({ tabId }, method, params);
        } catch (retryErr) {
          if (isNotAttachedError(retryErr) || isRetryableDetachError(retryErr)) {
            this.attachedTabs.delete(tabId);
          }
          throw retryErr;
        }
      }
      if (isNotAttachedError(err)) {
        this.attachedTabs.delete(tabId);
      }
      throw err;
    }
  }

  async navigateAndWaitReady(tabId, url, options = {}) {
    await this._assertOwnedTab(tabId, 'navigateAndWaitReady');

    const rawUrl = typeof url === 'string' ? url.trim() : '';
    if (!rawUrl) {
      throw new Error('navigateAndWaitReady requires a non-empty http/https URL');
    }
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error(`Invalid URL for navigateAndWaitReady: ${url}`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Unsupported URL protocol for navigateAndWaitReady: ${parsed.protocol}`);
    }

    const signal = options?.signal;
    if (signal?.aborted) {
      const abortErr = new Error('Navigation aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const rawTimeout = options?.timeoutMs;
    const parsedTimeout = rawTimeout === undefined ? 15000 : Number(rawTimeout);
    const timeoutMs = Number.isFinite(parsedTimeout) ? Math.max(0, parsedTimeout) : 15000;

    const rawSettle = options?.settleMs;
    const parsedSettle = rawSettle === undefined ? 80 : Number(rawSettle);
    const settleMs = Number.isFinite(parsedSettle) ? Math.max(0, parsedSettle) : 80;

    const tabsApi = this.chrome?.tabs;
    let onUpdated = null;
    let onAbort = null;
    let timer = null;
    let completedTab = null;

    try {
      let resolveWait;
      let rejectWait;
      let settled = false;

      const waitPromise = new Promise((resolve, reject) => {
        resolveWait = (val) => {
          if (settled) return;
          settled = true;
          resolve(val);
        };
        rejectWait = (err) => {
          if (settled) return;
          settled = true;
          reject(err);
        };
      });
      waitPromise.catch(() => {});

      if (typeof tabsApi?.onUpdated?.addListener === 'function') {
        onUpdated = (updatedTabId, changeInfo, updatedTab) => {
          if (
            updatedTabId === tabId &&
            (changeInfo?.status === 'complete' || updatedTab?.status === 'complete')
          ) {
            resolveWait(updatedTab || { id: tabId, url: rawUrl, status: 'complete' });
          }
        };
        tabsApi.onUpdated.addListener(onUpdated);
      }

      if (signal && typeof signal.addEventListener === 'function') {
        onAbort = () => {
          const err = new Error('Navigation aborted');
          err.name = 'AbortError';
          rejectWait(err);
        };
        signal.addEventListener('abort', onAbort, { once: true });
      }

      if (typeof tabsApi?.update === 'function') {
        const updated = await tabsApi.update(tabId, { url: rawUrl });
        if (signal?.aborted) {
          return await waitPromise;
        }
        if (typeof tabsApi.get === 'function') {
          const latest = await tabsApi.get(tabId).catch(() => null);
          if (latest?.status === 'complete') {
            resolveWait(latest);
          }
        }
        if (!settled && updated?.status === 'complete') {
          resolveWait(updated);
        }
      } else {
        await this.sendCommand(tabId, 'Page.navigate', { url: rawUrl });
        if (signal?.aborted) {
          return await waitPromise;
        }
        if (typeof tabsApi?.get === 'function') {
          const latest = await tabsApi.get(tabId).catch(() => null);
          if (latest?.status === 'complete') {
            resolveWait(latest);
          }
        } else {
          resolveWait({ id: tabId, url: rawUrl, status: 'complete' });
        }
      }

      if (!settled) {
        if (typeof tabsApi?.onUpdated?.addListener !== 'function') {
          const latest = typeof tabsApi?.get === 'function'
            ? await tabsApi.get(tabId).catch(() => null)
            : null;
          resolveWait(latest || { id: tabId, url: rawUrl, status: 'complete' });
        } else {
          timer = setTimeout(async () => {
            const latest = typeof tabsApi?.get === 'function'
              ? await tabsApi.get(tabId).catch(() => null)
              : null;
            resolveWait(latest || { id: tabId, url: rawUrl, status: 'timeout' });
          }, timeoutMs);
        }
      }

      completedTab = await waitPromise;
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (onUpdated && typeof tabsApi?.onUpdated?.removeListener === 'function') {
        tabsApi.onUpdated.removeListener(onUpdated);
      }
      if (onAbort && signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
    }

    if (signal?.aborted) {
      const abortErr = new Error('Navigation aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    if (settleMs > 0) {
      await shortSettle(settleMs);
    }

    return completedTab;
  }

  async clickAt(tabId, x, y) {
    await this._assertOwnedTab(tabId);
    const px = parseFiniteCoord(x);
    const py = parseFiniteCoord(y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) {
      throw new Error(`Invalid click coordinates: (${x}, ${y})`);
    }

    await this.sendCommand(tabId, 'Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: px,
      y: py,
      button: 'none',
      buttons: 0
    });
    await this.sendCommand(tabId, 'Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: px,
      y: py,
      button: 'left',
      buttons: 1,
      clickCount: 1
    });
    await this.sendCommand(tabId, 'Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: px,
      y: py,
      button: 'left',
      buttons: 0,
      clickCount: 1
    });
  }

  async typeText(tabId, text, targetCoords, options = {}) {
    await this._assertOwnedTab(tabId, 'typeText');

    let clickedToFocus = false;
    if (targetCoords && typeof targetCoords === 'object') {
      const tx = targetCoords.x ?? targetCoords.cx;
      const ty = targetCoords.y ?? targetCoords.cy;
      if (tx != null || ty != null) {
        await this.clickAt(tabId, tx, ty);
        clickedToFocus = true;
      }
    }

    const defaultMicroDelay = (options?.humanize || options?.pressEnter) ? 25 : 0;
    const rawMicroDelay = options?.microDelayMs;
    const parsedMicroDelay = rawMicroDelay === undefined ? defaultMicroDelay : Number(rawMicroDelay);
    const microDelayMs = Number.isFinite(parsedMicroDelay) ? Math.max(0, parsedMicroDelay) : defaultMicroDelay;

    if (clickedToFocus && microDelayMs > 0) {
      await shortSettle(microDelayMs);
    }

    if (options?.clear || targetCoords?.clear) {
      await this.pressKey(tabId, 'Ctrl+A+Backspace');
      if (microDelayMs > 0) {
        await shortSettle(microDelayMs);
      }
    }

    const value = text == null ? '' : String(text);
    if (value.length > 0) {
      await this.sendCommand(tabId, 'Input.insertText', {
        text: value
      });
    }

    if (options?.pressEnter === true) {
      const rawEnterDelay = options?.enterDelayMs;
      const parsedEnterDelay = rawEnterDelay === undefined ? 30 : Number(rawEnterDelay);
      const enterDelayMs = Number.isFinite(parsedEnterDelay) ? Math.max(0, parsedEnterDelay) : 30;
      if (enterDelayMs > 0) {
        await shortSettle(enterDelayMs);
      }
      await this.pressKey(tabId, 'Enter');
    }
  }

  async _dispatchSingleKey(tabId, keySpec) {
    const basePayload = {
      modifiers: keySpec.modifiers ?? 0,
      key: keySpec.key,
      code: keySpec.code,
      windowsVirtualKeyCode: keySpec.windowsVirtualKeyCode,
      nativeVirtualKeyCode: keySpec.nativeVirtualKeyCode
    };

    await this.sendCommand(tabId, 'Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      ...basePayload,
      ...(keySpec.text ? { text: keySpec.text, unmodifiedText: keySpec.unmodifiedText ?? keySpec.text } : {})
    });

    if (keySpec.text) {
      await this.sendCommand(tabId, 'Input.dispatchKeyEvent', {
        type: 'char',
        ...basePayload,
        text: keySpec.text,
        unmodifiedText: keySpec.unmodifiedText ?? keySpec.text
      });
    }

    await this.sendCommand(tabId, 'Input.dispatchKeyEvent', {
      type: 'keyUp',
      ...basePayload
    });
  }

  async pressKey(tabId, keyCombo) {
    await this._assertOwnedTab(tabId);

    const raw = String(keyCombo ?? '');
    const normalized = raw === ' ' ? 'Space' : raw.trim();
    if (!normalized) {
      throw new Error('keyCombo is required');
    }

    if (/^ctrl\+a\+backspace$/i.test(normalized)) {
      await this._dispatchSingleKey(tabId, KEY_DEFINITIONS['Ctrl+A']);
      await this._dispatchSingleKey(tabId, KEY_DEFINITIONS.Backspace);
      return;
    }

    if (/^ctrl\+a\+delete$/i.test(normalized)) {
      await this._dispatchSingleKey(tabId, KEY_DEFINITIONS['Ctrl+A']);
      await this._dispatchSingleKey(tabId, KEY_DEFINITIONS.Delete);
      return;
    }

    const keySpec = resolveKeySpec(normalized);
    if (keySpec) {
      await this._dispatchSingleKey(tabId, keySpec);
      return;
    }

    throw new Error(`Unsupported key combo: ${keyCombo}`);
  }

  async smoothScroll(tabId, directionOrDelta = 'down', options = {}) {
    await this._assertOwnedTab(tabId, 'smoothScroll');

    let deltaY;
    if (typeof directionOrDelta === 'number' && Number.isFinite(directionOrDelta)) {
      deltaY = directionOrDelta;
    } else if (String(directionOrDelta).toLowerCase() === 'up') {
      deltaY = -520;
    } else {
      deltaY = 520;
    }

    const parsedX = parseFiniteCoord(options?.x);
    const parsedY = parseFiniteCoord(options?.y);
    const x = Number.isFinite(parsedX) ? parsedX : 200;
    const y = Number.isFinite(parsedY) ? parsedY : 200;

    const rawSettle = options?.settleMs;
    const parsedSettle = rawSettle === undefined ? 80 : Number(rawSettle);
    const settleMs = Number.isFinite(parsedSettle) ? Math.max(0, parsedSettle) : 80;

    const rawSteps = options?.steps;
    const parsedSteps = rawSteps === undefined ? 1 : Number(rawSteps);
    const steps = Number.isFinite(parsedSteps) ? Math.max(1, Math.min(20, Math.round(parsedSteps))) : 1;

    const rawStepDelay = options?.stepDelayMs;
    const parsedStepDelay = rawStepDelay === undefined ? 25 : Number(rawStepDelay);
    const stepDelayMs = Number.isFinite(parsedStepDelay) ? Math.max(0, parsedStepDelay) : 25;

    let remaining = deltaY;
    try {
      for (let i = 0; i < steps; i++) {
        const isLast = i === steps - 1;
        const stepDeltaY = isLast ? remaining : Math.round(deltaY / steps);
        await this.sendCommand(tabId, 'Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x,
          y,
          deltaX: 0,
          deltaY: stepDeltaY
        });
        remaining -= stepDeltaY;
        if (!isLast && stepDelayMs > 0) {
          await shortSettle(stepDelayMs);
        }
      }
    } catch (err) {
      if (err?.code === 'UNOWNED_TAB_BLOCKED') {
        throw err;
      }
      await this.sendCommand(tabId, 'Runtime.evaluate', {
        expression: `window.scrollBy({ top: ${Number(remaining)}, behavior: 'auto' })`,
        returnByValue: true
      });
    }

    await shortSettle(settleMs);
  }
}

export function createCdpDriver(chromeApi = globalThis.chrome, options = {}) {
  return new CdpDriver(chromeApi, options);
}
