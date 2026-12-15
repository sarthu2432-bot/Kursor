import test from 'node:test';
import assert from 'node:assert/strict';

import { CdpDriver, createCdpDriver } from '../lib/cdp-driver.js';
import { createMockChrome } from './mocks.mjs';

test('CdpDriver.attach deduplicates concurrent attaches and cleans up on onDetach', async () => {
  const chromeApi = createMockChrome();
  const driver = createCdpDriver(chromeApi);

  await Promise.all([driver.attach(1), driver.attach(1), driver.attach(1)]);
  assert.equal(chromeApi._calls.debuggerAttach.length, 1);
  assert.deepEqual(chromeApi._calls.debuggerAttach[0], {
    target: { tabId: 1 },
    requiredVersion: '1.3'
  });

  // Already attached -> no second attach call
  await driver.attach(1);
  assert.equal(chromeApi._calls.debuggerAttach.length, 1);

  // External detach clears state so next attach re-attaches
  chromeApi.debugger.onDetach._emit({ tabId: 1 }, 'canceled_by_user');
  await driver.attach(1);
  assert.equal(chromeApi._calls.debuggerAttach.length, 2);
});

test('CdpDriver.detach ignores unattached error and detachAll cleans up orphaned targets', async () => {
  const chromeApi = createMockChrome({
    orphanTargets: [
      { tabId: 77, attached: true, url: 'https://orphan.example' },
      { tabId: 88, attached: false, url: 'https://unattached.example' }
    ]
  });
  const driver = new CdpDriver(chromeApi);

  // Detaching unattached tab must resolve cleanly without throwing
  await assert.doesNotReject(() => driver.detach(999));

  await driver.attach(1);
  await driver.detachAll();

  const detachedTabIds = chromeApi._calls.debuggerDetach.map((c) => c.target.tabId);
  assert.ok(detachedTabIds.includes(1), 'Should detach tracked tab 1');
  assert.ok(detachedTabIds.includes(77), 'Should detach orphaned attached target 77');
  assert.ok(!detachedTabIds.includes(88), 'Should not detach already-unattached target 88');
});

test('CdpDriver.clickAt dispatches mouseMoved, mousePressed, and mouseReleased', async () => {
  const chromeApi = createMockChrome();
  const driver = createCdpDriver(chromeApi);

  await driver.clickAt(1, 240, 180);

  const mouseEvents = chromeApi._calls.debuggerCommands.filter(
    (c) => c.method === 'Input.dispatchMouseEvent'
  );
  assert.deepEqual(
    mouseEvents.map((e) => e.params.type),
    ['mouseMoved', 'mousePressed', 'mouseReleased']
  );
  assert.equal(mouseEvents[1].params.button, 'left');
  assert.equal(mouseEvents[1].params.x, 240);
  assert.equal(mouseEvents[1].params.y, 180);
  assert.equal(mouseEvents[2].params.button, 'left');
});

test('CdpDriver.typeText focuses targetCoords if given and sends Input.insertText', async () => {
  const chromeApi = createMockChrome();
  const driver = createCdpDriver(chromeApi);

  await driver.typeText(1, 'hello swarm', { cx: 120, cy: 64 });

  const cmds = chromeApi._calls.debuggerCommands;
  const moveIdx = cmds.findIndex(
    (c) => c.method === 'Input.dispatchMouseEvent' && c.params.type === 'mouseReleased'
  );
  const insertIdx = cmds.findIndex((c) => c.method === 'Input.insertText');
  assert.ok(moveIdx !== -1, 'Should click to focus before inserting text');
  assert.ok(insertIdx > moveIdx, 'Input.insertText should happen after focus click');
  assert.equal(cmds[insertIdx].params.text, 'hello swarm');

  chromeApi._calls.debuggerCommands.length = 0;
  await driver.typeText(1, 'direct text');
  assert.equal(chromeApi._calls.debuggerCommands.length, 1);
  assert.equal(chromeApi._calls.debuggerCommands[0].method, 'Input.insertText');
  assert.equal(chromeApi._calls.debuggerCommands[0].params.text, 'direct text');
});

test('CdpDriver.pressKey handles Enter, Escape, Ctrl+A, and Ctrl+A+Backspace', async () => {
  const chromeApi = createMockChrome();
  const driver = createCdpDriver(chromeApi);

  await driver.pressKey(1, 'Enter');
  let keyCmds = chromeApi._calls.debuggerCommands.filter(
    (c) => c.method === 'Input.dispatchKeyEvent'
  );
  assert.ok(
    keyCmds.some(
      (c) =>
        c.params.key === 'Enter' &&
        c.params.code === 'Enter' &&
        c.params.windowsVirtualKeyCode === 13 &&
        c.params.text === '\r'
    )
  );
  assert.ok(keyCmds.some((c) => c.params.type === 'keyUp' && c.params.key === 'Enter'));

  chromeApi._calls.debuggerCommands.length = 0;
  await driver.pressKey(1, 'Escape');
  keyCmds = chromeApi._calls.debuggerCommands.filter(
    (c) => c.method === 'Input.dispatchKeyEvent'
  );
  assert.ok(
    keyCmds.some(
      (c) =>
        c.params.key === 'Escape' &&
        c.params.code === 'Escape' &&
        c.params.windowsVirtualKeyCode === 27
    )
  );

  chromeApi._calls.debuggerCommands.length = 0;
  await driver.pressKey(1, 'Ctrl+A');
  keyCmds = chromeApi._calls.debuggerCommands.filter(
    (c) => c.method === 'Input.dispatchKeyEvent'
  );
  assert.ok(
    keyCmds.some(
      (c) =>
        c.params.modifiers === 2 &&
        c.params.key === 'a' &&
        c.params.code === 'KeyA' &&
        c.params.windowsVirtualKeyCode === 65
    )
  );

  chromeApi._calls.debuggerCommands.length = 0;
  await driver.pressKey(1, 'Ctrl+A+Backspace');
  keyCmds = chromeApi._calls.debuggerCommands.filter(
    (c) => c.method === 'Input.dispatchKeyEvent'
  );
  const ctrlAIdx = keyCmds.findIndex(
    (c) => c.params.modifiers === 2 && c.params.code === 'KeyA'
  );
  const backspaceIdx = keyCmds.findIndex(
    (c) => c.params.key === 'Backspace' && c.params.windowsVirtualKeyCode === 8
  );
  assert.ok(ctrlAIdx !== -1, 'Should dispatch Ctrl+A');
  assert.ok(backspaceIdx > ctrlAIdx, 'Should dispatch Backspace after Ctrl+A');
});

test('CdpDriver.smoothScroll uses mouseWheel, falls back to Runtime.evaluate, and never hangs on throttled rAF', async () => {
  const origRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => 1; // never invokes callback (simulates throttled background tab)

  try {
    const chromeApi = createMockChrome();
    const driver = createCdpDriver(chromeApi);

    await driver.smoothScroll(1, 'down');
    await driver.smoothScroll(1, 'up');
    await driver.smoothScroll(1, 300);

    const wheelCmds = chromeApi._calls.debuggerCommands.filter(
      (c) => c.method === 'Input.dispatchMouseEvent' && c.params.type === 'mouseWheel'
    );
    assert.equal(wheelCmds.length, 3);
    assert.equal(wheelCmds[0].params.deltaY, 520);
    assert.equal(wheelCmds[1].params.deltaY, -520);
    assert.equal(wheelCmds[2].params.deltaY, 300);

    // Fallback when mouseWheel fails
    const fallbackChrome = createMockChrome({
      onDebuggerCommand(entry) {
        if (entry.method === 'Input.dispatchMouseEvent' && entry.params.type === 'mouseWheel') {
          throw new Error('mouseWheel unsupported');
        }
        return {};
      }
    });
    const fallbackDriver = createCdpDriver(fallbackChrome);
    await fallbackDriver.smoothScroll(1, 'down');

    const evalCmds = fallbackChrome._calls.debuggerCommands.filter(
      (c) => c.method === 'Runtime.evaluate'
    );
    assert.equal(evalCmds.length, 1);
    assert.ok(evalCmds[0].params.expression.includes('scrollBy'));
  } finally {
    if (origRaf === undefined) {
      delete globalThis.requestAnimationFrame;
    } else {
      globalThis.requestAnimationFrame = origRaf;
    }
  }
});

test('CdpDriver enforces strict tab ownership via ownedTabIds and isOwnedTab without attaching to unowned tabs', async () => {
  const chromeApi = createMockChrome();
  const owned = new Set([1]);
  const driver = createCdpDriver(chromeApi, {
    ownedTabIds: owned,
    isOwnedTab: (tabId) => owned.has(tabId)
  });

  await assert.rejects(
    () => driver.attach(999),
    (err) => err?.code === 'UNOWNED_TAB_BLOCKED' && /unowned tabId 999/i.test(err.message)
  );
  await assert.rejects(() => driver.clickAt(999, 50, 60), (err) => err?.code === 'UNOWNED_TAB_BLOCKED');
  await assert.rejects(() => driver.typeText(999, 'secret'), (err) => err?.code === 'UNOWNED_TAB_BLOCKED');
  await assert.rejects(() => driver.pressKey(999, 'Enter'), (err) => err?.code === 'UNOWNED_TAB_BLOCKED');
  await assert.rejects(() => driver.smoothScroll(999, 'down'), (err) => err?.code === 'UNOWNED_TAB_BLOCKED');
  assert.equal(chromeApi._calls.debuggerAttach.length, 0);

  await driver.clickAt(1, 100, 120);
  assert.equal(chromeApi._calls.debuggerAttach.length, 1);

  driver.setOwnedTabValidator((tabId) => tabId === 2);
  await assert.rejects(() => driver.sendCommand(1, 'Runtime.evaluate', { expression: '1' }), (err) => err?.code === 'UNOWNED_TAB_BLOCKED');
  await driver.attach(2);
  assert.equal(driver.attachedTabs.has(2), true);
});

test('CdpDriver.typeText supports clear:true and pressKey supports Tab, Shift+Tab, Space, and Ctrl+A+Delete', async () => {
  const chromeApi = createMockChrome();
  const driver = createCdpDriver(chromeApi);

  await driver.typeText(1, 'replacement', { cx: 80, cy: 40 }, { clear: true });
  const cmds = chromeApi._calls.debuggerCommands;
  const clearCtrlAIdx = cmds.findIndex(
    (c) => c.method === 'Input.dispatchKeyEvent' && c.params.modifiers === 2 && c.params.code === 'KeyA'
  );
  const clearBackspaceIdx = cmds.findIndex(
    (c) => c.method === 'Input.dispatchKeyEvent' && c.params.key === 'Backspace'
  );
  const insertIdx = cmds.findIndex(
    (c) => c.method === 'Input.insertText' && c.params.text === 'replacement'
  );
  assert.ok(clearCtrlAIdx !== -1 && clearBackspaceIdx > clearCtrlAIdx && insertIdx > clearBackspaceIdx);

  chromeApi._calls.debuggerCommands.length = 0;
  await driver.pressKey(1, 'Shift+Tab');
  await driver.pressKey(1, 'Space');
  await driver.pressKey(1, 'Ctrl+A+Delete');
  const keys = chromeApi._calls.debuggerCommands.filter((c) => c.method === 'Input.dispatchKeyEvent');
  assert.ok(keys.some((c) => c.params.key === 'Tab' && c.params.modifiers === 8));
  assert.ok(keys.some((c) => c.params.code === 'Space' && c.params.text === ' '));
  assert.ok(keys.some((c) => c.params.key === 'Delete' && c.params.windowsVirtualKeyCode === 46));
});

test('CdpDriver awaits async isOwnedTab fallback and rehydrates shared ownedTabIds', async () => {
  const chromeApi = createMockChrome();
  const sharedOwned = new Set();
  const driver = createCdpDriver(chromeApi, {
    ownedTabIds: sharedOwned,
    isOwnedTab: async (tabId) => {
      await new Promise((r) => setTimeout(r, 5));
      if (tabId === 42) {
        sharedOwned.add(42);
        return true;
      }
      return false;
    }
  });

  await driver.clickAt(42, 15, 25);
  assert.equal(sharedOwned.has(42), true);
  assert.equal(chromeApi._calls.debuggerAttach.length, 1);

  await assert.rejects(
    () => driver.clickAt(777, 15, 25),
    (err) => err?.code === 'UNOWNED_TAB_BLOCKED' && /Blocked CDP access to unowned tabId 777/i.test(err.message)
  );
  assert.equal(chromeApi._calls.debuggerAttach.length, 1);
});

test('CdpDriver.sendCommand auto-attaches owned tabs and attach ignores already-attached errors', async () => {
  const chromeApi = createMockChrome();
  const driver = createCdpDriver(chromeApi, { ownedTabIds: new Set([12]) });

  assert.equal(driver.attachedTabs.has(12), false);
  await driver.sendCommand(12, 'Runtime.evaluate', { expression: '1 + 1' });
  assert.equal(driver.attachedTabs.has(12), true);
  assert.equal(chromeApi._calls.debuggerAttach.length, 1);
  assert.equal(chromeApi._calls.debuggerCommands.length, 1);

  // If chrome.debugger.attach throws "Another debugger is already attached", attach resolves cleanly
  const alreadyAttachedChrome = createMockChrome();
  const origAttach = alreadyAttachedChrome.debugger.attach.bind(alreadyAttachedChrome.debugger);
  alreadyAttachedChrome.debugger.attach = async (target, version) => {
    await origAttach(target, version);
    throw new Error(`Another debugger is already attached to the tab with id: ${target.tabId}.`);
  };
  const alreadyDriver = createCdpDriver(alreadyAttachedChrome, { ownedTabIds: new Set([15]) });
  await assert.doesNotReject(() => alreadyDriver.attach(15));
  assert.equal(alreadyDriver.attachedTabs.has(15), true);
});

test('CdpDriver.sendCommand transparently re-attaches and retries once on detached or chrome:// URL errors', async () => {
  let commandAttempts = 0;
  const chromeApi = createMockChrome({
    onDebuggerCommand(entry) {
      commandAttempts++;
      if (commandAttempts === 1) {
        chromeApi._attachedTabs.delete(entry.tabId);
        throw new Error('Debugger is not attached to the tab with id: 1.');
      }
      if (commandAttempts === 3) {
        chromeApi._attachedTabs.delete(entry.tabId);
        throw new Error('Cannot access a chrome:// URL');
      }
      return { ok: true, attempt: commandAttempts };
    }
  });
  const driver = createCdpDriver(chromeApi, { ownedTabIds: new Set([1]) });

  // Pre-attach tab 1, then trigger "Debugger is not attached" on 1st sendCommand -> re-attach & retry once
  await driver.attach(1);
  assert.equal(chromeApi._calls.debuggerAttach.length, 1);

  const firstResult = await driver.sendCommand(1, 'Input.insertText', { text: 'hello' });
  assert.deepEqual(firstResult, { ok: true, attempt: 2 });
  assert.equal(chromeApi._calls.debuggerAttach.length, 2, 'Should re-attach once on detached error');
  assert.equal(driver.attachedTabs.has(1), true);

  // Trigger transient "Cannot access a chrome:// URL" -> re-attach & retry once
  const secondResult = await driver.sendCommand(1, 'Input.insertText', { text: 'world' });
  assert.deepEqual(secondResult, { ok: true, attempt: 4 });
  assert.equal(chromeApi._calls.debuggerAttach.length, 3, 'Should re-attach once on transient chrome:// URL error');

  // If retry ALSO fails with detached error, do not loop infinitely and clear attachedTabs
  const alwaysFailChrome = createMockChrome({
    onDebuggerCommand(entry) {
      alwaysFailChrome._attachedTabs.delete(entry.tabId);
      throw new Error('Debugger is not attached to the tab with id: 1.');
    }
  });
  const failDriver = createCdpDriver(alwaysFailChrome, { ownedTabIds: new Set([1]) });
  await assert.rejects(
    () => failDriver.sendCommand(1, 'Input.insertText', { text: 'fail' }),
    /Debugger is not attached/
  );
  assert.equal(alwaysFailChrome._calls.debuggerAttach.length, 2, 'Should only re-attach once on retry');
  assert.equal(alwaysFailChrome._calls.debuggerCommands.length, 2, 'Should only retry sendCommand once');
  assert.equal(failDriver.attachedTabs.has(1), false);
});

test('CdpDriver.navigateAndWaitReady enforces ownedTabIds, validates URLs, waits for load complete, and cleans up listeners', async () => {
  // 1. Owned tab enforcement & URL validation
  const owned = new Set([1]);
  const chromeDelayed = createMockChrome({ newTabLoadDelayMs: 25 });
  const driver = createCdpDriver(chromeDelayed, { ownedTabIds: owned });

  await assert.rejects(
    () => driver.navigateAndWaitReady(999, 'https://example.com'),
    (err) => err?.code === 'UNOWNED_TAB_BLOCKED'
  );
  assert.equal(chromeDelayed._calls.tabsUpdate.length, 0);

  await assert.rejects(() => driver.navigateAndWaitReady(1, ''), /non-empty/i);
  await assert.rejects(() => driver.navigateAndWaitReady(1, 'not-a-valid-url'), /Invalid URL/i);
  await assert.rejects(() => driver.navigateAndWaitReady(1, 'chrome://settings'), /Unsupported URL protocol/i);
  await assert.rejects(() => driver.navigateAndWaitReady(1, 'javascript:alert(1)'), /Unsupported URL protocol/i);

  // 2. Async tabs.update + onUpdated wait & listener cleanup
  const listenersBefore = chromeDelayed.tabs.onUpdated._count();
  const completedTab = await driver.navigateAndWaitReady(1, 'https://docs.example.com/guide', {
    timeoutMs: 1000,
    settleMs: 0
  });
  assert.equal(completedTab.url, 'https://docs.example.com/guide');
  assert.equal(completedTab.status, 'complete');
  assert.equal(chromeDelayed._calls.tabsUpdate.length, 1);
  assert.equal(chromeDelayed.tabs.onUpdated._count(), listenersBefore, 'onUpdated listener must be cleaned up');

  // 3. Synchronous tabs.update (newTabLoadDelayMs: 0) resolves immediately without missing onUpdated
  const syncChrome = createMockChrome({ newTabLoadDelayMs: 0 });
  const syncDriver = createCdpDriver(syncChrome, { ownedTabIds: new Set([1]) });
  const syncTab = await syncDriver.navigateAndWaitReady(1, 'https://sync.example.com', {
    timeoutMs: 500,
    settleMs: 0
  });
  assert.equal(syncTab.url, 'https://sync.example.com');
  assert.equal(syncTab.status, 'complete');

  // 4. Page.navigate fallback when chrome.tabs.update is unavailable
  const fallbackChrome = createMockChrome({ newTabLoadDelayMs: 0 });
  delete fallbackChrome.tabs.update;
  const fallbackDriver = createCdpDriver(fallbackChrome, { ownedTabIds: new Set([1]) });
  const fallbackRes = await fallbackDriver.navigateAndWaitReady(1, 'https://fallback.example.com', {
    settleMs: 0
  });
  assert.equal(fallbackRes.status, 'complete');
  assert.ok(
    fallbackChrome._calls.debuggerCommands.some(
      (c) => c.method === 'Page.navigate' && c.params.url === 'https://fallback.example.com'
    )
  );

  // 5. AbortSignal cancellation
  const abortChrome = createMockChrome({ newTabLoadDelayMs: 100 });
  const abortDriver = createCdpDriver(abortChrome, { ownedTabIds: new Set([1]) });
  const ac = new AbortController();
  const navPromise = abortDriver.navigateAndWaitReady(1, 'https://abort.example.com', {
    signal: ac.signal,
    timeoutMs: 1000,
    settleMs: 0
  });
  ac.abort();
  await assert.rejects(navPromise, (err) => err?.name === 'AbortError');
});

test('CdpDriver.typeText with pressEnter: true dispatches Enter after Input.insertText and supports clear+focus', async () => {
  const chromeApi = createMockChrome();
  const driver = createCdpDriver(chromeApi, { ownedTabIds: new Set([1]) });

  await driver.typeText(1, 'webgpu benchmarks', { cx: 300, cy: 80 }, {
    clear: true,
    pressEnter: true,
    microDelayMs: 0,
    enterDelayMs: 0
  });

  const cmds = chromeApi._calls.debuggerCommands;
  const focusIdx = cmds.findIndex(
    (c) => c.method === 'Input.dispatchMouseEvent' && c.params.type === 'mouseReleased'
  );
  const backspaceIdx = cmds.findIndex(
    (c) => c.method === 'Input.dispatchKeyEvent' && c.params.key === 'Backspace'
  );
  const insertIdx = cmds.findIndex(
    (c) => c.method === 'Input.insertText' && c.params.text === 'webgpu benchmarks'
  );
  const enterDownIdx = cmds.findIndex(
    (c, idx) =>
      idx > insertIdx &&
      c.method === 'Input.dispatchKeyEvent' &&
      c.params.type === 'rawKeyDown' &&
      c.params.key === 'Enter'
  );
  const enterUpIdx = cmds.findIndex(
    (c, idx) =>
      idx > enterDownIdx &&
      c.method === 'Input.dispatchKeyEvent' &&
      c.params.type === 'keyUp' &&
      c.params.key === 'Enter'
  );

  assert.ok(focusIdx !== -1 && backspaceIdx > focusIdx && insertIdx > backspaceIdx);
  assert.ok(enterDownIdx > insertIdx, 'Enter keyDown must follow Input.insertText');
  assert.ok(enterUpIdx > enterDownIdx, 'Enter keyUp must follow Enter keyDown');
});

test('CdpDriver.smoothScroll supports adaptive multi-step mouseWheel scrolling and window.scrollBy remaining-delta fallback', async () => {
  const chromeApi = createMockChrome();
  const driver = createCdpDriver(chromeApi, { ownedTabIds: new Set([1]) });

  await driver.smoothScroll(1, 500, { steps: 4, stepDelayMs: 0, settleMs: 0 });
  const wheelCmds = chromeApi._calls.debuggerCommands.filter(
    (c) => c.method === 'Input.dispatchMouseEvent' && c.params.type === 'mouseWheel'
  );
  assert.equal(wheelCmds.length, 4);
  const totalDelta = wheelCmds.reduce((sum, c) => sum + c.params.deltaY, 0);
  assert.equal(totalDelta, 500);

  // Partial step failure falls back to Runtime.evaluate window.scrollBy for remaining delta
  let wheelAttempts = 0;
  const partialFailChrome = createMockChrome({
    onDebuggerCommand(entry) {
      if (entry.method === 'Input.dispatchMouseEvent' && entry.params.type === 'mouseWheel') {
        wheelAttempts++;
        if (wheelAttempts === 2) {
          throw new Error('wheel failed mid-scroll');
        }
      }
      return {};
    }
  });
  const partialDriver = createCdpDriver(partialFailChrome, { ownedTabIds: new Set([1]) });
  await partialDriver.smoothScroll(1, 400, { steps: 4, stepDelayMs: 0, settleMs: 0 });
  const evalCmd = partialFailChrome._calls.debuggerCommands.find(
    (c) => c.method === 'Runtime.evaluate'
  );
  assert.ok(evalCmd, 'Should fall back to Runtime.evaluate scrollBy');
  assert.ok(evalCmd.params.expression.includes('top: 300'), `Expected remaining 300px, got ${evalCmd.params.expression}`);

  // Unowned tab error is never swallowed by fallback
  const unownedDriver = createCdpDriver(createMockChrome(), { ownedTabIds: new Set([1]) });
  await assert.rejects(
    () => unownedDriver.smoothScroll(999, 400, { steps: 3, stepDelayMs: 0, settleMs: 0 }),
    (err) => err?.code === 'UNOWNED_TAB_BLOCKED'
  );
});
