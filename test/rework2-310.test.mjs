// 3.1.0 rework #2 tests (QA + UX pass): live-route security (loopback peer +
// loopback Host + same-origin Origin + app-session capability token), the
// scoped hold gate and its release paths, the never-show canary, the honest
// tool counts, the "After you" picture and the card copy contracts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createLiveHub, sameOriginRequest, isLoopbackAddress, isLoopbackHost, redactText, redactArgs,
  LIVE_PREFIX, LIVE_TOKEN_HEADER, HELP_TOOL_WIRE, APPROVAL_TOOL_WIRE, HELD_BY_PERSON,
} from '../mcp/live-hub.mjs';
import { DEFAULT_SETTINGS } from '../mcp/settings.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const client = readFileSync(join(root, 'client.js'), 'utf8');
const panel = readFileSync(join(root, 'mcp', 'live-panel.html'), 'utf8');
const index = readFileSync(join(root, 'index.js'), 'utf8');
const relay = readFileSync(join(root, 'mcp', 'policy-relay.mjs'), 'utf8');
const docs = readFileSync(join(root, 'docs', '3.1.0.md'), 'utf8');
const readme = readFileSync(join(root, 'README.md'), 'utf8');
const readmeZh = readFileSync(join(root, 'README.zh.md'), 'utf8');
const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
const pngish = Buffer.from('RIFF....WEBPfakeimagebytes'.repeat(4)).toString('base64');
const tick = () => new Promise((r) => setImmediate(r));

function makeHub(settings = {}, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'arya-rw2-'));
  const hub = createLiveHub({ controlDir: dir, getSettings: () => ({ ...DEFAULT_SETTINGS, ...settings }), cli: () => ({ ok: false, json: null }), ...extra });
  return { hub, dir };
}
async function withServer(hub, run) {
  const server = http.createServer((req, res) => hub.handleRequest(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try { return await run(port); } finally { await new Promise((resolve) => server.close(resolve)); }
}
function raw(port, method, path, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

/* ------------------------------------------------------------ guard helpers */

test('rework2 guard: loopback address, loopback Host and same-origin request rules', () => {
  for (const a of ['127.0.0.1', '127.9.9.9', '::1', '::ffff:127.0.0.1']) assert.equal(isLoopbackAddress(a), true, a);
  for (const a of ['10.1.2.3', '192.168.1.5', '128.0.0.1', '172.16.0.1', '', undefined, '::2']) assert.equal(isLoopbackAddress(a), false, String(a));
  for (const h of ['127.0.0.1:51234', '127.0.0.1', 'localhost:8080', 'localhost', '[::1]:3000', 'LOCALHOST:1']) assert.equal(isLoopbackHost(h), true, h);
  for (const h of ['evil.example', 'example.com:8080', '127.0.0.1.evil.example', 'localhost.evil.com', '', '::1', '999.1.1.1:80']) assert.equal(isLoopbackHost(h), false, h);
  const req = (remoteAddress, headers) => ({ socket: { remoteAddress }, headers });
  assert.deepEqual(sameOriginRequest(req('127.0.0.1', { host: '127.0.0.1:1234' })), { ok: true });
  assert.deepEqual(sameOriginRequest(req('::1', { host: 'localhost:1234', origin: 'http://localhost:1234' })), { ok: true });
  assert.equal(sameOriginRequest(req('127.0.0.1', { host: '127.0.0.1:1234', origin: 'http://evil.example' })).error, 'origin_mismatch');
  assert.equal(sameOriginRequest(req('127.0.0.1', { host: '127.0.0.1:1234', origin: 'null' })).error, 'origin_mismatch');
  assert.equal(sameOriginRequest(req('127.0.0.1', { host: 'evil.example' })).error, 'host_not_loopback');
  assert.equal(sameOriginRequest(req('10.0.0.5', { host: '127.0.0.1:1234' })).error, 'loopback_only');
});

/* ------------------------------------------------------------- route guards */

test('rework2 routes: every live route refuses a missing or wrong capability token', async () => {
  const { hub } = makeHub({ liveViewEnabled: false });
  hub._test.setFrame({ seq: 3, data: pngish, meta: { deviceWidth: 100, deviceHeight: 80 }, at: Date.now() });
  const snap = hub.captureSnapshot('manual', { sessionId: 's1' });
  assert.ok(snap);
  await withServer(hub, async (port) => {
    const base = `http://127.0.0.1:${port}${LIVE_PREFIX}`;
    for (const p of ['/state?session=s1', '/panel?session=s1', '/frame?session=s1', '/snaps?session=s1', '/stream?session=s1']) {
      assert.equal((await fetch(base + p)).status, 401, 'no token: ' + p);
      assert.equal((await fetch(base + p + (p.includes('?') ? '&' : '?') + 'token=wrong')).status, 401, 'wrong token: ' + p);
    }
    assert.equal((await fetch(base + '/snap/' + snap.id)).status, 401, 'snapshot without token');
    assert.equal((await fetch(base + '/snap-of?callId=x')).status, 401, 'snap-of without token');
    assert.equal((await fetch(base + '/help-of?callId=x')).status, 401, 'help-of without token');
    // POST routes refuse too
    const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await post('/control', { action: 'take', session: 's1' })).status, 401);
    assert.equal((await post('/input', { session: 's1', token: 'x', event: { type: 'eval' } })).status, 401);
    assert.equal((await post('/prompt-answer', { id: 'x', answer: 'done' })).status, 401);
    assert.equal((await post('/snapshot', { session: 's1' })).status, 401);
    assert.equal(hub.leasePublic().mode, 'view', 'an unauthenticated take never took the lease');
    assert.equal(hub.state.snapshots.size, 1, 'an unauthenticated snapshot never captured');
  });
});

test('rework2 routes: the capability token opens the routes (query or header) and /capability is the only issuer', async () => {
  const { hub } = makeHub({ liveViewEnabled: false });
  hub._test.setFrame({ seq: 4, data: pngish, meta: { deviceWidth: 100, deviceHeight: 80 }, at: Date.now() });
  const snap = hub.captureSnapshot('manual', { sessionId: 's1' });
  await withServer(hub, async (port) => {
    const base = `http://127.0.0.1:${port}${LIVE_PREFIX}`;
    // 3.2.1 (G-02): a bare fetch (no renderer bootstrap shape) gets no token.
    const bare = await fetch(base + '/capability');
    assert.equal(bare.status, 403);
    const capRes = await fetch(base + '/capability', { headers: { 'x-arya-client': 'aryacode', 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors' } });
    assert.equal(capRes.status, 200);
    const { token } = await capRes.json();
    assert.equal(token, hub.capabilityToken());
    assert.ok(token.length >= 32, 'a long random token');
    assert.equal((await raw(port, 'POST', LIVE_PREFIX + '/capability')).status, 405, 'the issuer is GET only');

    const q = '?token=' + token;
    assert.equal((await fetch(base + '/state?session=s1' + '&token=' + token)).status, 200);
    const viaHeader = await raw(port, 'GET', LIVE_PREFIX + '/state?session=s1', { [LIVE_TOKEN_HEADER]: token });
    assert.equal(viaHeader.status, 200);
    assert.equal(JSON.parse(viaHeader.text).ok, true);
    const panelRes = await fetch(base + '/panel?session=s1&token=' + token);
    assert.equal(panelRes.status, 200);
    assert.match(panelRes.headers.get('content-type'), /text\/html/);
    assert.equal((await fetch(base + '/frame?session=s1&token=' + token)).status, 200);
    assert.equal((await fetch(base + '/snaps?session=s1&token=' + token)).status, 200);
    // the snapshot URL the state hands the renderer already carries the token
    const snapUrl = hub.publicState('s1').snapshot.url;
    assert.ok(snapUrl.includes('token='), 'the snapshot URL the renderer is handed carries the token');
    assert.equal((await fetch(`http://127.0.0.1:${port}${snapUrl}`)).status, 200);
    const post = (p, body) => fetch(base + p + (p.includes('?') ? '&' : '?') + 'token=' + token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const take = await (await post('/control', { action: 'take', session: 's1' })).json();
    assert.equal(take.ok, true);
    const rel = await (await post('/control', { action: 'release', session: 's1', token: take.lease.token })).json();
    assert.equal(rel.lease.mode, 'view');
    assert.equal((await post('/prompt-answer', { id: 'nope', answer: 'done' })).status, 200, 'authenticated, answered by the broker');
    assert.equal((await fetch(base + '/nope?token=' + token)).status, 405, 'an unknown path is not a route (falls through to method_not_allowed)');
    void q;
  });
});

test('rework2 routes: foreign Origin and non-loopback Host are refused even with a valid token', async () => {
  const { hub } = makeHub({ liveViewEnabled: false });
  await withServer(hub, async (port) => {
    const token = hub.capabilityToken();
    const path = LIVE_PREFIX + '/state?session=s1&token=' + token;
    // control: no Origin, loopback Host -> 200
    assert.equal((await raw(port, 'GET', path, { host: `127.0.0.1:${port}` })).status, 200);
    // a foreign page's Origin
    let r = await raw(port, 'GET', path, { host: `127.0.0.1:${port}`, origin: 'http://evil.example' });
    assert.equal(r.status, 403);
    assert.equal(JSON.parse(r.text).error, 'origin_mismatch');
    r = await raw(port, 'POST', LIVE_PREFIX + '/control?token=' + token, { host: `127.0.0.1:${port}`, origin: 'http://evil.example', 'content-type': 'application/json' }, JSON.stringify({ action: 'take', session: 's1' }));
    assert.equal(r.status, 403);
    assert.equal(hub.leasePublic().mode, 'view', 'a cross-origin take is refused before the route runs');
    // same-origin Origin is fine
    r = await raw(port, 'GET', path, { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` });
    assert.equal(r.status, 200);
    // a non-loopback Host (DNS rebinding) is refused even with the token
    for (const host of ['evil.example', `127.0.0.1.evil.example:${port}`]) {
      r = await raw(port, 'GET', path, { host });
      assert.equal(r.status, 403, host);
      assert.equal(JSON.parse(r.text).error, 'host_not_loopback');
    }
    // the issuer is behind the same guard
    r = await raw(port, 'GET', LIVE_PREFIX + '/capability', { host: `127.0.0.1:${port}`, origin: 'http://evil.example' });
    assert.equal(r.status, 403);
    r = await raw(port, 'GET', LIVE_PREFIX + '/capability', { host: 'evil.example' });
    assert.equal(r.status, 403);
  });
});

/* ----------------------------------------------------------- scoped hold gate */

test('rework2 hold gate: only browser-lane calls are gated in index.js, never desktop or other tools', () => {
  const start = index.indexOf("ctx.on('tools/execute'");
  assert.ok(start > 0);
  const hook = index.slice(start, index.indexOf('}, { global: true });', start) + 20);
  const refusedCalls = index.split('liveHub.holdRefusal(').length - 1;
  assert.equal(refusedCalls, 1, 'holdRefusal is called from exactly one place');
  const gateAt = hook.indexOf('liveHub.holdRefusal(');
  const guardAt = hook.indexOf('if (browserCall) {');
  assert.ok(gateAt > 0 && guardAt > 0 && gateAt > guardAt, 'the refusal sits inside the browserCall guard');
  const block = hook.slice(guardAt, hook.indexOf('\n    }', guardAt));
  assert.ok(block.includes('liveHub.holdRefusal('));
  assert.equal(block.includes('desktopCall'), false, 'desktop tools are not gated');
  // the browserCall/desktopCall classification comes before the gate
  assert.ok(hook.indexOf('const browserCall = isComputerUseBrowserTool(toolName);') < guardAt);
  assert.ok(hook.includes("const desktopCall = /^mcp__arya_desktop__/.test(toolName);"));
  assert.ok(hook.includes('else if (desktopCall)'));
});

test('rework2 hold gate: the lease is released on done, skip, timeout and host close', async (t) => {
  // done
  {
    const { hub } = makeHub({ snapshotsEnabled: false });
    const call = hub.handleHelpCall({ name: HELP_TOOL_WIRE, callId: 'c-done', agent: { session: { id: 's1' } }, arguments: { reason: 'login', prompt: 'Sign in' } });
    const p = hub.publicState('s1').prompt;
    hub.takeControl('s1');
    assert.ok(hub.holdRefusal('s1').startsWith(HELD_BY_PERSON));
    assert.equal(hub.answerPrompt(p.id, 'done').ok, true);
    await call;
    assert.equal(hub.holdRefusal('s1'), null);
    assert.equal(hub.leasePublic().mode, 'view');
  }
  // skip / cancel
  {
    const { hub } = makeHub({ snapshotsEnabled: false });
    const call = hub.handleHelpCall({ name: HELP_TOOL_WIRE, callId: 'c-cancel', agent: { session: { id: 's1' } }, arguments: { reason: 'captcha', prompt: 'Tick it' } });
    hub.takeControl('s1');
    hub.answerPrompt(hub.publicState('s1').prompt.id, 'cancel');
    await call;
    assert.equal(hub.holdRefusal('s1'), null);
  }
  // timeout while in control
  {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { hub } = makeHub({ helpTimeoutSec: 30, userHoldTimeoutSec: 30, snapshotsEnabled: false });
    const call = hub.handleHelpCall({ name: HELP_TOOL_WIRE, callId: 'c-to', agent: { session: { id: 's1' } }, arguments: { reason: 'login', prompt: 'Sign in' } });
    hub.takeControl('s1');
    assert.ok(hub.holdRefusal('s1'));
    t.mock.timers.tick(30_000);
    const res = await call;
    assert.match(res.content[0].text, /^Timed out/);
    assert.equal(hub.holdRefusal('s1'), null);
    t.mock.timers.reset();
  }
  // host close (crash / quit): both an open prompt and a bare lease are let go
  {
    const { hub } = makeHub({ snapshotsEnabled: false });
    const call = hub.handleHelpCall({ name: HELP_TOOL_WIRE, callId: 'c-close', agent: { session: { id: 's1' } }, arguments: { reason: 'login', prompt: 'Sign in' } });
    hub.takeControl('s1');
    hub.close();
    await call;
    assert.equal(hub.holdRefusal('s1'), null);
    assert.equal(hub.leasePublic().mode, 'view');
  }
  {
    const { hub } = makeHub({ snapshotsEnabled: false });
    hub.takeControl('s2');
    assert.ok(hub.holdRefusal('s2'));
    hub.close();
    assert.equal(hub.holdRefusal('s2'), null);
  }
});

/* ---------------------------------------------------------------- never shown */

test('rework2 never-show: a canary password is in no audit line, index, state or model text', async () => {
  const CANARY = 'CanaryPass-93xQw';
  const { hub, dir } = makeHub();
  hub._test.setWs({ readyState: 1, send: () => {} });
  hub._test.setFrame({ seq: 1, data: pngish, meta: { deviceWidth: 800, deviceHeight: 500 }, at: Date.now() });
  const call = hub.handleHelpCall({ name: HELP_TOOL_WIRE, callId: 'call-canary', agent: { session: { id: 's1' } }, arguments: JSON.stringify({ reason: 'login', prompt: `Sign in — password=${CANARY}`, detail: `password=${CANARY}`, password: CANARY }) });
  await tick(); await tick();
  assert.equal(JSON.stringify(hub.publicState('s1')).includes(CANARY), false, 'state never carries the secret');
  assert.equal(hub.publicState('s1').prompt.title.includes(CANARY), false, 'title is redacted');
  // the person types the canary while in control: no single character is logged
  const lease = hub.takeControl('s1').lease;
  for (const ch of CANARY) {
    hub.forwardInput('s1', lease.token, { type: 'input_keyboard', eventType: 'keyDown', key: ch, text: ch });
    hub.forwardInput('s1', lease.token, { type: 'input_keyboard', eventType: 'keyUp', key: ch });
  }
  hub.forwardInput('s1', lease.token, { type: 'input_keyboard', eventType: 'keyDown', key: 'Enter' });
  hub.answerPrompt(hub.publicState('s1').prompt.id, 'done', `token=${CANARY}`);
  const res = await call;
  assert.equal(res.content[0].text.includes(CANARY), false, 'the model answer never carries the secret');
  assert.ok(existsSync(join(dir, 'live', 'audit.ndjson')));
  const audit = readFileSync(join(dir, 'live', 'audit.ndjson'), 'utf8');
  const idx = readFileSync(join(dir, 'live', 'index.json'), 'utf8');
  assert.equal(audit.includes(CANARY), false, 'audit has no canary');
  assert.equal(idx.includes(CANARY), false, 'index has no canary');
  for (const ch of new Set(CANARY)) assert.equal(audit.includes(`"key":"${ch}"`), false, 'no typed character in the audit: ' + ch);
  assert.ok(audit.includes('"keyClass":"char"'), 'typed keys are recorded as a class only');
  assert.ok(audit.includes('"key":"Enter"'), 'named keys are still recorded');
  assert.ok(/"type":"prompt\.call"[^\n]*"password":"\[redacted\]"/.test(audit), 'secret-named call arguments are audited as [redacted]');
});

test('rework2 never-show: redaction helpers cover secret shapes and the raw-args debug render is gone', () => {
  assert.equal(redactText('Sign in — password=hunter2 now', 200), 'Sign in — [redacted] now');
  assert.equal(redactText('code 4111 1111 1111 1111 / 4111111111111111', 200).includes('4111111111111111'), false);
  assert.equal(redactText('see https://example.com/login?token=abc123 now', 200), 'see https://example.com/login now');
  assert.equal(redactText('token=abc123', 200), '[redacted]');
  assert.equal(redactText('x'.repeat(400), 50).length, 50);
  const r = redactArgs({ password: 'hunter2', oneTimeCode: '123456', ref: 'e12', note: 'password=zzz' });
  assert.equal(r.password, '[redacted]');
  assert.equal(r.oneTimeCode, '[redacted]');
  assert.equal(r.ref, 'e12');
  assert.equal(r.note, '[redacted]');
  assert.equal(/args\?/.test(client), false, 'the raw tool-arguments debug render is gone from the chat client');
});

/* -------------------------------------------------------- counts, docs, copy */

test('rework2 counts: hostTools is split from vaultTools and every surface reads 82 browser + 4 vault = 86', () => {
  assert.ok(relay.includes('let addedVault = 0;') && relay.includes('let addedHost = 0;'));
  assert.ok(relay.includes('facts.vaultTools = vault ? addedVault : 0;'));
  assert.ok(relay.includes('facts.hostTools = addedHost;'));
  assert.equal(relay.split('addedVault++;').length - 1, 1, 'only the vault tools count as vault tools');
  assert.equal(relay.split('addedHost++;').length - 1, 2, 'both host-answered request tools count as browser tools');
  assert.ok(client.includes('const hostToolsOf = (info) =>'));
  assert.ok(client.includes('const toolWords = (engine, vault, host) =>'));
  assert.ok(client.includes('toolWords(tools, vaultToolsOf(info), hostToolsOf(info))'));
  assert.ok(client.includes('toolWords(browser.toolCount, vaultToolsOf(browser), hostToolsOf(browser))'));
  assert.ok(client.includes('toolWords(toolCountOf(profileNow), statusVaultTools, statusHostTools)'));
  assert.ok(docs.includes('82 browser + 4 vault = 86'));
  assert.ok(readme.includes('82 browser + 4 vault = 86'));
  assert.ok(readmeZh.includes('82 个浏览器 + 4 个保险库 = 86'));
  assert.equal(readme.includes('80 browser + 4 vault = 84'), false, 'README has no stale 84');
  assert.equal(readmeZh.includes('80 个浏览器 + 4 个保险库 = 84'), false, 'README.zh has no stale 84');
  assert.equal(readme.includes('= 84'), false, 'README has no stale 84 anywhere');
  assert.equal(readmeZh.includes('= 84'), false, 'README.zh has no stale 84 anywhere');
});

test('rework2 docs: the security guard, the text-only native cards and 3.1.0 are stated accurately', () => {
  for (const word of ['host_not_loopback', 'origin_mismatch', 'token_required', 'loopback_only', 'x-aryalive-token', 'GET /capability']) assert.ok(docs.includes(word), 'docs name ' + word);
  assert.equal(docs.includes('the approval detail / question surface shows it'), false, 'docs no longer overclaim a native approval picture');
  assert.ok(docs.includes('stay **text-only**'));
  assert.ok(docs.includes('The picture path is our own'));
  assert.ok(docs.includes('Rework #2 changes'));
  assert.ok(changelog.includes('Rework #2'));
  assert.ok(changelog.includes('82 browser + 4 vault = 86'));
  assert.ok(changelog.includes('(over 90 s)'), 'the stale 15 s claim is fixed');
  assert.ok(readme.includes('3.1.0 adds watch, take control, approve with a picture'));
  assert.ok(readmeZh.includes('3.1.0 新增实时观看'));
  assert.ok(readmeZh.includes('version-3.2.1-informational'), 'README.zh badge says 3.2.1');
});

test('rework2 copy: the needs-you card and the in-control state say what the UX review asked', () => {
  // panel
  assert.ok(panel.includes('Arya is paused — the page is yours'));
  assert.ok(panel.includes("'Hand back to Arya'"));
  // rework #6: the privacy line is one quiet 12.5 px line with a lock icon
  assert.ok(panel.includes('Arya never sees your password.'));
  assert.equal(panel.includes('You type any password or one-time code on the page'), false, 'the long bold privacy sentence is gone');
  assert.ok(panel.includes('When Arya asked'));
  // rework #6: one state pill; the duplicate inline pill/site row is gone
  assert.ok(panel.includes('id="pill"') && !panel.includes('id="ppill"') && !panel.includes('id="psite"'));
  assert.ok(panel.includes("if (controlled) {") && panel.includes("promptKind === 'approval' ? ''"), 'the countdown text is honest while in control');
  assert.ok(panel.includes('Hands back after '));
  assert.ok(panel.includes('async function handBack()'));
  assert.ok(panel.includes('Needs your approval'));
  // the panel passes the capability token on every call it makes
  assert.ok(panel.includes("const TOKEN = q.get('token') || '';"));
  assert.ok(panel.includes("fetch(withToken('/plugins/arya/live' + path)"));
  assert.ok(panel.includes("new EventSource(withToken('/plugins/arya/live/stream?session='"));
  // chat client
  // rework #2b: the open card is the compact panel alone - no duplicate outer pill / private header
  assert.equal(client.includes("'data-arya-help-pill'"), false, 'the outer duplicate pill is gone (the panel pill is the card)');
  assert.equal(client.includes("'data-arya-help-private'"), false, 'the outer duplicate private line is gone (the panel one is the card)');
  assert.ok(panel.includes("document.documentElement.classList.add('embedded')"), 'the panel knows when it is embedded in the chat card');
  assert.ok(panel.includes('.embedded .viewport { aspect-ratio: auto; height: 148px; }'), 'embedded: compact picture so the whole card fits one screen');
  assert.ok(panel.includes('.embedded.has-prompt .viewport { height: 200px; }'), 'rework #3: while a prompt is open the picture is a real 200 px band at 1280x819 (no 118 px strip)');
  assert.ok(panel.includes('.embedded.tall.has-prompt .viewport { height: 236px; }'), 'rework #3: the band is 236 px at 1440x980');
  assert.ok(panel.includes('.embedded.in-control .viewport { height: 342px; }'), 'rework #3: in control the frame shows the whole page');
  assert.ok(panel.includes('.embedded .prompt .pphead { display: none; }'), 'rework #3: the duplicate inline pill/site row is dropped in the chat card');
  assert.ok(panel.includes('.embedded.has-frame .prompt .snap, .embedded.has-frame .prompt #psnapcap { display: none; }'), 'rework #3: the second thumbnail is dropped while a live picture is shown');
  assert.equal(panel.includes('height: 118px'), false, 'rework #3: the 118 px strip is gone');
  assert.equal(panel.includes('max-height: 52px'), false, 'rework #3: the 52 px thumbnail cap is gone');
  assert.ok(panel.includes("document.documentElement.classList.toggle('has-prompt', hasPrompt)"), 'rework #2c: the panel toggles has-prompt with the open prompt');
  assert.ok(client.includes('Math.max(180, Math.min(maxHeight || 980, Math.round(hgt)))'), 'rework #2c: once the panel reports its height the frame uses it (no min-height blank area under the Agent working card)');
  assert.ok(client.includes('minHeight: 420, maxHeight: 1400'), 'the help card is sized by the panel content (420..1400)');
  assert.ok(client.includes("'data-arya-help-after'"));
  assert.ok(client.includes("'After you · '"));
  assert.equal(client.includes('outcomeLine !== resultText'), false, 'the settled row no longer prints agent-directed result text');
  assert.ok(client.includes('liveCapability()'));
  assert.ok(client.includes("LIVE + '/capability'"));
  assert.ok(client.includes("liveAuthed(LIVE + '/state', tok)"));
  assert.ok(client.includes("liveTok ? (liveAuthed(LIVE + '/panel', liveTok) + (sessionId ? '&session=' + encodeURIComponent(String(sessionId)) : '')) : 'about:blank'"));
});

test('rework2 hand-back: done takes an After you picture keyed by the call and /help-of answers the settled row', async () => {
  const { hub } = makeHub();
  hub._test.setFrame({ seq: 9, data: pngish, meta: { deviceWidth: 800, deviceHeight: 500 }, at: Date.now() });
  const call = hub.handleHelpCall({ name: HELP_TOOL_WIRE, callId: 'call_after', agent: { session: { id: 's1' } }, arguments: { reason: 'login', prompt: 'Sign in' } });
  await tick();
  hub.takeControl('s1');
  assert.equal(hub.answerPrompt(hub.publicState('s1').prompt.id, 'done', 'ok').ok, true);
  await call;
  const after = hub.snapForCall('call_after', 'after');
  assert.ok(after, 'the After you snapshot exists for the request call');
  assert.equal(after.kind, 'after');
  assert.equal(after.caption, 'After you');
  const st = hub.publicState('s1');
  assert.equal(st.help.callId, 'call_after');
  assert.ok(/^You had control|^Finished/.test(st.help.line), st.help.line);
  await withServer(hub, async (port) => {
    const base = `http://127.0.0.1:${port}${LIVE_PREFIX}`;
    const token = hub.capabilityToken();
    const j = await (await fetch(base + '/help-of?callId=call_after&token=' + token)).json();
    assert.equal(j.ok, true);
    assert.equal(j.help.callId, 'call_after');
    assert.ok(j.help.line.includes('Arya continued') || j.help.line.includes('Finished'));
    const none = await (await fetch(base + '/help-of?callId=call_other&token=' + token)).json();
    assert.equal(none.help, null);
  });
});

test('rework2 hand-back: an approval or a timeout leaves no After you picture and no approval is invented', async (t) => {
  const { hub } = makeHub();
  hub._test.setFrame({ seq: 10, data: pngish, meta: { deviceWidth: 800, deviceHeight: 500 }, at: Date.now() });
  const call = hub.handleApprovalCall({ name: APPROVAL_TOOL_WIRE, callId: 'call_appr2', agent: { session: { id: 's1' } }, arguments: JSON.stringify({ action: 'Click Submit', changes: 'The order is sent' }) });
  await tick();
  assert.equal(hub.answerPrompt(hub.publicState('s1').prompt.id, 'yes').ok, true);
  await call;
  assert.equal(hub.snapForCall('call_appr2', 'after'), null);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { hub: h2 } = makeHub({ helpTimeoutSec: 30 });
  const c2 = h2.handleHelpCall({ name: HELP_TOOL_WIRE, callId: 'call_t2', agent: { session: { id: 's1' } }, arguments: { reason: 'login', prompt: 'Sign in' } });
  t.mock.timers.tick(30_000);
  const r2 = await c2;
  assert.match(r2.content[0].text, /^Timed out/);
  assert.equal(h2.snapForCall('call_t2', 'after'), null);
  t.mock.timers.reset();
});
