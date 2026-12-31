// 3.0.0 rework after the settings UI review and QA (2026-12-19): text inputs stay
// inside the card padding, the Tools card and its row no longer share a name, the
// lane chips and Status tell the truth about elevation, the vault intro is plain
// language, and every displayed tool count states browser + vault = total.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_SETTINGS } from '../mcp/settings.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const read = (file) => readFileSync(join(ROOT, file), 'utf8');
const client = read('client.js');

// The English block is the second dictionary; zh the first.
const enStart = client.indexOf('      en: {');
const enBlock = client.slice(enStart, client.indexOf('\n    };', enStart));
const zhBlock = client.slice(client.indexOf('      zh: {'), client.indexOf('      en: {'));
const dictValue = (block, key) => {
  const line = block.split('\n').find((l) => new RegExp('^\\s+' + key + ": '").test(l));
  if (!line) return null;
  const raw = line.trim().slice((key + ': ').length).replace(/,$/, '');
  try { return eval(raw); } catch { return raw.slice(1, -1); }
};

test('3.0 rework labels: the Tools card and its one row no longer share a name; presets lead with plain words', () => {
  assert.equal(dictValue(enBlock, 'browserTools'), 'Tool set');
  assert.equal(dictValue(zhBlock, 'browserTools'), '工具集');
  assert.equal(dictValue(enBlock, 'cardBrowserTools'), 'Tools Arya can use', 'the card keeps the friendly title');
  assert.equal(dictValue(zhBlock, 'cardBrowserTools'), 'Arya 可用的工具');
  const presetsStart = client.indexOf('const profilePresets = [');
  const presets = client.slice(presetsStart, client.indexOf('];', presetsStart));
  const expected = [
    ['core,debug,tabs', 80, 'toolsPresetEveryday'], ['all', 161, 'toolsPresetAll'], ['core', 36, 'toolsPresetCore'],
    ['core,debug', 76, 'toolsPresetCoreDebug'], ['debug', 40, 'toolsPresetDebug'], ['tabs', 14, 'toolsPresetTabs'],
    ['network', 9, 'toolsPresetNetwork'], ['state', 27, 'toolsPresetState'], ['react', 8, 'toolsPresetReact'],
    ['mobile', 15, 'toolsPresetMobile'], ['webmcp', 4, 'toolsPresetWebmcp'],
  ];
  for (const [id, n, key] of expected) {
    assert.ok(presets.includes(`{ id: '${id}', short: '${id} · ${n}', label: tr('${key}') + ' — ${n} ' + tr('toolsUnit') + ' · ${id}' }`), 'preset line: ' + id);
    assert.ok(dictValue(enBlock, key), 'en preset name: ' + key);
    assert.ok(dictValue(zhBlock, key), 'zh preset name: ' + key);
  }
  // the stray "(core,debug,tabs · 80 tools)" after the summary paragraph is gone; the count line is computed
  assert.equal(client.includes("tr('toolsCostNote') + ' (' + profileNow"), false);
  assert.ok(client.includes("tr('toolsCostNote') + ' ' + tr('toolsNowLine').replace('{p}', profileNow).replace('{c}', toolWords(toolCountOf(profileNow), statusVaultTools, statusHostTools))"));
  assert.match(dictValue(enBlock, 'browserToolsSummary'), /Core \+ debugging without the tabs profile is 76/, 'says what separates Everyday (80) from core,debug (76)');
});

test('3.0 rework CSS: text inputs in the settings cards are border-box so they stay inside the card padding', () => {
  assert.ok(client.includes('[data-arya-settings] .arya-input{box-sizing:border-box;background:var(--arya-control)'), 'the input width includes its padding and border');
});

test('3.0 rework counts: every browser count states browser tools + vault tools = total', () => {
  const split = dictValue(enBlock, 'toolsSplit');
  assert.equal(split, '{b} browser + {v} vault = {t} tools');
  assert.equal(split.replace('{b}', '80').replace('{v}', '4').replace('{t}', '84'), '80 browser + 4 vault = 84 tools');
  const zhSplit = dictValue(zhBlock, 'toolsSplit');
  assert.ok(zhSplit && zhSplit.includes('{b}') && zhSplit.includes('{v}') && zhSplit.includes('{t}'));
  assert.ok(client.includes("const vaultToolsOf = (info) => (info && info.vaultTools != null && Number.isFinite(Number(info.vaultTools)) ? Number(info.vaultTools) : 0);"));
  assert.ok(client.includes("? tr('toolsSplit').replace('{b}', String(browserN)).replace('{v}', String(vault)).replace('{t}', String(browserN + vault))"));
  // the header chip, Safety at a glance, the Tools card and Status all use it
  assert.ok(client.includes("tr(labelKey) + ' — ' + stateWord + (tools != null ? ' · ' + toolWords(tools, vaultToolsOf(info), hostToolsOf(info)) : '')"), 'lane chip');
  assert.ok(client.includes("const statusVaultTools = vaultToolsOf(status && status.lanes ? status.lanes.browser : null);"));
  assert.ok(client.includes("tr('safetyTools') + ': ' + profileNow + ' · ' + toolWords(toolCountOf(profileNow), statusVaultTools, statusHostTools)"), 'glance chip');
  assert.ok(client.includes('toolWords(toolCountOf(profileNow), statusVaultTools, statusHostTools)))'), 'tools card line');
  assert.ok(client.includes("fact('f-profile', 'factProfile', (browser.toolsProfile || '?') + (browser.toolCount != null ? ' · ' + toolWords(browser.toolCount, vaultToolsOf(browser), hostToolsOf(browser)) : ''))"), 'status fact');
  // the old single-number wordings are gone
  assert.equal(client.includes("' · ' + toolCountOf(profileNow) + ' ' + tr('toolsUnit')"), false);
  assert.equal(client.includes("' · ' + browser.toolCount + ' ' + tr('toolsUnit')"), false);
  assert.ok(dictValue(enBlock, 'toolsNowLine').includes('{p}') && dictValue(enBlock, 'toolsNowLine').includes('{c}'));
  assert.ok(dictValue(zhBlock, 'toolsNowLine').includes('{c}'));
});

test('3.0 rework status: no green Ready while the desktop lane is not elevated; the lease reads installed', () => {
  assert.ok(client.includes("const degraded = ready && id === 'desktop' && Boolean(status && status.engines && status.engines.elevated === false);"));
  assert.ok(client.includes("const stateWord = !ready ? tr('notConnected') : degraded ? tr('readyNotElevated') : tr('safetyReady');"));
  assert.ok(client.includes("h(P.StateDot, { state: ready && !degraded ? 'done' : 'warning' })"));
  assert.ok(client.includes("'data-arya-lane-status': id + ':' + (!ready ? 'issue' : degraded ? 'degraded' : 'ready')"));
  // 3.4.0: the desktop stat card withdraws to 'idle' while the built-in Computer Use owns the desktop
  assert.ok(client.includes("statCard('lane-desktop', desktopSuppressed ? 'idle' : desktop && desktop.nativeMode !== 'shim' && engines.elevated !== false ? 'done' : 'warning', 'statusLaneDesktop',"));
  assert.equal(dictValue(enBlock, 'readyNotElevated'), 'Ready (not elevated)');
  assert.ok(dictValue(zhBlock, 'readyNotElevated'));
  assert.equal(dictValue(enBlock, 'leaseYes'), 'installed');
  assert.equal(client.includes("leaseYes: 'present'"), false);
});

test('3.0 rework vault: the intro is plain language and the engineer detail sits behind a disclosure', () => {
  const enIntro = dictValue(enBlock, 'vaultIntro');
  const zhIntro = dictValue(zhBlock, 'vaultIntro');
  for (const text of [enIntro, zhIntro]) {
    assert.ok(text.includes('Arya'));
    for (const jargon of ['DPAPI', 'vault_list', 'vault_fill', 'host']) assert.equal(text.includes(jargon), false, 'plain intro must not say ' + jargon);
  }
  const enDetail = dictValue(enBlock, 'vaultIntroDetail');
  const zhDetail = dictValue(zhBlock, 'vaultIntroDetail');
  for (const text of [enDetail, zhDetail]) {
    assert.ok(text.includes('DPAPI') && text.includes('vault_list') && text.includes('vault_fill') && !text.includes('vault_learn'));
  }
  assert.equal(dictValue(enBlock, 'vaultHow'), 'How the vault works');
  assert.ok(dictValue(zhBlock, 'vaultHow'));
  assert.ok(client.includes("h('details', { className: 'v-how', 'data-arya-vault-how': 'true' }, h('summary', null, tr('vaultHow')), h('p', null, tr('vaultIntroDetail'))),"));
  assert.equal(dictValue(enBlock, 'vaultPasswordHint').includes('DPAPI'), false);
});

test('3.0 rework docs: all 53 settings have a row, labels match the page, the trace file is desktop-trace.jsonl', () => {
  const docs = read('docs/3.0.0.md') + '\n' + read('docs/3.1.0.md');
  const rows = {};
  for (const line of docs.split(/\r?\n/)) {
    const m = line.match(/^\| `([a-zA-Z0-9]+)`[^|]*\| ([^|]+) \|/);
    if (m) rows[m[1]] = m[2].trim();
  }
  const tokens = ['previewToken', 'progressPreviewToken', 'resumeToken'];
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (tokens.includes(key)) { assert.ok(docs.includes('`' + key + '`'), key + ' named as a one-shot trigger'); continue; }
    assert.ok(rows[key], key + ' has a row in docs/3.0.0.md');
  }
  assert.equal(Object.keys(DEFAULT_SETTINGS).length, 58);
  const expectLabels = {
    headedDefault: 'Use the real mouse and keyboard', overlayDefault: 'Outline the app Arya is working in', driverLockEnabled: 'One conversation drives at a time',
    pixelTools: 'Let Arya take screenshots', stopShortcut: 'Custom stop shortcut', progressLockShortcut: 'Overlay unlock shortcut',
    desktopSession: 'Desktop session name', desktopAgentId: 'Desktop agent id', desktopTrace: 'Write a desktop trace file',
    browserTools: 'Tool set', browserAllowedDomains: 'Allowed websites', browserRememberSessions: 'Remember browser sessions',
    browserConfirmActions: 'Engine holds for confirmation (advanced)', browserHeaded: 'Show the browser window', browserDownloadPath: 'Download folder',
    browserExecutablePath: 'Browser executable path', browserProfile: 'Chrome profile', browserSession: 'Default browser session',
    browserStateFile: 'Saved sign-in state', browserCdp: 'Connect to my browser', browserNamespace: 'Namespace', browserIdleTimeout: 'Idle timeout',
    browserCaCert: 'Custom CA certificate', browserUseSystemCa: 'Trust the system certificate store', browserDefaultTimeoutMs: 'Default call timeout (ms)',
    browserMaxOutput: 'Max output per call (characters)', browserContentBoundaries: 'Mark page content as untrusted', browserAllowFileAccess: 'Allow local file addresses',
    browserScreenshotDir: 'Screenshot folder', browserScreenshotFormat: 'Screenshot format', browserScreenshotQuality: 'Screenshot JPEG quality',
    browserProxy: 'Proxy server', browserProxyBypass: 'Hosts that skip the proxy', browserUserAgent: 'User-Agent override', browserActionPolicy: 'Action policy file',
    indicatorEnabled: 'Frame the app window', remoteIndicatorVisible: 'Visible in remote sessions and recordings', indicatorPosition: 'Banner position',
    indicatorIdleMs: 'Keep visible after an action', indicatorText: 'Banner text', pointerLabel: 'Agent name',
    progressOverlayEnabled: 'Show the progress overlay', progressOverlayLocked: 'Lock the overlay', progressOverlayMode: 'Overlay content',
    progressOverlayOpacity: 'Background opacity (%)', progressOverlayWidth: 'Width (px)', progressOverlayHeight: 'Height (px)',
    progressOverlayPosition: 'Overlay position', progressOverlayX: 'X coordinate', progressOverlayY: 'Y coordinate',
  };
  for (const [key, label] of Object.entries(expectLabels)) {
    assert.ok(rows[key] && rows[key].startsWith(label), key + ' doc label should start with "' + label + '" but is "' + rows[key] + '"');
    assert.ok(enBlock.includes("'" + label + "'"), 'the label is a real page string: ' + label);
  }
  const changelog = read('CHANGELOG.md');
  for (const text of [docs, changelog, read('README.md')]) {
    assert.ok(text.includes('desktop-trace.jsonl'));
    assert.equal(text.includes('agent-desktop-trace.log'), false, 'no stale trace file name');
  }
  assert.equal(changelog.includes('(64 in `core,debug`)'), false);
  assert.ok(changelog.includes('corrected 2026-12-19'), '2.4.3 entry carries the correction note');
  assert.equal(read('test/browser-env-settings.test.mjs').includes('core,debug = 64 tools'), false, 'stale test title fixed');
});

test('3.0 rework README: counts, status wording and preset names agree with the page', () => {
  const readme = read('README.md');
  const zh = read('README.zh.md');
  assert.ok(readme.includes('82 browser + 4 vault = 86'));
  assert.ok(readme.includes('Ready (not elevated)'));
  assert.ok(readme.includes('Everyday (recommended) — 80 tools · core,debug,tabs'));
  assert.equal(readme.includes('Everyday (recommended) — core,debug,tabs · 80'), false);
  assert.equal(readme.includes('Tools Arya can use — `browserTools`'), false, 'the settings row is named Tool set now');
  assert.ok(readme.includes('Tool set — `browserTools`'));
  assert.ok(zh.includes('82 个浏览器 + 4 个保险库 = 86'));
  assert.ok(zh.includes('就绪（未提权）'));
});
