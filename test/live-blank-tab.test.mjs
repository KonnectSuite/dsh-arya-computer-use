// 3.1.0 post-release regression (rework #8): a click on a control that calls
// window.open() with no URL makes agent-browser 0.45.1 activate the new about:blank
// popup tab. The live view, the hub's step snapshots and the agent's own screenshot
// tool then all show an empty white tab titled "blank".
// These tests pin the hub's bounded switch back to the tab the agent was working on,
// and that a blank-tab frame is never stored as a chat snapshot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLiveHub, isBlankTabUrl, TAB_INTENT_TOOLS, TAB_INTENT_GRACE_MS } from '../mcp/live-hub.mjs';
import { DEFAULT_SETTINGS } from '../mcp/settings.mjs';

const REAL = 'file:///C:/work/turtle-world.html';
const TITLE = 'Turtle World Voxel';
const pngish = Buffer.from('RIFF....WEBPfakeimagebytes'.repeat(4)).toString('base64');
const tabsMsg = (tabs) => ({ type: 'tabs', tabs });

function makeHub() {
  const dir = mkdtempSync(join(tmpdir(), 'arya-blank-'));
  const calls = [];
  let t = 1_000_000;
  const cli = (args) => {
    calls.push(args);
    if (args[0] === 'tab') return { ok: true, json: { data: { tabId: args[1] } } };
    return { ok: false, json: null };
  };
  const hub = createLiveHub({
    controlDir: dir,
    // live view off here only so noteBrowserStep never starts a real stream; the
    // stream messages are fed directly, exactly as the WebSocket handler receives them.
    getSettings: () => ({ ...DEFAULT_SETTINGS, liveViewEnabled: false }),
    cli,
    now: () => t,
  });
  hub._test.setWs({ readyState: 1, sent: [], send(v) { this.sent.push(v); } });
  return { hub, calls, tick: (ms = 1000) => { t += ms; return t; } };
}

test('rework8: only about:blank variants count as a blank popup tab', () => {
  assert.equal(isBlankTabUrl('about:blank'), true);
  assert.equal(isBlankTabUrl(' about:blank '), true);
  assert.equal(isBlankTabUrl('ABOUT:BLANK'), true);
  assert.equal(isBlankTabUrl('about:blank#top'), true);
  assert.equal(isBlankTabUrl(''), false, 'state before any tabs message is not a blank tab');
  assert.equal(isBlankTabUrl(null), false);
  assert.equal(isBlankTabUrl(REAL), false);
  assert.equal(isBlankTabUrl('https://example.com/'), false);
  assert.equal(isBlankTabUrl('about:srcdoc'), false);
});

test('rework8: a blank popup tab that steals the active tab switches the session back once to the real page', () => {
  const { hub, calls, tick } = makeHub();
  hub._test.emitStream(tabsMsg([{ tabId: 't1', active: true, title: TITLE, url: REAL }]));
  assert.equal(hub.state.stream.title, TITLE);
  assert.equal(hub.state.stream.url, REAL);
  assert.equal(hub.state.stream.lastRealTabId, 't1');
  assert.equal(calls.length, 0);

  // the agent's click opens an about:blank popup; agent-browser reports it active
  hub.noteBrowserStep({ name: 'mcp__arya_browser__agent_browser_click' });
  tick(300);
  hub._test.emitStream(tabsMsg([
    { tabId: 't1', active: false, title: TITLE, url: REAL },
    { tabId: 't2', active: true, title: 'about:blank', url: 'about:blank' },
  ]));
  assert.deepEqual(calls, [['tab', 't1', '--json']], 'one switch back to the tab the agent was working on');
  assert.equal(hub.state.stream.blankRecover.tabId, 't2');
  assert.equal(hub.state.stream.url, 'about:blank', 'the status was honest while the popup was active');

  // more tabs chatter while the popup is still reported active never loops the CLI
  hub._test.emitStream(tabsMsg([
    { tabId: 't1', active: false, title: TITLE, url: REAL },
    { tabId: 't2', active: true, title: 'about:blank', url: 'about:blank' },
  ]));
  assert.equal(calls.length, 1, 'never twice for the same popup tab');

  // the switch back lands: the real page is active again and the stream title is back
  hub._test.emitStream(tabsMsg([
    { tabId: 't1', active: true, title: TITLE, url: REAL },
    { tabId: 't2', active: false, title: 'about:blank', url: 'about:blank' },
  ]));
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
  assert.deepEqual(calls, [['tab', 't1', '--json'], ['tab', 't1', '--json']]);
});

test('rework8: a blank tab the agent asked for (tab new / tab switch / click with newTab) is never undone', () => {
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
    assert.deepEqual(calls, [], 'not undone: ' + exec.name);
    assert.equal(hub.state.stream.lastRealTabId, 't1', 'still remembers the real tab: ' + exec.name);
  }
});

test('rework8: the tab-tool grace only covers the tool that just ran', () => {
  const { hub, calls, tick } = makeHub();
  hub._test.emitStream(tabsMsg([{ tabId: 't1', active: true, title: TITLE, url: REAL }]));
  hub.noteBrowserStep({ name: 'mcp__arya_browser__agent_browser_tab_new' });
  tick(TAB_INTENT_GRACE_MS + 1);
  hub._test.emitStream(tabsMsg([
    { tabId: 't1', active: false, title: TITLE, url: REAL },
    { tabId: 't2', active: true, title: 'about:blank', url: 'about:blank' },
  ]));
  assert.deepEqual(calls, [['tab', 't1', '--json']]);
});

test('rework8: never switches tabs while the person is in control, or when there is no real tab to return to', () => {
  // the person holds control (Take control): the view is theirs until they hand back
  const a = makeHub();
  a.hub._test.emitStream(tabsMsg([{ tabId: 't1', active: true, title: TITLE, url: REAL }]));
  assert.equal(a.hub.takeControl('s1').ok, true);
  a.hub._test.emitStream(tabsMsg([
    { tabId: 't1', active: false, title: TITLE, url: REAL },
    { tabId: 't2', active: true, title: 'about:blank', url: 'about:blank' },
  ]));
  assert.deepEqual(a.calls, []);
  a.hub.releaseLease('s1');

  // fresh session whose first tab is about:blank: nothing real to go back to
  const b = makeHub();
  b.hub._test.emitStream(tabsMsg([{ tabId: 't1', active: true, title: 'about:blank', url: 'about:blank' }]));
  assert.deepEqual(b.calls, []);
  assert.equal(b.hub.state.stream.lastRealTabId, null);

  // the real tab was closed; only blank tabs remain
  const c = makeHub();
  c.hub._test.emitStream(tabsMsg([{ tabId: 't1', active: true, title: TITLE, url: REAL }]));
  c.hub._test.emitStream(tabsMsg([{ tabId: 't9', active: true, title: 'about:blank', url: 'about:blank' }]));
  assert.deepEqual(c.calls, []);
});

test('rework8: a frame drawn on the blank popup tab is never saved as a chat snapshot', () => {
  const { hub, calls, tick } = makeHub();
  hub._test.emitStream(tabsMsg([{ tabId: 't1', active: true, title: TITLE, url: REAL }]));
  hub._test.emitStream({ type: 'frame', seq: 1, data: pngish, metadata: { deviceWidth: 1264, deviceHeight: 625 } });
  assert.equal(hub.state.frame.blankTab, false, 'a frame on the real page is usable');
  const good = hub.captureSnapshot('step', { sessionId: 's1', caption: TITLE });
  assert.ok(good && good.source === 'frame' && good.w === 1264);

  // popup steals the view; the blank white frame arrives right after the tabs message
  tick(200);
  hub.noteBrowserStep({ name: 'mcp__arya_browser__agent_browser_click' });
  hub._test.emitStream(tabsMsg([
    { tabId: 't1', active: false, title: TITLE, url: REAL },
    { tabId: 't2', active: true, title: 'about:blank', url: 'about:blank' },
  ]));
  hub._test.emitStream({ type: 'frame', seq: 2, data: pngish, metadata: { deviceWidth: 1264, deviceHeight: 625 } });
  assert.equal(hub.state.frame.blankTab, true, 'the frame captured on about:blank is marked blank');

  // the very next snapshot request must not reuse that blank frame: it falls back to the CLI
  calls.length = 0;
  const bad = hub.captureSnapshot('step', { sessionId: 's1', caption: 'about:blank' });
  assert.equal(bad, null, 'no snapshot is stored from the blank-tab frame (the fake CLI writes no file)');
  assert.equal(calls[0][0], 'screenshot', 'fell back to the CLI screenshot on the recovered tab');
  assert.deepEqual(calls[0].slice(2), ['--json']);

  // after the switch back lands and a real frame arrives, snapshots use frames again
  hub._test.emitStream(tabsMsg([
    { tabId: 't1', active: true, title: TITLE, url: REAL },
    { tabId: 't2', active: false, title: 'about:blank', url: 'about:blank' },
  ]));
  hub._test.emitStream({ type: 'frame', seq: 3, data: pngish, metadata: { deviceWidth: 1264, deviceHeight: 625 } });
  assert.equal(hub.state.frame.blankTab, false);
  const again = hub.captureSnapshot('step', { sessionId: 's1', caption: TITLE });
  assert.ok(again && again.source === 'frame' && again.w === 1264);
});
