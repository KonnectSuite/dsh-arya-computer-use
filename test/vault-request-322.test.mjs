// 3.2.2 rework regression tests:
//   D1  packaged secure-card bootstrap — Electron main's forwardWebRequest()
//       deletes sec-fetch-site (and host/origin/cookie) before proxying the
//       renderer fetch to the owned Host; the Host admits the request with the
//       desktop-private cookie as an owner Peer. The bootstrap must pass that
//       exact header shape and still refuse every un-owned caller.
//   D2  vault_request_login tool results — timeout / cancelled / refusal
//       outcomes are authored in the harness' ToolExecutionResult shape, pass
//       the registry's lossless-JSON materialization, and reach the model as
//       plain JSON (status:"timeout"/"cancelled").
// Dummy values only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLiveHub, rendererBootstrapRequest, isOwnerPeer, LIVE_PREFIX } from '../mcp/live-hub.mjs';
import { createSecureLogin, SECURE_PREFIX } from '../mcp/secure-login.mjs';

const tempDir = (prefix = 'arya-322-') => mkdtempSync(join(tmpdir(), prefix));
const OWNER_PEER = Object.freeze({ id: 'p-owner', principal: Object.freeze({ kind: 'owner' }), signal: new AbortController().signal, interactions: 'answer' });
const OTHER_PEER = Object.freeze({ id: 'p-other', principal: Object.freeze({ kind: 'guest' }), signal: new AbortController().signal, interactions: 'none' });
// What the AryaCode renderer's fetch() sends (dsh-app://app is same-origin).
const RENDERER_FETCH = { 'x-arya-client': 'aryacode', 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty', origin: 'dsh-app://app', host: 'dsh-app://app' };
const COOKIE = 'dsh-desktop-session=' + 'a'.repeat(43);

// The packaged app's proxy, copied from Electron main's forwardWebRequest()
// (resources/app.asar lib/main.js): copy the request headers, delete host,
// origin, cookie and sec-fetch-site, then set the desktop-private cookie.
function electronForwardWebRequest(rendererHeaders, cookie) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(rendererHeaders)) headers.set(name, value);
  for (const name of ['host', 'origin', 'cookie', 'sec-fetch-site']) headers.delete(name);
  headers.set('cookie', cookie);
  return Object.fromEntries(headers);
}

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => handler(req, res));
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}
function httpCall(port, method, path, options = {}) {
  return new Promise((resolve, reject) => {
    const body = options.body === undefined ? null : JSON.stringify(options.body);
    const headers = { Host: '127.0.0.1:' + port, ...(options.headers || {}) };
    if (body !== null) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(body); }
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* html or empty */ }
        resolve({ status: res.statusCode, text, json });
      });
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

/* ------------------------------------------------------------ D1: packaged bootstrap path */

test('D1 packaged path: the headers Electron main forwards (sec-fetch-site + origin deleted) bootstrap the live and secure capabilities only with the owner Peer the Host admits', async () => {
  const dir = tempDir('arya-322-boot-');
  const hub = createLiveHub({ controlDir: dir, version: 'test' });
  const secure = createSecureLogin({ controlDir: dir, file: join(dir, 'vault.json') });
  let peerForCall = undefined;
  const route = (req, res) => { /* both hubs see the same simulated Host admission */ };
  const live = await startServer((req, res) => hub.handleRequest(req, res, peerForCall));
  const sec = await startServer((req, res) => secure.handleRequest(req, res, peerForCall));
  try {
    const stripped = electronForwardWebRequest(RENDERER_FETCH, COOKIE);
    // the reproduction: the proxy really stripped the headers the 3.2.1 guard required
    assert.ok(!('sec-fetch-site' in stripped), 'forwarded headers have no sec-fetch-site');
    assert.ok(!('origin' in stripped), 'forwarded headers have no origin');
    assert.equal(stripped.cookie, COOKIE);
    assert.equal(stripped['x-arya-client'], 'aryacode');
    assert.equal(stripped['sec-fetch-mode'], 'cors');

    // 3.2.1 behavior (no peer-aware branch) would have refused exactly this shape
    assert.equal(rendererBootstrapRequest({ headers: stripped }).ok, false, 'without an owner Peer the stripped shape is refused');

    // packaged renderer: Host admitted the desktop cookie → owner Peer → allowed
    peerForCall = OWNER_PEER;
    let r = await httpCall(live.port, 'GET', LIVE_PREFIX + '/capability', { headers: stripped });
    assert.equal(r.status, 200);
    assert.equal(r.json.token, hub.capabilityToken());
    r = await httpCall(sec.port, 'GET', SECURE_PREFIX + '/capability', { headers: stripped });
    assert.equal(r.status, 200);
    assert.equal(r.json.token, secure.capabilityToken());
    assert.equal(rendererBootstrapRequest({ headers: stripped }, OWNER_PEER).via, 'electron-proxy');

    // agent browser lane / any caller with no desktop cookie: no Peer → refused
    peerForCall = undefined;
    assert.equal((await httpCall(live.port, 'GET', LIVE_PREFIX + '/capability', { headers: stripped })).status, 403);
    assert.equal((await httpCall(sec.port, 'GET', SECURE_PREFIX + '/capability', { headers: stripped })).status, 403);
    // a non-owner principal never bootstraps
    peerForCall = OTHER_PEER;
    assert.equal((await httpCall(live.port, 'GET', LIVE_PREFIX + '/capability', { headers: stripped })).status, 403);
    assert.equal((await httpCall(sec.port, 'GET', SECURE_PREFIX + '/capability', { headers: stripped })).status, 403);
    assert.equal(isOwnerPeer(OTHER_PEER), false);

    // an origin that survived the proxy is never accepted without sec-fetch-site
    peerForCall = OWNER_PEER;
    assert.equal(rendererBootstrapRequest({ headers: { ...stripped, origin: 'http://evil.test' } }, OWNER_PEER).ok, false);
    // a proxied navigation / image / foreign fetch keeps its fetch metadata and is refused
    assert.equal(rendererBootstrapRequest({ headers: { ...stripped, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } }, OWNER_PEER).ok, false);
    assert.equal(rendererBootstrapRequest({ headers: { ...stripped, 'sec-fetch-mode': 'no-cors' } }, OWNER_PEER).ok, false);
    assert.equal(rendererBootstrapRequest({ headers: { ...stripped, 'sec-fetch-dest': 'iframe' } }, OWNER_PEER).ok, false);
    assert.equal(rendererBootstrapRequest({ headers: { ...stripped, 'x-arya-client': '' } }, OWNER_PEER).ok, false);
    assert.equal(rendererBootstrapRequest({ headers: { ...stripped, 'sec-fetch-site': 'cross-site' } }, OWNER_PEER).ok, false);
    // the direct (web host / same-origin renderer) shape still works with no Peer
    assert.equal(rendererBootstrapRequest({ headers: RENDERER_FETCH }, undefined).via, 'direct');
  } finally {
    live.server.close(); sec.server.close();
    hub.close(); secure.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('D1 packaged-path anchor: the installed AryaCode Electron main still strips exactly these headers in forwardWebRequest()', (t) => {
  const asar = 'C:/Users/FrommConnect/AppData/Local/Programs/AryaCode/resources/app.asar';
  if (!existsSync(asar)) { t.skip('AryaCode app.asar not installed on this machine'); return; }
  const buf = readFileSync(asar);
  const at = buf.indexOf('async function forwardWebRequest(');
  assert.ok(at > 0, 'forwardWebRequest is present in main.js');
  const body = buf.subarray(at, at + 1400).toString('utf8');
  assert.match(body, /for \(const name of \[\s*"host",\s*"origin",\s*"cookie",\s*"sec-fetch-site"\s*\]\) headers\.delete\(name\)/);
  assert.match(body, /headers\.set\("cookie", cookie\)/);
});

/* ------------------------------------------------- D2: vault_request_login result envelope */

// The harness' lossless-JSON rule (dsh-util-values snapshotJsonValue): plain
// objects/arrays/strings/finite numbers/booleans/null only. undefined as an
// object property makes the whole value undefined.
function lossless(value, seen = new Set()) {
  if (value === null) return null;
  const type = typeof value;
  if (type === 'string' || type === 'boolean') return value;
  if (type === 'number') return Number.isFinite(value) && !Object.is(value, -0) ? value : undefined;
  if (type !== 'object') return undefined;
  if (seen.has(value)) return undefined;
  seen.add(value);
  if (Array.isArray(value)) {
    const out = [];
    for (const item of value) { const d = lossless(item, seen); if (d === undefined) return undefined; out.push(d); }
    seen.delete(value);
    return out;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return undefined;
  const out = {};
  for (const key of Object.keys(value)) { const d = lossless(value[key], seen); if (d === undefined) return undefined; out[key] = d; }
  seen.delete(value);
  return out;
}
// tools pipeline: normalizeDispatchResult() then materializeFinalResult().
function registryFinalize(wrapperResult) {
  const normalized = wrapperResult.isError
    ? { isError: true, error: wrapperResult.error, content: wrapperResult.content }
    : wrapperResult;
  const presentation = normalized.isError
    ? { isError: true, error: normalized.error, content: normalized.content }
    : { isError: false, content: normalized.content };
  const detached = lossless(presentation);
  if (detached === undefined) throw new TypeError('tool result must be losslessly JSON-serializable');
  return detached;
}
const callExec = (args, session = 'sess-322', callId = 'call-322') => ({ arguments: args, callId, agent: { session: { id: session } } });
const payloadOf = (result) => JSON.parse(result.content[0].text);

test('D2 envelope: the 3.2.1 failure shape reproduces the harness error; the 3.2.2 failure shape passes and carries status', () => {
  const legacy = { isError: true, content: [{ type: 'text', text: '{"ok":false,"error":"timeout","status":"timeout"}' }], value: { content: [{ type: 'text', text: '{"ok":false,"error":"timeout"}' }] } };
  assert.throws(() => registryFinalize(legacy), /tool result must be losslessly JSON-serializable/);
  const fixed = { isError: true, content: legacy.content, error: { message: 'vault_request_login: timeout', info: { name: 'VaultRequestLoginError', code: 'timeout', reason: 'timeout' } } };
  const done = registryFinalize(fixed);
  assert.equal(done.isError, true);
  assert.equal(done.error.info.code, 'timeout');
  assert.equal(JSON.parse(done.content[0].text).status, 'timeout');
});

test('D2 envelope: timeout, cancelled, refusal and busy outcomes from vault_request_login are plain JSON and pass the registry materialization', async (t) => {
  const dir = tempDir('arya-322-env-');
  const broker = createSecureLogin({ controlDir: dir, file: join(dir, 'vault.json') });
  try {
    // refusal (secret in arguments) — synchronous outcome
    const refused = await broker.handleToolCall(callExec({ site: 'example.com', reason: 'test', password: 'Dummy!Not-A-Real-Secret-322' }));
    assert.equal(refused.isError, true);
    assert.ok(!('value' in refused), 'a failure never carries value');
    assert.equal(payloadOf(refused).error, 'password_not_accepted');
    assert.equal(registryFinalize(refused).error.info.code, 'password_not_accepted');

    // busy — a second call while one card is open
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const first = broker.handleToolCall(callExec({ site: 'example.com', username: 'ada', reason: 'first', timeoutSeconds: 30 }));
    assert.ok(broker.state.pending, 'first call is pending');
    const busy = await broker.handleToolCall(callExec({ site: 'other.example.com', username: 'ada', reason: 'second' }));
    assert.equal(busy.isError, true);
    assert.equal(payloadOf(busy).error, 'busy');
    assert.ok(!('value' in busy));
    assert.equal(registryFinalize(busy).error.info.code, 'busy');

    // timeout — the broker's own expiry timer (30 s) fires under mock timers
    t.mock.timers.tick(31_000);
    const timedOut = await first;
    assert.equal(timedOut.isError, true);
    assert.ok(!('value' in timedOut), 'timeout carries no value');
    assert.equal(timedOut.error.message, 'vault_request_login: timeout');
    assert.equal(timedOut.error.info.code, 'timeout');
    const timeoutPayload = payloadOf(timedOut);
    assert.equal(timeoutPayload.ok, false);
    assert.equal(timeoutPayload.error, 'timeout');
    assert.equal(timeoutPayload.status, 'timeout');
    const timeoutDone = registryFinalize(timedOut);
    assert.equal(timeoutDone.isError, true);
    assert.equal(JSON.stringify(timeoutDone).includes('tool result must be'), false);
    assert.ok(timeoutDone.content[0].text.includes('"status":"timeout"'));
    assert.deepEqual(Object.keys(timeoutDone).sort(), ['content', 'error', 'isError']);
    // plain JSON round trip loses nothing
    assert.deepEqual(JSON.parse(JSON.stringify(timeoutDone)), timeoutDone);

    // cancelled — the person closes the card
    const second = broker.handleToolCall(callExec({ site: 'cancel.example.com', username: 'ada', reason: 'cancel me', timeoutSeconds: 30 }));
    const pending = broker.state.pending;
    assert.ok(pending);
    broker._test.settle(pending, { answer: 'cancelled' });
    const cancelled = await second;
    assert.equal(cancelled.isError, true);
    assert.ok(!('value' in cancelled));
    assert.equal(cancelled.error.info.code, 'cancelled');
    const cancelPayload = payloadOf(cancelled);
    assert.equal(cancelPayload.error, 'cancelled');
    assert.equal(cancelPayload.status, 'cancelled');
    const cancelDone = registryFinalize(cancelled);
    assert.equal(cancelDone.isError, true);
    assert.ok(cancelDone.content[0].text.includes('"status":"cancelled"'));
    assert.deepEqual(JSON.parse(JSON.stringify(cancelDone)), cancelDone);

    // unexpected internal throw still answers the same plain failure shape
    const broken = broker.toolFailureResult(new Error('boom Dummy!/internal'));
    assert.equal(broken.isError, true);
    assert.ok(!('value' in broken));
    assert.equal(broken.error.info.code, 'internal_error');
    assert.equal(JSON.stringify(broken).includes('boom'), false, 'internal error text is not echoed to the model');
    assert.equal(registryFinalize(broken).error.info.code, 'internal_error');
  } finally {
    try { broker.close(); } catch { /* closed */ }
    rmSync(dir, { recursive: true, force: true });
  }
});

test('D2 wiring: index.js hands the authored result straight through and never puts value beside isError', () => {
  const root = join(import.meta.dirname, '..');
  const index = readFileSync(join(root, 'index.js'), 'utf8');
  assert.ok(index.includes('try { return await secureLogin.handleToolCall(exec); }'));
  assert.ok(index.includes('catch (error) { return secureLogin.toolFailureResult(error); }'));
  assert.ok(!index.includes('value: { content: blocks } };') || !index.includes('isError: answer?.isError === true'), 'the old isError+value envelope is gone');
  const secure = readFileSync(join(root, 'mcp', 'secure-login.mjs'), 'utf8');
  assert.ok(secure.includes('toolFailureResult: failureResult'));
  assert.ok(secure.includes("info: { name: 'VaultRequestLoginError'"));
});
