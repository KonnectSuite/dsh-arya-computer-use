// 3.0 — the browser lane joins the computer-use control surface.
//
// Up to 2.4.3 only desktop_* calls counted for the driver lock, the takeover
// indicator, the progress panel and the Esc stop; agent_browser_* calls ran
// invisibly and could not be stopped. In 3.0 both lanes take the same lease:
// activity.mjs recognises agent_browser_* (and the vault tools that drive the
// browser) as computer-use tools, takes the full takeover lease (quiet:false)
// for each call, races the call against the stop signal and refuses a second
// conversation while one is driving either lane.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installActivity, isDesktopTool, isBrowserTool, isComputerUseTool, actionLabel } from '../mcp/activity.mjs';
import { TakeoverControl } from '../mcp/takeover.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function deferred() { let resolve, reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej; }); return { promise, resolve, reject }; }

function harness(t, { settings = { driverLockEnabled: true, progressOverlayEnabled: true }, idleMs = 30000 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'arya-cu-ctl-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'activity.json');
  const listeners = [];
  const calls = { begin: [], end: [], stopped: 0 };
  const takeover = {
    begin(opts) { calls.begin.push(opts ?? null); return Promise.resolve(); },
    end(opts) { calls.end.push(opts ?? null); return Promise.resolve(); },
    onStopped(fn) { listeners.push(fn); return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; },
  };
  const handlers = new Map();
  const ctx = {
    on(event, fn) { if (!handlers.has(event)) handlers.set(event, []); handlers.get(event).push(fn); },
    effect(fn) { const dispose = fn(); t.after(() => { try { dispose?.(); } catch {} }); },
    logger: { error() {}, warn() {}, info() {} },
  };
  installActivity(ctx, file, { getSettings: () => settings, takeover, idleMs });
  const execute = handlers.get('tools/execute')[0];
  const activity = () => JSON.parse(readFileSync(file, 'utf8'));
  const stopAll = (message = 'COMPUTER_USE_STOPPED_BY_USER: stopped by the person.') => { for (const fn of [...listeners]) fn(new Error(message)); };
  return { file, activity, execute, calls, takeover, stopAll, listeners };
}
const execFor = (name, sessionId, turn, args = {}) => ({ name, arguments: args, agent: { session: { id: sessionId }, phase: { kind: 'running', turn } } });

test('3.0 lanes: agent_browser_* and the browser-driving vault tools are computer-use tools; other tools are not', () => {
  assert.equal(isDesktopTool('mcp__arya_desktop__desktop_click'), true);
  assert.equal(isBrowserTool('mcp__arya_browser__agent_browser_click'), true);
  assert.equal(isBrowserTool('mcp__arya_browser__agent_browser_wait_for_download'), true);
  assert.equal(isBrowserTool('mcp__arya_browser__vault_fill'), true);
  assert.equal(isBrowserTool('mcp__arya_browser__vault_list'), false, 'vault_list is a local read, not a browser action');
  assert.equal(isBrowserTool('mcp__arya_browser__vault_get'), false);
  assert.equal(isBrowserTool('mcp__arya_browser__vault_learn'), false, 'vault_learn only writes a local proposal');
  assert.equal(isBrowserTool('mcp__arya_browser__load_tools'), false);
  assert.equal(isComputerUseTool('mcp__arya_browser__agent_browser_open'), true);
  assert.equal(isComputerUseTool('mcp__arya_desktop__desktop_snapshot'), true);
  assert.equal(isComputerUseTool('mcp__arya_browser__agent_browser_.*'), false, 'the name is a literal pattern match, not built from input');
  assert.equal(isBrowserTool('mcp__arya_browser__agent_browser_click; rm -rf'), false);
  assert.equal(isComputerUseTool('read'), false);
  assert.equal(isComputerUseTool('mcp__other__desktop_click'), false);
});

test('3.0 labels: every browser tool short name has plain-language wording for the overlay', () => {
  assert.equal(actionLabel('open', { url: 'https://example.com' }), 'open a web page');
  assert.match(actionLabel('snapshot', {}), /^look at the web page/);
  assert.match(actionLabel('download', {}), /download a file/);
  assert.equal(actionLabel('confirm', { action: 'x' }), 'confirm a held page action');
  assert.equal(actionLabel('deny', {}), 'deny a held page action');
  assert.match(actionLabel('find', { text: 'Sign in' }), /find page elements/);
});

test('3.0 browser lane control: a browser call takes the same visible lease as a desktop call and publishes lane "browser" while it runs', async (t) => {
  const h = harness(t);
  const gate = deferred();
  let release;
  const running = h.execute(execFor('mcp__arya_browser__agent_browser_open', 's1', 1, { url: 'https://example.com' }), async () => {
    release = gate.promise;
    return gate.promise;
  });
  await sleep(20);
  assert.deepEqual(h.calls.begin, [{ quiet: false }], 'the browser call took the FULL lease (visible indicator + Esc armed)');
  const during = h.activity();
  assert.equal(during.active, true);
  assert.equal(during.lane, 'browser');
  assert.equal(during.pending, 1);
  assert.equal(during.progress.tool, 'open');
  gate.resolve({ content: [{ type: 'text', text: 'ok' }] });
  const result = await running;
  assert.equal(result.isError, undefined);
  assert.equal(h.calls.end.length, 1, 'the lease is returned');
  const after = h.activity();
  assert.equal(after.pending, 0);
  assert.equal(after.progress.status, 'waiting');
});

test('3.0 browser lane control: Esc (the stop signal) ends a running browser call with an error result, not by waiting for the engine', async (t) => {
  const h = harness(t);
  const never = new Promise(() => {});
  const running = h.execute(execFor('mcp__arya_browser__agent_browser_click', 's1', 1, { selector: '#buy' }), () => never);
  await sleep(20);
  assert.equal(h.activity().lane, 'browser');
  h.stopAll('COMPUTER_USE_STOPPED_BY_USER: stopped by the person.');
  const result = await Promise.race([running, sleep(2000).then(() => 'timed out')]);
  assert.notEqual(result, 'timed out', 'the call resolved on the stop signal');
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /COMPUTER_USE_STOPPED_BY_USER/);
  assert.equal(h.calls.end.length, 1);
  assert.equal(h.listeners.length, 0, 'the stop subscription is released');
});

test('3.0 browser lane control: the driver lock covers both lanes — a second conversation cannot start while a browser call (or a desktop call) is in flight', async (t) => {
  const h = harness(t, { idleMs: 20 });
  const gate = deferred();
  const first = h.execute(execFor('mcp__arya_browser__agent_browser_snapshot', 's1', 1), () => gate.promise);
  await sleep(20);
  await assert.rejects(() => h.execute(execFor('mcp__arya_desktop__desktop_click', 's2', 1, { ref: 'e1' }), async () => ({ content: [] })), /COMPUTER_USE_BUSY: Another conversation is driving the computer \(desktop or browser\)/);
  await assert.rejects(() => h.execute(execFor('mcp__arya_browser__agent_browser_open', 's2', 1, { url: 'https://x.test' }), async () => ({ content: [] })), /COMPUTER_USE_BUSY/);
  gate.resolve({ content: [] });
  await first;
  // once the first series is over and the activity has idled out, a second conversation may drive
  await sleep(40);
  const second = await h.execute(execFor('mcp__arya_desktop__desktop_snapshot', 's2', 1), async () => ({ content: [] }));
  assert.equal(second.isError, undefined);
});

test('3.0 browser lane control: with the driver lock off the newest conversation takes over as before', async (t) => {
  const h = harness(t, { settings: { driverLockEnabled: false, progressOverlayEnabled: true } });
  const gate = deferred();
  const first = h.execute(execFor('mcp__arya_browser__agent_browser_wait_ms', 's1', 1, { ms: 50 }), () => gate.promise);
  await sleep(20);
  const second = await h.execute(execFor('mcp__arya_browser__agent_browser_get_url', 's2', 1), async () => ({ content: [] }));
  assert.equal(second.isError, undefined);
  gate.resolve({ content: [] });
  await first;
});

test('3.0 browser lane control: a refused lease does not leave the call counted as pending', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'arya-cu-ctl-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'activity.json');
  const handlers = new Map();
  const ctx = { on(e, f) { handlers.set(e, f); }, effect(fn) { const d = fn(); t.after(() => { try { d?.(); } catch {} }); }, logger: { error() {}, warn() {} } };
  const takeover = { begin() { return Promise.reject(new Error('COMPUTER_USE_STOPPED_BY_USER: already stopped')); }, end() { return Promise.resolve(); }, onStopped() { return () => {}; } };
  installActivity(ctx, file, { getSettings: () => ({ driverLockEnabled: true }), takeover });
  const execute = handlers.get('tools/execute');
  await assert.rejects(() => execute(execFor('mcp__arya_browser__agent_browser_open', 's1', 1), async () => ({ content: [] })), /already stopped/);
  const a = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(a.pending, 0);
  assert.equal(a.progress.status, 'waiting');
});

test('3.0 browser lane control: the real TakeoverControl exposes onStopped and fires it from fail(), and the host wires takeover into installActivity', () => {
  const dir = mkdtempSync(join(tmpdir(), 'arya-cu-ctl-'));
  try {
    const tc = new TakeoverControl({ config: { resumeToken: 0, previewToken: 0, progressPreviewToken: 0, indicatorEnabled: false, progressOverlayEnabled: false, stopShortcut: '', indicatorPosition: 'top', indicatorIdleMs: 800 } });
    assert.equal(typeof tc.onStopped, 'function');
    let got = null;
    const off = tc.onStopped((error) => { got = error; });
    tc.fail(new Error('the helper went away'));
    assert.ok(got && /COMPUTER_USE_PAUSED/.test(got.message) && /the helper went away/.test(got.message), 'the listener hears the stop message');
    off();
    got = null;
    tc.fail(new Error('again'));
    assert.equal(got, null, 'unsubscribed listeners are not called');
  } finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.ok(index.includes('installActivity(ctx, runtime.activityFile, { getSettings: () => desired, takeover })'), 'the host passes the takeover controller');
});
