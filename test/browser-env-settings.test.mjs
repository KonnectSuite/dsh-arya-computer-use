// 2.4.3 — host-wide browser settings reach the engine through the environment.
//
// agent-browser 0.45.1's MCP server starts a fresh CLI child for every tool call
// and hands it the server's own environment; it does NOT forward the --profile,
// --state, --headed, --idle-timeout, --confirm-actions, --namespace, --ca-cert,
// --use-system-ca, --cdp or --executable-path flags given to `agent-browser mcp`.
// Measured on this PC with 0.45.1: `mcp --headed` still launched headless Chrome
// (--headless in its command line); `--profile <dir>` was ignored (a temp
// agent-browser-chrome-... profile); `--idle-timeout 8000` was ignored (daemon
// and Chrome alive 12 s later); `--confirm-actions click` was ignored (the
// click went through). The same settings as AGENT_BROWSER_* variables all took
// effect (headed Chrome; the profile dir as --user-data-dir; browser gone after
// 8 s idle; click answered confirmation_required). So browserArgs() passes only
// --tools and --session, the two flags the server acts on, and browserEnv()
// carries the rest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { browserArgs, browserEnv, idleTimeoutMs } from '../mcp/policy-relay.mjs';
import { DEFAULT_SETTINGS, normalizeSettings, repairStaleSettings, normalizeToolProfile, BROWSER_TOOL_PROFILES } from '../mcp/settings.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const read = (file) => readFileSync(join(ROOT, file), 'utf8');

test('2.4.3 browserEnv: every host-wide browser setting maps to its AGENT_BROWSER_* variable, and the defaults set none', () => {
  const env = browserEnv({
    browserProfile: 'C:\\profiles\\work',
    browserStateFile: 'C:\\state\\signin.json',
    browserHeaded: true,
    browserIdleTimeout: '45s',
    browserNamespace: 'work',
    browserCaCert: 'C:\\certs\\ca.pem',
    browserUseSystemCa: true,
    browserConfirmActions: 'click, fill',
  }, {});
  assert.equal(env.AGENT_BROWSER_PROFILE, 'C:\\profiles\\work');
  assert.equal(env.AGENT_BROWSER_STATE, 'C:\\state\\signin.json');
  assert.equal(env.AGENT_BROWSER_HEADED, '1');
  assert.equal(env.AGENT_BROWSER_IDLE_TIMEOUT_MS, '45000');
  assert.equal(env.AGENT_BROWSER_NAMESPACE, 'work');
  assert.equal(env.AGENT_BROWSER_CA_CERT, 'C:\\certs\\ca.pem');
  assert.equal(env.AGENT_BROWSER_USE_SYSTEM_CA, '1');
  assert.equal(env.AGENT_BROWSER_CONFIRM_ACTIONS, 'click,fill');

  const plain = browserEnv({}, {});
  for (const key of ['AGENT_BROWSER_PROFILE', 'AGENT_BROWSER_STATE', 'AGENT_BROWSER_HEADED', 'AGENT_BROWSER_IDLE_TIMEOUT_MS', 'AGENT_BROWSER_NAMESPACE', 'AGENT_BROWSER_CA_CERT', 'AGENT_BROWSER_USE_SYSTEM_CA', 'AGENT_BROWSER_CONFIRM_ACTIONS']) {
    assert.equal(key in plain, false, key + ' must be unset for the defaults');
  }
  assert.equal('AGENT_BROWSER_HEADED' in browserEnv({ browserHeaded: false }, {}), false);
  assert.equal('AGENT_BROWSER_USE_SYSTEM_CA' in browserEnv({ browserUseSystemCa: false }, {}), false);
  const base = {};
  browserEnv({ browserHeaded: true }, base);
  assert.deepEqual(base, {}, "the caller's base env is not mutated");
});

test('2.4.3 confirm actions: ONE comma-joined AGENT_BROWSER_CONFIRM_ACTIONS, never one --confirm-actions flag per action', () => {
  const args = browserArgs({ browserConfirmActions: 'click, eval' });
  assert.equal(args.some((a) => a === '--confirm-actions' || String(a).startsWith('--confirm-actions')), false, 'no per-action flag (a flag keeps only its last value)');
  const env = browserEnv({ browserConfirmActions: 'click, eval' }, {});
  assert.equal(env.AGENT_BROWSER_CONFIRM_ACTIONS, 'click,eval');
  assert.equal('AGENT_BROWSER_CONFIRM_ACTIONS' in browserEnv({ browserConfirmActions: ' , ' }, {}), false);
});

test('2.4.3 browserArgs: only --tools and --session on the mcp command line; the settings travel in the env instead', () => {
  const settings = {
    browserTools: 'core', browserSession: 'arya', browserProfile: 'C:\\p', browserStateFile: 'C:\\s.json',
    browserHeaded: true, browserIdleTimeout: '30m', browserNamespace: 'ns', browserCaCert: 'C:\\ca.pem',
    browserUseSystemCa: true, browserConfirmActions: 'click', browserCdp: '9351', browserExecutablePath: 'C:\\chrome.exe',
  };
  const args = browserArgs(settings);
  assert.deepEqual(args.slice(args.indexOf('mcp') + 1), ['--tools', 'core', '--session', 'arya']);
  for (const flag of ['--profile', '--state', '--headed', '--idle-timeout', '--namespace', '--ca-cert', '--use-system-ca', '--confirm-actions', '--cdp', '--executable-path']) {
    assert.equal(args.some((a) => a === flag || String(a).startsWith(flag + '=')), false, flag + ' is not a flag the mcp server forwards');
  }
  const env = browserEnv(settings, {});
  assert.equal(env.AGENT_BROWSER_CDP, '9351');
  assert.equal(env.AGENT_BROWSER_EXECUTABLE_PATH, 'C:\\chrome.exe');
  assert.equal(env.AGENT_BROWSER_PROFILE, 'C:\\p');
  assert.equal(env.AGENT_BROWSER_HEADED, '1');
  assert.deepEqual(browserArgs({}).slice(1), ['mcp'], 'nothing configured: no flags after mcp');
});

test('2.4.3 idleTimeoutMs: durations to whole milliseconds, a bare number is ms, empty or unreadable is null', () => {
  assert.equal(idleTimeoutMs(''), null);
  assert.equal(idleTimeoutMs('  '), null);
  assert.equal(idleTimeoutMs('45s'), 45000);
  assert.equal(idleTimeoutMs('30m'), 1800000);
  assert.equal(idleTimeoutMs('1h'), 3600000);
  assert.equal(idleTimeoutMs('1.5h'), 5400000);
  assert.equal(idleTimeoutMs('500ms'), 500);
  assert.equal(idleTimeoutMs('2d'), 172800000);
  assert.equal(idleTimeoutMs('0'), 0);
  assert.equal(idleTimeoutMs('8000'), 8000);
  assert.equal(idleTimeoutMs('soon'), null);
  assert.equal(idleTimeoutMs('10 weeks'), null);
  assert.equal(browserEnv({ browserIdleTimeout: '0' }, {}).AGENT_BROWSER_IDLE_TIMEOUT_MS, '0', '0 disables the idle shutdown and is passed on');
  assert.equal('AGENT_BROWSER_IDLE_TIMEOUT_MS' in browserEnv({ browserIdleTimeout: 'soon' }, {}), false);
});

test('2.4.3 tool profiles: comma-combined profiles are accepted and canonical (core,debug = 76 tools in 0.45.1; measured 2026-12-19)', () => {
  assert.deepEqual([...BROWSER_TOOL_PROFILES], ['core', 'network', 'state', 'debug', 'tabs', 'react', 'mobile', 'webmcp', 'all']);
  assert.equal(normalizeToolProfile('core'), 'core');
  assert.equal(normalizeToolProfile('core,debug'), 'core,debug');
  assert.equal(normalizeToolProfile(' core , debug '), 'core,debug');
  assert.equal(normalizeToolProfile('core,core'), 'core');
  assert.equal(normalizeToolProfile('core,nope'), null);
  assert.equal(normalizeToolProfile(''), null);
  assert.equal(normalizeSettings({ browserTools: 'core,debug' }).browserTools, 'core,debug');
  assert.equal(normalizeSettings({}).browserTools, 'core,debug,tabs', '3.0 default is the everyday surface (80 tools measured on 0.45.1)');
  assert.equal(normalizeSettings({ browserTools: 'core' }).browserTools, 'core');
  assert.throws(() => normalizeSettings({ browserTools: 'core,nope' }), /browserTools must be one of/);
  const bad = repairStaleSettings({ ...DEFAULT_SETTINGS, browserTools: 'everything' });
  assert.equal(bad.value.browserTools, undefined);
  assert.ok(bad.repaired.some((r) => r.startsWith('browserTools:')));
  const sloppy = repairStaleSettings({ ...DEFAULT_SETTINGS, browserTools: ' debug , core ' });
  assert.equal(sloppy.value.browserTools, 'debug,core');
  assert.deepEqual(sloppy.repaired, []);
  // the page and the host schema offer the combined option too
  const client = readFileSync('C:\\Tools\\_arya\\plugins-030\\dsh-arya-computer-use\\client.js', 'utf8');
  assert.ok(client.includes("id: 'core,debug,tabs', short: 'core,debug,tabs · 80'"), 'the settings menu lists the everyday preset (core,debug,tabs, 80 tools)');
  assert.ok(client.includes("id: 'core,debug', short: 'core,debug · 76'"), 'the settings menu lists core,debug (76 tools measured)');
  assert.ok(client.includes("id: 'all', short: 'all · 161'"), 'the settings menu lists everything (161 tools)');
  const index = readFileSync('C:\\Tools\\_arya\\plugins-030\\dsh-arya-computer-use\\index.js', 'utf8');
  assert.ok(index.includes('or several joined with commas'), 'the schema description says profiles can be combined');
});
