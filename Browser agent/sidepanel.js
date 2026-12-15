import { PRESET_MODELS, DEFAULT_ROUTING_CONFIG } from './lib/api-router.js';

const STORAGE_KEYS = {
  API_KEYS: 'swarm_api_keys',
  ROUTING_CONFIG: 'swarm_routing_config',
  SKILLS: 'swarm_skills',
  KEY_HEALTH: 'swarm_key_health'
};

const PROVIDERS = ['gemini', 'nvidia', 'openrouter', 'groq', 'mistral', 'zai', 'cloudflare'];
const SINGLE_KEY_PROVIDERS = ['gemini', 'nvidia', 'openrouter', 'groq', 'mistral', 'zai'];

const PROVIDER_LABELS = {
  gemini: 'Google AI Studio',
  nvidia: 'NVIDIA NIM',
  openrouter: 'OpenRouter',
  groq: 'Groq',
  mistral: 'Mistral',
  zai: 'Z.ai (GLM Flash)',
  cloudflare: 'Cloudflare Workers AI'
};

const DEFAULT_API_KEYS = {
  gemini: '',
  nvidia: '',
  openrouter: '',
  groq: '',
  mistral: '',
  zai: '',
  cloudflareAccountId: '',
  cloudflareApiToken: ''
};

function clampParallelTabs(value, fallback = 3) {
  const defaultVal = Math.min(5, Math.max(1, Math.round(Number(fallback)) || 3));
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return defaultVal;
  }
  return Math.min(5, Math.max(1, Math.round(parsed)));
}

function normalizeApiKeys(raw) {
  const normalized = { ...DEFAULT_API_KEYS };
  if (!raw || typeof raw !== 'object') return normalized;
  for (const provider of SINGLE_KEY_PROVIDERS) {
    const aliasKey = `${provider}ApiKey`;
    const val = raw[provider] ?? raw[aliasKey] ?? '';
    normalized[provider] = typeof val === 'string' ? val.trim() : String(val || '').trim();
  }

  let cfAccountId = raw.cloudflareAccountId ?? raw.cloudflare_account_id ?? '';
  let cfApiToken = raw.cloudflareApiToken ?? raw.cloudflare_api_token ?? '';
  if (raw.cloudflare && typeof raw.cloudflare === 'object') {
    cfAccountId = cfAccountId || raw.cloudflare.accountId || raw.cloudflare.cloudflareAccountId || '';
    cfApiToken = cfApiToken || raw.cloudflare.apiToken || raw.cloudflare.token || raw.cloudflare.cloudflareApiToken || '';
  } else if (typeof raw.cloudflare === 'string' && raw.cloudflare.includes(':')) {
    const idx = raw.cloudflare.indexOf(':');
    cfAccountId = cfAccountId || raw.cloudflare.slice(0, idx);
    cfApiToken = cfApiToken || raw.cloudflare.slice(idx + 1);
  }
  normalized.cloudflareAccountId = typeof cfAccountId === 'string' ? cfAccountId.trim() : String(cfAccountId || '').trim();
  normalized.cloudflareApiToken = typeof cfApiToken === 'string' ? cfApiToken.trim() : String(cfApiToken || '').trim();
  return normalized;
}

function isProviderConfigured(keys, provider) {
  if (!keys || typeof keys !== 'object') return false;
  if (provider === 'cloudflare') {
    const acct = String(keys.cloudflareAccountId ?? keys.cloudflare_account_id ?? keys.cloudflare?.accountId ?? '').trim();
    const token = String(keys.cloudflareApiToken ?? keys.cloudflare_api_token ?? keys.cloudflare?.apiToken ?? '').trim();
    if (acct && token) return true;
    if (typeof keys.cloudflare === 'string' && keys.cloudflare.includes(':')) {
      const idx = keys.cloudflare.indexOf(':');
      return Boolean(keys.cloudflare.slice(0, idx).trim() && keys.cloudflare.slice(idx + 1).trim());
    }
    return false;
  }
  const val = keys[provider] ?? keys[`${provider}ApiKey`] ?? '';
  return String(val || '').trim().length > 0;
}

const DEFAULT_SKILLS = [
  {
    id: 'skill-research-compare',
    name: 'Cross-Site Research',
    goal: 'Search Wikipedia and Hacker News in parallel tabs for WebGPU adoption trends and summarize key findings.',
    maxWorkers: 2,
    createdAt: 1733900000000
  },
  {
    id: 'skill-repo-audit',
    name: 'Docs & Release Check',
    goal: 'Open the official Chrome Extensions Side Panel documentation and extract key Manifest V3 requirements.',
    maxWorkers: 1,
    createdAt: 1733900001000
  }
];

const FALLBACK_FAVICON_URI =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none">' +
      '<rect width="16" height="16" rx="3" fill="#F3F1EC"/>' +
      '<circle cx="8" cy="8" r="5" stroke="#64748B" stroke-width="1.2"/>' +
      '<path d="M3 8h10M8 3a7 7 0 0 1 0 10M8 3a7 7 0 0 0 0 10" stroke="#64748B" stroke-width="1.1"/>' +
      '</svg>'
  );

const QUESTION_STARTER_RE =
  /^(who|what|where|when|why|how|can|could|would|should|is|are|am|was|were|do|does|did|will|won't|have|has|had|which|whose|whom)\b/i;

const QUESTION_TAG_RE =
  /\b(right|or not|isn't it|aren't they|don't you|can you|could you|would you)\s*$/i;

const SPOKEN_TLD_RE =
  /\b([a-z0-9-]+(?:\s+dot\s+[a-z0-9-]+)*)\s+dot\s+(com|org|net|io|dev|ai|edu|gov|co|uk|app|xyz|me|info|us|ca|de)\b/gi;

const URL_OR_DOMAIN_RE =
  /(https?:\/\/[^\s,!?]*[^\s.,!?]|\b(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|dev|ai|edu|gov|co|uk|app|xyz|me|info|us|ca|de)(?:\/[^\s,!?]*[^\s.,!?])?)/gi;

export function countConfiguredKeys(keys) {
  if (!keys || typeof keys !== 'object') return 0;
  return PROVIDERS.reduce((acc, p) => acc + (isProviderConfigured(keys, p) ? 1 : 0), 0);
}

export function hasConfiguredApiKey(keys) {
  return countConfiguredKeys(keys) > 0;
}

export function isMicNotAllowedError(errOrCode) {
  if (!errOrCode) return false;
  if (typeof errOrCode === 'string') {
    const normalized = errOrCode.trim().toLowerCase();
    return normalized === 'not-allowed' || normalized === 'notallowederror';
  }
  const candidates = [errOrCode.name, errOrCode.error, errOrCode.code]
    .filter((val) => typeof val === 'string')
    .map((val) => val.trim().toLowerCase());
  if (candidates.some((val) => val === 'not-allowed' || val === 'notallowederror')) {
    return true;
  }
  const message = typeof errOrCode.message === 'string' ? errOrCode.message.toLowerCase() : '';
  return message.includes('notallowederror') || message.includes('not-allowed');
}

export function formatVoiceTranscript(rawText) {
  if (typeof rawText !== 'string') return '';
  const trimmed = rawText.trim();
  if (!trimmed) return '';

  let text = trimmed;

  // Normalize spoken URLs & protocols before stripping fillers or capitalizing
  text = text.replace(/\bhttps\s+colon\s+slash\s+slash\s*/gi, 'https://');
  text = text.replace(/\bhttp\s+colon\s+slash\s+slash\s*/gi, 'http://');
  text = text.replace(/\b(?:w\s+w\s+w|www)\s+dot\s+/gi, 'www.');

  text = text.replace(SPOKEN_TLD_RE, (_, host, tld) => {
    const cleanHost = host.toLowerCase().replace(/\s+dot\s+/g, '.');
    return `${cleanHost}.${tld.toLowerCase()}`;
  });

  text = text.replace(/\b(https?:\/\/)\s+/gi, '$1');
  let prevUrlPass;
  do {
    prevUrlPass = text;
    text = text.replace(
      /\b((?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/[a-z0-9._~:/?#@!$&'()*+,;=-]*)?)\s+slash\s+([a-z0-9._~:/?#@!$&'()*+,;=-]+)/gi,
      '$1/$2'
    );
  } while (text !== prevUrlPass);

  // Protect URLs and domains from punctuation/capitalization transformations
  const urlTokens = [];
  text = text.replace(URL_OR_DOMAIN_RE, (match) => {
    const token = `__URL_${urlTokens.length}__`;
    urlTokens.push(match);
    return token;
  });

  // Strip filler stutters (um, uh, er, ah, hmm) and conversational filler "like"
  text = text.replace(/,?\s*\b(?:um+|uh+|er+|ah+|hmm+)\b[,.]?/gi, ' ');
  text = text.replace(/,\s*like,\s*/gi, ', ');
  text = text.replace(/^\s*like,?\s+/i, '');
  text = text.replace(
    /(?<!\b(?:would|could|should|looks?|sounds?|seems?|feels?|something|anything|nothing|everything|just|more|much|very|not|don't|didn't|doesn't|to|be|is|are|was|were)\s+)(?<!(?:'d|'ll|'ve)\s+)\blike\b,?(?=\s+(?:um+|uh+|er+|ah+|go|open|search|find|click|the|a|an|to|check|compare|summarize|navigate|look|get)\b)/gi,
    ''
  );

  // Collapse whitespace and clean orphaned punctuation
  text = text
    .replace(/\s+/g, ' ')
    .replace(/^[,;\s]+/, '')
    .replace(/\s*,\s*,+/g, ', ')
    .replace(/\s+([,.;?!])/g, '$1')
    .trim();

  if (!text) return '';

  // Insert natural commas after introductory words and before coordinating conjunctions
  text = text.replace(
    /(^|[.?!]\s+)(first|second|third|next|then|finally|however|meanwhile|otherwise)\s+(?![,.;?!])/gi,
    '$1$2, '
  );
  text = text.replace(
    /(\b[\w'’-]+(?:\s+[\w'’-]+){2,})(?<!,)\s+\b(but|so|yet)\b(?=\s+[\w'’_-]+)/gi,
    '$1, $2'
  );
  text = text.replace(
    /(\b[\w'’-]+(?:\s+[\w'’-]+)+)(?<!,)\s+\b(and\s+then)\b(?=\s+[\w'’_-]+)/gi,
    '$1, $2'
  );

  // Fix standalone "I" and sentence capitalization
  text = text.replace(/\bi(?=('m|'ve|'ll|'d)\b|\b)/g, 'I');
  text = text.replace(/^([a-z])/, (_, ch) => ch.toUpperCase());
  text = text.replace(/([.?!]\s+)([a-z])/g, (_, prefix, ch) => prefix + ch.toUpperCase());

  // Add terminal punctuation (? for questions, . otherwise) if missing
  if (!/[.?!]$/.test(text)) {
    const segments = text.split(/[.?!]\s+/);
    const lastSentence = (segments[segments.length - 1] || text).trim();
    const isQuestion = QUESTION_STARTER_RE.test(lastSentence) || QUESTION_TAG_RE.test(lastSentence);
    text += isQuestion ? '?' : '.';
  }

  // Restore protected URLs and domains
  text = text.replace(/__URL_(\d+)__/g, (_, index) => urlTokens[Number(index)] || '');

  return text.trim();
}

const initialTabs = clampParallelTabs(DEFAULT_ROUTING_CONFIG.maxParallelTabs ?? 3, 3);

const state = {
  apiKeys: { ...DEFAULT_API_KEYS },
  routingConfig: {
    multiModelRotation: true,
    autoCloseAgentTabs: true,
    ...DEFAULT_ROUTING_CONFIG,
    maxWorkers: initialTabs,
    maxParallelTabs: initialTabs
  },
  skills: [],
  keyHealth: {},
  swarmSnapshot: {
    runId: null,
    status: 'idle',
    goal: '',
    startedAt: null,
    finishedAt: null,
    commanderPlan: null,
    workers: [],
    timeline: [],
    rateLimitEvents: [],
    finalAnswer: null,
    error: null
  },
  isListening: false,
  isStartingMic: false,
  recognition: null,
  goalBaseText: '',
  voiceCapturedGoal: false,
  userStoppedMic: false,
  useCurrentTab: false,
  port: null,
  reconnectTimer: null,
  keySaveTimer: null
};

let dom = null;

function collectDom() {
  return {
    uiBanner: document.getElementById('ui-banner'),
    uiBannerText: document.getElementById('ui-banner-text'),
    uiBannerClose: document.getElementById('ui-banner-close'),
    micSetupCard: document.getElementById('mic-setup-card'),
    micSetupStatus: document.getElementById('mic-setup-status'),
    enableMicBtn: document.getElementById('enable-mic-btn'),
    onboardingView: document.getElementById('onboarding-view'),
    onboardingForm: document.getElementById('onboarding-form'),
    onboardingError: document.getElementById('onboarding-error'),
    onboardingSaveBtn: document.getElementById('onboarding-save-btn'),
    onboardKeyInputs: {
      gemini: document.getElementById('onboard-key-gemini'),
      nvidia: document.getElementById('onboard-key-nvidia'),
      openrouter: document.getElementById('onboard-key-openrouter'),
      groq: document.getElementById('onboard-key-groq'),
      mistral: document.getElementById('onboard-key-mistral'),
      zai: document.getElementById('onboard-key-zai')
    },
    workspaceShell: document.getElementById('workspace-shell'),
    globalStatusPill: document.getElementById('global-status-pill'),
    globalStatusText: document.getElementById('global-status-text'),
    closeAgentTabsBtn: document.getElementById('close-agent-tabs-btn'),
    settingsToggleBtn: document.getElementById('settings-toggle-btn'),
    settingsBackdrop: document.getElementById('settings-backdrop'),
    settingsDrawer: document.getElementById('settings-drawer'),
    settingsCloseBtn: document.getElementById('settings-close-btn'),
    vaultKeyCount: document.getElementById('vault-key-count'),
    activeProvidersBadge: document.getElementById('active-providers-badge'),
    testKeysBtn: document.getElementById('test-keys-btn'),
    keyInputs: {
      gemini: document.getElementById('key-gemini'),
      nvidia: document.getElementById('key-nvidia'),
      openrouter: document.getElementById('key-openrouter'),
      groq: document.getElementById('key-groq'),
      mistral: document.getElementById('key-mistral'),
      zai: document.getElementById('key-zai'),
      cloudflareAccountId: document.getElementById('key-cloudflare-account'),
      cloudflareApiToken: document.getElementById('key-cloudflare-token')
    },
    healthPills: {
      gemini: document.getElementById('health-pill-gemini'),
      nvidia: document.getElementById('health-pill-nvidia'),
      openrouter: document.getElementById('health-pill-openrouter'),
      groq: document.getElementById('health-pill-groq'),
      mistral: document.getElementById('health-pill-mistral'),
      zai: document.getElementById('health-pill-zai'),
      cloudflare: document.getElementById('health-pill-cloudflare')
    },
    visibilityButtons: Array.from(document.querySelectorAll('.toggle-visibility-btn')),
    commanderModelSelect: document.getElementById('commander-model-select'),
    workerModelSelect: document.getElementById('worker-model-select'),
    maxWorkersSelect: document.getElementById('max-workers-select'),
    autoFailoverToggle: document.getElementById('auto-failover-toggle'),
    multiModelRotationToggle: document.getElementById('multi-model-rotation-toggle'),
    autoCloseTabsToggle: document.getElementById('auto-close-tabs-toggle'),
    chatWorkspace: document.getElementById('chat-workspace'),
    emptyWorkspaceHero: document.getElementById('empty-workspace-hero'),
    quickSkillsStrip: document.getElementById('quick-skills-strip'),
    chatStream: document.getElementById('chat-stream'),
    userGoalBubble: document.getElementById('user-goal-bubble'),
    userGoalMeta: document.getElementById('user-goal-meta'),
    userGoalText: document.getElementById('user-goal-text'),
    topologySummaryBadge: document.getElementById('topology-summary-badge'),
    commanderPulse: document.getElementById('commander-pulse'),
    commanderModelBadge: document.getElementById('commander-model-badge'),
    commanderStatusText: document.getElementById('commander-status-text'),
    workersList: document.getElementById('workers-list'),
    timelineToggleBtn: document.getElementById('timeline-toggle-btn'),
    timelineCount: document.getElementById('timeline-count'),
    clearTimelineBtn: document.getElementById('clear-timeline-btn'),
    timelineBody: document.getElementById('timeline-body'),
    timelineList: document.getElementById('timeline-list'),
    askUserCard: document.getElementById('ask-user-card'),
    askUserSource: document.getElementById('ask-user-source'),
    askUserMessage: document.getElementById('ask-user-message'),
    askUserResumeBtn: document.getElementById('ask-user-resume-btn'),
    askUserStopBtn: document.getElementById('ask-user-stop-btn'),
    finalAnswerCard: document.getElementById('final-answer-card'),
    finalAnswerTitle: document.getElementById('final-answer-title'),
    finalAnswerBadge: document.getElementById('final-answer-badge'),
    copyAnswerBtn: document.getElementById('copy-answer-btn'),
    finalAnswerBody: document.getElementById('final-answer-body'),
    goalInput: document.getElementById('goal-input'),
    useCurrentTabChip: document.getElementById('use-current-tab-chip'),
    micBtn: document.getElementById('mic-btn'),
    micStatusHint: document.getElementById('mic-status-hint'),
    activeRunControls: document.getElementById('active-run-controls'),
    launchBtn: document.getElementById('launch-btn'),
    pauseResumeBtn: document.getElementById('pause-resume-btn'),
    pauseResumeLabel: document.getElementById('pause-resume-label'),
    stopAllBtn: document.getElementById('stop-all-btn'),
    skillsCountBadge: document.getElementById('skills-count-badge'),
    saveSkillBtn: document.getElementById('save-skill-btn'),
    exportSkillsBtn: document.getElementById('export-skills-btn'),
    importSkillsBtn: document.getElementById('import-skills-btn'),
    importSkillsFile: document.getElementById('import-skills-file'),
    saveSkillPanel: document.getElementById('save-skill-panel'),
    saveSkillNameInput: document.getElementById('save-skill-name-input'),
    confirmSaveSkillBtn: document.getElementById('confirm-save-skill-btn'),
    cancelSaveSkillBtn: document.getElementById('cancel-save-skill-btn'),
    importSkillsPanel: document.getElementById('import-skills-panel'),
    chooseImportFileBtn: document.getElementById('choose-import-file-btn'),
    importSkillsTextarea: document.getElementById('import-skills-textarea'),
    confirmImportSkillsBtn: document.getElementById('confirm-import-skills-btn'),
    cancelImportSkillsBtn: document.getElementById('cancel-import-skills-btn'),
    skillsList: document.getElementById('skills-list')
  };
}

function createEl(tag, className, textContent) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (textContent !== undefined && textContent !== null) {
    el.textContent = String(textContent);
  }
  return el;
}

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function createSvgIcon(pathMarkup, className = 'icon-xs', viewBox = '0 0 24 24', fill = 'none') {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('fill', fill);
  if (fill === 'none') {
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
  }
  svg.setAttribute('aria-hidden', 'true');
  for (const item of pathMarkup) {
    const child = document.createElementNS(svgNS, item.tag);
    for (const [k, v] of Object.entries(item.attrs)) {
      child.setAttribute(k, String(v));
    }
    svg.appendChild(child);
  }
  return svg;
}

function storageGet(keys) {
  return new Promise((resolve) => {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      let settled = false;
      const done = (items) => {
        if (settled) return;
        settled = true;
        resolve(items || {});
      };
      try {
        const maybePromise = chrome.storage.local.get(keys, done);
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(done, () => done({}));
        }
      } catch {
        done({});
      }
      return;
    }
    const result = {};
    for (const key of keys) {
      try {
        const raw = localStorage.getItem(key);
        if (raw !== null) result[key] = JSON.parse(raw);
      } catch {
        // Ignore malformed localStorage entries
      }
    }
    resolve(result);
  });
}

function storageSet(items) {
  return new Promise((resolve) => {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      try {
        const maybePromise = chrome.storage.local.set(items, done);
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(done, done);
        }
      } catch {
        done();
      }
      return;
    }
    for (const [key, val] of Object.entries(items)) {
      try {
        localStorage.setItem(key, JSON.stringify(val));
      } catch {
        // Ignore storage quota errors in standalone fallback
      }
    }
    resolve();
  });
}

async function sendRuntimeMessage(message) {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
    return { ok: false, error: 'Chrome runtime messaging is unavailable.' };
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (response) => {
      if (settled) return;
      settled = true;
      resolve(response || { ok: false, error: 'Empty response from background service worker.' });
    };
    try {
      const maybePromise = chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          finish({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        finish(response);
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(
          (res) => finish(res),
          (err) => finish({ ok: false, error: err?.message || 'Runtime messaging failed.' })
        );
      }
    } catch (err) {
      finish({ ok: false, error: err?.message || 'Runtime messaging failed.' });
    }
  });
}

function showBanner(message, tone = 'warn') {
  if (!dom) return;
  dom.uiBanner.classList.remove('banner-error', 'banner-success');
  if (tone === 'error') dom.uiBanner.classList.add('banner-error');
  if (tone === 'success') dom.uiBanner.classList.add('banner-success');
  dom.uiBannerText.textContent = message;
  dom.uiBanner.hidden = false;
}

function hideBanner() {
  if (!dom) return;
  dom.uiBanner.hidden = true;
  dom.uiBannerText.textContent = '';
}

function autoResizeGoalInput() {
  if (!dom?.goalInput?.style) return;
  dom.goalInput.style.height = 'auto';
  const scrollH = Number(dom.goalInput.scrollHeight) || 24;
  dom.goalInput.style.height = `${Math.min(132, Math.max(24, scrollH))}px`;
}

/* ---------------- Onboarding & Settings Drawer ---------------- */

function syncSurfaceVisibility() {
  if (!dom) return;
  const configured = hasConfiguredApiKey(state.apiKeys);
  dom.onboardingView.hidden = configured;
  dom.workspaceShell.hidden = !configured;
  if (!configured) {
    dom.settingsBackdrop.hidden = true;
    dom.settingsDrawer.hidden = true;
    dom.settingsToggleBtn.setAttribute('aria-expanded', 'false');
  }
}

function openSettingsDrawer() {
  if (!dom) return;
  dom.settingsBackdrop.hidden = false;
  dom.settingsDrawer.hidden = false;
  dom.settingsToggleBtn.setAttribute('aria-expanded', 'true');
}

function closeSettingsDrawer() {
  if (!dom) return;
  dom.settingsBackdrop.hidden = true;
  dom.settingsDrawer.hidden = true;
  dom.settingsToggleBtn.setAttribute('aria-expanded', 'false');
  if (!hasConfiguredApiKey(state.apiKeys)) {
    dom.onboardingView.hidden = false;
    dom.workspaceShell.hidden = true;
  }
}

function bindOnboardingAndDrawerEvents() {
  dom.onboardingForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const candidateKeys = {
      ...DEFAULT_API_KEYS,
      gemini: dom.onboardKeyInputs.gemini?.value.trim() || '',
      nvidia: dom.onboardKeyInputs.nvidia?.value.trim() || '',
      openrouter: dom.onboardKeyInputs.openrouter?.value.trim() || '',
      groq: dom.onboardKeyInputs.groq?.value.trim() || '',
      mistral: dom.onboardKeyInputs.mistral?.value.trim() || '',
      zai: dom.onboardKeyInputs.zai?.value.trim() || ''
    };

    if (!hasConfiguredApiKey(candidateKeys)) {
      dom.onboardingError.textContent =
        'Enter at least one API key (Google AI Studio, NVIDIA NIM, OpenRouter, Groq, Mistral, Z.ai, or Cloudflare) to continue.';
      dom.onboardingError.hidden = false;
      dom.onboardKeyInputs.gemini?.focus();
      return;
    }

    dom.onboardingError.hidden = true;
    state.apiKeys = candidateKeys;
    state.routingConfig.autoFailover = true;

    for (const provider of SINGLE_KEY_PROVIDERS) {
      if (dom.keyInputs[provider]) {
        dom.keyInputs[provider].value = state.apiKeys[provider];
      }
    }
    updateVaultCounter();
    renderAllKeyHealth();
    syncRoutingControlsFromState();

    await persistApiKeysImmediate();
    await saveRoutingConfig();

    syncSurfaceVisibility();
    dom.goalInput.focus();
  });

  dom.settingsToggleBtn.addEventListener('click', () => {
    const isOpen = !dom.settingsDrawer.hidden;
    if (isOpen) {
      closeSettingsDrawer();
    } else {
      openSettingsDrawer();
    }
  });

  dom.settingsCloseBtn.addEventListener('click', closeSettingsDrawer);
  dom.settingsBackdrop.addEventListener('click', closeSettingsDrawer);

  document.addEventListener?.('keydown', (event) => {
    if (event.key === 'Escape' && dom && !dom.settingsDrawer.hidden) {
      closeSettingsDrawer();
    }
  });
}

/* ---------------- Vault & Keys ---------------- */

function updateVaultCounter() {
  const count = countConfiguredKeys(state.apiKeys);
  if (dom.vaultKeyCount) {
    dom.vaultKeyCount.textContent = `${count}/${PROVIDERS.length}`;
  }
  if (dom.activeProvidersBadge) {
    dom.activeProvidersBadge.textContent = `${count} Provider${count === 1 ? '' : 's'} Ready`;
  }
}

function renderKeyHealthPill(provider, result) {
  const pill = dom.healthPills[provider];
  if (!pill) return;

  pill.classList.remove('latency-idle', 'latency-ok', 'latency-error', 'latency-testing');
  const hasKey = isProviderConfigured(state.apiKeys, provider);

  if (!result) {
    pill.classList.add('latency-idle');
    if (!hasKey && provider === 'cloudflare') {
      const hasAcct = Boolean(state.apiKeys.cloudflareAccountId);
      const hasTok = Boolean(state.apiKeys.cloudflareApiToken);
      pill.textContent = hasAcct ? 'Needs Token' : (hasTok ? 'Needs ID' : 'Not set');
    } else {
      pill.textContent = hasKey ? 'Not tested' : 'Not set';
    }
    pill.title = '';
    return;
  }

  if (result.skipped || !hasKey) {
    pill.classList.add('latency-idle');
    pill.textContent = 'Not set';
    pill.title = '';
    return;
  }

  if (result.ok) {
    pill.classList.add('latency-ok');
    pill.textContent = typeof result.latencyMs === 'number' ? `${result.latencyMs}ms` : 'OK';
    pill.title = `Healthy (${pill.textContent})`;
    return;
  }

  pill.classList.add('latency-error');
  const statusLabel = result.status ? `HTTP ${result.status}` : 'Failed';
  pill.textContent =
    typeof result.latencyMs === 'number' ? `${statusLabel} (${result.latencyMs}ms)` : statusLabel;
  pill.title = result.error || statusLabel;
}

function renderAllKeyHealth() {
  for (const provider of PROVIDERS) {
    renderKeyHealthPill(provider, state.keyHealth[provider] || null);
  }
}

async function persistApiKeysImmediate() {
  if (state.keySaveTimer) {
    clearTimeout(state.keySaveTimer);
    state.keySaveTimer = null;
  }
  await storageSet({ [STORAGE_KEYS.API_KEYS]: { ...state.apiKeys } });
}

function scheduleApiKeysSave() {
  if (state.keySaveTimer) clearTimeout(state.keySaveTimer);
  state.keySaveTimer = setTimeout(() => {
    persistApiKeysImmediate();
  }, 180);
}

async function handleTestKeys() {
  await persistApiKeysImmediate();
  const count = countConfiguredKeys(state.apiKeys);
  if (count === 0) {
    showBanner('Enter at least one API key before running connectivity tests.', 'warn');
    return;
  }

  dom.testKeysBtn.disabled = true;
  for (const provider of PROVIDERS) {
    const pill = dom.healthPills[provider];
    if (!pill) continue;
    if (isProviderConfigured(state.apiKeys, provider)) {
      pill.classList.remove('latency-idle', 'latency-ok', 'latency-error');
      pill.classList.add('latency-testing');
      pill.textContent = 'Testing...';
    } else {
      renderKeyHealthPill(provider, { skipped: true });
    }
  }

  const res = await sendRuntimeMessage({
    type: 'PING_KEYS',
    keys: { ...state.apiKeys }
  });

  dom.testKeysBtn.disabled = false;

  if (!res?.ok || !res.results) {
    for (const provider of PROVIDERS) {
      if (isProviderConfigured(state.apiKeys, provider)) {
        renderKeyHealthPill(provider, { ok: false, status: null, error: res?.error || 'Ping failed' });
      }
    }
    showBanner(res?.error || 'Failed to test provider keys.', 'error');
    return;
  }

  const now = Date.now();
  const nextHealth = { ...state.keyHealth };
  for (const provider of PROVIDERS) {
    const r = res.results[provider];
    if (r) {
      nextHealth[provider] = {
        ok: Boolean(r.ok),
        latencyMs: r.latencyMs ?? null,
        status: r.status ?? null,
        error: r.error ?? null,
        skipped: Boolean(r.skipped),
        checkedAt: now
      };
    }
  }
  state.keyHealth = nextHealth;
  renderAllKeyHealth();
  await storageSet({ [STORAGE_KEYS.KEY_HEALTH]: nextHealth });
}

function bindVaultEvents() {
  const keyFieldBindings = [
    ...SINGLE_KEY_PROVIDERS.map((provider) => ({ field: provider, healthKey: provider })),
    { field: 'cloudflareAccountId', healthKey: 'cloudflare' },
    { field: 'cloudflareApiToken', healthKey: 'cloudflare' }
  ];

  for (const { field, healthKey } of keyFieldBindings) {
    const input = dom.keyInputs[field];
    if (!input) continue;
    input.addEventListener('input', () => {
      state.apiKeys[field] = input.value.trim();
      updateVaultCounter();
      if (!isProviderConfigured(state.apiKeys, healthKey)) {
        delete state.keyHealth[healthKey];
      }
      renderKeyHealthPill(healthKey, state.keyHealth[healthKey] || null);
      scheduleApiKeysSave();
    });
    input.addEventListener('blur', () => {
      state.apiKeys[field] = input.value.trim();
      updateVaultCounter();
      persistApiKeysImmediate();
    });
  }

  for (const btn of dom.visibilityButtons) {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.target;
      const targetInput = document.getElementById(targetId);
      if (!targetInput) return;
      const showing = targetInput.type === 'text';
      targetInput.type = showing ? 'password' : 'text';
      btn.setAttribute('aria-pressed', String(!showing));
    });
  }

  dom.testKeysBtn.addEventListener('click', handleTestKeys);
}

/* ---------------- Role-Routing ---------------- */

function encodeModelOption(provider, modelId) {
  return `${provider}::${modelId}`;
}

function decodeModelOption(value) {
  const idx = value.indexOf('::');
  if (idx === -1) return { provider: 'gemini', model: value };
  return {
    provider: value.slice(0, idx),
    model: value.slice(idx + 2)
  };
}

function isPausedStatus(status) {
  return status === 'paused' || status === 'waiting_for_user';
}

function isValidPresetModel(provider, modelId) {
  return PRESET_MODELS.some((m) => m.provider === provider && m.id === modelId);
}

function normalizeRoutingConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const fallbackTabs = DEFAULT_ROUTING_CONFIG.maxParallelTabs ?? 3;
  const resolvedTabs = clampParallelTabs(
    source.maxParallelTabs ?? source.maxWorkers ?? fallbackTabs,
    fallbackTabs
  );

  const merged = {
    multiModelRotation: true,
    autoCloseAgentTabs: true,
    ...DEFAULT_ROUTING_CONFIG,
    ...source,
    maxWorkers: resolvedTabs,
    maxParallelTabs: resolvedTabs
  };
  if (!isValidPresetModel(merged.commanderProvider, merged.commanderModel)) {
    const sameProvider = PRESET_MODELS.find((m) => m.provider === merged.commanderProvider);
    if (sameProvider) {
      merged.commanderModel = sameProvider.id;
    } else {
      merged.commanderProvider = DEFAULT_ROUTING_CONFIG.commanderProvider;
      merged.commanderModel = DEFAULT_ROUTING_CONFIG.commanderModel;
    }
  }
  if (!isValidPresetModel(merged.workerProvider, merged.workerModel)) {
    const sameProvider = PRESET_MODELS.find((m) => m.provider === merged.workerProvider);
    if (sameProvider) {
      merged.workerModel = sameProvider.id;
    } else {
      merged.workerProvider = DEFAULT_ROUTING_CONFIG.workerProvider;
      merged.workerModel = DEFAULT_ROUTING_CONFIG.workerModel;
    }
  }
  merged.maxWorkers = resolvedTabs;
  merged.maxParallelTabs = resolvedTabs;
  merged.autoFailover = merged.autoFailover !== false;
  merged.multiModelRotation = merged.multiModelRotation !== false;
  merged.autoCloseAgentTabs = merged.autoCloseAgentTabs !== false;
  return merged;
}

function populateModelSelect(selectEl) {
  if (!selectEl) return;
  clearChildren(selectEl);
  for (const provider of PROVIDERS) {
    const models = PRESET_MODELS.filter((m) => m.provider === provider);
    if (models.length === 0) continue;
    const group = document.createElement('optgroup');
    group.label = PROVIDER_LABELS[provider] || provider;
    for (const model of models) {
      const opt = document.createElement('option');
      opt.value = encodeModelOption(model.provider, model.id);
      opt.textContent = model.supportsVision ? `${model.label} · Vision` : model.label;
      group.appendChild(opt);
    }
    selectEl.appendChild(group);
  }
}

function syncRoutingControlsFromState() {
  const cmdVal = encodeModelOption(state.routingConfig.commanderProvider, state.routingConfig.commanderModel);
  const wrkVal = encodeModelOption(state.routingConfig.workerProvider, state.routingConfig.workerModel);

  if (Array.from(dom.commanderModelSelect.options || []).some((o) => o.value === cmdVal)) {
    dom.commanderModelSelect.value = cmdVal;
  }
  if (Array.from(dom.workerModelSelect.options || []).some((o) => o.value === wrkVal)) {
    dom.workerModelSelect.value = wrkVal;
  }

  const clampedWorkers = clampParallelTabs(
    state.routingConfig.maxParallelTabs ?? state.routingConfig.maxWorkers,
    3
  );
  state.routingConfig.maxWorkers = clampedWorkers;
  state.routingConfig.maxParallelTabs = clampedWorkers;
  if (dom.maxWorkersSelect) {
    dom.maxWorkersSelect.value = String(clampedWorkers);
  }
  if (dom.autoFailoverToggle) {
    dom.autoFailoverToggle.checked = state.routingConfig.autoFailover !== false;
  }
  if (dom.multiModelRotationToggle) {
    dom.multiModelRotationToggle.checked = state.routingConfig.multiModelRotation !== false;
  }
  if (dom.autoCloseTabsToggle) {
    dom.autoCloseTabsToggle.checked = state.routingConfig.autoCloseAgentTabs !== false;
  }

  if (!state.swarmSnapshot.commanderPlan?.modelUsed || isPausedStatus(state.swarmSnapshot.status)) {
    dom.commanderModelBadge.textContent = state.routingConfig.commanderModel;
  }
}

async function saveRoutingConfig() {
  const clampedWorkers = clampParallelTabs(
    state.routingConfig.maxParallelTabs ?? state.routingConfig.maxWorkers,
    3
  );
  state.routingConfig.maxWorkers = clampedWorkers;
  state.routingConfig.maxParallelTabs = clampedWorkers;
  await storageSet({ [STORAGE_KEYS.ROUTING_CONFIG]: { ...state.routingConfig } });
}

function bindRoutingEvents() {
  dom.commanderModelSelect.addEventListener('change', async () => {
    const { provider, model } = decodeModelOption(dom.commanderModelSelect.value);
    state.routingConfig.commanderProvider = provider;
    state.routingConfig.commanderModel = model;
    if (!state.swarmSnapshot.commanderPlan?.modelUsed || isPausedStatus(state.swarmSnapshot.status)) {
      dom.commanderModelBadge.textContent = model;
    }
    await saveRoutingConfig();
  });

  dom.workerModelSelect.addEventListener('change', async () => {
    const { provider, model } = decodeModelOption(dom.workerModelSelect.value);
    state.routingConfig.workerProvider = provider;
    state.routingConfig.workerModel = model;
    await saveRoutingConfig();
    if (
      (state.swarmSnapshot.status === 'idle' && state.swarmSnapshot.workers.length === 0) ||
      isPausedStatus(state.swarmSnapshot.status)
    ) {
      renderWorkers(state.swarmSnapshot);
    }
  });

  dom.maxWorkersSelect?.addEventListener('change', async () => {
    const val = clampParallelTabs(dom.maxWorkersSelect.value, 3);
    state.routingConfig.maxWorkers = val;
    state.routingConfig.maxParallelTabs = val;
    await saveRoutingConfig();
    if (state.swarmSnapshot.status === 'idle' && state.swarmSnapshot.workers.length === 0) {
      renderWorkers(state.swarmSnapshot);
    }
  });

  dom.autoFailoverToggle?.addEventListener('change', async () => {
    state.routingConfig.autoFailover = Boolean(dom.autoFailoverToggle.checked);
    await saveRoutingConfig();
  });

  dom.multiModelRotationToggle?.addEventListener('change', async () => {
    state.routingConfig.multiModelRotation = Boolean(dom.multiModelRotationToggle.checked);
    await saveRoutingConfig();
  });

  dom.autoCloseTabsToggle?.addEventListener('change', async () => {
    state.routingConfig.autoCloseAgentTabs = Boolean(dom.autoCloseTabsToggle.checked);
    await saveRoutingConfig();
  });
}

/* ---------------- Web Speech API Voice Input & Mic Helper ---------------- */

function resetMicState() {
  state.isListening = false;
  state.isStartingMic = false;
  state.recognition = null;
  dom.micBtn.classList.remove('is-listening');
  dom.micBtn.setAttribute('aria-pressed', 'false');
  dom.micStatusHint.hidden = true;
}

function isMicSetupMode() {
  try {
    return new URLSearchParams(window.location.search).get('micSetup') === '1';
  } catch {
    return false;
  }
}

async function handleMicNotAllowed() {
  if (isMicSetupMode()) {
    if (dom.micSetupCard) {
      dom.micSetupCard.hidden = false;
    }
    showBanner(
      "Click Allow on Chrome's microphone popup (or allow microphone access in the address bar site settings) to enable voice input.",
      'warn'
    );
    if (dom.micSetupStatus) {
      dom.micSetupStatus.textContent =
        "Microphone access is currently blocked. Click Enable Microphone or allow access in Chrome's address bar, then click Allow.";
    }
    return;
  }

  showBanner(
    "Microphone access needs permission. Click Allow on Chrome's microphone popup in the setup tab that just opened, then return here.",
    'warn'
  );

  if (typeof chrome !== 'undefined' && chrome.tabs?.create && chrome.runtime?.getURL) {
    try {
      await chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel.html?micSetup=1') });
    } catch (tabErr) {
      showBanner(
        `Could not open microphone setup tab: ${tabErr?.message || 'tab creation failed'}.`,
        'error'
      );
    }
  }
}

async function runMicSetupFlowIfNeeded() {
  if (!isMicSetupMode()) return;

  if (dom.micSetupCard) {
    dom.micSetupCard.hidden = false;
  }
  showBanner(
    "Click Allow on Chrome's microphone popup to enable voice input for Kursor.",
    'warn'
  );

  if (!navigator.mediaDevices?.getUserMedia) return;

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
    showBanner(
      'Microphone access granted! You can close this tab and use voice input in the side panel.',
      'success'
    );
    if (dom.micSetupStatus) {
      dom.micSetupStatus.textContent =
        'Microphone access granted! You can close this tab and use voice input in Kursor.';
    }
  } catch (err) {
    if (isMicNotAllowedError(err)) {
      showBanner(
        "Microphone permission was blocked. Click Allow on Chrome's microphone popup (or the site icon in the address bar) and reload this tab.",
        'error'
      );
      if (dom.micSetupStatus) {
        dom.micSetupStatus.textContent =
          'Permission was blocked. Allow microphone access in Chrome site settings, then click Enable Microphone.';
      }
      return;
    }
    showBanner(
      `Microphone setup failed (${err?.name || err?.message || 'audio device unavailable'}).`,
      'error'
    );
  }
}

function formatSpeechErrorMessage(errorCode) {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return "Microphone permission was denied. Click Allow on Chrome's microphone popup or enable microphone access in Chrome settings.";
    case 'audio-capture':
      return 'No microphone was found or audio capture failed. Check your input device and try again.';
    case 'no-speech':
      return 'No speech was detected. Try speaking closer to your microphone.';
    case 'network':
      return 'Voice recognition encountered a network error. Check your connection and try again.';
    default:
      return `Voice input failed (${errorCode || 'unknown error'}). You can type your goal directly.`;
  }
}

async function ensureMicrophoneAccess() {
  if (!navigator.mediaDevices?.getUserMedia) {
    return true;
  }

  let permState = null;
  if (navigator.permissions?.query) {
    try {
      const status = await navigator.permissions.query({ name: 'microphone' });
      permState = status?.state || null;
    } catch {
      permState = null;
    }
  }

  if (permState === 'granted') {
    return true;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
    return true;
  } catch (err) {
    if (isMicNotAllowedError(err)) {
      await handleMicNotAllowed();
      return false;
    }
    showBanner(
      `Could not access microphone: ${err?.message || err?.name || 'audio capture error'}`,
      'error'
    );
    return false;
  }
}

function initVoiceInput() {
  if (dom.enableMicBtn) {
    dom.enableMicBtn.addEventListener('click', () => {
      void runMicSetupFlowIfNeeded();
    });
  }

  const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognitionCtor) {
    dom.micBtn.disabled = true;
    dom.micBtn.title = 'Voice input is unavailable in this browser';
    return;
  }

  dom.micBtn.addEventListener('click', async () => {
    if (state.isListening && state.recognition) {
      state.userStoppedMic = true;
      try {
        state.recognition.stop();
      } catch {
        resetMicState();
      }
      return;
    }

    if (state.isStartingMic) {
      return;
    }

    hideBanner();
    state.userStoppedMic = false;
    state.isStartingMic = true;
    state.goalBaseText = dom.goalInput.value.trim();

    const micAllowed = await ensureMicrophoneAccess();
    if (!micAllowed || state.userStoppedMic) {
      state.isStartingMic = false;
      return;
    }

    let recognition;
    try {
      recognition = new SpeechRecognitionCtor();
    } catch (err) {
      resetMicState();
      if (isMicNotAllowedError(err)) {
        await handleMicNotAllowed();
      } else {
        showBanner(`Unable to start voice recognition: ${err?.message || 'unsupported'}`, 'error');
      }
      return;
    }

    recognition.lang = navigator.language || 'en-US';
    recognition.interimResults = true;
    recognition.continuous = false;

    recognition.onstart = () => {
      state.isStartingMic = false;
      state.isListening = true;
      state.recognition = recognition;
      dom.micBtn.classList.add('is-listening');
      dom.micBtn.setAttribute('aria-pressed', 'true');
      dom.micStatusHint.hidden = false;
    };

    recognition.onresult = (event) => {
      let finalChunk = '';
      let interimChunk = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const transcript = result?.[0]?.transcript || '';
        if (result.isFinal) {
          finalChunk += transcript;
        } else {
          interimChunk += transcript;
        }
      }

      if (finalChunk.trim()) {
        const rawCombined = state.goalBaseText
          ? `${state.goalBaseText} ${finalChunk.trim()}`
          : finalChunk.trim();
        state.goalBaseText = formatVoiceTranscript(rawCombined);
        state.voiceCapturedGoal = true;
      }

      const combined = [state.goalBaseText, interimChunk.trim()].filter(Boolean).join(' ');
      dom.goalInput.value = combined;
      if (combined) {
        state.voiceCapturedGoal = true;
      }
      autoResizeGoalInput();
    };

    recognition.onerror = (event) => {
      const code = event?.error || 'unknown';
      const wasUserAborted = state.userStoppedMic && code === 'aborted';
      resetMicState();
      if (!wasUserAborted) {
        if (isMicNotAllowedError(code) || isMicNotAllowedError(event)) {
          void handleMicNotAllowed();
        } else {
          showBanner(formatSpeechErrorMessage(code), 'error');
        }
      }
    };

    recognition.onend = () => {
      if (state.goalBaseText) {
        state.goalBaseText = formatVoiceTranscript(state.goalBaseText);
        dom.goalInput.value = state.goalBaseText;
        autoResizeGoalInput();
      }
      resetMicState();
    };

    try {
      state.recognition = recognition;
      recognition.start();
    } catch (err) {
      resetMicState();
      if (isMicNotAllowedError(err)) {
        await handleMicNotAllowed();
      } else {
        showBanner(`Could not start microphone: ${err?.message || 'permission or state error'}`, 'error');
      }
    }
  });
}

/* ---------------- Saved Skills Macros ---------------- */

function normalizeSkillItem(raw, index = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const goal = typeof raw.goal === 'string' ? raw.goal.trim() : '';
  if (!name || !goal) return null;
  const maxWorkers = clampParallelTabs(raw.maxWorkers, 3);
  const id =
    typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim()
      : `skill-${Date.now()}-${index}`;
  const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now();
  return {
    id,
    name: name.slice(0, 80),
    goal,
    maxWorkers,
    createdAt
  };
}

async function saveSkills() {
  await storageSet({ [STORAGE_KEYS.SKILLS]: [...state.skills] });
}

function renderQuickSkills() {
  clearChildren(dom.quickSkillsStrip);
  const topSkills = state.skills.slice(0, 4);
  for (const skill of topSkills) {
    const btn = createEl('button', 'quick-skill-btn');
    btn.type = 'button';
    btn.title = skill.goal;
    btn.appendChild(createEl('span', null, skill.name));
    btn.appendChild(createEl('span', 'quick-skill-tag', `${skill.maxWorkers}T`));
    btn.addEventListener('click', async () => {
      dom.goalInput.value = skill.goal;
      state.voiceCapturedGoal = false;
      autoResizeGoalInput();
      state.routingConfig.maxWorkers = skill.maxWorkers;
      state.routingConfig.maxParallelTabs = skill.maxWorkers;
      syncRoutingControlsFromState();
      await saveRoutingConfig();
      dom.goalInput.focus();
    });
    dom.quickSkillsStrip.appendChild(btn);
  }
}

function renderSkills() {
  dom.skillsCountBadge.textContent = String(state.skills.length);
  clearChildren(dom.skillsList);

  if (state.skills.length === 0) {
    dom.skillsList.appendChild(
      createEl('p', 'empty-hint', 'No saved skills yet. Enter a goal and click Save Goal.')
    );
    renderQuickSkills();
    return;
  }

  for (const skill of state.skills) {
    const chip = createEl('div', 'skill-chip');
    chip.title = skill.goal;

    const loadBtn = createEl('button', 'skill-load-btn');
    loadBtn.type = 'button';
    loadBtn.appendChild(createEl('span', 'skill-name', skill.name));
    loadBtn.appendChild(createEl('span', 'skill-workers-tag', `${skill.maxWorkers}T`));
    loadBtn.addEventListener('click', async () => {
      dom.goalInput.value = skill.goal;
      state.voiceCapturedGoal = false;
      autoResizeGoalInput();
      state.routingConfig.maxWorkers = skill.maxWorkers;
      state.routingConfig.maxParallelTabs = skill.maxWorkers;
      syncRoutingControlsFromState();
      await saveRoutingConfig();
      if (state.swarmSnapshot.status === 'idle' && state.swarmSnapshot.workers.length === 0) {
        renderWorkers(state.swarmSnapshot);
      }
      closeSettingsDrawer();
      dom.goalInput.focus();
    });

    const runBtn = createEl('button', 'skill-run-btn');
    runBtn.type = 'button';
    runBtn.title = `Run "${skill.name}"`;
    runBtn.setAttribute('aria-label', `Run ${skill.name}`);
    runBtn.appendChild(
      createSvgIcon([{ tag: 'polygon', attrs: { points: '6 4 20 12 6 20 6 4' } }], 'icon-xs', '0 0 24 24', 'currentColor')
    );
    runBtn.addEventListener('click', async () => {
      dom.goalInput.value = skill.goal;
      state.voiceCapturedGoal = false;
      autoResizeGoalInput();
      state.routingConfig.maxWorkers = skill.maxWorkers;
      state.routingConfig.maxParallelTabs = skill.maxWorkers;
      syncRoutingControlsFromState();
      await saveRoutingConfig();
      closeSettingsDrawer();
      await handleLaunchSwarm();
    });

    const delBtn = createEl('button', 'skill-del-btn');
    delBtn.type = 'button';
    delBtn.title = `Delete "${skill.name}"`;
    delBtn.setAttribute('aria-label', `Delete ${skill.name}`);
    delBtn.appendChild(
      createSvgIcon(
        [
          { tag: 'line', attrs: { x1: 18, y1: 6, x2: 6, y2: 18 } },
          { tag: 'line', attrs: { x1: 6, y1: 6, x2: 18, y2: 18 } }
        ],
        'icon-xs'
      )
    );
    delBtn.addEventListener('click', async () => {
      state.skills = state.skills.filter((s) => s.id !== skill.id);
      renderSkills();
      await saveSkills();
    });

    chip.appendChild(loadBtn);
    chip.appendChild(runBtn);
    chip.appendChild(delBtn);
    dom.skillsList.appendChild(chip);
  }

  renderQuickSkills();
}

function suggestSkillName(goal) {
  const cleaned = goal.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= 28) return cleaned;
  return `${cleaned.slice(0, 27).trim()}…`;
}

async function importSkillsFromJsonText(rawText) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    showBanner(`Invalid JSON: ${err.message}`, 'error');
    return false;
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    showBanner('Imported JSON must be a non-empty array of skill objects ({ name, goal, maxWorkers }).', 'error');
    return false;
  }

  const normalized = [];
  for (let i = 0; i < parsed.length; i += 1) {
    const item = normalizeSkillItem(parsed[i], i);
    if (!item) {
      showBanner(`Skill entry at index ${i} is missing a valid "name" or "goal".`, 'error');
      return false;
    }
    normalized.push(item);
  }

  const byId = new Map(state.skills.map((s) => [s.id, s]));
  for (const item of normalized) {
    byId.set(item.id, item);
  }
  state.skills = Array.from(byId.values());
  renderSkills();
  await saveSkills();
  showBanner(`Imported ${normalized.length} skill macro${normalized.length === 1 ? '' : 's'}.`, 'success');
  return true;
}

function bindSkillsEvents() {
  dom.saveSkillBtn.addEventListener('click', () => {
    const goal = dom.goalInput.value.trim();
    if (!goal) {
      showBanner('Write a mission goal before saving it as a skill macro.', 'warn');
      dom.goalInput.focus();
      return;
    }
    dom.importSkillsPanel.hidden = true;
    dom.saveSkillNameInput.value = suggestSkillName(goal);
    dom.saveSkillPanel.hidden = false;
    dom.saveSkillNameInput.focus();
    dom.saveSkillNameInput.select();
  });

  dom.cancelSaveSkillBtn.addEventListener('click', () => {
    dom.saveSkillPanel.hidden = true;
  });

  dom.confirmSaveSkillBtn.addEventListener('click', async () => {
    const name = dom.saveSkillNameInput.value.trim();
    const goal = dom.goalInput.value.trim();
    if (!name || !goal) {
      showBanner('Both a macro name and mission goal are required.', 'warn');
      return;
    }
    const newSkill = {
      id: `skill-${Date.now()}`,
      name: name.slice(0, 80),
      goal,
      maxWorkers: clampParallelTabs(state.routingConfig.maxParallelTabs ?? state.routingConfig.maxWorkers, 3),
      createdAt: Date.now()
    };
    state.skills = [newSkill, ...state.skills];
    renderSkills();
    await saveSkills();
    dom.saveSkillPanel.hidden = true;
    showBanner(`Saved skill "${newSkill.name}".`, 'success');
  });

  dom.exportSkillsBtn.addEventListener('click', () => {
    const payload = JSON.stringify(state.skills, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'kursor-skills.json';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setTimeout(() => URL.revokeObjectURL(url), 500);
  });

  dom.importSkillsBtn.addEventListener('click', () => {
    dom.saveSkillPanel.hidden = true;
    dom.importSkillsPanel.hidden = !dom.importSkillsPanel.hidden;
    if (!dom.importSkillsPanel.hidden) {
      dom.importSkillsTextarea.focus();
    }
  });

  dom.cancelImportSkillsBtn.addEventListener('click', () => {
    dom.importSkillsPanel.hidden = true;
    dom.importSkillsTextarea.value = '';
  });

  dom.chooseImportFileBtn.addEventListener('click', () => {
    dom.importSkillsFile.value = '';
    dom.importSkillsFile.click();
  });

  dom.importSkillsFile.addEventListener('change', async () => {
    const file = dom.importSkillsFile.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      dom.importSkillsTextarea.value = text;
      const ok = await importSkillsFromJsonText(text);
      if (ok) {
        dom.importSkillsPanel.hidden = true;
        dom.importSkillsTextarea.value = '';
      }
    } catch (err) {
      showBanner(`Unable to read JSON file: ${err?.message || 'read error'}`, 'error');
    }
  });

  dom.confirmImportSkillsBtn.addEventListener('click', async () => {
    const text = dom.importSkillsTextarea.value.trim();
    if (!text) {
      showBanner('Paste a JSON array or choose a .json file to import.', 'warn');
      return;
    }
    const ok = await importSkillsFromJsonText(text);
    if (ok) {
      dom.importSkillsPanel.hidden = true;
      dom.importSkillsTextarea.value = '';
    }
  });
}

/* ---------------- Swarm State & Chat Rendering ---------------- */

function getSafeFaviconUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return FALLBACK_FAVICON_URI;
  const trimmed = url.trim();
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('data:image/')
  ) {
    return trimmed;
  }
  return FALLBACK_FAVICON_URI;
}

function updateControlsForStatus(status) {
  const normalizedStatus = status || 'idle';
  const active = normalizedStatus === 'planning' || normalizedStatus === 'running';
  const paused = isPausedStatus(normalizedStatus);
  const busy = active || paused;

  dom.launchBtn.disabled = busy;
  dom.launchBtn.hidden = busy;
  dom.activeRunControls.hidden = !busy;
  dom.pauseResumeBtn.disabled = !busy;
  dom.stopAllBtn.disabled = !busy;
  dom.pauseResumeLabel.textContent = paused ? 'Resume' : 'Pause';
  dom.pauseResumeBtn.setAttribute('aria-label', paused ? 'Resume mission' : 'Pause mission');

  dom.globalStatusPill.classList.remove(
    'status-idle',
    'status-planning',
    'status-running',
    'status-paused',
    'status-waiting_for_user',
    'status-completed',
    'status-stopped',
    'status-error'
  );
  dom.globalStatusPill.classList.add(paused ? 'status-paused' : `status-${normalizedStatus}`);
  const displayLabel =
    normalizedStatus === 'completed'
      ? 'DONE'
      : normalizedStatus === 'waiting_for_user'
        ? 'PAUSED'
        : String(normalizedStatus).toUpperCase();
  dom.globalStatusText.textContent = displayLabel;
}

function renderCommander(snapshot) {
  const status = snapshot.status || 'idle';
  const paused = isPausedStatus(status);
  dom.commanderPulse.className = 'node-pulse';
  if (status === 'planning' || status === 'running') {
    dom.commanderPulse.classList.add('pulse-running');
  } else if (paused) {
    dom.commanderPulse.classList.add('pulse-paused');
  } else if (status === 'completed') {
    dom.commanderPulse.classList.add('pulse-completed');
  } else if (status === 'error' || status === 'stopped') {
    dom.commanderPulse.classList.add('pulse-error');
  } else {
    dom.commanderPulse.classList.add('pulse-idle');
  }

  dom.commanderModelBadge.textContent =
    paused || status === 'idle' || !snapshot.commanderPlan?.modelUsed
      ? state.routingConfig.commanderModel
      : snapshot.commanderPlan.modelUsed;

  if (snapshot.commanderPlan?.summary) {
    dom.commanderStatusText.textContent = snapshot.commanderPlan.summary;
  } else if (status === 'planning') {
    dom.commanderStatusText.textContent = 'Decomposing mission into parallel tab objectives...';
  } else if (status === 'running') {
    dom.commanderStatusText.textContent = 'Coordinating active tab workers.';
  } else if (paused) {
    dom.commanderStatusText.textContent = 'Kursor paused. Resume or Stop when ready.';
  } else if (status === 'stopped') {
    dom.commanderStatusText.textContent = 'Kursor stopped by user.';
  } else if (status === 'error') {
    dom.commanderStatusText.textContent = snapshot.error || 'Commander encountered an error.';
  } else {
    dom.commanderStatusText.textContent = 'Awaiting goal decomposition.';
  }
}

function getWorkerStatusBadgeClass(status) {
  switch (status) {
    case 'running':
    case 'completed':
      return 'badge-success';
    case 'paused':
    case 'waiting_for_user':
      return 'badge-warn';
    case 'error':
    case 'aborted':
      return 'badge-error';
    default:
      return 'badge-neutral';
  }
}

function formatWorkerPreview(worker) {
  const raw = worker?.extractedPreview ?? worker?.resultSummary ?? worker?.extractedData;
  if (raw === null || raw === undefined) return '';
  let text = '';
  if (typeof raw === 'string') {
    text = raw.trim();
  } else {
    try {
      text = JSON.stringify(raw);
    } catch {
      text = String(raw);
    }
  }
  if (!text) return '';
  return text.length > 200 ? `${text.slice(0, 197).trimEnd()}...` : text;
}

function renderWorkers(snapshot) {
  clearChildren(dom.workersList);
  const workers = Array.isArray(snapshot.workers) ? snapshot.workers : [];

  if (workers.length === 0) {
    const standbyCount = clampParallelTabs(
      state.routingConfig.maxParallelTabs ?? state.routingConfig.maxWorkers,
      3
    );
    dom.topologySummaryBadge.textContent = `${standbyCount} Tab${standbyCount === 1 ? '' : 's'} Ready`;
    return;
  }

  const activeCount = workers.filter((w) => w.status === 'running').length;
  dom.topologySummaryBadge.textContent =
    activeCount > 0 ? `${activeCount}/${workers.length} Active` : `${workers.length} Tab${workers.length === 1 ? '' : 's'}`;

  for (let idx = 0; idx < workers.length; idx += 1) {
    const w = workers[idx];
    const workerStatus = w.status || 'pending';
    const workerIdMatch = String(w.workerId || w.id || '').match(/(\d+)$/);
    const workerSlot = workerIdMatch ? clampParallelTabs(workerIdMatch[1], idx + 1) : Math.min(5, idx + 1);
    const card = createEl('div', `worker-card worker-${workerStatus} worker-slot-${workerSlot}`);

    const head = createEl('div', 'worker-head');
    const titleWrap = createEl('div', 'worker-title-wrap');

    const pulse = createEl('span', `node-pulse pulse-${workerStatus === 'pending' ? 'idle' : workerStatus}`);
    const favicon = createEl('img', 'worker-favicon');
    favicon.alt = '';
    favicon.width = 14;
    favicon.height = 14;
    favicon.src = getSafeFaviconUrl(w.favIconUrl);
    favicon.addEventListener('error', () => {
      if (favicon.dataset.fallbackApplied !== '1') {
        favicon.dataset.fallbackApplied = '1';
        favicon.src = FALLBACK_FAVICON_URI;
      }
    });

    const workerLabel = w.label || w.title || w.workerId || w.id || `Kursor ${workerSlot}`;
    const labelPill = createEl('span', 'worker-label-pill mono', workerLabel);
    labelPill.title = workerLabel;

    titleWrap.appendChild(pulse);
    titleWrap.appendChild(favicon);
    titleWrap.appendChild(labelPill);

    const secondaryTitle = w.title && w.title !== workerLabel ? w.title : (w.objective || '');
    if (secondaryTitle) {
      const title = createEl('span', 'worker-title', secondaryTitle);
      title.title = w.title || w.objective || workerLabel;
      titleWrap.appendChild(title);
    }

    head.appendChild(titleWrap);

    const statusBadge = createEl(
      'span',
      `badge ${getWorkerStatusBadgeClass(workerStatus)} mono`,
      String(workerStatus).toUpperCase()
    );
    head.appendChild(statusBadge);

    const liveModel = w.model || w.modelUsed || w.assignedModel || state.routingConfig.workerModel;
    const modelBadge = createEl(
      'span',
      'pill-chip worker-model-pill mono',
      liveModel
    );
    modelBadge.title = liveModel;
    head.appendChild(modelBadge);

    const urlLine = createEl('div', 'worker-url', w.url || 'Initializing tab...');
    urlLine.title = w.url || '';

    const metaRow = createEl('div', 'worker-meta-row');
    const actionText = w.lastError
      ? `Error: ${w.lastError}`
      : w.currentAction || w.objective || workerStatus;
    const actionEl = createEl('span', 'worker-action', actionText);
    actionEl.title = actionText;
    const stepValue = Number(w.step ?? w.stepCount) || 0;
    const maxStepsValue = Number(w.maxSteps ?? state.routingConfig.maxStepsPerWorker) || 15;
    const stepsEl = createEl(
      'span',
      'worker-steps worker-step-badge mono',
      `${stepValue} / ${maxStepsValue}`
    );

    metaRow.appendChild(actionEl);
    metaRow.appendChild(stepsEl);

    card.appendChild(head);
    card.appendChild(urlLine);
    card.appendChild(metaRow);

    const previewText = formatWorkerPreview(w);
    if (previewText) {
      card.appendChild(createEl('div', 'timeline-detail worker-preview', previewText));
    }

    dom.workersList.appendChild(card);
  }
}

function getTimelineBadgeClass(type) {
  switch (type) {
    case 'vision':
    case 'plan':
      return 'badge-vision';
    case 'action':
    case 'result':
      return 'badge-success';
    case 'rate_limit':
    case 'failover':
    case 'loop_guard':
    case 'ask_user':
      return 'badge-warn';
    case 'error':
      return 'badge-error';
    default:
      return 'badge-neutral';
  }
}

function formatTimeShort(ts) {
  if (!ts) return '--:--:--';
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  } catch {
    return '--:--:--';
  }
}

function renderTimeline(snapshot) {
  const entries = Array.isArray(snapshot.timeline) ? snapshot.timeline : [];
  dom.timelineCount.textContent = String(entries.length);

  const nearBottom =
    dom.timelineList.scrollHeight - dom.timelineList.scrollTop - dom.timelineList.clientHeight < 36;

  clearChildren(dom.timelineList);

  if (entries.length === 0) {
    dom.timelineList.appendChild(
      createEl('p', 'empty-hint', 'No activity events yet.')
    );
    return;
  }

  for (const entry of entries) {
    const row = createEl('div', 'timeline-entry');

    const head = createEl('div', 'timeline-entry-head');
    const tags = createEl('div', 'timeline-entry-tags');
    const badgeClass = getTimelineBadgeClass(entry.type);
    const badgeText = (entry.badge || entry.type || 'EVENT').toUpperCase();
    tags.appendChild(createEl('span', `badge ${badgeClass} mono`, badgeText));
    tags.appendChild(createEl('span', 'timeline-source', entry.source || 'kursor'));

    head.appendChild(tags);
    head.appendChild(createEl('span', 'timeline-time', formatTimeShort(entry.timestamp)));

    row.appendChild(head);
    row.appendChild(createEl('div', 'timeline-msg', entry.message || ''));

    if (entry.detail) {
      row.appendChild(createEl('div', 'timeline-detail', entry.detail));
    }

    dom.timelineList.appendChild(row);
  }

  if (nearBottom) {
    dom.timelineList.scrollTop = dom.timelineList.scrollHeight;
  }
}

function extractAskUserPrompt(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const status = snapshot.status || 'idle';
  if (status !== 'paused' && status !== 'waiting_for_user') return null;

  const direct = snapshot.userPrompt || snapshot.askUser || snapshot.pauseReason;
  if (typeof direct === 'string' && direct.trim()) {
    return { message: direct.trim(), source: '' };
  }
  if (direct && typeof direct === 'object') {
    const msg = String(direct.message || direct.prompt || direct.text || '').trim();
    if (msg) {
      return {
        message: msg,
        source: String(direct.source || direct.workerId || '').trim()
      };
    }
  }

  const workers = Array.isArray(snapshot.workers) ? snapshot.workers : [];
  for (const w of workers) {
    const workerPrompt = w.userPrompt || w.askUser;
    if (typeof workerPrompt === 'string' && workerPrompt.trim()) {
      return {
        message: workerPrompt.trim(),
        source: w.title || w.workerId || ''
      };
    }
    if (
      w.status === 'paused' &&
      typeof w.currentAction === 'string' &&
      /\b(ask_user|waiting for user|login|otp|captcha|verify|2fa)\b/i.test(w.currentAction)
    ) {
      return {
        message: w.currentAction.trim(),
        source: w.title || w.workerId || ''
      };
    }
  }

  const timeline = Array.isArray(snapshot.timeline) ? snapshot.timeline : [];
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    const entry = timeline[i];
    if (
      entry &&
      (entry.type === 'ask_user' ||
        String(entry.badge || '').toUpperCase() === 'ASK_USER' ||
        String(entry.badge || '').toUpperCase() === 'INPUT')
    ) {
      const msg = String(entry.detail || entry.message || '').trim();
      if (msg) {
        return { message: msg, source: String(entry.source || '').trim() };
      }
    }
  }

  return null;
}

function renderAskUserPrompt(snapshot) {
  if (!dom?.askUserCard) return;
  const promptInfo = extractAskUserPrompt(snapshot);
  if (!promptInfo) {
    dom.askUserCard.hidden = true;
    return;
  }

  dom.askUserCard.hidden = false;
  dom.askUserMessage.textContent = promptInfo.message;
  if (promptInfo.source) {
    dom.askUserSource.textContent = promptInfo.source;
    dom.askUserSource.hidden = false;
  } else {
    dom.askUserSource.textContent = '';
    dom.askUserSource.hidden = true;
  }
  dom.commanderStatusText.textContent = 'Paused for user input. Complete the step in your browser tab, then resume.';
}

function renderFinalAnswer(snapshot) {
  const hasAnswer = typeof snapshot.finalAnswer === 'string' && snapshot.finalAnswer.trim().length > 0;
  const hasError = typeof snapshot.error === 'string' && snapshot.error.trim().length > 0;

  if (!hasAnswer && !hasError) {
    dom.finalAnswerCard.hidden = true;
    return;
  }

  dom.finalAnswerCard.hidden = false;
  dom.finalAnswerCard.classList.toggle('is-error', !hasAnswer && hasError);
  dom.finalAnswerBadge.classList.remove('badge-success', 'badge-error');

  if (hasAnswer) {
    dom.finalAnswerTitle.textContent = 'Final Answer';
    dom.finalAnswerBadge.classList.add('badge-success');
    dom.finalAnswerBadge.textContent = snapshot.status === 'stopped' ? 'PARTIAL' : 'DONE';
    dom.finalAnswerBody.textContent = snapshot.finalAnswer;
  } else {
    dom.finalAnswerTitle.textContent = 'Run Error';
    dom.finalAnswerBadge.classList.add('badge-error');
    dom.finalAnswerBadge.textContent = 'ERROR';
    dom.finalAnswerBody.textContent = snapshot.error;
  }
}

function renderChatStreamVisibility(snapshot) {
  const hasGoal = typeof snapshot.goal === 'string' && snapshot.goal.trim().length > 0;
  const hasWorkers = Array.isArray(snapshot.workers) && snapshot.workers.length > 0;
  const hasTimeline = Array.isArray(snapshot.timeline) && snapshot.timeline.length > 0;
  const hasAnswer = typeof snapshot.finalAnswer === 'string' && snapshot.finalAnswer.trim().length > 0;
  const hasError = typeof snapshot.error === 'string' && snapshot.error.trim().length > 0;
  const hasAskUser = Boolean(extractAskUserPrompt(snapshot));
  const hasActivity = (snapshot.status && snapshot.status !== 'idle') || hasGoal || hasWorkers || hasTimeline || hasAnswer || hasError || hasAskUser;

  dom.emptyWorkspaceHero.hidden = hasActivity;
  dom.chatStream.hidden = !hasActivity;
  dom.userGoalBubble.hidden = !hasGoal;
  if (hasGoal) {
    dom.userGoalText.textContent = snapshot.goal;
    dom.userGoalMeta.textContent = snapshot.startedAt ? formatTimeShort(snapshot.startedAt) : '';
  }
}

function renderSwarmState(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return;
  state.swarmSnapshot = snapshot;
  updateControlsForStatus(snapshot.status || 'idle');
  renderChatStreamVisibility(snapshot);
  renderCommander(snapshot);
  renderWorkers(snapshot);
  renderTimeline(snapshot);
  renderAskUserPrompt(snapshot);
  renderFinalAnswer(snapshot);
}

/* ---------------- Controls & Port ---------------- */

function syncUseCurrentTabChip() {
  const chip = dom?.useCurrentTabChip;
  if (!chip) return;
  const enabled = Boolean(state.useCurrentTab);
  chip.setAttribute?.('aria-pressed', enabled ? 'true' : 'false');
  if (chip.classList) {
    if (enabled) {
      chip.classList.add('is-active', 'active');
    } else {
      chip.classList.remove('is-active', 'active');
    }
  }
}

async function handleLaunchSwarm() {
  let goal = dom.goalInput.value.trim();
  if (!goal) {
    showBanner('Enter a mission goal before launching Kursor.', 'warn');
    dom.goalInput.focus();
    return;
  }

  if (state.voiceCapturedGoal) {
    goal = formatVoiceTranscript(goal);
    dom.goalInput.value = goal;
    autoResizeGoalInput();
    state.voiceCapturedGoal = false;
  }

  await persistApiKeysImmediate();
  await saveRoutingConfig();

  if (!hasConfiguredApiKey(state.apiKeys)) {
    syncSurfaceVisibility();
    showBanner('Add at least one API key (Gemini, NVIDIA NIM, OpenRouter, Groq, Mistral, Z.ai, or Cloudflare) first.', 'warn');
    return;
  }

  hideBanner();
  dom.launchBtn.disabled = true;

  const useCurrentTab = Boolean(state.useCurrentTab);
  const maxTabs = clampParallelTabs(
    state.routingConfig.maxParallelTabs ?? state.routingConfig.maxWorkers,
    3
  );
  const routingPayload = {
    ...state.routingConfig,
    maxWorkers: maxTabs,
    maxParallelTabs: maxTabs,
    multiModelRotation: state.routingConfig.multiModelRotation !== false,
    autoCloseAgentTabs: state.routingConfig.autoCloseAgentTabs !== false
  };

  const res = await sendRuntimeMessage({
    type: 'START_SWARM',
    goal,
    useCurrentTab,
    maxWorkers: maxTabs,
    maxParallelTabs: maxTabs,
    multiModelRotation: routingPayload.multiModelRotation,
    autoCloseAgentTabs: routingPayload.autoCloseAgentTabs,
    config: routingPayload,
    payload: {
      goal,
      useCurrentTab,
      maxWorkers: maxTabs,
      maxParallelTabs: maxTabs,
      multiModelRotation: routingPayload.multiModelRotation,
      autoCloseAgentTabs: routingPayload.autoCloseAgentTabs,
      config: routingPayload
    }
  });

  if (!res?.ok) {
    dom.launchBtn.disabled = false;
    showBanner(res?.error || 'Failed to launch Kursor.', 'error');
    return;
  }

  dom.goalInput.value = '';
  state.goalBaseText = '';
  autoResizeGoalInput();

  if (res.state) {
    renderSwarmState(res.state);
  }
}

async function handleResumeSwarm() {
  await persistApiKeysImmediate();
  await saveRoutingConfig();

  if (dom.pauseResumeBtn) dom.pauseResumeBtn.disabled = true;
  if (dom.askUserResumeBtn) dom.askUserResumeBtn.disabled = true;

  const maxTabs = clampParallelTabs(
    state.routingConfig.maxParallelTabs ?? state.routingConfig.maxWorkers,
    3
  );
  const routingPayload = {
    ...state.routingConfig,
    maxWorkers: maxTabs,
    maxParallelTabs: maxTabs,
    multiModelRotation: state.routingConfig.multiModelRotation !== false,
    autoCloseAgentTabs: state.routingConfig.autoCloseAgentTabs !== false
  };

  const res = await sendRuntimeMessage({
    type: 'RESUME_SWARM',
    maxWorkers: maxTabs,
    maxParallelTabs: maxTabs,
    multiModelRotation: routingPayload.multiModelRotation,
    autoCloseAgentTabs: routingPayload.autoCloseAgentTabs,
    config: routingPayload,
    payload: {
      maxWorkers: maxTabs,
      maxParallelTabs: maxTabs,
      multiModelRotation: routingPayload.multiModelRotation,
      autoCloseAgentTabs: routingPayload.autoCloseAgentTabs,
      config: routingPayload
    }
  });

  if (!res?.ok) {
    updateControlsForStatus(state.swarmSnapshot.status || 'paused');
    if (dom.askUserResumeBtn) dom.askUserResumeBtn.disabled = false;
    showBanner(res?.error || 'Failed to resume Kursor.', 'error');
    return;
  }

  if (dom.askUserResumeBtn) dom.askUserResumeBtn.disabled = false;
  if (res.state) {
    renderSwarmState(res.state);
  }
}

async function handlePauseResume() {
  if (isPausedStatus(state.swarmSnapshot.status)) {
    await handleResumeSwarm();
    return;
  }

  if (dom.pauseResumeBtn) dom.pauseResumeBtn.disabled = true;
  const res = await sendRuntimeMessage({ type: 'PAUSE_SWARM' });
  if (!res?.ok) {
    updateControlsForStatus(state.swarmSnapshot.status || 'running');
    showBanner(res?.error || 'Failed to update Kursor execution state.', 'error');
    return;
  }
  if (res.state) {
    renderSwarmState(res.state);
  }
}

async function handleStopAll() {
  const res = await sendRuntimeMessage({ type: 'STOP_ALL' });
  if (!res?.ok) {
    showBanner(res?.error || 'Failed to stop Kursor.', 'error');
    return;
  }
  if (res.state) {
    renderSwarmState(res.state);
  }
}

async function handleCloseAgentTabs() {
  if (dom.closeAgentTabsBtn) {
    dom.closeAgentTabsBtn.disabled = true;
  }
  try {
    const res = await sendRuntimeMessage({ type: 'CLOSE_AGENT_TABS' });
    if (!res?.ok) {
      showBanner(res?.error || 'Failed to close agent tabs.', 'error');
      return;
    }
    if (res.state) {
      renderSwarmState(res.state);
    }
    const closedCount = Array.isArray(res.closedTabIds) ? res.closedTabIds.length : 0;
    if (closedCount > 0) {
      showBanner(`Closed ${closedCount} Kursor agent tab${closedCount === 1 ? '' : 's'}.`, 'success');
    } else {
      showBanner('No open Kursor agent tabs to close.', 'warn');
    }
  } finally {
    if (dom.closeAgentTabsBtn) {
      dom.closeAgentTabsBtn.disabled = false;
    }
  }
}

function bindControlEvents() {
  dom.uiBannerClose.addEventListener('click', hideBanner);
  dom.closeAgentTabsBtn?.addEventListener('click', handleCloseAgentTabs);
  if (dom.useCurrentTabChip) {
    syncUseCurrentTabChip();
    dom.useCurrentTabChip.addEventListener('click', () => {
      state.useCurrentTab = !state.useCurrentTab;
      syncUseCurrentTabChip();
    });
  }
  dom.launchBtn.addEventListener('click', handleLaunchSwarm);
  dom.pauseResumeBtn.addEventListener('click', handlePauseResume);
  dom.stopAllBtn.addEventListener('click', handleStopAll);
  dom.askUserResumeBtn?.addEventListener('click', handleResumeSwarm);
  dom.askUserStopBtn?.addEventListener('click', handleStopAll);

  dom.goalInput.addEventListener('input', () => {
    autoResizeGoalInput();
    if (!dom.goalInput.value.trim()) {
      state.voiceCapturedGoal = false;
      state.goalBaseText = '';
    }
  });

  dom.goalInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (!dom.launchBtn.disabled) {
        void handleLaunchSwarm();
      }
    }
  });

  dom.timelineToggleBtn.addEventListener('click', () => {
    const expanded = dom.timelineToggleBtn.getAttribute('aria-expanded') === 'true';
    dom.timelineToggleBtn.setAttribute('aria-expanded', String(!expanded));
    dom.timelineBody.hidden = expanded;
  });

  dom.clearTimelineBtn.addEventListener('click', async () => {
    const res = await sendRuntimeMessage({ type: 'CLEAR_TIMELINE' });
    if (res?.ok && res.state) {
      renderSwarmState(res.state);
    } else {
      state.swarmSnapshot.timeline = [];
      renderTimeline(state.swarmSnapshot);
    }
  });

  dom.copyAnswerBtn.addEventListener('click', async () => {
    const text = dom.finalAnswerBody.textContent || '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      const prev = dom.copyAnswerBtn.textContent;
      dom.copyAnswerBtn.textContent = 'Copied!';
      setTimeout(() => {
        dom.copyAnswerBtn.textContent = prev || 'Copy';
      }, 1500);
    } catch {
      showBanner('Clipboard write permission denied.', 'warn');
    }
  });
}

async function refreshSwarmState() {
  const stateRes = await sendRuntimeMessage({ type: 'GET_SWARM_STATE' });
  if (stateRes?.ok && stateRes.state) {
    renderSwarmState(stateRes.state);
  }
}

function connectSwarmPort(isReconnect = false) {
  if (typeof chrome === 'undefined' || !chrome.runtime?.connect) return;
  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }

  try {
    const port = chrome.runtime.connect({ name: 'swarm-sidepanel' });
    state.port = port;

    port.onMessage.addListener((msg) => {
      if (msg?.type === 'SWARM_STATE_UPDATE' && msg.state) {
        renderSwarmState(msg.state);
      }
    });

    port.onDisconnect.addListener(() => {
      state.port = null;
      state.reconnectTimer = setTimeout(() => connectSwarmPort(true), 1200);
    });

    if (isReconnect) {
      void refreshSwarmState();
    }
  } catch {
    state.reconnectTimer = setTimeout(() => connectSwarmPort(true), 1500);
  }
}

async function hydrateInitialData() {
  populateModelSelect(dom.commanderModelSelect);
  populateModelSelect(dom.workerModelSelect);

  const stored = await storageGet([
    STORAGE_KEYS.API_KEYS,
    STORAGE_KEYS.ROUTING_CONFIG,
    STORAGE_KEYS.SKILLS,
    STORAGE_KEYS.KEY_HEALTH
  ]);

  if (stored[STORAGE_KEYS.API_KEYS] && typeof stored[STORAGE_KEYS.API_KEYS] === 'object') {
    state.apiKeys = normalizeApiKeys(stored[STORAGE_KEYS.API_KEYS]);
  }
  for (const field of Object.keys(DEFAULT_API_KEYS)) {
    if (dom.keyInputs[field]) {
      dom.keyInputs[field].value = state.apiKeys[field] || '';
    }
  }
  updateVaultCounter();

  if (stored[STORAGE_KEYS.KEY_HEALTH] && typeof stored[STORAGE_KEYS.KEY_HEALTH] === 'object') {
    state.keyHealth = stored[STORAGE_KEYS.KEY_HEALTH];
  }
  renderAllKeyHealth();

  const rawRouting = stored[STORAGE_KEYS.ROUTING_CONFIG];
  state.routingConfig = normalizeRoutingConfig(rawRouting);
  if (
    rawRouting &&
    typeof rawRouting === 'object' &&
    (rawRouting.commanderModel !== state.routingConfig.commanderModel ||
      rawRouting.commanderProvider !== state.routingConfig.commanderProvider ||
      rawRouting.workerModel !== state.routingConfig.workerModel ||
      rawRouting.workerProvider !== state.routingConfig.workerProvider ||
      rawRouting.maxWorkers !== state.routingConfig.maxWorkers ||
      rawRouting.maxParallelTabs !== state.routingConfig.maxParallelTabs)
  ) {
    await saveRoutingConfig();
  }
  syncRoutingControlsFromState();

  if (Array.isArray(stored[STORAGE_KEYS.SKILLS])) {
    state.skills = stored[STORAGE_KEYS.SKILLS]
      .map((item, idx) => normalizeSkillItem(item, idx))
      .filter(Boolean);
  } else {
    state.skills = DEFAULT_SKILLS.map((s) => ({ ...s }));
    await saveSkills();
  }
  renderSkills();

  syncSurfaceVisibility();
  renderSwarmState(state.swarmSnapshot);
  connectSwarmPort(false);
  await refreshSwarmState();
}

function bootstrapSidepanel() {
  dom = collectDom();
  bindOnboardingAndDrawerEvents();
  bindVaultEvents();
  bindRoutingEvents();
  bindSkillsEvents();
  bindControlEvents();
  initVoiceInput();
  void hydrateInitialData();
  void runMicSetupFlowIfNeeded();
}

if (typeof document !== 'undefined') {
  bootstrapSidepanel();
}
