// 3.0 — the new knobs: downloads folder, desktop session identity, output and
// screenshot limits, proxy, action policy; the truthful timeout ceilings; the
// confirm-actions dead-end fix; and which saved changes restart which lane.
import test from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_SETTINGS, normalizeSettings, repairStaleSettings, defaultDownloadPath, laneSettingsChanged,
  HARNESS_TOOL_TIMEOUT_MS, MAX_RELAY_WAIT_MS, MAX_BROWSER_DEFAULT_TIMEOUT_MS, DEFAULT_BROWSER_TOOLS,
  BROWSER_TOOL_PROFILE_COUNTS, BROWSER_COMBINED_COUNTS, BROWSER_LANE_KEYS, DESKTOP_LANE_KEYS,
} from '../mcp/settings.mjs';
import { browserEnv } from '../mcp/policy-relay.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const read = (file) => readFileSync(join(ROOT, file), 'utf8');
const WIN = process.platform === 'win32';

test('3.0 defaults: the downloads folder is <Downloads>\\Arya Computer Use, the everyday tool surface is core,debug,tabs, pixel tools stay on', () => {
  assert.equal(defaultDownloadPath(), join(homedir(), 'Downloads', 'Arya Computer Use'));
  const d = normalizeSettings({});
  assert.equal(d.browserDownloadPath, defaultDownloadPath());
  assert.equal(d.browserTools, 'core,debug,tabs');
  assert.equal(DEFAULT_BROWSER_TOOLS, 'core,debug,tabs');
  assert.equal(d.pixelTools, true, 'pixel tools on: a Windows CUA replacement needs screenshot + capture tools');
  assert.equal(d.browserContentBoundaries, true);
  assert.equal(d.browserAllowFileAccess, false);
  assert.equal(d.browserMaxOutput, 0);
  assert.equal(d.browserScreenshotQuality, 0);
  assert.equal(d.browserScreenshotFormat, '');
  assert.equal(d.desktopSession, '');
  assert.equal(d.desktopAgentId, '');
  assert.equal(d.desktopTrace, false);
  assert.equal(d.browserDefaultTimeoutMs, 0);
  // every new field is a real default key (the client defaults table check in settings-fields.test.mjs relies on this list)
  for (const key of ['browserDownloadPath', 'browserMaxOutput', 'browserContentBoundaries', 'browserAllowFileAccess', 'browserScreenshotDir', 'browserScreenshotFormat', 'browserScreenshotQuality', 'browserProxy', 'browserProxyBypass', 'browserUserAgent', 'browserActionPolicy', 'desktopSession', 'desktopAgentId', 'desktopTrace']) {
    assert.ok(key in DEFAULT_SETTINGS, key + ' has a default');
    assert.ok(key in d, key + ' survives normalization');
  }
});

test('3.0 settings validation: downloads path, desktop identity, limits and formats refuse bad values at save time', () => {
  assert.equal(normalizeSettings({ browserDownloadPath: '' }).browserDownloadPath, '', 'empty turns managed downloads off');
  assert.equal(normalizeSettings({ browserDownloadPath: 'D:/DL/Arya' }).browserDownloadPath, 'D:/DL/Arya');
  assert.throws(() => normalizeSettings({ browserDownloadPath: 'relative\\folder' }), /browserDownloadPath must be an absolute path \(or empty\)/);
  assert.throws(() => normalizeSettings({ browserDownloadPath: 'C:\\' + 'a'.repeat(400) }), /browserDownloadPath is too long/);
  assert.equal(normalizeSettings({ desktopSession: 'work-1_A' }).desktopSession, 'work-1_A');
  assert.throws(() => normalizeSettings({ desktopSession: 'bad name' }), /desktopSession may contain/);
  assert.throws(() => normalizeSettings({ desktopSession: 'a'.repeat(65) }), /desktopSession may contain/);
  assert.equal(normalizeSettings({ desktopAgentId: 'agent.1:a_b-c' }).desktopAgentId, 'agent.1:a_b-c');
  assert.throws(() => normalizeSettings({ desktopAgentId: 'bad id' }), /desktopAgentId may contain/);
  assert.equal(normalizeSettings({ browserMaxOutput: 5000 }).browserMaxOutput, 5000);
  assert.throws(() => normalizeSettings({ browserMaxOutput: -1 }), /browserMaxOutput/);
  assert.throws(() => normalizeSettings({ browserMaxOutput: 2000001 }), /browserMaxOutput/);
  assert.throws(() => normalizeSettings({ browserMaxOutput: 1.5 }), /browserMaxOutput/);
  assert.equal(normalizeSettings({ browserScreenshotQuality: 80 }).browserScreenshotQuality, 80);
  assert.throws(() => normalizeSettings({ browserScreenshotQuality: 101 }), /browserScreenshotQuality/);
  assert.equal(normalizeSettings({ browserScreenshotFormat: 'jpeg' }).browserScreenshotFormat, 'jpeg');
  assert.throws(() => normalizeSettings({ browserScreenshotFormat: 'webp' }), /browserScreenshotFormat/);
  assert.equal(normalizeSettings({ browserScreenshotDir: '' }).browserScreenshotDir, '');
  assert.throws(() => normalizeSettings({ browserScreenshotDir: 'shots' }), /browserScreenshotDir must be an absolute path/);
  assert.throws(() => normalizeSettings({ browserActionPolicy: 'policy.json' }), /browserActionPolicy must be an absolute path/);
  assert.equal(normalizeSettings({ browserProxy: 'http://127.0.0.1:8080' }).browserProxy, 'http://127.0.0.1:8080');
  assert.throws(() => normalizeSettings({ browserProxy: 'x'.repeat(501) }), /browserProxy is too long/);
  assert.equal(normalizeSettings({}).desktopTrace, false);
  assert.throws(() => normalizeSettings({ desktopTrace: 'true' }), /desktopTrace must be boolean/, 'a switch is strictly boolean; the settings page parses it to a real boolean');
});

test('3.0 truthful timeouts: the default call timeout is capped at 30000 and the relay wait at 300000 — below the harness 315000 ceiling', () => {
  assert.equal(HARNESS_TOOL_TIMEOUT_MS, 315000);
  assert.equal(MAX_RELAY_WAIT_MS, 300000);
  assert.ok(MAX_RELAY_WAIT_MS < HARNESS_TOOL_TIMEOUT_MS, 'a wait never outlasts the call ceiling');
  assert.equal(MAX_BROWSER_DEFAULT_TIMEOUT_MS, 30000);
  assert.equal(normalizeSettings({ browserDefaultTimeoutMs: 0 }).browserDefaultTimeoutMs, 0);
  assert.equal(normalizeSettings({ browserDefaultTimeoutMs: 30000 }).browserDefaultTimeoutMs, 30000);
  assert.throws(() => normalizeSettings({ browserDefaultTimeoutMs: 600000 }), /1000–30000/);
  assert.throws(() => normalizeSettings({ browserDefaultTimeoutMs: 30001 }), /1000–30000/);
  assert.throws(() => normalizeSettings({ browserDefaultTimeoutMs: 500 }), /at least 1000/);
  const index = read('index.js');
  assert.ok(index.includes('browserDefaultTimeoutMs: z.number().min(0).max(MAX_BROWSER_DEFAULT_TIMEOUT_MS)'), 'the host schema carries the same ceiling');
  assert.ok(index.includes('toolCallTimeoutMs: 315000'), 'lanes stay registered with the harness ceiling');
});

test('3.0 confirm actions: a held action always has confirm/deny to release it — the debug profile is added to the tool list automatically', () => {
  assert.equal(normalizeSettings({ browserTools: 'core', browserConfirmActions: 'eval' }).browserTools, 'core,debug');
  assert.equal(normalizeSettings({ browserTools: 'core,debug,tabs', browserConfirmActions: 'eval' }).browserTools, 'core,debug,tabs');
  assert.equal(normalizeSettings({ browserTools: 'all', browserConfirmActions: 'eval' }).browserTools, 'all', 'all already includes confirm and deny');
  assert.equal(normalizeSettings({ browserTools: 'debug', browserConfirmActions: 'eval' }).browserTools, 'debug');
  assert.equal(normalizeSettings({ browserTools: 'core', browserConfirmActions: '' }).browserTools, 'core', 'no holds: nothing is added');
  assert.equal(normalizeSettings({ browserTools: 'core,debug,tabs', browserConfirmActions: 'eval, download' }).browserTools, 'core,debug,tabs');
  const index = read('index.js');
  assert.match(index, /browserConfirmActions: z\.string\(\)\.default\(''\)\.description\('agent-browser engine policy actions that are held for confirmation/);
  assert.match(index, /enforced by the browser engine, not a prompt to you/);
  assert.match(index, /added automatically when this is set/);
});

test('3.0 which save restarts which lane: laneSettingsChanged names exactly the start-up settings of each lane', () => {
  const base = normalizeSettings({});
  assert.equal(laneSettingsChanged('browser', base, { ...base, browserDownloadPath: 'C:\\DL' }), true);
  assert.equal(laneSettingsChanged('browser', base, { ...base, browserHeaded: true }), true);
  assert.equal(laneSettingsChanged('browser', base, { ...base, browserTools: 'all' }), true);
  assert.equal(laneSettingsChanged('browser', base, { ...base, browserAllowedDomains: 'example.com' }), true);
  assert.equal(laneSettingsChanged('browser', base, { ...base, browserConfirmActions: 'eval' }), true);
  assert.equal(laneSettingsChanged('browser', base, { ...base, browserProxy: 'http://p:1' }), true);
  assert.equal(laneSettingsChanged('browser', base, { ...base, pixelTools: false }), false, 'pixelTools is read live on every call: no restart');
  assert.equal(laneSettingsChanged('browser', base, { ...base, indicatorEnabled: false }), false);
  assert.equal(laneSettingsChanged('desktop', base, { ...base, headedDefault: true }), true);
  assert.equal(laneSettingsChanged('desktop', base, { ...base, desktopSession: 'work' }), true);
  assert.equal(laneSettingsChanged('desktop', base, { ...base, desktopTrace: true }), true);
  assert.equal(laneSettingsChanged('desktop', base, { ...base, browserDownloadPath: 'C:\\DL' }), false);
  assert.equal(laneSettingsChanged('desktop', base, { ...base, overlayDefault: false }), false);
  for (const key of ['browserDownloadPath', 'browserHeaded', 'browserProxy', 'browserMaxOutput', 'browserScreenshotDir', 'browserConfirmActions', 'browserActionPolicy']) assert.ok(BROWSER_LANE_KEYS.includes(key), key + ' is a browser lane start-up key');
  for (const key of ['headedDefault', 'desktopSession', 'desktopAgentId', 'desktopTrace']) assert.ok(DESKTOP_LANE_KEYS.includes(key));
  const index = read('index.js');
  assert.ok(index.includes("const LANES_PATH = '/plugins/arya/lanes';"), 'the restart route exists');
  assert.ok(index.includes("if (browserChanged) void restartLane('browser', 'settings-saved');"), 'saving restarts the browser lane');
  assert.ok(index.includes("if (desktopChanged) void restartLane('desktop', 'settings-saved');"), 'saving restarts the desktop lane');
  assert.ok(index.includes("return restartLane(lane, 'button')"), 'the Restart button uses the same path');
});

test('3.0 browserEnv: the new knobs each map to their one AGENT_BROWSER_* variable; the download path is native and never set over CDP', () => {
  const env = browserEnv({
    browserDownloadPath: 'C:/Users/me/Downloads/Arya Computer Use',
    browserMaxOutput: 5000,
    browserContentBoundaries: true,
    browserAllowFileAccess: true,
    browserScreenshotDir: 'C:/shots',
    browserScreenshotFormat: 'jpeg',
    browserScreenshotQuality: 80,
    browserProxy: 'http://127.0.0.1:8080',
    browserProxyBypass: '.local,127.0.0.1',
    browserUserAgent: 'AryaTest/1.0',
    browserActionPolicy: 'C:\\policies\\action.json',
  }, {});
  assert.equal(env.AGENT_BROWSER_DOWNLOAD_PATH, WIN ? 'C:\\Users\\me\\Downloads\\Arya Computer Use' : 'C:/Users/me/Downloads/Arya Computer Use', 'native backslashes on Windows: a forward-slash path measured as "Download was canceled" on 0.45.1');
  assert.equal(env.AGENT_BROWSER_MAX_OUTPUT, '5000');
  assert.equal(env.AGENT_BROWSER_CONTENT_BOUNDARIES, '1');
  assert.equal(env.AGENT_BROWSER_ALLOW_FILE_ACCESS, '1');
  assert.equal(env.AGENT_BROWSER_SCREENSHOT_DIR, WIN ? 'C:\\shots' : 'C:/shots');
  assert.equal(env.AGENT_BROWSER_SCREENSHOT_FORMAT, 'jpeg');
  assert.equal(env.AGENT_BROWSER_SCREENSHOT_QUALITY, '80');
  assert.equal(env.AGENT_BROWSER_PROXY, 'http://127.0.0.1:8080');
  assert.equal(env.AGENT_BROWSER_PROXY_BYPASS, '.local,127.0.0.1');
  assert.equal(env.AGENT_BROWSER_USER_AGENT, 'AryaTest/1.0');
  assert.equal(env.AGENT_BROWSER_ACTION_POLICY, 'C:\\policies\\action.json');

  // attached to the person's own browser over CDP: the engine rejects a download path there, so it is not set
  const cdp = browserEnv({ browserDownloadPath: 'C:\\Downloads\\Arya Computer Use', browserCdp: '9351' }, {});
  assert.equal('AGENT_BROWSER_DOWNLOAD_PATH' in cdp, false);
  assert.equal(cdp.AGENT_BROWSER_CDP, '9351');

  // the defaults set only what is on by default: the downloads folder and content boundaries
  const d = browserEnv(normalizeSettings({}), {});
  assert.ok('AGENT_BROWSER_DOWNLOAD_PATH' in d);
  assert.equal(d.AGENT_BROWSER_CONTENT_BOUNDARIES, '1');
  for (const key of ['AGENT_BROWSER_MAX_OUTPUT', 'AGENT_BROWSER_ALLOW_FILE_ACCESS', 'AGENT_BROWSER_SCREENSHOT_DIR', 'AGENT_BROWSER_SCREENSHOT_FORMAT', 'AGENT_BROWSER_SCREENSHOT_QUALITY', 'AGENT_BROWSER_PROXY', 'AGENT_BROWSER_PROXY_BYPASS', 'AGENT_BROWSER_USER_AGENT', 'AGENT_BROWSER_ACTION_POLICY']) {
    assert.equal(key in d, false, key + ' is unset for the defaults');
  }
  // zero/off/empty means the engine default
  const off = browserEnv({ browserDownloadPath: '', browserMaxOutput: 0, browserContentBoundaries: false, browserAllowFileAccess: false, browserScreenshotQuality: 0, browserScreenshotFormat: '', browserProxy: '', browserProxyBypass: '', browserUserAgent: '', browserActionPolicy: '', browserScreenshotDir: '' }, {});
  for (const key of ['AGENT_BROWSER_DOWNLOAD_PATH', 'AGENT_BROWSER_MAX_OUTPUT', 'AGENT_BROWSER_CONTENT_BOUNDARIES', 'AGENT_BROWSER_ALLOW_FILE_ACCESS', 'AGENT_BROWSER_SCREENSHOT_QUALITY', 'AGENT_BROWSER_SCREENSHOT_FORMAT', 'AGENT_BROWSER_PROXY', 'AGENT_BROWSER_PROXY_BYPASS', 'AGENT_BROWSER_USER_AGENT', 'AGENT_BROWSER_ACTION_POLICY', 'AGENT_BROWSER_SCREENSHOT_DIR']) {
    assert.equal(key in off, false, key + ' must be unset when off');
  }
});

test('3.0 host schema + page: every new knob is declared on the host, documented in the page dictionaries in both languages, and has no leftover engineer jargon', () => {
  const index = read('index.js');
  for (const field of ['desktopSession', 'desktopAgentId', 'desktopTrace', 'browserDownloadPath', 'browserMaxOutput', 'browserContentBoundaries', 'browserAllowFileAccess', 'browserScreenshotDir', 'browserScreenshotFormat', 'browserScreenshotQuality', 'browserProxy', 'browserProxyBypass', 'browserUserAgent', 'browserActionPolicy']) {
    assert.match(index, new RegExp('^  ' + field + ': z\\.', 'm'), field + ' is a host Config field');
  }
  const client = read('client.js');
  for (const key of ['browserDownloadPath', 'browserDownloadPathHint', 'browserDownloadPathCaption', 'browserMaxOutputHint', 'browserContentBoundariesHint', 'browserAllowFileAccessHint', 'browserScreenshotDirHint', 'browserScreenshotFormatHint', 'browserScreenshotQualityHint', 'browserProxyHint', 'browserProxyBypassHint', 'browserUserAgentHint', 'browserActionPolicyHint', 'desktopSessionHint', 'desktopAgentIdHint', 'desktopTraceHint', 'restartBrowser', 'restartDesktop', 'restartFallbackNote', 'safetyScreenshots', 'safetySites', 'safetyHolds', 'safetyTools', 'toolsPresetEveryday', 'toolsPresetAll', 'toolsPresetCore', 'stoppedChip', 'browserRememberPausedDomains', 'browserRememberPausedCdp', 'lookTitle', 'cardAtGlance']) {
    const n = client.split('\n').filter((line) => new RegExp('^\\s+' + key + ':').test(line)).length;
    assert.ok(n >= 2, key + ' must be in both the en and zh dictionaries (found ' + n + ')');
  }
  // the shortcut keycaps are Esc plus whatever custom chord is set, never an Esc-only keycap that hides a custom shortcut
  assert.ok(client.includes("h(P.ShortcutKeys, { keys: ['Esc', ...(st.text ? st.text.split('+') : [])] })"), 'Esc plus the custom chord are drawn together');
  assert.ok(client.includes("!st.text ? h(P.Tag, { tone: 'quiet' }, tr('shortcutDefault')) : null"), 'an empty shortcut reads as the default (Esc)');
  // allowed domains and confirm actions sit in the first Browser card, the safety card
  const safetyAt = client.indexOf("card('browser-safety', 'cardBrowserSafety'");
  const advancedAt = client.indexOf("card('browser-advanced', 'cardBrowserAdvanced'");
  assert.ok(safetyAt > 0 && advancedAt > safetyAt, 'Browser safety card comes first');
  const between = client.slice(safetyAt, advancedAt);
  assert.ok(between.includes("valueRow('browserAllowedDomains')") && between.includes("valueRow('browserConfirmActions')") && between.includes('rememberRow'), 'sites, remembers and holds are together near the top');
});
