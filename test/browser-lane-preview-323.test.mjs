// 3.2.3 — the browser preview follows the lane and conversation that actually browse.
//
// Root cause this file guards against: the live hub's stream/CLI always targeted
// the one fixed default lane (settings.browserSession), while real-site work runs
// in a named lane (agent_browser_* `session`, or the lane vault_fill names in its
// answer). Localhost benchmarks used the default lane, so they worked; Outlook and
// other saved sign-ins used login-v-… lanes and the card kept showing the old
// default-lane picture, also carried into a new conversation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createLiveHub, LIVE_PREFIX, HELP_TOOL_DEFINITION, APPROVAL_TOOL_DEFINITION, APPROVAL_TOOL_WIRE, BLANK_RECOVER_SETTLE_MS } from '../mcp/live-hub.mjs';
import { DEFAULT_SETTINGS } from '../mcp/settings.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pngish = Buffer.from('RIFF....WEBPfakeimagebytes'.repeat(4)).toString('base64');
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

class FakeWS {
  constructor(url) { this.url = url; this.readyState = 1; this.sent = []; this.closed = false; FakeWS.last = this; }
  send(data) { this.sent.push(String(data)); }
  close() { this.closed = true; this.readyState = 3; try { this.onclose?.(); } catch { /* none */ } }
}

function makeLab(settings = {}, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'arya-lane-'));
  const calls = [];
  const cli = (args, timeoutMs, lane) => {
    calls.push({ args: [...args], lane: lane === undefined ? '<undefined>' : lane });
    if (args[0] === 'stream' && args[1] === 'enable') return { ok: true, json: { data: { port: 4567 + calls.length } } };
    if (args[0] === 'eval') return { ok: true, json: { data: { result: 0 } } };
    if (args[0] === 'screenshot') return { ok: false, json: null };
    return { ok: true, json: { data: {} } };
  };
  const prevWS = globalThis.WebSocket;
  globalThis.WebSocket = FakeWS;
  const hub = createLiveHub({ controlDir: dir, getSettings: () => ({ ...DEFAULT_SETTINGS, ...settings }), cli, ...extra });
  const done = () => { globalThis.WebSocket = prevWS; try { hub.close(); } catch { /* closed */ } try { rmSync(dir, { recursive: true, force: true }); } catch { /* none */ } };
  return { hub, calls, dir, done, cli };
}
const execOf = (name, args, sessionId, callId = 'call-' + name) => ({ name, arguments: JSON.stringify(args ?? {}), session: { id: sessionId }, callId });
const browserTool = (short, args = {}) => `mcp__arya_browser__agent_browser_${short}`;
const frameMsg = (seq, data = pngish) => ({ type: 'frame', seq, data, metadata: { deviceWidth: 1280, deviceHeight: 720, timestamp: Date.now() } });

async function withServer(hub, run) {
  const server = http.createServer((req, res) => hub.handleRequest(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { return await run(server.address().port); } finally { await new Promise((resolve) => server.close(resolve)); }
}

test('3.2.3 named lane: a tool call with session: login-v-… makes the hub stream THAT lane, not the default', () => {
  const { hub, calls, done } = makeLab({ browserSession: '' });
  try {
    hub.noteBrowserStep(execOf(browserTool('open'), { url: 'https://example.com', session: 'login-v-aaaa1111bbbb' }, 'convA'));
    assert.equal(hub.state.conversationId, 'convA');
    assert.equal(hub.state.lane, 'login-v-aaaa1111bbbb');
    assert.equal(hub.state.stream.lane, 'login-v-aaaa1111bbbb');
    const enable = calls.find((c) => c.args[0] === 'stream' && c.args[1] === 'enable');
    assert.ok(enable, 'stream enable was called');
    assert.equal(enable.lane, 'login-v-aaaa1111bbbb', 'the CLI --session targets the named lane');
    FakeWS.last.onmessage({ data: JSON.stringify(frameMsg(1)) });
    assert.equal(hub.state.frame.lane, 'login-v-aaaa1111bbbb');
    const st = hub.publicState('convA');
    assert.equal(st.live.lane, 'login-v-aaaa1111bbbb');
    assert.equal(st.live.frameAt !== null, true);
    assert.equal(hub.startStream(), true);
    assert.equal(calls.filter((c) => c.args[0] === 'stream' && c.args[1] === 'enable').pop().lane, 'login-v-aaaa1111bbbb');
  } finally { done(); }
});

test('3.2.3 default lane regression: no session argument still streams the default lane (and the configured browserSession)', () => {
  {
    const { hub, calls, done } = makeLab({ browserSession: '' });
    try {
      hub.noteBrowserStep(execOf(browserTool('open'), { url: 'http://localhost:3000/bench' }, 'convD'));
      assert.equal(hub.state.lane, '');
      assert.equal(calls.find((c) => c.args[1] === 'enable').lane, '');
      FakeWS.last.onmessage({ data: JSON.stringify(frameMsg(1)) });
      assert.equal(hub.state.frame.lane, '');
      assert.equal(hub.publicState('convD').live.frameAt !== null, true);
    } finally { done(); }
  }
  {
    const { hub, calls, done } = makeLab({ browserSession: 'work' });
    try {
      hub.noteBrowserStep(execOf(browserTool('open'), { url: 'http://localhost:3000/bench' }, 'convW'));
      assert.equal(hub.state.lane, 'work');
      assert.equal(calls.find((c) => c.args[1] === 'enable').lane, 'work');
      // An explicit sentinel 'default' resolves to the configured default lane.
      hub.noteBrowserStep(execOf(browserTool('click'), { ref: 'e1', session: 'default' }, 'convW'));
      assert.equal(hub.state.lane, 'work');
    } finally { done(); }
  }
});

test('3.2.3 vault_fill lane: the lane returned by vault_fill (its own login-v-… lane) is followed, and the default lane is never streamed first', () => {
  const { hub, calls, done } = makeLab({ browserSession: '' });
  try {
    hub.noteBrowserStep(execOf(browserTool('open'), { url: 'http://localhost:3000/bench' }, 'convOld'));
    FakeWS.last.onmessage({ data: JSON.stringify(frameMsg(1)) });
    assert.ok(hub.state.frame, 'old conversation has a picture');
    const oldWs = FakeWS.last;

    const exec = execOf('mcp__arya_browser__vault_fill', { id: 'v-123' }, 'convNew', 'callVault');
    hub.noteBrowserStep(exec);
    assert.equal(hub.state.conversationId, 'convNew');
    assert.equal(hub.state.frame, null, 'starting a new conversation clears the old picture at once');
    assert.equal(hub.state.stream.wanted, false, 'no stream is started on the default lane while vault_fill is running');
    assert.equal(oldWs.closed, true, 'old lane socket closed');

    hub.afterBrowserStep(exec, { isError: false, structuredContent: { ok: true, session: 'login-v-123456789abc', browserSession: 'login-v-123456789abc' }, content: [{ type: 'text', text: '{}' }] });
    assert.equal(hub.state.lane, 'login-v-123456789abc');
    assert.equal(hub.state.stream.lane, 'login-v-123456789abc');
    assert.equal(calls.filter((c) => c.args[1] === 'enable').pop().lane, 'login-v-123456789abc');
    // A late frame on the old socket never paints into the new conversation.
    oldWs.onmessage({ data: JSON.stringify(frameMsg(2)) });
    assert.equal(hub.state.frame, null);
    FakeWS.last.onmessage({ data: JSON.stringify(frameMsg(3)) });
    assert.equal(hub.state.frame.lane, 'login-v-123456789abc');
    assert.equal(hub.state.frame.seq, 3);
  } finally { done(); }
});

test('3.2.3 vault_fill lane from a text-only result payload also follows the lane', () => {
  const { hub, done } = makeLab({ browserSession: '' });
  try {
    const exec = execOf('mcp__arya_browser__vault_fill', { id: 'v-1' }, 'convT', 'callT');
    hub.noteBrowserStep(exec);
    hub.afterBrowserStep(exec, { isError: false, content: [{ type: 'text', text: JSON.stringify({ ok: true, error: 'host_mismatch', session: 'login-v-ffff', browserSession: 'login-v-ffff' }) }] });
    assert.equal(hub.state.lane, 'login-v-ffff');
    assert.equal(hub.state.stream.lane, 'login-v-ffff');
  } finally { done(); }
});

test('3.2.3 two lanes in one conversation: the newest browser action wins, the old socket is closed and its late frames are rejected', () => {
  const { hub, calls, done } = makeLab({ browserSession: '' });
  try {
    hub.noteBrowserStep(execOf(browserTool('open'), { url: 'https://outlook.office.com/', session: 'login-v-aaa' }, 'convA'));
    const wsA = FakeWS.last;
    hub._test.emitStream(frameMsg(1));
    assert.equal(hub.state.frame.lane, 'login-v-aaa');
    const genA = hub.state.streamGen;

    hub.noteBrowserStep(execOf(browserTool('open'), { url: 'https://example.com/', session: 'login-v-bbb' }, 'convA'));
    assert.equal(hub.state.lane, 'login-v-bbb');
    assert.equal(hub.state.streamGen, genA + 1);
    assert.equal(hub.state.frame, null, 'picture cleared on lane switch');
    assert.equal(wsA.closed, true);
    assert.equal(calls.some((c) => c.args[0] === 'stream' && c.args[1] === 'disable' && c.lane === 'login-v-aaa'), true, 'old lane stream disabled');
    assert.equal(calls.filter((c) => c.args[1] === 'enable').pop().lane, 'login-v-bbb');

    // Late frame from old socket and from a stale generation: ignored.
    wsA.onmessage({ data: JSON.stringify(frameMsg(2)) });
    wsA.onclose?.();
    assert.equal(hub.state.frame, null);
    assert.equal(hub.state.stream.lastError, null);
    const wsB = FakeWS.last;
    wsB.onmessage({ data: JSON.stringify(frameMsg(3)) });
    assert.equal(hub.state.frame.lane, 'login-v-bbb');
    assert.equal(hub.state.frame.seq, 3);
    // Frames the panel receives carry the generation and lane so a stale one cannot paint.
    const fe = hub.publicState('convA');
    assert.equal(fe.live.gen, hub.state.streamGen);
    assert.equal(fe.live.lane, 'login-v-bbb');
  } finally { done(); }
});

test('3.2.3 new conversation: starts neutral, old conversation viewers see a neutral card, snapshots stay per conversation', () => {
  const { hub, done } = makeLab({ browserSession: '' });
  try {
    hub.noteBrowserStep(execOf(browserTool('open'), { url: 'http://localhost:3000/bench', session: 'laneOld' }, 'convOld'));
    FakeWS.last.onmessage({ data: JSON.stringify(frameMsg(1)) });
    hub._test.emitStream({ type: 'url', url: 'http://localhost:3000/bench' });
    hub._test.emitStream({ type: 'tabs', tabs: [{ tabId: 't1', active: true, url: 'http://localhost:3000/bench', title: 'Benchmark' }] });
    const oldSnap = hub.captureSnapshot('manual', { sessionId: 'convOld' });
    assert.ok(oldSnap && oldSnap.sessionId === 'convOld' && oldSnap.lane === 'laneOld');

    // New conversation, real site in its own lane.
    hub.noteBrowserStep(execOf(browserTool('open'), { url: 'https://example.com/', session: 'login-v-new' }, 'convNew'));
    assert.equal(hub.state.frame, null);
    assert.equal(hub.state.stream.url, '');
    assert.equal(hub.state.stream.title, '');
    const fresh = hub.publicState('convNew');
    assert.equal(fresh.live.lane, 'login-v-new');
    assert.equal(fresh.live.url, '');
    assert.equal(fresh.live.frameAt, null);
    assert.equal(fresh.snapshot, null);
    assert.deepEqual(fresh.snapshots, []);

    // The old conversation's viewer is not shown the new lane's state or anything stale.
    const oldView = hub.publicState('convOld');
    assert.equal(oldView.live.wanted, false);
    assert.equal(oldView.live.connected, false);
    assert.equal(oldView.live.url, '');
    assert.equal(oldView.live.title, '');
    assert.equal(oldView.live.frameAt, null);
    assert.equal(oldView.live.conversationId, 'convOld');
    assert.equal(oldView.snapshots.length, 1, 'its own snapshot stays visible to its own conversation');
    assert.equal(oldView.snapshots[0].id, oldSnap.id);
    assert.equal(oldView.snapshots[0].caption.includes('Benchmark'), true);

    // Standalone viewer (no conversation) keeps seeing the active view.
    assert.equal(hub.publicState(null).live.lane, 'login-v-new');

    // Returning to the old conversation follows its remembered lane again.
    hub.noteBrowserStep(execOf(browserTool('click'), { ref: 'e1', session: 'laneOld' }, 'convOld'));
    assert.equal(hub.state.conversationId, 'convOld');
    assert.equal(hub.state.lane, 'laneOld');
    assert.equal(hub.state.frame, null);
  } finally { done(); }
});

test('3.2.3 SSE viewer of another conversation is sent neutral hello and never the active lane frames', async () => {
  const { hub, done } = makeLab({ browserSession: '' });
  try {
    hub.noteBrowserStep(execOf(browserTool('open'), { url: 'https://example.com/', session: 'login-v-live' }, 'convLive'));
    await withServer(hub, async (port) => {
      const cap = hub.capabilityToken();
      const readSse = (session) => new Promise((resolve) => {
        const req = http.get(`http://127.0.0.1:${port}${LIVE_PREFIX}/stream?session=${encodeURIComponent(session)}&token=${cap}`, (res) => {
          let text = ''; res.on('data', (c) => { text += c.toString('utf8'); });
        });
        setTimeout(() => { req.destroy(); resolve(); }, 150);
      });
      // Viewer of convLive receives the live hello.
      let helloLive = null;
      const reqLive = http.get(`http://127.0.0.1:${port}${LIVE_PREFIX}/stream?session=convLive&token=${cap}`, (res) => {
        res.on('data', (c) => { const t = c.toString('utf8'); if (!helloLive && t.includes('event: hello')) helloLive = JSON.parse(t.split('event: hello\ndata: ')[1].split('\n')[0]); });
      });
      let helloOther = null;
      const reqOther = http.get(`http://127.0.0.1:${port}${LIVE_PREFIX}/stream?session=convOther&token=${cap}`, (res) => {
        res.on('data', (c) => { const t = c.toString('utf8'); if (!helloOther && t.includes('event: hello')) helloOther = JSON.parse(t.split('event: hello\ndata: ')[1].split('\n')[0]); });
      });
      await tick(80);
      FakeWS.last.onmessage({ data: JSON.stringify(frameMsg(7)) });
      await tick(60);
      reqLive.destroy(); reqOther.destroy();
      assert.ok(helloLive && helloOther, 'both SSE hellos arrived');
      assert.equal(helloLive.live.lane, 'login-v-live');
      assert.equal(helloLive.live.conversationId, 'convLive');
      assert.equal(helloOther.live.wanted, false);
      assert.equal(helloOther.live.connected, false);
      assert.equal(helloOther.live.frameAt, null);
      assert.equal(helloOther.live.lane, '', 'a conversation not seen yet reports the default lane, never the other lane');
      assert.equal(hub.publicState('convOther').live.frameAt, null);
      void readSse;
    });
  } finally { done(); }
});

test('3.2.3 prompt, approval and snapshot CLI calls target the lane of their own conversation', async () => {
  const { hub, calls, done } = makeLab({ browserSession: '' });
  try {
    hub.noteBrowserStep(execOf(browserTool('open'), { url: 'https://example.com/', session: 'login-v-help' }, 'convA'));
    const helpCall = hub.handleHelpCall({ name: 'mcp__arya_browser__agent_browser_request_user_help', arguments: JSON.stringify({ reason: 'login', prompt: 'Sign in to Outlook' }), session: { id: 'convA' }, callId: 'callHelp' });
    await tick(40);
    assert.ok(hub.state.prompt, 'prompt raised');
    assert.equal(hub.state.prompt.sessionId, 'convA');
    assert.equal(hub.state.stream.lane, 'login-v-help');
    // With no fresh frame the prompt's picture falls back to the CLI, on the same lane.
    hub.state.frame = null;
    const rec = hub.captureSnapshot('request_user_help', { sessionId: 'convA' });
    assert.equal(rec, null, 'fake screenshot fails as expected');
    const shot = calls.filter((c) => c.args[0] === 'screenshot').pop();
    assert.ok(shot, 'CLI screenshot was attempted');
    assert.equal(shot.lane, 'login-v-help', 'screenshot CLI targets the conversation lane');
    hub.answerPrompt(hub.state.prompt.id, 'cancel');
    const answered = await helpCall;
    assert.match(answered.content[0].text, /^Cancelled/);

    // Approval call from the same conversation keeps the lane.
    const approvalCall = hub.handleApprovalCall({ name: APPROVAL_TOOL_WIRE, arguments: JSON.stringify({ action: 'Send the message', changes: 'It will be sent' }), session: { id: 'convA' }, callId: 'callApprove' });
    await tick(40);
    assert.equal(hub.state.prompt.kind, 'approval');
    assert.equal(hub.state.stream.lane, 'login-v-help');
    hub.answerPrompt(hub.state.prompt.id, 'no');
    const declined = await approvalCall;
    assert.match(declined.content[0].text, /^Declined/);
    // The public tool definitions still name the same tools (no wire change).
    assert.equal(HELP_TOOL_DEFINITION.name, 'agent_browser_request_user_help');
    assert.equal(APPROVAL_TOOL_DEFINITION.name, 'agent_browser_request_approval');
  } finally { done(); }
});

test('3.2.3 Take control and input act on the lane shown; another conversation cannot take it', async () => {
  const { hub, calls, done } = makeLab({ browserSession: '' });
  try {
    hub.noteBrowserStep(execOf(browserTool('open'), { url: 'https://example.com/', session: 'login-v-take' }, 'convA'));
    FakeWS.last.onmessage({ data: JSON.stringify(frameMsg(1)) });
    const wsA = hub.state.stream.ws;
    assert.equal(hub.takeControl('convB').error, 'not_the_shown_conversation');
    const take = hub.takeControl('convA');
    assert.equal(take.ok, true);
    assert.equal(hub.leaseActive().lane, 'login-v-take');
    const input = hub.forwardInput('convA', take.lease.token, { type: 'input_mouse', eventType: 'mouseMoved', x: 10, y: 12 });
    assert.deepEqual(input, { ok: true });
    assert.equal(wsA.sent.some((s) => s.includes('mouseMoved')), true, 'input goes to the shown lane socket');
    // The conversation switches while the person holds control: the view is not moved away.
    hub.noteBrowserStep(execOf(browserTool('open'), { url: 'https://other.test/', session: 'login-v-other' }, 'convB'));
    assert.equal(hub.state.conversationId, 'convA');
    assert.equal(hub.state.stream.lane, 'login-v-take');
    assert.equal(hub.releaseLease('convA', take.lease.token).ok, true);
    // After release the other conversation takes over on its own lane.
    hub.noteBrowserStep(execOf(browserTool('open'), { url: 'https://other.test/', session: 'login-v-other' }, 'convB'));
    assert.equal(hub.state.conversationId, 'convB');
    assert.equal(hub.state.stream.lane, 'login-v-other');
    const take2 = hub.takeControl('convB');
    assert.equal(take2.ok, true);
    assert.equal(hub.leaseActive().lane, 'login-v-other');
    // Snapshot route for a conversation targets that conversation's lane.
    hub.state.frame = null;
    await withServer(hub, async (port) => {
      const cap = hub.capabilityToken();
      const r = await fetch(`http://127.0.0.1:${port}${LIVE_PREFIX}/snapshot?token=${cap}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: 'convB' }) });
      const j = await r.json();
      assert.equal(j.ok, false);
      assert.equal(calls.filter((c) => c.args[0] === 'screenshot').pop().lane, 'login-v-other');
    });
  } finally { done(); }
});

test('3.2.3 popup recovery stays: the blank-popup probe and switch-back run on the lane being shown', async () => {
  const settle = 30;
  assert.ok(BLANK_RECOVER_SETTLE_MS >= 1200, 'production settle window is unchanged (1200 ms)');
  const { hub, calls, done } = makeLab({ browserSession: '' }, { blankRecoverSettleMs: settle });
  try {
    hub.noteBrowserStep(execOf(browserTool('open'), { url: 'https://example.com/', session: 'login-v-pop' }, 'convP'));
    hub._test.emitStream({ type: 'url', url: 'https://example.com/' });
    hub._test.emitStream({ type: 'tabs', tabs: [{ tabId: 't1', active: true, url: 'https://example.com/', title: 'Example' }] });
    hub._test.emitStream({ type: 'tabs', tabs: [{ tabId: 't1', active: false, url: 'https://example.com/', title: 'Example' }, { tabId: 't9', active: true, url: 'about:blank', title: '' }] });
    await tick(settle * 4);
    const evals = calls.filter((c) => c.args[0] === 'eval');
    const tabs = calls.filter((c) => c.args[0] === 'tab');
    assert.ok(evals.length >= 1, 'blank popup was probed');
    assert.equal(evals[evals.length - 1].lane, 'login-v-pop');
    assert.ok(tabs.length >= 1, 'empty popup was switched back from');
    assert.equal(tabs[tabs.length - 1].lane, 'login-v-pop');
    assert.equal(hub.state.stream.lastRealTabId, 't1');
    assert.equal(hub.state.stream.blankRecover.outcome, 'still_blank');
    assert.equal(hub.state.stream.blankRecover.to, 't1');
  } finally { done(); }
});

test('3.2.3 wiring: client passes the conversation to the panel, panel listens for reset, hub CLI accepts a lane', () => {
  const client = readFileSync(join(root, 'client.js'), 'utf8');
  const panel = readFileSync(join(root, 'mcp', 'live-panel.html'), 'utf8');
  const index = readFileSync(join(root, 'index.js'), 'utf8');
  assert.ok(client.includes('function LiveFrame({ title, minHeight, maxHeight, sessionId })'));
  assert.ok(client.includes("'&session=' + encodeURIComponent(String(sessionId))"));
  assert.ok(client.includes('function MouseToolRow({ toolName, phase, block, sessionId,'));
  assert.ok(client.includes('function HelpToolRow({ phase, block, sessionId })'));
  assert.ok(client.includes("h(LiveFrame, { title: 'Live browser view', minHeight: 520, maxHeight: 900, sessionId })"));
  assert.ok(panel.includes("es.addEventListener('reset'"));
  assert.ok(panel.includes('Waiting for browser activity…'));
  assert.ok(panel.includes('if (f.gen !== undefined && liveGen !== null && f.gen !== liveGen) return;'));
  assert.ok(panel.includes("if (f.convId && session && String(f.convId) !== String(session)) return;"));
  assert.ok(index.includes('const hubCli = (args, timeoutMs, lane) => {'));
  assert.ok(index.includes("if (session && !(fromLane && session === 'default')) flags.push('--session', session);"));
});
