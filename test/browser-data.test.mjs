// 2.3.0 — "Clear browser data": the off-switch for Remember browser sessions.
// 2.4.0 — one login, one lane: every saved sign-in has its own browser lane
// (agent-browser session), so Clear browser data covers every lane the vault
// names (plus orphaned login-v-… lanes), listing them in the status.
// Unit tests drive the route and the logic with an injected runner; one Windows
// test runs the REAL agent-browser 0.45.1 CLI against a throwaway home.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import {
  BROWSER_PATH, browserLane, laneNames, stateKeyOf, ORPHAN_LANE_KEY, stateFilesForKey, liveSessionNames,
  browserDataStatus, clearBrowserData, createBrowserDataHandler, runAgentBrowser,
} from '../mcp/browser-data.mjs';
import { isLoopbackAddress } from '../mcp/vault-http.mjs';
import { browserArgs, browserEnv } from '../mcp/policy-relay.mjs';
import { DEFAULT_SETTINGS, normalizeSettings, LEGACY_SETTINGS_KEYS } from '../mcp/settings.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const tempDir = () => mkdtempSync(join(tmpdir(), 'arya-browser-data-'));

// 3.3.0 F1: these routes also read the lane profile folders under the user's home
// (%USERPROFILE%\.agent-browser\profiles). Every test in this file therefore runs in
// a throwaway home: a unit test must never count, and Clear must never delete, the
// person's real lane profiles (measured: before this sandbox the Clear test below
// wiped the real default-lane profile on this PC).
const TEST_HOME = mkdtempSync(join(tmpdir(), 'arya-browser-data-home-'));
const realUserProfile = process.env.USERPROFILE;
const realHome = process.env.HOME;
process.env.USERPROFILE = TEST_HOME;
process.env.HOME = TEST_HOME;
process.on('exit', () => {
  if (realUserProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = realUserProfile;
  if (realHome === undefined) delete process.env.HOME; else process.env.HOME = realHome;
  try { rmSync(TEST_HOME, { recursive: true, force: true }); } catch { /* best effort */ }
});

/* --------------------------------------------------------------- the lane */

test('2.3.0/2.4.0 clear browser data: the lane follows browserArgs — session name, namespace, off when Remember is off or a browser is attached', () => {
  const plain = browserLane({});
  assert.equal(plain.session, 'default');
  assert.equal(plain.namespace, '');
  assert.equal(plain.remember, true, 'Remember browser sessions is on by default');
  assert.equal(plain.attached, false);

  const named = browserLane({ browserSession: 'arya', browserNamespace: 'work' });
  assert.equal(named.session, 'arya', 'the same --session the lane passes is the default lane');
  assert.equal(named.namespace, 'work');

  assert.equal(browserLane({ browserRememberSessions: false }).remember, false);
  const attached = browserLane({ browserCdp: '9351', browserRememberSessions: true });
  assert.equal(attached.attached, true);
  assert.equal(attached.remember, false);

  // the restart-stable session name: nothing in the lane randomises it per task
  const relay = readFileSync(join(ROOT, 'mcp', 'policy-relay.mjs'), 'utf8');
  assert.ok(relay.includes("if (session) args.push('--session', session);"), 'only the configured session name is passed; no per-task random name');
  assert.ok(relay.includes("const session = text(lane) || text(settings.browserSession);"), '3.3.0: a lane child gets its own --session; the configured one is the default');
  // 2.4.0: no server-wide restore key and no --restore flag; persistence is per call (restore: true on open / tab_new)
  assert.equal('AGENT_BROWSER_RESTORE' in browserEnv({ browserSession: 'arya', browserRememberSessions: true }, {}), false);
  assert.equal('AGENT_BROWSER_RESTORE' in browserEnv({}, { AGENT_BROWSER_RESTORE: 'stray' }), false);
  assert.equal(browserArgs({ browserSession: 'arya', browserRememberSessions: true }).includes('--restore'), false);
  assert.equal(browserArgs({ browserCdp: '9351', browserRememberSessions: true }).includes('--restore'), false);
  // and the settings default really is on + the schema + the page carry the knob
  assert.equal(normalizeSettings({}).browserRememberSessions, true);
  const index = readFileSync(join(ROOT, 'index.js'), 'utf8');
  assert.match(index, /browserRememberSessions: z\.boolean\(\)\.default\(true\)/);
  const client = readFileSync(join(ROOT, 'client.js'), 'utf8');
  assert.ok(client.includes("tr('browserRememberSessionsCaption')"), 'a visible helper under the Remember switch (paused wording replaces it while it cannot work — 3.0)');
  assert.ok(client.includes("'data-arya-remember': rememberPausedReason"), 'the Remember switch reads as paused when Allowed websites is set or a browser is attached');
  assert.ok(client.includes('Remember browser sessions'));
  assert.ok(client.includes('Keeps you signed in between sessions'));
});

test('2.4.0 lanes: the route is told the vault lanes by name; only our lane names and orphaned login-v-… keys are ever acted on', () => {
  assert.deepEqual(laneNames({}), ['default']);
  assert.deepEqual(laneNames({ browserSession: 'arya', browserNamespace: 'work' }), ['arya']);
  assert.deepEqual(laneNames({}, ['login-v-aaaa00000011', 'login-v-bbbb00000022', 'arya']), ['default', 'login-v-aaaa00000011', 'login-v-bbbb00000022', 'arya'], 'default first, then the vault lanes in order, deduped');
  assert.deepEqual(laneNames({ browserSession: 'arya' }, ['login-v-aaaa00000011', 'arya']), ['arya', 'login-v-aaaa00000011']);
  assert.deepEqual(laneNames({ browserSession: 'arya' }, ['arya', 'Work-1']), ['arya', 'Work-1']);
  assert.deepEqual(laneNames({}, ['', null, 7]), ['default'], 'junk ignored');
  // the automatic lane shape is what can be recognised without the vault (deleted entry)
  assert.equal(ORPHAN_LANE_KEY.test('login-v-aaaa00000011'), true);
  assert.equal(ORPHAN_LANE_KEY.test('login-v-aaaa0000001'), false);
  assert.equal(ORPHAN_LANE_KEY.test('login-v-AAAA00000011'), false);
  assert.equal(ORPHAN_LANE_KEY.test('omy-lane'), false);
  assert.equal(ORPHAN_LANE_KEY.test('default'), false);
  // live session list shapes: names, or objects carrying one
  assert.deepEqual(liveSessionNames({ json: { data: { sessions: ['a', 'b'] } } }), ['a', 'b']);
  assert.deepEqual(liveSessionNames({ json: { data: { sessions: [{ name: 'a' }, { session: 'b' }, { id: 'c' }] } } }), ['a', 'b', 'c']);
  assert.deepEqual(liveSessionNames({ json: { data: {} } }), []);
  assert.deepEqual(liveSessionNames(null), []);
});

/* ------------------------------------------------------- state file naming */

test('2.3.0 clear browser data: saved state files are matched to the restore key only', () => {
  const files = [
    { filename: 'v2@.default.default.json' },
    { filename: 'v2@.default.abc.json.enc' },
    { filename: 'v2@.default.abc.json.previous' },
    { filename: 'default.json' },
    { filename: 'v2@.defaultish.default.json', nope: true },
    { filename: 'v2@.other.default.json' },
    { filename: 'omb-bot-xyz.json.enc' },
    { filename: 'default.settings' },
  ];
  const names = stateFilesForKey(files, 'default').map((f) => f.filename);
  assert.deepEqual(names, ['v2@.default.default.json', 'v2@.default.abc.json.enc', 'v2@.default.abc.json.previous', 'default.json']);
  assert.deepEqual(stateFilesForKey([{ filename: 'v2@.a.b.json' }, { filename: 'v2@.ab.c.json' }], 'a').map((f) => f.filename), ['v2@.a.b.json']);
  assert.deepEqual(stateFilesForKey(undefined, 'default'), []);
  // each file belongs to exactly one restore key (= the session name with restore: true)
  assert.equal(stateKeyOf('v2@.login-v-aaaa00000011.login-v-aaaa00000011.json'), 'login-v-aaaa00000011');
  assert.equal(stateKeyOf('v2@.login-v-aaaa00000011.s9_x.json.enc'), 'login-v-aaaa00000011');
  assert.equal(stateKeyOf('v2@.default.default.json.previous'), 'default');
  assert.equal(stateKeyOf('login-v-aaaa00000011.json'), 'login-v-aaaa00000011');
  assert.equal(stateKeyOf('omb-bot-xyz.json.enc'), 'omb-bot-xyz', 'a legacy file name yields a key - which is never one of ours');
  assert.equal(ORPHAN_LANE_KEY.test(stateKeyOf('omb-bot-xyz.json.enc')), false, 'OpenMausBot names never look like an orphaned automatic lane');
  assert.equal(ORPHAN_LANE_KEY.test(stateKeyOf('omb-login-v-aaaa00000011.json')), false, 'the whole key must be the lane shape');
  assert.equal(stateKeyOf('default.settings'), '');
  assert.equal(stateKeyOf(undefined), '');
});

/* ------------------------------------------------------------------ status */

const runner = (answers) => {
  const calls = [];
  const run = (args) => {
    calls.push(args.join(' '));
    const joined = args.join(' ');
    const kind = joined.includes('state list') ? 'stateList' : joined.includes('state clear') ? 'clear' : joined.includes('session list') ? 'sessionList' : joined.includes(' close ') ? 'close' : '?';
    const answer = answers[kind];
    const value = typeof answer === 'function' ? answer(args) : answer;
    if (value instanceof Error) throw value;
    return value;
  };
  run.calls = calls;
  return run;
};
const FILES = (files) => ({ ok: true, json: { success: true, data: { directory: 'C:\\Users\\x\\.agent-browser\\sessions', files } } });
const LIVE = (sessions) => ({ ok: true, json: { success: true, data: { sessions } } });

test('2.4.0 clear browser data status: lists every lane (default + vault lanes + orphaned login-v-… keys) with its live flag and saved-state count', () => {
  let run = runner({ stateList: FILES([]), sessionList: LIVE([]) });
  let status = browserDataStatus({}, { run });
  assert.equal(status.clearable, false);
  assert.equal(status.savedStates, 0);
  assert.equal(status.unavailable, false);
  assert.equal(status.session, 'default');
  assert.deepEqual(status.lanes, [{ session: 'default', live: false, savedStates: 0 }]);
  assert.deepEqual(run.calls, ['--session default state list --json', '--session default session list --json']);

  // another restore key's file is not ours
  run = runner({ stateList: FILES([{ filename: 'v2@.default.default.json' }, { filename: 'v2@.other.other.json' }, { filename: 'v2@.bot-zzz.bot-zzz.json' }]), sessionList: LIVE([]) });
  status = browserDataStatus({}, { run });
  assert.equal(status.savedStates, 1);
  assert.equal(status.clearable, true);
  assert.equal(status.lanes[0].savedStates, 1);

  // every lane the vault names is listed with its own count and live flag
  const lanes = ['login-v-aaaa00000011', 'login-v-bbbb00000022'];
  run = runner({
    stateList: FILES([
      { filename: 'v2@.login-v-aaaa00000011.login-v-aaaa00000011.json' },
      { filename: 'v2@.login-v-aaaa00000011.login-v-aaaa00000011.json.previous' },
    ]),
    sessionList: LIVE(['login-v-aaaa00000011', 'bot-other']),
  });
  status = browserDataStatus({}, { run, lanes });
  assert.deepEqual(status.lanes.map((l) => l.session), ['default', ...lanes]);
  assert.deepEqual(status.lanes[1], { session: 'login-v-aaaa00000011', live: true, savedStates: 2 });
  assert.deepEqual(status.lanes[2], { session: 'login-v-bbbb00000022', live: false, savedStates: 0 });
  assert.equal(status.live, true);
  assert.equal(status.liveSessions, 1);
  assert.equal(status.savedStates, 2);
  assert.equal(status.clearable, true);

  // an orphaned automatic lane (entry deleted, state still on disk) is found and clearable
  run = runner({ stateList: FILES([{ filename: 'v2@.login-v-deadbeef0001.login-v-deadbeef0001.json' }, { filename: 'v2@.bot-zzz.bot-zzz.json' }]), sessionList: LIVE([]) });
  status = browserDataStatus({}, { run, lanes: [] });
  assert.deepEqual(status.lanes.map((l) => [l.session, l.savedStates, l.orphan === true]), [['default', 0, false], ['login-v-deadbeef0001', 1, true]]);
  assert.equal(status.savedStates, 1);
  assert.equal(status.clearable, true);

  // a live lane can be closed even before anything is saved
  run = runner({ stateList: FILES([]), sessionList: LIVE(['default']) });
  status = browserDataStatus({}, { run });
  assert.equal(status.live, true);
  assert.equal(status.clearable, true, 'a live session can be closed even before anything is saved');

  run = runner({ stateList: FILES([]), sessionList: LIVE([]) });
  browserDataStatus({ browserSession: 'arya', browserNamespace: 'work' }, { run });
  assert.equal(run.calls[0], '--session arya --namespace work state list --json');
});

test('2.3.0/2.4.0 clear browser data status: attached to the person\'s own browser there is nothing of ours to clear; an unavailable engine says so', () => {
  let run = runner({});
  const attached = browserDataStatus({ browserCdp: '9351' }, { run, lanes: ['login-v-aaaa00000011'] });
  assert.equal(attached.attached, true);
  assert.equal(attached.clearable, false);
  assert.equal(attached.unavailable, false);
  assert.deepEqual(attached.lanes, []);
  assert.deepEqual(run.calls, [], 'a CDP-attached lane is never asked to close or clear');

  run = runner({ stateList: { ok: false, unavailable: true } });
  const status = browserDataStatus({}, { run });
  assert.equal(status.unavailable, true);
  assert.equal(status.clearable, false);
  assert.deepEqual(status.lanes, []);
});

/* ------------------------------------------------------------------- clear */

test('2.4.0 clear browser data: closes and clears EVERY lane the vault names and any orphaned login-v-… lane — nothing else', () => {
  const lanes = ['login-v-aaaa00000011', 'login-v-bbbb00000022'];
  const deletedFor = (args) => ({ ok: true, json: { success: true, data: { deleted: (args[args.length - 2] === 'login-v-bbbb00000022' || args[args.length - 2] === 'login-v-deadbeef0001') ? 1 : 0 } } });
  const run = runner({
    stateList: FILES([
      { filename: 'v2@.login-v-aaaa00000011.login-v-aaaa00000011.json' },
      { filename: 'v2@.login-v-deadbeef0001.login-v-deadbeef0001.json' },
      { filename: 'v2@.bot-zzz.bot-zzz.json' },
    ]),
    close: { ok: true, json: { success: true, data: { closed: true } } },
    clear: deletedFor,
  });
  const result = clearBrowserData({}, { run, lanes });
  assert.equal(result.ok, true);
  assert.equal(result.closed, true);
  assert.equal(result.closedLanes, 4, 'default + two vault lanes + the orphan lane were closed');
  assert.equal(result.deleted, 2);
  assert.equal(result.cleared, true);
  assert.deepEqual(result.lanes, ['default', 'login-v-aaaa00000011', 'login-v-bbbb00000022', 'login-v-deadbeef0001']);
  assert.deepEqual(run.calls, [
    '--session default state list --json',
    '--session default close --json', '--session default state clear default --json',
    '--session login-v-aaaa00000011 close --json', '--session login-v-aaaa00000011 state clear login-v-aaaa00000011 --json',
    '--session login-v-bbbb00000022 close --json', '--session login-v-bbbb00000022 state clear login-v-bbbb00000022 --json',
    '--session login-v-deadbeef0001 close --json', '--session login-v-deadbeef0001 state clear login-v-deadbeef0001 --json',
  ], 'close then clear, lane by lane; no bot-* or other name is ever addressed');
  assert.ok(run.calls.every((line) => !line.includes('bot-')), 'OpenMausBot\'s own sessions are never touched');
});

test('2.3.0/2.4.0 clear browser data: nothing to clear is a clean no-op; attached is untouched; an unavailable engine is an error', () => {
  const dry = runner({ stateList: FILES([]), close: { ok: true, json: { success: true, data: { closed: false } } }, clear: { ok: true, json: { success: true, data: { deleted: 0 } } } });
  const nothing = clearBrowserData({ browserSession: 'arya', browserNamespace: 'work' }, { run: dry });
  assert.equal(nothing.ok, true);
  assert.equal(nothing.cleared, false);
  assert.equal(nothing.closed, false);
  assert.equal(nothing.deleted, 0);
  assert.deepEqual(dry.calls, [
    '--session arya --namespace work state list --json',
    '--session arya --namespace work close --json', '--session arya --namespace work state clear arya --json',
  ]);

  const attached = runner({});
  const att = clearBrowserData({ browserCdp: '9351' }, { run: attached });
  assert.equal(att.cleared, false);
  assert.equal(att.attached, true);
  assert.deepEqual(attached.calls, []);

  const broken = runner({ stateList: { ok: true, json: { success: true, data: { files: [] } } }, close: { ok: true, json: { success: true, data: { closed: false } } }, clear: { ok: false, unavailable: true } });
  const bad = clearBrowserData({}, { run: broken });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'unavailable');
});

/* ------------------------------------------------------------------- route */

async function startServer(handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: server.address().port };
}
async function call(port, method, path, options = {}) {
  const headers = { ...(options.headers || {}) };
  let body;
  if (typeof options.body === 'string') body = options.body;
  else if (options.body !== undefined) { body = JSON.stringify(options.body); headers['Content-Type'] = 'application/json'; }
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers, body });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, text, json, headers: res.headers };
}

test('2.4.0 clear browser data route: loopback only, same-origin JSON POST only, only the clear action, and the lanes come from getLanes', async () => {
  assert.equal(isLoopbackAddress('127.0.0.1'), true);
  assert.equal(isLoopbackAddress('::1'), true);
  assert.equal(isLoopbackAddress('10.0.0.9'), false);

  const run = runner({
    stateList: FILES([{ filename: 'v2@.default.default.json' }, { filename: 'v2@.login-v-aaaa00000011.login-v-aaaa00000011.json' }]),
    sessionList: LIVE(['login-v-aaaa00000011']),
    close: { ok: true, json: { success: true, data: { closed: true } } },
    clear: { ok: true, json: { success: true, data: { deleted: 1 } } },
  });
  const handler = createBrowserDataHandler({ getSettings: () => ({}), getLanes: () => ['login-v-aaaa00000011'], run });
  const { server, port } = await startServer(handler);
  try {
    const got = await call(port, 'GET', BROWSER_PATH);
    assert.equal(got.status, 200);
    assert.equal(got.json.ok, true);
    assert.equal(got.json.clearable, true);
    assert.equal(got.json.session, 'default');
    assert.equal(got.json.lanes.length, 2);
    assert.deepEqual(got.json.lanes.map((l) => l.session), ['default', 'login-v-aaaa00000011']);
    assert.equal(got.json.lanes[1].live, true);
    assert.equal(got.headers.get('cache-control'), 'no-store');

    const wrongType = await call(port, 'POST', BROWSER_PATH, { headers: { 'Content-Type': 'text/plain' }, body: '{"action":"clear"}' });
    assert.equal(wrongType.status, 415);
    assert.equal(wrongType.json.error, 'json_required');

    const badAction = await call(port, 'POST', BROWSER_PATH, { body: { action: 'delete-everything' } });
    assert.equal(badAction.status, 400);
    assert.equal(badAction.json.error, 'unknown_action');
    assert.equal(run.calls.length, 2, 'only the GET ran the engine; refused POSTs never did');

    const crossOrigin = await call(port, 'POST', BROWSER_PATH, { headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{"action":"clear"}' });
    assert.equal(crossOrigin.status, 403);
    assert.equal(crossOrigin.json.error, 'origin_mismatch');
    assert.equal(run.calls.length, 2, 'a cross-origin page cannot clear the browser data');

    assert.equal((await call(port, 'DELETE', BROWSER_PATH)).status, 405);

    const sameOrigin = await call(port, 'POST', BROWSER_PATH, { headers: { Origin: `http://127.0.0.1:${port}` }, body: { action: 'clear' } });
    assert.equal(sameOrigin.status, 200);
    assert.equal(sameOrigin.json.ok, true);
    assert.equal(sameOrigin.json.cleared, true);
    assert.equal(sameOrigin.json.closed, true);
    assert.equal(sameOrigin.json.deleted, 2);
    assert.equal(sameOrigin.json.deleted, 2, 'one per lane: states read as deleted by the stub');
    assert.deepEqual(sameOrigin.json.lanes, ['default', 'login-v-aaaa00000011']);
    assert.deepEqual(run.calls.slice(2), [
      '--session default state list --json',
      '--session default close --json', '--session default state clear default --json',
      '--session login-v-aaaa00000011 close --json', '--session login-v-aaaa00000011 state clear login-v-aaaa00000011 --json',
    ]);

    const rejected = await call(port, 'POST', BROWSER_PATH, { body: { action: 'clear' } }); // no Origin header: allowed like the vault route
    assert.equal(rejected.status, 200);
  } finally { server.close(); }
});

test('2.3.0 clear browser data route: not a loopback client gets 403 and the engine is never touched', async () => {
  const run = runner({ stateList: FILES([]), sessionList: LIVE([]) });
  const { server, port } = await startServer(createBrowserDataHandler({ getSettings: () => ({}), run, isLoopback: () => false }));
  try {
    const got = await call(port, 'GET', BROWSER_PATH);
    assert.equal(got.status, 403);
    assert.equal(got.json.error, 'loopback_only');
    const post = await call(port, 'POST', BROWSER_PATH, { body: { action: 'clear' } });
    assert.equal(post.status, 403);
    assert.equal(run.calls.length, 0);
  } finally { server.close(); }
});

test('2.3.0 clear browser data never touches the password vault: clearing leaves vault.json byte-identical', async () => {
  const dir = tempDir();
  const vaultFile = join(dir, 'vault.json');
  const original = JSON.stringify({ format: 1, entries: [{ id: 'v-1', label: 'Demo', site: 'example.com', username: 'u', whenToUse: '', instructions: '', createdAt: 'x', updatedAt: 'x', secret: { alg: 'dpapi-currentuser-v1', scope: 'CurrentUser', data: 'ZmFrZQ==' } }] }, null, 2);
  writeFileSync(vaultFile, original, 'utf8');
  const before = readFileSync(vaultFile);
  const run = runner({ stateList: FILES([]), sessionList: LIVE([]), close: { ok: true, json: { success: true, data: { closed: true } } }, clear: { ok: true, json: { success: true, data: { deleted: 3 } } } });
  const { server, port } = await startServer(createBrowserDataHandler({ getSettings: () => ({ browserSession: 'arya' }), run }));
  let after;
  try {
    const res = await call(port, 'POST', BROWSER_PATH, { body: { action: 'clear' } });
    assert.equal(res.status, 200);
    assert.equal(res.json.cleared, true);
    after = readFileSync(vaultFile);
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
  assert.ok(after.equals(before), 'vault.json is byte-identical after clearing browser data');
  const source = readFileSync(join(ROOT, 'mcp', 'browser-data.mjs'), 'utf8');
  for (const forbidden of ['vault.mjs', 'unprotectSecret', 'decrypt', 'DPAPI', 'vault.json']) assert.equal(source.includes(forbidden), false, 'browser-data must not reach the vault: ' + forbidden);
  assert.ok(source.includes("from './vault-http.mjs'"), 'it only borrows the loopback check and the JSON body reader');
});

/* ------------------------------------------------- the real engine (0.45.1) */

test('2.3.0/2.4.0 clear browser data: the real agent-browser 0.45.1 CLI lists and clears restore state for this key only', (t) => {
  if (!existsSync(join(ROOT, 'node_modules', 'agent-browser', 'bin', 'agent-browser.js'))) return t.skip('agent-browser is not installed here');
  const sandbox = tempDir();
  const env = { ...process.env, USERPROFILE: sandbox, HOME: sandbox, APPDATA: join(sandbox, 'AppData', 'Roaming'), LOCALAPPDATA: join(sandbox, 'AppData', 'Local') };
  const run = (args) => runAgentBrowser(args, { env });
  const probe = run(['--session', 'probe', 'state', 'list', '--json']);
  if (!probe.ok) return t.skip('the agent-browser binary cannot start here');
  const settings = { browserSession: 'ctest', browserRememberSessions: true };
  const sessions = join(sandbox, '.agent-browser', 'sessions');
  mkdirSync(sessions, { recursive: true });
  try {
    let status = browserDataStatus(settings, { run });
    assert.equal(status.unavailable, false);
    assert.equal(status.savedStates, 0);
    assert.equal(status.clearable, false);
    assert.deepEqual(status.lanes.map((l) => l.session), ['ctest']);

    writeFileSync(join(sessions, 'v2@.ctest.ctest.json'), JSON.stringify({ cookies: [{ name: 'sid', value: 'x', domain: '.example.com' }], origins: [] }));
    writeFileSync(join(sessions, 'v2@.login-v-aaaa00000011.login-v-aaaa00000011.json'), JSON.stringify({ cookies: [{ name: 'sid', value: 'y', domain: '.example.com' }], origins: [] }));
    status = browserDataStatus(settings, { run, lanes: ['login-v-aaaa00000011'] });
    assert.equal(status.savedStates, 2);
    assert.equal(status.clearable, true);
    assert.deepEqual(status.lanes.map((l) => [l.session, l.savedStates]), [['ctest', 1], ['login-v-aaaa00000011', 1]]);
    writeFileSync(join(sessions, 'v2@.other.other.json'), JSON.stringify({ cookies: [], origins: [] }));

    const result = clearBrowserData(settings, { run });
    assert.equal(result.ok, true);
    assert.equal(result.deleted, 2, 'state clear <session> removes one restore key at a time: ctest and the orphaned login-v-… lane');
    assert.equal(existsSync(join(sessions, 'v2@.ctest.ctest.json')), false);
    assert.equal(existsSync(join(sessions, 'v2@.login-v-aaaa00000011.login-v-aaaa00000011.json')), false, 'the orphaned automatic lane was cleared too');
    assert.equal(existsSync(join(sessions, 'v2@.other.other.json')), true, 'another key\'s saved state stays');

    status = browserDataStatus(settings, { run });
    assert.equal(status.savedStates, 0);
    assert.equal(status.clearable, false);
  } finally { rmSync(sandbox, { recursive: true, force: true }); }
});
