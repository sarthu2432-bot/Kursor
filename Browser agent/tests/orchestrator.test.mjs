import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AntiLoopGuard,
  SwarmOrchestrator,
  createDefaultState,
  isEligibleUrl,
  sanitizeStartUrl,
  splitGoalFallback,
  synthesizeWorkerOutputs
} from '../background.js';
import { createMockChrome, createMockFetch } from './mocks.mjs';

test('AntiLoopGuard returns ok on 1st, hint on 2nd-3rd, and abort on >=4th identical url+domHash', () => {
  const guard = new AntiLoopGuard();
  const url = 'https://example.com/search';
  const hash = 'abcd1234';

  const r1 = guard.record(url, hash);
  assert.equal(r1.count, 1);
  assert.equal(r1.status, 'ok');
  assert.equal(r1.hint, null);

  const r2 = guard.record(url, hash);
  assert.equal(r2.count, 2);
  assert.equal(r2.status, 'hint');
  assert.match(r2.hint, /LOOP GUARD/i);

  const r3 = guard.record(url, hash);
  assert.equal(r3.count, 3);
  assert.equal(r3.status, 'hint');
  assert.match(r3.hint, /LOOP GUARD/i);

  const r4 = guard.record(url, hash);
  assert.equal(r4.count, 4);
  assert.equal(r4.status, 'abort');
  assert.match(r4.hint, /ABORT/i);

  // Different domHash starts fresh at 1
  const rOther = guard.record(url, 'ffff0000');
  assert.equal(rOther.count, 1);
  assert.equal(rOther.status, 'ok');
});

test('isEligibleUrl and sanitizeStartUrl enforce http(s) and block restricted Chrome/WebStore URLs', () => {
  assert.equal(isEligibleUrl('https://example.com/page'), true);
  assert.equal(isEligibleUrl('http://localhost:8080/app'), true);

  for (const blocked of [
    'chrome://extensions',
    'chrome://newtab',
    'devtools://devtools/bundled/inspector.html',
    'chrome-extension://abcdef/sidepanel.html',
    'edge://settings',
    'about:blank',
    'https://chrome.google.com/webstore/category/extensions',
    'https://chromewebstore.google.com/detail/test',
    'javascript:alert(1)',
    '',
    null
  ]) {
    assert.equal(isEligibleUrl(blocked), false, `Expected ineligible: ${blocked}`);
  }

  assert.equal(
    sanitizeStartUrl('https://en.wikipedia.org/wiki/WebGPU', 'https://example.com'),
    'https://en.wikipedia.org/wiki/WebGPU'
  );
  assert.equal(
    sanitizeStartUrl('chrome://newtab', 'https://news.ycombinator.com'),
    'https://news.ycombinator.com'
  );
  assert.equal(
    sanitizeStartUrl('about:blank', 'chrome://extensions'),
    'https://www.google.com'
  );
});

test('createDefaultState returns valid SwarmSnapshot defaults', () => {
  const state = createDefaultState();
  assert.equal(state.status, 'idle');
  assert.deepEqual(state.workers, []);
  assert.deepEqual(state.timeline, []);
  assert.deepEqual(state.rateLimitEvents, []);
});

test('SwarmOrchestrator splits goal across parallel tabs, waits for load, executes click->type->done, and persists snapshot without API keys', async () => {
  const scanCountByTab = new Map();

  const chromeApi = createMockChrome({
    newTabLoadDelayMs: 15,
    initialLocalStorage: {
      swarm_api_keys: {
        gemini: 'AIza-SUPER-SECRET-KEY',
        nvidia: '',
        openrouter: ''
      },
      swarm_routing_config: {
        commanderProvider: 'gemini',
        commanderModel: 'gemini-4-hydrogen',
        workerProvider: 'gemini',
        workerModel: 'gemini-3.1-flash-lite',
        autoFailover: true,
        maxWorkers: 2,
        maxStepsPerWorker: 8
      }
    },
    onTabMessage(tabId, message, tab) {
      if (message.type === 'SCAN_DOM') {
        const count = scanCountByTab.get(tabId) ?? 0;
        scanCountByTab.set(tabId, count + 1);

        if (count === 0) {
          return {
            ok: true,
            url: tab.url,
            title: tab.title,
            domHash: '1111aaaa',
            scrollPercent: 0,
            viewport: { width: 1280, height: 720 },
            elements: [
              {
                id: 1,
                tag: 'button',
                role: 'button',
                type: '',
                text: 'Start Step',
                placeholder: '',
                ariaLabel: '',
                href: '',
                rect: { x: 20, y: 20, w: 90, h: 32, cx: 65, cy: 36 },
                disabled: false,
                valuePreview: ''
              }
            ]
          };
        }
        if (count === 1) {
          return {
            ok: true,
            url: tab.url,
            title: tab.title,
            domHash: '2222bbbb',
            scrollPercent: 0,
            viewport: { width: 1280, height: 720 },
            elements: [
              {
                id: 2,
                tag: 'input',
                role: '',
                type: 'text',
                text: '',
                placeholder: 'Enter Query',
                ariaLabel: '',
                href: '',
                rect: { x: 20, y: 70, w: 200, h: 32, cx: 120, cy: 86 },
                disabled: false,
                valuePreview: ''
              }
            ]
          };
        }
        return {
          ok: true,
          url: tab.url,
          title: tab.title,
          domHash: '3333cccc',
          scrollPercent: 50,
          viewport: { width: 1280, height: 720 },
          elements: [
            {
              id: 3,
              tag: 'a',
              role: 'link',
              type: '',
              text: 'Results Ready',
              placeholder: '',
              ariaLabel: '',
              href: `${tab.url}/results`,
              rect: { x: 20, y: 120, w: 120, h: 24, cx: 80, cy: 132 },
              disabled: false,
              valuePreview: ''
            }
          ]
        };
      }
      if (message.type === 'HIGHLIGHT_TARGET') {
        return { ok: true, rect: message.payload?.rect };
      }
      if (message.type === 'CLEAR_OVERLAY') {
        return { ok: true };
      }
      return { ok: true };
    }
  });

  const fetchMock = createMockFetch((call) => {
    const userText = call.bodyJson?.contents?.[0]?.parts?.[0]?.text ?? '';
    let replyText;

    if (userText.includes('Results Ready')) {
      replyText = JSON.stringify({
        thought: 'Results are visible, complete task',
        action: 'done',
        summary: 'Found WebGPU info'
      });
    } else if (userText.includes('Enter Query')) {
      replyText = JSON.stringify({
        thought: 'Type WebGPU query',
        action: 'type',
        elementId: 2,
        text: 'WebGPU'
      });
    } else if (userText.includes('Start Step')) {
      replyText = JSON.stringify({
        thought: 'Click the Start Step button',
        action: 'click',
        elementId: 1
      });
    } else {
      replyText = JSON.stringify({
        summary: 'Research WebGPU across two sites in parallel',
        subtasks: [
          {
            workerId: 'worker-1',
            objective: 'Search Site A for WebGPU',
            startUrl: 'https://site-a.example'
          },
          {
            workerId: 'worker-2',
            objective: 'Search Site B for WebGPU',
            startUrl: 'https://site-b.example'
          }
        ]
      });
    }

    return {
      status: 200,
      body: {
        candidates: [{ content: { role: 'model', parts: [{ text: replyText }] } }],
        usageMetadata: { totalTokenCount: 50 }
      }
    };
  });

  const origChrome = globalThis.chrome;
  const origFetch = globalThis.fetch;
  globalThis.chrome = chromeApi;
  globalThis.fetch = fetchMock;

  try {
    const orchestrator = new SwarmOrchestrator({
      chrome: chromeApi,
      chromeApi,
      fetchImpl: fetchMock,
      stepDelayMs: 0,
      settleMs: 0,
      autoCloseDelayMs: 0
    });

    const snapshot = await orchestrator.startSwarm({
      goal: 'Research WebGPU on Site A and Site B',
      maxWorkers: 2
    });

    const finalState = orchestrator.getSnapshot?.() ?? orchestrator.getState?.() ?? snapshot;
    assert.equal(finalState.status, 'completed');
    assert.equal(finalState.workers.length, 2);
    assert.ok(finalState.workers.every((w) => w.status === 'completed'));

    // Verify workers ran in parallel on distinct background tabs & content script auto-injected
    const workerTabIds = new Set(finalState.workers.map((w) => w.tabId));
    assert.equal(workerTabIds.size, 2, 'Workers should run on distinct parallel tabs');
    assert.equal(workerTabIds.has(1), false, 'Default useCurrentTab:false must not hijack active tab 1');
    assert.ok(chromeApi._calls.tabsCreate.every((c) => c.active === false));
    assert.ok(chromeApi._calls.executeScript.length >= 2);

    // Verify "Kursor Agents" tab group & keepalive alarm lifecycle
    assert.ok(chromeApi._calls.tabsGroup.length >= 1, 'Background tabs must be grouped');
    assert.ok(
      chromeApi._calls.tabGroupsUpdate.some((g) => g.title === 'Kursor Agents' && g.color === 'green'),
      'Tab group must be named "Kursor Agents" with green color'
    );
    assert.ok(
      chromeApi._calls.alarmsCreate.some((a) => a.name === 'kursor-keepalive'),
      'Should create kursor-keepalive alarm'
    );
    assert.ok(
      chromeApi._calls.alarmsClear.includes('kursor-keepalive'),
      'Should clear kursor-keepalive alarm when run completes'
    );

    // Verify CDP actions executed (click + insertText)
    const mouseClicks = chromeApi._calls.debuggerCommands.filter(
      (c) => c.method === 'Input.dispatchMouseEvent' && c.params.type === 'mousePressed'
    );
    const typedCmds = chromeApi._calls.debuggerCommands.filter(
      (c) => c.method === 'Input.insertText' && c.params.text === 'WebGPU'
    );
    assert.ok(mouseClicks.length >= 2, 'Both workers should execute CDP click');
    assert.equal(typedCmds.length, 2, 'Both workers should execute CDP insertText');

    // Verify snapshot + kursor_session_state persisted to storage.session without exposing API keys
    const sessionDump = await chromeApi.storage.session.get(null);
    const sessionJson = JSON.stringify(sessionDump);
    assert.ok(Object.keys(sessionDump).length > 0, 'Should persist snapshot to storage.session');
    assert.ok(sessionDump.kursor_session_state, 'Should persist kursor_session_state');
    assert.equal(sessionDump.kursor_session_state.useCurrentTab, false);
    assert.deepEqual(
      sessionDump.kursor_session_state.workers.map((w) => w.label),
      ['Kursor 1', 'Kursor 2']
    );
    assert.equal(sessionJson.includes('AIza-SUPER-SECRET-KEY'), false);
  } finally {
    globalThis.chrome = origChrome;
    globalThis.fetch = origFetch;
  }
});

test('SwarmOrchestrator pauseSwarm/resumeSwarm barrier and stopAll abort + detachAll', async () => {
  let resolveScanGate;
  let scanBlocked = false;

  const chromeApi = createMockChrome({
    initialLocalStorage: {
      swarm_api_keys: { gemini: 'AIza-test-key', nvidia: '', openrouter: '' },
      swarm_routing_config: {
        commanderProvider: 'gemini',
        commanderModel: 'gemini-4-hydrogen',
        workerProvider: 'gemini',
        workerModel: 'gemini-3.1-flash-lite',
        autoFailover: true,
        maxWorkers: 1,
        maxStepsPerWorker: 5
      }
    },
    async onTabMessage(tabId, message, tab) {
      if (message.type === 'SCAN_DOM') {
        if (!scanBlocked) {
          scanBlocked = true;
          await new Promise((r) => {
            resolveScanGate = r;
          });
        }
        return {
          ok: true,
          url: tab.url,
          title: tab.title,
          domHash: 'aaaa1111',
          scrollPercent: 0,
          viewport: { width: 1280, height: 720 },
          elements: [
            {
              id: 1,
              tag: 'button',
              role: 'button',
              type: '',
              text: 'Step One',
              placeholder: '',
              ariaLabel: '',
              href: '',
              rect: { x: 10, y: 10, w: 80, h: 30, cx: 50, cy: 25 },
              disabled: false,
              valuePreview: ''
            }
          ]
        };
      }
      return { ok: true };
    }
  });

  let workerCalls = 0;
  const fetchMock = createMockFetch((call) => {
    const text = JSON.stringify(call.bodyJson ?? {});
    if (text.includes('Step One')) {
      workerCalls++;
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
                      thought: 'Keep waiting',
                      action: 'wait',
                      ms: 10
                    })
                  }
                ]
              }
            }
          ]
        }
      };
    }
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
                    summary: 'Single worker run',
                    subtasks: [
                      {
                        workerId: 'worker-1',
                        objective: 'Check page',
                        startUrl: 'https://example.com'
                      }
                    ]
                  })
                }
              ]
            }
          }
        ]
      }
    };
  });

  const origChrome = globalThis.chrome;
  const origFetch = globalThis.fetch;
  globalThis.chrome = chromeApi;
  globalThis.fetch = fetchMock;

  try {
    const orchestrator = new SwarmOrchestrator({
      chrome: chromeApi,
      chromeApi,
      fetchImpl: fetchMock,
      stepDelayMs: 0,
      settleMs: 0,
      autoCloseDelayMs: 0
    });

    const runPromise = orchestrator.startSwarm({
      goal: 'Long check',
      maxWorkers: 1
    });

    // Wait until the worker hits SCAN_DOM gate
    for (let i = 0; i < 40 && !resolveScanGate; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.ok(resolveScanGate, 'Worker should reach SCAN_DOM');

    // Pause while first step is in flight, then release scan gate
    await orchestrator.pauseSwarm();
    const pausedState = orchestrator.getSnapshot?.() ?? orchestrator.getState?.();
    assert.equal(pausedState.status, 'paused');

    resolveScanGate();
    await new Promise((r) => setTimeout(r, 30));
    const callsWhilePaused = workerCalls;
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(workerCalls, callsWhilePaused, 'Worker must stay paused until resumeSwarm');

    // Resume and let worker advance at least one step, then STOP_ALL
    await orchestrator.resumeSwarm();
    await new Promise((r) => setTimeout(r, 30));

    await orchestrator.stopAll();
    await runPromise.catch(() => {});

    const stoppedState = orchestrator.getSnapshot?.() ?? orchestrator.getState?.();
    assert.equal(stoppedState.status, 'stopped');
    assert.equal(chromeApi._attachedTabs.size, 0, 'stopAll must detach all debugger targets');
    assert.equal(orchestrator.ownedTabIds.size, 0, 'stopAll must clear ownedTabIds');
  } finally {
    globalThis.chrome = origChrome;
    globalThis.fetch = origFetch;
  }
});

test('SwarmOrchestrator enforces strict ownedTabIds isolation and supports useCurrentTab toggle', async () => {
  const chromeApi = createMockChrome({
    initialLocalStorage: {
      swarm_api_keys: { gemini: 'AIza-key' },
      swarm_routing_config: { maxWorkers: 2, maxStepsPerWorker: 3 }
    },
    onTabMessage(_tabId, msg, tab) {
      if (msg.type === 'SCAN_DOM') {
        return {
          ok: true,
          url: tab.url,
          title: tab.title,
          domHash: 'iso1',
          scrollPercent: 0,
          viewport: { width: 1280, height: 720 },
          elements: []
        };
      }
      return { ok: true };
    }
  });

  // 1. Default useCurrentTab: false never queries active tab and blocks unowned tab 1
  const origQuery = chromeApi.tabs.query;
  let activeQueryCalls = 0;
  chromeApi.tabs.query = async (q) => {
    if (q?.active) activeQueryCalls++;
    return origQuery(q);
  };

  const orchIsolated = new SwarmOrchestrator({
    chromeApi,
    stepDelayMs: 0,
    settleMs: 0,
    autoCloseDelayMs: 0,
    callModelFn: async ({ messages }) => {
      const txt = JSON.stringify(messages);
      if (!txt.includes('iso1')) {
        return {
          providerUsed: 'gemini',
          modelUsed: 'gemini-4-hydrogen',
          parsed: {
            summary: 'Isolated run',
            subtasks: [{ workerId: 'worker-1', objective: 'Check', startUrl: 'https://isolated.example' }]
          }
        };
      }
      return {
        providerUsed: 'gemini',
        modelUsed: 'gemini-3.1-flash-lite',
        parsed: { action: 'done', summary: 'Isolated ok' }
      };
    }
  });

  await assert.rejects(() => orchIsolated.scanTabDom(1), /unowned tabId 1/i);
  await assert.rejects(() => orchIsolated.cdpDriver.clickAt(1, 10, 10), (err) => err?.code === 'UNOWNED_TAB_BLOCKED');

  const isolatedRes = await orchIsolated.startSwarm({ goal: 'Isolated test', useCurrentTab: false, maxWorkers: 1 });
  assert.equal(isolatedRes.state.status, 'completed');
  assert.equal(activeQueryCalls, 0, 'useCurrentTab:false must not query active tab');
  assert.notEqual(isolatedRes.state.workers[0].tabId, 1);

  // 2. useCurrentTab: true assigns active tab 1 ONLY to worker-1 and spawns background tab for worker-2
  const orchCurrent = new SwarmOrchestrator({
    chromeApi,
    stepDelayMs: 0,
    settleMs: 0,
    autoCloseDelayMs: 0,
    callModelFn: async ({ messages }) => {
      const txt = JSON.stringify(messages);
      if (!txt.includes('iso1')) {
        return {
          providerUsed: 'gemini',
          modelUsed: 'gemini-4-hydrogen',
          parsed: {
            summary: 'Current tab + background tab',
            subtasks: [
              { workerId: 'worker-1', objective: 'Primary', startUrl: 'https://example.com' },
              { workerId: 'worker-2', objective: 'Secondary', startUrl: 'https://second.example' }
            ]
          }
        };
      }
      return {
        providerUsed: 'gemini',
        modelUsed: 'gemini-3.1-flash-lite',
        parsed: { action: 'done', summary: 'Done' }
      };
    }
  });

  const currentRes = await orchCurrent.startSwarm({ goal: 'Use current tab test', useCurrentTab: true, maxWorkers: 2 });
  assert.equal(currentRes.state.status, 'completed');
  assert.equal(currentRes.state.useCurrentTab, true);
  assert.ok(activeQueryCalls >= 1);
  assert.equal(currentRes.state.workers[0].tabId, 1, 'worker-1 should reuse active tab 1');
  assert.notEqual(currentRes.state.workers[1].tabId, 1, 'worker-2 must still spawn an isolated background tab');
});

test('SwarmOrchestrator executes navigate action and blocks restricted URLs', async () => {
  const chromeApi = createMockChrome({
    initialLocalStorage: {
      swarm_api_keys: { gemini: 'AIza-key' },
      swarm_routing_config: { maxWorkers: 1, maxStepsPerWorker: 5 }
    },
    onTabMessage(_tabId, msg, tab) {
      if (msg.type === 'SCAN_DOM') {
        return {
          ok: true,
          url: tab.url,
          title: tab.title,
          domHash: tab.url.includes('/target') ? 'nav-2' : 'nav-1',
          scrollPercent: 0,
          viewport: { width: 1280, height: 720 },
          elements: []
        };
      }
      return { ok: true };
    }
  });

  let workerStep = 0;
  const orchestrator = new SwarmOrchestrator({
    chromeApi,
    stepDelayMs: 0,
    settleMs: 0,
    autoCloseDelayMs: 0,
    callModelFn: async ({ messages }) => {
      const txt = JSON.stringify(messages);
      if (!txt.includes('nav-1') && !txt.includes('nav-2')) {
        return {
          providerUsed: 'gemini',
          modelUsed: 'gemini-4-hydrogen',
          parsed: {
            summary: 'Navigate test',
            subtasks: [{ workerId: 'worker-1', objective: 'Jump to target', startUrl: 'https://start.example' }]
          }
        };
      }
      workerStep++;
      if (workerStep === 1) {
        return {
          providerUsed: 'gemini',
          modelUsed: 'gemini-3.1-flash-lite',
          parsed: { action: 'navigate', url: 'chrome://settings' }
        };
      }
      if (workerStep === 2) {
        return {
          providerUsed: 'gemini',
          modelUsed: 'gemini-3.1-flash-lite',
          parsed: { action: 'navigate', url: 'https://start.example/target' }
        };
      }
      return {
        providerUsed: 'gemini',
        modelUsed: 'gemini-3.1-flash-lite',
        parsed: { action: 'done', summary: 'Arrived at target' }
      };
    }
  });

  const res = await orchestrator.startSwarm({ goal: 'Navigate test', maxWorkers: 1 });
  assert.equal(res.state.status, 'completed');
  assert.equal(res.state.workers[0].url, 'https://start.example/target');
  assert.ok(res.state.timeline.some((t) => t.badge === 'BLOCKED URL'));
  assert.ok(res.state.timeline.some((t) => t.badge === 'NAVIGATE'));
});

test('SwarmOrchestrator resumeSwarm recreates closed worker tab into Kursor Agents and applies updated model config', async () => {
  let resolveGate;
  let gated = false;
  const usedWorkerModels = [];

  const chromeApi = createMockChrome({
    initialLocalStorage: {
      swarm_api_keys: { gemini: 'AIza-key' },
      swarm_routing_config: {
        commanderProvider: 'gemini',
        commanderModel: 'gemini-4-hydrogen',
        workerProvider: 'gemini',
        workerModel: 'gemini-3.1-flash-lite',
        maxWorkers: 1,
        maxStepsPerWorker: 5
      }
    },
    async onTabMessage(_tabId, msg, tab) {
      if (msg.type === 'SCAN_DOM') {
        if (!gated) {
          gated = true;
          await new Promise((r) => { resolveGate = r; });
        }
        return {
          ok: true,
          url: tab.url,
          title: tab.title,
          domHash: `hash-${usedWorkerModels.length}`,
          scrollPercent: 0,
          viewport: { width: 1280, height: 720 },
          elements: []
        };
      }
      return { ok: true };
    }
  });

  let callCount = 0;
  const orchestrator = new SwarmOrchestrator({
    chromeApi,
    stepDelayMs: 0,
    settleMs: 0,
    autoCloseDelayMs: 0,
    callModelFn: async ({ model, messages }) => {
      const txt = JSON.stringify(messages);
      if (!txt.includes('hash-')) {
        return {
          providerUsed: 'gemini',
          modelUsed: model,
          parsed: {
            summary: 'Resume test',
            subtasks: [{ workerId: 'worker-1', objective: 'Finish', startUrl: 'https://resume.example' }]
          }
        };
      }
      callCount++;
      usedWorkerModels.push(model);
      if (callCount === 1) {
        return {
          providerUsed: 'gemini',
          modelUsed: model,
          parsed: { action: 'wait', ms: 5 }
        };
      }
      return {
        providerUsed: 'gemini',
        modelUsed: model,
        parsed: { action: 'done', summary: `Completed with ${model}` }
      };
    }
  });

  const runPromise = orchestrator.startSwarm({ goal: 'Resume with new model', maxWorkers: 1 });
  for (let i = 0; i < 40 && !resolveGate; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.ok(resolveGate);

  await orchestrator.pauseSwarm();
  resolveGate();
  await new Promise((r) => setTimeout(r, 20));

  const originalTabId = orchestrator.getState().workers[0].tabId;
  await chromeApi.tabs.remove(originalTabId);
  await chromeApi.storage.local.set({
    swarm_routing_config: {
      commanderProvider: 'gemini',
      commanderModel: 'gemini-4-hydrogen',
      workerProvider: 'gemini',
      workerModel: 'gemini-3.8-flash',
      maxWorkers: 1,
      maxStepsPerWorker: 5
    }
  });

  await orchestrator.resumeSwarm();
  const finalRes = await runPromise;

  assert.equal(finalRes.state.status, 'completed');
  assert.notEqual(finalRes.state.workers[0].tabId, originalTabId, 'Closed tab must be recreated');
  assert.ok(usedWorkerModels.includes('gemini-3.8-flash'), 'Updated worker model must apply on resume');
  assert.equal(finalRes.state.finalAnswer, 'Completed with gemini-3.8-flash');
});

test('SwarmOrchestrator registers ownedTabIds immediately on tabs.create and recovers ownership from chrome.storage.session after SW restart', async () => {
  const sessionEvents = [];
  const chromeApi = createMockChrome({
    initialLocalStorage: {
      swarm_api_keys: { gemini: 'AIza-key' },
      swarm_routing_config: { maxWorkers: 1, maxStepsPerWorker: 3 }
    },
    onTabMessage(_tabId, msg, tab) {
      if (msg.type === 'SCAN_DOM') {
        return {
          ok: true,
          url: tab.url,
          title: tab.title,
          domHash: 'sess-1',
          scrollPercent: 0,
          viewport: { width: 1280, height: 720 },
          elements: []
        };
      }
      return { ok: true };
    }
  });

  const origSessionSet = chromeApi.storage.session.set.bind(chromeApi.storage.session);
  chromeApi.storage.session.set = async (items) => {
    if (items?.kursor_session_state) {
      sessionEvents.push({
        type: 'session_set',
        ownedTabIds: [...(items.kursor_session_state.ownedTabIds || [])],
        tabsGroupCount: chromeApi._calls.tabsGroup.length,
        executeScriptCount: chromeApi._calls.executeScript.length,
        debuggerAttachCount: chromeApi._calls.debuggerAttach.length
      });
    }
    return origSessionSet(items);
  };

  const orch1 = new SwarmOrchestrator({
    chromeApi,
    stepDelayMs: 0,
    settleMs: 0,
    autoCloseDelayMs: 0,
    callModelFn: async ({ messages }) => {
      const txt = JSON.stringify(messages);
      if (!txt.includes('sess-1')) {
        return {
          providerUsed: 'gemini',
          modelUsed: 'gemini-4-hydrogen',
          parsed: {
            summary: 'Session ownership test',
            subtasks: [{ workerId: 'worker-1', objective: 'Check', startUrl: 'https://session.example' }]
          }
        };
      }
      return {
        providerUsed: 'gemini',
        modelUsed: 'gemini-3.1-flash-lite',
        parsed: { action: 'done', summary: 'Done' }
      };
    }
  });

  const res = await orch1.startSwarm({ goal: 'Session ownership', maxWorkers: 1 });
  assert.equal(res.state.status, 'completed');
  const createdTabId = res.state.workers[0].tabId;

  // Verify registerOwnedTab persisted tabId to session BEFORE tabs.group, scripting, or CDP attach
  const firstWithTab = sessionEvents.find((ev) => ev.ownedTabIds.includes(createdTabId));
  assert.ok(firstWithTab, 'ownedTabIds must be persisted to chrome.storage.session');
  assert.equal(firstWithTab.tabsGroupCount, 0, 'ownedTabIds must be written before tabs.group');
  assert.equal(firstWithTab.executeScriptCount, 0, 'ownedTabIds must be written before executeScript');
  assert.equal(firstWithTab.debuggerAttachCount, 0, 'ownedTabIds must be written before debugger.attach');

  // Simulate MV3 service worker restart: fresh SwarmOrchestrator with empty in-memory ownedTabIds
  await chromeApi.storage.session.set({
    kursor_session_state: {
      runId: 'run-restarted',
      status: 'paused',
      mission: 'Resumed mission',
      useCurrentTab: false,
      ownedTabIds: [createdTabId],
      workers: [{ id: 'worker-1', label: 'Kursor 1', color: '#10B981', tabId: 88, url: 'https://session.example', status: 'paused', extractedData: null }]
    }
  });

  const restartedOrch = new SwarmOrchestrator({ chromeApi, stepDelayMs: 0, settleMs: 0 });
  assert.equal(restartedOrch.ownedTabIds.size, 0);
  assert.equal(await restartedOrch.isOwnedTab(createdTabId), true);
  assert.equal(restartedOrch.ownedTabIds.has(createdTabId), true);
  assert.equal(restartedOrch.ownedTabIds.has(88), true);

  // CDP call on worker tab 88 succeeds via session fallback; unowned tab 999 is blocked
  await restartedOrch.cdpDriver.clickAt(88, 20, 30);
  assert.equal(chromeApi._calls.debuggerAttach.some((c) => c.target?.tabId === 88), true);
  await assert.rejects(
    () => restartedOrch.cdpDriver.clickAt(999, 20, 30),
    (err) => err?.code === 'UNOWNED_TAB_BLOCKED' && /Blocked CDP access to unowned tabId 999/i.test(err.message)
  );
});

test('SwarmOrchestrator passes pageText, supports extract action + done.result, and caps >2 consecutive scrolls', async () => {
  const fullArticle = 'Key Metric: 99.4% accuracy. '.repeat(220); // ~6,160 chars
  let scanCount = 0;
  const chromeApi = createMockChrome({
    initialLocalStorage: {
      swarm_api_keys: { gemini: 'AIza-key' },
      swarm_routing_config: { maxWorkers: 1, maxStepsPerWorker: 6 }
    },
    onTabMessage(_tabId, msg, tab) {
      if (msg.type === 'SCAN_DOM') {
        scanCount++;
        return {
          ok: true,
          url: tab.url,
          title: tab.title,
          domHash: `rich-page-${scanCount}`,
          scrollPercent: (scanCount - 1) * 20,
          viewport: { width: 1280, height: 720 },
          pageText: fullArticle.slice(0, 3500),
          elements: []
        };
      }
      if (msg.type === 'EXTRACT_TEXT') {
        return {
          ok: true,
          url: tab.url,
          title: tab.title,
          scrollPercent: 0,
          pageText: fullArticle.slice(0, 6000)
        };
      }
      return { ok: true };
    }
  });

  const observedWorkerPrompts = [];
  let workerStep = 0;
  const orchestrator = new SwarmOrchestrator({
    chromeApi,
    stepDelayMs: 0,
    settleMs: 0,
    autoCloseDelayMs: 0,
    callModelFn: async ({ systemPrompt, messages }) => {
      const txt = JSON.stringify(messages);
      if (!txt.includes('rich-page-')) {
        return {
          providerUsed: 'gemini',
          modelUsed: 'gemini-4-hydrogen',
          parsed: {
            summary: 'Read rich page',
            subtasks: [{ workerId: 'worker-1', objective: 'Find key metric', startUrl: 'https://article.example' }]
          }
        };
      }
      observedWorkerPrompts.push({ systemPrompt, user: JSON.parse(messages[0].content) });
      workerStep++;
      // Try 3 consecutive scrolls -> 3rd should be capped and auto-extract instead!
      if (workerStep <= 3) {
        return {
          providerUsed: 'gemini',
          modelUsed: 'gemini-3.1-flash-lite',
          parsed: { action: 'scroll', direction: 'down' }
        };
      }
      return {
        providerUsed: 'gemini',
        modelUsed: 'gemini-3.1-flash-lite',
        parsed: { action: 'done', result: '99.4% accuracy' }
      };
    }
  });

  const res = await orchestrator.startSwarm({ goal: 'Find key metric', maxWorkers: 1 });
  assert.equal(res.state.status, 'completed');
  assert.equal(res.state.finalAnswer, '99.4% accuracy');
  assert.ok(observedWorkerPrompts[0].user.pageText.includes('Key Metric: 99.4% accuracy'));
  assert.match(observedWorkerPrompts[0].systemPrompt, /Never perform more than 2 consecutive/i);
  assert.ok(observedWorkerPrompts[3].user.extractedText.length > 3500);
  assert.ok(res.state.timeline.some((t) => t.badge === 'SCROLL CAP'));
  assert.equal(
    chromeApi._calls.debuggerCommands.filter(
      (c) => c.method === 'Input.dispatchMouseEvent' && c.params.type === 'mouseWheel'
    ).length,
    2,
    '3rd consecutive scroll must be capped before smoothScroll'
  );
});

test('SwarmOrchestrator spawns 5 tabs upfront in parallel, groups into green "Kursor Agents", rotates distinct models, and deduplicates briefing', async () => {
  const tabsCreatedBeforeFirstScan = [];
  let scanReached = 0;
  let releaseBarrier;
  const allWorkersAtScan = new Promise((resolve) => {
    releaseBarrier = resolve;
  });

  const chromeApi = createMockChrome({
    initialLocalStorage: {
      swarm_api_keys: {
        gemini: 'AIza-test',
        nvidia: 'nvapi-test',
        openrouter: 'sk-or-test',
        groq: 'gsk_test',
        mistral: 'mistral-test'
      },
      swarm_routing_config: {
        commanderProvider: 'gemini',
        commanderModel: 'gemini-4-hydrogen',
        workerProvider: 'gemini',
        workerModel: 'gemini-3.1-flash-lite',
        maxParallelTabs: 5,
        multiModelRotation: true,
        autoCloseAgentTabs: false,
        maxStepsPerWorker: 4
      }
    },
    async onTabMessage(_tabId, msg, tab) {
      if (msg.type === 'SCAN_DOM') {
        if (tabsCreatedBeforeFirstScan.length === 0) {
          tabsCreatedBeforeFirstScan.push(chromeApi._calls.tabsCreate.length);
        }
        scanReached++;
        if (scanReached === 5) {
          releaseBarrier();
        }
        // Barrier proves all 5 workers execute concurrently via Promise.allSettled
        await Promise.race([
          allWorkersAtScan,
          new Promise((_, reject) => setTimeout(() => reject(new Error('5-worker barrier timed out (not parallel)')), 1000))
        ]);
        return {
          ok: true,
          url: tab.url,
          title: tab.title,
          domHash: `h-${tab.url}`,
          scrollPercent: 0,
          viewport: { width: 1280, height: 720 },
          pageText: `Content from ${tab.url}`,
          elements: []
        };
      }
      return { ok: true };
    }
  });

  const workerModelCalls = [];
  const orchestrator = new SwarmOrchestrator({
    chromeApi,
    stepDelayMs: 0,
    settleMs: 0,
    autoCloseDelayMs: 0,
    callModelFn: async ({ provider, model, messages }) => {
      const txt = JSON.stringify(messages);
      if (!txt.includes('domHash')) {
        return {
          providerUsed: provider,
          modelUsed: model,
          parsed: {
            summary: '5-tab research mission',
            subtasks: [
              { workerId: 'worker-1', objective: 'Check Site 1', startUrl: 'https://one.example' },
              { workerId: 'worker-2', objective: 'Check Site 2', startUrl: 'https://two.example' },
              { workerId: 'worker-3', objective: 'Check Site 3', startUrl: 'https://three.example' },
              { workerId: 'worker-4', objective: 'Check Site 4', startUrl: 'https://four.example' },
              { workerId: 'worker-5', objective: 'Check Site 5', startUrl: 'https://five.example' }
            ]
          }
        };
      }
      const obs = JSON.parse(messages[0].content);
      workerModelCalls.push({ url: obs.url, provider, model });
      return {
        providerUsed: provider,
        modelUsed: model,
        parsed: {
          action: 'done',
          result: [
            '- Shared baseline metric confirmed across all sources',
            `- Unique finding for ${obs.url} via ${model}`
          ].join('\n')
        }
      };
    }
  });

  const res = await orchestrator.startSwarm({
    goal: 'Research 5 sources simultaneously',
    maxParallelTabs: 5
  });

  assert.equal(res.state.status, 'completed');
  assert.equal(res.state.workers.length, 5);
  assert.ok(res.state.workers.every((w) => w.status === 'completed'));

  // All 5 tabs created upfront with active:false before any SCAN_DOM ran
  assert.equal(chromeApi._calls.tabsCreate.length, 5);
  assert.equal(tabsCreatedBeforeFirstScan[0], 5, 'All 5 tabs must be spawned upfront before worker loops begin');
  assert.ok(chromeApi._calls.tabsCreate.every((c) => c.active === false));

  // Single green "Kursor Agents" group containing all 5 tabs
  assert.equal(chromeApi._calls.tabsGroup.length, 1);
  assert.equal(chromeApi._calls.tabsGroup[0].tabIds.length, 5);
  assert.ok(
    chromeApi._calls.tabGroupsUpdate.some((g) => g.title === 'Kursor Agents' && g.color === 'green')
  );

  // Distinct models & providers rotated across Kursor 1..5
  assert.deepEqual(
    res.state.workers.map((w) => w.label),
    ['Kursor 1', 'Kursor 2', 'Kursor 3', 'Kursor 4', 'Kursor 5']
  );
  const assignedModels = new Set(res.state.workers.map((w) => w.model));
  const assignedProviders = new Set(res.state.workers.map((w) => w.assignedProvider));
  assert.equal(assignedModels.size, 5, 'multiModelRotation: true must assign 5 distinct models');
  assert.equal(assignedProviders.size, 5, '5 workers must rotate across all 5 configured providers');
  assert.equal(workerModelCalls.length, 5);

  // Deduplicated final briefing preserves unique per-worker lines and strips duplicate shared bullet
  const sharedMatches = res.state.finalAnswer.match(/Shared baseline metric confirmed across all sources/g) || [];
  assert.equal(sharedMatches.length, 1, 'synthesizeWorkerOutputs must deduplicate repeated briefing lines');
  for (const label of ['Kursor 1', 'Kursor 2', 'Kursor 3', 'Kursor 4', 'Kursor 5']) {
    assert.ok(res.state.finalAnswer.includes(label), `Final briefing missing ${label}`);
  }

  // Direct synthesizeWorkerOutputs check
  const synth = synthesizeWorkerOutputs(
    [
      { workerId: 'worker-1', label: 'Kursor 1', url: 'https://a.example', modelUsed: 'm1', resultSummary: '- Duplicate summary line here\n- Alpha only detail' },
      { workerId: 'worker-2', label: 'Kursor 2', url: 'https://b.example', modelUsed: 'm2', resultSummary: '- Duplicate summary line here\n- Beta only detail' }
    ],
    [],
    { summary: 'Brief' }
  );
  assert.equal((synth.match(/Duplicate summary line here/g) || []).length, 1);
  assert.ok(synth.includes('Alpha only detail') && synth.includes('Beta only detail'));
});

test('splitGoalFallback and SwarmOrchestrator split multi-URL and multi-item prompts when Commander returns 1 subtask', async () => {
  // Direct splitGoalFallback coverage
  const multiUrl = splitGoalFallback(
    'Compare https://alpha.example/pricing and https://beta.example/pricing and https://gamma.example/pricing',
    5
  );
  assert.equal(multiUrl.length, 3);
  assert.deepEqual(
    multiUrl.map((s) => s.startUrl),
    ['https://alpha.example/pricing', 'https://beta.example/pricing', 'https://gamma.example/pricing']
  );

  const numbered = splitGoalFallback('1. Check Stripe docs\n2. Check Vercel docs\n3. Check Cloudflare docs', 2);
  assert.equal(numbered.length, 2, 'splitGoalFallback must clamp to maxWorkers');
  assert.match(numbered[0].objective, /Stripe/i);
  assert.match(numbered[1].objective, /Vercel/i);

  const single = splitGoalFallback('Summarize the history of WebGPU', 5);
  assert.equal(single.length, 1);

  // Orchestrator integration: Commander collapses multi-URL goal into 1 subtask -> fallback splits into 3
  const chromeApi = createMockChrome({
    initialLocalStorage: {
      swarm_api_keys: { gemini: 'AIza-key' },
      swarm_routing_config: { maxParallelTabs: 3, autoCloseAgentTabs: false }
    },
    onTabMessage(_tabId, msg, tab) {
      if (msg.type === 'SCAN_DOM') {
        return {
          ok: true,
          url: tab.url,
          title: tab.title,
          domHash: `fb-${tab.url}`,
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
      if (!txt.includes('fb-')) {
        return {
          providerUsed: 'gemini',
          modelUsed: 'gemini-4-hydrogen',
          parsed: {
            summary: 'Collapsed single subtask',
            subtasks: [{ workerId: 'worker-1', objective: 'Do all', startUrl: 'https://site1.example' }]
          }
        };
      }
      const obs = JSON.parse(messages[0].content);
      return {
        providerUsed: 'gemini',
        modelUsed: 'gemini-3.1-flash-lite',
        parsed: { action: 'done', result: `Visited ${obs.url}` }
      };
    }
  });

  const res = await orchestrator.startSwarm({
    goal: 'Compare https://site1.example, https://site2.example, and https://site3.example',
    maxParallelTabs: 3,
    useCurrentTab: false
  });

  assert.equal(res.state.status, 'completed');
  assert.equal(res.state.workers.length, 3);
  assert.equal(chromeApi._calls.tabsCreate.length, 3);
  assert.deepEqual(
    res.state.commanderPlan.subtasks.map((s) => s.startUrl),
    ['https://site1.example', 'https://site2.example', 'https://site3.example']
  );
});

test('SwarmOrchestrator autoCloseAgentTabs emits completed state first, sleeps autoCloseDelayMs, removes owned tabs only, and preserves kursor_session_state.workers', async () => {
  const chromeApi = createMockChrome({
    initialTabs: [
      {
        id: 1,
        windowId: 1,
        active: true,
        url: 'https://personal.example',
        title: 'Personal Tab',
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
          domHash: 'ac-1',
          scrollPercent: 0,
          viewport: { width: 1280, height: 720 },
          elements: []
        };
      }
      return { ok: true };
    }
  });

  const events = [];
  const origRemove = chromeApi.tabs.remove.bind(chromeApi.tabs);
  chromeApi.tabs.remove = async (ids) => {
    events.push({ type: 'tabsRemove', ids: Array.isArray(ids) ? [...ids] : [ids] });
    return origRemove(ids);
  };

  const sleepCalls = [];
  const orchestrator = new SwarmOrchestrator({
    chromeApi,
    stepDelayMs: 0,
    settleMs: 0,
    // Keep default autoCloseDelayMs (1200) and observe via sleepFn
    sleepFn: async (ms) => {
      sleepCalls.push(ms);
    },
    callModelFn: async ({ messages }) => {
      const txt = JSON.stringify(messages);
      if (!txt.includes('ac-1')) {
        return {
          providerUsed: 'gemini',
          modelUsed: 'gemini-4-hydrogen',
          parsed: {
            summary: 'Auto-close test',
            subtasks: [
              { workerId: 'worker-1', objective: 'One', startUrl: 'https://a.example' },
              { workerId: 'worker-2', objective: 'Two', startUrl: 'https://b.example' }
            ]
          }
        };
      }
      return {
        providerUsed: 'gemini',
        modelUsed: 'gemini-3.1-flash-lite',
        parsed: { action: 'done', result: 'Done cleanly' }
      };
    }
  });

  orchestrator.attachPort({
    postMessage(msg) {
      if (msg?.state?.status === 'completed') {
        events.push({ type: 'emittedCompleted' });
      }
    }
  });

  const res = await orchestrator.startSwarm({ goal: 'Auto close test', maxParallelTabs: 2 });
  assert.equal(res.state.status, 'completed');

  const completedIdx = events.findIndex((e) => e.type === 'emittedCompleted');
  const removeIdx = events.findIndex((e) => e.type === 'tabsRemove');
  assert.ok(completedIdx !== -1 && removeIdx !== -1 && completedIdx < removeIdx, 'Must emit completed state before closing owned tabs');
  assert.ok(sleepCalls.includes(1200), `Expected default 1200ms autoCloseDelayMs sleep, got ${JSON.stringify(sleepCalls)}`);

  const createdTabIds = res.state.workers.map((w) => w.tabId);
  assert.equal(createdTabIds.length, 2);
  assert.equal(createdTabIds.includes(1), false);
  assert.deepEqual(chromeApi._calls.tabsRemove[0], createdTabIds);

  // Personal tab 1 untouched; owned tabs removed; group cleared
  assert.equal(chromeApi._tabs.has(1), true, 'Personal tab 1 must remain untouched');
  for (const id of createdTabIds) {
    assert.equal(chromeApi._tabs.has(id), false, `Owned tab ${id} must be removed`);
  }
  assert.equal(chromeApi._tabGroups.size, 0, 'Kursor Agents tab group should close when all its tabs are removed');
  assert.equal(orchestrator.ownedTabIds.size, 0);

  const session = (await chromeApi.storage.session.get('kursor_session_state')).kursor_session_state;
  assert.deepEqual(session.ownedTabIds, []);
  assert.equal(session.workers.length, 2, 'kursor_session_state.workers must be preserved after auto-close');
});

test('SwarmOrchestrator closeAgentTabs manually removes owned tabs while preserving personal tab and session workers', async () => {
  const chromeApi = createMockChrome({
    initialLocalStorage: {
      swarm_api_keys: { gemini: 'AIza-key' },
      swarm_routing_config: { maxParallelTabs: 2, autoCloseAgentTabs: false }
    },
    onTabMessage(_tabId, msg, tab) {
      if (msg.type === 'SCAN_DOM') {
        return {
          ok: true,
          url: tab.url,
          title: tab.title,
          domHash: 'manual-1',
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
      if (!txt.includes('manual-1')) {
        return {
          providerUsed: 'gemini',
          modelUsed: 'gemini-4-hydrogen',
          parsed: {
            summary: 'Manual cleanup',
            subtasks: [
              { workerId: 'worker-1', objective: 'One', startUrl: 'https://m1.example' },
              { workerId: 'worker-2', objective: 'Two', startUrl: 'https://m2.example' }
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
    goal: 'Keep tabs open until manual close',
    maxParallelTabs: 2,
    autoCloseAgentTabs: false
  });
  const ownedIds = res.state.workers.map((w) => w.tabId);
  assert.equal(chromeApi._calls.tabsRemove.length, 0);
  assert.equal(orchestrator.ownedTabIds.size, 2);

  const closeRes = await orchestrator.closeAgentTabs();
  assert.equal(closeRes.ok, true);
  assert.deepEqual(closeRes.closedTabIds, ownedIds);
  assert.equal(chromeApi._tabs.has(1), true, 'Personal tab 1 must remain open');
  for (const id of ownedIds) {
    assert.equal(chromeApi._tabs.has(id), false);
  }
  assert.equal(orchestrator.ownedTabIds.size, 0);
  const session = (await chromeApi.storage.session.get('kursor_session_state')).kursor_session_state;
  assert.deepEqual(session.ownedTabIds, []);
  assert.equal(session.workers.length, 2);
});
