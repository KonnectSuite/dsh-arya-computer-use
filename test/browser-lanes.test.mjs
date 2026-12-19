// 2.4.0 — "one login, one lane": every saved sign-in has its own browser lane
// (an agent-browser session). This file holds the two behavioural proofs:
//   - the fake two-account SSO host (one sign-in host, two accounts, cookie A
//     vs cookie B): one shared lane signs the second account in as the first,
//     a lane per entry never does;
//   - the per-lane Remember persistence (R6): the relay restores by the
//     session's own name, so a second lane never comes up as the first account.
// Plus the lane-name rules and the page hooks for the lane field. Dummy data.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  addEntry, updateEntry, findEntry, listEntries, publicEntry,
  cleanBrowserSession, resolveBrowserSession, browserSessionSettingOf, isOwnLane,
} from '../mcp/vault.mjs';
import { createPolicyRelay, browserEnv, browserArgs } from '../mcp/policy-relay.mjs';

const ROOT = join(import.meta.dirname, '..');
const DUMMY = 'DummyPass!234';
const tempDir = () => mkdtempSync(join(tmpdir(), 'arya-lanes-test-'));

/* ---------------------------------------- the fake two-account SSO host
 * One sign-in host (like login.microsoftonline.com) serving two accounts.
 *   GET /login?want=X  -> 302, Set-Cookie acct=X, back to /home?want=X
 *   GET /home?want=X   -> the page text, from the request's acct cookie:
 *                           no cookie        LOGIN REQUIRED
 *                           cookie === want  SIGNED IN as <cookie>
 *                           cookie !== want  SIGNED IN as <cookie> (WRONG ACCOUNT; asked for <want>)
 * That last line is the collision the person hit: a browser already signed in
 * as account A answers account B's sign-in with A's identity.
 */
function ssoServer() {
  return createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const m = /(?:^|;\s*)acct=([a-z]+)(?:;|$)/.exec(String(req.headers.cookie || ''));
    const cookie = m ? m[1] : '';
    if (u.pathname === '/login') {
      const want = u.searchParams.get('want') || 'outlook';
      res.writeHead(302, { 'Set-Cookie': 'acct=' + want + '; Path=/; Max-Age=604800; HttpOnly; SameSite=Lax', Location: '/home?want=' + want, 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (u.pathname === '/home') {
      const want = u.searchParams.get('want') || 'outlook';
      let state;
      if (!cookie) state = 'LOGIN REQUIRED';
      else if (cookie === want) state = 'SIGNED IN as ' + cookie;
      else state = 'SIGNED IN as ' + cookie + ' (WRONG ACCOUNT; asked for ' + want + ')';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end('<!doctype html><html><body><h1>' + state + '</h1></body></html>');
    }
    res.writeHead(404); res.end('nf');
  });
}

// A browser lane's cookie jar: `cookie` is the one Cookie header it sends.
// ssoFetch sends the jar's cookie, absorbs a Set-Cookie from the answer (the
// 302 of /login) and returns the page's state text.
function ssoFetch(jar, port, path) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: 'GET', headers: jar.cookie ? { Cookie: jar.cookie } : {} }, (res) => {
      const set = res.headers['set-cookie'];
      if (set && set.length) { const m = /acct=[a-z]+/.exec(String(set[0])); if (m) jar.cookie = m[0]; }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => { const h = /<h1>([^<]*)<\/h1>/.exec(body); resolve({ status: res.statusCode, text: h ? h[1] : body }); });
    });
    req.on('error', reject);
    req.end();
  });
}
const sso = async () => { const server = ssoServer(); await new Promise((r) => server.listen(0, '127.0.0.1', r)); return { server, port: server.address().port }; };

/* ------------------------------------------------------------------ the collision */

test('2.4.0 fake SSO host: one shared lane signs the second account in as the first (the collision); a lane per entry never does', async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  const { server, port } = await sso();
  const home = (jar, want) => ssoFetch(jar, port, '/home?want=' + want).then((r) => r.text);
  const login = (jar, want) => ssoFetch(jar, port, '/login?want=' + want);
  try {
    // Account A = Microsoft Outlook, account B = Infor CSD: two entries on the SAME sign-in host.
    const a = addEntry({ label: 'Microsoft Outlook', site: 'https://login.microsoftonline.com/', username: 'ada.outlook@example.com', password: DUMMY }, file);
    const b = addEntry({ label: 'Infor CSD', site: 'https://login.microsoftonline.com/', username: 'ada.infor@example.com', password: DUMMY }, file);
    const laneA = publicEntry(findEntry(a.id, file)).browserSession;
    const laneB = publicEntry(findEntry(b.id, file)).browserSession;
    assert.equal(laneA, 'login-' + a.id, 'an entry with no lane setting gets its own automatic lane');
    assert.equal(laneB, 'login-' + b.id);
    assert.notEqual(laneA, laneB, 'two sign-ins on one SSO host carry two different lanes');

    // --- ONE lane for both sign-ins: the 2.3.1 behaviour (every call in `default`) ---
    const shared = { cookie: '' };
    assert.equal(await home(shared, 'outlook'), 'LOGIN REQUIRED');
    await login(shared, 'outlook');
    assert.equal(await home(shared, 'outlook'), 'SIGNED IN as outlook');
    assert.equal(await home(shared, 'infor'), 'SIGNED IN as outlook (WRONG ACCOUNT; asked for infor)', 'one cookie jar: account B lands on account A');
    // and a vault_fill for B in that lane would now meet A\'s session (no password field / wrong account)

    // --- ONE lane per entry: two cookie jars, two accounts, one run ---
    const jarA = { cookie: '' }; // laneA
    const jarB = { cookie: '' }; // laneB
    assert.equal(await home(jarA, 'outlook'), 'LOGIN REQUIRED');
    await login(jarA, 'outlook');
    assert.equal(await home(jarA, 'outlook'), 'SIGNED IN as outlook');
    assert.equal(await home(jarB, 'infor'), 'LOGIN REQUIRED', 'account B is offered a fresh sign-in, never A\'s session');
    await login(jarB, 'infor');
    assert.equal(await home(jarB, 'infor'), 'SIGNED IN as infor');
    assert.equal(await home(jarA, 'outlook'), 'SIGNED IN as outlook', 'account A is still signed in after B signed in');
    assert.equal(jarA.cookie, 'acct=outlook');
    assert.equal(jarB.cookie, 'acct=infor');
    assert.notEqual(jarA.cookie, jarB.cookie, 'neither lane ever holds the other account\'s cookie');
    // the lanes are what the vault hands the agent: vault_list/vault_get name the entry's lane
    const listed = listEntries(file).map((e) => publicEntry(e));
    assert.deepEqual(listed.map((e) => e.browserSession).sort(), [laneA, laneB].sort());
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------- restore isolation (R6) */

test('2.4.0 restore isolation (R6): Remember browser sessions restores each lane by its own session name — a second lane never comes up as the first account', async () => {
  const { server, port } = await sso();
  const home = (jar, want) => ssoFetch(jar, port, '/home?want=' + want).then((r) => r.text);
  const login = (jar, want) => ssoFetch(jar, port, '/login?want=' + want);
  const LANE_A = 'login-v-aaaa00000011', LANE_B = 'login-v-bbbb00000022';
  try {
    // What a relay run sends for two opens (Remember browser sessions ON, no browser attached).
    const sent = [];
    const relay = createPolicyRelay({ lane: 'browser', child: { stdin: { write(line) { sent.push(JSON.parse(line)); }, end() {} } }, restore: true, write: () => {} });
    relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'agent_browser_open', arguments: { url: 'https://login.microsoftonline.com/', session: LANE_A } } }) + '\n');
    relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'agent_browser_open', arguments: { url: 'https://login.microsoftonline.com/', session: LANE_B } } }) + '\n');
    const argsOf = (id) => sent.find((m) => m.id === id).params.arguments;
    assert.equal(argsOf(1).restore, true, 'the relay asks agent-browser to restore on open');
    assert.equal(argsOf(2).restore, true);
    assert.equal(argsOf(1).session, LANE_A);
    assert.equal(argsOf(2).session, LANE_B);
    // agent-browser 0.45.1: restore:true means "use the current session as the key" (measured: state file v2@.<session>.<session>.json)
    const restoreKeyOf = (args) => (args.restore === true ? args.session : typeof args.restore === 'string' ? args.restore : null);
    assert.equal(restoreKeyOf(argsOf(1)), LANE_A);
    assert.equal(restoreKeyOf(argsOf(2)), LANE_B, 'the two lanes have two different restore keys');

    // --- simulate the saved states: `saved` maps restore key -> the cookie that lane saved ---
    const saved = new Map();
    const openLane = (args) => ({ cookie: saved.get(restoreKeyOf(args)) || '' }); // a browser opened with this restore key
    const closeLane = (name, jar) => { saved.set(name, jar.cookie); };

    // Run 1: lane A signs in as outlook and is closed (its state is saved under its own name).
    const jarA1 = openLane(argsOf(1));
    assert.equal(await home(jarA1, 'outlook'), 'LOGIN REQUIRED');
    await login(jarA1, 'outlook');
    assert.equal(await home(jarA1, 'outlook'), 'SIGNED IN as outlook');
    closeLane(LANE_A, jarA1);

    // Run 2 (a new relay / daemon): lane A is still signed in; lane B is a stranger.
    const jarA2 = openLane(argsOf(1));
    assert.equal(await home(jarA2, 'outlook'), 'SIGNED IN as outlook', 'lane A restores its own sign-in');
    const jarB2 = openLane(argsOf(2));
    assert.equal(jarB2.cookie, '', 'lane B restores nothing from lane A');
    assert.equal(await home(jarB2, 'infor'), 'LOGIN REQUIRED', 'account B is asked to sign in, not shown account A');
    assert.equal(saved.has(LANE_B), false);

    // R6, the 2.3.1 wiring: ONE server-wide restore key (AGENT_BROWSER_RESTORE = the
    // settings key or \'default\') meant lane A and lane B restored the SAME state — lane B
    // came up with A\'s cookie:
    const oldEnvKey = 'default';
    const oldSaved = new Map([[oldEnvKey, jarA1.cookie]]);
    const jarBUnderOldWiring = { cookie: oldSaved.get(oldEnvKey) || '' };
    assert.equal(await home(jarBUnderOldWiring, 'infor'), 'SIGNED IN as outlook (WRONG ACCOUNT; asked for infor)', 'the old one-key restore is how lane B came up as account A');
    // and that wiring is gone: no env key, no --restore flag
    assert.equal('AGENT_BROWSER_RESTORE' in browserEnv({ browserSession: 'arya', browserRememberSessions: true }, {}), false);
    assert.equal(browserArgs({ browserSession: 'arya', browserRememberSessions: true }).includes('--restore'), false);

    // Remember OFF: no restore is injected at all, so nothing is saved or restored.
    const offSent = [];
    const offRelay = createPolicyRelay({ lane: 'browser', child: { stdin: { write(line) { offSent.push(JSON.parse(line)); }, end() {} } }, restore: false, write: () => {} });
    offRelay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'agent_browser_open', arguments: { url: 'https://login.microsoftonline.com/', session: LANE_A } } }) + '\n');
    assert.equal('restore' in offSent.find((m) => m.id === 7).params.arguments, false);
  } finally {
    server.close();
  }
});

/* --------------------------------------------------------------- lane rules */

test('2.4.0 lane rules: a name is letters, numbers, hyphens, underscores (<=64); absent = own automatic lane, empty = the shared session, a name = a custom or shared-by-name lane', () => {
  // cleanBrowserSession
  assert.equal(cleanBrowserSession(undefined), undefined);
  assert.equal(cleanBrowserSession(null), undefined);
  assert.equal(cleanBrowserSession(''), '');
  assert.equal(cleanBrowserSession('  Work-1  '), 'Work-1');
  assert.equal(cleanBrowserSession('Ünïcode_2'), 'Ünïcode_2', 'Unicode letters are allowed, as in agent-browser\'s own session rule');
  for (const bad of ['has space', 'a/b', 'a.b', 'a\nb', 'x'.repeat(65), 'omb-x', 'bot-1', 'OMB-2']) {
    assert.throws(() => cleanBrowserSession(bad), /browserSession/);
  }
  assert.throws(() => cleanBrowserSession(42), /browserSession must be text/);

  // resolveBrowserSession / isOwnLane
  const entry = (extra) => ({ id: 'v-abc123abc123', label: 'X', site: 'example.com', username: 'ada.test@example.com', ...extra });
  assert.equal(browserSessionSettingOf(entry({})), null);
  assert.equal(isOwnLane(entry({})), true);
  assert.equal(resolveBrowserSession(entry({}), {}), 'login-v-abc123abc123', 'no setting -> its own automatic lane');
  assert.equal(resolveBrowserSession(entry({}), { browserSession: 'arya' }), 'login-v-abc123abc123');
  assert.equal(resolveBrowserSession(entry({ browserSession: 'Work-MS' }), {}), 'Work-MS', 'custom name');
  assert.equal(browserSessionSettingOf(entry({ browserSession: 'Work-MS' })), 'Work-MS');
  assert.equal(browserSessionSettingOf(entry({ browserSession: '' })), '');
  assert.equal(isOwnLane(entry({ browserSession: '' })), false, 'empty = the shared session, not a lane of its own');
  assert.equal(resolveBrowserSession(entry({ browserSession: '' }), {}), 'default');
  assert.equal(resolveBrowserSession(entry({ browserSession: '' }), { browserSession: 'arya' }), 'arya', 'shared = the host default session');

  // add / update / publicEntry round trip through a real store
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    const auto = addEntry({ label: 'Auto', site: 'example.com', username: 'ada.test@example.com', password: DUMMY }, file);
    assert.equal('browserSession' in findEntry(auto.id, file), false, 'old-style entry: nothing written to vault.json');
    assert.equal(publicEntry(findEntry(auto.id, file)).browserSession, 'login-' + auto.id);
    const shared = addEntry({ label: 'Shared', site: 'example.com', username: 'ada.test@example.com', password: DUMMY, browserSession: '' }, file);
    assert.equal(findEntry(shared.id, file).browserSession, '');
    assert.equal(publicEntry(findEntry(shared.id, file)).browserSession, 'default');
    const named = addEntry({ label: 'Named', site: 'example.com', username: 'ada.test@example.com', password: DUMMY, browserSession: 'Work-MS' }, file);
    assert.equal(publicEntry(findEntry(named.id, file)).browserSession, 'Work-MS');
    // share a lane deliberately: a second entry given the same name
    const twin = addEntry({ label: 'Twin', site: 'example.com', username: 'ada.twin@example.com', password: DUMMY, browserSession: 'Work-MS' }, file);
    assert.equal(publicEntry(findEntry(twin.id, file)).browserSession, 'Work-MS');
    // change and clear
    updateEntry(named.id, { browserSession: 'Other-Lane' }, file);
    assert.equal(publicEntry(findEntry(named.id, file)).browserSession, 'Other-Lane');
    assert.equal(publicEntry(findEntry(twin.id, file)).browserSession, 'Work-MS', 'editing one entry\'s lane never changes another');
    updateEntry(named.id, { browserSession: null }, file);
    assert.equal('browserSession' in findEntry(named.id, file), false, 'null clears the setting -> back to its own automatic lane');
    assert.equal(publicEntry(findEntry(named.id, file)).browserSession, 'login-' + named.id);
    updateEntry(named.id, { browserSession: '' }, file);
    assert.equal(publicEntry(findEntry(named.id, file)).browserSession, 'default');
    assert.throws(() => updateEntry(named.id, { browserSession: 'bad name' }, file), /browserSession may contain only/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------- the page and the skill */

test('2.4.0 vault page: the dialog has a Browser lane field (own, shared, custom) and the card names the lane; the skill tells the agent how to use it', () => {
  const client = readFileSync(join(ROOT, 'client.js'), 'utf8');
  // dialog: a text field for a custom lane + a "use the shared browser session" checkbox + its own hint
  assert.ok(client.includes("'data-arya-vault-field': 'browserSession'"), 'dialog lane field');
  assert.ok(client.includes("'data-arya-vault-input': 'browserSession'"), 'dialog lane input hook');
  assert.ok(client.includes("'data-arya-vault-input': 'browserSessionShared'"), 'dialog shared-session checkbox hook');
  assert.ok(client.includes('placeholder: isEdit ? ((entries.find((e) => e.id === editingId) || {}).browserSession'), 'the placeholder shows the automatic lane name');
  assert.ok(client.includes('browserSession: lanePayload'), 'the dialog sends browserSession with add and update');
  assert.ok(client.includes("const lanePayload = laneShared ? '' : (laneTrim === '' ? null : laneTrim);"), 'blank = automatic (null), shared = empty string, text = a name');
  assert.ok(client.includes("if (laneBad) { setDialogError(tr('vaultLaneBad')); return; }"));
  // card: the lane is named, and a shared-session entry says so
  assert.ok(client.includes("'data-arya-vault-lane': entry.browserSession"));
  assert.ok(client.includes("tr('vaultLaneSharedName').replace('{name}', entry.browserSession)"));
  // strings, both languages (quotes are normalised: the dictionaries may escape an apostrophe as \')
  const clientPlainQuotes = client.replace(/\\'/g, "'");
  for (const word of ['Browser lane', 'Use the shared browser session (no lane of its own)', 'Shared session ({name})', 'Default browser session', 'Every browser lane the agent\'s browser remembered is signed out.']) {
    assert.ok(clientPlainQuotes.includes(word), 'missing en wording: ' + word);
  }
  for (const word of ['浏览器通道', '默认浏览器会话', '共享会话（{name}）']) assert.ok(client.includes(word), 'missing zh wording: ' + word);
  assert.ok(client.includes("'data-arya-vault-lane-mode': entry.browserSessionSetting === '' ? 'shared'"), 'the page reads the raw setting the route sends');

  // the skill: check the entry's lane, use it for the whole sign-in, never one lane for two logins, report a mismatch
  const skill = readFileSync(join(ROOT, 'skills', 'arya-desktop', 'SKILL.md'), 'utf8');
  assert.ok(skill.includes('own browser lane'), 'skill names the lane');
  assert.ok(skill.includes('browserSession'), 'skill points at the entry\'s lane field');
  assert.match(skill, /never use one lane for two (saved )?sign-ins/i);
  assert.match(skill, /report (the |a )?mismatch/i);
  assert.ok(skill.includes('wrong_lane'), 'skill explains the wrong_lane refusal');
});
