// 2.3.0 — "Clear browser data": the off-switch for Remember browser sessions.
// Unit tests drive the route and the logic with an injected runner; one Windows
// test runs the REAL agent-browser 0.45.1 CLI against a throwaway home.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import {
  BROWSER_PATH, browserLane, stateFilesForKey, browserDataStatus, clearBrowserData,
  createBrowserDataHandler, runAgentBrowser,
} from '../mcp/browser-data.mjs';
import { isLoopbackAddress } from '../mcp/vault-http.mjs';
import { browserArgs, browserEnv } from '../mcp/policy-relay.mjs';
import { DEFAULT_SETTINGS, normalizeSettings, LEGACY_SETTINGS_KEYS } from '../mcp/settings.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const tempDir = () => mkdtempSync(join(tmpdir(), 'arya-browser-data-'));

/* --------------------------------------------------------------- the lane */

test('2.3.0 clear browser data: the lane follows browserArgs — session name, namespace, off when Remember is off or a browser is attached', () => {
  const plain = browserLane({});
  assert.equal(plain.session, 'default');
  assert.equal(plain.namespace, '');
  assert.equal(plain.remember, true, 'Remember browser sessions is on by default');
  assert.equal(plain.attached, false);

  const named = browserLane({ browserSession: 'arya', browserNamespace: 'work' });
  assert.equal(named.session, 'arya', 'the same --session the lane passes is the restore key');
  assert.equal(named.namespace, 'work');

  assert.equal(browserLane({ browserRememberSessions: false }).remember, false);
  const attached = browserLane({ browserCdp: '9351', browserRememberSessions: true });
  assert.equal(attached.attached, true);
  assert.equal(attached.remember, false);
  assert.equal(browserArgs({ browserCdp: '9351', browserRememberSessions: true }).includes('--restore'), false, 'browserArgs agrees: no --restore when attached');

  // the restart-stable session name: nothing in the lane randomises it per task
  const relay = readFileSync(join(ROOT, 'mcp', 'policy-relay.mjs'), 'utf8');
  assert.ok(relay.includes("if (session) args.push('--session', session);"), 'only the configured session name is passed; no per-task random name');
  assert.ok(relay.includes("const session = text(settings.browserSession);"));
  assert.equal(browserEnv({ browserSession: 'arya', browserRememberSessions: true }, {}).AGENT_BROWSER_RESTORE, 'arya', 'the mcp server gets the same session name as the restore key (AGENT_BROWSER_RESTORE)');
  // and the settings default really is on + the schema + the page carry the knob
  assert.equal(normalizeSettings({}).browserRememberSessions, true);
  const index = readFileSync(join(ROOT, 'index.js'), 'utf8');
  assert.match(index, /browserRememberSessions: z\.boolean\(\)\.default\(true\)/);
  const client = readFileSync(join(ROOT, 'client.js'), 'utf8');
  assert.ok(client.includes("caption: tr('browserRememberSessionsCaption')"), 'a visible helper under the Remember switch');
  assert.ok(client.includes('Remember browser sessions'));
  assert.ok(client.includes('Keeps you signed in between sessions'));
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
});

/* ------------------------------------------------------------------ status */

const runner = (answers) => {
  const calls = [];
  const run = (args) => {
    calls.push(args.join(' '));
    const command = args.includes('close') ? 'close' : args.includes('info') ? 'info' : args.includes('list') ? 'list' : args.includes('clear') ? 'clear' : '?';
    const answer = answers[command];
    if (answer instanceof Error) throw answer;
    return answer;
  };
  run.calls = calls;
  return run;
};
const INFO = (active) => ({ ok: true, json: { success: true, data: { active, session: 'default' } } });
const LIST = (files) => ({ ok: true, json: { success: true, data: { directory: 'C:\\Users\\x\\.agent-browser\\sessions', files } } });

test('2.3.0 clear browser data status: nothing saved and no live session is not clearable; a saved state file or a live session is', () => {
  let run = runner({ info: INFO(false), list: LIST([]) });
  let status = browserDataStatus({}, { run });
  assert.equal(status.clearable, false);
  assert.equal(status.savedStates, 0);
  assert.equal(status.unavailable, false);
  assert.deepEqual(run.calls, ['--session default session info --json', '--session default state list --json']);

  run = runner({ info: INFO(false), list: LIST([{ filename: 'v2@.default.default.json' }, { filename: 'v2@.other.other.json' }]) });
  status = browserDataStatus({}, { run });
  assert.equal(status.savedStates, 1, 'another restore key\'s file is not ours');
  assert.equal(status.clearable, true);

  run = runner({ info: INFO(true), list: LIST([]) });
  status = browserDataStatus({}, { run });
  assert.equal(status.live, true);
  assert.equal(status.clearable, true, 'a live session can be closed even before anything is saved');

  run = runner({ info: INFO(false), list: LIST([]) });
  status = browserDataStatus({ browserSession: 'arya', browserNamespace: 'work' }, { run });
  assert.deepEqual(run.calls[0], '--session arya --namespace work session info --json');
});

test('2.3.0 clear browser data status: attached to the person\'s own browser there is nothing of ours to clear; an unavailable engine says so', () => {
  let run = runner({});
  const attached = browserDataStatus({ browserCdp: '9351' }, { run });
  assert.equal(attached.attached, true);
  assert.equal(attached.clearable, false);
  assert.equal(attached.unavailable, false);
  assert.deepEqual(run.calls, [], 'a CDP-attached lane is never asked to close or clear');

  run = runner({ info: { ok: false, unavailable: true } });
  const status = browserDataStatus({}, { run });
  assert.equal(status.unavailable, true);
  assert.equal(status.clearable, false);
});

/* ------------------------------------------------------------------- clear */

test('2.3.0 clear browser data: closes the lane\'s session, then clears that restore key\'s saved state — nothing else', () => {
  const run = runner({ close: { ok: true, json: { success: true, data: { closed: true } } }, clear: { ok: true, json: { success: true, data: { deleted: 2 } } } });
  const result = clearBrowserData({}, { run });
  assert.equal(result.ok, true);
  assert.equal(result.closed, true);
  assert.equal(result.deleted, 2);
  assert.equal(result.cleared, true);
  assert.deepEqual(run.calls, ['--session default close --json', '--session default state clear default --json'], 'close first (it saves), then clear');

  const dry = runner({ close: { ok: true, json: { success: true, data: { closed: false } } }, clear: { ok: true, json: { success: true, data: { deleted: 0 } } } });
  const nothing = clearBrowserData({ browserSession: 'arya', browserNamespace: 'work' }, { run: dry });
  assert.equal(nothing.ok, true);
  assert.equal(nothing.cleared, false);
  assert.deepEqual(dry.calls, ['--session arya --namespace work close --json', '--session arya --namespace work state clear arya --json'], 'the same session name the lane uses is the restore key');

  const attached = runner({});
  const att = clearBrowserData({ browserCdp: '9351' }, { run: attached });
  assert.equal(att.cleared, false);
  assert.equal(att.attached, true);
  assert.deepEqual(attached.calls, []);

  const broken = runner({ close: { ok: true, json: { success: true, data: { closed: false } } }, clear: { ok: false, unavailable: true } });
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

test('2.3.0 clear browser data route: loopback only, same-origin JSON POST only, and only the clear action', async () => {
  assert.equal(isLoopbackAddress('127.0.0.1'), true);
  assert.equal(isLoopbackAddress('::1'), true);
  assert.equal(isLoopbackAddress('10.0.0.9'), false);

  const run = runner({ info: INFO(true), list: LIST([{ filename: 'v2@.default.default.json' }]), close: { ok: true, json: { success: true, data: { closed: true } } }, clear: { ok: true, json: { success: true, data: { deleted: 1 } } } });
  const handler = createBrowserDataHandler({ getSettings: () => ({}), run });
  const { server, port } = await startServer(handler);
  try {
    const got = await call(port, 'GET', BROWSER_PATH);
    assert.equal(got.status, 200);
    assert.equal(got.json.ok, true);
    assert.equal(got.json.clearable, true);
    assert.equal(got.json.session, 'default');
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
    assert.equal(sameOrigin.json.deleted, 1);
    assert.deepEqual(run.calls.slice(2), ['--session default close --json', '--session default state clear default --json']);

    const rejected = await call(port, 'POST', BROWSER_PATH, { body: { action: 'clear' } }); // no Origin header: allowed like the vault route
    assert.equal(rejected.status, 200);
  } finally { server.close(); }
});

test('2.3.0 clear browser data route: not a loopback client gets 403 and the engine is never touched', async () => {
  const run = runner({ info: INFO(true), list: LIST([]) });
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
  const run = runner({ close: { ok: true, json: { success: true, data: { closed: true } } }, clear: { ok: true, json: { success: true, data: { deleted: 3 } } } });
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

test('2.3.0 clear browser data: the real agent-browser 0.45.1 CLI lists and clears restore state for this key only', (t) => {
  if (!existsSync(join(ROOT, 'node_modules', 'agent-browser', 'bin', 'agent-browser.js'))) return t.skip('agent-browser is not installed here');
  const sandbox = tempDir();
  const env = { ...process.env, USERPROFILE: sandbox, HOME: sandbox, APPDATA: join(sandbox, 'AppData', 'Roaming'), LOCALAPPDATA: join(sandbox, 'AppData', 'Local') };
  const run = (args) => runAgentBrowser(args, { env });
  const probe = run(['--session', 'probe', 'session', 'info', '--json']);
  if (!probe.ok) return t.skip('the agent-browser binary cannot start here');
  const settings = { browserSession: 'ctest', browserRememberSessions: true };
  const sessions = join(sandbox, '.agent-browser', 'sessions');
  mkdirSync(sessions, { recursive: true });
  try {
    let status = browserDataStatus(settings, { run });
    assert.equal(status.unavailable, false);
    assert.equal(status.savedStates, 0);
    assert.equal(status.clearable, false);

    writeFileSync(join(sessions, 'v2@.ctest.ctest.json'), JSON.stringify({ cookies: [{ name: 'sid', value: 'x', domain: '.example.com' }], origins: [] }));
    status = browserDataStatus(settings, { run });
    assert.equal(status.savedStates, 1);
    assert.equal(status.clearable, true);
    writeFileSync(join(sessions, 'v2@.other.other.json'), JSON.stringify({ cookies: [], origins: [] }));

    const result = clearBrowserData(settings, { run });
    assert.equal(result.ok, true);
    assert.equal(result.deleted, 1, 'state clear <session> removes only this restore key');
    assert.equal(existsSync(join(sessions, 'v2@.ctest.ctest.json')), false);
    assert.equal(existsSync(join(sessions, 'v2@.other.other.json')), true, 'another key\'s saved state stays');

    status = browserDataStatus(settings, { run });
    assert.equal(status.savedStates, 0);
    assert.equal(status.clearable, false);
  } finally { rmSync(sandbox, { recursive: true, force: true }); }
});
