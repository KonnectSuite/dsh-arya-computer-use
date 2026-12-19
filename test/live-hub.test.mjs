// Tests for the 3.1 live-view hub (mcp/live-hub.mjs): captions and redaction,
// input validation, the takeover lease and hold gate, the blocking
// request_user_help prompt (answers, silence is never a yes), snapshots and
// their ring buffer, and the loopback routes it serves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createLiveHub, scrubCaption, isSecretKey, redactArgs, validateInputEvent, normalizeReason,
  holdMessage, LIVE_PREFIX, HELP_TOOL_WIRE, HELP_TOOL_DEFINITION, HELD_BY_PERSON,
  MIN_HELP_TIMEOUT_SEC, MAX_HELP_TIMEOUT_SEC, MAX_SNAPSHOTS_PER_SESSION, helpOutcomeLine,
} from '../mcp/live-hub.mjs';
import { normalizeSettings, DEFAULT_SETTINGS } from '../mcp/settings.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'arya-live-'));

function makeHub(settings = {}, extra = {}) {
  const dir = tmp();
  const hub = createLiveHub({
    controlDir: dir,
    getSettings: () => ({ ...DEFAULT_SETTINGS, ...settings }),
    cli: () => ({ ok: false, json: null }),
    ...extra,
  });
  return { hub, dir };
}

const pngish = Buffer.from('RIFF....WEBPfakeimagebytes'.repeat(4)).toString('base64');

/* ------------------------------------------------------------ pure helpers */

test('scrubCaption drops query strings, fragments and secret-looking values', () => {
  assert.equal(scrubCaption('https://example.com/signin?code=123456&next=/x#frag'), 'https://example.com/signin');
  assert.equal(scrubCaption('password=hunter2 on the page'), '[redacted] on the page');
  assert.equal(scrubCaption('4111 1111 1111 1111 / 4111111111111111'), '4111 1111 1111 1111 / [redacted]');
  assert.equal(scrubCaption('a\nb\tc'), 'a b c');
  assert.ok(scrubCaption('x'.repeat(400)).length <= 160);
});

test('secret argument names are redacted, everything else is kept', () => {
  for (const key of ['password', 'passwd', 'passcode', 'secret', 'token', 'otp', 'oneTimeCode', 'verificationCode', 'cvv', 'card', 'apiKey', 'pin']) assert.equal(isSecretKey(key), true, key);
  for (const key of ['ref', 'selector', 'url', 'text', 'value']) assert.equal(isSecretKey(key), false, key);
  const out = redactArgs({ ref: 'e12', password: 'hunter2', url: 'https://x.test/a?token=zzz' });
  assert.equal(out.password, '[redacted]');
  assert.equal(out.url, 'https://x.test/a');
});

test('normalizeReason maps unknown reasons to other', () => {
  assert.equal(normalizeReason('LOGIN'), 'login');
  assert.equal(normalizeReason('captcha'), 'captcha');
  assert.equal(normalizeReason('anything'), 'other');
  assert.equal(normalizeReason(undefined), 'other');
});

/* ---------------------------------------------------------- input validation */

test('validateInputEvent accepts real mouse and keyboard messages and clamps them', () => {
  let v = validateInputEvent({ type: 'input_mouse', eventType: 'mousePressed', x: 10.5, y: 20, button: 'left', clickCount: 2 }, { w: 1280, h: 720 });
  assert.deepEqual(v.event, { type: 'input_mouse', eventType: 'mousePressed', x: 10.5, y: 20, button: 'left', clickCount: 2 });
  v = validateInputEvent({ type: 'input_mouse', eventType: 'mouseMoved', x: 5, y: 6 });
  assert.equal(v.event.eventType, 'mouseMoved');
  v = validateInputEvent({ type: 'input_mouse', eventType: 'mouseWheel', x: 5, y: 6, deltaX: 0, deltaY: -120 }, { w: 800, h: 600 });
  assert.equal(v.event.deltaY, -120);
  v = validateInputEvent({ type: 'input_keyboard', eventType: 'keyDown', key: 'a', text: 'a', modifiers: 2 });
  assert.deepEqual(v.event, { type: 'input_keyboard', eventType: 'keyDown', key: 'a', text: 'a', modifiers: 2 });
  v = validateInputEvent({ type: 'input_keyboard', eventType: 'keyUp', key: 'Enter' });
  assert.equal(v.event.key, 'Enter');
});

test('validateInputEvent refuses bad coordinates, bad types and anything executable', () => {
  assert.equal(validateInputEvent({ type: 'input_mouse', eventType: 'mouseMoved', x: 99999, y: 1 }, { w: 100, h: 100 }).error, 'bad_coordinates');
  assert.equal(validateInputEvent({ type: 'input_mouse', eventType: 'mouseMoved', x: -1, y: 1 }).error, 'bad_coordinates');
  assert.equal(validateInputEvent({ type: 'input_mouse', eventType: 'pwn' }).error, 'bad_mouse_event');
  assert.equal(validateInputEvent({ type: 'input_keyboard', eventType: 'keyDown', key: '' }).error, 'bad_key');
  assert.equal(validateInputEvent({ type: 'eval', script: 'document.cookie' }).error, 'unsupported_event_type');
  assert.equal(validateInputEvent({ type: 'input_touch', touchPoints: [] }).error, 'unsupported_event_type');
  assert.equal(validateInputEvent(null).error, 'not_an_object');
});

/* --------------------------------------------------------- lease / hold gate */

test('taking control holds every computer-use call with COMPUTER_USE_HELD_BY_PERSON until released', () => {
  const { hub } = makeHub({ userHoldTimeoutSec: 300 });
  assert.equal(hub.holdRefusal('s1'), null);
  const take = hub.takeControl('s1');
  assert.equal(take.ok, true);
  assert.equal(take.lease.mode, 'user');
  assert.ok(take.lease.token.length >= 16);
  const refused = hub.holdRefusal('s1');
  assert.ok(refused.startsWith(HELD_BY_PERSON), refused);
  assert.match(refused, /person has taken control/);
  // Another conversation is held too, while the person is in control.
  assert.ok(hub.holdRefusal('s2').startsWith(HELD_BY_PERSON));
  // A second conversation cannot steal the lease.
  assert.equal(hub.takeControl('s2').ok, false);
  assert.equal(hub.takeControl('s2').error, 'other_session_in_control');
  // Release with a wrong token does nothing; the right token releases.
  assert.equal(hub.releaseLease('s1', 'wrong').ok, false);
  assert.ok(hub.holdRefusal('s1'));
  assert.equal(hub.releaseLease('s1', take.lease.token).ok, true);
  assert.equal(hub.holdRefusal('s1'), null);
  assert.equal(hub.leasePublic().mode, 'view');
});

test('the lease expires by itself (idle hand-back) and the gate opens again', () => {
  let clock = 1_000_000;
  const { hub } = makeHub({ userHoldTimeoutSec: 300 }, { now: () => clock });
  assert.equal(hub.takeControl('s1').ok, true);
  clock += 299_000;
  assert.ok(hub.holdRefusal('s1'));
  clock += 2_000;
  assert.equal(hub.holdRefusal('s1'), null);
  assert.equal(hub.leasePublic().mode, 'view');
});

test('holdMessage names the held person for every session', () => {
  const lease = { sessionId: 's1' };
  assert.match(holdMessage('s1', lease), /^COMPUTER_USE_HELD_BY_PERSON/);
  assert.match(holdMessage('s9', lease), /^COMPUTER_USE_HELD_BY_PERSON/);
  assert.equal(holdMessage('s1', null), null);
});

/* ---------------------------------------------------------------- input gate */

test('input is accepted only from the session and token that hold the lease', () => {
  const { hub } = makeHub();
  const sent = [];
  hub._test.setWs({ readyState: 1, send: (text) => sent.push(JSON.parse(text)) });
  hub._test.setFrame({ seq: 1, data: pngish, meta: { deviceWidth: 1280, deviceHeight: 720 }, at: Date.now() });
  assert.equal(hub.forwardInput('s1', 'x', { type: 'input_mouse', eventType: 'mouseMoved', x: 1, y: 1 }).error, 'not_in_control');
  const token = hub.takeControl('s1').lease.token;
  assert.equal(hub.forwardInput('s1', 'bad-token', { type: 'input_mouse', eventType: 'mouseMoved', x: 1, y: 1 }).error, 'bad_token');
  assert.equal(hub.forwardInput('s2', token, { type: 'input_mouse', eventType: 'mouseMoved', x: 1, y: 1 }).error, 'not_yours');
  assert.equal(hub.forwardInput('s1', token, { type: 'input_mouse', eventType: 'mousePressed', x: 60, y: 40, button: 'left', clickCount: 1 }).ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].eventType, 'mousePressed');
  assert.equal(hub.forwardInput('s1', token, { type: 'eval' }).error, 'unsupported_event_type');
  assert.equal(sent.length, 1, 'a refused event is never forwarded');
});

test('input is rate limited', () => {
  const { hub } = makeHub();
  hub._test.setWs({ readyState: 1, send: () => {} });
  const token = hub.takeControl('s1').lease.token;
  let last = null;
  for (let i = 0; i < 130; i++) last = hub.forwardInput('s1', token, { type: 'input_mouse', eventType: 'mouseMoved', x: 1, y: 1 });
  assert.equal(last.error, 'rate_limited');
});

/* ---------------------------------------------------- request_user_help */

test('request_user_help shows a card, and I am done answers the model with Finished and a fresh-snapshot instruction', async () => {
  const { hub } = makeHub({ snapshotsEnabled: false });
  const call = hub.handleHelpCall({ name: HELP_TOOL_WIRE, agent: { session: { id: 's1' } }, arguments: JSON.stringify({ reason: 'login', prompt: 'Sign in to the portal' }) });
  const pending = hub.publicState('s1').prompt;
  assert.equal(pending.reason, 'login');
  assert.equal(pending.title, 'Sign in to the portal');
  assert.equal(pending.kind, 'request_user_help');
  // Taking control while the prompt is open is recorded.
  const take = hub.takeControl('s1');
  assert.equal(take.ok, true);
  assert.equal(hub.answerPrompt(pending.id, 'done', 'Signed in already').ok, true);
  const result = await call;
  assert.equal(result.isError, false);
  const text = result.content[0].text;
  assert.match(text, /^Finished: the person completed "Sign in to the portal"/);
  assert.match(text, /their note: Signed in already/);
  assert.match(text, /agent_browser_snapshot/);
  assert.match(text, /verify the result/);
  assert.equal(hub.publicState('s1').prompt, null);
  // The lease was handed back when the person said they were done.
  assert.equal(hub.leasePublic().mode, 'view');
});

test('Skip/Cancel ends the request without a yes', async () => {
  const { hub } = makeHub({ snapshotsEnabled: false });
  const call = hub.handleHelpCall({ name: HELP_TOOL_WIRE, session: { id: 's1' }, arguments: { reason: 'captcha', prompt: 'Tick the box' } });
  const id = hub.publicState('s1').prompt.id;
  assert.equal(hub.answerPrompt(id, 'cancel').ok, true);
  const result = await call;
  assert.match(result.content[0].text, /^Cancelled: the person declined/);
  assert.doesNotMatch(result.content[0].text, /Finished/);
});

test('a timeout is never a yes, and only a real answer resolves a prompt', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { hub } = makeHub({ helpTimeoutSec: 180, snapshotsEnabled: false });
  const call = hub.handleHelpCall({ name: HELP_TOOL_WIRE, agent: { session: { id: 's1' } }, arguments: { reason: 'approval', prompt: 'Send the message?' } });
  const id = hub.publicState('s1').prompt.id;
  for (const bad of ['approve', 'yes', 'timeout', 'done ', '', undefined]) {
    assert.equal(hub.answerPrompt(id, bad).ok, false, String(bad));
  }
  assert.ok(hub.publicState('s1').prompt, 'a refused answer leaves the prompt open');
  t.mock.timers.tick(180 * 1000);
  const result = await call;
  assert.match(result.content[0].text, /^Timed out waiting for the person/);
  assert.match(result.content[0].text, /nothing was approved/);
  assert.doesNotMatch(result.content[0].text, /Finished|approved\b(?! —)/);
  assert.equal(hub.publicState('s1').prompt, null);
});

test('taking control keeps the help request open while the person works; when they stop it times out again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = 1_000_000;
  const { hub } = makeHub({ helpTimeoutSec: 30, userHoldTimeoutSec: 60, snapshotsEnabled: false }, { now: () => clock });
  const call = hub.handleHelpCall({ name: HELP_TOOL_WIRE, agent: { session: { id: 's1' } }, arguments: { reason: 'login', prompt: 'Sign in' } });
  const id = hub.publicState('s1').prompt.id;
  clock += 20_000;
  const take = hub.takeControl('s1');
  assert.equal(take.ok, true);
  const extended = hub.publicState('s1').prompt.expiresAt;
  assert.ok(extended >= clock + 60_000, 'taking control pushed the deadline out by the hold timeout');
  t.mock.timers.tick(30_000);
  assert.ok(hub.publicState('s1').prompt, 'the original 30 s deadline no longer ends a request in the person hands');
  // each input while in control pushes it out again
  hub._test.setWs({ readyState: 1, send: () => {} });
  hub._test.setFrame({ seq: 1, data: pngish, meta: { deviceWidth: 100, deviceHeight: 80 }, at: Date.now() });
  clock += 50_000;
  assert.equal(hub.forwardInput('s1', take.lease.token, { type: 'input_mouse', eventType: 'mouseMoved', x: 5, y: 5 }).ok, true);
  assert.ok(hub.publicState('s1').prompt.expiresAt > extended);
  t.mock.timers.tick(59_999);
  assert.ok(hub.publicState('s1').prompt);
  t.mock.timers.tick(2);
  const result = await call;
  assert.match(result.content[0].text, /^Timed out waiting for the person/);
  assert.equal(hub.publicState('s1').prompt, null);
  assert.equal(hub.answerPrompt(id, 'done').ok, false);
});

test('help timeout is clamped to 30..240 s and a second prompt never overlaps the first', async () => {
  const { hub } = makeHub({ snapshotsEnabled: false });
  assert.equal(MIN_HELP_TIMEOUT_SEC, 30);
  assert.equal(MAX_HELP_TIMEOUT_SEC, 240);
  const first = hub.handleHelpCall({ name: HELP_TOOL_WIRE, agent: { session: { id: 's1' } }, arguments: { reason: 'login', prompt: 'One', timeoutSeconds: 9999 } });
  const p1 = hub.publicState('s1').prompt;
  assert.ok(p1.expiresAt - p1.createdAt <= MAX_HELP_TIMEOUT_SEC * 1000);
  const second = hub.handleHelpCall({ name: HELP_TOOL_WIRE, agent: { session: { id: 's1' } }, arguments: { reason: 'login', prompt: 'Two' } });
  const secondResult = await second;
  assert.equal(secondResult.content[0].text, 'Cancelled: the person declined or closed the request "Two". Do not repeat it; ask again only if still needed.');
  assert.equal(hub.publicState('s1').prompt.id, p1.id);
  hub.answerPrompt(p1.id, 'cancel');
  await first;
});

test('the help tool definition is a valid, non-destructive MCP tool', () => {
  assert.equal(HELP_TOOL_DEFINITION.name, 'agent_browser_request_user_help');
  assert.equal(HELP_TOOL_DEFINITION.annotations.readOnlyHint, true);
  assert.deepEqual(HELP_TOOL_DEFINITION.inputSchema.required, ['reason', 'prompt']);
  assert.ok(HELP_TOOL_DEFINITION.inputSchema.properties.reason.enum.includes('login'));
  assert.match(HELP_TOOL_DEFINITION.description, /never a password/);
});

/* ---------------------------------------------------------------- snapshots */

test('snapshots are off when snapshotsEnabled or pixelTools is off, and when screenshots are off nothing is captured', () => {
  const off = makeHub({ snapshotsEnabled: false }).hub;
  assert.equal(off.captureSnapshot('manual'), null);
  const noPixels = makeHub({ pixelTools: false }).hub;
  assert.equal(noPixels.captureSnapshot('manual'), null);
  assert.equal(noPixels.publicState().capabilities.snapshots, false);
});

test('a fresh frame is snapshotted as jpeg, served by id, and indexed locally only', () => {
  const { hub, dir } = makeHub();
  hub._test.setFrame({ seq: 7, data: pngish, meta: { deviceWidth: 1264, deviceHeight: 625 }, at: Date.now() });
  const rec = hub.captureSnapshot('step', { sessionId: 's1', callId: 'call-1', caption: 'Example — https://x.test/a?secret=1' });
  assert.ok(rec);
  assert.equal(rec.mime, 'image/jpeg');
  assert.ok(existsSync(rec.file));
  assert.ok(rec.file.startsWith(dir), 'snapshot files live under the plugin control dir');
  assert.equal(rec.caption, 'Example — https://x.test/a');
  const pub = hub.publicState('s1').snapshot;
  assert.equal(pub.id, rec.id);
  assert.equal(pub.url, `${LIVE_PREFIX}/snap/${rec.id}?token=${hub.capabilityToken()}`);
  assert.equal(JSON.stringify(pub).includes('secret=1'), false);
  assert.ok(existsSync(join(dir, 'live', 'index.json')));
  assert.equal(readFileSync(join(dir, 'live', 'index.json'), 'utf8').includes(rec.id), true, 'the index records the snapshot');
});

test('the per-session ring buffer keeps the newest snapshots only', () => {
  const { hub } = makeHub();
  hub._test.setFrame({ seq: 1, data: pngish, meta: { deviceWidth: 10, deviceHeight: 10 }, at: Date.now() });
  const ids = [];
  for (let i = 0; i < MAX_SNAPSHOTS_PER_SESSION + 3; i++) ids.push(hub.captureSnapshot('step', { sessionId: 's1' }).id);
  const left = hub.publicState('s1').snapshots.map((s) => s.id);
  assert.equal(left.length, 6, 'publicState lists at most the last 6');
  for (const id of ids.slice(0, 3)) assert.equal(hub.getSnapshot(id), null, 'oldest are gone');
  for (const id of ids.slice(-3)) assert.ok(hub.getSnapshot(id), 'newest are kept');
});

/* ------------------------------------------------------------------- routes */

async function withServer(hub, run) {
  const server = http.createServer((req, res) => hub.handleRequest(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try { return await run(port); } finally { await new Promise((resolve) => server.close(resolve)); }
}

test('routes: state, control, input, prompt-answer and snapshot over loopback HTTP', async () => {
  const { hub } = makeHub({ liveViewEnabled: false });
  hub._test.setWs({ readyState: 1, send: () => {} });
  hub._test.setFrame({ seq: 3, data: pngish, meta: { deviceWidth: 100, deviceHeight: 80 }, at: Date.now() });
  await withServer(hub, async (port) => {
    const base = `http://127.0.0.1:${port}${LIVE_PREFIX}`;
    const cap = (await (await fetch(base + '/capability')).json()).token;
    assert.ok(cap && cap.length >= 32, 'the same-origin renderer reads the app-session capability token');
    let r = await fetch(base + '/state?session=s1&token=' + cap);
    let j = await r.json();
    assert.equal(j.ok, true);
    assert.equal(j.lease.mode, 'view');

    r = await fetch(base + '/control?token=' + cap, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'take', session: 's1' }) });
    j = await r.json();
    assert.equal(j.ok, true);
    const token = j.lease.token;
    assert.equal(j.lease.mode, 'user');

    r = await fetch(base + '/input?token=' + cap, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: 's1', token, event: { type: 'input_mouse', eventType: 'mouseMoved', x: 5, y: 5 } }) });
    assert.deepEqual(await r.json(), { ok: true });
    r = await fetch(base + '/input?token=' + cap, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: 's1', token: 'nope', event: { type: 'input_mouse', eventType: 'mouseMoved', x: 5, y: 5 } }) });
    assert.equal((await r.json()).error, 'bad_token');

    r = await fetch(base + '/snapshot?token=' + cap, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: 's1' }) });
    j = await r.json();
    assert.equal(j.ok, true);
    const snapUrl = j.snapshot.url;
    r = await fetch(`http://127.0.0.1:${port}${snapUrl}`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/jpeg');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const bytes = Buffer.from(await r.arrayBuffer());
    assert.deepEqual(bytes, Buffer.from(pngish, 'base64'));

    r = await fetch(base + '/control?token=' + cap, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'release', session: 's1', token }) });
    assert.equal((await r.json()).lease.mode, 'view');

    r = await fetch('http://127.0.0.1:' + port + '/plugins/arya/other');
    assert.equal(r.status, 404);
    r = await fetch(base + '/snap/does-not-exist?token=' + cap);
    assert.equal(r.status, 404);
  });
});

test('routes: the SSE stream sends hello + snapshot metadata without starting capture when live view is off', async () => {
  const { hub } = makeHub({ liveViewEnabled: false });
  await withServer(hub, async (port) => {
    const cap = (await (await fetch(`http://127.0.0.1:${port}${LIVE_PREFIX}/capability`)).json()).token;
    const body = await new Promise((resolve, reject) => {
      const req = http.get(`http://127.0.0.1:${port}${LIVE_PREFIX}/stream?session=s1&token=${cap}`, (res) => {
        assert.equal(res.statusCode, 200);
        assert.match(res.headers['content-type'], /text\/event-stream/);
        let text = '';
        res.on('data', (chunk) => { text += chunk.toString('utf8'); if (text.includes('event: hello') && text.includes('event: state') === false) { req.destroy(); resolve(text); } });
      });
      req.on('error', (error) => { if (error.code !== 'ECONNRESET') reject(error); });
      setTimeout(() => resolve('TIMEOUT'), 3000);
    });
    if (body === 'TIMEOUT') assert.fail('no SSE hello arrived');
    assert.match(body, /event: hello/);
    const data = JSON.parse(body.split('event: hello\ndata: ')[1].split('\n')[0]);
    assert.equal(data.ok, true);
    assert.equal(data.live.enabled, false);
    assert.equal(hub.state.stream.wanted, false, 'live view off: viewing never starts the stream');
  });
});

/* --------------------------------------------------------------- settings */

test('settings: 3.1 defaults and bounds', () => {
  for (const key of ['liveViewEnabled', 'snapshotsEnabled', 'snapshotAfterSteps']) assert.equal(DEFAULT_SETTINGS[key], true, key);
  assert.equal(DEFAULT_SETTINGS.userHoldTimeoutSec, 300);
  assert.equal(DEFAULT_SETTINGS.helpTimeoutSec, 180);
  const s = normalizeSettings({ userHoldTimeoutSec: 60, helpTimeoutSec: 120 });
  assert.equal(s.userHoldTimeoutSec, 60);
  assert.throws(() => normalizeSettings({ userHoldTimeoutSec: 5 }), /userHoldTimeoutSec must be an integer/);
  assert.throws(() => normalizeSettings({ helpTimeoutSec: 999 }), /helpTimeoutSec must be an integer/);
  assert.throws(() => normalizeSettings({ liveViewEnabled: 'yes' }), /must be boolean/);
});

test('stream start is refused while live view is off', () => {
  const { hub } = makeHub({ liveViewEnabled: false });
  assert.equal(hub.startStream(), false);
  assert.equal(hub.state.stream.lastError, 'live_view_off');
  assert.equal(hub.publicState().live.enabled, false);
});

void rmSync;

/* ------------------------------------------------- 3.1 rework: input, desktop, pictures */

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

test('rework: forwarded input is bounded by the frame it shows, not by a lagging stream viewport', () => {
  const { hub } = makeHub();
  const sent = [];
  hub._test.setWs({ readyState: 1, send: (text) => sent.push(JSON.parse(text)) });
  hub._test.setFrame({ seq: 1, data: pngish, meta: { deviceWidth: 1264, deviceHeight: 625 }, at: Date.now() });
  hub.state.stream.viewport = { w: 1280, h: 720 }; // a viewport that disagrees with the picture
  const lease = hub.takeControl('s1').lease;
  const ok = hub.forwardInput('s1', lease.token, { type: 'input_mouse', eventType: 'mousePressed', x: 1264, y: 625, button: 'left', clickCount: 1 });
  assert.equal(ok.ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].x, 1264);
  const bad = hub.forwardInput('s1', lease.token, { type: 'input_mouse', eventType: 'mousePressed', x: 1265, y: 10 });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'bad_coordinates');
  // non-move input leaves an audit line (press, then a key)
  hub.forwardInput('s1', lease.token, { type: 'input_keyboard', eventType: 'keyDown', key: 'a', text: 'a' });
  const audit = readFileSync(join(hub.dirs.liveDir, 'audit.ndjson'), 'utf8');
  assert.ok(/\"type\":\"input\"[^\n]*\"eventType\":\"mousePressed\"[^\n]*\"x\":1264/.test(audit));
  // rework #2: a typed character is never written to the audit log - only its class; named keys are kept.
  assert.equal(/\"key\":\"a\"/.test(audit), false, 'no typed character in the audit log');
  assert.ok(/\"eventType\":\"keyDown\"[^\n]*\"keyClass\":\"char\"/.test(audit));
  hub.forwardInput('s1', lease.token, { type: 'input_keyboard', eventType: 'keyDown', key: 'Enter' });
  const audit2 = readFileSync(join(hub.dirs.liveDir, 'audit.ndjson'), 'utf8');
  assert.ok(/\"eventType\":\"keyDown\"[^\n]*\"key\":\"Enter\"/.test(audit2), 'named keys are still audited');
  hub.releaseLease('s1', lease.token);
});

test('rework: a failed browser step still leaves an error picture for its call', () => {
  const { hub } = makeHub();
  hub._test.setFrame({ seq: 2, data: pngish, meta: { deviceWidth: 1264, deviceHeight: 625 }, at: Date.now() });
  hub.afterBrowserStep({ name: 'mcp__arya_browser__agent_browser_click', callId: 'call_err', agent: { session: { id: 's1' } } }, { isError: true });
  const rec = hub.snapForCall('call_err');
  assert.ok(rec, 'error snapshot exists');
  assert.equal(rec.kind, 'error');
  assert.equal(rec.callId, 'call_err');
});

test('rework: desktop steps get a desktop snapshot tied to the call (snapshot only)', () => {
  const writes = [];
  const { hub } = makeHub({}, { desktopCapture: (file) => { writes.push(file); writeFileSync(file, Buffer.from('fakepn' + 'x'.repeat(200))); return true; } });
  hub.afterDesktopStep({ name: 'mcp__arya_desktop__desktop_click', callId: 'call_d1', agent: { session: { id: 's1' } } }, { isError: false });
  let rec = hub.snapForCall('call_d1', 'desktop');
  assert.ok(rec);
  assert.equal(rec.kind, 'desktop-step');
  assert.equal(rec.source, 'desktop');
  assert.equal(rec.mime, 'image/png');
  assert.equal(writes.length, 1);
  hub.afterDesktopStep({ name: 'mcp__arya_desktop__desktop_click', callId: 'call_d2' }, { isError: true });
  rec = hub.snapForCall('call_d2', 'desktop');
  assert.equal(rec.kind, 'desktop-error');
  const st = hub.publicState('s1');
  assert.equal(st.capabilities.desktopSnapshots, true);
  assert.equal(st.capabilities.desktopTakeover, false);
  assert.ok(st.snapshots.some((x) => x.callId === 'call_d1'));
});

test('rework: an approval for a desktop tool shows the desktop; a browser approval shows the page; both keyed by callId', async () => {
  const { hub } = makeHub({}, { desktopCapture: (file) => { writeFileSync(file, Buffer.from('fakepn' + 'x'.repeat(200))); return true; } });
  hub._test.setFrame({ seq: 3, data: pngish, meta: { deviceWidth: 1264, deviceHeight: 625 }, at: Date.now() });
  hub.noteApproval({ callId: 'call_ad', toolName: 'mcp__arya_desktop__desktop_click', agent: { session: { id: 's1' } } }, true);
  await tick();
  assert.equal(hub.state.approval.desktop, true);
  let rec = hub.snapForCall('call_ad');
  assert.ok(rec);
  assert.equal(rec.kind, 'desktop-approval');
  assert.equal(hub.state.approval.snapId, rec.id);
  assert.ok(hub.publicState('s1').approval.snapUrl.includes(rec.id));
  hub.noteApproval({ callId: 'call_ad', toolName: 'mcp__arya_desktop__desktop_click' }, false);
  assert.equal(hub.state.approval, null);
  hub.noteApproval({ callId: 'call_ab', toolName: 'mcp__arya_browser__agent_browser_click', agent: { session: { id: 's1' } } }, true);
  await tick();
  rec = hub.snapForCall('call_ab');
  assert.ok(rec);
  assert.equal(rec.kind, 'approval');
  assert.equal(rec.callId, 'call_ab');
  hub.noteApproval({ callId: 'call_ab' }, false);
});

test('rework: a question keeps the tool call id from wait.callId and its snapshot is served by call', async () => {
  const { hub } = makeHub();
  hub._test.setFrame({ seq: 4, data: pngish, meta: { deviceWidth: 1264, deviceHeight: 625 }, at: Date.now() });
  hub.noteQuestion({ agent: { session: { id: 's1' } }, wait: { callId: 'call_q1' }, questions: [{ id: 'approve', question: 'Send it?', options: [{ label: 'Yes — do it' }, { label: 'No — cancel' }] }] }, true);
  await tick();
  assert.equal(hub.state.question.callId, 'call_q1');
  const rec = hub.snapForCall('call_q1', 'ask_user_question');
  assert.ok(rec);
  const q = hub.publicState('s1').question;
  assert.equal(q.callId, 'call_q1');
  assert.ok(q.snapUrl && q.snapUrl.startsWith(`${LIVE_PREFIX}/snap/${rec.id}?token=`));
  hub.noteQuestion({}, false);
  assert.equal(hub.publicState('s1').question, null);
});

test('rework: the help outcome line says who had control and that Arya continued', () => {
  assert.equal(helpOutcomeLine({ answer: 'done', controlledMs: 270251 }), 'You had control · 5 min · then Arya continued');
  assert.equal(helpOutcomeLine({ answer: 'done', controlledMs: 0 }), 'Finished — Arya continued');
  assert.equal(helpOutcomeLine({ answer: 'cancel', controlledMs: 0 }), 'Skipped — nothing was approved');
  assert.equal(helpOutcomeLine({ answer: 'timeout', controlledMs: 0 }), 'Timed out — nothing was approved');
  assert.equal(helpOutcomeLine(null), '');
});

test('rework: a settled request is kept in state.help with its outcome line', async () => {
  const { hub } = makeHub({ helpTimeoutSec: 30 });
  const p = hub.raiseHelp({ sessionId: 's1', reason: 'login', title: 'Sign in please' });
  const ans = hub.answerPrompt(hub.state.prompt.id, 'done', 'ok');
  assert.equal(ans.ok, true);
  await p;
  const st = hub.publicState('s1');
  assert.equal(st.help.answer, 'done');
  assert.equal(st.help.line, 'Finished — Arya continued');
});

test('rework: GET /snap-of returns the picture for a call id and null for an unknown call', async () => {
  const { hub } = makeHub();
  hub._test.setFrame({ seq: 5, data: pngish, meta: { deviceWidth: 400, deviceHeight: 300 }, at: Date.now() });
  hub.noteQuestion({ wait: { callId: 'call_q2' }, agent: { session: { id: 's1' } } }, true);
  await tick();
  const server = http.createServer((req, res) => hub.handleRequest(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const cap = (await (await fetch(`http://127.0.0.1:${port}${LIVE_PREFIX}/capability`)).json()).token;
    const a = await fetch(`http://127.0.0.1:${port}${LIVE_PREFIX}/snap-of?callId=call_q2&token=${cap}`).then((r) => r.json());
    assert.equal(a.ok, true);
    assert.equal(a.snapshot.callId, 'call_q2');
    assert.equal(a.snapshot.kind, 'ask_user_question');
    const b = await fetch(`http://127.0.0.1:${port}${LIVE_PREFIX}/snap-of?callId=call_nope&token=${cap}`).then((r) => r.json());
    assert.equal(b.ok, true);
    assert.equal(b.snapshot, null);
    const img = await fetch(`http://127.0.0.1:${port}${a.snapshot.url}`);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/jpeg');
  } finally { await new Promise((resolve) => server.close(resolve)); }
});
