// 2.4.3 — Allowed domains and Remember browser sessions.
//
// agent-browser 0.45.1 refuses an allowlist together with a restore replay:
//   Auto-launch failed: --allowed-domains is not supported with --restore because
//   saved state can replay origins before agent-browser can verify they are in the
//   allowlist
// (measured here: AGENT_BROWSER_ALLOWED_DOMAINS=example.com with restore:true on
// agent_browser_open fails with that text; the same open without restore returns
// the page). Since 2.4.0 the relay injected restore:true on every open while
// Remember browser sessions was on (the default), so a vault with Allowed domains
// set could not open a page at all. Remember is therefore off while Allowed
// domains is set: rememberRestoreEnabled() is the one gate the relay reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rememberRestoreEnabled, createPolicyRelay } from '../mcp/policy-relay.mjs';
import { DEFAULT_SETTINGS } from '../mcp/settings.mjs';

const ROOT = join(import.meta.dirname, '..');

test('2.4.3 Remember gate: on by default; off when Remember is off, when attached over CDP, and while Allowed domains is set', () => {
  assert.equal(rememberRestoreEnabled({}), true, 'Remember browser sessions is on by default');
  assert.equal(rememberRestoreEnabled({ ...DEFAULT_SETTINGS }), true, 'the shipped defaults keep Remember on');
  assert.equal(rememberRestoreEnabled({ browserRememberSessions: false }), false);
  assert.equal(rememberRestoreEnabled({ browserCdp: '9222' }), false, "attached to the person's own browser: no restore");
  assert.equal(rememberRestoreEnabled({ browserAllowedDomains: 'example.com' }), false, 'an allowlist refuses a restore replay');
  assert.equal(rememberRestoreEnabled({ browserAllowedDomains: 'example.com, *.docs.example.com' }), false);
  assert.equal(rememberRestoreEnabled({ browserRememberSessions: true, browserAllowedDomains: 'example.com' }), false);
  assert.equal(rememberRestoreEnabled({ browserAllowedDomains: '' }), true);
  assert.equal(rememberRestoreEnabled({ browserAllowedDomains: '   ' }), true, 'blank is not a list');
  assert.equal(rememberRestoreEnabled({ browserAllowedDomains: ' , ', browserCdp: '' }), true);
});

test('2.4.3 relay: with Allowed domains set no restore:true is injected on open or tab_new; with the defaults it is; a caller explicit restore is left alone', () => {
  function sentWith(settings) {
    const sent = [];
    const relay = createPolicyRelay({ lane: 'browser', child: { stdin: { write(line) { sent.push(JSON.parse(line)); }, end() {} } }, restore: () => rememberRestoreEnabled(settings), write: () => {} });
    relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'agent_browser_open', arguments: { url: 'https://example.com/', session: 'login-v-abc' } } }) + '\n');
    relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'agent_browser_tab_new', arguments: { url: 'https://example.com/', session: 'login-v-abc' } } }) + '\n');
    return sent;
  }
  const allowed = sentWith({ ...DEFAULT_SETTINGS, browserAllowedDomains: 'example.com' });
  assert.equal('restore' in allowed.find((m) => m.id === 1).params.arguments, false, 'no restore on open while Allowed domains is set');
  assert.equal('restore' in allowed.find((m) => m.id === 2).params.arguments, false, 'no restore on tab_new either');
  const open = sentWith({ ...DEFAULT_SETTINGS });
  assert.equal(open.find((m) => m.id === 1).params.arguments.restore, true, 'Remember on: restore:true on open as in 2.4.0');
  assert.equal(open.find((m) => m.id === 2).params.arguments.restore, true);

  const explicit = [];
  const relay = createPolicyRelay({ lane: 'browser', child: { stdin: { write(line) { explicit.push(JSON.parse(line)); }, end() {} } }, restore: true, write: () => {} });
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'agent_browser_open', arguments: { url: 'https://example.com/', session: 's', restore: false } } }) + '\n');
  assert.equal(explicit.find((m) => m.id === 3).params.arguments.restore, false, "a caller's explicit restore is not overwritten");
});

test('2.4.3 wiring: main() takes the Remember decision from rememberRestoreEnabled(readSettings()), and the relay never assigns a server-wide restore key', () => {
  const src = readFileSync(join(ROOT, 'mcp', 'policy-relay.mjs'), 'utf8');
  assert.ok(src.includes('if (!rememberRestoreEnabled(now)) return false;'), 'Remember off still refuses a restore');
  assert.ok(src.includes('if (!laneProfilesEnabled(now)) return true;'), 'the old snapshot mode (explicit profile / state file) still restores as before');
  assert.ok(src.includes('try { return laneSeedPending(now, key); } catch { return false; }'), '3.3.0: with persistent profiles restore only happens once to seed a fresh profile');
  assert.equal(/\benv\.AGENT_BROWSER_RESTORE\s*=(?!=)/.test(src), false, 'AGENT_BROWSER_RESTORE is only ever deleted, never set');
  assert.ok(src.includes('delete env.AGENT_BROWSER_RESTORE;'), 'a stray machine value is still removed');
});
