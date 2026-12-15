export const PROVIDER_ENDPOINTS = {
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    modelsUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
    generateUrl: (model, apiKey) =>
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
  },
  nvidia: {
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    modelsUrl: 'https://integrate.api.nvidia.com/v1/models',
    chatUrl: 'https://integrate.api.nvidia.com/v1/chat/completions'
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    authKeyUrl: 'https://openrouter.ai/api/v1/auth/key',
    chatUrl: 'https://openrouter.ai/api/v1/chat/completions'
  },
  groq: {
    baseUrl: 'https://api.groq.com/openai/v1',
    modelsUrl: 'https://api.groq.com/openai/v1/models',
    chatUrl: 'https://api.groq.com/openai/v1/chat/completions'
  },
  mistral: {
    baseUrl: 'https://api.mistral.ai/v1',
    modelsUrl: 'https://api.mistral.ai/v1/models',
    chatUrl: 'https://api.mistral.ai/v1/chat/completions'
  },
  zai: {
    baseUrl: 'https://api.z.ai/api/paas/v4',
    modelsUrl: 'https://api.z.ai/api/paas/v4/models',
    chatUrl: 'https://api.z.ai/api/paas/v4/chat/completions'
  },
  cloudflare: {
    baseUrl: (accountId) =>
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(String(accountId || '').trim())}/ai/v1`,
    modelsUrl: (accountId) =>
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(String(accountId || '').trim())}/ai/models/search`,
    chatUrl: (accountId) =>
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(String(accountId || '').trim())}/ai/v1/chat/completions`
  }
};

export const PRESET_MODELS = [
  // Google AI Studio (Gemini)
  { provider: 'gemini', id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', supportsVision: true, supportsJsonMode: true },
  { provider: 'gemini', id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', supportsVision: true, supportsJsonMode: true },
  { provider: 'gemini', id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite', supportsVision: true, supportsJsonMode: true },
  // NVIDIA NIM
  { provider: 'nvidia', id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', label: 'Nemotron 3.5 Super VL 120B', supportsVision: true, supportsJsonMode: true },
  { provider: 'nvidia', id: 'nvidia/nemotron-3.5-lightning-30b-a3b', label: 'Nemotron 3.5 Lightning 30B', supportsVision: false, supportsJsonMode: false },
  // OpenRouter Free
  { provider: 'openrouter', id: 'nvidia/nemotron-3.5-super-vl:free', label: 'Nemotron 3.5 Super VL (Free)', supportsVision: true, supportsJsonMode: true },
  { provider: 'openrouter', id: 'google/gemma-4-31b-it:free', label: 'Gemma 4 31B IT (Free)', supportsVision: true, supportsJsonMode: false },
  { provider: 'openrouter', id: 'recursive/flint-1.1:free', label: 'Recursive Flint 1.1 (Free)', supportsVision: false, supportsJsonMode: false },
  { provider: 'openrouter', id: 'scaledown/toolcall:free', label: 'ScaleDown ToolCall (Free)', supportsVision: false, supportsJsonMode: false },
  { provider: 'openrouter', id: 'meta/muse-ember-1.1:free', label: 'Meta Muse Ember 1.1 (Free)', supportsVision: false, supportsJsonMode: false },
  { provider: 'openrouter', id: 'openrouter/free', label: 'OpenRouter Auto Free', supportsVision: false, supportsJsonMode: false },
  // Groq
  { provider: 'groq', id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B Versatile', supportsVision: false, supportsJsonMode: true },
  { provider: 'groq', id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B (Groq)', supportsVision: false, supportsJsonMode: true },
  { provider: 'groq', id: 'qwen/qwen3.8-27b', label: 'Qwen 3.8 27B (Groq)', supportsVision: false, supportsJsonMode: true },
  // Mistral
  { provider: 'mistral', id: 'mistral-small-latest', label: 'Mistral Small Latest', supportsVision: false, supportsJsonMode: true },
  { provider: 'mistral', id: 'codestral-latest', label: 'Codestral Latest', supportsVision: false, supportsJsonMode: true },
  // Z.ai
  { provider: 'zai', id: 'glm-4.7-flash', label: 'GLM-4.7 Flash (Z.ai)', supportsVision: false, supportsJsonMode: true },
  { provider: 'zai', id: 'glm-4.6v-flash', label: 'GLM-4.6V Flash Vision (Z.ai)', supportsVision: true, supportsJsonMode: true },
  // Cloudflare Workers AI
  { provider: 'cloudflare', id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', label: 'Llama 3.3 70B FP8 Fast (Cloudflare)', supportsVision: false, supportsJsonMode: true }
];

export const DEFAULT_ROUTING_CONFIG = {
  commanderProvider: 'gemini',
  commanderModel: 'gemini-4-hydrogen',
  workerProvider: 'gemini',
  workerModel: 'gemini-3.1-flash-lite',
  autoFailover: true,
  maxWorkers: 3,
  maxParallelTabs: 3,
  multiModelRotation: true,
  autoCloseAgentTabs: true,
  maxStepsPerWorker: 15
};

export const PROVIDER_ORDER = ['gemini', 'nvidia', 'openrouter', 'groq', 'mistral', 'zai', 'cloudflare'];
const DEFAULT_REQUEST_TIMEOUT_MS = 18000;

const DEFAULT_CAPACITIES = {
  gemini: 15,
  nvidia: 20,
  openrouter: 15,
  groq: 20,
  mistral: 15,
  zai: 15,
  cloudflare: 20
};

const DEFAULT_REFILL_RATES = {
  gemini: 0.5,
  nvidia: 0.67,
  openrouter: 0.5,
  groq: 0.67,
  mistral: 0.5,
  zai: 0.5,
  cloudflare: 0.67
};

export const RATE_LIMITER_DEFAULTS = {
  capacities: DEFAULT_CAPACITIES,
  refillRatesPerSec: DEFAULT_REFILL_RATES
};

const WORKER_MODEL_PRIORITY = {
  gemini: ['gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen'],
  nvidia: ['nvidia/nemotron-3.5-lightning-30b-a3b', 'nvidia/nemotron-3.5-super-vl-120b-a12b'],
  openrouter: [
    'nvidia/nemotron-3.5-super-vl:free',
    'google/gemma-4-31b-it:free',
    'recursive/flint-1.1:free',
    'scaledown/toolcall:free',
    'meta/muse-ember-1.1:free',
    'openrouter/free'
  ],
  groq: ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b'],
  mistral: ['mistral-small-latest', 'codestral-latest'],
  zai: ['glm-4.7-flash', 'glm-4.6v-flash'],
  cloudflare: ['@cf/meta/llama-3.3-70b-instruct-fp8-fast']
};

function createAbortError(reason) {
  if (reason instanceof Error && reason.name === 'AbortError') {
    return reason;
  }
  const err = new Error(typeof reason === 'string' && reason ? reason : 'Operation aborted');
  err.name = 'AbortError';
  return err;
}

function createTimeoutError(timeoutMs) {
  const err = new Error(`Request timed out after ${timeoutMs}ms`);
  err.name = 'TimeoutError';
  err.isTimeout = true;
  return err;
}

/**
 * Execute fetch with an AbortController request timeout chained to an optional caller signal.
 * Distinguishes request timeouts (TimeoutError) from caller aborts (AbortError).
 */
function fetchWithTimeout(fetchImpl, url, init, callerSignal, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS) {
  if (callerSignal?.aborted) {
    return Promise.reject(createAbortError(callerSignal.reason));
  }

  const controller = new AbortController();
  const effectiveTimeoutMs = timeoutMs === undefined ? DEFAULT_REQUEST_TIMEOUT_MS : Number(timeoutMs);
  const hasTimeout = Number.isFinite(effectiveTimeoutMs) && effectiveTimeoutMs > 0;

  return new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let timer = null;

    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    };

    const onCallerAbort = () => {
      const abortErr = createAbortError(callerSignal.reason);
      controller.abort(abortErr);
      if (!settled) {
        settled = true;
        cleanup();
        reject(abortErr);
      }
    };

    if (callerSignal) {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }

    if (hasTimeout) {
      timer = setTimeout(() => {
        timedOut = true;
        const timeoutErr = createTimeoutError(effectiveTimeoutMs);
        controller.abort(timeoutErr);
        if (!settled) {
          settled = true;
          cleanup();
          reject(timeoutErr);
        }
      }, effectiveTimeoutMs);
    }

    Promise.resolve()
      .then(() => fetchImpl(url, { ...init, signal: controller.signal }))
      .then(
        (res) => {
          if (!settled) {
            settled = true;
            cleanup();
            resolve(res);
          }
        },
        (err) => {
          if (!settled) {
            settled = true;
            cleanup();
            if (callerSignal?.aborted) {
              reject(createAbortError(callerSignal.reason));
            } else if (timedOut) {
              reject(createTimeoutError(effectiveTimeoutMs));
            } else {
              reject(err);
            }
          }
        }
      );
  });
}

export function defaultSleep(ms, signal) {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal.reason));
  }
  const delay = Math.max(0, Number(ms) || 0);
  if (delay === 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      reject(createAbortError(signal?.reason));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, delay);
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

export function stripMarkdownFences(text) {
  if (typeof text !== 'string') {
    return '';
  }
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    return '';
  }

  // Exact full-string fence: ```json\n...\n``` or ```\n...\n```
  const fullMatch = trimmed.match(/^```(?:[ \t]*[a-zA-Z0-9_-]+)?[ \t]*\r?\n?([\s\S]*?)\r?\n?[ \t]*```$/);
  if (fullMatch) {
    return fullMatch[1].trim();
  }

  // Embedded fenced block inside prose with line-anchored closing fence (tolerates inline ``` inside strings)
  const lineAnchoredEmbedded = trimmed.match(/```(?:[ \t]*(?:json|JSON|[a-zA-Z0-9_-]+))?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```(?=[ \t]*(?:\r?\n|$))/);
  if (lineAnchoredEmbedded) {
    return lineAnchoredEmbedded[1].trim();
  }

  // Embedded fenced block inside prose
  const embeddedMatch = trimmed.match(/```(?:[ \t]*(?:json|JSON|[a-zA-Z0-9_-]+))?\s*\r?\n?([\s\S]*?)\r?\n?\s*```/);
  if (embeddedMatch) {
    return embeddedMatch[1].trim();
  }

  // Unclosed leading fence fallback
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:[ \t]*[a-zA-Z0-9_-]+)?\s*\r?\n?/, '').replace(/\r?\n?\s*```$/, '').trim();
  }

  return trimmed;
}

function extractBalancedJsonSlices(input) {
  const candidates = [];
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch !== '{' && ch !== '[') continue;

    const stack = [ch === '{' ? '}' : ']'];
    let inString = false;
    let escaped = false;

    for (let j = i + 1; j < input.length; j++) {
      const c = input[j];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (c === '\\') {
          escaped = true;
        } else if (c === '"') {
          inString = false;
        }
        continue;
      }

      if (c === '"') {
        inString = true;
      } else if (c === '{') {
        stack.push('}');
      } else if (c === '[') {
        stack.push(']');
      } else if (c === '}' || c === ']') {
        const expected = stack[stack.length - 1];
        if (c === expected) {
          stack.pop();
          if (stack.length === 0) {
            candidates.push(input.slice(i, j + 1));
            break;
          }
        } else {
          break;
        }
      }
    }
  }
  return candidates;
}

export function repairJsonString(input) {
  if (typeof input !== 'string') {
    return '';
  }
  const len = input.length;
  let out = '';
  const stack = [];
  let expectingKey = false;

  for (let i = 0; i < len; i++) {
    const ch = input[i];

    // Copy double-quoted strings verbatim without mutating contents
    if (ch === '"') {
      out += ch;
      i++;
      let escaped = false;
      while (i < len) {
        const sc = input[i];
        out += sc;
        if (escaped) {
          escaped = false;
        } else if (sc === '\\') {
          escaped = true;
        } else if (sc === '"') {
          break;
        }
        i++;
      }
      expectingKey = false;
      continue;
    }

    if (ch === '{') {
      stack.push('{');
      expectingKey = true;
      out += ch;
      continue;
    }

    if (ch === '[') {
      stack.push('[');
      expectingKey = false;
      out += ch;
      continue;
    }

    if (ch === '}' || ch === ']') {
      stack.pop();
      expectingKey = false;
      out += ch;
      continue;
    }

    if (ch === ':') {
      expectingKey = false;
      out += ch;
      continue;
    }

    if (ch === ',') {
      let look = i + 1;
      while (look < len && /\s/.test(input[look])) {
        look++;
      }
      if (look < len && (input[look] === '}' || input[look] === ']')) {
        // Strip trailing comma outside strings before } or ]
        expectingKey = false;
        continue;
      }
      out += ch;
      expectingKey = stack[stack.length - 1] === '{';
      continue;
    }

    if (expectingKey && /[A-Za-z_$]/.test(ch)) {
      let end = i + 1;
      while (end < len && /[A-Za-z0-9_$-]/.test(input[end])) {
        end++;
      }
      let look = end;
      while (look < len && /\s/.test(input[look])) {
        look++;
      }
      const ident = input.slice(i, end);
      if (look < len && input[look] === ':') {
        out += `"${ident}"`;
        i = end - 1;
        expectingKey = false;
        continue;
      }
      out += ident;
      i = end - 1;
      expectingKey = false;
      continue;
    }

    if (!/\s/.test(ch)) {
      expectingKey = false;
    }
    out += ch;
  }

  return out;
}

export function parseJsonResponse(text) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new SyntaxError('Empty or non-string JSON response');
  }

  const cleaned = stripMarkdownFences(text);
  try {
    return JSON.parse(cleaned);
  } catch (primaryErr) {
    // Try strict balanced outermost {...} or [...] candidates first, then lenient repair fallback
    const searchInputs = cleaned === text.trim() ? [cleaned] : [cleaned, text];
    const candidateSlices = [];

    for (const source of searchInputs) {
      const balancedSlices = extractBalancedJsonSlices(source);
      for (const slice of balancedSlices) {
        candidateSlices.push(slice);
        try {
          return JSON.parse(slice);
        } catch {
          // Try next slice
        }
      }

      const firstObj = source.indexOf('{');
      const lastObj = source.lastIndexOf('}');
      const firstArr = source.indexOf('[');
      const lastArr = source.lastIndexOf(']');

      const spanPairs = [];
      if (firstObj !== -1 && lastObj > firstObj) {
        spanPairs.push([firstObj, lastObj + 1]);
      }
      if (firstArr !== -1 && lastArr > firstArr) {
        spanPairs.push([firstArr, lastArr + 1]);
      }
      spanPairs.sort((a, b) => a[0] - b[0]);

      for (const [start, end] of spanPairs) {
        const spanSlice = source.slice(start, end);
        candidateSlices.push(spanSlice);
        try {
          return JSON.parse(spanSlice);
        } catch {
          // Continue fallback attempts
        }
      }
    }

    // Lenient JSON repair fallback (quote unquoted object keys, strip trailing commas)
    const repairTargets = [cleaned, ...candidateSlices];
    for (const target of repairTargets) {
      const repaired = repairJsonString(target);
      if (!repaired || repaired === target) continue;
      try {
        return JSON.parse(repaired);
      } catch {
        // Continue repaired attempts
      }
    }

    throw new SyntaxError(`Failed to parse JSON response: ${primaryErr.message}`);
  }
}

export class TokenBucketRateLimiter {
  constructor(options = {}) {
    this.nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();
    this.capacities = { ...DEFAULT_CAPACITIES };
    this.refillRatesPerSec = { ...DEFAULT_REFILL_RATES };

    if (options.capacities && typeof options.capacities === 'object') {
      for (const [provider, val] of Object.entries(options.capacities)) {
        if (typeof val === 'number' && Number.isFinite(val)) {
          this.capacities[provider] = Math.max(1, val);
        } else if (val && typeof val === 'object' && typeof val.capacity === 'number') {
          this.capacities[provider] = Math.max(1, val.capacity);
          if (typeof val.refillPerSec === 'number') {
            this.refillRatesPerSec[provider] = Math.max(0, val.refillPerSec);
          }
        }
      }
    }

    if (options.refillRatesPerSec && typeof options.refillRatesPerSec === 'object') {
      for (const [provider, val] of Object.entries(options.refillRatesPerSec)) {
        if (typeof val === 'number' && Number.isFinite(val)) {
          this.refillRatesPerSec[provider] = Math.max(0, val);
        }
      }
    }

    this.buckets = new Map();
  }

  _getCapacity(provider) {
    return this.capacities[provider] ?? 15;
  }

  _getRefillRate(provider) {
    return this.refillRatesPerSec[provider] ?? 0.5;
  }

  _ensure(provider) {
    let bucket = this.buckets.get(provider);
    if (!bucket) {
      bucket = {
        tokens: this._getCapacity(provider),
        lastRefillMs: this.nowFn(),
        cooldownUntilMs: 0
      };
      this.buckets.set(provider, bucket);
    }
    return bucket;
  }

  _refill(provider) {
    const bucket = this._ensure(provider);
    const now = this.nowFn();
    const elapsedSec = Math.max(0, (now - bucket.lastRefillMs) / 1000);
    const capacity = this._getCapacity(provider);
    const rate = this._getRefillRate(provider);
    bucket.tokens = Math.min(capacity, bucket.tokens + elapsedSec * rate);
    bucket.lastRefillMs = now;
    return bucket;
  }

  isCoolingDown(provider) {
    const bucket = this._ensure(provider);
    return this.nowFn() < bucket.cooldownUntilMs;
  }

  recordRateLimit(provider, cooldownMs = 5000) {
    const bucket = this._ensure(provider);
    const now = this.nowFn();
    const duration = Math.max(0, Number(cooldownMs) || 0);
    bucket.cooldownUntilMs = Math.max(bucket.cooldownUntilMs, now + duration);
    bucket.tokens = 0;
    bucket.lastRefillMs = now;
  }

  tryConsume(provider, cost = 1) {
    if (this.isCoolingDown(provider)) {
      return false;
    }
    const bucket = this._refill(provider);
    const required = Math.max(0, Number(cost) || 1);
    if (bucket.tokens >= required) {
      bucket.tokens -= required;
      return true;
    }
    return false;
  }

  async waitForSlot(provider, signal, cost = 1, sleepFn = defaultSleep) {
    const required = Math.max(0, Number(cost) || 1);
    const maxWaitIterations = 100;
    for (let i = 0; i < maxWaitIterations; i++) {
      if (signal?.aborted) {
        throw createAbortError(signal.reason);
      }

      if (this.tryConsume(provider, required)) {
        return;
      }

      const bucket = this._refill(provider);
      const now = this.nowFn();
      let waitMs = 100;

      if (now < bucket.cooldownUntilMs) {
        waitMs = Math.max(50, bucket.cooldownUntilMs - now);
      } else {
        const deficit = Math.max(0, required - bucket.tokens);
        const rate = this._getRefillRate(provider);
        waitMs = rate > 0 ? Math.max(50, Math.ceil((deficit / rate) * 1000)) : 500;
      }

      await sleepFn(waitMs, signal);
      if (signal?.aborted) {
        throw createAbortError(signal.reason);
      }
      if (this.nowFn() <= now) {
        // Clock did not advance across sleep (e.g. frozen mocked clock); avoid infinite spin.
        return;
      }
    }
  }
}

const sharedRateLimiter = new TokenBucketRateLimiter();

export function parseCloudflareCredentials(raw) {
  if (!raw) {
    return { accountId: '', apiToken: '' };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const sepIdx = trimmed.indexOf(':');
    if (sepIdx > 0) {
      return {
        accountId: trimmed.slice(0, sepIdx).trim(),
        apiToken: trimmed.slice(sepIdx + 1).trim()
      };
    }
    return { accountId: '', apiToken: trimmed };
  }
  if (typeof raw === 'object') {
    if (raw.cloudflare && typeof raw.cloudflare === 'object') {
      const accountId = String(raw.cloudflare.accountId ?? raw.cloudflare.cloudflareAccountId ?? '').trim();
      const apiToken = String(raw.cloudflare.apiToken ?? raw.cloudflare.token ?? raw.cloudflare.cloudflareApiToken ?? '').trim();
      if (accountId || apiToken) {
        return { accountId, apiToken };
      }
    }
    const accountId = String(
      raw.cloudflareAccountId ?? raw.cloudflare_account_id ?? raw.accountId ?? ''
    ).trim();
    const apiToken = String(
      raw.cloudflareApiToken ?? raw.cloudflare_api_token ?? raw.apiToken ?? raw.token ?? ''
    ).trim();
    if (accountId || apiToken) {
      return { accountId, apiToken };
    }
    if (typeof raw.cloudflare === 'string' && raw.cloudflare.trim()) {
      return parseCloudflareCredentials(raw.cloudflare);
    }
  }
  return { accountId: '', apiToken: '' };
}

export function normalizeProviderKeys(rawKeys) {
  const normalized = {};
  if (!rawKeys || typeof rawKeys !== 'object') {
    return normalized;
  }
  for (const provider of PROVIDER_ORDER) {
    if (provider === 'cloudflare') {
      const cf = parseCloudflareCredentials(rawKeys);
      if (cf.accountId) {
        normalized.cloudflareAccountId = cf.accountId;
      }
      if (cf.apiToken) {
        normalized.cloudflareApiToken = cf.apiToken;
      }
      if (cf.accountId && cf.apiToken) {
        normalized.cloudflare = `${cf.accountId}:${cf.apiToken}`;
      }
      continue;
    }
    const direct = rawKeys[provider];
    const alias = rawKeys[`${provider}ApiKey`];
    const val = typeof direct === 'string' && direct.trim()
      ? direct.trim()
      : (typeof alias === 'string' && alias.trim() ? alias.trim() : '');
    if (val) {
      normalized[provider] = val;
    }
  }
  return normalized;
}

export function hasActiveKey(keys, provider) {
  if (!keys || typeof keys !== 'object') {
    return false;
  }
  if (provider === 'cloudflare') {
    const cf = parseCloudflareCredentials(keys);
    return Boolean(cf.accountId && cf.apiToken);
  }
  const direct = keys[provider];
  const alias = keys[`${provider}ApiKey`];
  return Boolean(
    (typeof direct === 'string' && direct.trim().length > 0) ||
    (typeof alias === 'string' && alias.trim().length > 0)
  );
}

function getProviderAuth(normalizedKeys, provider) {
  if (provider === 'cloudflare') {
    const cf = parseCloudflareCredentials(normalizedKeys);
    return { apiKey: cf.apiToken, accountId: cf.accountId };
  }
  const direct = normalizedKeys?.[provider];
  const alias = normalizedKeys?.[`${provider}ApiKey`];
  const apiKey = typeof direct === 'string' && direct.trim()
    ? direct.trim()
    : (typeof alias === 'string' ? alias.trim() : '');
  return { apiKey, accountId: '' };
}

function getOrderedWorkerModels(provider) {
  const priorityIds = WORKER_MODEL_PRIORITY[provider] || [];
  const providerModels = PRESET_MODELS.filter((m) => m.provider === provider);
  const ordered = [];
  for (const id of priorityIds) {
    const match = providerModels.find((m) => m.id === id);
    if (match) ordered.push(match);
  }
  for (const m of providerModels) {
    if (!ordered.some((o) => o.id === m.id)) {
      ordered.push(m);
    }
  }
  return ordered;
}

function pickTaskAwareModel(bucket, usedModelKeys, subtask) {
  const unused = bucket.filter((m) => !usedModelKeys.has(`${m.provider}::${m.id}`));
  const pool = unused.length > 0 ? unused : bucket;
  if (pool.length <= 1 || !subtask) {
    return pool[0];
  }
  const text = typeof subtask === 'string'
    ? subtask
    : `${subtask.objective || ''} ${subtask.taskType || ''}`;
  const wantsVision = Boolean(subtask?.needsVision) || /\b(screenshot|visual|image|chart|diagram|vision|layout)\b/i.test(text);
  if (wantsVision) {
    const visionMatch = pool.find((m) => m.supportsVision);
    if (visionMatch) return visionMatch;
  }
  const wantsCode = /\b(code|coding|script|json|regex|sql|api|github|debug|typescript|javascript|python)\b/i.test(text);
  if (wantsCode) {
    const codeMatch =
      pool.find((m) => /codestral|qwen/i.test(m.id)) ||
      pool.find((m) => /gpt-oss/i.test(m.id));
    if (codeMatch) return codeMatch;
  }
  return pool[0];
}

export function assignWorkerModels(workerCount, configuredProviders, rotationEnabled = true, preferred = null, options = {}) {
  const count = Math.max(0, Math.floor(Number(workerCount) || 0));
  if (count === 0) {
    return [];
  }

  let activeProviders = [];
  if (Array.isArray(configuredProviders)) {
    const seen = new Set();
    for (const item of configuredProviders) {
      if (typeof item !== 'string') continue;
      const normalized = item.trim().toLowerCase();
      if (!normalized || seen.has(normalized)) continue;
      if (PROVIDER_ORDER.includes(normalized) || PRESET_MODELS.some((m) => m.provider === normalized)) {
        seen.add(normalized);
        activeProviders.push(normalized);
      }
    }
  } else if (configuredProviders && typeof configuredProviders === 'object') {
    const normalizedKeys = normalizeProviderKeys(configuredProviders);
    activeProviders = PROVIDER_ORDER.filter((p) => hasActiveKey(normalizedKeys, p));
  } else if (typeof configuredProviders === 'string' && configuredProviders.trim()) {
    const single = configuredProviders.trim().toLowerCase();
    if (PROVIDER_ORDER.includes(single) || PRESET_MODELS.some((m) => m.provider === single)) {
      activeProviders = [single];
    }
  }

  const fallbackMeta =
    PRESET_MODELS.find((m) => m.provider === DEFAULT_ROUTING_CONFIG.workerProvider && m.id === DEFAULT_ROUTING_CONFIG.workerModel) ||
    PRESET_MODELS[0];

  if (activeProviders.length === 0) {
    const p = preferred?.provider || fallbackMeta.provider;
    const m = preferred?.model || fallbackMeta.id;
    const preset = PRESET_MODELS.find((x) => x.provider === p && x.id === m) || PRESET_MODELS.find((x) => x.id === m);
    const label = preferred?.label || preset?.label || m;
    return Array.from({ length: count }, (_, workerIndex) => ({
      workerIndex,
      provider: p,
      model: m,
      label
    }));
  }

  if (!rotationEnabled) {
    let chosenProvider = activeProviders[0];
    let chosenModelObj = getOrderedWorkerModels(chosenProvider)[0];

    if (preferred && typeof preferred === 'object' && preferred.provider && activeProviders.includes(preferred.provider)) {
      chosenProvider = preferred.provider;
      const bucket = getOrderedWorkerModels(chosenProvider);
      if (preferred.model) {
        chosenModelObj =
          PRESET_MODELS.find((m) => m.provider === chosenProvider && m.id === preferred.model) ||
          { provider: chosenProvider, id: preferred.model, label: preferred.label || preferred.model };
      } else if (bucket[0]) {
        chosenModelObj = bucket[0];
      }
    }

    if (!chosenModelObj) {
      chosenModelObj = fallbackMeta;
    }

    return Array.from({ length: count }, (_, workerIndex) => ({
      workerIndex,
      provider: chosenModelObj.provider,
      model: chosenModelObj.id,
      label: chosenModelObj.label
    }));
  }

  let orderedActiveProviders = [...activeProviders];
  if (preferred?.provider && orderedActiveProviders.includes(preferred.provider)) {
    orderedActiveProviders = [
      preferred.provider,
      ...orderedActiveProviders.filter((p) => p !== preferred.provider)
    ];
  }

  const buckets = orderedActiveProviders
    .map((p) => getOrderedWorkerModels(p))
    .filter((b) => b.length > 0);

  if (buckets.length === 0) {
    return Array.from({ length: count }, (_, workerIndex) => ({
      workerIndex,
      provider: fallbackMeta.provider,
      model: fallbackMeta.id,
      label: fallbackMeta.label
    }));
  }

  const subtasks = Array.isArray(options?.subtasks)
    ? options.subtasks
    : (Array.isArray(preferred?.subtasks) ? preferred.subtasks : null);

  if (subtasks && subtasks.length > 0) {
    const usedModelKeys = new Set();
    return Array.from({ length: count }, (_, workerIndex) => {
      const bucket = buckets[workerIndex % buckets.length];
      const picked = pickTaskAwareModel(bucket, usedModelKeys, subtasks[workerIndex]);
      usedModelKeys.add(`${picked.provider}::${picked.id}`);
      return {
        workerIndex,
        provider: picked.provider,
        model: picked.id,
        label: picked.label
      };
    });
  }

  const maxDepth = Math.max(...buckets.map((b) => b.length));
  const schedule = [];
  for (let depth = 0; depth < maxDepth; depth++) {
    for (const bucket of buckets) {
      if (depth < bucket.length) {
        schedule.push(bucket[depth]);
      }
    }
  }

  return Array.from({ length: count }, (_, workerIndex) => {
    const picked = schedule[workerIndex % schedule.length];
    return {
      workerIndex,
      provider: picked.provider,
      model: picked.id,
      label: picked.label
    };
  });
}

function parseRetryAfterHeader(headers, nowMs) {
  if (!headers || typeof headers.get !== 'function') {
    return null;
  }
  const raw = headers.get('retry-after') ?? headers.get('Retry-After');
  if (!raw) {
    return null;
  }
  const asSeconds = Number(raw);
  if (Number.isFinite(asSeconds) && asSeconds >= 0) {
    return Math.round(asSeconds * 1000);
  }
  const asDate = Date.parse(raw);
  if (Number.isFinite(asDate)) {
    return Math.max(0, asDate - nowMs);
  }
  return null;
}

function selectModelForProvider(targetProvider, requestedProvider, requestedModel, needsVision) {
  if (targetProvider === requestedProvider && requestedModel) {
    return requestedModel;
  }
  const candidates = PRESET_MODELS.filter((m) => m.provider === targetProvider);
  if (candidates.length === 0) {
    return requestedModel;
  }
  if (needsVision) {
    const visionModel = candidates.find((m) => m.supportsVision);
    if (visionModel) {
      return visionModel.id;
    }
  }
  return candidates[0].id;
}

function buildProviderRequest({ provider, model, apiKey, accountId, messages, systemPrompt, jsonMode, temperature, maxTokens }) {
  const modelMeta =
    PRESET_MODELS.find((m) => m.provider === provider && m.id === model) ||
    PRESET_MODELS.find((m) => m.id === model) ||
    null;

  const isNvidiaLightning = provider === 'nvidia' && model === 'nvidia/nemotron-3.5-lightning-30b-a3b';
  const useNativeJsonMode = Boolean(jsonMode && modelMeta?.supportsJsonMode && !isNvidiaLightning);
  const normalizedMessages = Array.isArray(messages) ? messages : [];

  let effectiveSystemPrompt = typeof systemPrompt === 'string' ? systemPrompt.trim() : '';
  if (jsonMode && !useNativeJsonMode && !/json/i.test(effectiveSystemPrompt)) {
    effectiveSystemPrompt = effectiveSystemPrompt
      ? `${effectiveSystemPrompt}\n\nRespond ONLY with valid JSON. Do not include markdown fences or extra prose.`
      : 'Respond ONLY with valid JSON. Do not include markdown fences or extra prose.';
  }

  if (provider === 'gemini') {
    const systemChunks = [];
    if (effectiveSystemPrompt) {
      systemChunks.push(effectiveSystemPrompt);
    }

    const contents = [];
    for (const msg of normalizedMessages) {
      if (!msg || typeof msg.content !== 'string') continue;
      if (msg.role === 'system') {
        if (msg.content.trim()) {
          systemChunks.push(msg.content.trim());
        }
        continue;
      }
      contents.push({
        role: msg.role === 'assistant' || msg.role === 'model' ? 'model' : 'user',
        parts: [{ text: msg.content }]
      });
    }

    if (contents.length === 0) {
      contents.push({ role: 'user', parts: [{ text: 'Proceed.' }] });
    }

    const generationConfig = {
      temperature,
      maxOutputTokens: maxTokens
    };
    if (useNativeJsonMode) {
      generationConfig.responseMimeType = 'application/json';
    }

    const body = {
      contents,
      generationConfig
    };
    if (systemChunks.length > 0) {
      body.systemInstruction = {
        parts: [{ text: systemChunks.join('\n\n') }]
      };
    }

    return {
      url: PROVIDER_ENDPOINTS.gemini.generateUrl(model, apiKey),
      headers: {
        'Content-Type': 'application/json'
      },
      body
    };
  }

  // NVIDIA NIM, OpenRouter, Groq, Mistral, Z.ai & Cloudflare Workers AI (OpenAI-compatible /chat/completions)
  const openAiMessages = [];
  if (effectiveSystemPrompt) {
    openAiMessages.push({ role: 'system', content: effectiveSystemPrompt });
  }
  for (const msg of normalizedMessages) {
    if (!msg || typeof msg.content !== 'string') continue;
    const role = msg.role === 'model' ? 'assistant' : (msg.role === 'system' || msg.role === 'assistant' ? msg.role : 'user');
    openAiMessages.push({ role, content: msg.content });
  }
  if (openAiMessages.length === 0) {
    openAiMessages.push({ role: 'user', content: 'Proceed.' });
  }

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`
  };
  if (provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://browser-swarm.local';
    headers['X-Title'] = 'Browser Swarm';
  }

  const body = {
    model,
    messages: openAiMessages,
    temperature,
    max_tokens: maxTokens
  };
  if (isNvidiaLightning) {
    body.chat_template_kwargs = { enable_thinking: false };
  }
  if (useNativeJsonMode) {
    body.response_format = { type: 'json_object' };
  }

  const endpointConfig = PROVIDER_ENDPOINTS[provider];
  const url = typeof endpointConfig?.chatUrl === 'function'
    ? endpointConfig.chatUrl(accountId)
    : (endpointConfig?.chatUrl || PROVIDER_ENDPOINTS.nvidia.chatUrl);

  return { url, headers, body };
}

function extractProviderTextAndUsage(provider, data) {
  if (provider === 'gemini') {
    const parts = data?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts)
      ? parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('')
      : '';
    return {
      text,
      usage: data?.usageMetadata ?? null
    };
  }

  const content = data?.choices?.[0]?.message?.content;
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join('')
      : '';
  return {
    text,
    usage: data?.usage ?? null
  };
}

export async function testProviderKey(provider, apiKey, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();
  const timeoutMs = options.timeoutMs !== undefined
    ? options.timeoutMs
    : (options.requestTimeoutMs !== undefined ? options.requestTimeoutMs : DEFAULT_REQUEST_TIMEOUT_MS);

  let url;
  const headers = {};

  if (provider === 'cloudflare') {
    const cf = parseCloudflareCredentials(apiKey);
    const accountId = cf.accountId || String(options.accountId || '').trim();
    const apiToken = cf.apiToken || '';
    if (!accountId && !apiToken) {
      return {
        ok: false,
        provider,
        latencyMs: null,
        status: null,
        error: 'No API key configured',
        skipped: true
      };
    }
    if (!accountId || !apiToken) {
      return {
        ok: false,
        provider,
        latencyMs: null,
        status: null,
        error: accountId ? 'Cloudflare API Token is required' : 'Cloudflare Account ID is required',
        skipped: false
      };
    }
    url = PROVIDER_ENDPOINTS.cloudflare.modelsUrl(accountId);
    headers.Authorization = `Bearer ${apiToken}`;
  } else {
    const trimmedKey = typeof apiKey === 'string' ? apiKey.trim() : '';
    if (!trimmedKey) {
      return {
        ok: false,
        provider,
        latencyMs: null,
        status: null,
        error: 'No API key configured',
        skipped: true
      };
    }

    if (provider === 'gemini') {
      url = `${PROVIDER_ENDPOINTS.gemini.modelsUrl}?key=${encodeURIComponent(trimmedKey)}`;
    } else if (provider === 'openrouter') {
      url = PROVIDER_ENDPOINTS.openrouter.authKeyUrl;
      headers.Authorization = `Bearer ${trimmedKey}`;
      headers['HTTP-Referer'] = 'https://browser-swarm.local';
      headers['X-Title'] = 'Browser Swarm';
    } else if (PROVIDER_ENDPOINTS[provider]?.modelsUrl) {
      url = PROVIDER_ENDPOINTS[provider].modelsUrl;
      headers.Authorization = `Bearer ${trimmedKey}`;
    } else {
      return {
        ok: false,
        provider,
        latencyMs: null,
        status: null,
        error: `Unknown provider: ${provider}`
      };
    }
  }

  const startMs = nowFn();
  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      url,
      {
        method: 'GET',
        headers
      },
      options.signal,
      timeoutMs
    );
    const latencyMs = Math.max(0, Math.round(nowFn() - startMs));

    if (response.ok) {
      return {
        ok: true,
        provider,
        latencyMs,
        status: response.status,
        error: null
      };
    }

    const rawError = await response.text().catch(() => '');
    return {
      ok: false,
      provider,
      latencyMs,
      status: response.status,
      error: rawError ? rawError.slice(0, 200) : `HTTP ${response.status}`
    };
  } catch (err) {
    const latencyMs = Math.max(0, Math.round(nowFn() - startMs));
    return {
      ok: false,
      provider,
      latencyMs,
      status: null,
      error: err?.message || 'Network request failed'
    };
  }
}

export async function callModel(params) {
  const {
    provider = DEFAULT_ROUTING_CONFIG.workerProvider,
    model = DEFAULT_ROUTING_CONFIG.workerModel,
    messages = [],
    systemPrompt = '',
    jsonMode = true,
    needsVision = false,
    temperature = 0.2,
    maxTokens = 2048,
    keys = {},
    autoFailover = true,
    maxRetries = 2,
    baseBackoffMs = 500,
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    requestTimeoutMs,
    signal,
    onEvent,
    fetchImpl = globalThis.fetch,
    rateLimiter = sharedRateLimiter,
    sleepFn = defaultSleep,
    nowFn = () => Date.now(),
    randomFn = Math.random
  } = params || {};

  const effectiveTimeoutMs = params?.timeoutMs !== undefined
    ? timeoutMs
    : (requestTimeoutMs !== undefined ? requestTimeoutMs : DEFAULT_REQUEST_TIMEOUT_MS);

  if (signal?.aborted) {
    throw createAbortError(signal.reason);
  }

  const normalizedKeys = normalizeProviderKeys(keys);
  const allowedProviders = autoFailover ? PROVIDER_ORDER : [provider];
  const anyUsableKey = allowedProviders.some((p) => hasActiveKey(normalizedKeys, p));
  if (!anyUsableKey) {
    throw new Error(`No configured API key for ${provider} (or any failover provider)`);
  }

  const failedProviders = new Set();
  let currentProvider = provider;
  let currentModel = model || selectModelForProvider(provider, provider, model, needsVision);

  if (!hasActiveKey(normalizedKeys, currentProvider)) {
    const fallback = PROVIDER_ORDER.find((p) => p !== currentProvider && hasActiveKey(normalizedKeys, p) && !rateLimiter.isCoolingDown(p))
      || PROVIDER_ORDER.find((p) => p !== currentProvider && hasActiveKey(normalizedKeys, p));
    if (!fallback) {
      throw new Error(`No configured API key for ${provider} (or any failover provider)`);
    }
    const nextModel = selectModelForProvider(fallback, provider, model, needsVision);
    onEvent?.({
      type: 'failover',
      provider: currentProvider,
      failoverTo: fallback,
      model: nextModel,
      status: 0,
      message: `No key for ${currentProvider}; failing over to ${fallback} (${nextModel}).`
    });
    failedProviders.add(currentProvider);
    currentProvider = fallback;
    currentModel = nextModel;
  }

  const tryPickFailover = (fromProvider, reasonStatus = 429) => {
    if (!autoFailover) return null;
    for (const candidate of PROVIDER_ORDER) {
      if (candidate === fromProvider || failedProviders.has(candidate)) continue;
      if (!hasActiveKey(normalizedKeys, candidate)) continue;
      if (rateLimiter.isCoolingDown(candidate)) continue;
      if (!rateLimiter.tryConsume(candidate, 1)) continue;
      const nextModel = selectModelForProvider(candidate, provider, model, needsVision);
      return { provider: candidate, model: nextModel, reasonStatus };
    }
    return null;
  };

  let attempt = 0;
  let totalIterations = 0;
  let tokenAlreadyConsumed = false;
  const maxTotalIterations = Math.max(6, (maxRetries + 1) * PROVIDER_ORDER.length + 2);

  while (totalIterations < maxTotalIterations) {
    totalIterations++;
    if (signal?.aborted) {
      throw createAbortError(signal.reason);
    }

    // Acquire token or fail over immediately if bucket exhausted/cooling down
    if (!tokenAlreadyConsumed && (rateLimiter.isCoolingDown(currentProvider) || !rateLimiter.tryConsume(currentProvider, 1))) {
      const failoverTarget = tryPickFailover(currentProvider, 429);
      if (failoverTarget) {
        failedProviders.add(currentProvider);
        onEvent?.({
          type: 'failover',
          provider: currentProvider,
          failoverTo: failoverTarget.provider,
          model: failoverTarget.model,
          status: 429,
          message: `Bucket exhausted/cooling down on ${currentProvider}; failing over to ${failoverTarget.provider} (${failoverTarget.model}).`
        });
        currentProvider = failoverTarget.provider;
        currentModel = failoverTarget.model;
        attempt = 0;
      } else {
        await rateLimiter.waitForSlot(currentProvider, signal, 1, sleepFn);
      }
    }
    tokenAlreadyConsumed = false;

    const { apiKey, accountId } = getProviderAuth(normalizedKeys, currentProvider);
    const req = buildProviderRequest({
      provider: currentProvider,
      model: currentModel,
      apiKey,
      accountId,
      messages,
      systemPrompt,
      jsonMode,
      temperature,
      maxTokens
    });

    const startMs = nowFn();
    let response;
    try {
      response = await fetchWithTimeout(
        fetchImpl,
        req.url,
        {
          method: 'POST',
          headers: req.headers,
          body: JSON.stringify(req.body)
        },
        signal,
        effectiveTimeoutMs
      );
    } catch (networkErr) {
      if (signal?.aborted || (!networkErr?.isTimeout && networkErr?.name === 'AbortError')) {
        throw createAbortError(signal?.reason || networkErr);
      }

      const isTimeout = Boolean(networkErr?.isTimeout || networkErr?.name === 'TimeoutError');
      if (autoFailover) {
        failedProviders.add(currentProvider);
        const failoverTarget = tryPickFailover(currentProvider, isTimeout ? 408 : 0);
        if (failoverTarget) {
          onEvent?.({
            type: 'failover',
            provider: currentProvider,
            failoverTo: failoverTarget.provider,
            model: failoverTarget.model,
            status: isTimeout ? 408 : 0,
            message: isTimeout
              ? `Request timed out after ${effectiveTimeoutMs}ms on ${currentProvider}; failing over to ${failoverTarget.provider} (${failoverTarget.model}).`
              : `Network error on ${currentProvider}; failing over to ${failoverTarget.provider} (${failoverTarget.model}).`
          });
          currentProvider = failoverTarget.provider;
          currentModel = failoverTarget.model;
          tokenAlreadyConsumed = true;
          attempt = 0;
          continue;
        }
      }

      if (attempt < maxRetries) {
        const backoffMs = Math.round(baseBackoffMs * (2 ** attempt) + randomFn() * 200);
        await sleepFn(backoffMs, signal);
        tokenAlreadyConsumed = true;
        attempt++;
        continue;
      }
      throw networkErr;
    }

    const latencyMs = Math.max(0, Math.round(nowFn() - startMs));

    if (!response.ok) {
      const status = response.status;
      const errText = await response.text().catch(() => '');
      const retryAfterMs = parseRetryAfterHeader(response.headers, nowFn());
      const jitter = Math.round(randomFn() * Math.min(250, Math.max(10, baseBackoffMs * 0.25)));
      const computedBackoffMs = retryAfterMs !== null
        ? retryAfterMs
        : Math.round(baseBackoffMs * (2 ** attempt) + jitter);

      const isRateOrTransient = status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
      const isHardFailover = autoFailover && (status === 401 || status === 403 || status === 404 || status === 410);

      if (isRateOrTransient || isHardFailover) {
        if (isRateOrTransient) {
          rateLimiter.recordRateLimit(currentProvider, computedBackoffMs);
          onEvent?.({
            type: 'rate_limit',
            provider: currentProvider,
            status,
            retryAfterMs: computedBackoffMs,
            failoverTo: null,
            message: `HTTP ${status} from ${currentProvider}${retryAfterMs !== null ? ` (Retry-After ${retryAfterMs}ms)` : ''}`
          });
        }

        failedProviders.add(currentProvider);
        const failoverTarget = tryPickFailover(currentProvider, status);
        if (failoverTarget) {
          onEvent?.({
            type: 'failover',
            provider: currentProvider,
            failoverTo: failoverTarget.provider,
            model: failoverTarget.model,
            status,
            retryAfterMs: isRateOrTransient ? computedBackoffMs : 0,
            message: `HTTP ${status} on ${currentProvider}; failing over to ${failoverTarget.provider} (${failoverTarget.model}).`
          });
          currentProvider = failoverTarget.provider;
          currentModel = failoverTarget.model;
          tokenAlreadyConsumed = true;
          attempt = 0;
          continue;
        }

        if (isRateOrTransient && attempt < maxRetries) {
          await sleepFn(computedBackoffMs, signal);
          tokenAlreadyConsumed = true;
          attempt++;
          continue;
        }
      }

      const snippet = errText ? `: ${errText.slice(0, 240)}` : '';
      throw new Error(`Provider ${currentProvider} (${currentModel}) failed with HTTP ${status}${snippet}`);
    }

    let payload = null;
    let emptyReason = null;

    if (typeof response.text === 'function') {
      const rawText = await response.text().catch(() => '');
      if (!rawText || !rawText.trim()) {
        emptyReason = 'empty HTTP 200 body';
      } else {
        try {
          payload = JSON.parse(rawText);
        } catch (parseErr) {
          emptyReason = `non-JSON HTTP 200 body (${parseErr.message})`;
        }
      }
    } else if (typeof response.json === 'function') {
      try {
        payload = await response.json();
      } catch (parseErr) {
        emptyReason = `non-JSON HTTP 200 body (${parseErr.message})`;
      }
    } else {
      emptyReason = 'unreadable HTTP 200 body';
    }

    let extracted = null;
    if (!emptyReason) {
      extracted = extractProviderTextAndUsage(currentProvider, payload);
      if (!extracted.text || !extracted.text.trim()) {
        emptyReason = 'empty extracted content';
      }
    }

    if (emptyReason) {
      const status = 502;
      const jitter = Math.round(randomFn() * Math.min(250, Math.max(10, baseBackoffMs * 0.25)));
      const computedBackoffMs = Math.round(baseBackoffMs * (2 ** attempt) + jitter);

      rateLimiter.recordRateLimit(currentProvider, computedBackoffMs);
      onEvent?.({
        type: 'rate_limit',
        provider: currentProvider,
        status,
        reason: 'empty_200',
        retryAfterMs: computedBackoffMs,
        failoverTo: null,
        message: `Empty 200 response from ${currentProvider} (${emptyReason})`
      });

      if (autoFailover) {
        failedProviders.add(currentProvider);
        const failoverTarget = tryPickFailover(currentProvider, status);
        if (failoverTarget) {
          onEvent?.({
            type: 'failover',
            provider: currentProvider,
            failoverTo: failoverTarget.provider,
            model: failoverTarget.model,
            status,
            reason: 'empty_200',
            retryAfterMs: computedBackoffMs,
            message: `Empty 200 response on ${currentProvider} (${emptyReason}); failing over to ${failoverTarget.provider} (${failoverTarget.model}).`
          });
          currentProvider = failoverTarget.provider;
          currentModel = failoverTarget.model;
          tokenAlreadyConsumed = true;
          attempt = 0;
          continue;
        }
      }

      if (attempt < maxRetries) {
        await sleepFn(computedBackoffMs, signal);
        tokenAlreadyConsumed = true;
        attempt++;
        continue;
      }

      throw new Error(
        `Provider ${currentProvider} (${currentModel}) returned empty 200 (${emptyReason}) after retries and failover`
      );
    }

    const { text, usage } = extracted;
    const parsed = jsonMode ? parseJsonResponse(text) : null;

    return {
      text,
      parsed,
      providerUsed: currentProvider,
      modelUsed: currentModel,
      latencyMs,
      usage
    };
  }

  throw new Error(`Exhausted retries and failover providers starting from ${provider}`);
}
