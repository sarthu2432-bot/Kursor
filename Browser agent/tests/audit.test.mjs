import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve('E:/Browser agent');

const EXACT_MODEL_IDS = [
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

const RETIRED_MODEL_IDS = [
  'deepseek-ai/deepseek-v4.1-flash'
];

function readWorkspaceFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function assertValidPng(filePath, expectedSize) {
  const buf = fs.readFileSync(filePath);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(buf.length >= 24, `${filePath} too small to be a PNG`);
  assert.equal(buf.subarray(0, 8).equals(sig), true, `${filePath} missing PNG signature`);
  const chunkType = buf.subarray(12, 16).toString('ascii');
  assert.equal(chunkType, 'IHDR', `${filePath} missing IHDR chunk`);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  assert.equal(width, expectedSize, `${filePath} width expected ${expectedSize}, got ${width}`);
  assert.equal(height, expectedSize, `${filePath} height expected ${expectedSize}, got ${height}`);
}

test('manifest.json satisfies MV3 Kursor branding, permissions (incl. tabGroups, alarms), host_permissions, module worker, CSP, web_accessible_resources, and valid PNG/SVG icons + woff2 fonts', () => {
  const manifestPath = path.join(ROOT, 'manifest.json');
  assert.ok(fs.existsSync(manifestPath), 'manifest.json must exist');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'Kursor — Autonomous Tab Copilot');
  assert.equal(manifest.short_name, 'Kursor');
  assert.equal(manifest.action?.default_title, 'Open Kursor');

  for (const perm of ['sidePanel', 'debugger', 'activeTab', 'tabs', 'scripting', 'storage', 'tabGroups', 'alarms']) {
    assert.ok(manifest.permissions.includes(perm), `Missing permission: ${perm}`);
  }
  for (const host of [
    '<all_urls>',
    'https://generativelanguage.googleapis.com/*',
    'https://integrate.api.nvidia.com/*',
    'https://openrouter.ai/*',
    'https://api.groq.com/*',
    'https://api.mistral.ai/*',
    'https://api.z.ai/*',
    'https://api.cloudflare.com/*'
  ]) {
    assert.ok(manifest.host_permissions.includes(host), `Missing host_permission: ${host}`);
  }

  assert.equal(manifest.background?.service_worker, 'background.js');
  assert.equal(manifest.background?.type, 'module');
  assert.equal(manifest.side_panel?.default_path, 'sidepanel.html');

  const csp = manifest.content_security_policy?.extension_pages ?? '';
  assert.match(csp, /script-src\s+'self'/);
  assert.match(csp, /object-src\s+'self'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/i);

  const war = manifest.web_accessible_resources ?? [];
  assert.ok(
    war.some((entry) => Array.isArray(entry.resources) && entry.resources.includes('fonts/*.woff2')),
    'manifest.json must expose fonts/*.woff2 via web_accessible_resources'
  );

  for (const fontRel of [
    'fonts/instrument-serif-400.woff2',
    'fonts/plus-jakarta-sans-400-700.woff2',
    'fonts/caveat-600.woff2'
  ]) {
    const fontBuf = fs.readFileSync(path.join(ROOT, fontRel));
    assert.equal(fontBuf.subarray(0, 4).toString('ascii'), 'wOF2', `${fontRel} must be valid WOFF2`);
  }

  for (const size of ['16', '48', '128']) {
    const iconRel = manifest.icons?.[size];
    const actionRel = manifest.action?.default_icon?.[size];
    assert.ok(iconRel, `Missing manifest.icons[${size}]`);
    assert.ok(actionRel, `Missing manifest.action.default_icon[${size}]`);
    assertValidPng(path.join(ROOT, iconRel), Number(size));
    assertValidPng(path.join(ROOT, actionRel), Number(size));
  }

  const svgPath = path.join(ROOT, 'icons/icon.svg');
  assert.ok(fs.existsSync(svgPath), 'icons/icon.svg must exist');
  assert.match(fs.readFileSync(svgPath, 'utf8'), /<svg[\s>]/i);

  const readmePath = path.join(ROOT, 'README.md');
  assert.ok(fs.existsSync(readmePath), 'README.md must exist');
  const readmeText = fs.readFileSync(readmePath, 'utf8');
  assert.ok(readmeText.trim().length > 100);
  assert.match(readmeText, /Kursor — Autonomous Tab Copilot/);
});

test('sidepanel.html enforces strict MV3 CSP, Kursor rebrand, #use-current-tab-chip, and sidepanel.css uses local @font-face + Warm Daylight palette', () => {
  const html = readWorkspaceFile('sidepanel.html');

  assert.doesNotMatch(html, /<style[\s>]/i, 'Inline <style> is forbidden by strict CSP');
  assert.doesNotMatch(html, /\sstyle\s*=/i, 'Inline style="..." attribute is forbidden by strict CSP');
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'Inline on*= handler attribute is forbidden by strict CSP');
  assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/i, 'Remote font links forbidden');
  assert.doesNotMatch(html, /Browser Swarm/i, 'sidepanel.html must be rebranded from Browser Swarm to Kursor');
  assert.match(html, /<title>Kursor — Autonomous Tab Copilot<\/title>/);
  assert.match(html, /id="use-current-tab-chip"/);
  for (const retired of RETIRED_MODEL_IDS) {
    assert.equal(html.includes(retired), false, `sidepanel.html must not contain retired model ${retired}`);
  }

  const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.ok(scriptTags.length >= 1, 'sidepanel.html must load sidepanel.js');
  for (const [, attrs, body] of scriptTags) {
    assert.match(attrs, /\bsrc\s*=\s*["'][^"']+["']/i, 'Every <script> must use external src=');
    assert.equal(body.trim(), '', 'Inline script body must be empty');
  }
  assert.ok(
    scriptTags.some(([, attrs]) => /src\s*=\s*["'](?:\.\/)?sidepanel\.js["']/.test(attrs) && /\btype\s*=\s*["']module["']/.test(attrs)),
    'sidepanel.html must include <script type="module" src="sidepanel.js">'
  );
  assert.match(html, /<link\b[^>]*rel\s*=\s*["']stylesheet["'][^>]*href\s*=\s*["'](?:\.\/)?sidepanel\.css["']/i);

  const css = readWorkspaceFile('sidepanel.css');
  assert.doesNotMatch(css, /fonts\.googleapis\.com|fonts\.gstatic\.com/i, 'sidepanel.css must not reference remote fonts');
  for (const fontFile of ['fonts/instrument-serif-400.woff2', 'fonts/plus-jakarta-sans-400-700.woff2', 'fonts/caveat-600.woff2']) {
    assert.ok(css.includes(fontFile), `sidepanel.css missing local font-face ${fontFile}`);
  }
  for (const token of ['#FAF9F6', '#FFFFFF', '#E2E8F0', '#0F172A', '#10B981', '#0284C7']) {
    assert.ok(css.toLowerCase().includes(token.toLowerCase()), `sidepanel.css missing token ${token}`);
  }
});

test('content.js is classic-script compatible (no top-level import/export or eval) and uses Kursor Shadow DOM markers', () => {
  const contentJs = readWorkspaceFile('content.js');
  assert.doesNotMatch(contentJs, /^\s*import\s+/m, 'content.js must not use ESM import');
  assert.doesNotMatch(contentJs, /^\s*export\s+/m, 'content.js must not use ESM export');
  assert.doesNotMatch(contentJs, /\beval\s*\(|\bnew\s+Function\s*\(/, 'eval / new Function forbidden');
  assert.match(contentJs, /__kursorInjected/);
  assert.match(contentJs, /kursor-vision-root/);
  assert.match(contentJs, /fonts\/caveat-600\.woff2/);
});

test('ESM relative imports resolve across background.js, lib/*.js, sidepanel.js and model catalog has exact 19-model parity', async () => {
  const moduleFiles = [
    'background.js',
    'sidepanel.js',
    'lib/api-router.js',
    'lib/cdp-driver.js'
  ];

  const importRegex = /(?:import\s+(?:[\s\S]*?\s+from\s+)?|export\s+[\s\S]*?\s+from\s+|import\s*\(\s*)['"](\.[^'"]+)['"]/g;

  for (const rel of moduleFiles) {
    const abs = path.join(ROOT, rel);
    assert.ok(fs.existsSync(abs), `Missing module: ${rel}`);
    const code = fs.readFileSync(abs, 'utf8');
    assert.doesNotMatch(code, /\beval\s*\(|\bnew\s+Function\s*\(/, `${rel} must not use eval or new Function`);

    for (const match of code.matchAll(importRegex)) {
      const specifier = match[1];
      const resolved = path.resolve(path.dirname(abs), specifier);
      assert.ok(fs.existsSync(resolved), `${rel} has unresolved relative import: ${specifier}`);
    }
  }

  const sidepanelJs = readWorkspaceFile('sidepanel.js');
  assert.match(
    sidepanelJs,
    /import\s*\{[^}]*\bPRESET_MODELS\b[^}]*\}\s*from\s*['"]\.\/lib\/api-router\.js['"]/,
    'sidepanel.js must import PRESET_MODELS from ./lib/api-router.js'
  );
  assert.match(
    sidepanelJs,
    /import\s*\{[^}]*\bDEFAULT_ROUTING_CONFIG\b[^}]*\}\s*from\s*['"]\.\/lib\/api-router\.js['"]/,
    'sidepanel.js must import DEFAULT_ROUTING_CONFIG from ./lib/api-router.js'
  );

  const { PRESET_MODELS } = await import('../lib/api-router.js');
  assert.deepEqual(
    PRESET_MODELS.map((m) => m.id),
    EXACT_MODEL_IDS
  );
  for (const retired of RETIRED_MODEL_IDS) {
    assert.equal(
      PRESET_MODELS.some((m) => m.id === retired),
      false,
      `PRESET_MODELS must not contain retired model ${retired}`
    );
  }
});

test('zero TODO, FIXME, or placeholder stubs exist across extension source files', () => {
  const sourceFiles = [
    'manifest.json',
    'sidepanel.html',
    'sidepanel.css',
    'sidepanel.js',
    'content.js',
    'background.js',
    'lib/api-router.js',
    'lib/cdp-driver.js'
  ];

  for (const rel of sourceFiles) {
    const text = readWorkspaceFile(rel);
    assert.doesNotMatch(text, /\b(TODO|FIXME|XXX)\b/, `${rel} contains TODO/FIXME/XXX marker`);
    assert.doesNotMatch(
      text,
      /throw\s+new\s+Error\(\s*['"]not implemented['"]\s*\)/i,
      `${rel} contains placeholder stub`
    );
  }
});
