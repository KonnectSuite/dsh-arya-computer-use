// 3.1.0 post-release regression (rework #8): a click on a control that calls
// window.open() with no URL makes agent-browser 0.45.1 activate the new about:blank
// popup tab. The live view, the hub's step snapshots and the agent's own screenshot
// tool then all show an empty white tab titled "blank".
// These tests pin the hub's bounded switch back to the tab the agent was working on:
// it waits a settle window, asks the popup whether it has content (a page that
// opened an empty popup and wrote words into it keeps that popup active as a real
// page), and switches back once only for a popup that is still an empty document.
// A blank-tab frame is never stored as a chat snapshot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createLiveHub, isBlankTabUrl, popupContentLength, TAB_INTENT_TOOLS, TAB_INTENT_GRACE_MS,
  BLANK_RECOVER_SETTLE_MS, POPUP_CONTENT_EVAL,
} from '../mcp/live-hub.mjs';
import { DEFAULT_SETTINGS } from '../mcp/settings.mjs';

const REAL = 'file:///C:/work/turtle-world.html';
const TITLE = 'Turtle World Voxel';
const pngish = Buffer.from('RIFF....WEBPfakeimagebytes'.repeat(4)).toString('base64');
const tabsMsg = (tabs) => ({ type: 'tabs', tabs });
const SETTLE = 40; // test settle window (real timers); production default is BLANK_RECOVER_SETTLE_MS
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const afterSettle = () => wait(SETTLE * 6);
const EVAL = ['eval', POPUP_CONTENT_EVAL, '--json'];

function makeHub(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'arya-blank-'));
  const calls = [];
  const popupBody = { length: 0 }; // characters the active popup's body holds (0 = empty about:blank)
  const evalOk = { value: true };
  let t = 1_000_000;
  const cli = (args) => {
    calls.push(args);
    if (args[0] === 'tab') return { ok: true, json: { data: { tabId: args[1] } } };
    if (args[0] === 'eval') return evalOk.value ? { ok: true, json: { data: { result: popupBody.length } } } : { ok: false, json: null };
    return { ok: false, json: null };
  };
  const hub = createLiveHub({
    controlDir: dir,
    // live view off here only so noteBrowserStep never starts a real stream; the
    // stream messages are fed directly, exactly as the WebSocket handler receives them.
    getSettings: () => ({ ...DEFAULT_SETTINGS, liveViewEnabled: false }),
    cli,
    now: () => t,
    blankRecoverSettleMs: opts.settleMs ?? SETTLE,
  });
  hub._test.setWs({ readyState: 1, sent: [], send(v) { this.sent.push(v); } });
  return { hub, calls, popupBody, evalOk, tick: (ms = 1000) => { t += ms; return t; } };
}

const auditLines = (hub) => {
  const f = join(hub.dirs.liveDir, 'audit.ndjson');
  return existsSync(f) ? readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean) : [];
};
const popupTabs = (popupUrl = 'about:blank', popupTitle = 'about:blank') => tabsMsg([
  { tabId: 't1', active: false, title: TITLE, url: REAL },
  { tabId: 't2', active: true, title: popupTitle, url: popupUrl },
]);
const realActive = () => tabsMsg([
  { tabId: 't1', active: true, title: TITLE, url: REAL },
  { tabId: 't2', active: false, title: 'about:blank', url: 'about:blank' },
]);

test('rework8: only about:blank variants count as a blank popup tab; content length is read from the eval answer', () => {
  assert.equal(isBlankTabUrl('about:blank'), true);
  assert.equal(isBlankTabUrl(' about:blank '), true);
  assert.equal(isBlankTabUrl('ABOUT:BLANK'), true);
  assert.equal(isBlankTabUrl('about:blank#top'), true);
  assert.equal(isBlankTabUrl(''), false, 'state before any tabs message is not a blank tab');
  assert.equal(isBlankTabUrl(null), false);
  assert.equal(isBlankTabUrl(REAL), false);
  assert.equal(isBlankTabUrl('https://example.com/'), false);
  assert.equal(isBlankTabUrl('about:srcdoc'), false);

  assert.equal(popupContentLength({ ok: true, json: { data: { result: 0 } } }), 0, 'an empty about:blank body');
  assert.equal(popupContentLength({ ok: true, json: { data: { result: 38 } } }), 38, 'a popup the page wrote into');
  assert.equal(popupContentLength({ ok: true, json: { data: { result: '12' } } }), 12);
  assert.equal(popupContentLength({ ok: false, json: null }), -1, 'no answer from the CLI');
  assert.equal(popupContentLength({ ok: true, json: { data: {} } }), -1);
});

test('rework8: an empty popup tab is switched back once, and only after the settle window', async () => {
  const { hub, calls, tick } = makeHub();
  hub._test.emitStream(tabsMsg([{ tabId: 't1', active: true, title: TITLE, url: REAL }]));
  assert.equal(hub.state.stream.title, TITLE);
  assert.equal(hub.state.stream.url, REAL);
  assert.equal(hub.state.stream.lastRealTabId, 't1');
  assert.equal(calls.length, 0);

  // the agent's click opens an about:blank popup; agent-browser reports it active
  hub.noteBrowserStep({ name: 'mcp__arya_browser__agent_browser_click' });
  tick(300);
  hub._test.emitStream(popupTabs());
  assert.deepEqual(calls, [], 'nothing is decided while the page may still be filling the popup');
  assert.equal(hub.state.stream.blankPending?.tabId, 't2');
  assert.equal(hub.state.stream.url, 'about:blank', 'the status was honest while the popup was active');

  await afterSettle();
  assert.deepEqual(calls, [EVAL, ['tab', 't1', '--json']], 'asked the popup whether it has content, then one switch back to the tab the agent was working on');
  assert.equal(hub.state.stream.blankRecover.tabId, 't2');
  assert.equal(hub.state.stream.blankRecover.outcome, 'still_blank');
  assert.ok(auditLines(hub).some((l) => l.includes('stream.blank_tab_recover') && l.includes('"from":"t2"') && l.includes('"to":"t1"')));

  // more tabs chatter while the popup is still reported active never loops the CLI
  hub._test.emitStream(popupTabs());
  await afterSettle();
  assert.equal(calls.length, 2, 'never twice for the same popup tab');

  // the switch back lands: the real page is active again and the stream title is back
  hub._test.emitStream(realActive());
  assert.equal(hub.state.stream.title, TITLE);
  assert.equal(hub.state.stream.url, REAL);

  // a second, later popup (new tab id) is caught once too
  hub.noteBrowserStep({ name: 'mcp__arya_browser__agent_browser_click' });
  tick(300);
  hub._test.emitStream(tabsMsg([
    { tabId: 't1', active: false, title: TITLE, url: REAL },
    { tabId: 't2', active: false, title: 'about:blank', url: 'about:blank' },
    { tabId: 't3', active: true, title: 'about:blank', url: 'about:blank' },
  ]));
  await afterSettle();
  assert.deepEqual(calls, [EVAL, ['tab', 't1', '--json'], EVAL, ['tab', 't1', '--json']]);
});

test('rework8: a popup the page fills at once (window.open + document.write) is left active as a real page', async () => {
  const { hub, calls, popupBody, tick } = makeHub();
  hub._test.emitStream(tabsMsg([{ tabId: 't1', active: true, title: TITLE, url: REAL }]));
  hub.noteBrowserStep({ name: 'mcp__arya_browser__agent_browser_click' });
  tick(300);
  // the page wrote a receipt into the popup: still about:blank, title set, body has 38 characters
  popupBody.length = 38;
  hub._test.emitStream(popupTabs('about:blank', 'Order receipt'));
  await afterSettle();
  assert.deepEqual(calls, [EVAL], 'asked once whether the popup has content, never switched away');
  assert.equal(hub.state.stream.activeTabId, 't2');
  assert.equal(hub.state.stream.title, 'Order receipt');
  assert.equal(hub.state.stream.lastRealTabId, 't2', 'the filled popup is now the tab the agent is working on');
  assert.equal(hub.state.stream.blankRecover.outcome, 'popup_has_content');
  assert.ok(auditLines(hub).some((l) => l.includes('stream.blank_tab_popup_kept') && l.includes('"content":38')));
  assert.ok(!auditLines(hub).some((l) => l.includes('stream.blank_tab_recover')), 'no recovery was recorded');

  // repeating tabs chatter for the kept popup never probes or switches it again
  hub._test.emitStream(popupTabs('about:blank', 'Order receipt'));
  await afterSettle();
  assert.equal(calls.length, 1);
});

test('rework8: a popup that navigates to a real page within the settle window is left active and never probed', async () => {
  const { hub, calls, tick } = makeHub();
  hub._test.emitStream(tabsMsg([{ tabId: 't1', active: true, title: TITLE, url: REAL }]));
  hub.noteBrowserStep({ name: 'mcp__arya_browser__agent_browser_click' });
  tick(300);
  hub._test.emitStream(popupTabs('about:blank', ''));
  tick(200);
  // the popup loads its real page before the settle window ends
  hub._test.emitStream(tabsMsg([
    { tabId: 't1', active: false, title: TITLE, url: REAL },
    { tabId: 't2', active: true, title: 'Checkout', url: 'https://shop.example/checkout' },
  ]));
  assert.equal(hub.state.stream.blankPending, null, 'the pending recovery was cancelled');
  await afterSettle();
  assert.deepEqual(calls, [], 'no probe and no switch for a popup that became a real page');
  assert.equal(hub.state.stream.lastRealTabId, 't2');
  assert.equal(hub.state.stream.url, 'https://shop.example/checkout');
});

test('rework8: when the content probe fails the hub still switches back (same as before)', async () => {
  const { hub, calls, evalOk, tick } = makeHub();
  hub._test.emitStream(tabsMsg([{ tabId: 't1', active: true, title: TITLE, url: REAL }]));
  hub.noteBrowserStep({ name: 'mcp__arya_browser__agent_browser_click' });
  tick(300);
  evalOk.value = false;
  hub._test.emitStream(popupTabs());
  await afterSettle();
  assert.deepEqual(calls, [EVAL, ['tab', 't1', '--json']]);
  assert.equal(hub.state.stream.blankRecover.outcome, 'still_blank');
});

test('rework8: a blank tab the agent asked for (tab new / tab switch / click with newTab) is never undone', async () => {
  assert.ok(TAB_INTENT_TOOLS.has('tab_new') && TAB_INTENT_TOOLS.has('tab_switch') && TAB_INTENT_TOOLS.has('tab'));
  const execs = [
    { name: 'mcp__arya_browser__agent_browser_tab_new' },
    { name: 'mcp__arya_browser__agent_browser_tab_switch' },
    { name: 'mcp__arya_browser__agent_browser_tab' },
    { name: 'mcp__arya_browser__agent_browser_click', arguments: { selector: '#x', newTab: true } },
    { name: 'mcp__arya_browser__agent_browser_click', arguments: JSON.stringify({ selector: '#x', new_tab: true }) },
  ];
  for (const exec of execs) {
    const { hub, calls, tick } = makeHub();
    hub._test.emitStream(tabsMsg([{ tabId: 't1', active: true, title: TITLE, url: REAL }]));
    hub.noteBrowserStep(exec);
    tick(200);
    hub._test.emitStream(tabsMsg([
      { tabId: 't1', active: false, title: TITLE, url: REAL },
      { tabId: 't2', active: true, title: '', url: 'about:blank' },
    ]));
    await afterSettle();
    assert.deepEqual(calls, [], 'not undone: ' + exec.name);
    assert.equal(hub.state.stream.lastRealTabId, 't1', 'still remembers the real tab: ' + exec.name);
    assert.equal(hub.state.stream.blankPending, null, 'nothing was scheduled: ' + exec.name);
  }
});

test('rework8: the tab-tool grace only covers the tool that just ran', async () => {
  const { hub, calls, tick } = makeHub();
  hub._test.emitStream(tabsMsg([{ tabId: 't1', active: true, title: TITLE, url: REAL }]));
  hub.noteBrowserStep({ name: 'mcp__arya_browser__agent_browser_tab_new' });
  tick(TAB_INTENT_GRACE_MS + 1);
  hub._test.emitStream(popupTabs());
  await afterSettle();
  assert.deepEqual(calls, [EVAL, ['tab', 't1', '--json']]);
});

test('rework8: never switches tabs while the person is in control, or when there is no real tab to return to', async () => {
  // the person holds control (Take control): the view is theirs until they hand back
  const a = makeHub();
  a.hub._test.emitStream(tabsMsg([{ tabId: 't1', active: true, title: TITLE, url: REAL }]));
  assert.equal(a.hub.takeControl('s1').ok, true);
  a.hub._test.emitStream(popupTabs());
  await afterSettle();
  assert.deepEqual(a.calls, [], 'no probe and no switch while the person holds control');
  a.hub.releaseLease('s1');

  // the person takes control while the settle timer is still waiting: the pending switch is dropped
  const d = makeHub();
  d.hub._test.emitStream(tabsMsg([{ tabId: 't1', active: true, title: TITLE, url: REAL }]));
  d.hub.noteBrowserStep({ name: 'mcp__arya_browser__agent_browser_click' });
  d.tick(300);
  d.hub._test.emitStream(popupTabs());
  assert.equal(d.hub.state.stream.blankPending?.tabId, 't2', 'scheduled while nobody was in control');
  assert.equal(d.hub.takeControl('s1').ok, true);
  await afterSettle();
  assert.deepEqual(d.calls, [], 'dropped when the person took control before it fired');
  assert.equal(d.hub.state.stream.blankPending, null);

  // fresh session whose first tab is about:blank: nothing real to go back to
  const b = makeHub();
  b.hub._test.emitStream(tabsMsg([{ tabId: 't1', active: true, title: 'about:blank', url: 'about:blank' }]));
  await afterSettle();
  assert.deepEqual(b.calls, []);
  assert.equal(b.hub.state.stream.lastRealTabId, null);

  // the real tab was closed; only blank tabs remain
  const c = makeHub();
  c.hub._test.emitStream(tabsMsg([{ tabId: 't1', active: true, title: TITLE, url: REAL }]));
  c.hub._test.emitStream(tabsMsg([{ tabId: 't9', active: true, title: 'about:blank', url: 'about:blank' }]));
  await afterSettle();
  assert.deepEqual(c.calls, []);
});

test('rework8: a frame drawn on the blank popup tab is never saved as a chat snapshot', async () => {
  const { hub, calls, tick } = makeHub();
  hub._test.emitStream(tabsMsg([{ tabId: 't1', active: true, title: TITLE, url: REAL }]));
  hub._test.emitStream({ type: 'frame', seq: 1, data: pngish, metadata: { deviceWidth: 1264, deviceHeight: 625 } });
  assert.equal(hub.state.frame.blankTab, false, 'a frame on the real page is usable');
  const good = hub.captureSnapshot('step', { sessionId: 's1', caption: TITLE });
  assert.ok(good && good.source === 'frame' && good.w === 1264);

  // popup steals the view; the blank white frame arrives right after the tabs message
  tick(200);
  hub.noteBrowserStep({ name: 'mcp__arya_browser__agent_browser_click' });
  hub._test.emitStream(popupTabs());
  hub._test.emitStream({ type: 'frame', seq: 2, data: pngish, metadata: { deviceWidth: 1264, deviceHeight: 625 } });
  assert.equal(hub.state.frame.blankTab, true, 'the frame captured on about:blank is marked blank');

  // the very next snapshot request must not reuse that blank frame: it falls back to the CLI
  calls.length = 0;
  const bad = hub.captureSnapshot('step', { sessionId: 's1', caption: 'about:blank' });
  assert.equal(bad, null, 'no snapshot is stored from the blank-tab frame (the fake CLI writes no file)');
  assert.equal(calls[0][0], 'screenshot', 'fell back to the CLI screenshot on the recovered tab');
  assert.deepEqual(calls[0].slice(2), ['--json']);

  // the settle window ends, the switch back lands and a real frame arrives: frames are used again
  await afterSettle();
  hub._test.emitStream(realActive());
  hub._test.emitStream({ type: 'frame', seq: 3, data: pngish, metadata: { deviceWidth: 1264, deviceHeight: 625 } });
  assert.equal(hub.state.frame.blankTab, false);
  const again = hub.captureSnapshot('step', { sessionId: 's1', caption: TITLE });
  assert.ok(again && again.source === 'frame' && again.w === 1264);
});

test('rework8: the production settle window is a short wait, not an immediate switch', () => {
  assert.ok(BLANK_RECOVER_SETTLE_MS >= 800 && BLANK_RECOVER_SETTLE_MS <= 3000, 'waits long enough for a document.write popup to fill, short enough that an empty popup is recovered quickly');
});
