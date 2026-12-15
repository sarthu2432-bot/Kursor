import {
  PRESET_MODELS,
  DEFAULT_ROUTING_CONFIG,
  PROVIDER_ORDER,
  TokenBucketRateLimiter,
  assignWorkerModels,
  callModel,
  testProviderKey,
  normalizeProviderKeys,
  hasActiveKey,
  defaultSleep
} from './lib/api-router.js';
import { createCdpDriver } from './lib/cdp-driver.js';

const SNAPSHOT_STORAGE_KEY = 'swarm_last_snapshot';
const KURSOR_SESSION_KEY = 'kursor_session_state';
const KEEPALIVE_ALARM_NAME = 'kursor-keepalive';
const API_KEYS_STORAGE_KEY = 'swarm_api_keys';
const ROUTING_CONFIG_STORAGE_KEY = 'swarm_routing_config';
const KEY_HEALTH_STORAGE_KEY = 'swarm_key_health';
const MAX_TIMELINE_ENTRIES = 200;
const MAX_RATE_LIMIT_EVENTS = 100;
const SUPPORTED_PROVIDERS = PROVIDER_ORDER;

function normalizeApiKeys(raw = {}) {
  return normalizeProviderKeys(raw);
}

function clampParallelTabs(value, fallback = 3) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  return Math.min(5, Math.max(1, Math.trunc(num)));
}

const VALID_WORKER_ACTIONS = new Set([
  'click',
  'type',
  'press_key',
  'scroll',
  'navigate',
  'extract',
  'read',
  'go_back',
  'wait',
  'ask_user',
  'done'
]);

export function createDefaultState() {
  return {
    runId: null,
    status: 'idle',
    goal: '',
    useCurrentTab: false,
    startedAt: null,
    finishedAt: null,
    commanderPlan: null,
    workers: [],
    timeline: [],
    rateLimitEvents: [],
    userPrompt: null,
    finalAnswer: null,
    error: null
  };
}

export function isEligibleUrl(url) {
  if (typeof url !== 'string' || !url.trim()) {
    return false;
  }
  const trimmed = url.trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'chromewebstore.google.com') {
    return false;
  }
  if (host === 'chrome.google.com' && parsed.pathname.toLowerCase().startsWith('/webstore')) {
    return false;
  }

  return true;
}

export function sanitizeStartUrl(candidateUrl, activeTabUrl) {
  if (typeof candidateUrl === 'string' && isEligibleUrl(candidateUrl)) {
    return candidateUrl.trim();
  }
  if (typeof activeTabUrl === 'string' && isEligibleUrl(activeTabUrl)) {
    return activeTabUrl.trim();
  }
  return 'https://www.google.com';
}

function extractUrlsFromText(text) {
  if (typeof text !== 'string' || !text) return [];
  const rawMatches = text.match(/https?:\/\/[^\s<>"'\)\]]+/gi) || [];
  const seen = new Set();
  const urls = [];
  for (const raw of rawMatches) {
    let cleaned = raw.replace(/[.,;:!?]+$/, '');
    while (cleaned.endsWith(')') && (cleaned.match(/\(/g) || []).length < (cleaned.match(/\)/g) || []).length) {
      cleaned = cleaned.slice(0, -1).replace(/[.,;:!?]+$/, '');
    }
    if (isEligibleUrl(cleaned) && !seen.has(cleaned)) {
      seen.add(cleaned);
      urls.push(cleaned);
    }
  }
  return urls;
}

function extractBareDomainUrl(text) {
  if (typeof text !== 'string' || !text) return '';
  const regex = /(?:^|[\s(,;])((?:[a-z0-9-]+\.)+(?:com|org|net|edu|gov|io|ai|dev|co|app|info|biz|me|tv|uk|de|fr|ca|au)(?:\/[^\s,;)]*)?)/gi;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const candidate = String(match[1] || '').replace(/[.,;:!?]+$/, '');
    if (!candidate) continue;
    const url = `https://${candidate}`;
    if (isEligibleUrl(url)) {
      return url;
    }
  }
  return '';
}

function buildSearchUrl(topic, activeTabUrl = '') {
  const clean = String(topic ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) {
    return sanitizeStartUrl('', activeTabUrl);
  }
  return sanitizeStartUrl(`https://www.google.com/search?q=${encodeURIComponent(clean.slice(0, 160))}`, activeTabUrl);
}

function resolveSegmentStartUrl(segment, activeTabUrl = '') {
  const directUrl = extractUrlsFromText(segment)[0];
  if (directUrl) {
    return sanitizeStartUrl(directUrl, activeTabUrl);
  }
  const domainUrl = extractBareDomainUrl(segment);
  if (domainUrl) {
    return sanitizeStartUrl(domainUrl, activeTabUrl);
  }
  return buildSearchUrl(segment, activeTabUrl);
}

const SEQUENTIAL_ACTION_PREFIX_RE = /^(?:click|scroll|type|enter|press|wait|login|log\s+in|sign\s+in|extract|read|download|submit|close|go\s+back|navigate|select|fill|accept|dismiss)\b/i;
const GENERIC_ATTRIBUTE_RE = /^(?:the\s+)?(?:price|prices|cost|rating|ratings|review|reviews|specs|specifications|details|summary|title|description|author|date|stock|availability|pros|cons|features|comments)(?:\s+of\b.*)?$/i;

export function splitGoalFallback(goal, maxWorkers = 3, activeTabUrl = '') {
  const trimmedGoal = String(goal ?? '').replace(/\r\n/g, '\n').trim();
  if (!trimmedGoal) return [];

  const limit = clampParallelTabs(maxWorkers, 3);
  const singleResult = () => [{
    workerId: 'worker-1',
    objective: trimmedGoal,
    startUrl: sanitizeStartUrl(
      extractUrlsFromText(trimmedGoal)[0] || extractBareDomainUrl(trimmedGoal),
      activeTabUrl
    )
  }];

  if (limit <= 1) {
    return singleResult();
  }

  // (b) 2+ numbered or bulleted items (line-based or inline numbered)
  const lineItems = [];
  for (const line of trimmedGoal.split('\n')) {
    const m = line.match(/^\s*(?:[-*•]|(?:\d{1,2}[.)]))\s+(.+)$/);
    if (m && m[1].trim()) {
      lineItems.push(m[1].trim());
    }
  }
  if (lineItems.length >= 2) {
    return lineItems.slice(0, limit).map((item, idx) => ({
      workerId: `worker-${idx + 1}`,
      objective: item,
      startUrl: resolveSegmentStartUrl(item, activeTabUrl)
    }));
  }

  const inlineMarkers = [...trimmedGoal.matchAll(/(?:^|\s)(\d{1,2})[.)]\s+/g)];
  if (inlineMarkers.length >= 2) {
    const sequential = inlineMarkers.filter((m, idx) => {
      const num = Number(m[1]);
      return idx === 0 ? num === 1 : num === Number(inlineMarkers[idx - 1][1]) + 1;
    });
    if (sequential.length >= 2 && sequential.length === inlineMarkers.length) {
      const inlineItems = sequential
        .map((m, idx) => {
          const start = m.index + m[0].length;
          const end = idx + 1 < sequential.length ? sequential[idx + 1].index : trimmedGoal.length;
          return trimmedGoal.slice(start, end).replace(/[;,]+$/, '').trim();
        })
        .filter((item) => item.length > 0);
      if (inlineItems.length >= 2) {
        return inlineItems.slice(0, limit).map((item, idx) => ({
          workerId: `worker-${idx + 1}`,
          objective: item,
          startUrl: resolveSegmentStartUrl(item, activeTabUrl)
        }));
      }
    }
  }

  // (a) 2+ https?:// URLs in goal
  const urls = extractUrlsFromText(trimmedGoal);
  if (urls.length >= 2) {
    const clauses = trimmedGoal
      .split(/[\n;]+|\s+(?:and|vs\.?|versus)\s+|,\s*/i)
      .map((s) => s.trim())
      .filter(Boolean);

    return urls.slice(0, limit).map((url, idx) => {
      const matchingClauses = clauses.filter((c) => extractUrlsFromText(c).includes(url));
      const clause = matchingClauses.length === 1 && extractUrlsFromText(matchingClauses[0]).length === 1
        ? matchingClauses[0]
        : '';
      const objective = clause && clause !== url
        ? `${clause} (from: ${trimmedGoal})`
        : `Investigate ${url} — ${trimmedGoal}`;
      return {
        workerId: `worker-${idx + 1}`,
        objective,
        startUrl: sanitizeStartUrl(url, activeTabUrl)
      };
    });
  }

  // (c1) 2+ distinct targets separated by semicolons ';'
  if (trimmedGoal.includes(';')) {
    const semiParts = trimmedGoal
      .split(/\s*;\s*/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 3);
    if (semiParts.length >= 2) {
      return semiParts.slice(0, limit).map((part, idx) => ({
        workerId: `worker-${idx + 1}`,
        objective: part,
        startUrl: resolveSegmentStartUrl(part, activeTabUrl)
      }));
    }
  }

  // (c2) 2+ distinct targets separated by 'vs' / 'versus'
  if (/\s+(?:vs\.?|versus)\s+/i.test(trimmedGoal)) {
    const vsParts = trimmedGoal
      .split(/\s+(?:vs\.?|versus)\s+/i)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    if (vsParts.length >= 2) {
      let cuePrefix = '';
      const firstCue = vsParts[0].match(/^(?:please\s+)?(compare|contrast|benchmark|evaluate|test|check|research|analyze|review)\s+(.+)$/i);
      if (firstCue) {
        cuePrefix = firstCue[1];
        vsParts[0] = firstCue[2].trim();
      }
      return vsParts.slice(0, limit).map((target, idx) => ({
        workerId: `worker-${idx + 1}`,
        objective: cuePrefix
          ? `${cuePrefix} ${target} (from: ${trimmedGoal})`
          : `Research ${target} (from: ${trimmedGoal})`,
        startUrl: resolveSegmentStartUrl(target, activeTabUrl)
      }));
    }
  }

  // (c3) 2+ distinct targets separated by comma-lists / 'and' with multi-target cues
  const cleanGoal = trimmedGoal.replace(/^(?:please|can you|could you)\s+/i, '').trim();
  const cueMatch = cleanGoal.match(
    /^(compare|contrast|benchmark|evaluate|check(?:\s+prices?(?:\s+(?:on|across))?)?|visit|open|research|lookup|look\s+up|analyze|review|find|search(?:\s+for)?|scrape|gather)\s+(.+)$/i
  );
  const cueVerb = cueMatch ? cueMatch[1].trim() : '';
  const body = cueMatch ? cueMatch[2].trim() : cleanGoal;

  if (/,|\sand\s/i.test(body)) {
    const listItems = body
      .split(/\s*,\s*(?:and\s+)?|\s+and\s+/i)
      .map((s) => s.trim())
      .filter(Boolean);

    const hasValidItems =
      listItems.length >= 2 &&
      listItems.every((item) => item.length >= 2 && item.length <= 120) &&
      !listItems.slice(1).some((item) => SEQUENTIAL_ACTION_PREFIX_RE.test(item)) &&
      !listItems.some((item) => GENERIC_ATTRIBUTE_RE.test(item));

    if (hasValidItems) {
      const strongCue = /^(?:compare|contrast|benchmark|evaluate|check|visit|open|research|lookup|look\s+up|analyze|review|scrape|gather)/i.test(cueVerb);
      const hasMultiDomains = listItems.filter((item) => Boolean(extractBareDomainUrl(item))).length >= 2;
      const isWeakFindOrSearch = /^(?:find|search)/i.test(cueVerb) && listItems.length === 2 && !hasMultiDomains && /\b(?:for|of|in)\b/i.test(listItems[0]);

      if ((listItems.length >= 3 || (strongCue && !isWeakFindOrSearch) || hasMultiDomains) && !isWeakFindOrSearch) {
        return listItems.slice(0, limit).map((target, idx) => ({
          workerId: `worker-${idx + 1}`,
          objective: cueVerb
            ? `${cueVerb} ${target} (from: ${trimmedGoal})`
            : `${target} (from: ${trimmedGoal})`,
          startUrl: resolveSegmentStartUrl(target, activeTabUrl)
        }));
      }
    }
  }

  return singleResult();
}

function normalizeBriefingLineKey(line) {
  return String(line ?? '')
    .replace(/^[-*•]\s*/, '')
    .replace(/^\d+[.)]\s*/, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.,;:]+$/, '')
    .trim();
}

export function synthesizeWorkerOutputs(completedWorkers = [], erroredWorkers = [], commanderPlan = null) {
  const completed = Array.isArray(completedWorkers)
    ? completedWorkers.filter((w) => w && w.resultSummary)
    : [];
  const errored = Array.isArray(erroredWorkers) ? erroredWorkers : [];

  if (completed.length === 0) {
    return commanderPlan?.summary ? String(commanderPlan.summary) : 'Kursor finished.';
  }

  if (completed.length === 1) {
    return String(completed[0].resultSummary);
  }

  const seenGlobal = new Set();
  const sections = [];

  if (commanderPlan?.summary) {
    sections.push(`## Kursor Swarm Briefing\n${String(commanderPlan.summary).trim()}`);
  }

  completed.forEach((worker, idx) => {
    const meta = getAgentCursorMeta(worker.workerId, idx);
    const label = String(worker.label || meta.agentLabel);
    let domain = '';
    if (worker.url) {
      try {
        domain = new URL(worker.url).hostname.replace(/^www\./i, '');
      } catch {
        domain = '';
      }
    }
    const model = String(worker.modelUsed || worker.model || worker.assignedModel || '').trim();
    const header = `### ${label}${domain ? ` — ${domain}` : ''}${model ? ` (${model})` : ''}`;

    const rawLines = String(worker.resultSummary).split(/\r?\n/);
    const seenLocal = new Set();
    const uniqueLines = [];

    for (const rawLine of rawLines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const key = normalizeBriefingLineKey(trimmed);
      if (!key) continue;
      if (seenLocal.has(key)) continue;
      seenLocal.add(key);

      if (key.length >= 16 && seenGlobal.has(key)) {
        continue;
      }
      if (key.length >= 16) {
        seenGlobal.add(key);
      }
      uniqueLines.push(trimmed);
    }

    const body = uniqueLines.length > 0
      ? uniqueLines.join('\n')
      : '(Confirmed findings reported above.)';
    sections.push(`${header}\n${body}`);
  });

  if (errored.length > 0) {
    const errorLines = errored.map((w, idx) => {
      const meta = getAgentCursorMeta(w?.workerId, idx);
      const label = String(w?.label || meta.agentLabel);
      return `- ${label}: ${w?.lastError || 'Failed'}`;
    });
    sections.push(`### Incomplete / Errors\n${errorLines.join('\n')}`);
  }

  return sections.join('\n\n');
}

export class AntiLoopGuard {
  constructor() {
    this.counts = new Map();
  }

  record(url, domHash) {
    const key = `${url || ''}|${domHash || ''}`;
    const count = (this.counts.get(key) || 0) + 1;
    this.counts.set(key, count);

    if (count === 1) {
      return { count, status: 'ok', hint: null };
    }
    if (count < 4) {
      return {
        count,
        status: 'hint',
        hint: `LOOP GUARD: Identical page state repeated (${count}x) at ${url || 'current page'}. Try a different element, scroll, press Enter, or navigate.`
      };
    }
    return {
      count,
      status: 'abort',
      hint: `LOOP GUARD ABORT: Identical page state repeated ${count} times.`
    };
  }

  reset() {
    this.counts.clear();
  }
}

function makeEventId(prefix = 'evt') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function sanitizeSnapshot(state) {
  const base = createDefaultState();
  const src = state && typeof state === 'object' ? state : base;
  return {
    runId: src.runId ?? null,
    status: src.status ?? 'idle',
    goal: String(src.goal ?? ''),
    useCurrentTab: Boolean(src.useCurrentTab),
    startedAt: src.startedAt ?? null,
    finishedAt: src.finishedAt ?? null,
    commanderPlan: src.commanderPlan
      ? {
          summary: String(src.commanderPlan.summary ?? ''),
          subtasks: Array.isArray(src.commanderPlan.subtasks)
            ? src.commanderPlan.subtasks.map((st) => ({
                workerId: String(st.workerId ?? ''),
                objective: String(st.objective ?? ''),
                startUrl: String(st.startUrl ?? '')
              }))
            : [],
          providerUsed: src.commanderPlan.providerUsed ?? null,
          modelUsed: src.commanderPlan.modelUsed ?? null
        }
      : null,
    workers: Array.isArray(src.workers)
      ? src.workers.map((w, idx) => {
          const meta = getAgentCursorMeta(w.workerId, idx);
          const stepCount = Number(w.stepCount ?? w.step ?? 0);
          return {
            workerId: String(w.workerId ?? ''),
            label: String(w.label || meta.agentLabel),
            color: String(w.color || meta.color),
            tabId: w.tabId ?? null,
            title: String(w.title ?? ''),
            favIconUrl: String(w.favIconUrl ?? ''),
            url: String(w.url ?? ''),
            objective: String(w.objective ?? ''),
            currentAction: String(w.currentAction ?? ''),
            step: stepCount,
            stepCount,
            maxSteps: Number(w.maxSteps ?? 15),
            status: w.status ?? 'pending',
            model: String(w.model || w.modelUsed || w.assignedModel || ''),
            assignedProvider: w.assignedProvider ?? null,
            assignedModel: w.assignedModel ?? null,
            providerUsed: w.providerUsed ?? null,
            modelUsed: w.modelUsed ?? null,
            lastError: w.lastError ?? null,
            resultSummary: w.resultSummary ?? null
          };
        })
      : [],
    timeline: Array.isArray(src.timeline) ? src.timeline.slice(-MAX_TIMELINE_ENTRIES) : [],
    rateLimitEvents: Array.isArray(src.rateLimitEvents)
      ? src.rateLimitEvents.slice(-MAX_RATE_LIMIT_EVENTS)
      : [],
    userPrompt: src.userPrompt && typeof src.userPrompt === 'object'
      ? {
          workerId: String(src.userPrompt.workerId ?? ''),
          message: String(src.userPrompt.message ?? ''),
          timestamp: Number(src.userPrompt.timestamp ?? Date.now())
        }
      : null,
    finalAnswer: src.finalAnswer ?? null,
    error: src.error ?? null
  };
}

function isReceivingEndMissingError(err) {
  const msg = String(err?.message || err || '');
  return /receiving end does not exist|could not establish connection|message port closed/i.test(msg);
}

const AGENT_CURSOR_PALETTE = [
  { agentId: 'worker-1', agentLabel: 'Kursor 1', color: '#10B981' },
  { agentId: 'worker-2', agentLabel: 'Kursor 2', color: '#D97706' },
  { agentId: 'worker-3', agentLabel: 'Kursor 3', color: '#8B5CF6' },
  { agentId: 'worker-4', agentLabel: 'Kursor 4', color: '#EC4899' },
  { agentId: 'worker-5', agentLabel: 'Kursor 5', color: '#0EA5E9' }
];

const COMMANDER_CURSOR_META = {
  agentId: 'commander',
  agentLabel: 'Commander',
  color: '#0284C7'
};

export function getAgentCursorMeta(workerId, fallbackIndex = 0) {
  const raw = String(workerId ?? '').trim();
  if (/^commander$/i.test(raw)) {
    return { ...COMMANDER_CURSOR_META };
  }
  const match = raw.match(/(\d+)\s*$/);
  const parsedNum = match ? Number(match[1]) : Number(fallbackIndex) + 1;
  const idx = Number.isFinite(parsedNum) && parsedNum >= 1 ? parsedNum - 1 : 0;
  if (idx < AGENT_CURSOR_PALETTE.length) {
    return { ...AGENT_CURSOR_PALETTE[idx] };
  }
  const paletteEntry = AGENT_CURSOR_PALETTE[idx % AGENT_CURSOR_PALETTE.length];
  return {
    agentId: raw || `worker-${idx + 1}`,
    agentLabel: `Kursor ${idx + 1}`,
    color: paletteEntry.color
  };
}

function truncateLabel(text, maxLen = 28) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function getElementDisplayName(el) {
  if (!el || typeof el !== 'object') return '';
  return String(el.text || el.ariaLabel || el.placeholder || '').replace(/\s+/g, ' ').trim();
}

function formatClickLabel(el) {
  const rawName = getElementDisplayName(el);
  if (!rawName) {
    return `Clicking #${el.id}`;
  }
  const full = `Clicking "${rawName}"`;
  if (full.length <= 28) return full;
  return `Clicking "${truncateLabel(rawName, 17)}"`;
}

function formatTypeLabel(el, textToType) {
  const elName = getElementDisplayName(el);
  if (el?.type === 'password') {
    if (elName) {
      const full = `Typing in "${elName}"`;
      return full.length <= 28 ? full : `Typing in "${truncateLabel(elName, 16)}"`;
    }
    return 'Typing "***"';
  }
  const preview = String(textToType ?? '').replace(/\s+/g, ' ').trim();
  if (preview) {
    const full = `Typing "${preview}"`;
    if (full.length <= 28) return full;
    return `Typing "${truncateLabel(preview, 19)}"`;
  }
  if (elName) {
    const full = `Typing in "${elName}"`;
    if (full.length <= 28) return full;
    return `Typing in "${truncateLabel(elName, 16)}"`;
  }
  return el ? `Typing in #${el.id}` : 'Typing text';
}

function formatScrollLabel(deltaOrDir) {
  if (typeof deltaOrDir === 'number') {
    return deltaOrDir < 0 ? 'Scrolling up' : 'Scrolling down';
  }
  return String(deltaOrDir || '').toLowerCase() === 'up' ? 'Scrolling up' : 'Scrolling down';
}

function normalizeStartPayload(goalOrPayload, extraOptions) {
  if (typeof goalOrPayload === 'string') {
    return {
      ...(extraOptions && typeof extraOptions === 'object' ? extraOptions : {}),
      goal: goalOrPayload
    };
  }
  if (goalOrPayload && typeof goalOrPayload === 'object') {
    return {
      ...(extraOptions && typeof extraOptions === 'object' ? extraOptions : {}),
      ...goalOrPayload
    };
  }
  return {
    ...(extraOptions && typeof extraOptions === 'object' ? extraOptions : {})
  };
}

export class SwarmOrchestrator {
  constructor(options = {}) {
    this.chromeApi = options.chromeApi ?? options.chrome ?? (typeof chrome !== 'undefined' ? chrome : null);
    this.ownedTabIds = new Set();
    this._kursorGroupId = null;
    this.useCurrentTab = false;

    this.cdpDriver = options.cdpDriver ?? createCdpDriver(this.chromeApi, {
      isOwnedTab: (tabId) => this.isOwnedTab(tabId),
      ownedTabIds: this.ownedTabIds
    });
    if (options.cdpDriver && typeof this.cdpDriver?.setOwnedTabValidator === 'function') {
      this.cdpDriver.setOwnedTabValidator((tabId) => this.isOwnedTab(tabId));
    }

    this.callModelFn = options.callModelFn ?? callModel;
    this.testProviderKeyFn = options.testProviderKeyFn ?? testProviderKey;
    this.fetchImpl = options.fetchImpl ?? null;
    this.rateLimiter = options.rateLimiter ?? new TokenBucketRateLimiter();
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.settleMs = options.settleMs ?? 900;
    this.tabLoadTimeoutMs = options.tabLoadTimeoutMs ?? 15000;
    this.autoCloseDelayMs = options.autoCloseDelayMs ?? 1200;

    this.state = createDefaultState();
    this.ports = new Set();
    this.abortController = null;
    this.isPaused = false;
    this._pausePromise = null;
    this._resumeResolve = null;
    this._hydrated = false;
    this._activeRunPromise = null;
    this._activeRunId = null;
    this._activeUserTabId = null;
    this._commanderTabIds = new Set();
    this._autoClosePromises = new Map();
    this._currentConfig = null;
    this._currentKeys = null;
  }

  async registerOwnedTab(tabId) {
    if (tabId == null) return false;
    this.ownedTabIds.add(tabId);
    await this._persistOwnedTabIdsToSession();
    return true;
  }

  async _persistOwnedTabIdsToSession() {
    const session = this.chromeApi?.storage?.session;
    if (!session || typeof session.set !== 'function') return;
    try {
      let existing = null;
      if (typeof session.get === 'function') {
        const data = await session.get(KURSOR_SESSION_KEY).catch(() => null);
        existing = data?.[KURSOR_SESSION_KEY] ?? null;
      }
      const kursorSession = this._buildKursorSessionState();
      if (existing && typeof existing === 'object' && this.state.status === 'idle' && !this.state.runId) {
        const mergedIds = new Set(
          [
            ...(Array.isArray(existing.ownedTabIds) ? existing.ownedTabIds : []),
            ...this.ownedTabIds
          ].filter((id) => id != null)
        );
        await session.set({
          [KURSOR_SESSION_KEY]: {
            ...existing,
            ownedTabIds: [...mergedIds]
          }
        });
        return;
      }
      await session.set({ [KURSOR_SESSION_KEY]: kursorSession });
    } catch {
      // Ignore storage persistence failures when storage is mocked or unavailable
    }
  }

  async isOwnedTab(tabId) {
    if (tabId == null) return false;
    if (this.ownedTabIds.has(tabId)) {
      return true;
    }
    // If this live orchestrator instance already terminated its run, do not rehydrate stale tab IDs.
    if (
      this.state.runId != null &&
      (this.state.status === 'stopped' || this.state.status === 'completed' || this.state.status === 'error')
    ) {
      return false;
    }
    const session = this.chromeApi?.storage?.session;
    if (session && typeof session.get === 'function') {
      try {
        const data = await session.get(KURSOR_SESSION_KEY);
        const kursorSession = data?.[KURSOR_SESSION_KEY];
        if (kursorSession && typeof kursorSession === 'object') {
          const isTerminalSession =
            kursorSession.status === 'stopped' ||
            kursorSession.status === 'completed' ||
            kursorSession.status === 'error';
          if (Array.isArray(kursorSession.ownedTabIds)) {
            for (const id of kursorSession.ownedTabIds) {
              if (id != null) this.ownedTabIds.add(id);
            }
          }
          if (!isTerminalSession && Array.isArray(kursorSession.workers)) {
            for (const w of kursorSession.workers) {
              if (w?.tabId != null) this.ownedTabIds.add(w.tabId);
            }
          }
          if (this.ownedTabIds.has(tabId)) {
            return true;
          }
        }
      } catch {
        // Ignore storage read failures and treat as unowned
      }
    }
    return false;
  }

  async _assertOwnedTab(tabId, operation = 'tab operation') {
    if (!(await this.isOwnedTab(tabId))) {
      const err = new Error(`Blocked CDP access to unowned tabId ${tabId} (${operation})`);
      err.code = 'UNOWNED_TAB_BLOCKED';
      throw err;
    }
  }

  async _startKeepaliveAlarm() {
    const alarms = this.chromeApi?.alarms;
    if (!alarms || typeof alarms.create !== 'function') return;
    try {
      await Promise.resolve(alarms.create(KEEPALIVE_ALARM_NAME, { periodInMinutes: 0.4 }));
    } catch {
      // Ignore in test/restricted environments
    }
  }

  async _stopKeepaliveAlarm() {
    const alarms = this.chromeApi?.alarms;
    if (!alarms || typeof alarms.clear !== 'function') return;
    try {
      await Promise.resolve(alarms.clear(KEEPALIVE_ALARM_NAME));
    } catch {
      // Ignore in test/restricted environments
    }
  }

  async _groupOwnedTabs(tabIds) {
    const validIds = [];
    for (const id of new Set(tabIds || [])) {
      if (id != null && (await this.isOwnedTab(id))) {
        validIds.push(id);
      }
    }
    if (validIds.length === 0) return null;
    const tabsApi = this.chromeApi?.tabs;
    if (!tabsApi || typeof tabsApi.group !== 'function') return null;

    try {
      let groupId = null;
      if (this._kursorGroupId != null) {
        try {
          groupId = await tabsApi.group({ groupId: this._kursorGroupId, tabIds: validIds });
        } catch {
          this._kursorGroupId = null;
          groupId = null;
        }
      }
      if (groupId == null) {
        groupId = await tabsApi.group({ tabIds: validIds });
      }
      if (groupId != null) {
        this._kursorGroupId = groupId;
        if (typeof this.chromeApi?.tabGroups?.update === 'function') {
          await this.chromeApi.tabGroups.update(groupId, {
            title: 'Kursor Agents',
            color: 'green'
          }).catch(() => {});
        }
      }
      return groupId;
    } catch {
      return null;
    }
  }

  getState() {
    return sanitizeSnapshot(this.state);
  }

  attachPort(port) {
    if (!port) return;
    this.ports.add(port);
    try {
      port.postMessage({ type: 'SWARM_STATE_UPDATE', state: this.getState() });
    } catch {
      this.ports.delete(port);
    }
  }

  detachPort(port) {
    this.ports.delete(port);
  }

  _addTimelineEntry(entry) {
    this.state.timeline.push({
      id: makeEventId('tl'),
      timestamp: Date.now(),
      source: entry.source || 'Kursor',
      type: entry.type || 'thought',
      badge: entry.badge || 'INFO',
      message: String(entry.message || ''),
      ...(entry.detail ? { detail: String(entry.detail) } : {})
    });
    if (this.state.timeline.length > MAX_TIMELINE_ENTRIES) {
      this.state.timeline = this.state.timeline.slice(-MAX_TIMELINE_ENTRIES);
    }
  }

  _handleRouterEvent(source, ev, runId = this.state.runId) {
    if (!ev || typeof ev !== 'object') return;
    if (runId != null && this.state.runId !== runId) return;
    if (ev.type === 'rate_limit') {
      this.state.rateLimitEvents.push({
        id: makeEventId('rl'),
        timestamp: Date.now(),
        provider: ev.provider || '',
        status: Number(ev.status || 429),
        retryAfterMs: Number(ev.retryAfterMs || 0),
        failoverTo: ev.failoverTo ?? null,
        message: String(ev.message || 'Rate limit encountered')
      });
      if (this.state.rateLimitEvents.length > MAX_RATE_LIMIT_EVENTS) {
        this.state.rateLimitEvents = this.state.rateLimitEvents.slice(-MAX_RATE_LIMIT_EVENTS);
      }
      this._addTimelineEntry({
        source,
        type: 'rate_limit',
        badge: `${ev.status || 429}`,
        message: ev.message || `Rate limited on ${ev.provider}`
      });
    } else if (ev.type === 'failover') {
      this._addTimelineEntry({
        source,
        type: 'failover',
        badge: 'FAILOVER',
        message: ev.message || `Failed over from ${ev.provider} to ${ev.failoverTo}`
      });
    }
  }

  _buildKursorSessionState() {
    return {
      runId: this.state.runId ?? null,
      status: this.state.status ?? 'idle',
      mission: String(this.state.goal ?? ''),
      useCurrentTab: Boolean(this.useCurrentTab),
      ownedTabIds: [...this.ownedTabIds],
      workers: (this.state.workers || []).map((w, idx) => {
        const meta = getAgentCursorMeta(w.workerId, idx);
        return {
          id: String(w.workerId || `worker-${idx + 1}`),
          label: String(w.label || meta.agentLabel),
          color: String(w.color || meta.color),
          model: String(w.model || w.modelUsed || w.assignedModel || ''),
          tabId: w.tabId ?? null,
          url: String(w.url || ''),
          status: String(w.status || 'pending'),
          extractedData: w.resultSummary ?? w.extractedData ?? null
        };
      })
    };
  }

  async persistSnapshot() {
    const storage = this.chromeApi?.storage;
    if (!storage) return;
    const snapshot = sanitizeSnapshot(this.state);
    const kursorSession = this._buildKursorSessionState();
    try {
      if (storage.session && typeof storage.session.set === 'function') {
        await storage.session.set({
          [SNAPSHOT_STORAGE_KEY]: snapshot,
          [KURSOR_SESSION_KEY]: kursorSession
        });
      } else if (storage.local && typeof storage.local.set === 'function') {
        await storage.local.set({ [SNAPSHOT_STORAGE_KEY]: snapshot });
      }
    } catch {
      // Ignore storage persistence failures when storage is mocked or unavailable
    }
  }

  async hydrateSnapshot() {
    if (this.state.status !== 'idle' || this._activeRunPromise) {
      return this.getState();
    }
    if (this._hydrated && this.state.runId) {
      return this.getState();
    }
    this._hydrated = true;
    const storage = this.chromeApi?.storage;
    if (!storage) return this.getState();

    try {
      let sessionData = null;
      if (storage.session && typeof storage.session.get === 'function') {
        sessionData = await storage.session.get([SNAPSHOT_STORAGE_KEY, KURSOR_SESSION_KEY]);
      }
      const kursorSession = sessionData?.[KURSOR_SESSION_KEY];
      let saved = sessionData?.[SNAPSHOT_STORAGE_KEY];

      if (!saved && storage.local && typeof storage.local.get === 'function') {
        const localData = await storage.local.get(SNAPSHOT_STORAGE_KEY);
        saved = localData?.[SNAPSHOT_STORAGE_KEY];
      }

      if (this.state.status === 'idle' && !this._activeRunPromise) {
        if (saved && typeof saved === 'object') {
          this.state = sanitizeSnapshot(saved);
        }
        if (kursorSession && typeof kursorSession === 'object') {
          this.useCurrentTab = Boolean(kursorSession.useCurrentTab);
          this.state.useCurrentTab = this.useCurrentTab;
          if (this.useCurrentTab && Array.isArray(kursorSession.workers) && kursorSession.workers[0]?.tabId != null) {
            this._activeUserTabId = kursorSession.workers[0].tabId;
          }
          if (Array.isArray(kursorSession.ownedTabIds)) {
            this.ownedTabIds.clear();
            for (const id of kursorSession.ownedTabIds) {
              if (id != null) this.ownedTabIds.add(id);
            }
          }
          if (Array.isArray(kursorSession.workers)) {
            for (const w of kursorSession.workers) {
              if (w?.tabId != null) this.ownedTabIds.add(w.tabId);
            }
          }
          if (!saved && Array.isArray(kursorSession.workers)) {
            this.state = sanitizeSnapshot({
              runId: kursorSession.runId || (kursorSession.mission ? makeEventId('run') : null),
              status: kursorSession.status || (kursorSession.workers.length > 0 ? 'paused' : 'idle'),
              goal: kursorSession.mission || '',
              useCurrentTab: Boolean(kursorSession.useCurrentTab),
              workers: kursorSession.workers.map((w, idx) => ({
                workerId: w.id || `worker-${idx + 1}`,
                label: w.label,
                color: w.color,
                model: w.model || '',
                tabId: w.tabId ?? null,
                title: w.url || '',
                url: w.url || '',
                objective: kursorSession.mission || '',
                status: w.status || 'paused',
                resultSummary: w.extractedData ?? null
              }))
            });
          }
        }
        if (this.state.status === 'paused') {
          this.isPaused = true;
          if (!this._pausePromise) {
            this._pausePromise = new Promise((resolve) => {
              this._resumeResolve = resolve;
            });
          }
        }
      }
    } catch {
      // Ignore hydration failure
    }
    return this.getState();
  }

  async emitState() {
    const snapshot = this.getState();
    for (const port of [...this.ports]) {
      try {
        port.postMessage({ type: 'SWARM_STATE_UPDATE', state: snapshot });
      } catch {
        this.ports.delete(port);
      }
    }
    await this.persistSnapshot();
  }

  async _loadKeysAndConfig(overrideConfig = {}) {
    const local = this.chromeApi?.storage?.local;
    let stored = {};
    if (local && typeof local.get === 'function') {
      stored = (await local.get([API_KEYS_STORAGE_KEY, ROUTING_CONFIG_STORAGE_KEY])) || {};
    }
    const keys = normalizeApiKeys(stored[API_KEYS_STORAGE_KEY] || {});
    const storedConfig = stored[ROUTING_CONFIG_STORAGE_KEY] || {};
    const override = overrideConfig && typeof overrideConfig === 'object' ? overrideConfig : {};

    const rawTabCount =
      override.maxParallelTabs ??
      override.maxWorkers ??
      storedConfig.maxParallelTabs ??
      storedConfig.maxWorkers ??
      3;
    const clampedTabs = clampParallelTabs(rawTabCount, 3);

    const config = {
      ...DEFAULT_ROUTING_CONFIG,
      ...storedConfig,
      ...override,
      maxWorkers: clampedTabs,
      maxParallelTabs: clampedTabs
    };
    config.multiModelRotation = config.multiModelRotation !== false;
    config.autoCloseAgentTabs = config.autoCloseAgentTabs !== false;
    config.maxStepsPerWorker = Math.min(
      50,
      Math.max(1, Number(config.maxStepsPerWorker) || DEFAULT_ROUTING_CONFIG.maxStepsPerWorker || 15)
    );
    return { keys, config };
  }

  async testKeys(overrideKeys) {
    const local = this.chromeApi?.storage?.local;
    let savedKeys = {};
    if (local && typeof local.get === 'function') {
      const data = await local.get(API_KEYS_STORAGE_KEY);
      savedKeys = data?.[API_KEYS_STORAGE_KEY] || {};
    }
    const normalizedSaved = normalizeApiKeys(savedKeys);
    const normalizedOverride = overrideKeys && typeof overrideKeys === 'object'
      ? normalizeApiKeys(overrideKeys)
      : {};
    const keys = { ...normalizedSaved };
    if (overrideKeys && typeof overrideKeys === 'object') {
      for (const provider of SUPPORTED_PROVIDERS) {
        if (provider === 'cloudflare') {
          if (
            overrideKeys.cloudflare !== undefined ||
            overrideKeys.cloudflareAccountId !== undefined ||
            overrideKeys.cloudflareApiToken !== undefined
          ) {
            keys.cloudflareAccountId = normalizedOverride.cloudflareAccountId || '';
            keys.cloudflareApiToken = normalizedOverride.cloudflareApiToken || '';
            if (normalizedOverride.cloudflare) {
              keys.cloudflare = normalizedOverride.cloudflare;
            } else {
              delete keys.cloudflare;
            }
          }
          continue;
        }
        if (overrideKeys[provider] !== undefined || overrideKeys[`${provider}ApiKey`] !== undefined) {
          keys[provider] = normalizedOverride[provider] || '';
        }
      }
    }

    const providers = [...SUPPORTED_PROVIDERS];
    const entries = await Promise.all(
      providers.map(async (provider) => {
        const keyInput = provider === 'cloudflare'
          ? {
              cloudflareAccountId: keys.cloudflareAccountId || '',
              cloudflareApiToken: keys.cloudflareApiToken || '',
              cloudflare: keys.cloudflare || ''
            }
          : (keys[provider] || '');
        const res = await this.testProviderKeyFn(provider, keyInput);
        return [provider, res];
      })
    );

    const results = Object.fromEntries(entries);
    const checkedAt = Date.now();
    const healthRecord = {};
    for (const provider of providers) {
      healthRecord[provider] = {
        ok: Boolean(results[provider].ok),
        latencyMs: results[provider].latencyMs ?? null,
        status: results[provider].status ?? null,
        error: results[provider].error ?? null,
        ...(results[provider].skipped !== undefined ? { skipped: Boolean(results[provider].skipped) } : {}),
        checkedAt
      };
    }

    if (local && typeof local.set === 'function') {
      await local.set({ [KEY_HEALTH_STORAGE_KEY]: healthRecord }).catch(() => {});
    }

    return { ok: true, results };
  }

  async waitForTabComplete(tabId, timeoutMs = this.tabLoadTimeoutMs, signal) {
    if (signal?.aborted) {
      throw new Error('Aborted while waiting for tab load');
    }
    const tabsApi = this.chromeApi?.tabs;
    if (!tabsApi || typeof tabsApi.get !== 'function') {
      return null;
    }

    let tab = await tabsApi.get(tabId);
    if (tab?.status === 'complete') {
      return tab;
    }

    if (typeof tabsApi.onUpdated?.addListener !== 'function') {
      return tab;
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;

      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        if (typeof tabsApi.onUpdated?.removeListener === 'function') {
          tabsApi.onUpdated.removeListener(onUpdated);
        }
        signal?.removeEventListener?.('abort', onAbort);
      };

      const finish = (result) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Aborted while waiting for tab load'));
      };

      const onUpdated = (updatedTabId, changeInfo, updatedTab) => {
        if (updatedTabId === tabId && (changeInfo?.status === 'complete' || updatedTab?.status === 'complete')) {
          finish(updatedTab || { id: tabId, status: 'complete' });
        }
      };

      tabsApi.onUpdated.addListener(onUpdated);
      signal?.addEventListener?.('abort', onAbort, { once: true });

      timer = setTimeout(async () => {
        try {
          const latest = await tabsApi.get(tabId).catch(() => null);
          finish(latest);
        } catch {
          finish(null);
        }
      }, Math.max(50, Number(timeoutMs) || 15000));

      // Re-check immediately in case tab completed between initial get() and listener attachment
      Promise.resolve(tabsApi.get(tabId))
        .then((recheck) => {
          if (recheck?.status === 'complete') {
            finish(recheck);
          }
        })
        .catch(() => {});
    });
  }

  async ensureContentScript(tabId) {
    if (tabId == null || !(await this.isOwnedTab(tabId))) return false;
    const tabsApi = this.chromeApi?.tabs;
    if (!tabsApi?.get) return false;

    const tab = await tabsApi.get(tabId);
    if (!isEligibleUrl(tab?.url)) {
      return false;
    }

    if (typeof this.chromeApi?.scripting?.executeScript === 'function') {
      await this.chromeApi.scripting.executeScript({
        target: { tabId },
        files: ['content.js']
      });
      return true;
    }
    return false;
  }

  async waitForDomSettle(tabId, signal) {
    if (signal?.aborted) {
      throw new Error('Aborted while waiting for DOM settle');
    }
    const tabsApi = this.chromeApi?.tabs;
    if (tabId != null && tabsApi?.get) {
      const tab = await tabsApi.get(tabId).catch(() => null);
      if (tab?.status === 'loading') {
        await this.waitForTabComplete(tabId, this.tabLoadTimeoutMs, signal);
      }
    }
    if (this.settleMs > 0) {
      await this.sleepFn(this.settleMs, signal);
    }
    if (tabId != null && tabsApi?.get) {
      const afterTab = await tabsApi.get(tabId).catch(() => null);
      if (afterTab?.status === 'loading') {
        await this.waitForTabComplete(tabId, this.tabLoadTimeoutMs, signal);
        if (this.settleMs > 0) {
          await this.sleepFn(this.settleMs, signal);
        }
      }
    }
  }

  async _scanTabDom(tabId, options = {}) {
    return this.scanTabDom(tabId, options);
  }

  async scanTabDom(tabId, options = {}) {
    await this._assertOwnedTab(tabId, 'DOM scan');
    const tabsApi = this.chromeApi?.tabs;
    if (!tabsApi) {
      throw new Error('chrome.tabs API is unavailable');
    }

    const tab = await tabsApi.get(tabId);
    if (!isEligibleUrl(tab?.url)) {
      throw new Error(`Restricted or ineligible URL for DOM Vision: ${tab?.url || 'unknown'}`);
    }

    if (typeof this.chromeApi?.scripting?.executeScript !== 'function') {
      throw new Error('chrome.scripting.executeScript is unavailable to inject content.js');
    }

    await this.chromeApi.scripting.executeScript({
      target: { tabId },
      files: ['content.js']
    });

    const message = { type: 'SCAN_DOM', options };
    let response;
    try {
      response = await tabsApi.sendMessage(tabId, message);
    } catch (err) {
      if (!isReceivingEndMissingError(err)) {
        throw err;
      }
      await this.chromeApi.scripting.executeScript({
        target: { tabId },
        files: ['content.js']
      });
      response = await tabsApi.sendMessage(tabId, message);
    }

    if (!response || !response.ok) {
      throw new Error(response?.error || 'SCAN_DOM failed after content script injection');
    }

    if (options.agentId || options.actionLabel) {
      await this.sendCursorMove(tabId, {
        agentId: options.agentId,
        agentLabel: options.agentLabel,
        color: options.color,
        actionLabel: options.actionLabel || 'Reading page',
        ripple: false
      });
    }
    return response;
  }

  async extractTabText(tabId, options = {}) {
    await this._assertOwnedTab(tabId, 'EXTRACT_TEXT');
    const tabsApi = this.chromeApi?.tabs;
    if (!tabsApi) {
      throw new Error('chrome.tabs API is unavailable');
    }

    const tab = await tabsApi.get(tabId);
    if (!isEligibleUrl(tab?.url)) {
      throw new Error(`Restricted or ineligible URL for text extraction: ${tab?.url || 'unknown'}`);
    }

    if (typeof this.chromeApi?.scripting?.executeScript === 'function') {
      await this.chromeApi.scripting.executeScript({
        target: { tabId },
        files: ['content.js']
      });
    }

    const message = { type: 'EXTRACT_TEXT', options };
    let response;
    try {
      response = await tabsApi.sendMessage(tabId, message);
    } catch (err) {
      if (!isReceivingEndMissingError(err) || typeof this.chromeApi?.scripting?.executeScript !== 'function') {
        throw err;
      }
      await this.chromeApi.scripting.executeScript({
        target: { tabId },
        files: ['content.js']
      });
      response = await tabsApi.sendMessage(tabId, message);
    }

    if (!response || !response.ok) {
      throw new Error(response?.error || 'EXTRACT_TEXT failed');
    }
    return response;
  }

  async _sendTabCursorMessage(tabId, type, payload = {}, { injectIfNeeded = true } = {}) {
    if (tabId == null || !(await this.isOwnedTab(tabId))) return;
    const tabsApi = this.chromeApi?.tabs;
    if (!tabsApi?.sendMessage) return;

    try {
      if (injectIfNeeded) {
        const injected = await this.ensureContentScript(tabId).catch(() => false);
        if (!injected) return;
      }
      await tabsApi.sendMessage(tabId, { type, payload });
    } catch {
      // Non-fatal if tab is restricted, closed, or cannot receive cursor updates
    }
  }

  async sendTaskStart(tabId, payload = {}) {
    await this._sendTabCursorMessage(tabId, 'SWARM_TASK_START', payload, { injectIfNeeded: true });
  }

  async sendCursorMove(tabId, payload = {}) {
    await this._sendTabCursorMessage(tabId, 'SWARM_CURSOR_MOVE', payload, { injectIfNeeded: true });
  }

  async sendTaskEnd(tabId, payload = { fadeOut: true }) {
    await this._sendTabCursorMessage(tabId, 'SWARM_TASK_END', payload, { injectIfNeeded: false });
  }

  async updateCursor(tabId, payload = {}) {
    await this._sendTabCursorMessage(tabId, 'UPDATE_CURSOR', payload, { injectIfNeeded: true });
  }

  async highlightTarget(tabId, payload) {
    await this._sendTabCursorMessage(tabId, 'HIGHLIGHT_TARGET', payload, { injectIfNeeded: true });
  }

  async clearOverlay(tabId, payload = { fadeOut: true }) {
    await this._sendTabCursorMessage(tabId, 'CLEAR_OVERLAY', payload, { injectIfNeeded: false });
  }

  async _clearAllActiveOverlays(payload = { fadeOut: true }) {
    const tabIds = new Set();
    for (const worker of this.state.workers) {
      if (worker?.tabId != null) {
        tabIds.add(worker.tabId);
      }
    }
    for (const tabId of this._commanderTabIds) {
      if (tabId != null) {
        tabIds.add(tabId);
      }
    }
    this._commanderTabIds.clear();
    if (tabIds.size === 0) return;
    await Promise.allSettled(
      [...tabIds].flatMap((tabId) => [
        this.sendTaskEnd(tabId, payload),
        this.clearOverlay(tabId, payload)
      ])
    );
  }

  async waitIfPaused(signal) {
    while (this.isPaused) {
      if (signal?.aborted) {
        throw new Error('Swarm stopped');
      }
      if (!this._pausePromise) {
        break;
      }
      await new Promise((resolve, reject) => {
        const onAbort = () => {
          signal?.removeEventListener?.('abort', onAbort);
          reject(new Error('Swarm stopped'));
        };
        signal?.addEventListener?.('abort', onAbort, { once: true });
        this._pausePromise.then(() => {
          signal?.removeEventListener?.('abort', onAbort);
          resolve();
        });
      });
    }
  }

  async pauseSwarm() {
    if (this.isPaused) {
      return { ok: true, state: this.getState() };
    }
    this.isPaused = true;
    this._pausePromise = new Promise((resolve) => {
      this._resumeResolve = resolve;
    });

    if (this.state.status === 'running' || this.state.status === 'planning') {
      this.state.status = 'paused';
    }
    for (const worker of this.state.workers) {
      if (worker.status === 'running') {
        worker.status = 'paused';
      }
    }
    this._addTimelineEntry({
      source: 'Kursor',
      type: 'action',
      badge: 'PAUSE',
      message: 'Kursor execution paused.'
    });
    await this.emitState();
    return { ok: true, state: this.getState() };
  }

  async resumeSwarm(overrideConfig = {}) {
    if (this.state.status === 'idle' && !this._activeRunPromise) {
      await this.hydrateSnapshot();
    }

    const prevConfig = this._currentConfig;
    const { keys, config } = await this._loadKeysAndConfig(overrideConfig);
    this._currentKeys = keys;
    this._currentConfig = config;

    const overrideHasWorkerModel = Boolean(
      overrideConfig &&
      typeof overrideConfig === 'object' &&
      (overrideConfig.workerProvider !== undefined || overrideConfig.workerModel !== undefined)
    );
    const workerModelChanged = prevConfig
      ? (config.workerProvider !== prevConfig.workerProvider || config.workerModel !== prevConfig.workerModel)
      : overrideHasWorkerModel;

    const resumableWorkers = (this.state.workers || []).filter(
      (w) => w.status === 'paused' || w.status === 'running' || w.status === 'pending' || w._tabClosedWhilePaused
    );
    if (workerModelChanged) {
      for (const worker of resumableWorkers) {
        worker.assignedProvider = config.workerProvider;
        worker.assignedModel = config.workerModel;
        worker.model = config.workerModel;
      }
    }
    const recreatedTabIds = [];
    for (const worker of resumableWorkers) {
      let tabExists = false;
      if (worker.tabId != null) {
        await this.registerOwnedTab(worker.tabId);
        if (typeof this.chromeApi?.tabs?.get === 'function') {
          try {
            const existing = await this.chromeApi.tabs.get(worker.tabId);
            if (existing && existing.id != null) {
              tabExists = true;
              await this.registerOwnedTab(existing.id);
            }
          } catch {
            tabExists = false;
          }
        }
      }
      if (!tabExists && typeof this.chromeApi?.tabs?.create === 'function') {
        const created = await this.chromeApi.tabs.create({
          url: worker.url || 'about:blank',
          active: false
        });
        await this.registerOwnedTab(created?.id);
        if (created?.id != null) {
          worker.tabId = created.id;
          recreatedTabIds.push(created.id);
          await this.waitForTabComplete(created.id, this.tabLoadTimeoutMs, this.abortController?.signal).catch(() => {});
        }
      }
      worker._tabClosedWhilePaused = false;
      worker.step = Number(worker.stepCount ?? worker.step ?? 0);
      if (worker.status === 'paused') {
        worker.status = 'running';
      }
    }

    if (recreatedTabIds.length > 0) {
      await this._groupOwnedTabs(recreatedTabIds);
    }

    this.isPaused = false;
    this.state.userPrompt = null;
    const resolveFn = this._resumeResolve;
    this._resumeResolve = null;
    this._pausePromise = null;
    if (typeof resolveFn === 'function') {
      resolveFn();
    }

    if (this.state.status === 'paused') {
      this.state.status = 'running';
    }

    if (resumableWorkers.length > 0) {
      await this._startKeepaliveAlarm();
    }

    this._addTimelineEntry({
      source: 'Kursor',
      type: 'action',
      badge: 'RESUME',
      message: 'Kursor execution resumed.'
    });
    await this.emitState();

    if (!this._activeRunPromise && resumableWorkers.length > 0) {
      const runId = this.state.runId || makeEventId('run');
      this.state.runId = runId;
      this._activeRunId = runId;
      this.abortController = new AbortController();
      const signal = this.abortController.signal;
      const runPromise = this._resumeWorkersRun(resumableWorkers, config, keys, signal, runId).catch(() => {});
      this._activeRunPromise = runPromise;
    }

    return { ok: true, state: this.getState() };
  }

  async cleanup() {
    await this.cdpDriver.detachAll().catch(() => {});
    await this._clearAllActiveOverlays({ fadeOut: true }).catch(() => {});
    await this._stopKeepaliveAlarm().catch(() => {});
    this.ownedTabIds.clear();
    this._kursorGroupId = null;
    this.useCurrentTab = false;
    this._commanderTabIds.clear();
    await this._persistOwnedTabIdsToSession();
  }

  async _removeTabsBatch(tabIds) {
    const ids = [...new Set((tabIds || []).filter((id) => id != null))];
    if (ids.length === 0) return [];
    const tabsApi = this.chromeApi?.tabs;
    if (!tabsApi || typeof tabsApi.remove !== 'function') return [];
    const closedTabIds = [];
    try {
      await tabsApi.remove(ids);
      closedTabIds.push(...ids);
    } catch {
      for (const tabId of ids) {
        try {
          await tabsApi.remove(tabId);
          closedTabIds.push(tabId);
        } catch {
          // Tab may already be closed
        }
      }
    }
    return closedTabIds;
  }

  async _autoCloseOwnedTabs({ reason = 'completed', runId = this.state.runId } = {}) {
    if (this.useCurrentTab === true) {
      return { closedTabIds: [] };
    }
    if (runId != null && this._autoClosePromises.has(runId)) {
      return await this._autoClosePromises.get(runId);
    }

    const runClose = async () => {
      const idsToClose = [...this.ownedTabIds].filter(
        (id) => id != null && id !== this._activeUserTabId
      );
      if (idsToClose.length === 0) {
        return { closedTabIds: [] };
      }

      await this.cdpDriver.detachAll().catch(() => {});
      await this._clearAllActiveOverlays({ fadeOut: true }).catch(() => {});

      const delayMs = Math.max(0, Number(this.autoCloseDelayMs ?? 1200));
      if (delayMs > 0) {
        await this.sleepFn(delayMs);
      }

      if (
        runId != null &&
        ((this._activeRunId != null && this._activeRunId !== runId) ||
          (this.state.runId != null && this.state.runId !== runId))
      ) {
        return { closedTabIds: [], superseded: true };
      }

      const activeRunWorkerTabIds = new Set(
        runId != null && this.state.runId != null && this.state.runId !== runId
          ? (this.state.workers || []).map((w) => w?.tabId).filter((id) => id != null)
          : []
      );
      const finalIdsToClose = idsToClose.filter(
        (id) => this.ownedTabIds.has(id) && !activeRunWorkerTabIds.has(id)
      );
      if (finalIdsToClose.length === 0) {
        return { closedTabIds: [] };
      }

      const closedTabIds = await this._removeTabsBatch(finalIdsToClose);
      for (const id of finalIdsToClose) {
        this.ownedTabIds.delete(id);
      }
      if (
        this.ownedTabIds.size === 0 ||
        (this.ownedTabIds.size === 1 && this._activeUserTabId != null && this.ownedTabIds.has(this._activeUserTabId))
      ) {
        this._kursorGroupId = null;
      }
      await this._persistOwnedTabIdsToSession();
      return { closedTabIds, reason };
    };

    const promise = runClose();
    if (runId != null) {
      this._autoClosePromises.set(runId, promise);
      if (this._autoClosePromises.size > 20) {
        const oldestKey = this._autoClosePromises.keys().next().value;
        this._autoClosePromises.delete(oldestKey);
      }
    }
    return await promise;
  }

  async closeAgentTabs() {
    if (this.state.status === 'idle' && !this._activeRunPromise && this.ownedTabIds.size === 0) {
      await this.hydrateSnapshot();
    }

    const idsToClose = [...this.ownedTabIds].filter(
      (id) => id != null && id !== this._activeUserTabId
    );

    if (idsToClose.length > 0) {
      await Promise.allSettled(idsToClose.map((id) => this.cdpDriver.detach(id)));
      if (!this._activeRunPromise) {
        await this.cdpDriver.detachAll().catch(() => {});
      }
      await Promise.allSettled(
        idsToClose.flatMap((tabId) => [
          this.sendTaskEnd(tabId, { fadeOut: false }),
          this.clearOverlay(tabId, { fadeOut: false })
        ])
      );
    }

    const closedTabIds = await this._removeTabsBatch(idsToClose);
    const closedSet = new Set(idsToClose);
    for (const id of idsToClose) {
      this.ownedTabIds.delete(id);
    }
    for (const worker of this.state.workers || []) {
      if (worker?.tabId != null && closedSet.has(worker.tabId)) {
        if (worker.status === 'running' || worker.status === 'paused' || worker.status === 'pending') {
          worker.status = 'aborted';
          worker.currentAction = 'Tab closed';
        }
      }
    }
    if (
      this.ownedTabIds.size === 0 ||
      (this.ownedTabIds.size === 1 && this._activeUserTabId != null && this.ownedTabIds.has(this._activeUserTabId))
    ) {
      this._kursorGroupId = null;
    }

    await this._persistOwnedTabIdsToSession();
    await this.emitState();
    return { ok: true, closedTabIds, state: this.getState() };
  }

  async stopAll() {
    const runId = this.state.runId;
    const shouldAutoClose = (this._currentConfig?.autoCloseAgentTabs !== false) && !this.useCurrentTab;

    this.isPaused = false;
    this.state.userPrompt = null;
    const resolveFn = this._resumeResolve;
    this._resumeResolve = null;
    this._pausePromise = null;
    if (typeof resolveFn === 'function') {
      resolveFn();
    }

    if (this.abortController && !this.abortController.signal.aborted) {
      this.abortController.abort(new Error('Stopped by user'));
    }

    for (const worker of this.state.workers) {
      if (worker.status === 'running' || worker.status === 'paused' || worker.status === 'pending') {
        worker.status = 'aborted';
        worker.currentAction = 'Stopped';
      }
    }

    if (this.state.runId && (this.state.status === 'planning' || this.state.status === 'running' || this.state.status === 'paused')) {
      this.state.status = 'stopped';
      this.state.finishedAt = Date.now();
    }

    this._addTimelineEntry({
      source: 'Kursor',
      type: 'action',
      badge: 'STOP',
      message: 'All workers stopped and debuggers detached.'
    });
    await this.emitState();

    await this.cdpDriver.detachAll().catch(() => {});
    await this._clearAllActiveOverlays({ fadeOut: true }).catch(() => {});
    await this._stopKeepaliveAlarm().catch(() => {});

    if (shouldAutoClose) {
      await this._autoCloseOwnedTabs({ reason: 'stopped', runId });
      if (this._activeRunId == null || this._activeRunId === runId) {
        this.ownedTabIds.clear();
        this._kursorGroupId = null;
        this.useCurrentTab = false;
        this._commanderTabIds.clear();
        await this._persistOwnedTabIdsToSession();
      }
    } else {
      await this.cleanup();
    }

    return { ok: true, state: this.getState() };
  }

  async clearTimeline() {
    this.state.timeline = [];
    this.state.rateLimitEvents = [];
    await this.emitState();
    return { ok: true, state: this.getState() };
  }

  handleTabRemoved(tabId) {
    if (tabId == null) return;
    this.ownedTabIds.delete(tabId);
    this.cdpDriver.detach(tabId).catch(() => {});
    for (const worker of this.state.workers) {
      if (worker.tabId === tabId) {
        if (this.isPaused || worker.status === 'paused') {
          worker._tabClosedWhilePaused = true;
        } else if (worker.status === 'running') {
          worker.status = 'aborted';
          worker.lastError = 'Target tab was closed';
        }
      }
    }
  }

  _splitGoalFallback(goal, maxWorkers, activeTabUrl = '') {
    return splitGoalFallback(goal, maxWorkers, activeTabUrl);
  }

  _buildCommanderPrompts(goal, maxWorkers, activeTabUrl, useCurrentTab = false) {
    const parallelDirective = !useCurrentTab && maxWorkers > 1
      ? [
          `PARALLELIZATION MANDATE (maxWorkers=${maxWorkers}, useCurrentTab=false):`,
          `- Whenever the goal involves multiple websites, domains, products, topics, comparisons, or independent sub-questions, split it into up to ${maxWorkers} independent parallel subtasks ("worker-1" through "worker-${maxWorkers}") instead of collapsing into 1 sequential task.`,
          '- Assign each parallel subtask a direct starting startUrl (specific site URL, comparison page, or search URL) so all tabs can execute simultaneously.'
        ]
      : [];

    const systemPrompt = [
      'You are the Kursor Swarm Commander.',
      'Decompose the user goal into 1 to ' + maxWorkers + ' parallel browser subtasks.',
      'Return ONLY valid JSON matching this exact schema:',
      '{ "summary": string, "subtasks": [{ "workerId": string, "objective": string, "startUrl": string }] }',
      'Rules:',
      '- Every startUrl MUST be a valid https:// or http:// URL (never chrome:// or about:).',
      `- Use distinct workerId values from "worker-1" up to "worker-${maxWorkers}".`,
      '- Keep subtasks focused, parallelizable, and self-contained.',
      ...parallelDirective,
      ...(useCurrentTab && isEligibleUrl(activeTabUrl)
        ? ['- worker-1 is assigned to the user\'s current active tab; keep its startUrl equal to Active tab URL when working on the current page.']
        : [])
    ].join('\n');

    const userContent = [
      `Goal: ${goal}`,
      `Max parallel workers: ${maxWorkers}`,
      `Active tab URL: ${useCurrentTab && isEligibleUrl(activeTabUrl) ? activeTabUrl : 'none'}`
    ].join('\n');

    return { systemPrompt, messages: [{ role: 'user', content: userContent }] };
  }

  _buildWorkerPrompts(worker, scanResult, history, loopHint, memory = '', extractedText = '') {
    const systemPrompt = [
      'You are a Kursor Tab Navigator Worker.',
      'Inspect both the visible pageText snapshot AND the Set-of-Mark interactive elements list, then choose the next single browser action.',
      'Return ONLY valid JSON matching this exact schema:',
      '{',
      '  "eval_previous_goal": "Success|Failed + why",',
      '  "memory": "facts collected",',
      '  "next_goal": "exact next micro-step",',
      '  "action": "click|type|press_key|scroll|navigate|extract|wait|go_back|ask_user|done",',
      '  "targetId": 1,',
      '  "text": "",',
      '  "pressEnter": false,',
      '  "url"?: "https://...",',
      '  "key"?: "Enter" | "Escape" | "Tab" | "Backspace" | "ArrowDown" | "ArrowUp" | "Ctrl+A" | "Ctrl+A+Backspace",',
      '  "direction"?: "up" | "down",',
      '  "deltaY"?: number,',
      '  "ms"?: number,',
      '  "result"?: string,',
      '  "summary"?: string',
      '}',
      'Playbook Rules:',
      '(a) Dismiss cookie banners, consent dialogs, or blocking modals first before interacting with the page behind them.',
      '(b) When typing into a search input, set "pressEnter": true; if typing in a search input does not navigate, use "pressEnter": true or click the adjacent submit icon.',
      '(c) Never click the same targetId more than twice—scroll, go_back, or pick another element instead.',
      '(d) Trigger "ask_user" immediately (with a clear prompt in "text") whenever a login wall, OTP, or CAPTCHA blocks progress.',
      'Anti-Scroll-Loop & Extraction Rules:',
      '- If `pageText` already contains the facts/numbers needed to answer your goal, immediately output `{ "action": "done", "result": "..." }`—do NOT keep scrolling or clicking links.',
      '- Never perform more than 2 consecutive `scroll` actions without extracting or finishing.',
      '- Use `{ "action": "extract", "thought": "..." }` to read up to 6,000 characters of clean article/table text when `pageText` is truncated or lacks details.',
      'General Rules:',
      '- Use targetId from the provided elements array for click/type actions.',
      '- Use action "navigate" with a valid https:// or http:// "url" for direct 1-step URL jumps.',
      '- Use action "done" with a thorough "result" (or "summary") once the objective is achieved.'
    ].join('\n');

    const compactElements = (scanResult.elements || []).map((el) => ({
      id: el.id,
      tag: el.tag,
      role: el.role || undefined,
      type: el.type || undefined,
      text: el.text || undefined,
      placeholder: el.placeholder || undefined,
      ariaLabel: el.ariaLabel || undefined,
      href: el.href || undefined,
      valuePreview: el.valuePreview || undefined,
      disabled: el.disabled || undefined
    }));

    const observation = {
      objective: worker.objective,
      step: worker.stepCount,
      maxSteps: worker.maxSteps,
      url: scanResult.url,
      title: scanResult.title,
      domHash: scanResult.domHash,
      scrollPercent: scanResult.scrollPercent,
      pageText: String(scanResult.pageText || ''),
      ...(extractedText ? { extractedText: String(extractedText) } : {}),
      ...(memory ? { memory } : {}),
      recentHistory: history.slice(-6),
      ...(loopHint ? { warning: loopHint } : {}),
      elements: compactElements
    };

    return {
      systemPrompt,
      messages: [{ role: 'user', content: JSON.stringify(observation) }]
    };
  }

  async _runWorkerLoop(worker, config, keys, signal, runId, workerIndex = 0) {
    const loopGuard = new AntiLoopGuard();
    const history = [];
    const clickCountsByTarget = new Map();
    let memory = '';
    let lastExtractedText = '';
    let consecutiveScrolls = 0;
    let lastKnownTabId = worker.tabId;
    const agentMeta = getAgentCursorMeta(worker.workerId, workerIndex);
    const isCurrentRun = () => this.state.runId === runId && this._activeRunId === runId;

    if (!isCurrentRun()) return;
    worker.status = 'running';
    worker.currentAction = 'Reading page';
    await this.emitState();

    if (worker.tabId != null && (await this.isOwnedTab(worker.tabId))) {
      await this.sendTaskStart(worker.tabId, {
        ...agentMeta,
        actionLabel: 'Reading page'
      });
    }

    try {
      const startStep = Math.max(1, Number(worker.stepCount || 0) + 1);
      for (let step = startStep; step <= worker.maxSteps; step++) {
        if (signal.aborted || !isCurrentRun()) {
          worker.status = 'aborted';
          break;
        }
        await this.waitIfPaused(signal);
        if (signal.aborted || !isCurrentRun()) {
          worker.status = 'aborted';
          break;
        }

        const tabId = worker.tabId;
        lastKnownTabId = tabId;
        await this._assertOwnedTab(tabId, 'worker step');

        const tab = await this.chromeApi.tabs.get(tabId);
        if (!isCurrentRun() || signal.aborted) {
          worker.status = 'aborted';
          break;
        }
        if (!isEligibleUrl(tab?.url)) {
          throw new Error(`Tab ${tabId} navigated to ineligible URL: ${tab?.url || 'unknown'}`);
        }

        worker.stepCount = step;
        worker.step = step;
        worker.url = tab.url || worker.url;
        worker.title = tab.title || worker.title;
        worker.favIconUrl = tab.favIconUrl || worker.favIconUrl;
        worker.currentAction = 'Reading page';

        const scanResult = await this.scanTabDom(tabId, {
          maxElements: 75,
          ...agentMeta,
          actionLabel: 'Reading page'
        });
        if (!isCurrentRun() || signal.aborted) {
          worker.status = 'aborted';
          break;
        }
        worker.url = scanResult.url || worker.url;
        worker.title = scanResult.title || worker.title;

        this._addTimelineEntry({
          source: worker.workerId,
          type: 'vision',
          badge: `STEP ${step}`,
          message: `Scanned ${scanResult.elements?.length ?? 0} elements (${scanResult.scrollPercent ?? 0}% scroll)`,
          detail: worker.url
        });

        const guard = loopGuard.record(worker.url, scanResult.domHash);
        if (guard.status === 'hint') {
          this._addTimelineEntry({
            source: worker.workerId,
            type: 'loop_guard',
            badge: 'LOOP HINT',
            message: guard.hint
          });
        } else if (guard.status === 'abort') {
          this._addTimelineEntry({
            source: worker.workerId,
            type: 'loop_guard',
            badge: 'LOOP ABORT',
            message: guard.hint
          });
          worker.status = 'error';
          worker.lastError = guard.hint;
          worker.currentAction = 'Aborted (loop)';
          break;
        }

        const scrollHint =
          consecutiveScrolls >= 2
            ? 'You have scrolled 2 times in a row. Never perform more than 2 consecutive scroll actions—immediately use "extract" or "done" if facts are in pageText.'
            : null;
        const combinedHint = [guard.status === 'hint' ? guard.hint : null, scrollHint]
          .filter(Boolean)
          .join(' ');

        const prompts = this._buildWorkerPrompts(
          worker,
          scanResult,
          history,
          combinedHint || null,
          memory,
          lastExtractedText
        );

        const activeConfig = this._currentConfig || config;
        const activeKeys = this._currentKeys || keys;

        const modelRes = await this.callModelFn({
          provider: worker.assignedProvider || activeConfig.workerProvider,
          model: worker.assignedModel || activeConfig.workerModel,
          messages: prompts.messages,
          systemPrompt: prompts.systemPrompt,
          jsonMode: true,
          needsVision: false,
          keys: activeKeys,
          autoFailover: activeConfig.autoFailover,
          signal,
          rateLimiter: this.rateLimiter,
          sleepFn: this.sleepFn,
          ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}),
          onEvent: (ev) => this._handleRouterEvent(worker.workerId, ev, runId)
        });
        if (!isCurrentRun() || signal.aborted) {
          worker.status = 'aborted';
          break;
        }

        worker.providerUsed = modelRes.providerUsed;
        worker.modelUsed = modelRes.modelUsed;
        worker.model = modelRes.modelUsed || worker.model || worker.assignedModel || '';

        const decision = modelRes.parsed && typeof modelRes.parsed === 'object' ? modelRes.parsed : {};
        const action = String(decision.action || '').trim();
        const targetIdRaw = decision.targetId ?? decision.elementId;

        if (decision.memory) {
          memory = String(decision.memory);
        }

        if (!VALID_WORKER_ACTIONS.has(action)) {
          const msg = `Invalid worker action "${action || 'empty'}"`;
          history.push({ step, error: msg });
          this._addTimelineEntry({
            source: worker.workerId,
            type: 'error',
            badge: 'BAD ACTION',
            message: msg
          });
          await this.emitState();
          continue;
        }

        const thoughtOrGoal = decision.next_goal || decision.thought || decision.eval_previous_goal;
        if (thoughtOrGoal) {
          this._addTimelineEntry({
            source: worker.workerId,
            type: 'thought',
            badge: 'THOUGHT',
            message: String(thoughtOrGoal),
            ...(decision.eval_previous_goal && decision.next_goal
              ? { detail: `Prev: ${decision.eval_previous_goal}` }
              : {})
          });
        }

        if (action === 'done') {
          consecutiveScrolls = 0;
          worker.status = 'completed';
          worker.currentAction = 'Done';
          worker.resultSummary = String(
            decision.result || decision.summary || decision.memory || decision.next_goal || decision.thought || 'Objective completed.'
          );
          this._addTimelineEntry({
            source: worker.workerId,
            type: 'result',
            badge: 'DONE',
            message: worker.resultSummary
          });
          await this.emitState();
          return;
        }

        if (action === 'ask_user') {
          const promptText = String(
            decision.text || decision.next_goal || decision.summary || decision.thought || 'Manual intervention required (login, OTP, or CAPTCHA).'
          ).trim();
          worker.currentAction = 'Waiting for user';
          this.state.userPrompt = {
            workerId: worker.workerId,
            message: promptText,
            timestamp: Date.now()
          };
          this._addTimelineEntry({
            source: worker.workerId,
            type: 'ask_user',
            badge: 'ASK USER',
            message: promptText
          });
          history.push({ step, action: 'ask_user', text: promptText });
          await this.pauseSwarm();
          await this.emitState();
          continue;
        }

        if (action === 'extract' || action === 'read') {
          consecutiveScrolls = 0;
          worker.currentAction = 'Extracting page text';
          await this.sendCursorMove(tabId, {
            ...agentMeta,
            actionLabel: 'Reading article...',
            ripple: false
          });
          const extractRes = await this.extractTabText(tabId, { maxChars: 6000 });
          lastExtractedText = String(extractRes.pageText || '');
          this._addTimelineEntry({
            source: worker.workerId,
            type: 'vision',
            badge: 'EXTRACT',
            message: `Extracted ${lastExtractedText.length} chars of page text`,
            detail: worker.url
          });
          history.push({ step, action: 'extract', chars: lastExtractedText.length });
          await this.emitState();
          continue;
        }

        if (action !== 'scroll') {
          consecutiveScrolls = 0;
        }

        if (action === 'click') {
          const el = (scanResult.elements || []).find((item) => item.id === Number(targetIdRaw));
          if (!el) {
            history.push({ step, action, error: `Element #${targetIdRaw} not found` });
            this._addTimelineEntry({
              source: worker.workerId,
              type: 'error',
              badge: 'MISSING EL',
              message: `Element #${targetIdRaw} not found in current DOM scan`
            });
            await this.emitState();
            continue;
          }

          const priorClicks = clickCountsByTarget.get(el.id) || 0;
          if (priorClicks >= 2) {
            const repeatMsg = `Clicked targetId #${el.id} ${priorClicks} times already. Scroll, go_back, or choose another element.`;
            history.push({ step, action, targetId: el.id, error: repeatMsg });
            this._addTimelineEntry({
              source: worker.workerId,
              type: 'loop_guard',
              badge: 'REPEAT CLICK',
              message: repeatMsg
            });
            await this.emitState();
            continue;
          }
          clickCountsByTarget.set(el.id, priorClicks + 1);

          const humanLabel = formatClickLabel(el);
          worker.currentAction = humanLabel;
          await this.sendCursorMove(tabId, {
            elementId: el.id,
            ...agentMeta,
            actionLabel: humanLabel,
            rect: el.rect,
            ripple: true
          });
          this._addTimelineEntry({
            source: worker.workerId,
            type: 'action',
            badge: 'CLICK',
            message: `${humanLabel} (#${el.id})`
          });

          await this._assertOwnedTab(tabId, 'CDP click');
          await this.cdpDriver.clickAt(tabId, el.rect.cx, el.rect.cy);
          await this.waitForDomSettle(tabId, signal);
          history.push({ step, action: 'click', targetId: el.id, text: el.text });
        } else if (action === 'type') {
          const hasId = targetIdRaw != null;
          const el = hasId
            ? (scanResult.elements || []).find((item) => item.id === Number(targetIdRaw))
            : null;
          if (hasId && !el) {
            history.push({ step, action, error: `Element #${targetIdRaw} not found` });
            this._addTimelineEntry({
              source: worker.workerId,
              type: 'error',
              badge: 'MISSING EL',
              message: `Element #${targetIdRaw} not found for typing`
            });
            await this.emitState();
            continue;
          }

          const textToType = String(decision.text ?? '');
          const shouldPressEnter = Boolean(decision.pressEnter);
          const humanLabel = formatTypeLabel(el, textToType);
          worker.currentAction = humanLabel;
          await this.sendCursorMove(tabId, {
            elementId: el?.id,
            ...agentMeta,
            actionLabel: humanLabel,
            rect: el?.rect,
            ripple: true
          });
          this._addTimelineEntry({
            source: worker.workerId,
            type: 'action',
            badge: 'TYPE',
            message: el?.type === 'password'
              ? `${humanLabel} (masked)`
              : `Type into ${el ? `#${el.id}` : 'focused element'}: "${textToType.slice(0, 40)}"${shouldPressEnter ? ' + Enter' : ''}`
          });

          await this._assertOwnedTab(tabId, 'CDP type');
          await this.cdpDriver.typeText(
            tabId,
            textToType,
            el ? { x: el.rect.cx, y: el.rect.cy } : undefined
          );
          if (shouldPressEnter) {
            await this.sendCursorMove(tabId, {
              ...agentMeta,
              actionLabel: 'Pressing Enter',
              ripple: false
            });
            await this.cdpDriver.pressKey(tabId, 'Enter');
          }
          await this.waitForDomSettle(tabId, signal);
          history.push({
            step,
            action: 'type',
            targetId: el?.id ?? null,
            text: textToType,
            pressEnter: shouldPressEnter
          });
        } else if (action === 'press_key') {
          const keyName = String(decision.key || 'Enter');
          const humanLabel = `Pressing ${truncateLabel(keyName, 18)}`;
          worker.currentAction = humanLabel;
          await this.sendCursorMove(tabId, {
            ...agentMeta,
            actionLabel: humanLabel,
            ripple: false
          });
          this._addTimelineEntry({
            source: worker.workerId,
            type: 'action',
            badge: 'KEY',
            message: `Press key ${keyName}`
          });
          await this._assertOwnedTab(tabId, 'CDP key press');
          await this.cdpDriver.pressKey(tabId, keyName);
          await this.waitForDomSettle(tabId, signal);
          history.push({ step, action: 'press_key', key: keyName });
        } else if (action === 'scroll') {
          if (consecutiveScrolls >= 2) {
            consecutiveScrolls = 0;
            worker.currentAction = 'Extracting page text';
            const extractRes = await this.extractTabText(tabId, { maxChars: 6000 }).catch(() => null);
            if (extractRes?.pageText) {
              lastExtractedText = String(extractRes.pageText);
            }
            const scrollWarn = 'Blocked >2 consecutive scroll actions; extracted page text instead. Finish with "done" if facts are present.';
            history.push({ step, action: 'extract', chars: lastExtractedText.length, note: scrollWarn });
            this._addTimelineEntry({
              source: worker.workerId,
              type: 'loop_guard',
              badge: 'SCROLL CAP',
              message: scrollWarn
            });
            await this.emitState();
            continue;
          }
          consecutiveScrolls += 1;
          const deltaOrDir = decision.deltaY != null ? Number(decision.deltaY) : (decision.direction || 'down');
          const humanLabel = formatScrollLabel(deltaOrDir);
          worker.currentAction = humanLabel;
          await this.sendCursorMove(tabId, {
            ...agentMeta,
            actionLabel: humanLabel,
            ripple: false
          });
          this._addTimelineEntry({
            source: worker.workerId,
            type: 'action',
            badge: 'SCROLL',
            message: `${humanLabel} (${deltaOrDir})`
          });
          await this._assertOwnedTab(tabId, 'CDP scroll');
          await this.cdpDriver.smoothScroll(tabId, deltaOrDir, { settleMs: Math.min(80, this.settleMs) });
          history.push({ step, action: 'scroll', target: deltaOrDir });
        } else if (action === 'go_back') {
          await this._assertOwnedTab(tabId, 'go_back');
          worker.currentAction = 'Going back';
          await this.sendCursorMove(tabId, {
            ...agentMeta,
            actionLabel: 'Going back',
            ripple: false
          });
          this._addTimelineEntry({
            source: worker.workerId,
            type: 'action',
            badge: 'BACK',
            message: 'Navigate back in tab history'
          });
          if (typeof this.chromeApi?.tabs?.goBack === 'function') {
            await this.chromeApi.tabs.goBack(tabId);
          } else if (typeof this.chromeApi?.scripting?.executeScript === 'function') {
            await this.chromeApi.scripting.executeScript({
              target: { tabId },
              func: () => window.history.back()
            });
          }
          await this.waitForDomSettle(tabId, signal);
          history.push({ step, action: 'go_back' });
        } else if (action === 'navigate') {
          await this._assertOwnedTab(tabId, 'navigate');
          const targetUrl = String(decision.url || '').trim();
          if (!isEligibleUrl(targetUrl)) {
            history.push({ step, action, error: `Blocked ineligible URL: ${targetUrl}` });
            this._addTimelineEntry({
              source: worker.workerId,
              type: 'error',
              badge: 'BLOCKED URL',
              message: `Blocked navigation to restricted URL: ${targetUrl}`
            });
            await this.emitState();
            continue;
          }
          let navHost = '';
          try {
            navHost = new URL(targetUrl).hostname.replace(/^www\./i, '');
          } catch {
            navHost = '';
          }
          worker.currentAction = navHost ? `Opening ${truncateLabel(navHost, 20)}...` : 'Opening site...';
          await this.sendCursorMove(tabId, {
            ...agentMeta,
            actionLabel: 'Opening site...',
            ripple: false
          });
          this._addTimelineEntry({
            source: worker.workerId,
            type: 'action',
            badge: 'NAVIGATE',
            message: `Navigate to ${targetUrl}`
          });
          await this.chromeApi.tabs.update(tabId, { url: targetUrl });
          await this.waitForTabComplete(tabId, this.tabLoadTimeoutMs, signal);
          await this.waitForDomSettle(tabId, signal);
          worker.url = targetUrl;
          lastExtractedText = '';
          history.push({ step, action: 'navigate', url: targetUrl });
        } else if (action === 'wait') {
          const waitMs = Math.min(5000, Math.max(50, Number(decision.ms) || 1000));
          worker.currentAction = 'Waiting...';
          await this.sendCursorMove(tabId, {
            ...agentMeta,
            actionLabel: 'Waiting...',
            ripple: false
          });
          this._addTimelineEntry({
            source: worker.workerId,
            type: 'action',
            badge: 'WAIT',
            message: `Wait ${waitMs}ms`
          });
          await this.sleepFn(waitMs, signal);
          history.push({ step, action: 'wait', ms: waitMs });
        }

        await this.emitState();
      }

      if (isCurrentRun() && worker.status === 'running') {
        worker.status = 'completed';
        worker.currentAction = 'Max steps reached';
        worker.resultSummary = `Reached max step limit (${worker.maxSteps}) at ${worker.url}.`;
        this._addTimelineEntry({
          source: worker.workerId,
          type: 'result',
          badge: 'MAX STEPS',
          message: worker.resultSummary
        });
      }
    } catch (err) {
      if (!isCurrentRun()) {
        return;
      }
      if (signal.aborted || err?.name === 'AbortError') {
        worker.status = 'aborted';
        worker.currentAction = 'Stopped';
      } else {
        worker.status = 'error';
        worker.lastError = err?.message || 'Worker execution error';
        worker.currentAction = 'Error';
        this._addTimelineEntry({
          source: worker.workerId,
          type: 'error',
          badge: 'ERROR',
          message: worker.lastError
        });
      }
    } finally {
      const finalTabId = worker.tabId ?? lastKnownTabId;
      if (finalTabId != null) {
        await this.cdpDriver.detach(finalTabId).catch(() => {});
        await this.sendTaskEnd(finalTabId, { agentId: agentMeta.agentId, fadeOut: true });
        await this.clearOverlay(finalTabId, { fadeOut: true });
      }
      if (isCurrentRun()) {
        await this.emitState();
      }
    }
  }

  async _prepareRun(payload = {}) {
    const goal = String(payload.goal || '').trim();
    if (!goal) {
      return { ok: false, error: 'Please enter a goal for Kursor before launching.' };
    }

    if (this._activeRunPromise) {
      await this.stopAll();
    }

    const useCurrentTab = Boolean(payload.useCurrentTab);
    const tabOverride = payload.maxParallelTabs ?? payload.maxWorkers;
    const { keys, config } = await this._loadKeysAndConfig({
      ...(payload.config || {}),
      ...(tabOverride != null ? { maxWorkers: tabOverride, maxParallelTabs: tabOverride } : {}),
      ...(payload.multiModelRotation !== undefined ? { multiModelRotation: payload.multiModelRotation } : {}),
      ...(payload.autoCloseAgentTabs !== undefined ? { autoCloseAgentTabs: payload.autoCloseAgentTabs } : {})
    });

    const hasAnyKey = SUPPORTED_PROVIDERS.some((p) => hasActiveKey(keys, p));
    if (!hasAnyKey) {
      return {
        ok: false,
        error: 'No API keys configured. Open the Vault drawer and add at least one provider key.'
      };
    }

    if (!config.autoFailover && !hasActiveKey(keys, config.commanderProvider)) {
      return {
        ok: false,
        error: `No API key configured for Commander provider "${config.commanderProvider}" and Auto-Failover is disabled.`
      };
    }

    const runId = makeEventId('run');
    this._activeRunId = runId;
    this._activeUserTabId = null;
    this.abortController = new AbortController();
    this.isPaused = false;
    this._pausePromise = null;
    this._resumeResolve = null;
    this._commanderTabIds.clear();
    this.ownedTabIds.clear();
    this._kursorGroupId = null;
    this.useCurrentTab = useCurrentTab;
    this._currentKeys = keys;
    this._currentConfig = config;

    this.state = {
      ...createDefaultState(),
      runId,
      status: 'planning',
      goal,
      useCurrentTab,
      startedAt: Date.now()
    };

    await this._startKeepaliveAlarm();

    this._addTimelineEntry({
      source: 'Commander',
      type: 'plan',
      badge: 'PLANNING',
      message: `Planning Kursor execution for: "${goal.slice(0, 120)}"`
    });
    await this.emitState();

    return { ok: true, runId, goal, keys, config, useCurrentTab };
  }

  async _finalizeRun(runId, signal) {
    const isCurrentRun = () => this.state.runId === runId && this._activeRunId === runId;
    if (!isCurrentRun()) {
      return { ok: false, error: 'Superseded by newer run', runId, state: this.getState() };
    }

    const activeConfig = this._currentConfig || {};

    if (signal.aborted || this.state.status === 'stopped') {
      this.state.status = 'stopped';
      this.state.finishedAt = this.state.finishedAt || Date.now();
      await this.emitState();
      if (activeConfig.autoCloseAgentTabs !== false && !this.useCurrentTab) {
        await this._autoCloseOwnedTabs({ reason: 'stopped', runId });
      }
      return { ok: true, runId, state: this.getState() };
    }

    const completedWorkers = this.state.workers.filter((w) => w.status === 'completed' && w.resultSummary);
    const erroredWorkers = this.state.workers.filter((w) => w.status === 'error');

    if (completedWorkers.length > 0) {
      this.state.finalAnswer = completedWorkers.length === 1
        ? completedWorkers[0].resultSummary
        : synthesizeWorkerOutputs(completedWorkers, erroredWorkers, this.state.commanderPlan);
      this.state.status = 'completed';
    } else if (erroredWorkers.length > 0) {
      this.state.error = erroredWorkers.map((w) => `${w.workerId}: ${w.lastError || 'Failed'}`).join('; ');
      this.state.status = 'error';
    } else {
      this.state.status = 'completed';
      this.state.finalAnswer = this.state.commanderPlan?.summary || 'Kursor finished.';
    }

    this.state.finishedAt = Date.now();
    await this.emitState();

    if (activeConfig.autoCloseAgentTabs !== false && !this.useCurrentTab) {
      await this._autoCloseOwnedTabs({ reason: this.state.status, runId });
    }

    return { ok: true, runId, state: this.getState() };
  }

  async _resumeWorkersRun(workersToRun, config, keys, signal, runId) {
    const isCurrentRun = () => this.state.runId === runId && this._activeRunId === runId;
    try {
      await Promise.allSettled(
        workersToRun.map((worker) => {
          const idx = Math.max(0, this.state.workers.indexOf(worker));
          return this._runWorkerLoop(worker, config, keys, signal, runId, idx);
        })
      );
      return await this._finalizeRun(runId, signal);
    } catch (err) {
      if (!isCurrentRun()) {
        return { ok: false, error: 'Superseded by newer run', runId, state: this.getState() };
      }
      if (signal.aborted || err?.name === 'AbortError') {
        this.state.status = 'stopped';
      } else {
        this.state.status = 'error';
        this.state.error = err?.message || 'Kursor execution failed';
      }
      this.state.finishedAt = Date.now();
      await this.emitState();
      return { ok: this.state.status !== 'error', error: this.state.error, runId, state: this.getState() };
    } finally {
      if (isCurrentRun()) {
        await this._clearAllActiveOverlays({ fadeOut: true });
        await this._stopKeepaliveAlarm();
      }
      if (this._activeRunId === runId) {
        this._activeRunPromise = null;
        this._activeRunId = null;
      }
    }
  }

  async _executeRun(prep) {
    const { runId, goal, keys, config, useCurrentTab } = prep;
    const signal = this.abortController.signal;
    const isCurrentRun = () => this.state.runId === runId && this._activeRunId === runId;

    try {
      let activeTab = null;
      if (useCurrentTab) {
        try {
          const activeTabs = await this.chromeApi?.tabs?.query?.({ active: true, currentWindow: true });
          activeTab = Array.isArray(activeTabs) ? activeTabs[0] : null;
        } catch {
          activeTab = null;
        }
      }
      const activeTabUrl = useCurrentTab ? (activeTab?.url || '') : '';
      const commanderMeta = getAgentCursorMeta('commander');
      if (useCurrentTab && activeTab?.id != null) {
        this._activeUserTabId = activeTab.id;
        await this.registerOwnedTab(activeTab.id);
        if (isEligibleUrl(activeTabUrl)) {
          this._commanderTabIds.add(activeTab.id);
          await this.sendTaskStart(activeTab.id, {
            ...commanderMeta,
            actionLabel: 'Commander • Planning'
          });
        }
      }

      const commanderPrompt = this._buildCommanderPrompts(goal, config.maxWorkers, activeTabUrl, useCurrentTab);
      const commanderRes = await this.callModelFn({
        provider: config.commanderProvider,
        model: config.commanderModel,
        messages: commanderPrompt.messages,
        systemPrompt: commanderPrompt.systemPrompt,
        jsonMode: true,
        needsVision: false,
        keys,
        autoFailover: config.autoFailover,
        signal,
        rateLimiter: this.rateLimiter,
        sleepFn: this.sleepFn,
        ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}),
        onEvent: (ev) => this._handleRouterEvent('Commander', ev, runId)
      });

      if (signal.aborted || !isCurrentRun()) {
        return { ok: true, runId, state: this.getState() };
      }

      const rawPlan = commanderRes.parsed && typeof commanderRes.parsed === 'object' ? commanderRes.parsed : {};
      let rawSubtasks = Array.isArray(rawPlan.subtasks) ? rawPlan.subtasks.slice(0, config.maxWorkers) : [];
      if (!useCurrentTab && config.maxWorkers > 1 && rawSubtasks.length <= 1) {
        const fallbackSubtasks = this._splitGoalFallback(goal, config.maxWorkers, activeTabUrl);
        if (Array.isArray(fallbackSubtasks) && fallbackSubtasks.length > 1) {
          rawSubtasks = fallbackSubtasks.slice(0, config.maxWorkers);
        }
      }
      const subtasks = (rawSubtasks.length > 0
        ? rawSubtasks
        : [{ workerId: 'worker-1', objective: goal, startUrl: activeTabUrl }]
      ).map((st, idx) => ({
        workerId: String(st?.workerId || `worker-${idx + 1}`),
        objective: String(st?.objective || goal),
        startUrl: sanitizeStartUrl(st?.startUrl || st?.url, activeTabUrl)
      }));

      this.state.commanderPlan = {
        summary: String(rawPlan.summary || `Executing ${subtasks.length} subtask(s)`),
        subtasks,
        providerUsed: commanderRes.providerUsed,
        modelUsed: commanderRes.modelUsed
      };
      this.state.status = 'running';

      this._addTimelineEntry({
        source: 'Commander',
        type: 'plan',
        badge: `${subtasks.length} WORKER${subtasks.length > 1 ? 'S' : ''}`,
        message: this.state.commanderPlan.summary
      });

      const modelAssignments = assignWorkerModels(
        subtasks.length,
        keys,
        config.multiModelRotation !== false,
        { provider: config.workerProvider, model: config.workerModel },
        { subtasks }
      );

      this.state.workers = subtasks.map((st, idx) => {
        const agentMeta = getAgentCursorMeta(st.workerId, idx);
        const assignment = modelAssignments[idx] || {};
        const assignedProvider = assignment.provider || config.workerProvider || null;
        const assignedModel = assignment.model || config.workerModel || null;
        return {
          workerId: st.workerId,
          label: agentMeta.agentLabel,
          color: agentMeta.color,
          tabId: null,
          title: st.startUrl,
          favIconUrl: '',
          url: st.startUrl,
          objective: st.objective,
          currentAction: 'Opening tab',
          step: 0,
          stepCount: 0,
          maxSteps: config.maxStepsPerWorker,
          status: 'pending',
          model: assignedModel || '',
          assignedProvider,
          assignedModel,
          providerUsed: null,
          modelUsed: null,
          lastError: null,
          resultSummary: null
        };
      });
      await this.emitState();

      // 1. Spawn ALL worker tabs upfront in parallel (or reuse activeTab ONLY for worker-1 when useCurrentTab is true)
      const createdBackgroundTabIds = [];
      await Promise.all(
        this.state.workers.map(async (worker, idx) => {
          if (signal.aborted || !isCurrentRun()) return;
          const useActiveForWorker1 = Boolean(useCurrentTab && idx === 0 && activeTab?.id != null);

          let tab;
          if (useActiveForWorker1) {
            tab = activeTab;
            this._activeUserTabId = tab.id;
            await this.registerOwnedTab(tab.id);
            if (tab.url !== worker.url && isEligibleUrl(worker.url)) {
              tab = await this.chromeApi.tabs.update(tab.id, { url: worker.url });
            }
          } else {
            tab = await this.chromeApi.tabs.create({
              url: worker.url || 'about:blank',
              active: false
            });
            await this.registerOwnedTab(tab?.id);
            if (tab?.id != null) {
              createdBackgroundTabIds.push(tab.id);
            }
          }

          worker.tabId = tab?.id ?? null;
          worker.title = tab?.title || worker.url;
          worker.favIconUrl = tab?.favIconUrl || '';
          worker.url = tab?.url || worker.url;
        })
      );

      // 2. Group all created background tabs together into the single green "Kursor Agents" group
      if (createdBackgroundTabIds.length > 0 && !signal.aborted && isCurrentRun()) {
        await this._groupOwnedTabs(createdBackgroundTabIds);
      }

      // 3. Wait for all tabs to finish loading in parallel
      await Promise.allSettled(
        this.state.workers.map(async (worker) => {
          if (signal.aborted || !isCurrentRun() || worker.tabId == null) return;
          const loadedTab = await this.waitForTabComplete(worker.tabId, this.tabLoadTimeoutMs, signal);
          if (loadedTab) {
            worker.title = loadedTab.title || worker.title;
            worker.favIconUrl = loadedTab.favIconUrl || worker.favIconUrl;
            worker.url = loadedTab.url || worker.url;
          }
        })
      );

      if (signal.aborted || !isCurrentRun()) {
        return { ok: true, runId, state: this.getState() };
      }

      // 4. Inject content.js into all owned tabs in parallel
      await Promise.allSettled(
        this.state.workers.map((w) =>
          w.tabId != null ? this.ensureContentScript(w.tabId) : Promise.resolve()
        )
      );

      if (signal.aborted || !isCurrentRun()) {
        return { ok: true, runId, state: this.getState() };
      }

      await this.emitState();

      // 5. Run all worker loops simultaneously
      await Promise.allSettled(
        this.state.workers.map((worker, idx) =>
          this._runWorkerLoop(worker, config, keys, signal, runId, idx)
        )
      );

      return await this._finalizeRun(runId, signal);
    } catch (err) {
      if (!isCurrentRun()) {
        return { ok: false, error: 'Superseded by newer run', runId, state: this.getState() };
      }
      if (signal.aborted || err?.name === 'AbortError') {
        this.state.status = 'stopped';
      } else {
        this.state.status = 'error';
        this.state.error = err?.message || 'Kursor execution failed';
        this._addTimelineEntry({
          source: 'Commander',
          type: 'error',
          badge: 'ERROR',
          message: this.state.error
        });
      }
      this.state.finishedAt = Date.now();
      await this.emitState();
      if (config?.autoCloseAgentTabs !== false && !useCurrentTab) {
        await this._autoCloseOwnedTabs({ reason: this.state.status, runId });
      }
      return { ok: this.state.status !== 'error', error: this.state.error, runId, state: this.getState() };
    } finally {
      if (isCurrentRun()) {
        await this._clearAllActiveOverlays({ fadeOut: true });
        await this._stopKeepaliveAlarm();
      }
      if (this._activeRunId === runId) {
        this._activeRunPromise = null;
        this._activeRunId = null;
      }
    }
  }

  async startSwarm(goalOrPayload = {}, options = {}) {
    const payload = normalizeStartPayload(goalOrPayload, options);
    const prep = await this._prepareRun(payload);
    if (!prep.ok) {
      return { ok: false, error: prep.error, state: this.getState() };
    }
    const runPromise = this._executeRun(prep);
    this._activeRunPromise = runPromise;
    return runPromise;
  }

  async startSwarmBackground(goalOrPayload = {}, options = {}) {
    const payload = normalizeStartPayload(goalOrPayload, options);
    const prep = await this._prepareRun(payload);
    if (!prep.ok) {
      return { ok: false, error: prep.error };
    }
    const runPromise = this._executeRun(prep).catch(() => {});
    this._activeRunPromise = runPromise;
    return { ok: true, runId: prep.runId, state: this.getState() };
  }
}

export function setupChromeListeners() {
  if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) {
    return null;
  }

  const orchestrator = new SwarmOrchestrator({ chromeApi: chrome });

  const initExtensionBehavior = async () => {
    try {
      await chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true });
    } catch {
      // Ignore if sidePanel API is unavailable
    }
    await orchestrator.cdpDriver.detachAll().catch(() => {});
    await orchestrator.hydrateSnapshot().catch(() => {});
  };

  if (typeof chrome.runtime.onInstalled?.addListener === 'function') {
    chrome.runtime.onInstalled.addListener(() => {
      initExtensionBehavior();
    });
  }

  if (typeof chrome.runtime.onStartup?.addListener === 'function') {
    chrome.runtime.onStartup.addListener(() => {
      initExtensionBehavior();
    });
  }

  if (typeof chrome.alarms?.onAlarm?.addListener === 'function') {
    chrome.alarms.onAlarm.addListener((alarm) => {
      if (alarm?.name === KEEPALIVE_ALARM_NAME) {
        orchestrator.hydrateSnapshot().catch(() => {});
      }
    });
  }

  if (typeof chrome.runtime.onConnect?.addListener === 'function') {
    chrome.runtime.onConnect.addListener((port) => {
      if (port?.name !== 'swarm-sidepanel') return;
      orchestrator.hydrateSnapshot().then(() => {
        orchestrator.attachPort(port);
      });
      if (typeof port.onDisconnect?.addListener === 'function') {
        port.onDisconnect.addListener(() => {
          orchestrator.detachPort(port);
        });
      }
    });
  }

  if (typeof chrome.tabs?.onRemoved?.addListener === 'function') {
    chrome.tabs.onRemoved.addListener((tabId) => {
      orchestrator.handleTabRemoved(tabId);
    });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const handle = async () => {
      const type = message?.type;
      switch (type) {
        case 'GET_SWARM_STATE': {
          const state = await orchestrator.hydrateSnapshot();
          return { ok: true, state };
        }
        case 'PING_KEYS':
        case 'TEST_KEYS': {
          return orchestrator.testKeys(message?.keys);
        }
        case 'START_SWARM': {
          const payload =
            message?.payload && typeof message.payload === 'object'
              ? { ...message, ...message.payload }
              : { ...(message || {}) };
          delete payload.type;
          delete payload.payload;
          return orchestrator.startSwarmBackground(payload);
        }
        case 'PAUSE_SWARM': {
          return orchestrator.pauseSwarm();
        }
        case 'RESUME_SWARM':
        case 'CONTINUE_SWARM': {
          return orchestrator.resumeSwarm(message?.config || message?.payload?.config);
        }
        case 'STOP_ALL':
        case 'STOP_SWARM': {
          return orchestrator.stopAll();
        }
        case 'CLOSE_AGENT_TABS': {
          return orchestrator.closeAgentTabs();
        }
        case 'CLEAR_TIMELINE': {
          return orchestrator.clearTimeline();
        }
        default:
          return { ok: false, error: `Unknown message type: ${type}` };
      }
    };

    handle()
      .then((result) => sendResponse(result))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Internal error' }));

    return true;
  });

  // Safe initial sidePanel configuration on SW evaluation
  try {
    chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true })?.catch?.(() => {});
  } catch {
    // Ignore
  }

  return orchestrator;
}

export const defaultOrchestrator = setupChromeListeners();
