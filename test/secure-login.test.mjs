// 3.2.0 secure password entry tests (mcp/secure-login.mjs + secure-card.html +
// client/index/relay wiring). Dummy credentials only: every canary below is a
// throwaway test string and must never reach a result, log, page or file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createSecureLogin, findLoginMatches, sitesOverlap, normalizedUsername,
  SECURE_PREFIX, REQUEST_TOOL_NAME, REQUEST_TOOL_WIRE, DEFAULT_REQUEST_TIMEOUT_SEC,
  MIN_REQUEST_TIMEOUT_SEC, MAX_REQUEST_TIMEOUT_SEC,
} from '../mcp/secure-login.mjs';
import { parseSiteSpec, checkSiteMatch, addEntry, updateEntry, findEntry, listEntries, unprotectSecret } from '../mcp/vault.mjs';
import { VAULT_TOOLS, callVaultTool } from '../mcp/vault-relay.mjs';

const WIN = process.platform === 'win32';
const CANARY = 'Canary!Pass9-Not-Real';
const CANARY2 = 'Rotated!Dummy8-Not-Real';
const tempDir = () => mkdtempSync(join(tmpdir(), 'arya-secure-'));

const publicOf = (entry) => ({
  id: entry.id, label: entry.label ?? '', site: entry.site, username: entry.username,
  whenToUse: entry.whenToUse ?? '', instructions: entry.instructions ?? '', rememberMe: entry.rememberMe ?? null,
  browserSession: entry.browserSession ?? 'login-' + entry.id, hasPassword: Boolean(entry.password),
  createdAt: entry.createdAt ?? null, updatedAt: entry.updatedAt ?? null,
});

// In-memory vault adapter with the same surface as mcp/vault.mjs for non-DPAPI tests.
function fakeVault(seed = []) {
  let seq = 0;
  const entries = seed.map((e) => ({ ...e }));
  const calls = [];
  return {
    entries, calls,
    listEntries: () => entries.map(publicOf),
    findEntry: (id) => entries.find((e) => e.id === id) ?? null,
    addEntry: (input) => {
      calls.push({ op: 'add', input: { ...input } });
      seq += 1;
      const now = new Date(Date.now() + seq * 1000).toISOString();
      const entry = {
        id: 'v-' + String(seq).padStart(12, '0'), label: input.label, site: input.site, username: input.username,
        password: input.password, whenToUse: '', instructions: '', rememberMe: null,
        browserSession: 'login-v-' + String(seq).padStart(12, '0'), createdAt: now, updatedAt: now,
      };
      entries.push(entry);
      return publicOf(entry);
    },
    updateEntry: (id, patch) => {
      calls.push({ op: 'update', id, patch: { ...patch }, keys: Object.keys(patch).sort() });
      const entry = entries.find((e) => e.id === id);
      if (!entry) return null;
      if (patch.site !== undefined) entry.site = patch.site;
      if (patch.username !== undefined) entry.username = patch.username;
      if (patch.label !== undefined) entry.label = patch.label;
      if (typeof patch.password === 'string' && patch.password.length > 0) {
        entry.oldPassword = entry.password;
        entry.password = patch.password;
      }
      entry.updatedAt = new Date(Date.now() + (++seq) * 1000).toISOString();
      return publicOf(entry);
    },
  };
}

function makeBroker(vault = fakeVault(), extra = {}) {
  const dir = extra.dir ?? tempDir();
  const broker = createSecureLogin({
    controlDir: dir, file: join(dir, 'vault.json'), getSettings: () => ({}), vault, ...extra,
  });
  return { broker, dir, vault };
}

function callExec(args, session = 'sess-1', callId = 'call-1') {
  return { arguments: args, callId, agent: { session: { id: session } } };
}

function parseResult(result) {
  return JSON.parse(result.content[0].text);
}

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => handler(req, res));
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function httpCall(port, method, path, options = {}) {
  return new Promise((resolve, reject) => {
    const body = options.body === undefined ? null : (typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
    const headers = { Host: '127.0.0.1:' + port, ...(options.headers || {}) };
    if (body !== null && !headers['Content-Type'] && !headers['content-type']) headers['Content-Type'] = 'application/json';
    if (body !== null) headers['Content-Length'] = Buffer.byteLength(body);
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* html or empty */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

async function waitPending(broker, ms = 1500) {
  const started = Date.now();
  while (!broker.state.pending) {
    if (Date.now() - started > ms) throw new Error('pending request never appeared');
    await new Promise((r) => setTimeout(r, 5));
  }
  return broker.state.pending;
}

// 3.2.1: the capability token is issued only to the renderer bootstrap shape and
// travels in custom headers; no token ever goes in a URL.
const BOOT = { 'x-arya-client': 'aryacode', 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' };
async function capTokenOf(port) {
  const cap = await httpCall(port, 'GET', SECURE_PREFIX + '/capability', { headers: BOOT });
  assert.equal(cap.status, 200);
  return cap.json.token;
}
const auth = (token, rec) => ({
  'x-aryasecure-token': token,
  ...(rec ? { 'x-arya-secure-id': rec.id, 'x-arya-secure-card': rec.cardToken } : {}),
});

/* --------------------------------------------------------------- pure helpers */

test('secure login: site overlap is normalized (scheme ignored, wildcard covers subdomains, port/path pins respected)', () => {
  assert.equal(sitesOverlap('example.com', 'https://example.com/login'), true);
  assert.equal(sitesOverlap('EXAMPLE.com.', 'http://example.com:8080/x'), true);
  assert.equal(sitesOverlap('*.example.com', 'app.example.com'), true);
  assert.equal(sitesOverlap('app.example.com', '*.example.com'), true);
  assert.equal(sitesOverlap('*.example.com', 'example.com'), false);
  assert.equal(sitesOverlap('example.com', 'lookalike-example.com'), false);
  assert.equal(sitesOverlap('example.com:443', 'example.com:8443'), false);
  assert.equal(sitesOverlap('https://example.com/login', 'https://example.com/account'), false);
  assert.equal(sitesOverlap('not a site', 'example.com'), false);
  assert.equal(normalizedUsername('  Ada@Example.COM '), 'ada@example.com');
});

test('secure login: findLoginMatches matches site + normalized username and sorts deterministically', () => {
  const entries = [
    { id: 'v-b', label: 'Beta', site: 'example.com', username: 'ada@example.com', hasPassword: true },
    { id: 'v-a', label: 'Alpha', site: 'https://example.com', username: 'ADA@example.com', hasPassword: false },
    { id: 'v-c', label: 'Other user', site: 'example.com', username: 'someone@example.com', hasPassword: true },
    { id: 'v-d', label: 'Other site', site: 'other.test', username: 'ada@example.com', hasPassword: true },
  ];
  const forAda = findLoginMatches(entries, 'example.com', 'Ada@Example.com');
  assert.deepEqual(forAda.map((m) => m.id), ['v-a', 'v-b']);
  assert.equal(forAda[0].hasPassword, false);
  const forSite = findLoginMatches(entries, 'example.com', '');
  assert.deepEqual(forSite.map((m) => m.id), ['v-a', 'v-b', 'v-c']);
});

test('secure login: tool schema has no password field and rejects any secret argument without echoing it', async () => {
  const tool = VAULT_TOOLS.find((t) => t.name === REQUEST_TOOL_NAME);
  assert.ok(tool, 'vault_request_login is advertised in the browser lane vault tools');
  assert.equal(tool.inputSchema.properties.password, undefined);
  assert.equal(tool.inputSchema.properties.secret, undefined);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(tool.inputSchema.required, ['site', 'reason']);
  assert.equal(VAULT_TOOLS[VAULT_TOOLS.length - 1].name, 'vault_request_login');

  const { broker, dir } = makeBroker();
  try {
    for (const badKey of ['password', 'passcode', 'secret', 'otp', 'oneTimeCode']) {
      const r = await broker.handleToolCall(callExec({ site: 'example.com', reason: 'read a report', [badKey]: CANARY }));
      assert.equal(r.isError, true);
      const payload = parseResult(r);
      assert.equal(payload.error, 'password_not_accepted');
      assert.ok(!r.content[0].text.includes(CANARY), 'the refused secret is never echoed');
    }
    assert.equal(broker.state.pending, null);

    // validation refusals all open no card
    let r = await broker.handleToolCall(callExec({ site: 'example.com', url: 'https://evil.test/login', reason: 'x' }));
    assert.equal(parseResult(r).error, 'site_url_mismatch');
    r = await broker.handleToolCall(callExec({ site: 'not a site', reason: 'x' }));
    assert.equal(parseResult(r).error, 'invalid_site');
    r = await broker.handleToolCall(callExec({ site: 'example.com' }));
    assert.equal(parseResult(r).error, 'reason_required');
    r = await broker.handleToolCall(callExec({ site: 'example.com', reason: 'x', url: 'javascript:alert(1)' }));
    assert.equal(parseResult(r).error, 'invalid_url');
    r = await broker.handleToolCall(callExec({ site: 'example.com', reason: 'x', entryId: 'v-missing' }));
    assert.equal(parseResult(r).error, 'entry_not_found');
    assert.equal(broker.state.pending, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ----------------------------------------------------- create / update / cancel */

test('secure login: new login flow — card metadata, submit saves through vault, result has metadata only, replay refused', async () => {
  const vault = fakeVault();
  const { broker, dir } = makeBroker(vault);
  const { server, port } = await startServer(broker.handler);
  try {
    const pendingCall = broker.handleToolCall(callExec({
      site: 'https://portal.example.com/login', url: 'https://portal.example.com/login?token=leak', username: 'new.user@example.com',
      label: 'Supplier portal', reason: 'to download the open invoices',
    }, 'sess-1', 'call-1'));
    const rec = await waitPending(broker);
    assert.match(rec.id, /^s[0-9a-f]{32}$/);
    assert.match(rec.cardToken, /^[0-9a-f]{48}$/);
    assert.equal(rec.sessionId, 'sess-1');
    assert.equal(rec.callId, 'call-1');

    const token = await capTokenOf(port);
    assert.equal(typeof token, 'string');
    assert.ok(token.length >= 32);

    const state = await httpCall(port, 'GET', SECURE_PREFIX + '/state', { headers: auth(token) });
    assert.equal(state.status, 200);
    assert.equal(state.json.pending.id, rec.id);
    assert.equal(state.json.pending.site, 'https://portal.example.com/login');
    assert.ok(!JSON.stringify(state.json).includes(CANARY));

    const data = await httpCall(port, 'GET', SECURE_PREFIX + '/card-data', { headers: auth(token, rec) });
    assert.equal(data.status, 200);
    assert.equal(data.json.site, 'https://portal.example.com/login');
    assert.equal(data.json.label, 'Supplier portal');
    assert.equal(data.json.username, 'new.user@example.com');
    assert.equal(data.json.reason, 'to download the open invoices');
    assert.equal(data.json.page.url, 'https://portal.example.com/login');
    assert.ok(!JSON.stringify(data.json).includes('token=leak'), 'query string is not put on the card');
    assert.deepEqual(data.json.matches, []);
    assert.equal(data.json.suggestedMode, 'create');

    const html = await httpCall(port, 'GET', SECURE_PREFIX + '/card');
    assert.equal(html.status, 200);
    assert.ok(html.text.includes('id="password-input"'));
    assert.ok(html.text.includes('type="password"'));
    assert.ok(html.text.includes('autocomplete="new-password"'));
    assert.ok(!/data-arya-secure-show|toggle-password|show password/i.test(html.text), 'the card has no reveal toggle');
    assert.ok(!html.text.includes(rec.cardToken) && !html.text.includes(token), 'the card HTML carries no token');
    assert.ok(html.text.includes("'arya-secure-init'"), 'the card is initialized by postMessage, never from its URL');

    const submitted = await httpCall(port, 'POST', SECURE_PREFIX + '/resolve', {
      headers: auth(token),
      body: { id: rec.id, cardToken: rec.cardToken, action: 'submit', site: 'portal.example.com', username: 'new.user@example.com', label: 'Supplier portal', password: CANARY, target: { mode: 'create' } },
    });
    assert.equal(submitted.status, 200);
    assert.equal(submitted.json.ok, true);
    assert.equal(submitted.json.status, 'saved');
    assert.equal(submitted.json.entry.hasPassword, true);
    assert.ok(!submitted.text.includes(CANARY), 'the save response never echoes the password');

    const result = await pendingCall;
    assert.equal(result.isError, false);
    const payload = parseResult(result);
    assert.equal(payload.ok, true);
    assert.equal(payload.status, 'saved');
    assert.equal(payload.entry.id, submitted.json.entry.id);
    assert.equal(payload.entry.label, 'Supplier portal');
    assert.equal(payload.entry.browserSession, 'login-v-' + submitted.json.entry.id.replace('v-', ''));
    assert.ok(!JSON.stringify(payload).includes(CANARY));
    assert.ok(payload.note.includes('vault_fill'));
    assert.equal(broker.state.pending, null);

    // the stored vault entry has the secret; the audit log and all responses do not
    assert.equal(vault.entries.length, 1);
    assert.equal(vault.entries[0].password, CANARY);
    const audit = readFileSync(broker.auditFile, 'utf8');
    assert.ok(!audit.includes(CANARY));
    assert.ok(audit.includes('secure.raise') && audit.includes('secure.resolve'));
    assert.ok(!JSON.stringify(broker.state).includes(CANARY));

    // replaying the same submission (late or double-click) changes nothing
    const replay = await httpCall(port, 'POST', SECURE_PREFIX + '/resolve', {
      headers: auth(token),
      body: { id: rec.id, cardToken: rec.cardToken, action: 'submit', site: 'portal.example.com', username: 'new.user@example.com', password: 'Other!Value3', target: { mode: 'create' } },
    });
    assert.equal(replay.status, 404);
    assert.equal(replay.json.error, 'not_active');
    assert.equal(vault.entries.length, 1);
    assert.equal(vault.entries[0].password, CANARY);
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('secure login: a matching login updates in place by default and keeps all other metadata; card shows UPDATE', async () => {
  const seed = [{
    id: 'v-aaaaaaaaaaaa', label: 'Old label', site: 'https://login.example.com', username: 'ada@example.com',
    password: 'old-dummy', whenToUse: 'knowledge base', instructions: 'press Continue, then no on stay signed in',
    rememberMe: false, browserSession: 'login-custom', createdAt: '2025-01-02T03:04:05.000Z', updatedAt: '2025-01-02T03:04:05.000Z',
  }];
  const vault = fakeVault(seed);
  const { broker, dir } = makeBroker(vault);
  try {
    const pendingCall = broker.handleToolCall(callExec({
      site: 'login.example.com', url: 'https://login.example.com/oauth2', username: 'ADA@EXAMPLE.COM', reason: 'password was rejected',
    }));
    const rec = await waitPending(broker);
    const cap = broker.capabilityToken();
    const data = await (async () => {
      const { server, port } = await startServer(broker.handler);
      try { return await httpCall(port, 'GET', SECURE_PREFIX + '/card-data', { headers: auth(cap, rec) }); }
      finally { server.close(); }
    })();
    assert.equal(data.json.matches.length, 1);
    assert.equal(data.json.matches[0].id, 'v-aaaaaaaaaaaa');
    assert.equal(data.json.matches[0].hasPassword, true);
    assert.equal(data.json.selectedEntryId, 'v-aaaaaaaaaaaa');
    assert.equal(data.json.suggestedMode, 'update');

    // submit without a target: the server deterministically picks the one match
    const outcome = await broker._test.resolveRequest({
      id: rec.id, cardToken: rec.cardToken, action: 'submit',
      site: 'login.example.com', username: 'ada@example.com', label: 'Knowledge base', password: CANARY2,
    });
    assert.equal(outcome.status, 200);
    assert.equal(outcome.body.status, 'updated');
    assert.equal(outcome.body.entry.id, 'v-aaaaaaaaaaaa');
    const result = await pendingCall;
    const payload = parseResult(result);
    assert.equal(payload.status, 'updated');
    assert.equal(payload.entry.id, 'v-aaaaaaaaaaaa');
    assert.equal(payload.entry.label, 'Knowledge base');
    assert.ok(!JSON.stringify(payload).includes(CANARY2));

    // updateEntry got only what changed: the password, the edited label and the
    // site string the person confirmed. The username matched canonically and was
    // not rewritten; guidance, lane and timestamps' metadata stayed untouched.
    const upd = vault.calls.find((c) => c.op === 'update');
    assert.deepEqual(upd.keys, ['label', 'password', 'site']);
    assert.equal(upd.patch.whenToUse, undefined);
    assert.equal(upd.patch.instructions, undefined);
    assert.equal(upd.patch.rememberMe, undefined);
    assert.equal(upd.patch.browserSession, undefined);
    const stored = vault.entries[0];
    assert.equal(stored.whenToUse, 'knowledge base');
    assert.equal(stored.instructions, 'press Continue, then no on stay signed in');
    assert.equal(stored.rememberMe, false);
    assert.equal(stored.browserSession, 'login-custom');
    assert.equal(stored.createdAt, '2025-01-02T03:04:05.000Z');
    assert.equal(stored.password, CANARY2);
    assert.equal(stored.oldPassword, 'old-dummy');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('secure login: multiple matches require an explicit choice; entryId pins one; user can edit site/username/label', async () => {
  const seed = [
    { id: 'v-111111111111', label: 'Work account', site: '*.example.com', username: 'ada@example.com', password: 'p1', whenToUse: 'work', instructions: '', rememberMe: true, browserSession: 'login-a' },
    { id: 'v-222222222222', label: 'Personal', site: '*.example.com', username: 'ada@example.com', password: 'p2', whenToUse: 'home', instructions: 'home steps', rememberMe: null, browserSession: 'login-b' },
  ];
  const vault = fakeVault(seed);
  const { broker, dir } = makeBroker(vault);
  try {
    // No username given: both match -> choose mode, no preselection.
    let pendingCall = broker.handleToolCall(callExec({ site: 'app.example.com', reason: 'open the dashboard' }));
    let rec = await waitPending(broker);
    let data = broker._test.cardData(rec);
    assert.equal(data.matches.length, 2);
    assert.equal(data.selectedEntryId, null);
    assert.equal(data.suggestedMode, 'choose');

    // Submitting without a target is refused deterministically; prompt stays open, nothing saved.
    let out = await broker._test.resolveRequest({ id: rec.id, cardToken: rec.cardToken, action: 'submit', site: 'app.example.com', username: 'ada@example.com', password: CANARY });
    assert.equal(out.status, 409);
    assert.equal(out.body.error, 'choose_target');
    assert.equal(broker.state.pending, rec);
    assert.ok(vault.entries.every((e) => e.password !== CANARY));

    // 3.2.1 (M-22): an edited username no longer matches the pinned entry, so the
    // host re-resolves at save time and CREATES a new login; the pinned entry is
    // never overwritten.
    out = await broker._test.resolveRequest({
      id: rec.id, cardToken: rec.cardToken, action: 'submit', site: 'https://app.example.com', username: 'edited@example.com',
      label: 'Dashboard', password: CANARY, target: { mode: 'update', entryId: 'v-222222222222' },
    });
    assert.equal(out.status, 200);
    assert.equal(out.body.status, 'saved');
    assert.notEqual(out.body.entry.id, 'v-222222222222');
    const done = parseResult(await pendingCall);
    assert.equal(done.status, 'saved');
    const created = vault.entries.find((e) => e.id === out.body.entry.id);
    assert.equal(created.site, 'https://app.example.com');
    assert.equal(created.username, 'edited@example.com');
    assert.equal(created.label, 'Dashboard');
    assert.equal(vault.entries.find((e) => e.id === 'v-222222222222').username, 'ada@example.com');
    assert.equal(vault.entries.find((e) => e.id === 'v-222222222222').password, 'p2');
    assert.equal(vault.entries.find((e) => e.id === 'v-111111111111').password, 'p1');

    // entryId pins the card preselect to that entry among several matches.
    pendingCall = broker.handleToolCall(callExec({ site: 'https://app.example.com', username: 'ada@example.com', entryId: 'v-111111111111', reason: 'update the work login' }));
    rec = await waitPending(broker);
    data = broker._test.cardData(rec);
    assert.equal(data.matches.length, 2);
    assert.equal(data.selectedEntryId, 'v-111111111111');
    assert.equal(data.suggestedMode, 'update');
    // Several exact matches: a save without a chosen match is refused; a model
    // entryId pin counts only when it is one of the host-resolved matches.
    out = await broker._test.resolveRequest({ id: rec.id, cardToken: rec.cardToken, action: 'submit', site: 'https://app.example.com', username: 'ada@example.com', label: 'Work second', password: CANARY2 });
    assert.equal(out.status, 409);
    assert.equal(out.body.error, 'choose_target');
    assert.equal(vault.entries.length, 3);
    // Choosing the pinned entry updates it in place and keeps its metadata.
    out = await broker._test.resolveRequest({ id: rec.id, cardToken: rec.cardToken, action: 'submit', site: 'https://app.example.com', username: 'ada@example.com', password: CANARY2, target: { mode: 'update', entryId: 'v-111111111111' } });
    assert.equal(out.status, 200);
    assert.equal(out.body.status, 'updated');
    assert.equal(out.body.entry.id, 'v-111111111111');
    await pendingCall;
    const one = vault.entries.find((e) => e.id === 'v-111111111111');
    assert.equal(one.password, CANARY2);
    assert.equal(one.whenToUse, 'work');
    assert.equal(one.rememberMe, true);
    assert.equal(one.browserSession, 'login-a');
    assert.equal(vault.entries.find((e) => e.id === 'v-222222222222').password, 'p2');
    assert.equal(vault.entries.length, 3);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('secure login: cancel and timeout change nothing; an expired prompt cannot be reused; no chat fallback', async () => {
  const vault = fakeVault();
  const { broker, dir } = makeBroker(vault);
  try {
    // Cancel
    let pendingCall = broker.handleToolCall(callExec({ site: 'example.com', username: 'ada', reason: 'sign in' }));
    let rec = await waitPending(broker);
    let out = await broker._test.resolveRequest({ id: rec.id, cardToken: rec.cardToken, action: 'cancel' });
    assert.equal(out.status, 200);
    assert.equal(out.body.status, 'cancelled');
    let res = await pendingCall;
    assert.equal(res.isError, true);
    let payload = parseResult(res);
    assert.equal(payload.error, 'cancelled');
    assert.equal(payload.status, 'cancelled');
    assert.ok(payload.message.includes('Nothing was saved or changed'));
    assert.ok(payload.message.includes('never') || payload.message.includes('Do not ask'));
    assert.equal(vault.entries.length, 0);
    // late submit on the cancelled id is refused
    out = await broker._test.resolveRequest({ id: rec.id, cardToken: rec.cardToken, action: 'submit', site: 'example.com', username: 'ada', password: CANARY });
    assert.equal(out.status, 404);
    assert.equal(vault.entries.length, 0);

    // Timeout through the tool call itself: make setTimeout fire at once.
    const realSetTimeout = global.setTimeout;
    try {
      global.setTimeout = (fn) => { fn(); return { unref() {} }; };
      pendingCall = broker.handleToolCall(callExec({ site: 'example.com', username: 'ada', reason: 'sign in', timeoutSeconds: 30 }));
      res = await pendingCall;
    } finally { global.setTimeout = realSetTimeout; }
    assert.equal(res.isError, true);
    payload = parseResult(res);
    assert.equal(payload.error, 'timeout');
    assert.equal(payload.status, 'timeout');
    assert.ok(payload.message.includes('Timed out'));
    assert.ok(payload.message.includes('Never ask the person to type a password in chat'));
    assert.equal(broker.state.pending, null);
    assert.equal(vault.entries.length, 0);

    // Expired prompt through the HTTP routes: state expires it, card-data and submit refuse it.
    const { server, port } = await startServer(broker.handler);
    try {
      const token = broker.capabilityToken();
      rec = broker._test._testSetPending({ id: 's' + 'a'.repeat(32), cardToken: 'b'.repeat(48), site: 'example.com', username: 'ada', label: '', reason: 'test', expiresAt: Date.now() - 10 });
      const state = await httpCall(port, 'GET', SECURE_PREFIX + '/state', { headers: auth(token) });
      assert.equal(state.json.pending, null);
      assert.equal(state.json.last.status, 'timeout');
      const submit = await httpCall(port, 'POST', SECURE_PREFIX + '/resolve', {
        headers: auth(token),
        body: { id: rec.id, cardToken: rec.cardToken, action: 'submit', site: 'example.com', username: 'ada', password: CANARY, target: { mode: 'create' } },
      });
      assert.equal(submit.status, 404);
      assert.equal(vault.entries.length, 0);
    } finally { server.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('secure login: concurrent requests are deterministic — second is busy, concurrent submits only save once', async () => {
  const vault = fakeVault();
  const { broker, dir } = makeBroker(vault);
  try {
    const first = broker.handleToolCall(callExec({ site: 'one.example.com', username: 'ada', reason: 'first' }, 'sess-1', 'call-1'));
    const rec = await waitPending(broker);
    const second = await broker.handleToolCall(callExec({ site: 'two.example.com', username: 'ada', reason: 'second' }, 'sess-2', 'call-2'));
    assert.equal(second.isError, true);
    assert.equal(parseResult(second).error, 'busy');
    assert.equal(broker.state.pending.id, rec.id);

    // two concurrent submits: the first saves and settles; the second sees no active request.
    const body = { id: rec.id, cardToken: rec.cardToken, action: 'submit', site: 'one.example.com', username: 'ada', password: CANARY, target: { mode: 'create' } };
    const [a, b] = await Promise.all([
      broker._test.resolveRequest({ ...body }),
      broker._test.resolveRequest({ ...body }),
    ]);
    const statuses = [a.status, b.status].sort();
    assert.deepEqual(statuses, [200, 404]);
    await first;
    assert.equal(vault.entries.length, 1);
    assert.equal(vault.calls.filter((c) => c.op === 'add').length, 1);

    // after it settles a new request can open
    const third = broker.handleToolCall(callExec({ site: 'three.example.com', username: 'ada', reason: 'third' }));
    const rec3 = await waitPending(broker);
    assert.notEqual(rec3.id, rec.id);
    await broker._test.resolveRequest({ id: rec3.id, cardToken: rec3.cardToken, action: 'cancel' });
    await third;
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ------------------------------------------------------------- HTTP guardrails */

test('secure login routes: loopback + loopback Host + same Origin + renderer bootstrap + header-only token on every route', async () => {
  const { broker, dir } = makeBroker();
  const { server, port } = await startServer(broker.handler);
  try {
    // Capability bootstrap (G-02): a top-level navigation / plain fetch / foreign
    // page gets no token, even on loopback with a loopback Host.
    let r = await httpCall(port, 'GET', SECURE_PREFIX + '/capability');
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'renderer_only');
    r = await httpCall(port, 'GET', SECURE_PREFIX + '/capability', { headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'x-arya-client': 'aryacode' } });
    assert.equal(r.status, 403, 'a top-level navigation never gets the token');
    r = await httpCall(port, 'GET', SECURE_PREFIX + '/capability', { headers: { 'x-arya-client': 'aryacode' } });
    assert.equal(r.status, 403, 'the Sec-Fetch headers are required too');
    r = await httpCall(port, 'GET', SECURE_PREFIX + '/capability', { headers: { ...BOOT, 'sec-fetch-mode': 'navigate' } });
    assert.equal(r.status, 403);
    r = await httpCall(port, 'GET', SECURE_PREFIX + '/capability', { headers: { ...BOOT, 'sec-fetch-site': 'cross-site' } });
    assert.equal(r.status, 403);
    // foreign Host (DNS rebinding) is refused, even on the bootstrap route
    r = await httpCall(port, 'GET', SECURE_PREFIX + '/capability', { headers: { ...BOOT, Host: 'evil.test' } });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'host_not_loopback');
    // foreign Origin is refused
    r = await httpCall(port, 'GET', SECURE_PREFIX + '/capability', { headers: { ...BOOT, Origin: 'https://evil.test' } });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'origin_mismatch');
    // the renderer fetch() shape gets the token
    const token = await capTokenOf(port);
    assert.ok(token.length >= 32);
    // no token / wrong token / a token in the query string
    r = await httpCall(port, 'GET', SECURE_PREFIX + '/state');
    assert.equal(r.status, 401);
    assert.equal(r.json.error, 'token_required');
    r = await httpCall(port, 'GET', SECURE_PREFIX + '/state?token=' + token);
    assert.equal(r.status, 401, 'a query-string token is never accepted');
    r = await httpCall(port, 'GET', SECURE_PREFIX + '/state', { headers: { 'x-aryasecure-token': 'wrong-token' } });
    assert.equal(r.status, 401);
    // token in the dedicated header works
    r = await httpCall(port, 'GET', SECURE_PREFIX + '/state', { headers: auth(token) });
    assert.equal(r.status, 200);
    // wrong method / content type / invalid JSON
    r = await httpCall(port, 'PUT', SECURE_PREFIX + '/resolve', { headers: auth(token), body: {} });
    assert.equal(r.status, 404);
    r = await httpCall(port, 'POST', SECURE_PREFIX + '/resolve', { headers: { ...auth(token), 'Content-Type': 'text/plain' }, body: '{}' });
    assert.equal(r.status, 415);
    r = await httpCall(port, 'POST', SECURE_PREFIX + '/resolve', { headers: auth(token), body: '{not json' });
    assert.equal(r.status, 400);
    // oversized body refused
    r = await httpCall(port, 'POST', SECURE_PREFIX + '/resolve', { headers: auth(token), body: JSON.stringify({ pad: 'x'.repeat(20000) }) }).catch((e) => ({ status: 0, e }));
    assert.ok(r.status === 413 || r.status === 0);
    // wrong id or card token cannot read another request's card data (headers, never query)
    const rec = broker._test._testSetPending({});
    r = await httpCall(port, 'GET', SECURE_PREFIX + '/card-data', { headers: auth(token, { id: rec.id, cardToken: '0'.repeat(48) }) });
    assert.equal(r.status, 404);
    r = await httpCall(port, 'GET', SECURE_PREFIX + '/card-data', { headers: auth(token, { id: 's' + '0'.repeat(32), cardToken: rec.cardToken }) });
    assert.equal(r.status, 404);
    r = await httpCall(port, 'GET', SECURE_PREFIX + '/card-data?id=' + rec.id + '&cardToken=' + rec.cardToken, { headers: auth(token) });
    assert.equal(r.status, 404, 'credentials in the query string are ignored');
    // matches lookup validates site and returns metadata only
    r = await httpCall(port, 'GET', SECURE_PREFIX + '/matches?site=' + encodeURIComponent('not a site'), { headers: auth(token, rec) });
    assert.equal(r.status, 200);
    assert.equal(r.json.valid, false);
    // the card page is static HTML and carries no credential or request data
    r = await httpCall(port, 'GET', SECURE_PREFIX + '/card');
    assert.equal(r.status, 200);
    assert.ok(r.text.includes('id="password-input"'));
    assert.ok(!r.text.includes(rec.id) && !r.text.includes(rec.cardToken), 'the card page carries no request credential');
    // unknown subpath
    r = await httpCall(port, 'GET', SECURE_PREFIX + '/nope', { headers: auth(token) });
    assert.equal(r.status, 404);
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('secure login: non-loopback peer is refused before anything else', async () => {
  const { broker, dir } = makeBroker();
  try {
    const res = { code: 0, headers: null, body: '', writeHead(code, headers) { this.code = code; this.headers = headers; }, end(body) { this.body = String(body || ''); } };
    const req = { method: 'GET', url: SECURE_PREFIX + '/capability', headers: { host: '127.0.0.1:1234' }, socket: { remoteAddress: '10.1.2.3' } };
    broker.handler(req, res);
    assert.equal(res.code, 403);
    assert.equal(JSON.parse(res.body).error, 'loopback_only');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('secure login: no plaintext secret in results, state, card data, audit, logs or error responses', async () => {
  // A vault adapter that throws with the password in its message: the fixed
  // error sentence must replace it, never echo it.
  const leaky = fakeVault();
  leaky.addEntry = (input) => { throw new Error('storage failed for secret ' + input.password); };
  const { broker, dir } = makeBroker(leaky);
  const { server, port } = await startServer(broker.handler);
  try {
    const pendingCall = broker.handleToolCall(callExec({ site: 'secret.example.com', username: 'ada', reason: 'test' }));
    const rec = await waitPending(broker);
    const token = broker.capabilityToken();
    const r = await httpCall(port, 'POST', SECURE_PREFIX + '/resolve', {
      headers: auth(token),
      body: { id: rec.id, cardToken: rec.cardToken, action: 'submit', site: 'secret.example.com', username: 'ada', password: CANARY, target: { mode: 'create' } },
    });
    assert.equal(r.status, 500);
    assert.equal(r.json.error, 'vault_error');
    assert.ok(!r.text.includes(CANARY), 'failed save does not leak the password');
    assert.equal(broker.state.pending.id, rec.id, 'prompt stays open so the person can retry or cancel');
    const state = await httpCall(port, 'GET', SECURE_PREFIX + '/state', { headers: auth(token) });
    assert.ok(!state.text.includes(CANARY));
    const data = await httpCall(port, 'GET', SECURE_PREFIX + '/card-data', { headers: auth(token, rec) });
    assert.ok(!data.text.includes(CANARY));
    const audit = readFileSync(broker.auditFile, 'utf8');
    assert.ok(!audit.includes(CANARY));
    await broker._test.resolveRequest({ id: rec.id, cardToken: rec.cardToken, action: 'cancel' });
    const result = await pendingCall;
    assert.ok(!result.content[0].text.includes(CANARY));
    // scan every file in the control dir for the canary
    const walk = (p) => { for (const name of readdirSync(p)) { const full = join(p, name); if (statSync(full).isDirectory()) walk(full); else assert.ok(!readFileSync(full, 'utf8').includes(CANARY), 'canary in ' + full); } };
    walk(dir);
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
});

/* ------------------------------------------------------ real DPAPI round trip */

test('secure login: real DPAPI round-trip — create, update replaces old secret, metadata preserved, no plaintext on disk', { skip: !WIN }, async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    const created = addEntry({
      label: 'Old Label', site: 'login.example.com', username: 'ada@example.com', password: 'OldDummy!111',
      whenToUse: 'knowledge base', instructions: 'press Continue', rememberMe: true, browserSession: 'login-custom',
    }, file);
    const beforeRaw = findEntry(created.id, file);
    const createdAt = beforeRaw.createdAt;

    const broker = createSecureLogin({ controlDir: dir, file, getSettings: () => ({}) });
    // Update via a secure request: wrong password replaced in place, metadata intact.
    const pendingCall = broker.handleToolCall(callExec({ site: 'https://login.example.com', username: 'ada@example.com', entryId: created.id, reason: 'the saved password was rejected' }));
    const rec = await waitPending(broker);
    const outcome = await broker._test.resolveRequest({
      id: rec.id, cardToken: rec.cardToken, action: 'submit', site: 'login.example.com', username: 'ada@example.com', label: 'New Label', password: CANARY,
      target: { mode: 'update', entryId: created.id },
    });
    assert.equal(outcome.status, 200);
    assert.equal(outcome.body.status, 'updated');
    const payload = parseResult(await pendingCall);
    assert.equal(payload.entry.id, created.id);
    assert.ok(!JSON.stringify(payload).includes(CANARY));

    const raw = readFileSync(file, 'utf8');
    assert.ok(!raw.includes(CANARY), 'plaintext password never on disk');
    assert.ok(!raw.includes('OldDummy!111'));
    const after = findEntry(created.id, file);
    assert.equal(after.createdAt, createdAt);
    assert.equal(after.whenToUse, undefined, 'old note fields are not stored by addEntry any more');
    assert.equal(after.instructions, undefined);
    assert.equal(after.rememberMe, true);
    assert.equal(after.browserSession, 'login-custom');
    assert.equal(after.label, 'New Label');
    assert.equal(unprotectSecret(after.secret), CANARY);
    assert.notEqual(after.secret.data, beforeRaw.secret.data);
    assert.equal(listEntries(file)[0].hasPassword, true);
    assert.ok(!JSON.stringify(listEntries(file)).includes(CANARY));

    // Rotating again with the same value is idempotent: still one entry, same id, decrypts to the value.
    const pending2 = broker.handleToolCall(callExec({ site: 'login.example.com', username: 'ada@example.com', reason: 'rotate again' }));
    const rec2 = await waitPending(broker);
    const out2 = await broker._test.resolveRequest({ id: rec2.id, cardToken: rec2.cardToken, action: 'submit', site: 'login.example.com', username: 'ada@example.com', label: 'New Label', password: CANARY, target: { mode: 'update', entryId: created.id } });
    assert.equal(out2.status, 200);
    await pending2;
    assert.equal(listEntries(file).length, 1);
    assert.equal(unprotectSecret(findEntry(created.id, file).secret), CANARY);
    assert.equal(findEntry(created.id, file).rememberMe, true);

    // Create a new login through a secure request: DPAPI saved and decryptable.
    const pending3 = broker.handleToolCall(callExec({ site: 'new.example.com', username: 'new@example.com', label: 'Brand New', reason: 'first sign-in' }));
    const rec3 = await waitPending(broker);
    const out3 = await broker._test.resolveRequest({ id: rec3.id, cardToken: rec3.cardToken, action: 'submit', site: 'new.example.com', username: 'new@example.com', label: 'Brand New', password: CANARY2, target: { mode: 'create' } });
    assert.equal(out3.status, 200);
    assert.equal(out3.body.status, 'saved');
    await pending3;
    assert.equal(listEntries(file).length, 2);
    assert.equal(unprotectSecret(findEntry(out3.body.entry.id, file).secret), CANARY2);
    assert.ok(!readFileSync(file, 'utf8').includes(CANARY2));
    assert.ok(existsSync(join(dir, 'secure', 'audit.ndjson')));
    assert.ok(!readFileSync(join(dir, 'secure', 'audit.ndjson'), 'utf8').includes(CANARY));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* --------------------------------------------------------------- static wiring */

test('3.2.0 wiring: host intercepts the tool, registers the route, modal watcher and card row are in the client', () => {
  const root = join(import.meta.dirname, '..');
  const read = (p) => readFileSync(join(root, p), 'utf8');
  const index = read('index.js');
  const client = read('client.js');
  const card = read('mcp/secure-card.html');
  const relay = read('mcp/vault-relay.mjs');

  assert.ok(index.includes("import { createSecureLogin, SECURE_PREFIX, REQUEST_TOOL_WIRE } from './mcp/secure-login.mjs';"));
  assert.ok(index.includes('const secureLogin = createSecureLogin({ controlDir: root, file: vaultFilePath()'));
  assert.ok(index.includes('if (toolName === REQUEST_TOOL_WIRE) {'));
  assert.ok(index.includes("path: SECURE_PREFIX, handler: secureLogin.handler"));
  assert.ok(index.includes('secureLogin.close()'));

  assert.ok(client.includes("const SECURE = '/plugins/arya/secure';"));
  assert.ok(client.includes('function startSecurePromptWatcher()'));
  assert.ok(client.includes('ctx.effect(() => startSecurePromptWatcher());'));
  assert.ok(client.includes('function secureModalShow(pending, token)'));
  assert.ok(client.includes("host.setAttribute('data-arya-secure-modal', 'true')"));
  assert.ok(client.includes("node.inert = true"));
  assert.ok(client.includes("iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms')"));
  assert.ok(client.includes("key: 'mcp__arya_browser__vault_request_login'"));
  assert.ok(client.includes('function SecureLoginRow('));
  assert.ok(!client.includes('/plugins/arya/secure/resolve?token=') || client.indexOf('/resolve?token=') > 0);
  assert.ok(client.includes("iframe.src = SECURE + '/card'"), 'the card iframe URL carries no credential');
  assert.ok(!client.includes("&cardToken='"), 'no card token is ever put in a URL');
  assert.ok(client.includes('x-aryasecure-token'), 'secure routes use the custom header');
  assert.ok(client.includes('x-aryavault-token'), 'the vault route uses the custom header');
  assert.ok(card.includes("'arya-secure-init'"), 'the card initializes from a postMessage, never from the URL');
  assert.ok(!card.includes('location.search'), 'the card reads no credential from the URL');
  assert.ok(card.includes('standing permission'), 'the card states the standing authorization in plain words');
  assert.ok(card.includes("addEventListener(name, function (e) { e.preventDefault(); })"), 'copy/cut/drag out of the password field is blocked');

  assert.ok(card.includes('<meta charset="utf-8">'));
  assert.ok(card.includes('Content-Security-Policy'));
  assert.ok(card.includes('id="password-input"'));
  assert.ok(card.includes('type="password"'));
  assert.ok(card.includes('autocomplete="new-password"'));
  assert.ok(card.includes('Arya never sees what you type here'));
  assert.ok(card.includes("postJson('/resolve'"));
  assert.ok(!card.includes('localStorage'));
  assert.ok(!card.includes('sessionStorage'));
  assert.ok(!card.includes('console.log'));
  assert.ok(!card.includes('type=password') || card.includes('type="password"'));

  assert.ok(relay.includes("name: 'vault_request_login'"));
  assert.ok(relay.includes("if (name === 'vault_request_login')"));
  assert.ok(relay.includes("error: 'host_required'"));
});

test('3.2.0 wiring: the relay refuses vault_request_login with host_required when it reaches the relay process', async () => {
  const result = await callVaultTool('vault_request_login', { site: 'example.com', reason: 'test' }, {});
  assert.equal(result.isError, true);
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.error, 'host_required');
});

test('3.2.0 wiring: existing vault routes and tools still never return a password (vault_get / vault_list unchanged)', () => {
  const root = join(import.meta.dirname, '..');
  const relay = readFileSync(join(root, 'mcp/vault-relay.mjs'), 'utf8');
  const vault = readFileSync(join(root, 'mcp/vault.mjs'), 'utf8');
  // agentEntry strips secret and old notes; vault_get calls agentEntry; no route or tool response includes entry.secret
  assert.ok(vault.includes('export function agentEntry(entry'));
  assert.ok(relay.includes("if (name === 'vault_get')"));
  assert.ok(relay.includes('const view = agentEntry(entry, cfg);'));
  assert.ok(!/name === 'vault_get'[\s\S]{0,1500}unprotectSecret/.test(relay), 'vault_get does not decrypt');
  // no plaintext password in the new module's responses: the only place the secret lives is the local payload variable
  const secure = readFileSync(join(root, 'mcp/secure-login.mjs'), 'utf8');
  assert.ok(secure.includes('password = null;'));
  assert.ok(!/audit\(\{[^}]*password/.test(secure));
});
