import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PROVIDER_ENDPOINTS,
  PROVIDER_ORDER,
  RATE_LIMITER_DEFAULTS,
  PRESET_MODELS,
  DEFAULT_ROUTING_CONFIG,
  stripMarkdownFences,
  repairJsonString,
  parseJsonResponse,
  assignWorkerModels,
  TokenBucketRateLimiter,
  testProviderKey,
  callModel
} from '../lib/api-router.js';
import { createMockFetch } from './mocks.mjs';

test('TokenBucketRateLimiter depletes capacity, refills over mocked clock, and tracks cooldowns', () => {
  let now = 10_000;
  const limiter = new TokenBucketRateLimiter({
    capacities: { gemini: 2, nvidia: 3, openrouter: 2 },
    refillRatesPerSec: { gemini: 0.5, nvidia: 1, openrouter: 0.5 },
    nowFn: () => now
  });

  assert.equal(limiter.tryConsume('gemini'), true);
  assert.equal(limiter.tryConsume('gemini'), true);
  assert.equal(limiter.tryConsume('gemini'), false);

  // Advance 1000ms -> +0.5 tokens (still < 1)
  now += 1000;
  assert.equal(limiter.tryConsume('gemini'), false);

  // Advance another 1000ms -> +0.5 tokens (total 1.0)
  now += 1000;
  assert.equal(limiter.tryConsume('gemini'), true);
  assert.equal(limiter.tryConsume('gemini'), false);

  // Cooldown tracking
  assert.equal(limiter.isCoolingDown('nvidia'), false);
  limiter.recordRateLimit('nvidia', 5000);
  assert.equal(limiter.isCoolingDown('nvidia'), true);
  now += 4999;
  assert.equal(limiter.isCoolingDown('nvidia'), true);
  now += 2;
  assert.equal(limiter.isCoolingDown('nvidia'), false);
});

test('stripMarkdownFences and parseJsonResponse handle fenced and prose-wrapped JSON', () => {
  const fencedJson = '```json\n{"summary":"ok","subtasks":[{"workerId":"w1"}]}\n```';
  assert.equal(
    stripMarkdownFences(fencedJson),
    '{"summary":"ok","subtasks":[{"workerId":"w1"}]}'
  );
  assert.deepEqual(parseJsonResponse(fencedJson), {
    summary: 'ok',
    subtasks: [{ workerId: 'w1' }]
  });

  const genericFence = '```\n[1, 2, 3]\n```';
  assert.deepEqual(parseJsonResponse(genericFence), [1, 2, 3]);

  const proseWrapped =
    'Sure, here is the JSON action:\n{"thought":"click button","action":"click","elementId":4}\nLet me know if you need anything else.';
  assert.deepEqual(parseJsonResponse(proseWrapped), {
    thought: 'click button',
    action: 'click',
    elementId: 4
  });

  assert.throws(() => parseJsonResponse('completely invalid non-json text'), SyntaxError);
});

test('callModel throws preflight error when no active API key exists for provider or failover', async () => {
  const fetchMock = createMockFetch([]);

  await assert.rejects(
    () =>
      callModel({
        provider: 'gemini',
        model: 'gemini-4-hydrogen',
        messages: [{ role: 'user', content: 'hi' }],
        keys: { gemini: '', nvidia: '', openrouter: '' },
        autoFailover: true,
        fetchImpl: fetchMock
      }),
    /No configured API key|API key/i
  );
  assert.equal(fetchMock.calls.length, 0);

  await assert.rejects(
    () =>
      callModel({
        provider: 'gemini',
        model: 'gemini-4-hydrogen',
        messages: [{ role: 'user', content: 'hi' }],
        keys: { gemini: '', nvidia: 'nvapi-backup', openrouter: '' },
        autoFailover: false,
        fetchImpl: fetchMock
      }),
    /No configured API key|API key/i
  );
  assert.equal(fetchMock.calls.length, 0);
});

test('callModel retries HTTP 429 with exponential backoff and Retry-After when autoFailover is false', async () => {
  const sleepDurations = [];
  const events = [];
  const fetchMock = createMockFetch([
    {
      status: 429,
      headers: { 'Retry-After': '2' },
      body: { error: { message: 'Rate limited' } }
    },
    {
      status: 200,
      body: {
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ text: '```json\n{"action":"done","summary":"retried ok"}\n```' }]
            }
          }
        ],
        usageMetadata: { totalTokenCount: 25 }
      }
    }
  ]);

  let now = 1000;
  const limiter = new TokenBucketRateLimiter({ nowFn: () => now });
  const res = await callModel({
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    systemPrompt: 'Respond with JSON.',
    messages: [{ role: 'user', content: 'finish' }],
    keys: { gemini: 'AIza-test-key', nvidia: 'nvapi-unused', openrouter: '' },
    autoFailover: false,
    maxRetries: 2,
    baseBackoffMs: 250,
    rateLimiter: limiter,
    fetchImpl: fetchMock,
    nowFn: () => now,
    sleepFn: async (ms) => {
      sleepDurations.push(ms);
      now += ms;
    },
    onEvent: (ev) => events.push(ev)
  });

  assert.equal(fetchMock.calls.length, 2);
  assert.equal(sleepDurations.length, 1);
  assert.ok(sleepDurations[0] >= 2000, `Expected Retry-After >= 2000ms, got ${sleepDurations[0]}`);
  assert.equal(res.providerUsed, 'gemini');
  assert.deepEqual(res.parsed, { action: 'done', summary: 'retried ok' });
  assert.ok(events.some((e) => e.type === 'rate_limit'));
});

test('callModel fails over immediately on pre-request bucket exhaustion without waiting', async () => {
  let now = 50_000;
  const sleepDurations = [];
  const events = [];
  const limiter = new TokenBucketRateLimiter({
    capacities: { gemini: 1, nvidia: 5, openrouter: 5 },
    refillRatesPerSec: { gemini: 0.01, nvidia: 1, openrouter: 1 },
    nowFn: () => now
  });
  // Deplete primary bucket before call
  assert.equal(limiter.tryConsume('gemini'), true);
  assert.equal(limiter.tryConsume('gemini'), false);

  const fetchMock = createMockFetch([
    {
      status: 200,
      body: {
        choices: [
          {
            message: {
              role: 'assistant',
              content: '{"thought":"fallback","action":"done","summary":"instant failover"}'
            }
          }
        ],
        usage: { total_tokens: 40 }
      }
    }
  ]);

  const res = await callModel({
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    systemPrompt: 'System instructions',
    messages: [
      { role: 'user', content: 'step 1' },
      { role: 'assistant', content: 'ack' },
      { role: 'user', content: 'step 2' }
    ],
    needsVision: true,
    keys: { gemini: 'AIza-1', nvidia: 'nvapi-1', openrouter: '' },
    autoFailover: true,
    rateLimiter: limiter,
    fetchImpl: fetchMock,
    sleepFn: async (ms) => {
      sleepDurations.push(ms);
    },
    onEvent: (ev) => events.push(ev)
  });

  assert.equal(sleepDurations.length, 0, 'Should fail over immediately without calling sleep/waitForSlot');
  assert.equal(fetchMock.calls.length, 1);
  assert.ok(fetchMock.calls[0].url.includes('integrate.api.nvidia.com'));
  assert.equal(res.providerUsed, 'nvidia');
  const expectedVisionModel = PRESET_MODELS.find(
    (m) => m.provider === 'nvidia' && m.supportsVision
  ).id;
  assert.equal(res.modelUsed, expectedVisionModel);
  assert.equal(res.parsed.summary, 'instant failover');
  assert.ok(events.some((e) => e.type === 'failover'));
});

test('callModel fails over on HTTP 429 and normalizes Gemini <-> OpenAI messages and OpenRouter headers', async () => {
  const events = [];
  const fetchMock = createMockFetch([
    // 1. Gemini primary hits 429
    {
      status: 429,
      headers: { 'Retry-After': '10' },
      body: { error: { message: 'Quota exceeded' } }
    },
    // 2. Fails over to OpenRouter (when nvidia key missing)
    {
      status: 200,
      body: {
        choices: [
          {
            message: {
              role: 'assistant',
              content: '```json\n{"ok":true,"via":"openrouter"}\n```'
            }
          }
        ],
        usage: { total_tokens: 33 }
      }
    }
  ]);

  const res = await callModel({
    provider: 'gemini',
    model: 'gemini-3.8-flash',
    systemPrompt: 'Be concise.',
    messages: [
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: 'hi' },
      { role: 'user', content: 'go' }
    ],
    needsVision: true,
    keys: { gemini: 'AIza-key', nvidia: '', openrouter: 'sk-or-key' },
    autoFailover: true,
    rateLimiter: new TokenBucketRateLimiter({ nowFn: () => 1000 }),
    fetchImpl: fetchMock,
    sleepFn: async () => {},
    onEvent: (ev) => events.push(ev)
  });

  assert.equal(fetchMock.calls.length, 2);

  // Verify Gemini payload normalization
  const geminiCall = fetchMock.calls[0];
  assert.ok(geminiCall.url.includes('generativelanguage.googleapis.com'));
  assert.equal(geminiCall.bodyJson.systemInstruction.parts[0].text, 'Be concise.');
  assert.deepEqual(
    geminiCall.bodyJson.contents.map((c) => c.role),
    ['user', 'model', 'user']
  );

  // Verify OpenRouter payload normalization + required headers
  const orCall = fetchMock.calls[1];
  assert.ok(orCall.url.includes('openrouter.ai/api/v1/chat/completions'));
  assert.equal(orCall.headers['HTTP-Referer'], 'https://browser-swarm.local');
  assert.equal(orCall.headers['X-Title'], 'Browser Swarm');
  assert.equal(orCall.headers.Authorization, 'Bearer sk-or-key');
  assert.deepEqual(orCall.bodyJson.messages, [
    { role: 'system', content: 'Be concise.' },
    { role: 'user', content: 'hello' },
    { role: 'assistant', content: 'hi' },
    { role: 'user', content: 'go' }
  ]);

  assert.equal(res.providerUsed, 'openrouter');
  assert.deepEqual(res.parsed, { ok: true, via: 'openrouter' });
  assert.ok(events.some((e) => e.type === 'rate_limit'));
  assert.ok(events.some((e) => e.type === 'failover'));
});

test('callModel gates response_format/responseMimeType on supportsJsonMode and handles jsonMode: false', async () => {
  const fetchMock = createMockFetch([
    // 1. OpenRouter model with supportsJsonMode: false + jsonMode: true
    {
      status: 200,
      body: {
        choices: [{ message: { content: '```json\n{"result":"parsed-without-native-json-mode"}\n```' } }]
      }
    },
    // 2. NVIDIA model with supportsJsonMode: true + jsonMode: true
    {
      status: 200,
      body: {
        choices: [{ message: { content: '{"result":"native-json-mode"}' } }]
      }
    },
    // 3. Gemini model with jsonMode: false
    {
      status: 200,
      body: {
        candidates: [{ content: { parts: [{ text: 'Plain text synthesis answer.' }] } }]
      }
    }
  ]);

  const limiter = new TokenBucketRateLimiter({ nowFn: () => 1000 });

  const r1 = await callModel({
    provider: 'openrouter',
    model: 'google/gemma-4-31b-it:free',
    messages: [{ role: 'user', content: 'return json' }],
    jsonMode: true,
    keys: { openrouter: 'sk-or-1' },
    rateLimiter: limiter,
    fetchImpl: fetchMock
  });
  assert.equal(fetchMock.calls[0].bodyJson.response_format, undefined);
  assert.deepEqual(r1.parsed, { result: 'parsed-without-native-json-mode' });

  const r2 = await callModel({
    provider: 'nvidia',
    model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    messages: [{ role: 'user', content: 'return json' }],
    jsonMode: true,
    keys: { nvidia: 'nvapi-1' },
    rateLimiter: limiter,
    fetchImpl: fetchMock
  });
  assert.deepEqual(fetchMock.calls[1].bodyJson.response_format, { type: 'json_object' });
  assert.deepEqual(r2.parsed, { result: 'native-json-mode' });

  const r3 = await callModel({
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    messages: [{ role: 'user', content: 'summarize' }],
    jsonMode: false,
    keys: { gemini: 'AIza-1' },
    rateLimiter: limiter,
    fetchImpl: fetchMock
  });
  assert.equal(fetchMock.calls[2].bodyJson.generationConfig?.responseMimeType, undefined);
  assert.equal(r3.text, 'Plain text synthesis answer.');
  assert.equal(r3.parsed, null);
});

test('testProviderKey pings Gemini, NVIDIA NIM, and OpenRouter endpoints with expected auth and reports status', async () => {
  const fetchMock = createMockFetch([
    { status: 200, body: { models: [] } },
    { status: 200, body: { data: [] } },
    { status: 401, body: { error: { message: 'Invalid key' } } }
  ]);

  const gRes = await testProviderKey('gemini', 'AIza-abc', { fetchImpl: fetchMock });
  assert.equal(gRes.ok, true);
  assert.equal(gRes.provider, 'gemini');
  assert.equal(gRes.status, 200);
  assert.equal(typeof gRes.latencyMs, 'number');
  assert.ok(fetchMock.calls[0].url.includes('generativelanguage.googleapis.com/v1beta/models?key=AIza-abc'));

  const nRes = await testProviderKey('nvidia', 'nvapi-xyz', { fetchImpl: fetchMock });
  assert.equal(nRes.ok, true);
  assert.equal(nRes.provider, 'nvidia');
  assert.equal(fetchMock.calls[1].url, 'https://integrate.api.nvidia.com/v1/models');
  assert.equal(fetchMock.calls[1].headers.Authorization, 'Bearer nvapi-xyz');

  const oRes = await testProviderKey('openrouter', 'sk-or-bad', { fetchImpl: fetchMock });
  assert.equal(oRes.ok, false);
  assert.equal(oRes.provider, 'openrouter');
  assert.equal(oRes.status, 401);
  assert.equal(fetchMock.calls[2].url, 'https://openrouter.ai/api/v1/auth/key');
  assert.equal(fetchMock.calls[2].headers.Authorization, 'Bearer sk-or-bad');

  const emptyRes = await testProviderKey('gemini', '', { fetchImpl: fetchMock });
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.skipped, true);
});

test('exports catalog constants with expected defaults and 19 verified preset models across 7 providers', () => {
  assert.ok(PROVIDER_ENDPOINTS);
  assert.deepEqual(PROVIDER_ORDER, ['gemini', 'nvidia', 'openrouter', 'groq', 'mistral', 'zai', 'cloudflare']);
  assert.ok(RATE_LIMITER_DEFAULTS.capacities.groq > 0);
  assert.ok(RATE_LIMITER_DEFAULTS.capacities.mistral > 0);
  assert.ok(RATE_LIMITER_DEFAULTS.capacities.zai > 0);
  assert.ok(RATE_LIMITER_DEFAULTS.capacities.cloudflare > 0);
  assert.equal(PROVIDER_ENDPOINTS.groq.chatUrl, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(PROVIDER_ENDPOINTS.mistral.chatUrl, 'https://api.mistral.ai/v1/chat/completions');
  assert.equal(PROVIDER_ENDPOINTS.zai.chatUrl, 'https://api.z.ai/api/paas/v4/chat/completions');
  assert.equal(
    PROVIDER_ENDPOINTS.cloudflare.chatUrl('acct-123'),
    'https://api.cloudflare.com/client/v4/accounts/acct-123/ai/v1/chat/completions'
  );

  assert.equal(PRESET_MODELS.length, 19);
  assert.equal(DEFAULT_ROUTING_CONFIG.autoFailover, true);
  assert.equal(DEFAULT_ROUTING_CONFIG.maxWorkers, 3);
  assert.equal(DEFAULT_ROUTING_CONFIG.maxParallelTabs, 3);
  assert.equal(DEFAULT_ROUTING_CONFIG.multiModelRotation, true);
  assert.equal(DEFAULT_ROUTING_CONFIG.autoCloseAgentTabs, true);

  const expectedIds = [
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3.1-flash-lite',
    'nvidia/nemotron-3.5-super-vl-120b-a12b',
    'nvidia/nemotron-3.5-lightning-30b-a3b',
    'nvidia/nemotron-3.5-super-vl:free',
    'google/gemma-4-31b-it:free',
    'recursive/flint-1.1:free',
    'scaledown/toolcall:free',
    'meta/muse-ember-1.1:free',
    'openrouter/free',
    'llama-3.3-70b-versatile',
    'openai/gpt-oss-120b',
    'qwen/qwen3.8-27b',
    'mistral-small-latest',
    'codestral-latest',
    'glm-4.7-flash',
    'glm-4.6v-flash',
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast'
  ];
  const ids = PRESET_MODELS.map((m) => m.id);
  assert.deepEqual(ids, expectedIds);
  assert.equal(ids.includes('deepseek-ai/deepseek-v4.1-flash'), false);

  const providers = new Set(PRESET_MODELS.map((m) => m.provider));
  assert.deepEqual([...providers], ['gemini', 'nvidia', 'openrouter', 'groq', 'mistral', 'zai', 'cloudflare']);
});

test('assignWorkerModels distributes 3-5 workers across distinct models/providers when rotationEnabled is true and pins when false', () => {
  assert.deepEqual(assignWorkerModels(0, ['gemini']), []);

  // 5-provider diverse rotation from provider list
  const fiveProviderPlan = assignWorkerModels(
    5,
    ['gemini', 'nvidia', 'openrouter', 'groq', 'mistral'],
    true
  );
  assert.equal(fiveProviderPlan.length, 5);
  assert.deepEqual(
    fiveProviderPlan.map((w) => w.workerIndex),
    [0, 1, 2, 3, 4]
  );
  assert.equal(new Set(fiveProviderPlan.map((w) => w.provider)).size, 5);
  assert.equal(new Set(fiveProviderPlan.map((w) => w.model)).size, 5);

  // Key-object signature filters empty keys and rotates across active providers
  const keyObjPlan = assignWorkerModels(
    4,
    {
      gemini: 'AIza-1',
      nvidia: '',
      openrouter: 'sk-or-1',
      groq: 'gsk-1',
      mistral: 'mis-1'
    },
    true
  );
  assert.equal(keyObjPlan.length, 4);
  assert.deepEqual(
    keyObjPlan.map((w) => w.provider),
    ['gemini', 'openrouter', 'groq', 'mistral']
  );
  assert.equal(new Set(keyObjPlan.map((w) => w.model)).size, 4);

  // Single-provider multi-model rotation (3 Gemini workers -> 3 distinct Gemini models)
  const singleGeminiPlan = assignWorkerModels(3, ['gemini'], true);
  assert.equal(singleGeminiPlan.length, 3);
  assert.ok(singleGeminiPlan.every((w) => w.provider === 'gemini'));
  assert.equal(new Set(singleGeminiPlan.map((w) => w.model)).size, 3);

  // Single-provider multi-model rotation (5 OpenRouter workers -> 5 distinct OpenRouter models)
  const singleOrPlan = assignWorkerModels(5, ['openrouter'], true);
  assert.equal(singleOrPlan.length, 5);
  assert.ok(singleOrPlan.every((w) => w.provider === 'openrouter'));
  assert.equal(new Set(singleOrPlan.map((w) => w.model)).size, 5);

  // rotationEnabled: false pins all workers to preferred model if provider is active
  const pinnedPreferred = assignWorkerModels(
    4,
    { gemini: 'AIza-1', nvidia: 'nvapi-1' },
    false,
    { provider: 'nvidia', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b' }
  );
  assert.equal(pinnedPreferred.length, 4);
  assert.ok(
    pinnedPreferred.every(
      (w) => w.provider === 'nvidia' && w.model === 'nvidia/nemotron-3.5-super-vl-120b-a12b'
    )
  );

  // rotationEnabled: false falls back to first active provider's primary worker model when preferred is inactive
  const pinnedFallback = assignWorkerModels(
    3,
    { groq: 'gsk-1', mistral: 'mis-1' },
    false,
    { provider: 'gemini', model: 'gemini-3.1-flash-lite' }
  );
  assert.equal(pinnedFallback.length, 3);
  assert.ok(
    pinnedFallback.every(
      (w) => w.provider === 'groq' && w.model === 'llama-3.3-70b-versatile'
    )
  );
});

test('NVIDIA NIM Lightning disables thinking via chat_template_kwargs and omits response_format while Super VL keeps response_format', async () => {
  const fetchMock = createMockFetch([
    {
      status: 200,
      body: { choices: [{ message: { content: '{"action":"done","summary":"lightning ok"}' } }] }
    },
    {
      status: 200,
      body: { choices: [{ message: { content: '{"action":"done","summary":"super ok"}' } }] }
    }
  ]);
  const limiter = new TokenBucketRateLimiter({ nowFn: () => 1000 });

  const lightningRes = await callModel({
    provider: 'nvidia',
    model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    messages: [{ role: 'user', content: 'extract data' }],
    jsonMode: true,
    keys: { nvidia: 'nvapi-1' },
    rateLimiter: limiter,
    fetchImpl: fetchMock
  });

  assert.deepEqual(fetchMock.calls[0].bodyJson.chat_template_kwargs, { enable_thinking: false });
  assert.equal(fetchMock.calls[0].bodyJson.response_format, undefined);
  assert.deepEqual(lightningRes.parsed, { action: 'done', summary: 'lightning ok' });

  const superRes = await callModel({
    provider: 'nvidia',
    model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    messages: [{ role: 'user', content: 'extract data' }],
    jsonMode: true,
    keys: { nvidia: 'nvapi-1' },
    rateLimiter: limiter,
    fetchImpl: fetchMock
  });

  assert.equal(fetchMock.calls[1].bodyJson.chat_template_kwargs, undefined);
  assert.deepEqual(fetchMock.calls[1].bodyJson.response_format, { type: 'json_object' });
  assert.deepEqual(superRes.parsed, { action: 'done', summary: 'super ok' });
});

test('Groq and Mistral support callModel and testProviderKey with Bearer auth', async () => {
  const fetchMock = createMockFetch([
    {
      status: 200,
      body: { choices: [{ message: { content: '{"via":"groq"}' } }], usage: { total_tokens: 15 } }
    },
    {
      status: 200,
      body: { choices: [{ message: { content: '{"via":"mistral"}' } }], usage: { total_tokens: 18 } }
    },
    { status: 200, body: { data: [] } },
    { status: 403, body: { error: { message: 'Forbidden' } } }
  ]);
  const limiter = new TokenBucketRateLimiter({ nowFn: () => 1000 });

  const groqRes = await callModel({
    provider: 'groq',
    model: 'llama-3.3-70b-versatile',
    messages: [{ role: 'user', content: 'hi' }],
    jsonMode: true,
    keys: { groq: 'gsk-test-123' },
    rateLimiter: limiter,
    fetchImpl: fetchMock
  });
  assert.equal(fetchMock.calls[0].url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(fetchMock.calls[0].headers.Authorization, 'Bearer gsk-test-123');
  assert.deepEqual(fetchMock.calls[0].bodyJson.response_format, { type: 'json_object' });
  assert.equal(groqRes.providerUsed, 'groq');
  assert.deepEqual(groqRes.parsed, { via: 'groq' });

  const mistralRes = await callModel({
    provider: 'mistral',
    model: 'mistral-small-latest',
    messages: [{ role: 'user', content: 'hi' }],
    jsonMode: true,
    keys: { mistral: 'mis-test-456' },
    rateLimiter: limiter,
    fetchImpl: fetchMock
  });
  assert.equal(fetchMock.calls[1].url, 'https://api.mistral.ai/v1/chat/completions');
  assert.equal(fetchMock.calls[1].headers.Authorization, 'Bearer mis-test-456');
  assert.deepEqual(fetchMock.calls[1].bodyJson.response_format, { type: 'json_object' });
  assert.equal(mistralRes.providerUsed, 'mistral');
  assert.deepEqual(mistralRes.parsed, { via: 'mistral' });

  const groqKeyRes = await testProviderKey('groq', 'gsk-test-123', { fetchImpl: fetchMock });
  assert.equal(groqKeyRes.ok, true);
  assert.equal(groqKeyRes.provider, 'groq');
  assert.equal(fetchMock.calls[2].url, 'https://api.groq.com/openai/v1/models');
  assert.equal(fetchMock.calls[2].headers.Authorization, 'Bearer gsk-test-123');

  const mistralKeyRes = await testProviderKey('mistral', 'mis-bad', { fetchImpl: fetchMock });
  assert.equal(mistralKeyRes.ok, false);
  assert.equal(mistralKeyRes.provider, 'mistral');
  assert.equal(mistralKeyRes.status, 403);
  assert.equal(fetchMock.calls[3].url, 'https://api.mistral.ai/v1/models');
  assert.equal(fetchMock.calls[3].headers.Authorization, 'Bearer mis-bad');
});

test('repairJsonString and parseJsonResponse fix unquoted keys and trailing commas while preserving quoted strings', () => {
  const unquotedAndTrailing = `{
    action: "type",
    elementId: 3,
    params: { text: "note: {keep: unquoted,},", clear: true, },
    tags: ["a", "b",],
  }`;
  const repaired = repairJsonString(unquotedAndTrailing);
  assert.ok(repaired.includes('"note: {keep: unquoted,},"'), 'Quoted string contents must not be altered');
  assert.deepEqual(parseJsonResponse(unquotedAndTrailing), {
    action: 'type',
    elementId: 3,
    params: { text: 'note: {keep: unquoted,},', clear: true },
    tags: ['a', 'b']
  });

  const proseMalformed = 'Here is the plan:\n```json\n{ summary: "ok", subtasks: [ { workerId: "w1", }, ], }\n```';
  assert.deepEqual(parseJsonResponse(proseMalformed), {
    summary: 'ok',
    subtasks: [{ workerId: 'w1' }]
  });

  assert.throws(() => parseJsonResponse('{ unrecoverable: [ }'), SyntaxError);
});

test('callModel treats empty or non-JSON HTTP 200 responses as retryable failures and triggers instant failover', async () => {
  // 1. Instant cross-provider failover on empty 200 & non-JSON 200 without sleeping
  const failoverEvents = [];
  const sleepCalls = [];
  const failoverFetch = createMockFetch([
    { status: 200, body: '' },
    { status: 200, body: '<html>Bad Gateway</html>' },
    { status: 200, body: { choices: [{ message: { content: '   ' } }] } },
    { status: 200, body: { choices: [{ message: { content: '{"ok":true,"via":"groq"}' } }] } }
  ]);

  const failoverRes = await callModel({
    provider: 'gemini',
    model: 'gemini-3.1-flash-lite',
    messages: [{ role: 'user', content: 'go' }],
    keys: {
      gemini: 'AIza-1',
      nvidia: 'nvapi-1',
      openrouter: 'sk-or-1',
      groq: 'gsk-1'
    },
    autoFailover: true,
    rateLimiter: new TokenBucketRateLimiter({ nowFn: () => 1000 }),
    fetchImpl: failoverFetch,
    sleepFn: async (ms) => {
      sleepCalls.push(ms);
    },
    onEvent: (ev) => failoverEvents.push(ev)
  });

  assert.equal(failoverFetch.calls.length, 4);
  assert.equal(sleepCalls.length, 0, 'Should fail over across providers without sleeping');
  assert.equal(failoverRes.providerUsed, 'groq');
  assert.deepEqual(failoverRes.parsed, { ok: true, via: 'groq' });
  const emptyFailovers = failoverEvents.filter((e) => e.type === 'failover' && e.status === 502);
  assert.equal(emptyFailovers.length, 3);
  assert.ok(emptyFailovers.every((e) => e.reason === 'empty_200'));

  // 2. Retry with backoff when autoFailover is false, succeeding on retry and throwing when exhausted
  const retrySleeps = [];
  const retryFetch = createMockFetch([
    { status: 200, body: '' },
    {
      status: 200,
      body: {
        candidates: [{ content: { parts: [{ text: '{"action":"done","summary":"recovered"}' }] } }]
      }
    }
  ]);

  let now = 2000;
  const retryRes = await callModel({
    provider: 'gemini',
    model: 'gemini-3.1-flash-lite',
    messages: [{ role: 'user', content: 'retry test' }],
    keys: { gemini: 'AIza-1', groq: 'gsk-unused' },
    autoFailover: false,
    maxRetries: 2,
    baseBackoffMs: 100,
    rateLimiter: new TokenBucketRateLimiter({ nowFn: () => now }),
    fetchImpl: retryFetch,
    nowFn: () => now,
    sleepFn: async (ms) => {
      retrySleeps.push(ms);
      now += ms;
    }
  });
  assert.equal(retryFetch.calls.length, 2);
  assert.equal(retrySleeps.length, 1);
  assert.deepEqual(retryRes.parsed, { action: 'done', summary: 'recovered' });

  const exhaustedFetch = createMockFetch([
    { status: 200, body: '' },
    { status: 200, body: '' }
  ]);
  await assert.rejects(
    () =>
      callModel({
        provider: 'nvidia',
        model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
        messages: [{ role: 'user', content: 'fail' }],
        keys: { nvidia: 'nvapi-1' },
        autoFailover: false,
        maxRetries: 1,
        baseBackoffMs: 10,
        rateLimiter: new TokenBucketRateLimiter({ nowFn: () => now }),
        fetchImpl: exhaustedFetch,
        nowFn: () => now,
        sleepFn: async (ms) => {
          now += ms;
        }
      }),
    /empty 200/i
  );
});

test('callModel fails over immediately on HTTP 410 and HTTP 404 when autoFailover is true', async () => {
  const events = [];
  const fetchMock = createMockFetch([
    { status: 410, body: { error: { message: 'Model retired' } } },
    { status: 404, body: { error: { message: 'Model not found' } } },
    {
      status: 200,
      body: {
        choices: [{ message: { content: '{"action":"done","summary":"recovered via openrouter"}' } }]
      }
    }
  ]);

  const res = await callModel({
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    messages: [{ role: 'user', content: 'go' }],
    keys: { gemini: 'AIza-1', nvidia: 'nvapi-1', openrouter: 'sk-or-1' },
    autoFailover: true,
    rateLimiter: new TokenBucketRateLimiter({ nowFn: () => 1000 }),
    fetchImpl: fetchMock,
    sleepFn: async () => {},
    onEvent: (ev) => events.push(ev)
  });

  assert.equal(fetchMock.calls.length, 3);
  assert.equal(res.providerUsed, 'openrouter');
  assert.deepEqual(res.parsed, { action: 'done', summary: 'recovered via openrouter' });
  const failovers = events.filter((e) => e.type === 'failover');
  assert.equal(failovers.length, 2);
  assert.equal(failovers[0].status, 410);
  assert.equal(failovers[1].status, 404);
});

test('callModel enforces AbortController timeoutMs and fails over on timeout while preserving caller AbortError', async () => {
  const events = [];
  let callIndex = 0;
  const hangingThenSuccessFetch = (_url, init = {}) => {
    callIndex++;
    if (callIndex === 1) {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        }, { once: true });
      });
    }
    return Promise.resolve({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: { get: () => null },
      async text() {
        return JSON.stringify({ choices: [{ message: { content: '{"ok":true,"via":"nvidia"}' } }] });
      },
      async json() {
        return { choices: [{ message: { content: '{"ok":true,"via":"nvidia"}' } }] };
      }
    });
  };

  const res = await callModel({
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    messages: [{ role: 'user', content: 'hi' }],
    keys: { gemini: 'AIza-1', nvidia: 'nvapi-1', openrouter: '' },
    autoFailover: true,
    timeoutMs: 25,
    rateLimiter: new TokenBucketRateLimiter({ nowFn: () => 1000 }),
    fetchImpl: hangingThenSuccessFetch,
    onEvent: (ev) => events.push(ev)
  });

  assert.equal(res.providerUsed, 'nvidia');
  assert.deepEqual(res.parsed, { ok: true, via: 'nvidia' });
  assert.ok(events.some((e) => e.type === 'failover' && e.status === 408));
});

test('Z.ai and Cloudflare Workers AI support callModel, testProviderKey, and cross-provider failover on 429/empty 200', async () => {
  const fetchMock = createMockFetch([
    {
      status: 200,
      body: { choices: [{ message: { content: '{"via":"zai-flash"}' } }], usage: { total_tokens: 14 } }
    },
    {
      status: 200,
      body: { choices: [{ message: { content: '{"via":"cloudflare-ai"}' } }], usage: { total_tokens: 19 } }
    },
    { status: 200, body: { data: [] } },
    { status: 200, body: { success: true, result: [] } },
    // Failover test: Groq 429 -> Mistral empty 200 -> Z.ai succeeds -> or Cloudflare
    { status: 429, body: { error: { message: 'Too many requests' } } },
    { status: 200, body: { choices: [{ message: { content: '' } }] } },
    { status: 200, body: { choices: [{ message: { content: '{"via":"zai-failover"}' } }] } }
  ]);
  const limiter = new TokenBucketRateLimiter({ nowFn: () => 1000 });

  const zaiRes = await callModel({
    provider: 'zai',
    model: 'glm-4.7-flash',
    messages: [{ role: 'user', content: 'hi zai' }],
    jsonMode: true,
    keys: { zaiApiKey: 'zai-secret-1' },
    rateLimiter: limiter,
    fetchImpl: fetchMock
  });
  assert.equal(fetchMock.calls[0].url, 'https://api.z.ai/api/paas/v4/chat/completions');
  assert.equal(fetchMock.calls[0].headers.Authorization, 'Bearer zai-secret-1');
  assert.equal(fetchMock.calls[0].bodyJson.model, 'glm-4.7-flash');
  assert.equal(zaiRes.providerUsed, 'zai');
  assert.deepEqual(zaiRes.parsed, { via: 'zai-flash' });

  const cfRes = await callModel({
    provider: 'cloudflare',
    model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    messages: [{ role: 'user', content: 'hi cloudflare' }],
    jsonMode: true,
    keys: { cloudflareAccountId: 'acct-999', cloudflareApiToken: 'cf-tok-abc' },
    rateLimiter: limiter,
    fetchImpl: fetchMock
  });
  assert.equal(
    fetchMock.calls[1].url,
    'https://api.cloudflare.com/client/v4/accounts/acct-999/ai/v1/chat/completions'
  );
  assert.equal(fetchMock.calls[1].headers.Authorization, 'Bearer cf-tok-abc');
  assert.equal(fetchMock.calls[1].bodyJson.model, '@cf/meta/llama-3.3-70b-instruct-fp8-fast');
  assert.equal(cfRes.providerUsed, 'cloudflare');
  assert.deepEqual(cfRes.parsed, { via: 'cloudflare-ai' });

  const zaiPing = await testProviderKey('zai', 'zai-secret-1', { fetchImpl: fetchMock });
  assert.equal(zaiPing.ok, true);
  assert.equal(fetchMock.calls[2].url, 'https://api.z.ai/api/paas/v4/models');
  assert.equal(fetchMock.calls[2].headers.Authorization, 'Bearer zai-secret-1');

  const cfPing = await testProviderKey(
    'cloudflare',
    { cloudflareAccountId: 'acct-999', cloudflareApiToken: 'cf-tok-abc' },
    { fetchImpl: fetchMock }
  );
  assert.equal(cfPing.ok, true);
  assert.equal(
    fetchMock.calls[3].url,
    'https://api.cloudflare.com/client/v4/accounts/acct-999/ai/models/search'
  );
  assert.equal(fetchMock.calls[3].headers.Authorization, 'Bearer cf-tok-abc');

  const cfIncomplete = await testProviderKey(
    'cloudflare',
    { cloudflareAccountId: 'acct-999', cloudflareApiToken: '' },
    { fetchImpl: fetchMock }
  );
  assert.equal(cfIncomplete.ok, false);
  assert.match(cfIncomplete.error, /Token/i);

  // Cross-provider failover from Groq (429) -> Gemini/Mistral (empty 200) -> Z.ai (200)
  const failoverEvents = [];
  const failoverRes = await callModel({
    provider: 'groq',
    model: 'openai/gpt-oss-120b',
    messages: [{ role: 'user', content: 'route across providers' }],
    keys: {
      groqApiKey: 'gsk-1',
      mistralApiKey: 'mis-1',
      zaiApiKey: 'zai-1',
      cloudflareAccountId: 'acct-999',
      cloudflareApiToken: 'cf-tok-abc'
    },
    autoFailover: true,
    rateLimiter: new TokenBucketRateLimiter({ nowFn: () => 2000 }),
    fetchImpl: fetchMock,
    sleepFn: async () => {},
    onEvent: (ev) => failoverEvents.push(ev)
  });

  assert.equal(failoverRes.providerUsed, 'zai');
  assert.deepEqual(failoverRes.parsed, { via: 'zai-failover' });
  assert.equal(failoverEvents.filter((e) => e.type === 'failover').length, 2);
});

test('assignWorkerModels spreads across Groq, Mistral, Z.ai, and Cloudflare and supports smart task routing', () => {
  const keys = {
    gemini: 'AIza-1',
    groqApiKey: 'gsk-1',
    mistralApiKey: 'mis-1',
    zaiApiKey: 'zai-1',
    cloudflareAccountId: 'acct-1',
    cloudflareApiToken: 'cf-1'
  };

  const fivePlan = assignWorkerModels(5, keys, true);
  assert.equal(fivePlan.length, 5);
  assert.deepEqual(
    fivePlan.map((w) => w.provider),
    ['gemini', 'groq', 'mistral', 'zai', 'cloudflare']
  );
  assert.equal(new Set(fivePlan.map((w) => w.model)).size, 5);

  // Incomplete Cloudflare credentials must NOT include cloudflare in active rotation
  const incompleteCfPlan = assignWorkerModels(
    3,
    { zai: 'zai-1', cloudflareAccountId: 'acct-only', cloudflareApiToken: '' },
    true
  );
  assert.ok(incompleteCfPlan.every((w) => w.provider === 'zai'));

  // Smart task routing matches vision and coding subtasks to capable presets while keeping provider diversity
  const smartPlan = assignWorkerModels(
    4,
    { groq: 'gsk-1', mistral: 'mis-1', zai: 'zai-1', cloudflareAccountId: 'acct-1', cloudflareApiToken: 'cf-1' },
    true,
    null,
    {
      subtasks: [
        { objective: 'Write a JavaScript regex parser for code', startUrl: 'https://a.example' },
        { objective: 'Debug TypeScript code snippet', startUrl: 'https://b.example' },
        { objective: 'Inspect screenshot visual layout', needsVision: true, startUrl: 'https://c.example' },
        { objective: 'Summarize table text', startUrl: 'https://d.example' }
      ]
    }
  );
  assert.equal(new Set(smartPlan.map((w) => w.provider)).size, 4);
  assert.equal(smartPlan[0].model, 'qwen/qwen3.8-27b');
  assert.equal(smartPlan[1].model, 'codestral-latest');
  assert.equal(smartPlan[2].model, 'glm-4.6v-flash');
  assert.equal(smartPlan[3].model, '@cf/meta/llama-3.3-70b-instruct-fp8-fast');
});
