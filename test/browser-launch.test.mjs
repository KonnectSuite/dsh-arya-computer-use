// 2.4.1 — Windows browser-lane launch.
//
// Chrome 158 started headless from a fresh temp profile hands over to a new
// browser process and the first chrome.exe exits 0 about 70 ms in (the
// DevTools port is written a moment later); agent-browser 0.45.1 watches only
// that direct child and fails the open with "Chrome exited early (exit code:
// 0) without a DevTools endpoint". The relay's browserEnv() now passes
// --do-not-de-elevate in AGENT_BROWSER_ARGS, so Chrome keeps the process it
// started and the lane starts normally. The first test pins the env wiring;
// the second starts the REAL agent-browser with that env (no shell overrides)
// and needs open → snapshot → screenshot → click → snapshot to work.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserEnv, DE_ELEVATE_ARG } from '../mcp/policy-relay.mjs';
import { runAgentBrowser } from '../mcp/browser-data.mjs';

test('2.4.1 Windows launch: browserEnv adds --do-not-de-elevate to AGENT_BROWSER_ARGS (merged with a machine value, never twice); other platforms untouched', () => {
  assert.equal(DE_ELEVATE_ARG, '--do-not-de-elevate');
  const fresh = browserEnv({}, {});
  if (process.platform === 'win32') {
    assert.equal(fresh.AGENT_BROWSER_ARGS, '--do-not-de-elevate');
    assert.equal(browserEnv({}, { AGENT_BROWSER_ARGS: '--no-sandbox' }).AGENT_BROWSER_ARGS, '--no-sandbox,--do-not-de-elevate', 'a value the machine already sets is kept');
    assert.equal(browserEnv({}, { AGENT_BROWSER_ARGS: '--no-sandbox,--do-not-de-elevate' }).AGENT_BROWSER_ARGS, '--no-sandbox,--do-not-de-elevate', 'never added twice');
  } else {
    assert.equal(fresh.AGENT_BROWSER_ARGS, undefined);
    assert.equal(browserEnv({}, { AGENT_BROWSER_ARGS: '--no-sandbox' }).AGENT_BROWSER_ARGS, '--no-sandbox');
  }
  const base = {};
  browserEnv({}, base);
  assert.deepEqual(base, {}, "the caller's base env is not mutated");
  assert.equal('AGENT_BROWSER_RESTORE' in fresh, false, 'no server-wide restore key (2.4.0 stays)');
});

test('2.4.1 Windows default launch: the env the relay builds starts the real agent-browser 0.45.1 — open, snapshot, screenshot, click, snapshot again', async (t) => {
  if (process.platform !== 'win32') return t.skip('Windows-only: Chrome relaunches itself when started headless from a fresh profile');
  // Default launch: whatever AGENT_BROWSER_* this shell happens to carry is dropped first.
  const base = { ...process.env };
  for (const key of Object.keys(base)) if (/^AGENT_BROWSER_/i.test(key)) delete base[key];
  const session = 'r241test' + Date.now().toString(36);
  const env = browserEnv({ browserSession: session }, base);
  assert.equal(env.AGENT_BROWSER_ARGS, '--do-not-de-elevate');
  const run = (args) => runAgentBrowser(args, { env, timeoutMs: 90000 });
  const dir = mkdtempSync(join(tmpdir(), 'arya-launch-'));
  const png = join(dir, 'shot.png');
  const url = `data:text/html,<title>R241</title><h1>Hi</h1><button id=go onclick="document.getElementById('out').textContent='clicked'">Go</button><p id=out>none</p>`;
  try {
    const open = run(['--session', session, 'open', url, '--json']);
    if (open.unavailable) return t.skip('agent-browser is not installed here');
    assert.equal(open.ok, true, 'open must start Chrome and load the page: ' + (open.json?.error || 'no error text'));
    assert.equal(open.json.data.title, 'R241');
    assert.equal(open.json.data.lifecycle.effectiveLaunch.browserLaunched, true);

    const snap = run(['--session', session, 'snapshot', '--json']);
    assert.equal(snap.ok, true, snap.json?.error || 'snapshot failed');
    assert.match(snap.json.data.snapshot, /heading "Hi" \[level=1, ref=e1\]/);
    const refs = snap.json.data.refs || {};
    const ref = Object.keys(refs).find((k) => refs[k].role === 'button');
    assert.ok(ref, 'the snapshot names the button ref');
    assert.equal(refs[ref].name, 'Go');

    const shot = run(['--session', session, 'screenshot', png, '--json']);
    assert.equal(shot.ok, true, shot.json?.error || 'screenshot failed');
    assert.ok(existsSync(png) && statSync(png).size > 1000, 'the screenshot is a real PNG on disk');

    const click = run(['--session', session, 'click', '@' + ref, '--json']);
    assert.equal(click.ok, true, click.json?.error || 'click failed');

    const after = run(['--session', session, 'snapshot', '--json']);
    assert.equal(after.ok, true, after.json?.error || 'snapshot failed');
    assert.match(after.json.data.snapshot, /StaticText "clicked"/, 'the click reached the page');
  } finally {
    try { run(['--session', session, 'close', '--json']); } catch { /* best effort */ }
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
});
