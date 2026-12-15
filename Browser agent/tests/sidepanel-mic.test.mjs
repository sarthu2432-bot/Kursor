import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { PRESET_MODELS, DEFAULT_ROUTING_CONFIG } from '../lib/api-router.js';
import { createMockChrome } from './mocks.mjs';

const SIDEPANEL_JS_PATH = path.resolve('E:/Browser agent/sidepanel.js');

function createStubElement(id = '') {
  const listeners = new Map();
  const attributes = new Map();
  const classes = new Set();
  const children = [];

  const el = {
    id,
    value: '',
    textContent: '',
    hidden: false,
    disabled: false,
    checked: false,
    style: {},
    files: [],
    dataset: {},
    children,
    get firstChild() {
      return children[0] || null;
    },
    classList: {
      add(...names) {
        names.forEach((n) => classes.add(n));
      },
      remove(...names) {
        names.forEach((n) => classes.delete(n));
      },
      contains(n) {
        return classes.has(n);
      },
      toggle(n, force) {
        if (force === undefined) {
          if (classes.has(n)) classes.delete(n);
          else classes.add(n);
        } else if (force) {
          classes.add(n);
        } else {
          classes.delete(n);
        }
      }
    },
    setAttribute(name, val) {
      attributes.set(name, String(val));
    },
    getAttribute(name) {
      return attributes.get(name) ?? null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    async dispatchEvent(type, event = {}) {
      const fns = listeners.get(type) || [];
      for (const fn of fns) {
        await fn(event);
      }
    },
    appendChild(child) {
      children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      return child;
    },
    click() {
      return el.dispatchEvent('click', { preventDefault() {} });
    },
    focus() {},
    select() {},
    get options() {
      const opts = [];
      const collect = (node) => {
        for (const c of node.children || []) {
          if (c.id === 'option') opts.push(c);
          collect(c);
        }
      };
      collect(el);
      return opts;
    }
  };
  return el;
}

function loadSidepanel({
  search = '',
  permissionState = 'prompt',
  getUserMediaImpl = null,
  speechRecognitionCtor = null,
  initialLocalStorage = {},
  onRuntimeMessage = null
} = {}) {
  const rawSource = fs.readFileSync(SIDEPANEL_JS_PATH, 'utf8');
  const source = rawSource
    .replace(/^\s*import\s+\{[^}]+\}\s+from\s+['"]\.\/lib\/api-router\.js['"];\s*/m, '')
    .replace(/^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');

  const elementsById = new Map();
  const getOrCreateEl = (id) => {
    if (!elementsById.has(id)) {
      elementsById.set(id, createStubElement(id));
    }
    return elementsById.get(id);
  };

  const mockDocument = {
    getElementById: getOrCreateEl,
    querySelectorAll: () => [],
    createElement: (tag) => createStubElement(tag),
    createElementNS: (_ns, tag) => createStubElement(tag),
    body: createStubElement('body')
  };

  const chromeApi = createMockChrome({ initialLocalStorage });
  const runtimeMessages = [];
  chromeApi.runtime.getURL = (p) => `chrome-extension://test-ext/${String(p).replace(/^\/+/, '')}`;
  chromeApi.runtime.connect = () => ({
    onMessage: { addListener() {} },
    onDisconnect: { addListener() {} },
    postMessage() {},
    disconnect() {}
  });
  chromeApi.runtime.sendMessage = async (msg) => {
    runtimeMessages.push(msg);
    if (onRuntimeMessage) {
      return await onRuntimeMessage(msg);
    }
    return { ok: true, state: null };
  };

  const mockWindow = {
    location: { search },
    SpeechRecognition: speechRecognitionCtor,
    webkitSpeechRecognition: undefined
  };

  const mockNavigator = {
    language: 'en-US',
    permissions: permissionState
      ? {
          async query() {
            return { state: permissionState };
          }
        }
      : undefined,
    mediaDevices: getUserMediaImpl
      ? {
          getUserMedia: getUserMediaImpl
        }
      : undefined
  };

  const context = vm.createContext({
    console,
    Math,
    URL,
    URLSearchParams,
    Set,
    Map,
    Array,
    Object,
    JSON,
    String,
    Number,
    Boolean,
    Error,
    DOMException: class MockDOMException extends Error {
      constructor(message, name) {
        super(message);
        this.name = name;
      }
    },
    Promise,
    Date,
    setTimeout,
    clearTimeout,
    PRESET_MODELS,
    DEFAULT_ROUTING_CONFIG,
    window: mockWindow,
    document: mockDocument,
    navigator: mockNavigator,
    chrome: chromeApi,
    Blob: class {},
    FileReader: class {}
  });
  context.globalThis = context;

  vm.runInContext(source, context, { filename: SIDEPANEL_JS_PATH });

  return {
    chromeApi,
    elementsById,
    runtimeMessages,
    context,
    banner: getOrCreateEl('ui-banner'),
    bannerText: getOrCreateEl('ui-banner-text'),
    micBtn: getOrCreateEl('mic-btn'),
    useCurrentTabChip: getOrCreateEl('use-current-tab-chip'),
    goalInput: getOrCreateEl('goal-input'),
    launchBtn: getOrCreateEl('launch-btn'),
    pauseResumeBtn: getOrCreateEl('pause-resume-btn'),
    commanderModelSelect: getOrCreateEl('commander-model-select'),
    workerModelSelect: getOrCreateEl('worker-model-select'),
    maxWorkersSelect: getOrCreateEl('max-workers-select'),
    multiModelRotationToggle: getOrCreateEl('multi-model-rotation-toggle'),
    autoCloseTabsToggle: getOrCreateEl('auto-close-tabs-toggle'),
    closeAgentTabsBtn: getOrCreateEl('close-agent-tabs-btn'),
    vaultKeyCount: getOrCreateEl('vault-key-count'),
    activeProvidersBadge: getOrCreateEl('active-providers-badge'),
    keyGroq: getOrCreateEl('key-groq'),
    keyMistral: getOrCreateEl('key-mistral'),
    keyZai: getOrCreateEl('key-zai'),
    keyCloudflareAccount: getOrCreateEl('key-cloudflare-account'),
    keyCloudflareToken: getOrCreateEl('key-cloudflare-token'),
    workersList: getOrCreateEl('workers-list'),
    topologySummaryBadge: getOrCreateEl('topology-summary-badge')
  };
}

test('mic click opens micSetup tab and prompts Allow when getUserMedia throws NotAllowedError', async () => {
  class DummySpeechRecognition {
    start() {}
    stop() {}
  }

  const { chromeApi, micBtn, banner, bannerText } = loadSidepanel({
    permissionState: 'prompt',
    getUserMediaImpl: async () => {
      const err = new Error('Permission dismissed');
      err.name = 'NotAllowedError';
      throw err;
    },
    speechRecognitionCtor: DummySpeechRecognition
  });

  await micBtn.click();

  assert.equal(chromeApi._calls.tabsCreate.length, 1);
  assert.equal(
    chromeApi._calls.tabsCreate[0].url,
    'chrome-extension://test-ext/sidepanel.html?micSetup=1'
  );
  assert.equal(banner.hidden, false);
  assert.match(bannerText.textContent, /Allow/i);
  assert.match(bannerText.textContent, /microphone/i);
});

test('mic click opens micSetup tab and prompts Allow when SpeechRecognition emits not-allowed', async () => {
  class DeniedSpeechRecognition {
    start() {
      this.onerror?.({ error: 'not-allowed' });
    }
    stop() {}
  }

  const { chromeApi, micBtn, banner, bannerText } = loadSidepanel({
    permissionState: 'granted',
    speechRecognitionCtor: DeniedSpeechRecognition
  });

  await micBtn.click();
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(chromeApi._calls.tabsCreate.length, 1);
  assert.equal(
    chromeApi._calls.tabsCreate[0].url,
    'chrome-extension://test-ext/sidepanel.html?micSetup=1'
  );
  assert.equal(banner.hidden, false);
  assert.match(bannerText.textContent, /Allow/i);
});

test('sidepanel.html?micSetup=1 triggers getUserMedia on load, shows Allow prompt, and does not spawn another tab on NotAllowedError', async () => {
  let getUserMediaCalls = 0;

  class DummySpeechRecognition {
    start() {}
    stop() {}
  }

  const { chromeApi, banner, bannerText } = loadSidepanel({
    search: '?micSetup=1',
    getUserMediaImpl: async () => {
      getUserMediaCalls += 1;
      const err = new Error('Permission denied');
      err.name = 'NotAllowedError';
      throw err;
    },
    speechRecognitionCtor: DummySpeechRecognition
  });

  await new Promise((r) => setTimeout(r, 20));

  assert.equal(getUserMediaCalls, 1);
  assert.equal(chromeApi._calls.tabsCreate.length, 0);
  assert.equal(banner.hidden, false);
  assert.match(bannerText.textContent, /Allow/i);
  assert.match(bannerText.textContent, /microphone/i);
});

test('sidepanel populates 19 PRESET_MODELS across 7 providers and normalizes retired DeepSeek routing config', async () => {
  const { commanderModelSelect, workerModelSelect } = loadSidepanel({
    initialLocalStorage: {
      swarm_api_keys: { gemini: 'AIza-key' },
      swarm_routing_config: {
        commanderProvider: 'nvidia',
        commanderModel: 'deepseek-ai/deepseek-v4.1-flash',
        workerProvider: 'openrouter',
        workerModel: 'meta/muse-ember-1.1:free'
      }
    }
  });

  await new Promise((r) => setTimeout(r, 20));

  assert.equal(PRESET_MODELS.length, 19);
  assert.equal(commanderModelSelect.options.length, 19);
  assert.equal(workerModelSelect.options.length, 19);
  assert.equal(
    commanderModelSelect.options.some((o) => o.value.includes('deepseek')),
    false
  );
  assert.ok(commanderModelSelect.options.some((o) => o.value === 'groq::llama-3.3-70b-versatile'));
  assert.ok(commanderModelSelect.options.some((o) => o.value === 'groq::openai/gpt-oss-120b'));
  assert.ok(commanderModelSelect.options.some((o) => o.value === 'mistral::codestral-latest'));
  assert.ok(commanderModelSelect.options.some((o) => o.value === 'zai::glm-4.7-flash'));
  assert.ok(commanderModelSelect.options.some((o) => o.value === 'zai::glm-4.6v-flash'));
  assert.ok(
    commanderModelSelect.options.some((o) => o.value === 'cloudflare::@cf/meta/llama-3.3-70b-instruct-fp8-fast')
  );
  assert.ok(commanderModelSelect.options.some((o) => o.value === 'openrouter::meta/muse-ember-1.1:free'));
  assert.equal(commanderModelSelect.value, 'nvidia::nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.equal(workerModelSelect.value, 'openrouter::meta/muse-ember-1.1:free');
});

test('useCurrentTab chip toggles aria-pressed and START_SWARM sends useCurrentTab state', async () => {
  const {
    useCurrentTabChip,
    goalInput,
    launchBtn,
    runtimeMessages
  } = loadSidepanel({
    initialLocalStorage: {
      swarm_api_keys: { gemini: 'AIza-key' }
    }
  });

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(useCurrentTabChip.getAttribute('aria-pressed'), 'false');

  await useCurrentTabChip.click();
  assert.equal(useCurrentTabChip.getAttribute('aria-pressed'), 'true');
  assert.equal(useCurrentTabChip.classList.contains('is-active'), true);

  goalInput.value = 'Inspect this page';
  await launchBtn.click();

  const startCall = runtimeMessages.find((m) => m.type === 'START_SWARM');
  assert.ok(startCall, 'Expected START_SWARM message');
  assert.equal(startCall.goal, 'Inspect this page');
  assert.equal(startCall.useCurrentTab, true);
  assert.equal(startCall.payload?.useCurrentTab, true);
});

test('formatVoiceTranscript cleans fillers, normalizes spoken URLs, and applies punctuation', () => {
  const { context } = loadSidepanel();
  const fmt = context.formatVoiceTranscript;

  assert.equal(
    fmt('um open https colon slash slash example dot com slash docs'),
    'Open https://example.com/docs.'
  );
  assert.equal(
    fmt('what is the price on amazon dot com'),
    'What is the price on amazon.com?'
  );
});

test('model change while paused flushes config before RESUME_SWARM on Continue/Resume click', async () => {
  const {
    chromeApi,
    workerModelSelect,
    pauseResumeBtn,
    runtimeMessages
  } = loadSidepanel({
    initialLocalStorage: {
      swarm_api_keys: { gemini: 'AIza-key' },
      swarm_routing_config: {
        commanderProvider: 'gemini',
        commanderModel: 'gemini-4-hydrogen',
        workerProvider: 'gemini',
        workerModel: 'gemini-3.1-flash-lite'
      }
    },
    onRuntimeMessage(msg) {
      if (msg.type === 'GET_SWARM_STATE') {
        return {
          ok: true,
          state: {
            runId: 'run-1',
            status: 'paused',
            goal: 'Paused mission',
            workers: [{ workerId: 'worker-1', status: 'paused', url: 'https://example.com' }],
            timeline: []
          }
        };
      }
      return { ok: true, state: null };
    }
  });

  await new Promise((r) => setTimeout(r, 20));
  workerModelSelect.value = 'gemini::gemini-3.8-flash';
  await workerModelSelect.dispatchEvent('change');
  await pauseResumeBtn.click();

  const resumeMsg = runtimeMessages.find((m) => m.type === 'RESUME_SWARM');
  assert.ok(resumeMsg, 'Clicking Resume while paused must send RESUME_SWARM');
  assert.equal(resumeMsg.config.workerModel, 'gemini-3.8-flash');
  const saved = await chromeApi.storage.local.get('swarm_routing_config');
  assert.equal(saved.swarm_routing_config.workerModel, 'gemini-3.8-flash');
});

test('sidepanel persists maxParallelTabs=5, multiModelRotation, autoCloseAgentTabs, and Groq/Mistral/Z.ai/Cloudflare keys and updates Active Providers badge', async () => {
  const {
    chromeApi,
    maxWorkersSelect,
    multiModelRotationToggle,
    autoCloseTabsToggle,
    vaultKeyCount,
    activeProvidersBadge,
    keyGroq,
    keyMistral,
    keyZai,
    keyCloudflareAccount,
    keyCloudflareToken,
    goalInput,
    launchBtn,
    runtimeMessages
  } = loadSidepanel({
    initialLocalStorage: {
      swarm_api_keys: { gemini: 'AIza-key' },
      swarm_routing_config: {
        maxWorkers: 2
      }
    }
  });

  await new Promise((r) => setTimeout(r, 20));

  // Legacy maxWorkers: 2 preserves 2 on hydration and defaults toggles to true
  assert.equal(maxWorkersSelect.value, '2');
  assert.equal(multiModelRotationToggle.checked, true);
  assert.equal(autoCloseTabsToggle.checked, true);
  assert.equal(vaultKeyCount.textContent, '1/7');
  assert.equal(activeProvidersBadge.textContent, '1 Provider Ready');

  // Update Groq, Mistral, Z.ai & Cloudflare keys via input + blur
  keyGroq.value = 'gsk-live-1';
  await keyGroq.dispatchEvent('input');
  await keyGroq.dispatchEvent('blur');

  keyMistral.value = 'mis-live-2';
  await keyMistral.dispatchEvent('input');
  await keyMistral.dispatchEvent('blur');
  assert.equal(vaultKeyCount.textContent, '3/7');
  assert.equal(activeProvidersBadge.textContent, '3 Providers Ready');

  keyZai.value = 'zai-live-3';
  await keyZai.dispatchEvent('input');
  await keyZai.dispatchEvent('blur');
  assert.equal(vaultKeyCount.textContent, '4/7');
  assert.equal(activeProvidersBadge.textContent, '4 Providers Ready');

  // Partial Cloudflare (Account ID only) must NOT count as active until API Token is also provided
  keyCloudflareAccount.value = 'cf-acct-123';
  await keyCloudflareAccount.dispatchEvent('input');
  await keyCloudflareAccount.dispatchEvent('blur');
  assert.equal(vaultKeyCount.textContent, '4/7');

  keyCloudflareToken.value = 'cf-tok-456';
  await keyCloudflareToken.dispatchEvent('input');
  await keyCloudflareToken.dispatchEvent('blur');
  assert.equal(vaultKeyCount.textContent, '5/7');
  assert.equal(activeProvidersBadge.textContent, '5 Providers Ready');

  const storedKeys = await chromeApi.storage.local.get('swarm_api_keys');
  assert.equal(storedKeys.swarm_api_keys.groq, 'gsk-live-1');
  assert.equal(storedKeys.swarm_api_keys.mistral, 'mis-live-2');
  assert.equal(storedKeys.swarm_api_keys.zai, 'zai-live-3');
  assert.equal(storedKeys.swarm_api_keys.cloudflareAccountId, 'cf-acct-123');
  assert.equal(storedKeys.swarm_api_keys.cloudflareApiToken, 'cf-tok-456');

  // Set maxParallelTabs to 5 and toggle rotation/auto-close
  maxWorkersSelect.value = '5';
  await maxWorkersSelect.dispatchEvent('change');

  multiModelRotationToggle.checked = false;
  await multiModelRotationToggle.dispatchEvent('change');

  autoCloseTabsToggle.checked = false;
  await autoCloseTabsToggle.dispatchEvent('change');

  const storedConfig = await chromeApi.storage.local.get('swarm_routing_config');
  assert.equal(storedConfig.swarm_routing_config.maxWorkers, 5);
  assert.equal(storedConfig.swarm_routing_config.maxParallelTabs, 5);
  assert.equal(storedConfig.swarm_routing_config.multiModelRotation, false);
  assert.equal(storedConfig.swarm_routing_config.autoCloseAgentTabs, false);

  goalInput.value = 'Compare 5 benchmarks';
  await launchBtn.click();

  const startCall = runtimeMessages.find((m) => m.type === 'START_SWARM');
  assert.ok(startCall);
  assert.equal(startCall.maxWorkers, 5);
  assert.equal(startCall.maxParallelTabs, 5);
  assert.equal(startCall.multiModelRotation, false);
  assert.equal(startCall.autoCloseAgentTabs, false);
  assert.equal(startCall.config.maxParallelTabs, 5);
  assert.equal(startCall.config.multiModelRotation, false);
  assert.equal(startCall.config.autoCloseAgentTabs, false);
});

test('CLOSE_AGENT_TABS button dispatches CLOSE_AGENT_TABS and worker cards render live worker.model for 5 workers', async () => {
  function findByClass(node, targetClass) {
    const out = [];
    const visit = (cur) => {
      if (!cur) return;
      const classes = String(cur.className || '').split(/\s+/);
      if (classes.includes(targetClass)) out.push(cur);
      for (const child of cur.children || []) {
        visit(child);
      }
    };
    visit(node);
    return out;
  }

  const workersPayload = [
    {
      workerId: 'worker-1',
      label: 'Kursor 1',
      model: 'gemini-3.1-flash-lite',
      status: 'running',
      step: 2,
      maxSteps: 15,
      url: 'https://one.example'
    },
    {
      workerId: 'worker-2',
      label: 'Kursor 2',
      model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      status: 'running',
      step: 1,
      maxSteps: 15,
      url: 'https://two.example'
    },
    {
      workerId: 'worker-3',
      label: 'Kursor 3',
      model: 'nvidia/nemotron-3.5-super-vl:free',
      status: 'running',
      step: 3,
      maxSteps: 15,
      url: 'https://three.example'
    },
    {
      workerId: 'worker-4',
      label: 'Kursor 4',
      model: 'llama-3.3-70b-versatile',
      status: 'completed',
      step: 4,
      maxSteps: 15,
      url: 'https://four.example'
    },
    {
      workerId: 'worker-5',
      label: 'Kursor 5',
      model: 'mistral-small-latest',
      status: 'running',
      step: 1,
      maxSteps: 15,
      url: 'https://five.example'
    }
  ];

  const {
    closeAgentTabsBtn,
    workersList,
    topologySummaryBadge,
    banner,
    bannerText,
    runtimeMessages
  } = loadSidepanel({
    initialLocalStorage: {
      swarm_api_keys: { groq: 'gsk-only-key' }
    },
    onRuntimeMessage(msg) {
      if (msg.type === 'GET_SWARM_STATE') {
        return {
          ok: true,
          state: {
            runId: 'run-5',
            status: 'running',
            goal: 'Parallel 5-tab swarm',
            workers: workersPayload,
            timeline: []
          }
        };
      }
      if (msg.type === 'CLOSE_AGENT_TABS') {
        return {
          ok: true,
          closedTabIds: [11, 12, 13, 14, 15],
          state: {
            runId: 'run-5',
            status: 'completed',
            goal: 'Parallel 5-tab swarm',
            workers: workersPayload.map((w) => ({ ...w, status: 'completed', tabId: null })),
            timeline: []
          }
        };
      }
      return { ok: true, state: null };
    }
  });

  await new Promise((r) => setTimeout(r, 20));

  assert.equal(topologySummaryBadge.textContent, '4/5 Active');
  const cards = findByClass(workersList, 'worker-card');
  assert.equal(cards.length, 5);

  const labelTexts = findByClass(workersList, 'worker-label-pill').map((n) => n.textContent);
  assert.deepEqual(labelTexts, ['Kursor 1', 'Kursor 2', 'Kursor 3', 'Kursor 4', 'Kursor 5']);

  const modelTexts = findByClass(workersList, 'worker-model-pill').map((n) => n.textContent);
  assert.deepEqual(modelTexts, [
    'gemini-3.1-flash-lite',
    'nvidia/nemotron-3.5-lightning-30b-a3b',
    'nvidia/nemotron-3.5-super-vl:free',
    'llama-3.3-70b-versatile',
    'mistral-small-latest'
  ]);

  const stepTexts = findByClass(workersList, 'worker-step-badge').map((n) => n.textContent);
  assert.deepEqual(stepTexts, ['2 / 15', '1 / 15', '3 / 15', '4 / 15', '1 / 15']);

  await closeAgentTabsBtn.click();
  const closeMsg = runtimeMessages.find((m) => m.type === 'CLOSE_AGENT_TABS');
  assert.ok(closeMsg, 'Clicking Close Tabs button must send CLOSE_AGENT_TABS');
  assert.equal(banner.hidden, false);
  assert.match(bannerText.textContent, /Closed 5 Kursor agent tabs/i);
});
