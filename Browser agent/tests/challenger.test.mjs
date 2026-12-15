import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import {
  parseJsonResponse,
  TokenBucketRateLimiter,
  callModel
} from '../lib/api-router.js';
import { CdpDriver } from '../lib/cdp-driver.js';
import { SwarmOrchestrator, setupChromeListeners } from '../background.js';
import { createMockChrome, createMockFetch, createMockDom, MockElement } from './mocks.mjs';

const CONTENT_JS_PATH = path.resolve('E:/Browser agent/content.js');

function loadContentWithGlobals(domOptions = {}) {
  const source = fs.readFileSync(CONTENT_JS_PATH, 'utf8');
  const dom = createMockDom(domOptions);
  const chromeApi = createMockChrome();

  const context = vm.createContext({
    console,
    Math,
    URL,
    Set,
    Map,
    Array,
    Object,
    JSON,
    String,
    Number,
    Boolean,
    Error,
    Promise,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    window: dom.window,
    document: dom.document,
    location: dom.window.location,
    innerWidth: dom.window.innerWidth,
    innerHeight: dom.window.innerHeight,
    scrollY: dom.window.scrollY,
    getComputedStyle: dom.window.getComputedStyle,
    CSSStyleSheet: dom.CSSStyleSheet,
    chrome: chromeApi
  });
  context.globalThis = context;
  context.self = context;

  vm.runInContext(source, context);
  return { api: context.__KURSOR_VISION__, legacyApi: context.__SWARM_DOM_VISION__, context, dom };
}

test('parseJsonResponse recovers JSON containing nested code fences inside prose', () => {
  const proseWithNestedFence =
    'Here is the plan:\n```json\n{"thought":"use ```js\\nconsole.log(1)\\n```","action":"done","summary":"ok"}\n```\nDone!';
  const parsed = parseJsonResponse(proseWithNestedFence);
  assert.equal(parsed.action, 'done');
  assert.equal(parsed.summary, 'ok');
});

test('concurrent callModel calls race TokenBucket and fail over cleanly on HTTP 429', async () => {
  let now = 10_000;
  const limiter = new TokenBucketRateLimiter({
    capacities: { gemini: 2, nvidia: 10, openrouter: 10 },
    refillRatesPerSec: { gemini: 0.5, nvidia: 1, openrouter: 1 },
    nowFn: () => now
  });

  let geminiCalls = 0;
  let nvidiaCalls = 0;
  const fetchMock = createMockFetch((call) => {
    if (call.url.includes('generativelanguage.googleapis.com')) {
      geminiCalls++;
      if (geminiCalls === 2) {
        return { status: 429, headers: { 'Retry-After': '5' }, body: { error: '429' } };
      }
      return { status: 200, body: { candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] } };
    }
    nvidiaCalls++;
    return { status: 200, body: { choices: [{ message: { content: '{"ok":true}' } }] } };
  });

  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      callModel({
        provider: 'gemini',
        model: 'gemini-4-hydrogen',
        messages: [{ role: 'user', content: 'go' }],
        keys: { gemini: 'AIza-1', nvidia: 'nvapi-1', openrouter: '' },
        autoFailover: true,
        rateLimiter: limiter,
        fetchImpl: fetchMock,
        sleepFn: async () => {}
      })
    )
  );

  assert.equal(results.length, 5);
  assert.ok(results.every((r) => r.parsed?.ok === true));
  assert.equal(geminiCalls, 2);
  assert.equal(nvidiaCalls, 4);
});

test('callModel aborts promptly when AbortSignal triggers mid-429 backoff', async () => {
  const ac = new AbortController();
  const fetchMock = createMockFetch([
    { status: 429, headers: { 'Retry-After': '10' }, body: {} }
  ]);

  const promise = callModel({
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    messages: [{ role: 'user', content: 'hi' }],
    keys: { gemini: 'AIza-1' },
    autoFailover: false,
    rateLimiter: new TokenBucketRateLimiter(),
    fetchImpl: fetchMock,
    signal: ac.signal
  });

  setTimeout(() => ac.abort('User stopped'), 25);
  await assert.rejects(() => promise, (err) => err?.name === 'AbortError');
});

test('REGRESSION: callModel with autoFailover=false does not double-sleep after short 429 backoff', async () => {
  let now = 10_000;
  const sleepDurations = [];
  const limiter = new TokenBucketRateLimiter({ nowFn: () => now });
  const fetchMock = createMockFetch([
    { status: 429, body: { error: 'rate limit' } },
    { status: 200, body: { candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] } }
  ]);

  const res = await callModel({
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    messages: [{ role: 'user', content: 'hi' }],
    keys: { gemini: 'AIza-1' },
    autoFailover: false,
    maxRetries: 2,
    baseBackoffMs: 500,
    rateLimiter: limiter,
    fetchImpl: fetchMock,
    sleepFn: async (ms) => {
      sleepDurations.push(ms);
      now += ms;
    },
    nowFn: () => now,
    randomFn: () => 0
  });

  assert.equal(res.parsed?.ok, true);
  assert.equal(
    sleepDurations.length,
    1,
    `Expected single 500ms backoff sleep without extra waitForSlot delay, got ${JSON.stringify(sleepDurations)}`
  );
});

test('CdpDriver clears pendingAttaches on attach rejection and validates coordinates', async () => {
  let attempts = 0;
  const mockChrome = createMockChrome();
  const origAttach = mockChrome.debugger.attach;
  mockChrome.debugger.attach = async (target, ver) => {
    attempts++;
    if (attempts === 1) {
      await new Promise((r) => setTimeout(r, 10));
      throw new Error('Cannot attach to target');
    }
    return origAttach(target, ver);
  };

  const driver = new CdpDriver(mockChrome);
  const [r1, r2] = await Promise.allSettled([driver.attach(1), driver.attach(1)]);
  assert.equal(r1.status, 'rejected');
  assert.equal(r2.status, 'rejected');

  await driver.attach(1);
  assert.equal(driver.attachedTabs.has(1), true);
  await assert.rejects(() => driver.clickAt(1, NaN, 10), /Invalid click coordinates/);
});

test('REGRESSION: content.js extracts baseVal/href string for SVGAElement (SVGAnimatedString)', () => {
  const svgLink = new MockElement({
    tagName: 'a',
    text: 'SVG Link',
    rect: { left: 10, top: 10, width: 50, height: 20 }
  });
  svgLink._attrs.set('href', 'https://svg.example/path');
  svgLink.href = { baseVal: 'https://svg.example/path', animVal: 'https://svg.example/path' };

  const { api } = loadContentWithGlobals({
    url: 'https://example.com',
    elements: [svgLink]
  });

  const scan = api.scanDom();
  const item = scan.elements.find((e) => e.text === 'SVG Link');
  assert.ok(item, 'SVG <a> element should be scanned');
  assert.equal(item.href, 'https://svg.example/path');
});

test('REGRESSION: content.js highlightTarget falls back to cached rect when element becomes detached', () => {
  const btn = new MockElement({
    tagName: 'BUTTON',
    text: 'Target',
    rect: { left: 50, top: 60, width: 100, height: 40 }
  });
  const { api } = loadContentWithGlobals({
    url: 'https://example.com',
    elements: [btn]
  });

  api.scanDom();
  btn.remove();
  btn.isConnected = false;
  btn._rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };

  const hl = api.highlightTarget({ elementId: 1, actionLabel: 'Click #1' });
  assert.equal(hl.ok, true);
  assert.equal(hl.rect.w, 100);
  assert.equal(hl.rect.h, 40);
  assert.equal(hl.rect.cx, 100);
  assert.equal(hl.rect.cy, 80);
});

test('SwarmOrchestrator isolates single worker exception across 3 parallel workers', async () => {
  const chromeApi = createMockChrome({
    initialLocalStorage: {
      swarm_api_keys: { gemini: 'AIza-key' },
      swarm_routing_config: { maxWorkers: 3, maxStepsPerWorker: 3 }
    },
    onTabMessage(_tabId, msg, tab) {
      if (msg.type === 'SCAN_DOM') {
        if (tab.url.includes('site-2')) {
          throw new Error('Simulated tab 2 crash');
        }
        return {
          ok: true,
          url: tab.url,
          title: tab.title,
          domHash: 'hash1',
          scrollPercent: 0,
          viewport: { width: 1280, height: 720 },
          elements: [
            {
              id: 1,
              tag: 'button',
              role: '',
              type: '',
              text: 'Go',
              placeholder: '',
              ariaLabel: '',
              href: '',
              rect: { x: 10, y: 10, w: 50, h: 20, cx: 35, cy: 20 },
              disabled: false,
              valuePreview: ''
            }
          ]
        };
      }
      return { ok: true };
    }
  });

  const orchestrator = new SwarmOrchestrator({
    chromeApi,
    settleMs: 0,
    autoCloseDelayMs: 0,
    callModelFn: async ({ messages }) => {
      const txt = JSON.stringify(messages);
      if (!txt.includes('hash1')) {
        return {
          providerUsed: 'gemini',
          modelUsed: 'gemini-4-hydrogen',
          parsed: {
            summary: '3-way split',
            subtasks: [
              { workerId: 'w1', objective: 'o1', startUrl: 'https://site-1.example' },
              { workerId: 'w2', objective: 'o2', startUrl: 'https://site-2.example' },
              { workerId: 'w3', objective: 'o3', startUrl: 'https://site-3.example' }
            ]
          }
        };
      }
      return {
        providerUsed: 'gemini',
        modelUsed: 'gemini-3.1-flash-lite',
        parsed: {
          thought: 'finish',
          action: 'done',
          summary: `Done ${txt.includes('site-1') ? '1' : '3'}`
        }
      };
    }
  });

  const res = await orchestrator.startSwarm({ goal: '3 sites', maxWorkers: 3 });
  assert.equal(res.state.status, 'completed');
  assert.equal(res.state.workers[0].status, 'completed');
  assert.equal(res.state.workers[1].status, 'error');
  assert.equal(res.state.workers[2].status, 'completed');
});

test('REGRESSION: STOP_ALL during planning + immediate relaunch does not let aborted run clobber new run state', async () => {
  const chromeApi = createMockChrome({
    initialLocalStorage: { swarm_api_keys: { gemini: 'AIza-key' } },
    onTabMessage: () => ({
      ok: true,
      url: 'https://example.com',
      title: 'Ex',
      domHash: 'h1',
      scrollPercent: 0,
      viewport: { width: 1280, height: 720 },
      elements: []
    })
  });

  let planCallCount = 0;
  const orchestrator = new SwarmOrchestrator({
    chromeApi,
    settleMs: 0,
    autoCloseDelayMs: 0,
    callModelFn: async ({ messages }) => {
      const txt = JSON.stringify(messages);
      if (txt.includes('Goal 1')) {
        planCallCount++;
        await new Promise((r) => setTimeout(r, 40));
        const err = new Error('Aborted');
        err.name = 'AbortError';
        throw err;
      }
      if (!txt.includes('h1')) {
        return {
          providerUsed: 'gemini',
          modelUsed: 'gemini-4-hydrogen',
          parsed: {
            summary: 'Run 2',
            subtasks: [{ workerId: 'w1', objective: 'o', startUrl: 'https://example.com' }]
          }
        };
      }
      return {
        providerUsed: 'gemini',
        modelUsed: 'gemini-3.1-flash-lite',
        parsed: { thought: 'done', action: 'done', summary: 'Run 2 finished' }
      };
    }
  });

  const run1 = await orchestrator.startSwarmBackground({ goal: 'Goal 1' });
  assert.equal(run1.state.status, 'planning');

  const stopRes = await orchestrator.stopAll();
  assert.equal(stopRes.state.status, 'stopped');

  const run2 = await orchestrator.startSwarmBackground({ goal: 'Goal 2' });
  await new Promise((r) => setTimeout(r, 100));

  const finalState = orchestrator.getState();
  assert.equal(planCallCount, 1);
  assert.equal(finalState.runId, run2.runId);
  assert.equal(finalState.goal, 'Goal 2');
  assert.equal(finalState.status, 'completed');
});

test('REGRESSION: content.js sets window.__kursorInjected idempotently and excludes pre-existing #kursor-vision-root', () => {
  const preExistingHost = new MockElement({
    tagName: 'DIV',
    id: 'kursor-vision-root',
    rect: { left: 0, top: 0, width: 1280, height: 720 }
  });
  preExistingHost.appendChild(new MockElement({
    tagName: 'BUTTON',
    text: 'Hidden Overlay Control',
    rect: { left: 10, top: 10, width: 100, height: 30 }
  }));

  const { api, legacyApi, context } = loadContentWithGlobals({
    url: 'https://example.com',
    elements: [preExistingHost]
  });

  assert.equal(context.window.__kursorInjected, true);
  assert.equal(api, legacyApi);
  const scan = api.scanDom();
  assert.equal(scan.elements.length, 0);
});

test('REGRESSION: empty 200 responses trigger instant failover during 3-worker parallel swarm execution', async () => {
  const chromeApi = createMockChrome({
    initialLocalStorage: {
      swarm_api_keys: {
        gemini: 'AIza-key',
        nvidia: 'nvapi-key',
        openrouter: 'sk-or-key'
      },
      swarm_routing_config: {
        commanderProvider: 'gemini',
        commanderModel: 'gemini-4-hydrogen',
        workerProvider: 'gemini',
        workerModel: 'gemini-3.1-flash-lite',
        autoFailover: true,
        maxParallelTabs: 3,
        multiModelRotation: true,
        autoCloseAgentTabs: false,
        maxStepsPerWorker: 4
      }
    },
    onTabMessage(_tabId, msg, tab) {
      if (msg.type === 'SCAN_DOM') {
        return {
          ok: true,
          url: tab.url,
          title: tab.title,
          domHash: `e200-${tab.url}`,
          scrollPercent: 0,
          viewport: { width: 1280, height: 720 },
          pageText: `Page content for ${tab.url}`,
          elements: []
        };
      }
      return { ok: true };
    }
  });

  const fetchMock = createMockFetch((call) => {
    const bodyStr = JSON.stringify(call.bodyJson ?? {});
    const isCommander = !bodyStr.includes('e200-');

    if (isCommander) {
      return {
        status: 200,
        body: {
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  {
                    text: JSON.stringify({
                      summary: '3-site parallel check',
                      subtasks: [
                        { workerId: 'worker-1', objective: 'Check A', startUrl: 'https://a.example' },
                        { workerId: 'worker-2', objective: 'Check B', startUrl: 'https://b.example' },
                        { workerId: 'worker-3', objective: 'Check C', startUrl: 'https://c.example' }
                      ]
                    })
                  }
                ]
              }
            }
          ]
        }
      };
    }

    // Worker calls: Gemini returns raw empty HTTP 200 body; NVIDIA returns empty choices content; OpenRouter succeeds
    if (call.url.includes('generativelanguage.googleapis.com')) {
      return { status: 200, body: '' };
    }
    if (call.url.includes('integrate.api.nvidia.com')) {
      return { status: 200, body: { choices: [{ message: { content: '   ' } }] } };
    }
    return {
      status: 200,
      body: {
        choices: [
          {
            message: {
              content: JSON.stringify({
                action: 'done',
                result: `Extracted via failover from ${bodyStr.match(/https:\/\/[a-c]\.example/)?.[0] || 'tab'}`
              })
            }
          }
        ]
      }
    };
  });

  const orchestrator = new SwarmOrchestrator({
    chromeApi,
    fetchImpl: fetchMock,
    stepDelayMs: 0,
    settleMs: 0,
    autoCloseDelayMs: 0,
    sleepFn: async () => {}
  });

  const res = await orchestrator.startSwarm({
    goal: 'Check https://a.example https://b.example https://c.example',
    maxParallelTabs: 3
  });

  assert.equal(res.state.status, 'completed');
  assert.equal(res.state.workers.length, 3);
  assert.ok(res.state.workers.every((w) => w.status === 'completed'));
  assert.ok(res.state.workers.some((w) => w.providerUsed === 'openrouter'));
  assert.ok(
    res.state.rateLimitEvents.some((e) => /empty 200/i.test(e.message)),
    'Expected empty 200 event recorded in rateLimitEvents'
  );
  assert.ok(
    res.state.timeline.some((t) => t.badge === 'FAILOVER' && /empty 200/i.test(t.message)),
    'Expected FAILOVER timeline entry for empty 200'
  );
});

test('REGRESSION: useCurrentTab=true with autoCloseAgentTabs=true and closeAgentTabs never closes active user tab', async () => {
  const chromeApi = createMockChrome({
    initialTabs: [
      {
        id: 1,
        windowId: 1,
        active: true,
        url: 'https://user-active.example',
        title: 'Active User Tab',
        favIconUrl: '',
        status: 'complete'
      }
    ],
    initialLocalStorage: {
      swarm_api_keys: { gemini: 'AIza-key' },
      swarm_routing_config: { maxParallelTabs: 2, autoCloseAgentTabs: true }
    },
    onTabMessage(_tabId, msg, tab) {
      if (msg.type === 'SCAN_DOM') {
        return {
          ok: true,
          url: tab.url,
          title: tab.title,
          domHash: 'cur-1',
          scrollPercent: 0,
          viewport: { width: 1280, height: 720 },
          elements: []
        };
      }
      return { ok: true };
    }
  });

  const orchestrator = new SwarmOrchestrator({
    chromeApi,
    stepDelayMs: 0,
    settleMs: 0,
    autoCloseDelayMs: 0,
    callModelFn: async ({ messages }) => {
      const txt = JSON.stringify(messages);
      if (!txt.includes('cur-1')) {
        return {
          providerUsed: 'gemini',
          modelUsed: 'gemini-4-hydrogen',
          parsed: {
            summary: 'Use current tab + 1 background tab',
            subtasks: [
              { workerId: 'worker-1', objective: 'Active tab work', startUrl: 'https://user-active.example' },
              { workerId: 'worker-2', objective: 'Second tab work', startUrl: 'https://second.example' }
            ]
          }
        };
      }
      return {
        providerUsed: 'gemini',
        modelUsed: 'gemini-3.1-flash-lite',
        parsed: { action: 'done', result: 'Done' }
      };
    }
  });

  const res = await orchestrator.startSwarm({
    goal: 'Work on current tab and second site',
    useCurrentTab: true,
    maxParallelTabs: 2,
    autoCloseAgentTabs: true
  });

  assert.equal(res.state.status, 'completed');
  assert.equal(res.state.workers[0].tabId, 1);
  const bgTabId = res.state.workers[1].tabId;
  assert.notEqual(bgTabId, 1);

  // autoCloseAgentTabs must not close anything when useCurrentTab is true
  assert.equal(chromeApi._calls.tabsRemove.length, 0);
  assert.equal(chromeApi._tabs.has(1), true, 'User active tab 1 must remain open');
  assert.equal(chromeApi._tabs.has(bgTabId), true);

  // Manual closeAgentTabs() may close background tab 2, but MUST NEVER close _activeUserTabId (tab 1)
  const manualClose = await orchestrator.closeAgentTabs();
  assert.equal(manualClose.closedTabIds.includes(1), false, 'closeAgentTabs must never close _activeUserTabId');
  assert.deepEqual(manualClose.closedTabIds, [bgTabId]);
  assert.equal(chromeApi._tabs.has(1), true, 'User active tab 1 must still remain open after closeAgentTabs');
  assert.equal(chromeApi._tabs.has(bgTabId), false);
});

test('REGRESSION: STOP_SWARM cleanup closes owned tabs and superseded-run guard prevents aborted timer from closing new run tabs', async () => {
  // Part A: STOP_SWARM message handler via setupChromeListeners
  const sendRuntimeMessage = (api, message) =>
    new Promise((resolve) => {
      let settled = false;
      const sendResponse = (res) => {
        if (!settled) {
          settled = true;
          resolve(res);
        }
      };
      const results = api.runtime.onMessage._emitAsync(message, {}, sendResponse);
      if (!results.includes(true)) {
        Promise.all(results).then(() => {
          if (!settled) resolve(undefined);
        });
      }
    });

  let releaseScan;
  const chromeListenerApi = createMockChrome({
    initialLocalStorage: {
      swarm_api_keys: { gemini: 'AIza-key' },
      swarm_routing_config: { maxParallelTabs: 2, autoCloseAgentTabs: true }
    },
    async onTabMessage(_tabId, msg, tab) {
      if (msg.type === 'SCAN_DOM') {
        await new Promise((r) => {
          if (!releaseScan) releaseScan = r;
        });
        return {
          ok: true,
          url: tab.url,
          title: tab.title,
          domHash: 'stop-1',
          scrollPercent: 0,
          viewport: { width: 1280, height: 720 },
          elements: []
        };
      }
      return { ok: true };
    }
  });

  const origChrome = globalThis.chrome;
  const origFetch = globalThis.fetch;
  globalThis.chrome = chromeListenerApi;
  globalThis.fetch = createMockFetch(() => ({
    status: 200,
    body: {
      candidates: [
        {
          content: {
            role: 'model',
            parts: [
              {
                text: JSON.stringify({
                  summary: 'Two tab run',
                  subtasks: [
                    { workerId: 'worker-1', objective: 'A', startUrl: 'https://a.example' },
                    { workerId: 'worker-2', objective: 'B', startUrl: 'https://b.example' }
                  ]
                })
              }
            ]
          }
        }
      ]
    }
  }));

  try {
    const listenerOrch = setupChromeListeners();
    listenerOrch.autoCloseDelayMs = 0;
    listenerOrch.settleMs = 0;

    const startRes = await sendRuntimeMessage(chromeListenerApi, {
      type: 'START_SWARM',
      goal: 'Stop swarm test',
      maxParallelTabs: 2
    });
    assert.equal(startRes.ok, true);

    for (let i = 0; i < 40 && chromeListenerApi._calls.tabsCreate.length < 2; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(chromeListenerApi._calls.tabsCreate.length, 2);

    const stopRes = await sendRuntimeMessage(chromeListenerApi, { type: 'STOP_SWARM' });
    assert.equal(stopRes.ok, true);
    assert.equal(stopRes.state.status, 'stopped');
    assert.equal(chromeListenerApi._tabs.has(1), true, 'Personal tab 1 must remain open on STOP_SWARM');
    assert.equal(chromeListenerApi._tabs.size, 1, 'STOP_SWARM must close all owned agent tabs');
    assert.equal(chromeListenerApi._attachedTabs.size, 0);
  } finally {
    globalThis.chrome = origChrome;
    globalThis.fetch = origFetch;
  }

  // Part B: Superseded-run guard on _autoCloseOwnedTabs timer
  const chromeApi = createMockChrome({
    initialLocalStorage: {
      swarm_api_keys: { gemini: 'AIza-key' },
      swarm_routing_config: { maxParallelTabs: 2, autoCloseAgentTabs: true }
    },
    onTabMessage(_tabId, msg, tab) {
      if (msg.type === 'SCAN_DOM') {
        return {
          ok: true,
          url: tab.url,
          title: tab.title,
          domHash: 'sup-1',
          scrollPercent: 0,
          viewport: { width: 1280, height: 720 },
          elements: []
        };
      }
      return { ok: true };
    }
  });

  let run1GateResolve;
  const run1Gate = new Promise((r) => { run1GateResolve = r; });
  let releaseDelay;
  const delayEntered = new Promise((r) => {
    let notified = false;
    chromeApi._onDelayStart = () => {
      if (!notified) {
        notified = true;
        r();
      }
    };
  });

  const orchestrator = new SwarmOrchestrator({
    chromeApi,
    stepDelayMs: 0,
    settleMs: 0,
    autoCloseDelayMs: 60,
    sleepFn: async (ms) => {
      if (ms === 60) {
        chromeApi._onDelayStart?.();
        await new Promise((r) => { releaseDelay = r; });
      }
    },
    callModelFn: async ({ messages }) => {
      const txt = JSON.stringify(messages);
      if (txt.includes('Run 1')) {
        return {
          providerUsed: 'gemini',
          modelUsed: 'gemini-4-hydrogen',
          parsed: {
            summary: 'Run 1',
            subtasks: [
              { workerId: 'worker-1', objective: 'R1-A', startUrl: 'https://r1a.example' },
              { workerId: 'worker-2', objective: 'R1-B', startUrl: 'https://r1b.example' }
            ]
          }
        };
      }
      if (!txt.includes('sup-1')) {
        return {
          providerUsed: 'gemini',
          modelUsed: 'gemini-4-hydrogen',
          parsed: {
            summary: 'Run 2',
            subtasks: [
              { workerId: 'worker-1', objective: 'R2-A', startUrl: 'https://r2a.example' },
              { workerId: 'worker-2', objective: 'R2-B', startUrl: 'https://r2b.example' }
            ]
          }
        };
      }
      if (txt.includes('r1a.example') || txt.includes('r1b.example')) {
        await run1Gate;
      }
      return {
        providerUsed: 'gemini',
        modelUsed: 'gemini-3.1-flash-lite',
        parsed: { action: 'done', result: 'Run 2 ok' }
      };
    }
  });

  const run1 = await orchestrator.startSwarmBackground({ goal: 'Run 1', maxParallelTabs: 2 });
  for (let i = 0; i < 40 && chromeApi._calls.tabsCreate.length < 2; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  const run1TabIds = orchestrator.getState().workers.map((w) => w.tabId);
  assert.equal(run1TabIds.length, 2);

  // Stop Run 1 (starts _autoCloseOwnedTabs waiting on releaseDelay), then immediately start Run 2
  const stopPromise = orchestrator.stopAll();
  run1GateResolve();
  await delayEntered;

  // Disable auto-close on Run 2 so we can inspect Run 2's open tabs after Run 1's timer resolves
  const run2 = await orchestrator.startSwarmBackground({
    goal: 'Run 2',
    maxParallelTabs: 2,
    autoCloseAgentTabs: false
  });
  for (let i = 0; i < 50 && orchestrator.getState().status !== 'completed'; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  const run2TabIds = orchestrator.getState().workers.map((w) => w.tabId);
  assert.equal(run2TabIds.length, 2);

  // Release Run 1's delayed auto-close timer now that Run 2 is active/completed
  releaseDelay();
  await stopPromise;

  const finalState = orchestrator.getState();
  assert.equal(finalState.runId, run2.runId);
  assert.equal(finalState.status, 'completed');
  for (const id of run2TabIds) {
    assert.equal(chromeApi._tabs.has(id), true, `Superseded Run 1 timer must NOT close Run 2 tab ${id}`);
    assert.equal(orchestrator.ownedTabIds.has(id), true, `Run 2 tab ${id} must remain owned`);
  }
  assert.equal(chromeApi._tabs.has(1), true);
  assert.notEqual(run1.runId, run2.runId);
});
