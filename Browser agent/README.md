# Kursor — Autonomous Tab Copilot

<p align="left">
  <img src="icons/icon.svg" alt="Kursor Icon" width="64" height="64" />
</p>

**Kursor** is a Manifest V3 Chrome extension implementing an **Autonomous Tab Copilot** inside Chrome's Side Panel. A Commander planner decomposes single- or multi-site goals into a **1–5 simultaneous tab swarm** (`Kursor 1`–`Kursor 5`), spawns and groups isolated background tabs upfront inside a green **`"Kursor Agents"`** Chrome Tab Group, rotates concurrent workers across **5 providers and 13 verified models** (Google AI Studio Gemini, NVIDIA NIM, OpenRouter Free, Groq, and Mistral), renders Shadow DOM handwritten **`Caveat`** live cursors with Markdown table DOM extraction, drives real browser input via self-healing Chrome DevTools Protocol (`chrome.debugger` `1.3`), and automatically closes owned agent tabs on completion (`autoCloseAgentTabs`) or on demand via the header **Close Tabs** button.

---

## Architecture Overview

```text
sidepanel.html / sidepanel.css / sidepanel.js (Warm Daylight UI + 1–5 Swarm Controls + 5-Provider Vault + Voice)
        │
        │  chrome.runtime.sendMessage & 'swarm-sidepanel' Port
        ▼
background.js (MV3 Service Worker: Commander + Simultaneous 1–5 Worker Swarm + Auto-Closing Tab Group)
   ├── lib/api-router.js  ──► Gemini / NVIDIA NIM / OpenRouter / Groq / Mistral (13 Models + Rotation + Failover)
   ├── lib/cdp-driver.js  ──► chrome.debugger (v1.3): self-healing attach, navigateAndWaitReady, insertText+Enter, adaptive scroll
   └── content.js         ──► Isolated Shadow DOM (#kursor-vision-root): Kursor 1–5 Cursors, Consent Dismiss & Markdown Table Scan
```

### Core Subsystems

1. **1–5 Simultaneous Tab Swarm & Auto-Closing `"Kursor Agents"` Lifecycle (`background.js`)**:
   - **True Parallel Spawning & Execution**: When launching a multi-tab mission (`1`–`5` workers, default `3`), Kursor spawns all worker tabs upfront in parallel (`Promise.all`), registers each `tab.id` immediately in `ownedTabIds`, groups background tabs into the single green **`"Kursor Agents"`** Chrome Tab Group (`chrome.tabs.group` + `chrome.tabGroups.update`), injects `content.js` concurrently, and executes all worker loops simultaneously via `Promise.allSettled`.
   - **Commander Decomposition, Fallback Splitting & Synthesis**: Commander splits multi-site, multi-topic, or multi-part requests into up to `maxWorkers` (`maxParallelTabs`) independent subtasks. If Commander returns a single subtask for a multi-URL, bulleted, or multi-target prompt while `useCurrentTab === false` and `maxWorkers > 1`, `splitGoalFallback` deterministically splits it across parallel workers. Multi-worker outputs are merged into a clean, deduplicated final briefing (`synthesizeWorkerOutputs`).
   - **Auto-Close & Manual Cleanup**: With `autoCloseAgentTabs` enabled (default `true`) and `useCurrentTab` set to `false`, finishing or stopping a run detaches all CDP debuggers, clears cursor overlays, pauses `1200ms` so you can inspect the completion state, and closes owned background tabs (`chrome.tabs.remove`), clearing `ownedTabIds` in memory and `chrome.storage.session` (`kursor_session_state`). You can also trigger immediate cleanup at any time via the header **Close Tabs** (`CLOSE_AGENT_TABS`) button.
   - **Optional Current-Tab Isolation**: Toggling **Use Current Tab** allows `Kursor 1` (`worker-1`) to operate in the active tab while workers `2..5` remain isolated in background tabs; the user's active tab is strictly excluded from both `autoCloseAgentTabs` and manual **Close Tabs** cleanup.
   - **Session Persistence & Keepalive**: Active mission and worker state are persisted to `chrome.storage.session` (`kursor_session_state`), while a `chrome.alarms` keepalive (`kursor-keepalive`) prevents premature service worker suspension during multi-step runs.
   - **First-Class `navigate` & `AntiLoopGuard`**: Workers support direct single-step URL transitions via `{ action: "navigate", url }` alongside `click`, `type`, `press_key`, `scroll`, `wait`, and `done`, protected by `AntiLoopGuard` loop detection.

2. **5-Provider, 13-Model Rotation & Resilient API Router (`lib/api-router.js`)**:
   - Unified client supporting **Google AI Studio (Gemini)**, **NVIDIA NIM**, **OpenRouter**, **Groq**, and **Mistral**.
   - **Multi-Model Swarm Rotation (`assignWorkerModels`)**: When `multiModelRotation` is enabled (default `true`), `Kursor 1`–`Kursor 5` are distributed round-robin across distinct active providers and models so concurrent tabs avoid bottlenecking a single rate-limited endpoint.
   - **NVIDIA NIM Lightning Compatibility**: Automatically passes `chat_template_kwargs: { enable_thinking: false }` and omits `response_format` on `nvidia/nemotron-3.5-lightning-30b-a3b` to prevent empty `200` responses while retaining structured JSON prompting.
   - **Lenient JSON Repair & Empty `200` Failover**: `parseJsonResponse` / `repairJsonString` safely quotes unquoted object keys and strips trailing commas before failing over, while empty HTTP `200` payloads are treated as retryable failures that trigger immediate cross-provider failover when `autoFailover` is enabled.
   - Wraps requests in an 18-second (`18000` ms) `AbortController` timeout with per-provider Token-Bucket rate limiting and HTTP `429` exponential backoff.

3. **Self-Healing CDP Driver (`lib/cdp-driver.js`)**:
   - Operates over `chrome.debugger` protocol `1.3` with strict async `isOwnedTab` verification, deduplicated attach/detach tracking, transparent 1x re-attach on transient detach or `chrome://` navigation errors, and `onDetach` cleanup.
   - Includes `navigateAndWaitReady` (race-safe `tabs.onUpdated` listener attached prior to navigation), `clickAt`, `typeText` (trusted `Input.insertText` with optional focus click, clear, micro-delays, and reliable `Enter` submission for search bars), `pressKey`, and adaptive multi-step `smoothScroll` with `Runtime.evaluate` fallback.

4. **Multi-Cursor Vision & Structured Markdown Table DOM Extraction (`content.js`)**:
   - Mounts an isolated `<div id="kursor-vision-root">` Shadow DOM (`position: fixed; inset: 0; pointer-events: none; z-index: 2147483647`) on `document.documentElement`, loading the bundled `fonts/caveat-600.woff2` font locally via `chrome.runtime.getURL`.
   - Renders up to **5 simultaneous worker cursors** plus Commander (`Commander`, `Kursor 1`–`Kursor 5`) with distinct accent pills in handwritten **`Caveat`**, smooth gliding (`260ms cubic-bezier(0.22, 1, 0.36, 1)`), click ripples, and a completion pulse animation (`is-completing`) prior to `CLEAR_OVERLAY` / `CLEAR_OVERLAYS`.
   - **Markdown Table & Consent Extraction**: `scanDom` (`<= 3,500` chars) and `EXTRACT_TEXT` (`<= 6,000` chars) extract structured `<table>` rows as Markdown table lines (`| Cell 1 | Cell 2 |`) alongside clean collapsed prose, and `autoDismissConsentBanners` safely dismisses non-destructive cookie/consent banners without clicking transactional or auth actions.
   - Prunes `scanDom` output to the top **75** visible labeled interactive elements, prioritizing modal dialogs and overlays while masking password inputs (`***`).

5. **Warm Daylight Side Panel UI (`sidepanel.html`, `sidepanel.css`, `sidepanel.js`)**:
   - Built with the **Warm Daylight** design system (`#FAF9F6` canvas, `#FFFFFF` cards, `1px solid #E2E8F0` borders, `#0F172A` ink, `#10B981` emerald, `#0284C7` sky accent) and bundled local typography (`Instrument Serif`, `Plus Jakarta Sans`, and `Caveat` via `@font-face`).
   - Enforces strict MV3 Content Security Policy (`script-src 'self'; object-src 'self';`) with zero inline scripts, zero inline styles, and zero remote font/CDN links.
   - Includes a **1–5 Tabs** selector (`maxParallelTabs`), **Multi-Model Swarm Rotation** and **Auto-close Kursor Agents tabs on finish** toggles, a 5-provider API Key Vault (`0/5`), live worker status cards displaying each worker's assigned model pill and step progress, a compact header **Close Tabs** cleanup button, Web Speech API dictation (`formatVoiceTranscript`) with `?micSetup=1` fallback, and reusable skill macros.

---

## Supported Providers & 13 Preset Models

| Provider | Key Prefix | Preset Models (13 Total) |
|---|---|---|
| **Google AI Studio (Gemini)** | `AIza...` | `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.1-flash-lite` |
| **NVIDIA NIM** | `nvapi-...` | `nvidia/nemotron-3.5-super-vl-120b-a12b`, `nvidia/nemotron-3.5-lightning-30b-a3b` |
| **OpenRouter (Free)** | `sk-or-...` | `nvidia/nemotron-3.5-super-vl:free`, `google/gemma-4-31b-it:free`, `recursive/flint-1.1:free`, `scaledown/toolcall:free`, `meta/muse-ember-1.1:free`, `openrouter/free` |
| **Groq** | `gsk_...` | `llama-3.3-70b-versatile` |
| **Mistral** | — | `mistral-small-latest` |

### Obtaining API Keys

1. **Google AI Studio (`AIza...`)**: Sign in at [Google AI Studio](https://aistudio.google.com/) -> **Get API key** -> **Create API key**.
2. **NVIDIA NIM (`nvapi-...`)**: Sign in at [NVIDIA Build / NIM](https://build.nvidia.com/) -> select a model -> **Get API Key**.
3. **OpenRouter (`sk-or-...`)**: Sign in at [OpenRouter Keys](https://openrouter.ai/keys) -> **Create Key** (models ending in `:free` and `openrouter/free` require zero credit balance).
4. **Groq (`gsk_...`)**: Sign in at [Groq Console](https://console.groq.com/keys) -> **Create API Key**.
5. **Mistral**: Sign in at [Mistral La Plateforme](https://console.mistral.ai/api-keys/) -> **Create new key**.

---

## Installation (Load Unpacked in Chrome)

Requirements: Google Chrome or Chromium **116+** (for MV3 `sidePanel`, `tabGroups`, `alarms`, and `chrome.debugger` `1.3`).

1. Open Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode** in the top-right corner.
3. Click **Load unpacked** and select:
   ```text
   E:\Browser agent
   ```
4. Confirm **Kursor — Autonomous Tab Copilot** loads with zero manifest, CSP, or service worker errors.
5. Click the **Kursor** toolbar icon (`Open Kursor`) or open Chrome's Side Panel selector.

---

## Security & Privacy Guarantees

- **Local-Only Key Storage**: API keys are stored solely in `chrome.storage.local` on your device and sent only to the selected provider endpoint. Session snapshots exclude API keys.
- **Zero Telemetry**: Kursor makes zero analytics, tracking, or third-party server calls beyond the configured LLM provider endpoints (`generativelanguage.googleapis.com`, `integrate.api.nvidia.com`, `openrouter.ai`, `api.groq.com`, `api.mistral.ai`).
- **Strict MV3 Content Security Policy**: Extension pages enforce `script-src 'self'; object-src 'self';` with bundled local `.woff2` fonts in `fonts/`.
- **Password Input Masking**: Non-empty `input[type="password"]` values are masked as `***` during DOM scans.
- **Restricted URL Guards**: `isEligibleUrl` blocks `chrome://`, `devtools://`, `chrome-extension://`, `edge://`, `about:`, and Chrome Web Store domains from script injection, navigation, or debugger attachment.

---

## Development & Verification

Run the built-in Node.js syntax checks and full test suite (zero external dependencies):

```powershell
node --check "E:\Browser agent\background.js"
node --check "E:\Browser agent\content.js"
node --check "E:\Browser agent\sidepanel.js"
node --check "E:\Browser agent\lib\api-router.js"
node --check "E:\Browser agent\lib\cdp-driver.js"
node --test tests/*.mjs
```
