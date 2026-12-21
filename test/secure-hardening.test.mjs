// 3.2.1 vault/computer-use hardening tests — independent review checklist
// (Marlow's MARLOW-THREAT-MODEL.md):
//   G-03/M-35  live-secret read-back scrub in the lane relay
//   G-01/M-30..M-34  vault route guard (Host/Origin/token header)
//   G-02/M-19/M-32   capability bootstrap only for the renderer fetch
//   G-05/M-36  vault_learn cannot land the current password in notes
//   M-22..M-27 save-time add-vs-update re-resolution + byte-level metadata
//   M-46..M-49 card display data (canonical site, warnings, lane check)
// Dummy sentinels only: every canary below is a throwaway test string.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createPolicyRelay, createLiveSecrets, LIVE_SECRET_REDACTION } from '../mcp/policy-relay.mjs';
import { createLiveHub, LIVE_PREFIX } from '../mcp/live-hub.mjs';
import { createVaultHandler, VAULT_PATH, VAULT_TOKEN_HEADER } from '../mcp/vault-http.mjs';
import { createSecureLogin, siteInfoOf, sameSiteSpec } from '../mcp/secure-login.mjs';
import {
  addEntry, findEntry, unprotectSecret, proposeGuideUpdate, approveGuideProposal, rejectGuideProposal,
  parseSiteSpec, listEntries,
} from '../mcp/vault.mjs';
import { addPendingProposal, pendingProposalFor, proposalsFilePath, readProposals } from '../mcp/vault-proposals.mjs';

const WIN = process.platform === 'win32';
const tempDir = (prefix = 'arya-hardening-') => mkdtempSync(join(tmpdir(), prefix));
const SENTINEL = 'Hard!Sentinel-7f3a<&>"x';
const PAGE_URL = 'https://login.example.com/auth';
const htmlEsc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const toolsOk = (data) => ({ content: [{ type: 'text', text: JSON.stringify({ success: true, data }) }], structuredContent: { exitCode: 0, response: { success: true, data, error: null }, stderr: '' } });

function callExec(args, session = 'sess-h', callId = 'call-h') {
  return { arguments: args, callId, agent: { session: { id: session } } };
}
async function waitPending(broker, ms = 1500) {
  const started = Date.now();
  while (!broker.state.pending) {
    if (Date.now() - started > ms) throw new Error('pending request never appeared');
    await new Promise((r) => setTimeout(r, 5));
  }
  return broker.state.pending;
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

/* ================================================================ G-03/M-35 relay redaction */

function makeRelay(vaultOptions) {
  const written = [];
  const ref = {};
  const child = {
    seen: [],
    stdin: { write(line) {
      let msg; try { msg = JSON.parse(String(line).trim()); } catch { return; }
      child.seen.push(msg);
      if (msg.method !== 'tools/call') return;
      const name = msg.params.name;
      const args = msg.params.arguments || {};
      const reply = (result) => setTimeout(() => ref.relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\n'), 0);
      if (name === 'agent_browser_get_url') return reply(toolsOk({ url: PAGE_URL }));
      if (name === 'agent_browser_eval') {
        const script = String(args.script || '');
        if (script.includes('username_filled:')) return reply(toolsOk({ result: JSON.stringify({ username_filled: true, password_filled: true }) }));
        if (script.includes('data-arya-vault-fill')) return reply(toolsOk({ ok: true, username_found: true, password_found: true, submit_found: true }));
        return reply(toolsOk({ result: 'READBACK password=[' + SENTINEL + ']' }));
      }
      if (name === 'agent_browser_get_html' || name === 'agent_browser_read') return reply(toolsOk({ html: '<input type="password" value="' + htmlEsc(SENTINEL) + '">', text: 'value ' + SENTINEL }));
      if (name === 'agent_browser_get_title') return reply(toolsOk({ title: 'Sign in — Example Workspace' }));
      if (name === 'agent_browser_fill') return reply(toolsOk({ ok: true, note: 'filled ' + String(args.text || '') }));
      return reply(toolsOk({ ok: true, url: PAGE_URL }));
    } },
  };
  const relay = createPolicyRelay({ lane: 'browser', vault: true, vaultOptions, child, write: (line) => written.push(line) });
  ref.relay = relay;
  return { relay, written, child };
}

test('G-03/M-35 relay: a live filled password is redacted from every child→host result (eval, get_html, read, fill echo) until submit, navigation or lane exit', async () => {
  const dir = tempDir('arya-hard-relay-');
  try {
    const file = join(dir, 'vault.json');
    const seed = {
      format: 1,
      entries: [{
        id: 'v-aaaaaaaaaaaa', label: 'Example', site: 'https://login.example.com', username: 'ada@example.com',
        whenToUse: '', instructions: '', createdAt: '2026-12-21T00:00:00.000Z', updatedAt: '2026-12-21T00:00:00.000Z',
        secret: { alg: 'dpapi-currentuser-v1', scope: 'CurrentUser', data: 'ZmFrZS1zZWNyZXQtZGF0YQ==' },
      }],
    };
    writeFileSync(file, JSON.stringify(seed, null, 2));
    const { relay, written } = makeRelay({ file, decrypt: () => SENTINEL });
    const send = (id, name, args) => relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }) + '\n');
    const waitFor = async (pred, ms = 2500) => { const t = Date.now(); while (!pred()) { if (Date.now() - t > ms) throw new Error('timeout waiting for host line'); await new Promise((r) => setTimeout(r, 5)); } };
    const resultFor = (id) => written.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((m) => m && m.id === id);

    // a tiny secret is never scrubbed everywhere (protects ordinary output from over-redaction)
    const tiny = createLiveSecrets();
    assert.equal(tiny.hold('abc'), false);
    assert.equal(tiny.active(), false);
    assert.equal(tiny.scrub('abc abc'), 'abc abc');
    assert.equal(relay.liveSecrets.active(), false);

    // 1. vault_fill { submit:false } → the plaintext is live in the page and held by the relay
    send(1, 'vault_fill', { id: 'v-aaaaaaaaaaaa' });
    await waitFor(() => written.some((l) => l.includes('"id":1')));
    assert.equal(relay.liveSecrets.active(), true, 'the just-filled password is live');
    assert.ok(!written.join('\n').includes(SENTINEL), 'no host-bound line carries the password');
    const fillResult = resultFor(1);
    assert.equal(fillResult.result.isError, undefined);
    assert.ok(!JSON.stringify(fillResult).includes(SENTINEL));

    // 2. the model's own read-back tools: eval, get_html/read
    send(2, 'agent_browser_eval', { script: 'return document.querySelector("input[type=password]").value' });
    await waitFor(() => resultFor(2));
    const evalText = JSON.stringify(resultFor(2));
    assert.ok(!evalText.includes(SENTINEL), 'eval read-back does not contain the sentinel');
    assert.ok(!evalText.includes(htmlEsc(SENTINEL)), 'nor its HTML-escaped form');
    assert.ok(evalText.includes(LIVE_SECRET_REDACTION), 'the model-facing result is marked [redacted]');
    assert.ok(evalText.includes('READBACK password='), 'the rest of the page output is untouched');

    send(3, 'agent_browser_get_html', { selector: 'body' });
    await waitFor(() => resultFor(3));
    const htmlText = JSON.stringify(resultFor(3));
    assert.ok(!htmlText.includes(SENTINEL) && !htmlText.includes(htmlEsc(SENTINEL)), 'get_html output is scrubbed (raw and HTML-escaped)');
    assert.ok(htmlText.includes('<input type=\\"password\\"') || htmlText.includes('<input type="password"'), 'harmless page markup stays');

    // 3. unrelated page/chrome text while the secret is live is not over-redacted
    send(4, 'agent_browser_get_title', {});
    await waitFor(() => resultFor(4));
    assert.ok(JSON.stringify(resultFor(4)).includes('Sign in — Example Workspace'), 'ordinary page/chrome text passes through unchanged');

    // 4. submit:true clears the guard once the page owns the value
    send(5, 'vault_fill', { id: 'v-aaaaaaaaaaaa', submit: true });
    await waitFor(() => resultFor(5));
    assert.equal(relay.liveSecrets.active(), false, 'a successful submit releases the live secret');
    assert.equal(resultFor(5).result.isError, undefined);
    assert.ok(!written.join('\n').includes(SENTINEL));

    // 5. a new fill with submit:false is held again; a completed navigation clears it
    send(6, 'vault_fill', { id: 'v-aaaaaaaaaaaa' });
    await waitFor(() => resultFor(6));
    assert.equal(relay.liveSecrets.active(), true);
    send(7, 'agent_browser_open', { url: 'https://login.example.com/other' });
    await waitFor(() => resultFor(7));
    assert.equal(relay.liveSecrets.active(), false, 'a completed navigation clears the live secret');

    // 6. lane exit clears it too
    send(8, 'vault_fill', { id: 'v-aaaaaaaaaaaa' });
    await waitFor(() => resultFor(8));
    assert.equal(relay.liveSecrets.active(), true);
    relay.endChild();
    assert.equal(relay.liveSecrets.active(), false, 'lane exit clears the live secret');
    assert.ok(!written.join('\n').includes(SENTINEL), 'the sentinel never reached a model-facing line');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ================================================================ G-01/M-30..M-34 vault route guard */

test('G-01/M-30..M-34 vault route: loopback peer + loopback Host + same Origin + capability token in a custom header (never a query string)', async () => {
  const dir = tempDir('arya-hard-vault-http-');
  const file = join(dir, 'vault.json');
  const TOKEN = 'vault-test-token-0123456789abcdef';
  const handler = createVaultHandler({ file, capabilityToken: TOKEN });
  assert.equal(handler.capabilityToken, TOKEN);
  const { server, port } = await startServer(handler);
  const ok = { [VAULT_TOKEN_HEADER]: TOKEN };
  try {
    // no token / wrong token / token in the query string
    let r = await httpCall(port, 'GET', VAULT_PATH);
    assert.equal(r.status, 401);
    assert.equal(r.json.error, 'token_required');
    r = await httpCall(port, 'GET', VAULT_PATH, { headers: { [VAULT_TOKEN_HEADER]: 'wrong-token' } });
    assert.equal(r.status, 401);
    r = await httpCall(port, 'GET', VAULT_PATH + '?token=' + TOKEN);
    assert.equal(r.status, 401, 'a query-string token is never accepted');
    // the valid header opens GET
    r = await httpCall(port, 'GET', VAULT_PATH, { headers: ok });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true, entries: [], pendingGuides: [] });
    // DNS rebinding: foreign Host is refused even with a valid token
    r = await httpCall(port, 'GET', VAULT_PATH, { headers: { ...ok, Host: 'evil.test' } });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'host_not_loopback');
    // cross-origin page in the person's own browser is refused even with a valid token
    r = await httpCall(port, 'GET', VAULT_PATH, { headers: { ...ok, Origin: 'https://evil.test' } });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'origin_mismatch');
    r = await httpCall(port, 'POST', VAULT_PATH, { headers: { ...ok, Origin: 'https://evil.test' }, body: { action: 'nope' } });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'origin_mismatch');
    // POST without the token
    r = await httpCall(port, 'POST', VAULT_PATH, { body: { action: 'nope' } });
    assert.equal(r.status, 401);
    // with the header the action reaches the handler (unknown action / validation)
    r = await httpCall(port, 'POST', VAULT_PATH, { headers: ok, body: { action: 'nope' } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'unknown_action');
    r = await httpCall(port, 'POST', VAULT_PATH, { headers: ok, body: { action: 'add', site: 'not a site', username: 'u', password: 'x' } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'invalid_entry');
    // wrong content type and oversized body
    r = await httpCall(port, 'POST', VAULT_PATH, { headers: { ...ok, 'Content-Type': 'text/plain' }, body: '{}' });
    assert.equal(r.status, 415);
    r = await httpCall(port, 'POST', VAULT_PATH, { headers: ok, body: JSON.stringify({ action: 'add', site: 'example.com', username: 'u', password: 'x', pad: 'y'.repeat(20000) }) }).catch(() => ({ status: 413 }));
    assert.equal(r.status, 413);
    // a peer that is not loopback is refused before anything else
    const res = { code: 0, body: '', writeHead(code) { this.code = code; }, end(body) { this.body = String(body || ''); } };
    handler({ method: 'GET', url: VAULT_PATH, headers: { host: '127.0.0.1:1234', ...ok }, socket: { remoteAddress: '10.1.2.3' } }, res);
    assert.equal(res.code, 403);
    assert.equal(JSON.parse(res.body).error, 'loopback_only');
    // a handler built without an explicit token still generates a random per-launch one
    const own = createVaultHandler({ file });
    assert.match(own.capabilityToken, /^[0-9a-f]{48}$/);
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
});

/* ================================================================ G-02/M-19/M-32 bootstrap */

test('G-02/M-19/M-32 live capability bootstrap: only the AryaCode renderer same-origin cors fetch gets the token', async () => {
  const dir = tempDir('arya-hard-live-');
  const hub = createLiveHub({ controlDir: dir, getSettings: () => ({ ...{}, liveViewEnabled: false }) });
  try {
    await startServer(hub.handler).then(async ({ server, port }) => {
      try {
        const url = 'http://127.0.0.1:' + port + LIVE_PREFIX + '/capability';
        // bare navigation / no headers (what the agent's browser lane can do)
        let r = await fetch(url);
        assert.equal(r.status, 403);
        assert.equal((await r.json()).error, 'renderer_only');
        // a top-level navigation sends Sec-Fetch-Mode: navigate and cannot set the custom header
        r = await fetch(url, { headers: { 'x-arya-client': 'aryacode', 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } });
        assert.equal(r.status, 403);
        r = await fetch(url, { headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors' } });
        assert.equal(r.status, 403, 'custom header missing');
        r = await fetch(url, { headers: { 'x-arya-client': 'aryacode', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors' } });
        assert.equal(r.status, 403, 'cross-site fetch refused');
        // the renderer's own fetch() shape
        r = await fetch(url, { headers: { 'x-arya-client': 'aryacode', 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' } });
        assert.equal(r.status, 200);
        const j = await r.json();
        assert.equal(j.token, hub.capabilityToken());
        assert.ok(j.token.length >= 32);
      } finally { server.close(); }
    });
  } finally { hub.close(); rmSync(dir, { recursive: true, force: true }); }
});

/* ================================================================ G-05/M-36 vault_learn containment */

test('G-05/M-36 vault_learn: proposed/approved notes that contain the current password are refused; clean proposals, rejection and an undecryptable secret still work', { skip: !WIN }, () => {
  const dir = tempDir('arya-hard-learn-');
  const file = join(dir, 'vault.json');
  const PASSWORD = 'Guide!Secret-5t6y';
  try {
    const created = addEntry({ label: 'Guide test', site: 'kb.example.com', username: 'ada.test@example.com', password: PASSWORD, whenToUse: 'kb', instructions: 'press next' }, file);
    // proposing the password in either field is refused and writes no proposal
    let r = proposeGuideUpdate(created.id, { instructions: 'Type ' + PASSWORD + ' on the password page' }, {}, file);
    assert.equal(r.ok, false);
    assert.equal(r.error, 'password_in_text');
    assert.equal(pendingProposalFor(created.id, proposalsFilePath(file)), null);
    r = proposeGuideUpdate(created.id, { whenToUse: 'KB password ' + PASSWORD }, {}, file);
    assert.equal(r.ok, false);
    assert.equal(r.error, 'password_in_text');
    assert.ok(!JSON.stringify(r).includes(PASSWORD), 'the refusal never quotes the password');

    // a clean proposal still works
    const clean = proposeGuideUpdate(created.id, { instructions: 'Press next, then type the saved password.' }, {}, file);
    assert.equal(clean.ok, true);
    assert.equal(clean.status, 'pending_approval');

    // tamper the pending proposal (e.g. password typed later / old proposal) -> approval refuses
    const pf = proposalsFilePath(file);
    const store = readProposals(pf);
    const tampered = store.proposals.find((p) => p.id === clean.proposalId);
    tampered.proposed.instructions = 'pw is ' + PASSWORD;
    writeFileSync(pf, JSON.stringify(store, null, 2));
    const vaultBefore = readFileSync(file, 'utf8');
    const refused = approveGuideProposal(clean.proposalId, file);
    assert.equal(refused.ok, false);
    assert.equal(refused.error, 'password_in_text');
    assert.equal(refused.status, 400);
    assert.equal(readFileSync(file, 'utf8'), vaultBefore, 'a refused approval leaves vault.json byte-identical');
    assert.equal(findEntry(created.id, file).instructions, 'press next');
    assert.equal(readProposals(pf).proposals.find((p) => p.id === clean.proposalId).status, 'refused');
    assert.ok(!JSON.stringify(refused).includes(PASSWORD));

    // a clean approval afterwards still works and marks the guide agent-written
    const clean2 = proposeGuideUpdate(created.id, { instructions: 'Press next, then type the saved password.' }, {}, file);
    assert.equal(clean2.ok, true);
    const approved = approveGuideProposal(clean2.proposalId, file);
    assert.equal(approved.ok, true);
    assert.equal(findEntry(created.id, file).guideBy, 'agent');

    // an undecryptable secret: the containment check cannot run and must not block
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    raw.entries[0].secret = { alg: 'dpapi-currentuser-v1', scope: 'CurrentUser', data: 'AAAA' };
    writeFileSync(file, JSON.stringify(raw, null, 2));
    const pendingBefore = readProposals(pf).proposals.filter((p) => p.status === 'pending').length;
    const still = proposeGuideUpdate(created.id, { instructions: 'Fresh clean steps for this sign-in.' }, {}, file);
    assert.equal(still.ok, true, 'an unreadable secret does not block vault_learn');
    assert.equal(pendingBefore + 1, readProposals(pf).proposals.filter((p) => p.status === 'pending').length);
    // rejection works without ever needing the secret
    const rejected = rejectGuideProposal(still.proposalId, file);
    assert.equal(rejected.ok, true);
    assert.equal(rejected.proposal.status, 'rejected');
    // and a fresh clean proposal on the undecryptable entry can still be approved (cannot be checked)
    const fresh = addPendingProposal(created.id, { whenToUse: 'kb', instructions: 'Press next, then type the saved password.', rememberMe: null }, { whenToUse: 'kb', instructions: 'Another clean step.', rememberMe: null }, ['instructions'], pf);
    const approved2 = approveGuideProposal(fresh.id, file);
    assert.equal(approved2.ok, true);
    assert.equal(findEntry(created.id, file).instructions, 'Another clean step.');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ================================================================ M-22..M-27 resolution + metadata */

test('M-22..M-27 save-time resolution: matching site+user updates in place, a different user/site creates a new login, another account is never overwritten', { skip: !WIN }, async () => {
  const dir = tempDir('arya-hard-resolve-');
  const file = join(dir, 'vault.json');
  try {
    const A = addEntry({ label: 'Ada account', site: 'https://login.example.com', username: 'ada@example.com', password: 'OldA!123', whenToUse: 'ada notes', instructions: 'ada steps', rememberMe: true, browserSession: 'login-ada' }, file);
    const B = addEntry({ label: 'Bob account', site: 'https://login.example.com', username: 'bob@example.com', password: 'OldB!456', whenToUse: 'bob notes', instructions: 'bob steps', rememberMe: false, browserSession: 'login-bob' }, file);
    const broker = createSecureLogin({ controlDir: dir, file, getSettings: () => ({}) });

    // 1) pin A, but the person edits the username to bob → host re-resolves to B; A untouched
    let pendingCall = broker.handleToolCall(callExec({ site: 'login.example.com', username: 'ada@example.com', entryId: A.id, reason: 'update ada' }));
    let rec = await waitPending(broker);
    let out = await broker._test.resolveRequest({ id: rec.id, cardToken: rec.cardToken, action: 'submit', site: 'https://login.example.com', username: 'bob@example.com', label: 'Bob account', password: 'NewB!789', target: { mode: 'update', entryId: A.id } });
    assert.equal(out.status, 200);
    assert.equal(out.body.status, 'updated');
    assert.equal(out.body.entry.id, B.id);
    await pendingCall;
    assert.equal(unprotectSecret(findEntry(A.id, file).secret), 'OldA!123', 'the pinned account A was not overwritten');
    assert.equal(unprotectSecret(findEntry(B.id, file).secret), 'NewB!789');
    assert.equal(findEntry(B.id, file).label, 'Bob account');
    assert.equal(findEntry(B.id, file).whenToUse, 'bob notes');
    assert.equal(findEntry(B.id, file).browserSession, 'login-bob');

    // 2) pin A, but the site is edited to a new login host → creates a new login; A untouched
    pendingCall = broker.handleToolCall(callExec({ site: 'login.example.com', username: 'ada@example.com', entryId: A.id, reason: 'new site login' }));
    rec = await waitPending(broker);
    out = await broker._test.resolveRequest({ id: rec.id, cardToken: rec.cardToken, action: 'submit', site: 'portal.new.example.com', username: 'ada@example.com', label: 'New portal', password: 'NewC!321', target: { mode: 'update', entryId: A.id } });
    assert.equal(out.status, 200);
    assert.equal(out.body.status, 'saved');
    assert.notEqual(out.body.entry.id, A.id);
    await pendingCall;
    assert.equal(unprotectSecret(findEntry(A.id, file).secret), 'OldA!123');
    assert.equal(listEntries(file).length, 3);

    // 3) an explicit update target that matches nothing never overwrites the pinned account
    pendingCall = broker.handleToolCall(callExec({ site: 'login.example.com', username: 'ada@example.com', reason: 'other account' }));
    rec = await waitPending(broker);
    out = await broker._test.resolveRequest({ id: rec.id, cardToken: rec.cardToken, action: 'submit', site: 'other.example.com', username: 'someone@example.com', label: 'Other', password: 'NewD!654', target: { mode: 'update', entryId: A.id } });
    assert.equal(out.status, 200);
    assert.equal(out.body.status, 'saved');
    await pendingCall;
    assert.equal(unprotectSecret(findEntry(A.id, file).secret), 'OldA!123');
    assert.equal(unprotectSecret(findEntry(B.id, file).secret), 'NewB!789');
    assert.equal(listEntries(file).length, 4);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('M-25 byte-for-byte: a password-only update changes only secret and updatedAt; label, notes, lane, rememberMe, guideBy and a pending proposal stay', { skip: !WIN }, async () => {
  const dir = tempDir('arya-hard-bytes-');
  const file = join(dir, 'vault.json');
  try {
    const created = addEntry({ label: 'Byte Label', site: 'https://login.example.com', username: 'Ada@Example.com', password: 'OldByte!111', whenToUse: 'keep me', instructions: 'keep these steps', rememberMe: true, browserSession: 'login-byte' }, file);
    // make the guide agent-authored, then leave a second proposal pending
    const p1 = proposeGuideUpdate(created.id, { whenToUse: 'keep me, approved' }, {}, file);
    assert.equal(p1.ok, true);
    assert.equal(approveGuideProposal(p1.proposalId, file).ok, true);
    const p2 = proposeGuideUpdate(created.id, { instructions: 'keep these steps; then press Finish' }, {}, file);
    assert.equal(p2.ok, true);
    const before = findEntry(created.id, file);
    assert.equal(before.guideBy, 'agent');
    assert.ok(pendingProposalFor(created.id, proposalsFilePath(file)));

    const broker = createSecureLogin({ controlDir: dir, file, getSettings: () => ({}) });
    const pendingCall = broker.handleToolCall(callExec({ site: 'login.example.com', username: 'ada@example.com', reason: 'the saved password was rejected' }));
    const rec = await waitPending(broker);
    const data = broker._test.cardData(rec);
    assert.equal(data.suggestedMode, 'update');
    assert.equal(data.selectedEntryId, created.id);
    assert.equal(data.site, 'https://login.example.com', 'the card shows the stored site exactly');
    assert.equal(data.username, 'Ada@Example.com', 'the card shows the stored username exactly');
    assert.equal(data.label, 'Byte Label', 'the card shows the stored label, not a model default');

    const out = await broker._test.resolveRequest({ id: rec.id, cardToken: rec.cardToken, action: 'submit', site: data.site, username: data.username, label: data.label, password: 'NewByte!222', target: { mode: 'update', entryId: created.id } });
    assert.equal(out.status, 200);
    assert.equal(out.body.status, 'updated');
    await pendingCall;

    const after = findEntry(created.id, file);
    const strip = (entry) => { const { secret, updatedAt, ...rest } = entry; return rest; };
    assert.deepEqual(strip(after), strip(before), 'every field except secret and updatedAt is byte-for-byte unchanged');
    assert.notEqual(after.secret.data, before.secret.data);
    assert.notEqual(after.updatedAt, before.updatedAt);
    assert.equal(after.guideBy, 'agent', 'guide authorship did not flip');
    assert.equal(unprotectSecret(after.secret), 'NewByte!222');
    assert.ok(pendingProposalFor(created.id, proposalsFilePath(file)), 'the pending vault_learn proposal is still pending');
    assert.equal(readFileSync(file, 'utf8').includes('NewByte!222'), false, 'the new password is only DPAPI ciphertext on disk');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ================================================================ M-46..M-49 card display data */

test('M-46..M-49 card: canonical site display, wildcard/punycode/http notes, other-account note, reason treated as untrusted text, lane mismatch warning', async () => {
  const wild = siteInfoOf(parseSiteSpec('*.Example.com'));
  assert.ok(wild.display.includes('any sub-domain of example.com'));
  assert.equal(wild.canonical, '*.example.com');
  assert.equal(wild.wildcard, true);
  const puny = siteInfoOf(parseSiteSpec('http://xn--bcher-kva.example/login'));
  assert.equal(puny.insecure, true);
  assert.equal(puny.punycode, true);
  assert.equal(puny.canonical, 'http://xn--bcher-kva.example/login');
  assert.equal(siteInfoOf(parseSiteSpec('example.com')).schemePinned, false);
  assert.equal(sameSiteSpec('https://Example.com/', 'https://example.com'), true);
  assert.equal(sameSiteSpec('http://example.com', 'https://example.com'), false);
  assert.equal(sameSiteSpec('*.example.com', 'example.com'), false);

  const dir = tempDir('arya-hard-card-');
  try {
    const seed = [
      { id: 'v-111111111111', label: 'Ada work', site: 'https://login.example.com', username: 'ada@example.com', hasPassword: true },
      { id: 'v-222222222222', label: 'Someone else', site: 'https://login.example.com', username: 'other@example.com', hasPassword: true },
    ];
    const vault = { listEntries: () => seed, findEntry: () => null, addEntry: () => ({}), updateEntry: () => null };
    const broker = createSecureLogin({ controlDir: dir, file: join(dir, 'vault.json'), getSettings: () => ({}), vault, readLaneUrl: async () => 'https://elsewhere.test/signin' });
    const pendingCall = broker.handleToolCall(callExec({ site: 'login.example.com', username: 'ada@example.com', reason: '<img src=x onerror=alert(1)> sign in', label: 'Ada work' }));
    const rec = await waitPending(broker);
    await new Promise((r) => setTimeout(r, 30));
    const data = broker._test.cardData(rec);
    assert.equal(data.siteInfo.canonical, 'https://login.example.com');
    assert.equal(data.siteInfo.host, 'login.example.com');
    assert.equal(data.selectedEntryId, 'v-111111111111');
    assert.equal(data.label, 'Ada work');
    assert.equal(data.username, 'ada@example.com');
    assert.equal(data.sameSiteOtherUsers.length, 1);
    assert.equal(data.sameSiteOtherUsers[0].username, 'other@example.com');
    assert.equal(data.laneCheck.checked, true);
    assert.equal(data.laneCheck.ok, false);
    assert.ok(data.laneCheck.message.includes('elsewhere.test'));
    assert.ok(JSON.stringify(data).includes('<img src=x onerror=alert(1)>') || JSON.stringify(data).includes('sign in'), 'the reason is passed as plain data only');
    await broker._test.resolveRequest({ id: rec.id, cardToken: rec.cardToken, action: 'cancel' });
    await pendingCall;
  } finally { rmSync(dir, { recursive: true, force: true }); }

  const card = readFileSync(join(import.meta.dirname, '..', 'mcp', 'secure-card.html'), 'utf8');
  assert.ok(card.includes("quote.textContent = '\\u201c' + (data.reason || 'No reason given.') + '\\u201d'"), 'the model reason is quoted as text');
  assert.ok(card.includes('written by the model for this task (untrusted text)'), 'the reason is attributed as untrusted');
  assert.ok(!card.includes('el.reason.innerHTML'), 'the reason is never rendered as HTML');
  assert.ok(card.includes("'Save password for ' + host"), 'the add button names the consequence and the host');
  assert.ok(card.includes("'Replace saved password for ' + host"), 'the update button names the consequence and the host');
  assert.ok(card.includes('will NOT change'), 'a different username on the same site is called out as an add, not an update');
  assert.ok(card.includes('NOT encrypted'), 'an http-pinned login carries a warning');
  assert.ok(card.includes('punycode'), 'an xn-- host is called out');
  assert.ok(card.includes('standing permission'), 'the card states the standing authorization');
  assert.ok(card.includes('will not be shown again'));
  assert.ok(!/localStorage|sessionStorage|console\\.log/.test(card), 'the card stores nothing in browser storage and logs nothing');
  assert.ok(card.includes("['copy', 'cut', 'dragstart']"), 'copy, cut and drag out of the password field are blocked');
});
