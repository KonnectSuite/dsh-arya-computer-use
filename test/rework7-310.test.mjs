// 3.1.0 rework #7 regression: Take control returned the capability token inside lease.token,
// but the panel only read r.token, so token stayed null and every pointer/key event was dropped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const panel = readFileSync(join(root, 'mcp', 'live-panel.html'), 'utf8');
const hub = readFileSync(join(root, 'mcp', 'live-hub.mjs'), 'utf8');

test('rework7: take control reads the capability token from lease.token (take and 2 s renewal)', () => {
  assert.ok(panel.includes("token = (r.token || (r.lease && r.lease.token)) || null;"), 'takeControl and the renewal both use the lease.token fallback');
  assert.equal(panel.includes('token = r.token || null;'), false, 'the top-level-only read is gone');
  assert.equal((panel.match(/r\.lease && r\.lease\.token/g) || []).length, 2, 'both sites read the nested token');
  assert.ok(/return \{ ok: true, lease: \{ \.\.\.leasePublic\(\), token:/.test(hub), 'hub response keeps token inside lease');
});

test('rework7: enqueue only runs when controlled and a token exists (so the stored token must be non-null)', () => {
  assert.ok(panel.includes('if (!controlled || !(token || null)) return chain;'));
  assert.ok(panel.includes("const r = await post('/control', { action: 'take', session });"));
  assert.ok(panel.includes("token = (r.token || (r.lease && r.lease.token)) || null; render(); $('viewport').focus();"));
});