import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { createMockChrome, createMockDom, MockElement } from './mocks.mjs';

const CONTENT_JS_PATH = path.resolve('E:/Browser agent/content.js');

function loadContentScript(domOptions = {}) {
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
    requestAnimationFrame: () => 1, // never invokes callback
    cancelAnimationFrame: () => {},
    window: dom.window,
    document: dom.document,
    location: dom.window.location,
    innerWidth: dom.window.innerWidth,
    innerHeight: dom.window.innerHeight,
    scrollY: dom.window.scrollY,
    pageYOffset: dom.window.pageYOffset,
    getComputedStyle: dom.window.getComputedStyle,
    CSSStyleSheet: dom.CSSStyleSheet,
    chrome: chromeApi
  });
  context.globalThis = context;
  context.self = context;

  vm.runInContext(source, context);
  return {
    api: context.__KURSOR_VISION__,
    legacyApi: context.__SWARM_DOM_VISION__,
    context,
    dom,
    chromeApi,
    source
  };
}

function sendVisionMessage(chromeApi, message) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const returns = chromeApi.runtime.onMessage._emitAsync(message, {}, (res) => {
      settled = true;
      resolve(res);
    });
    const asyncChannel = returns.some((v) => v === true);
    if (!settled && !asyncChannel) {
      const p = returns.find((v) => v && typeof v.then === 'function');
      if (p) {
        p.then(resolve, reject);
      } else {
        setTimeout(() => {
          if (!settled) resolve(undefined);
        }, 20);
      }
    }
  });
}

function countOverlayItems(root) {
  if (!root) return 0;
  return root.querySelectorAll('.swarm-som-badge, .swarm-target-ring, .swarm-action-pill').length;
}

test('scanDom filters hidden, zero-size, offscreen, and #kursor-vision-root elements, clamps cx/cy, and masks passwords', () => {
  const visionHost = new MockElement({
    tagName: 'DIV',
    id: 'kursor-vision-root',
    rect: { left: 0, top: 0, width: 1280, height: 720 }
  });
  const insiderBtn = new MockElement({
    tagName: 'BUTTON',
    text: 'Overlay Internal',
    rect: { left: 20, top: 20, width: 80, height: 30 }
  });
  visionHost.appendChild(insiderBtn);

  const elements = [
    visionHost,
    new MockElement({
      tagName: 'BUTTON',
      text: 'Submit Order',
      rect: { left: 100, top: 50, width: 120, height: 40 }
    }),
    new MockElement({
      tagName: 'INPUT',
      type: 'password',
      value: 'TopSecretPass99',
      placeholder: 'Password',
      rect: { left: 100, top: 110, width: 200, height: 36 }
    }),
    new MockElement({
      tagName: 'INPUT',
      type: 'password',
      value: '',
      placeholder: 'Empty Password',
      rect: { left: 100, top: 160, width: 200, height: 36 }
    }),
    // Partially offscreen left -> cx must be clamped >= 1
    new MockElement({
      tagName: 'A',
      href: 'https://example.com/docs',
      text: 'Partial Left',
      rect: { left: -40, top: 210, width: 70, height: 30 }
    }),
    // Partially offscreen right -> cx must be clamped <= vw - 1
    new MockElement({
      tagName: 'A',
      href: 'https://example.com/more',
      text: 'Partial Right',
      rect: { left: 1250, top: 260, width: 100, height: 30 }
    }),
    // Hidden / excluded elements:
    new MockElement({
      tagName: 'INPUT',
      type: 'hidden',
      value: 'csrf-token',
      rect: { left: 10, top: 10, width: 100, height: 20 }
    }),
    new MockElement({
      tagName: 'BUTTON',
      text: 'Display None',
      rect: { left: 10, top: 300, width: 100, height: 30 },
      computedStyle: { display: 'none' }
    }),
    new MockElement({
      tagName: 'BUTTON',
      text: 'Visibility Hidden',
      rect: { left: 10, top: 340, width: 100, height: 30 },
      computedStyle: { visibility: 'hidden' }
    }),
    new MockElement({
      tagName: 'BUTTON',
      text: 'Opacity Zero',
      rect: { left: 10, top: 380, width: 100, height: 30 },
      computedStyle: { opacity: '0' }
    }),
    new MockElement({
      tagName: 'BUTTON',
      text: 'Zero Size',
      rect: { left: 10, top: 420, width: 2, height: 2 }
    }),
    new MockElement({
      tagName: 'BUTTON',
      text: 'Completely Offscreen',
      rect: { left: 0, top: 800, width: 100, height: 30 }
    })
  ];

  const { api, dom } = loadContentScript({
    url: 'https://shop.example/checkout',
    title: 'Checkout',
    viewport: { width: 1280, height: 720 },
    elements
  });

  const scan = api.scanDom();
  assert.equal(scan.ok, true);
  assert.equal(scan.url, 'https://shop.example/checkout');
  assert.equal(scan.title, 'Checkout');
  assert.equal(scan.elements.length, 5);
  assert.deepEqual(
    Array.from(scan.elements, (e) => e.id),
    [1, 2, 3, 4, 5]
  );

  // Verify password masking
  const pwNonEmpty = scan.elements.find((e) => e.placeholder === 'Password');
  const pwEmpty = scan.elements.find((e) => e.placeholder === 'Empty Password');
  assert.equal(pwNonEmpty.valuePreview, '***');
  assert.equal(pwEmpty.valuePreview, '');
  assert.equal(JSON.stringify(scan).includes('TopSecretPass99'), false);

  // Verify cx/cy clamping to [1, vw - 1] x [1, vh - 1]
  for (const el of scan.elements) {
    assert.ok(el.rect.cx >= 1 && el.rect.cx <= 1279, `cx out of bounds: ${el.rect.cx}`);
    assert.ok(el.rect.cy >= 1 && el.rect.cy <= 719, `cy out of bounds: ${el.rect.cy}`);
  }

  // Verify no <style> leaked into host document.head
  assert.equal(dom.document.head.children.length, 0);
});

test('scanDom defaults to maxElements=75, prioritizes modals/cookie banners, and clears prior badges idempotently on re-scan', () => {
  const buttons = Array.from({ length: 6 }, (_, i) =>
    new MockElement({
      tagName: 'BUTTON',
      text: `Action ${i + 1}`,
      rect: { left: 20, top: 20 + i * 50, width: 100, height: 36 }
    })
  );

  const { api, dom } = loadContentScript({ elements: buttons });

  const capped = api.scanDom({ maxElements: 3 });
  assert.equal(capped.elements.length, 3);

  const host = dom.document.getElementById('kursor-vision-root');
  assert.ok(host, '#kursor-vision-root should exist');
  assert.ok(host.shadowRoot, 'Should use Shadow DOM');
  const countAfterThree = countOverlayItems(host.shadowRoot);
  assert.equal(countAfterThree, 3, 'Should render 3 badges inside Shadow DOM');

  // Verify Caveat woff2 font URL is embedded in Shadow DOM stylesheet
  const adoptedCss = host.shadowRoot.adoptedStyleSheets?.[0]?.cssText || '';
  assert.match(adoptedCss, /fonts\/caveat-600\.woff2/);
  assert.match(adoptedCss, /font-family:\s*'Caveat'/);

  // Remove 5 buttons from page, leaving 1, then re-scan
  for (let i = 1; i < buttons.length; i++) {
    buttons[i].remove();
  }
  const second = api.scanDom();
  assert.equal(second.elements.length, 1);

  const countAfterOne = countOverlayItems(host.shadowRoot);
  assert.equal(
    countAfterOne,
    1,
    `Expected prior badges cleared on re-scan (before=${countAfterThree}, after=${countAfterOne})`
  );

  // Verify default 75-element cap and modal/cookie-consent priority ordering
  const crowded = Array.from({ length: 85 }, (_, i) =>
    new MockElement({
      tagName: 'BUTTON',
      text: `Grid Item ${i + 1}`,
      rect: { left: 10 + (i % 10) * 110, top: 10 + Math.floor(i / 10) * 50, width: 90, height: 30 }
    })
  );
  const dialog = new MockElement({
    tagName: 'DIV',
    attributes: { role: 'dialog', 'aria-modal': 'true' },
    rect: { left: 200, top: 200, width: 400, height: 200 }
  });
  const modalBtn = new MockElement({
    tagName: 'BUTTON',
    text: 'Dismiss Modal',
    rect: { left: 240, top: 260, width: 120, height: 32 }
  });
  dialog.appendChild(modalBtn);

  const cookieBanner = new MockElement({
    tagName: 'DIV',
    id: 'onetrust-banner-sdk',
    className: 'cookie-consent-banner',
    rect: { left: 0, top: 600, width: 1280, height: 120 }
  });
  const acceptCookiesBtn = new MockElement({
    tagName: 'BUTTON',
    text: 'Accept All Cookies',
    rect: { left: 1000, top: 640, width: 160, height: 36 }
  });
  cookieBanner.appendChild(acceptCookiesBtn);

  const { api: crowdedApi } = loadContentScript({ elements: [...crowded, dialog, cookieBanner] });
  const top75 = crowdedApi.scanDom();
  assert.equal(top75.elements.length, 75);
  assert.equal(top75.elements[0].text, 'Dismiss Modal');
  assert.equal(top75.elements[1].text, 'Accept All Cookies');
});

test('computeDomHash is deterministic and sensitive to structural changes', () => {
  const { api } = loadContentScript();
  const baseElements = [
    { tag: 'button', role: '', type: '', text: 'Search', rect: { x: 100, y: 20, w: 80, h: 30 } },
    { tag: 'input', role: '', type: 'text', text: '', rect: { x: 20, y: 20, w: 70, h: 30 } }
  ];

  const h1 = api.computeDomHash('https://example.com/search?q=1', baseElements);
  const h2 = api.computeDomHash('https://example.com/search?q=1', baseElements);
  assert.match(h1, /^[0-9a-f]{8}$/i);
  assert.equal(h1, h2);

  // Structural/content change alters hash
  const changedElements = [
    { tag: 'button', role: '', type: '', text: 'Checkout', rect: { x: 100, y: 20, w: 80, h: 30 } },
    { tag: 'input', role: '', type: 'text', text: '', rect: { x: 20, y: 20, w: 70, h: 30 } }
  ];
  const h3 = api.computeDomHash('https://example.com/search?q=1', changedElements);
  assert.notEqual(h1, h3);

  const h4 = api.computeDomHash('https://example.com/cart', baseElements);
  assert.notEqual(h1, h4);
});

test('computeScrollPercent handles 0, mid-scroll, 100, and non-scrollable pages', () => {
  const { api: nonScrollable } = loadContentScript({
    viewport: { width: 1280, height: 720 },
    scrollY: 0,
    scrollHeight: 720
  });
  assert.equal(nonScrollable.computeScrollPercent(), 0);

  const { api: top } = loadContentScript({
    viewport: { width: 1280, height: 500 },
    scrollY: 0,
    scrollHeight: 1500
  });
  assert.equal(top.computeScrollPercent(), 0);

  const { api: mid } = loadContentScript({
    viewport: { width: 1280, height: 500 },
    scrollY: 500,
    scrollHeight: 1500
  });
  assert.equal(mid.computeScrollPercent(), 50);

  const { api: bottom } = loadContentScript({
    viewport: { width: 1280, height: 500 },
    scrollY: 1000,
    scrollHeight: 1500
  });
  assert.equal(bottom.computeScrollPercent(), 100);
});

test('HIGHLIGHT_TARGET resolves without rAF, CLEAR_OVERLAY clears Shadow DOM, and window.__kursorInjected makes re-injection idempotent', async () => {
  const btn = new MockElement({
    tagName: 'BUTTON',
    text: 'Run',
    rect: { left: 40, top: 40, width: 90, height: 32 }
  });
  const { context, dom, chromeApi, source } = loadContentScript({ elements: [btn] });
  assert.equal(context.window.__kursorInjected, true);

  const scanRes = await sendVisionMessage(chromeApi, { type: 'SCAN_DOM' });
  assert.equal(scanRes.ok, true);
  assert.equal(scanRes.elements.length, 1);

  const hlRes = await sendVisionMessage(chromeApi, {
    type: 'HIGHLIGHT_TARGET',
    payload: {
      elementId: 1,
      actionLabel: 'Click #1',
      rect: scanRes.elements[0].rect
    }
  });
  assert.equal(hlRes.ok, true);

  const host = dom.document.getElementById('kursor-vision-root');
  assert.ok(countOverlayItems(host.shadowRoot) > 0);

  const clearRes = await sendVisionMessage(chromeApi, { type: 'CLEAR_OVERLAY' });
  assert.equal(clearRes.ok, true);
  assert.equal(countOverlayItems(host.shadowRoot), 0);

  // Re-injecting content.js should not duplicate chrome.runtime.onMessage listeners
  const listenersBefore = chromeApi.runtime.onMessage._count();
  vm.runInContext(source, context);
  const listenersAfter = chromeApi.runtime.onMessage._count();
  assert.equal(listenersAfter, listenersBefore);
});

test('SWARM_TASK_START renders immediate 50vw/45vh cursor with Kursor 1/2/3 & Commander labels and persists across SCAN_DOM', async () => {
  const btn = new MockElement({
    tagName: 'BUTTON',
    text: 'Search',
    rect: { left: 120, top: 180, width: 100, height: 36 }
  });
  const { dom, chromeApi } = loadContentScript({
    viewport: { width: 1280, height: 720 },
    elements: [btn]
  });

  const startRes = await sendVisionMessage(chromeApi, {
    type: 'SWARM_TASK_START',
    payload: { agentId: 'worker-2', actionLabel: 'Reading page' }
  });
  assert.equal(startRes.ok, true);
  assert.equal(startRes.x, 640); // 50vw of 1280
  assert.equal(startRes.y, 324); // 45vh of 720
  assert.equal(startRes.agentLabel, 'Kursor 2');

  // SCAN_DOM preserves active cursor while refreshing badges
  await sendVisionMessage(chromeApi, { type: 'SCAN_DOM' });
  const host = dom.document.getElementById('kursor-vision-root');
  const cursorNodes = host.shadowRoot.querySelectorAll('.swarm-agent-cursor');
  assert.equal(cursorNodes.length, 1);
  assert.match(cursorNodes[0].querySelector('.swarm-cursor-pill-text').textContent, /^Kursor 2 • Reading page/);

  const moveRes = await sendVisionMessage(chromeApi, {
    type: 'SWARM_CURSOR_MOVE',
    payload: { agentId: 'worker-2', elementId: 1, actionLabel: 'Clicking "Search"' }
  });
  assert.equal(moveRes.ok, true);
  assert.equal(moveRes.x, 170);
  assert.equal(moveRes.y, 198);

  const cmdStart = await sendVisionMessage(chromeApi, {
    type: 'SWARM_TASK_START',
    payload: { agentId: 'commander', actionLabel: 'Planning' }
  });
  assert.equal(cmdStart.agentLabel, 'Commander');
});

test('scanDom includes collapsed pageText (max 3500 chars) and EXTRACT_TEXT returns up to 6000 chars', async () => {
  const longSegment = 'Population 2026: 14,200,000. '.repeat(300); // ~8,700 chars
  const article = new MockElement({
    tagName: 'ARTICLE',
    text: `  Summary\n\n  Table   ${longSegment}  `
  });
  const { api, chromeApi } = loadContentScript({
    viewport: { width: 1280, height: 720 },
    elements: [article]
  });

  const scanRes = api.scanDom();
  assert.equal(scanRes.ok, true);
  assert.equal(typeof scanRes.pageText, 'string');
  assert.ok(scanRes.pageText.length > 0 && scanRes.pageText.length <= 3500);
  assert.ok(scanRes.pageText.startsWith('Summary Table Population 2026: 14,200,000.'));
  assert.doesNotMatch(scanRes.pageText, /\s{2,}/, 'pageText must collapse whitespace');

  const extractRes = await sendVisionMessage(chromeApi, { type: 'EXTRACT_TEXT' });
  assert.equal(extractRes.ok, true);
  assert.equal(typeof extractRes.pageText, 'string');
  assert.ok(extractRes.pageText.length > 3500 && extractRes.pageText.length <= 6000);
});

test('supports 6 simultaneous cursors (Commander + Kursor 1..5), completion pulse on SWARM_TASK_END, and CLEAR_OVERLAYS', async () => {
  const { dom, chromeApi } = loadContentScript({
    viewport: { width: 1280, height: 720 }
  });

  const agents = [
    { agentId: 'commander', expectedLabel: 'Commander', x: 100, y: 100, actionLabel: 'Coordinating' },
    { agentId: 'worker-1', expectedLabel: 'Kursor 1', x: 220, y: 150, actionLabel: 'Tab 1' },
    { agentId: 'worker-2', expectedLabel: 'Kursor 2', x: 340, y: 200, actionLabel: 'Tab 2' },
    { agentId: 'worker-3', expectedLabel: 'Kursor 3', x: 460, y: 250, actionLabel: 'Tab 3' },
    { agentId: 'worker-4', expectedLabel: 'Kursor 4', x: 580, y: 300, actionLabel: 'Tab 4' },
    { agentId: 'worker-5', expectedLabel: 'Kursor 5', x: 700, y: 350, actionLabel: 'Tab 5' }
  ];

  for (const agent of agents) {
    const res = await sendVisionMessage(chromeApi, {
      type: 'SWARM_TASK_START',
      payload: {
        agentId: agent.agentId,
        x: agent.x,
        y: agent.y,
        actionLabel: agent.actionLabel
      }
    });
    assert.equal(res.ok, true);
    assert.equal(res.agentLabel, agent.expectedLabel);
  }

  const host = dom.document.getElementById('kursor-vision-root');
  const cursors = host.shadowRoot.querySelectorAll('.swarm-agent-cursor');
  assert.equal(cursors.length, 6, 'Should render Commander and Kursor 1..5 simultaneously');

  const pillTexts = cursors.map((c) => c.querySelector('.swarm-cursor-pill-text').textContent);
  for (const agent of agents) {
    assert.ok(
      pillTexts.some((t) => t === `${agent.expectedLabel} • ${agent.actionLabel}`),
      `Missing cursor pill for ${agent.expectedLabel}`
    );
  }

  // Distinct accent colors for worker-1..worker-5 and commander
  const colors = new Set(cursors.map((c) => c.querySelector('.swarm-cursor-pill').style.background));
  assert.equal(colors.size, 6, 'All 6 cursors should have distinct accent colors');

  // SWARM_TASK_END triggers .is-completing pulse on target worker without wiping other cursors
  const endRes = await sendVisionMessage(chromeApi, {
    type: 'SWARM_TASK_END',
    payload: { agentId: 'worker-5', fadeOut: true }
  });
  assert.equal(endRes.ok, true);
  const worker5Cursor = host.shadowRoot.querySelector('[data-swarm-cursor="worker-5"]');
  assert.ok(worker5Cursor, 'worker-5 cursor pulses before fading out');
  assert.ok(
    worker5Cursor.className.split(/\s+/).includes('is-completing'),
    'SWARM_TASK_END should apply is-completing pulse class'
  );
  assert.equal(host.shadowRoot.querySelectorAll('.swarm-agent-cursor').length, 6);

  // CLEAR_OVERLAYS (default fadeOut: true) triggers completion pulse across remaining cursors
  const clearFadeRes = await sendVisionMessage(chromeApi, {
    type: 'CLEAR_OVERLAYS',
    payload: { fadeOut: true }
  });
  assert.equal(clearFadeRes.ok, true);
  assert.equal(clearFadeRes.completing, true);
  const completingCursors = host.shadowRoot.querySelectorAll('.is-completing');
  assert.equal(completingCursors.length, 6);

  // CLEAR_OVERLAYS with fadeOut: false removes all cursors immediately
  const clearImmediateRes = await sendVisionMessage(chromeApi, {
    type: 'CLEAR_OVERLAYS',
    payload: { fadeOut: false }
  });
  assert.equal(clearImmediateRes.ok, true);
  assert.equal(host.shadowRoot.querySelectorAll('.swarm-agent-cursor').length, 0);
});

test('scanDom and EXTRACT_TEXT format tables as Markdown without consecutive whitespace violations', async () => {
  const main = new MockElement({ tagName: 'MAIN' });
  const intro = new MockElement({
    tagName: 'P',
    text: '  Benchmark   Results   Overview  '
  });

  const table = new MockElement({ tagName: 'TABLE' });
  const thead = new MockElement({ tagName: 'THEAD' });
  const headRow = new MockElement({ tagName: 'TR' });
  headRow.appendChild(new MockElement({ tagName: 'TH', text: '  Model   Name ' }));
  headRow.appendChild(new MockElement({ tagName: 'TH', text: 'Latency' }));
  headRow.appendChild(new MockElement({ tagName: 'TH', text: 'Notes' }));
  thead.appendChild(headRow);

  const tbody = new MockElement({ tagName: 'TBODY' });
  const row1 = new MockElement({ tagName: 'TR' });
  row1.appendChild(new MockElement({ tagName: 'TD', text: 'Nemotron   30B' }));
  row1.appendChild(new MockElement({ tagName: 'TD', text: '420ms' }));
  row1.appendChild(new MockElement({ tagName: 'TD', text: '' })); // empty cell -> '-'
  const row2 = new MockElement({ tagName: 'TR' });
  row2.appendChild(new MockElement({ tagName: 'TD', text: 'Gemini   Flash' }));
  row2.appendChild(new MockElement({ tagName: 'TD', text: '310ms' }));
  row2.appendChild(new MockElement({ tagName: 'TD', text: 'Vision   OK' }));
  tbody.appendChild(row1);
  tbody.appendChild(row2);

  table.appendChild(thead);
  table.appendChild(tbody);
  main.appendChild(intro);
  main.appendChild(table);

  const longProse = new MockElement({
    tagName: 'P',
    text: 'Detailed metric row. '.repeat(260) // ~5460 chars
  });
  main.appendChild(longProse);

  const { api, chromeApi } = loadContentScript({
    viewport: { width: 1280, height: 720 },
    elements: [main]
  });

  const scanRes = api.scanDom();
  assert.equal(scanRes.ok, true);
  assert.ok(scanRes.pageText.length <= 3500);
  assert.ok(scanRes.pageText.includes('| Model Name | Latency | Notes |'));
  assert.ok(scanRes.pageText.includes('| --- | --- | --- |'));
  assert.ok(scanRes.pageText.includes('| Nemotron 30B | 420ms | - |'));
  assert.ok(scanRes.pageText.includes('| Gemini Flash | 310ms | Vision OK |'));
  assert.doesNotMatch(scanRes.pageText, /\s{2,}/, 'scanDom pageText must have zero consecutive whitespace');

  const extractRes = await sendVisionMessage(chromeApi, { type: 'EXTRACT_TEXT' });
  assert.equal(extractRes.ok, true);
  assert.ok(extractRes.pageText.length > 3500 && extractRes.pageText.length <= 6000);
  assert.ok(extractRes.pageText.includes('| Model Name | Latency | Notes |'));
  assert.doesNotMatch(extractRes.pageText, /\s{2,}/, 'EXTRACT_TEXT pageText must have zero consecutive whitespace');
});

test('auto-dismisses non-destructive consent banners once, ignores destructive buttons, and respects autoDismissConsent:false', async () => {
  let safeClicks = 0;
  let destructiveClicks = 0;

  const cookieBanner = new MockElement({
    tagName: 'DIV',
    id: 'cookie-consent-banner',
    className: 'cookie-notice',
    rect: { left: 0, top: 580, width: 1280, height: 140 }
  });
  const managePrefsBtn = new MockElement({
    tagName: 'BUTTON',
    text: 'Manage Preferences',
    rect: { left: 820, top: 620, width: 140, height: 36 }
  });
  managePrefsBtn.click = () => {
    destructiveClicks++;
  };
  const acceptAllBtn = new MockElement({
    tagName: 'BUTTON',
    text: 'Accept All',
    rect: { left: 1000, top: 620, width: 140, height: 36 }
  });
  acceptAllBtn.click = () => {
    safeClicks++;
  };
  cookieBanner.appendChild(managePrefsBtn);
  cookieBanner.appendChild(acceptAllBtn);

  const accountDialog = new MockElement({
    tagName: 'DIV',
    attributes: { role: 'dialog', 'aria-modal': 'true' },
    rect: { left: 300, top: 200, width: 500, height: 300 }
  });
  const deleteAccountBtn = new MockElement({
    tagName: 'BUTTON',
    text: 'Delete Account',
    rect: { left: 340, top: 360, width: 140, height: 36 }
  });
  deleteAccountBtn.click = () => {
    destructiveClicks++;
  };
  const checkoutBtn = new MockElement({
    tagName: 'BUTTON',
    text: 'Checkout',
    rect: { left: 500, top: 360, width: 140, height: 36 }
  });
  checkoutBtn.click = () => {
    destructiveClicks++;
  };
  accountDialog.appendChild(deleteAccountBtn);
  accountDialog.appendChild(checkoutBtn);

  const { api, chromeApi } = loadContentScript({
    elements: [cookieBanner, accountDialog]
  });

  // autoDismissConsent: false must skip dismissal completely
  const skippedScan = api.scanDom({ autoDismissConsent: false });
  assert.equal(skippedScan.dismissedConsentCount, 0);
  assert.equal(safeClicks, 0);
  assert.equal(destructiveClicks, 0);

  const skippedExtract = await sendVisionMessage(chromeApi, {
    type: 'EXTRACT_TEXT',
    options: { autoDismissConsent: false }
  });
  assert.equal(skippedExtract.ok, true);
  assert.equal(safeClicks, 0);

  // Enabled scanDom dismisses safe consent button exactly once and ignores destructive buttons
  const firstScan = api.scanDom();
  assert.equal(firstScan.dismissedConsentCount, 1);
  assert.equal(safeClicks, 1);
  assert.equal(destructiveClicks, 0);

  // Subsequent scanDom does not click the same button instance twice
  const secondScan = api.scanDom();
  assert.equal(secondScan.dismissedConsentCount, 0);
  assert.equal(safeClicks, 1);
  assert.equal(destructiveClicks, 0);
});
