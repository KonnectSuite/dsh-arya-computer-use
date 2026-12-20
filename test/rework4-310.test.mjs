// 3.1.0 rework #4 tests (Morgan QA-3 remaining items): snapshot cadence (D-9),
// honest no-picture fallback (D-10), snapshots switch vs live view (D-11),
// feature-off DOM parity (D-12), and the two small notes (Updated clock on
// needs-you cards, button names in the request copy).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createLiveHub, LIVE_PREFIX, HELP_TOOL_DEFINITION, APPROVAL_TOOL_WIRE, HELP_TOOL_WIRE,
  PAGE_CHANGING_TOOLS, POINTER_ONLY_TOOLS, MAX_SNAPSHOTS_PER_SESSION, SNAPSHOT_TTL_MS,
  MAX_STEP_SNAPSHOTS_PER_SESSION, STEP_SNAPSHOT_MIN_GAP_MS,
} from '../mcp/live-hub.mjs';
import { DEFAULT_SETTINGS } from '../mcp/settings.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const client = readFileSync(join(root, 'client.js'), 'utf8');
const panel = readFileSync(join(root, 'mcp', 'live-panel.html'), 'utf8');
const docs = readFileSync(join(root, 'docs', '3.1.0.md'), 'utf8');
const index = readFileSync(join(root, 'index.js'), 'utf8');
const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
const tick = () => new Promise((r) => setImmediate(r));
const frameData = (n) => Buffer.from('fakeimage-' + n + '-' + 'x'.repeat(48)).toString('base64');

function makeHub(settings = {}, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'arya-rw4-'));
  const hub = createLiveHub({ controlDir: dir, getSettings: () => ({ ...DEFAULT_SETTINGS, ...settings }), cli: () => ({ ok: false, json: null }), ...extra });
  return { hub, dir };
}
async function withServer(hub, run) {
  const server = http.createServer((req, res) => hub.handleRequest(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { return await run(server.address().port); } finally { await new Promise((resolve) => server.close(resolve)); }
}
const step = (callId, tool = 'click') => ({ name: 'mcp__arya_browser__agent_browser_' + tool, callId, agent: { session: { id: 's1' } } });

/* ------------------------------------------------------------ D-9 cadence */

test('rework4 D-9: pointer travel, hover, focus, scroll and the wheel are never step snapshots', () => {
  for (const t of ['click', 'dblclick', 'fill', 'type', 'press', 'open', 'navigate', 'select', 'check', 'keyboard_type']) assert.equal(PAGE_CHANGING_TOOLS.has(t), true, t);
  for (const t of ['scroll', 'mouse_move', 'mouse_down', 'mouse_up', 'mouse_wheel', 'hover', 'focus']) {
    assert.equal(PAGE_CHANGING_TOOLS.has(t), false, t + ' is not a page-changing step');
    assert.equal(POINTER_ONLY_TOOLS.has(t), true, t + ' is pointer-only');
  }
  assert.equal(MAX_SNAPSHOTS_PER_SESSION, 48);
  assert.equal(SNAPSHOT_TTL_MS, 24 * 60 * 60 * 1000, 'snapshots live 24 hours');
  assert.equal(MAX_STEP_SNAPSHOTS_PER_SESSION, 12);
  assert.equal(STEP_SNAPSHOT_MIN_GAP_MS, 2000);
});

test('rework4 D-9: first step is the Start picture; identical frame is gated; at most one step picture every 2 s', () => {
  let clock = 1_000_000;
  const { hub } = makeHub({}, { now: () => clock });
  hub._test.setFrame({ seq: 1, data: frameData(1), meta: { deviceWidth: 1264, deviceHeight: 625 }, at: clock });
  hub.afterBrowserStep(step('c1'), { isError: false });
  let snaps = [...hub.state.snapshots.values()];
  assert.equal(snaps.length, 1);
  assert.equal(snaps[0].kind, 'start', 'the first browser step of a session is its Start moment');
  assert.ok(snaps[0].hash, 'the record carries a content hash');

  // Same picture again, past the cadence: change-gated - nothing new is stored.
  clock += 2500;
  hub._test.setFrame({ seq: 2, data: frameData(1), meta: { deviceWidth: 1264, deviceHeight: 625 }, at: clock });
  hub.afterBrowserStep(step('c2'), { isError: false });
  assert.equal(hub.state.snapshots.size, 1, 'an identical picture is not snapshotted again');

  // A changed picture past the cadence: captured as a Step.
  clock += 2500;
  hub._test.setFrame({ seq: 3, data: frameData(2), meta: { deviceWidth: 1264, deviceHeight: 625 }, at: clock });
  hub.afterBrowserStep(step('c3'), { isError: false });
  assert.equal(hub.state.snapshots.size, 2);
  assert.equal([...hub.state.snapshots.values()].at(-1).kind, 'step');

  // Another change 500 ms later: skipped by the 2 s cadence.
  clock += 500;
  hub._test.setFrame({ seq: 4, data: frameData(3), meta: { deviceWidth: 1264, deviceHeight: 625 }, at: clock });
  hub.afterBrowserStep(step('c4'), { isError: false });
  assert.equal(hub.state.snapshots.size, 2, 'no second step picture inside 2 s');

  // Pointer-only tools never earn a picture, even with a changed frame and time to spare.
  clock += 5000;
  hub._test.setFrame({ seq: 5, data: frameData(4), meta: { deviceWidth: 1264, deviceHeight: 625 }, at: clock });
  for (const t of ['mouse_move', 'hover', 'focus', 'scroll', 'mouse_wheel', 'mouse_down', 'mouse_up']) hub.afterBrowserStep(step('p-' + t, t), { isError: false });
  assert.equal(hub.state.snapshots.size, 2, 'pointer-only steps store nothing');
});

test('rework4 D-9: the newest 12 step pictures are kept and prompt/approval/After-you pictures are never evicted by steps', () => {
  let clock = 1_000_000;
  const { hub } = makeHub({}, { now: () => clock });
  hub._test.setFrame({ seq: 1, data: frameData(0), meta: { deviceWidth: 100, deviceHeight: 80 }, at: clock });
  hub.afterBrowserStep(step('s0'), { isError: false });
  assert.equal([...hub.state.snapshots.values()][0].kind, 'start');
  const keep = hub.captureSnapshot('approval', { sessionId: 's1', caption: 'Approve this' });
  assert.ok(keep, 'an approval picture is kept');
  for (let i = 1; i <= 15; i++) {
    clock += 2500;
    hub._test.setFrame({ seq: 10 + i, data: frameData(i), meta: { deviceWidth: 100, deviceHeight: 80 }, at: clock });
    hub.afterBrowserStep(step('s' + i), { isError: false });
  }
  const all = [...hub.state.snapshots.values()];
  const steps = all.filter((r) => r.kind === 'step');
  assert.equal(steps.length, MAX_STEP_SNAPSHOTS_PER_SESSION, 'only the newest 12 step pictures stay');
  assert.ok(all.some((r) => r.kind === 'start'), 'the Start picture is not counted as a step and stays');
  assert.ok(hub.getSnapshot(keep.id), 'the approval picture is never evicted by step spam');
  assert.ok(all.length <= MAX_SNAPSHOTS_PER_SESSION);
});

test('rework4 D-9: snapshots live 24 hours (not 30 minutes) before the TTL prunes them', () => {
  let clock = 2_000_000;
  const { hub } = makeHub({}, { now: () => clock });
  hub._test.setFrame({ seq: 1, data: frameData(1), meta: { deviceWidth: 10, deviceHeight: 10 }, at: clock });
  const first = hub.captureSnapshot('manual', { sessionId: 's1' });
  assert.ok(first);
  clock += 31 * 60 * 1000; // 31 minutes: the old 30-minute TTL would have dropped it
  hub._test.setFrame({ seq: 2, data: frameData(2), meta: { deviceWidth: 10, deviceHeight: 10 }, at: clock });
  const second = hub.captureSnapshot('manual', { sessionId: 's1' });
  assert.ok(second);
  assert.ok(hub.getSnapshot(first.id), 'still there after 31 minutes');
  clock += 24 * 60 * 60 * 1000;
  hub._test.setFrame({ seq: 3, data: frameData(3), meta: { deviceWidth: 10, deviceHeight: 10 }, at: clock });
  hub.captureSnapshot('manual', { sessionId: 's1' });
  assert.equal(hub.getSnapshot(first.id), null, 'pruned after 24 hours');
  assert.ok(hub.getSnapshot(second.id), 'the newer one survives');
});

/* ------------------------------------------------------- D-11 stream vs snapshot switch */

test('rework4 D-11: snapshotsEnabled:false no longer stops the live stream; pixelTools:false does; live view off does', () => {
  const calls = [];
  const prevWs = globalThis.WebSocket;
  class FakeWS { constructor(url) { this.url = url; this.readyState = 1; } send() {} close() { this.readyState = 3; } }
  globalThis.WebSocket = FakeWS;
  try {
    const mk = (settings) => {
      const dir = mkdtempSync(join(tmpdir(), 'arya-rw4-s-'));
      return createLiveHub({ controlDir: dir, getSettings: () => ({ ...DEFAULT_SETTINGS, ...settings }), cli: (args) => { calls.push(args.join(' ')); if (args[0] === 'stream' && args[1] === 'enable') return { ok: true, json: { data: { port: 51210 } } }; return { ok: false, json: null }; } });
    };
    const h1 = mk({ snapshotsEnabled: false });
    h1.noteBrowserStep(step('n1', 'open'));
    assert.equal(h1.state.stream.wanted, true, 'the live stream starts with snapshots off');
    assert.ok(calls.some((c) => c.startsWith('stream enable')));
    h1.afterBrowserStep(step('n2', 'click'), { isError: false });
    assert.equal(h1.state.snapshots.size, 0, 'and no snapshot is written');
    assert.equal(h1.publicState('s1').capabilities.liveView, true);
    assert.equal(h1.publicState('s1').capabilities.snapshots, false);
    h1.close();

    calls.length = 0;
    const h2 = mk({ pixelTools: false });
    h2.noteBrowserStep(step('p1', 'open'));
    assert.equal(h2.state.stream.wanted, false, 'pixelTools off captures nothing, not even the stream');
    assert.equal(h2.startStream(), false);
    assert.equal(h2.state.stream.lastError, 'screenshots_off');
    h2.close();

    calls.length = 0;
    const h3 = mk({ liveViewEnabled: false });
    h3.noteBrowserStep(step('v1', 'open'));
    assert.equal(h3.state.stream.wanted, false, 'live view off: no stream');
    h3.close();
  } finally { globalThis.WebSocket = prevWs; }
});

test('rework4 D-11: the /stream route starts the stream with snapshots off', async () => {
  const prevWs = globalThis.WebSocket;
  class FakeWS { constructor(url) { this.url = url; this.readyState = 1; } send() {} close() { this.readyState = 3; } }
  globalThis.WebSocket = FakeWS;
  try {
    const dir = mkdtempSync(join(tmpdir(), 'arya-rw4-sse-'));
    const hub = createLiveHub({ controlDir: dir, getSettings: () => ({ ...DEFAULT_SETTINGS, snapshotsEnabled: false }), cli: (args) => (args[0] === 'stream' && args[1] === 'enable' ? { ok: true, json: { data: { port: 51210 } } } : { ok: false, json: null }) });
    await withServer(hub, async (port) => {
      const cap = (await (await fetch(`http://127.0.0.1:${port}${LIVE_PREFIX}/capability`)).json()).token;
      await new Promise((resolve) => {
        const req = http.get(`http://127.0.0.1:${port}${LIVE_PREFIX}/stream?session=s1&token=${cap}`, (res) => {
          res.on('data', () => { req.destroy(); resolve(); });
        });
        req.on('error', () => resolve());
        setTimeout(() => { req.destroy(); resolve(); }, 2500);
      });
      assert.equal(hub.state.stream.wanted, true, 'a viewer starts the live stream although snapshots are off');
    });
    hub.close();
  } finally { globalThis.WebSocket = prevWs; }
});

/* ------------------------------------------------------------ D-10 fallback */

test('rework4 D-10: a prompt snapshot that cannot be taken reports capture_failed and the approval stays answerable', async () => {
  const { hub } = makeHub({}, {}); // cli returns failure and there is no frame: capture fails
  const call = hub.handleApprovalCall({ name: APPROVAL_TOOL_WIRE, callId: 'call_cf', agent: { session: { id: 's1' } }, arguments: JSON.stringify({ action: 'Click Submit', changes: 'The order is sent' }) });
  await tick(); await tick();
  const p = hub.publicState('s1').prompt;
  assert.equal(p.pictureAt, null);
  assert.equal(p.snapError, 'capture_failed', 'the prompt says the capture failed');
  const refresh = hub.refreshPromptSnapshot(p.id);
  assert.equal(refresh.ok, false);
  assert.equal(refresh.error, 'capture_failed');
  // Text-only fallback: the person can still answer (never blocked).
  assert.equal(hub.answerPrompt(p.id, 'yes').ok, true);
  const res = await call;
  assert.match(res.content[0].text, /^Approved:/);
  const audit = readFileSync(join(hub.dirs.liveDir, 'audit.ndjson'), 'utf8');
  assert.ok(audit.includes('"type":"prompt.snapshot_failed"'), 'the failure is audited');
});

test('rework4 D-10: with snapshots off the prompt reports screenshots_off and is still a text-only approval', async () => {
  const { hub } = makeHub({ snapshotsEnabled: false });
  const call = hub.handleHelpCall({ name: HELP_TOOL_WIRE, callId: 'call_so', agent: { session: { id: 's1' } }, arguments: { reason: 'login', prompt: 'Sign in' } });
  await tick(); await tick();
  const p = hub.publicState('s1').prompt;
  assert.equal(p.snapError, 'screenshots_off');
  assert.equal(hub.answerPrompt(p.id, 'done').ok, true);
  await call;
});

test('rework4 D-10: the panel has honest wording for screenshots off, live view off, stream loss and capture failure', () => {
  assert.ok(panel.includes("Screenshots are off, so there's no picture"), 'screenshots off wording');
  assert.ok(panel.includes("emptyEl.textContent = 'Live view is off — pictures are snapshots only.'"), 'live view off wording');
  assert.ok(panel.includes('Live view disconnected — reconnecting…'), 'stream loss wording');
  assert.ok(panel.includes("reconnecting ? 'Reconnecting…'"), 'the pill says Reconnecting… on stream loss (no second chip)');
  assert.ok(panel.includes('id="retry"') && panel.includes("$('retry').addEventListener('click'"), 'a Retry button reconnects');
  assert.ok(panel.includes("const pillTxt = shotsOff ? 'Screenshots are off' : liveOff ? 'Snapshots only' : st ? \"You're in control\" : reconnecting ? 'Reconnecting…' : hasPrompt ? (approvalOpen ? 'Needs your approval' : 'Needs you') : (connected || live.wanted) ? 'Agent working' : 'Stopped';"), 'the pill never lies "Stopped" when a feature is off');
  assert.ok(panel.includes('The picture could not be taken (capture failed) — text-only approval'), 'capture failure reason block');
  assert.ok(panel.includes('const captureFailed = p.snapError === \'capture_failed\';'));
  assert.ok(panel.includes('yes.disabled = stale && !captureFailed;'), 'capture failure keeps Yes available; stale still turns it off');
  assert.ok(panel.includes("$('take').classList.toggle('hidden', !st && (liveOff || shotsOff));"), 'no dead Take control button when off');
  assert.ok(panel.includes("if (reconnecting) $('frame').style.opacity = '.55';"), 'the last frame is dimmed while reconnecting');
});

test('rework4 D-10: the chat client falls back honestly in the native approval slot when there is no picture', () => {
  assert.ok(client.includes("Screenshots are off, so there's no picture."), 'screenshots off');
  assert.ok(client.includes('No picture could be taken for this request - the snapshot failed.'), 'capture failed');
  assert.ok(client.includes("'data-arya-snap-fallback'"));
  assert.ok(client.includes('else setSt({ snap: null, done: true });'), 'the retry loop reports when it is done');
  assert.ok(client.includes('const noShots = Boolean(caps && caps.screenshots === false);'));
});

/* ------------------------------------------------------------ D-12 feature off */

test('rework4 D-12: the working-row live card mounts only when the host says live view is on', () => {
  assert.ok(client.includes("isBrowserTool(toolName) && phase !== 'result' && caps && caps.liveView !== false && h(LiveFrame"), 'working rows gate on liveView');
  assert.equal(client.includes("isBrowserTool(toolName) && phase !== 'result' && h(LiveFrame"), false, 'the ungated working-row iframe is gone');
  assert.ok(client.includes('function useLiveCaps()'));
  assert.ok(client.includes("LIVE + '/state'"), 'capabilities come from the host state route');
  assert.ok(client.includes('function readLiveCaps()'));
  // the request / approval card is the prompt itself and still mounts (with snapshots and without Take control)
  assert.ok(client.includes("!settled && h(LiveFrame, { title: 'Browser — live view, take control, approve with a picture', minHeight: 420, maxHeight: 1400 })"));
});

/* --------------------------------------------------------- small notes */

test('rework6 note (supersedes the rework4 clock note): Updated shows only when frames are not flowing', () => {
  const a = panel.indexOf('  function showFrame(f) {');
  const b = panel.indexOf('  // ---- SSE: live frames + state events ----', a);
  assert.ok(a > 0 && b > a);
  assert.ok(panel.slice(a, b).includes('render(); // pill: the single state hint; #age stays hidden while frames flow (M7)'), 'showFrame re-renders the single pill and keeps #age hidden while live');
  assert.ok(panel.includes("$('age').textContent = connected ? '' : (lastFrameAt ? ('Updated ' + hhmmss(lastFrameAt)) : '');"), 'render() hides #age while live; Updated HH:MM:SS only when snapshots-only / stopped / reconnecting');
  assert.equal(panel.includes("$('chip')"), false, 'the Live chip is gone (one state pill)');
});

test('rework4 note: the request copy names the buttons the person sees (I\'m done before control, Hand back to Arya in control)', () => {
  const d = HELP_TOOL_DEFINITION.description;
  assert.ok(d.includes('Take control'), 'names Take control');
  assert.ok(d.includes('I\u2019m done'), 'names I\u2019m done');
  assert.ok(d.includes('Skip'), 'names Skip');
  assert.ok(d.includes('Hand back to Arya'), 'names the in-control button');
  assert.ok(docs.includes('Write "press I\'m done"'), 'docs carry the same rule');
});

test('rework4 docs and changelog: the rework #4 rows and the honest limits are written down', () => {
  assert.ok(docs.includes('Rework #4 changes'));
  assert.ok(docs.includes('change-gated'));
  assert.ok(docs.includes('24-hour life'));
  assert.ok(docs.includes("Screenshots are off, so there's no picture."));
  assert.ok(docs.includes('does **not** stop the live view'));
  assert.ok(docs.includes('No picture — honest fallback'));
  assert.ok(index.includes('the live view keeps running while Live view and screenshots are on'));
  assert.ok(index.includes('Off: no live card and no stream; pictures are snapshots only'));
  assert.ok(changelog.includes('Rework #4'));
});
