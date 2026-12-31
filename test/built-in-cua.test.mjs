// Built-in Computer Use back-off tests (3.4.0): the pure mount decision, the
// host wiring in index.js (probe, lane gate, restart guard, status fields),
// the client's withdrawn-state rendering and the skill note. Wiring cases
// read the sources as text, like the rest of this suite. Run with `npm test`
// (node --test test/*.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopLaneMountState } from '../mcp/lane-backoff.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const indexSrc = readFileSync(join(ROOT, 'index.js'), 'utf8');
const clientSrc = readFileSync(join(ROOT, 'client.js'), 'utf8');
const skillSrc = readFileSync(join(ROOT, 'skills', 'arya-desktop', 'SKILL.md'), 'utf8');

/* ------------------------------------------------- mount decision (pure) */

test('desktopLaneMountState: no transition before the first mount pass', () => {
  // The startup probe can fire before mountMcpServers; the pass itself reads
  // builtInCuaEnabled, so replaying here would double-mount or withdraw early.
  assert.equal(desktopLaneMountState({ builtInCuaEnabled: true, desktopMounted: true, mountReady: false }), null);
  assert.equal(desktopLaneMountState({ builtInCuaEnabled: true, desktopMounted: false, mountReady: false }), null);
  assert.equal(desktopLaneMountState({ builtInCuaEnabled: false, desktopMounted: false, mountReady: false }), null);
  assert.equal(desktopLaneMountState({ builtInCuaEnabled: false, desktopMounted: true, mountReady: false }), null);
});

test('desktopLaneMountState: built-in on withdraws a mounted desktop lane', () => {
  assert.equal(desktopLaneMountState({ builtInCuaEnabled: true, desktopMounted: true, mountReady: true }), 'unmount');
});

test('desktopLaneMountState: built-in on with an unmounted lane is a no-op', () => {
  assert.equal(desktopLaneMountState({ builtInCuaEnabled: true, desktopMounted: false, mountReady: true }), null);
});

test('desktopLaneMountState: built-in off restores an unmounted lane', () => {
  assert.equal(desktopLaneMountState({ builtInCuaEnabled: false, desktopMounted: false, mountReady: true }), 'mount');
});

test('desktopLaneMountState: built-in off with a mounted lane is a no-op', () => {
  assert.equal(desktopLaneMountState({ builtInCuaEnabled: false, desktopMounted: true, mountReady: true }), null);
});

/* ------------------------------------------------------- host wiring text */

test('index.js: the built-in probe injects cuaEnabled and converges the lane both ways', () => {
  assert.ok(indexSrc.includes("ctx.inject(['cuaEnabled']"), 'probe must inject cuaEnabled');
  assert.ok(indexSrc.includes('builtInCuaEnabled = true;'), 'probe activation sets the flag');
  assert.ok(indexSrc.includes('builtInCuaEnabled = false;'), 'probe disposal clears the flag');
  assert.ok(indexSrc.includes("syncDesktopLane(ctx, 'built-in-cua-on')"), 'activation converges the lane');
  assert.ok(indexSrc.includes("syncDesktopLane(ctx, 'built-in-cua-off')"), 'deactivation restores the lane');
  assert.ok(indexSrc.includes("'arya-computer-use: built-in CUA probe'"), 'the probe effect carries a label');
});

test('index.js: the mount pass skips the desktop lane while the built-in is on', () => {
  assert.ok(indexSrc.includes("laneKeyOf(lane.serverName) !== 'desktop' || !builtInCuaEnabled"), 'lane filter');
  assert.ok(indexSrc.includes('desktopSuppressed: builtInCuaEnabled'), 'status flag follows the probe');
});

test('index.js: syncDesktopLane disposes the handle on withdraw and re-registers on restore', () => {
  assert.ok(indexSrc.includes('function syncDesktopLane(ctx, reason)'), 'sync exists');
  assert.ok(indexSrc.includes("if (action === 'unmount')"), 'unmount branch');
  assert.ok(indexSrc.includes('laneHandles.desktop = null;'), 'handle cleared before dispose');
  assert.ok(indexSrc.includes('mcpRuntime.manager.register(lane.serverName, {'), 'manager re-registration');
  assert.ok(indexSrc.includes('laneHandles.desktop = ctx.plugin(mcpRuntime.bridge, {'), 'fallback re-registration');
  assert.ok(indexSrc.includes('laneState.needsRestart.desktop = true'), 'failure marks needsRestart');
});

test('index.js: restartLane refuses a withdrawn desktop lane instead of restarting nothing', () => {
  assert.ok(indexSrc.includes('if (lane === "desktop" && builtInCuaEnabled)') || indexSrc.includes("if (lane === 'desktop' && builtInCuaEnabled)"), 'restart guard');
  assert.ok(indexSrc.includes("reason: 'suppressed'"), 'guard result reason');
});

test('index.js: per-lane handles are recorded, disposed on unload and on failure', () => {
  assert.ok(indexSrc.includes('const laneHandles = { desktop: null, browser: null };'), 'handles state');
  assert.ok(indexSrc.includes('laneHandles[laneKeyOf(lane.serverName)] = disposers[disposers.length - 1];'), 'manager disposer recorded per lane');
  assert.ok(indexSrc.includes('function disposeLaneHandles()'), 'dispose helper');
  assert.ok(indexSrc.includes('ctx.effect(() => () => { disposeLaneHandles(); }'), 'unload disposes handles');
});

test('index.js: the status route reports the built-in back-off state', () => {
  assert.ok(indexSrc.includes('builtInCua: { present: builtInCuaPresent, enabled: builtInCuaEnabled }'), 'status payload');
  assert.ok(indexSrc.includes("ctx.reflect.get('cuaEnabled')"), 'presence probe (value, not check)');
});

/* --------------------------------------------------------- client text */

test('client.js: both locales carry every suppressed string', () => {
  for (const key of ['statusDesktopSuppressed', 'builtInCuaChip', 'laneSuppressed', 'builtInCuaRestartNote', 'builtInCuaDesktopNotice']) {
    const hits = clientSrc.split(key + ':').length - 1;
    assert.equal(hits, 2, key + ' must be defined in both the zh and en tables');
  }
});

test('client.js: the desktop UI renders the withdrawn state, not a failure', () => {
  assert.ok(clientSrc.includes("'desktop:suppressed'"), 'header chip state');
  assert.ok(clientSrc.includes('status.mcp.desktopSuppressed'), 'suppression read from the status route');
  assert.ok(clientSrc.includes("'data-arya-built-in-cua-notice'"), 'desktop tab notice');
  assert.ok(clientSrc.includes('disabled: !canRestart || desktopSuppressed'), 'restart buttons disabled while suppressed');
  assert.ok(clientSrc.includes("tr('builtInCuaChip')"), 'status card chip');
});

/* ------------------------------------------------------------- skill text */

test('SKILL.md: the built-in Computer Use back-off is documented', () => {
  assert.ok(skillSrc.includes('## Built-in Computer Use owns the desktop when it is on'), 'section exists');
  assert.ok(skillSrc.includes('no browser control'), 'the built-in has no browser control');
  assert.ok(skillSrc.includes('mcp__arya_desktop__*'), 'names the withdrawn tools');
});