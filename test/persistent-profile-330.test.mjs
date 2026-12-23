// 3.3.0 — per-lane persistent Chrome profiles (with the credentials-only vault
// 3.3.0 already on this branch).
//
// What changed and why: 2.4.0-3.2.x "Remember browser sessions" saved a partial
// state snapshot (cookies + web storage) and restored it into a brand-new temp
// Chrome profile on every run. IndexedDB, service workers, HTTP auth, the
// cookies of other domains in an SSO hop, and device bindings were lost, so
// Microsoft/Outlook, Infor CSD and others asked for a password again.
//
// 3.3.0 gives every browser lane (default, an explicit session, a login-v-*
// vault lane) its own persistent Chrome user-data-dir under
// ~/.agent-browser/profiles/<namespace part>/<lane part>/, passed to that
// lane's own agent-browser MCP child through AGENT_BROWSER_PROFILE (0.45.1
// refuses --profile in tool arguments). Snapshot restore is switched OFF in
// that mode (measured: it overwrote a newer profile cookie with the older
// snapshot), except for one seeding replay into a brand-new profile that still
// has an old snapshot on disk. Old snapshot files are never deleted here.
//
// The last test is a REAL browser test (agent-browser 0.45.1 + Chrome): a
// long-lived HttpOnly cookie, localStorage and IndexedDB survive close + a new
// process, a 2-second cookie expires, and a second lane sees none of it. Its
// pages come from a child process because runAgentBrowser is spawnSync.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import {
  browserArgs, browserEnv, rememberRestoreEnabled, createPolicyRelay,
  laneProfilesEnabled, laneProfileDir, browserProfileDir, profileDirPart, laneProfileRoot,
  ensureLaneProfile, laneNameOf, savedStateForLane, laneSeedPending, markLaneSeeded, LANE_SEED_MARKER,
} from '../mcp/policy-relay.mjs';
import { browserDataStatus, clearBrowserData, runAgentBrowser } from '../mcp/browser-data.mjs';

const tempDir = () => mkdtempSync(join(tmpdir(), 'arya-persist330-'));
const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

/* ------------------------------------------------------ profile directories */

test('3.3.0 lane profiles: one deterministic private directory per lane, never shared, off when Remember cannot work', () => {
  const home = 'C:\\Users\\demo';
  const settings = { browserRememberSessions: true };
  assert.equal(laneProfilesEnabled({}) , true, 'on by default with Remember browser sessions');
  assert.equal(laneProfilesEnabled({ ...settings }), true);
  assert.equal(laneProfilesEnabled({ browserRememberSessions: false }), false, 'Remember off keeps the old behaviour');
  assert.equal(laneProfilesEnabled({ browserProfile: 'C:\\own-profile' }), false, 'an operator-chosen profile is theirs, never replaced');
  assert.equal(laneProfilesEnabled({ browserStateFile: 'C:\\own-state.json' }), false, 'an operator-chosen state file too');
  assert.equal(laneProfilesEnabled({ browserCdp: '9222' }), false, 'attached browser: nothing is launched or stored');
  assert.equal(laneProfilesEnabled({ browserAllowedDomains: 'example.com' }), false, 'an allowlist disables Remember (2.4.3)');

  const dDefault = browserProfileDir(settings, 'default', home);
  const dA = browserProfileDir(settings, 'login-v-aaaa00000011', home);
  const dB = browserProfileDir(settings, 'login-v-bbbb00000022', home);
  const dCase = browserProfileDir(settings, 'Login-V-AAAA00000011', home);
  assert.ok(dDefault.startsWith(join(home, '.agent-browser', 'profiles')), 'under the agent-browser home, not a temp folder');
  assert.equal(new Set([dDefault, dA, dB, dCase]).size, 4, 'every lane name (and case) has its own directory');
  assert.equal(browserProfileDir(settings, 'login-v-aaaa00000011', home), dA, 'stable across calls and restarts');
  assert.equal(browserProfileDir(settings, '', home), dDefault, 'no lane name = the default lane');
  assert.equal(browserProfileDir(settings, undefined, home), dDefault);
  assert.equal(browserProfileDir({ ...settings, browserSession: 'arya' }, '', home), browserProfileDir(settings, 'arya', home), 'the configured session is the default lane');
  // namespace separation: the same lane under another namespace is another profile
  const other = browserProfileDir({ ...settings, browserNamespace: 'work' }, 'default', home);
  assert.notEqual(other, dDefault);
  assert.ok(other.startsWith(join(home, '.agent-browser', 'profiles')));
  // hostile / odd names never escape the profiles folder
  for (const odd of ['../../evil', 'a/b\\c', 'con', 'x'.repeat(100), 'lané', 'a b']) {
    const dir = browserProfileDir(settings, odd, home);
    assert.ok(dir.startsWith(join(home, '.agent-browser', 'profiles') + '\\'), 'confined: ' + odd);
    assert.equal(dir.includes('..'), false);
    assert.ok(dir.length < 260, 'valid Windows path length: ' + odd);
  }
  assert.equal(profileDirPart('default'), profileDirPart('default'));
  assert.notEqual(profileDirPart('default'), profileDirPart('Default'));
  assert.ok(laneProfileRoot(settings, home).startsWith(join(home, '.agent-browser', 'profiles')));

  const sandboxHome = tempDir();
  try {
    const created = ensureLaneProfile(settings, 'login-v-aaaa00000011', sandboxHome);
    assert.equal(created, browserProfileDir(settings, 'login-v-aaaa00000011', sandboxHome));
    assert.ok(existsSync(created));
    assert.equal(ensureLaneProfile({ browserRememberSessions: false }, 'x', sandboxHome), null, 'off: creates nothing');
    assert.equal(laneProfileDir({ browserRememberSessions: false }, 'x', sandboxHome), null);
  } finally { rmSync(sandboxHome, { recursive: true, force: true }); }
});

test('3.3.0 environment: each lane child gets AGENT_BROWSER_PROFILE = its own directory and its own --session', () => {
  const home = 'C:\\Users\\demo';
  const settings = { browserSession: 'arya', browserNamespace: '' };
  const base = { KEEP: '1' };
  const envA = browserEnv(settings, base, 'login-v-aaaa00000011');
  const envB = browserEnv(settings, base, 'login-v-bbbb00000022');
  assert.equal(envA.AGENT_BROWSER_PROFILE, browserProfileDir(settings, 'login-v-aaaa00000011'));
  assert.equal(envB.AGENT_BROWSER_PROFILE, browserProfileDir(settings, 'login-v-bbbb00000022'));
  assert.notEqual(envA.AGENT_BROWSER_PROFILE, envB.AGENT_BROWSER_PROFILE, 'two lanes never share one profile');
  assert.equal(envA.KEEP, '1', 'the base environment is copied, not replaced');
  assert.equal('AGENT_BROWSER_PROFILE' in base, false, 'the base object is not mutated');
  assert.equal(envA.AGENT_BROWSER_RESTORE, undefined, 'no server-wide restore key');
  // the 2-argument call used by settings inspection keeps the old environment
  assert.equal('AGENT_BROWSER_PROFILE' in browserEnv(settings, {}), false);
  // Remember off: no lane profile in the env at all
  assert.equal('AGENT_BROWSER_PROFILE' in browserEnv({ browserRememberSessions: false }, {}, 'arya'), false);
  // an explicit operator profile always wins
  assert.equal(browserEnv({ browserProfile: 'C:\\own' }, {}, 'login-v-aaaa00000011').AGENT_BROWSER_PROFILE, 'C:\\own');

  assert.deepEqual(browserArgs(settings, 'login-v-aaaa00000011').slice(-2), ['--session', 'login-v-aaaa00000011'], 'the lane child is started on its own default session');
  assert.deepEqual(browserArgs(settings).slice(-2), ['--session', 'arya'], 'no lane argument: the configured session as before');
  assert.equal(browserArgs(settings, 'login-v-aaaa00000011').includes('--profile'), false, 'never --profile on the command line (0.45.1 MCP refuses it)');
  assert.equal(laneNameOf({ session: 'login-v-aaaa00000011' }, settings), 'login-v-aaaa00000011');
  assert.equal(laneNameOf({}, settings), 'arya', 'no session → the configured default lane');
  assert.equal(laneNameOf({ session: '  ' }, {}), 'default');
});

/* ----------------------------------------------------- one relay, many lanes */

function fakeChild() {
  const c = new EventEmitter();
  c.written = [];
  c.stdin = { write(line) { const m = JSON.parse(line); c.written.push(m); return true; }, end() {} };
  c.stdout = new EventEmitter();
  c.stderr = new EventEmitter();
  c.stderr.pipe = () => {};
  return c;
}
const hostCall = (id, name, args) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }) + '\n';
const childResult = (id, text) => JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } }) + '\n';

test('3.3.0 relay pool: a tools/call is written to the child of ITS lane only; one child per lane; other lanes never see it', () => {
  const primary = fakeChild();
  const laneA = fakeChild();
  const laneB = fakeChild();
  const kids = { default: primary, 'login-v-aaaa00000011': laneA, 'login-v-bbbb00000022': laneB };
  const made = [];
  const out = [];
  const relay = createPolicyRelay({
    lane: 'browser', child: primary,
    childFor: (key) => { made.push(key); return kids[key]; },
    laneOf: (_name, args) => (typeof args?.session === 'string' && args.session.trim()) || 'default',
    primaryKey: 'default', write: (line) => out.push(line),
  });
  relay.addChild('default', primary);
  assert.equal(relay.poolSize(), 1);

  relay.onHostData(hostCall(1, 'agent_browser_open', { url: 'https://a.example/', session: 'login-v-aaaa00000011' }));
  assert.deepEqual(laneA.written.map((m) => m.id), [1], 'lane A call went to lane A child');
  assert.deepEqual(primary.written, [], 'the primary child never sees another lane call');
  assert.deepEqual(made, ['login-v-aaaa00000011']);
  assert.equal(relay.poolSize(), 2);

  relay.onHostData(hostCall(2, 'agent_browser_snapshot', { session: 'login-v-aaaa00000011' }));
  assert.deepEqual(laneA.written.map((m) => m.id), [1, 2]);
  assert.deepEqual(made, ['login-v-aaaa00000011'], 'the same lane reuses its one child: no duplicate browser processes');

  relay.onHostData(hostCall(3, 'agent_browser_open', { url: 'https://b.example/', session: 'login-v-bbbb00000022' }));
  assert.deepEqual(laneB.written.map((m) => m.id), [3]);
  assert.deepEqual(laneA.written.map((m) => m.id), [1, 2], 'lane B never touches lane A');
  assert.equal(relay.poolSize(), 3);

  relay.onHostData(hostCall(4, 'agent_browser_open', { url: 'https://d.example/' }));
  assert.deepEqual(primary.written.map((m) => m.id), [4], 'a call with no session goes to the default (primary) child');
  // tools/list and initialize still go to the primary child
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/list', params: {} }) + '\n');
  assert.deepEqual(primary.written.map((m) => m.id), [4, 5]);
  assert.deepEqual(laneA.written.map((m) => m.id), [1, 2]);

  // a lane child's answer reaches the host with its own id; another child cannot fake it
  laneA.stdout.emit('data', Buffer.from(childResult(2, 'lane A snapshot')));
  assert.equal(out.some((line) => line.includes('"id":2') && line.includes('lane A snapshot')), true, 'lane A answer delivered');
  out.length = 0;
  laneB.stdout.emit('data', Buffer.from(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: {} }) + '\n'));
  assert.equal(out.length, 0, 'a lane child other than the primary cannot push notifications to the host');
  // an unknown child factory result is an error result, not a crash
  const bad = createPolicyRelay({ lane: 'browser', child: fakeChild(), childFor: () => null, laneOf: () => 'x', primaryKey: 'default', write: (line) => out.push(line) });
  bad.onHostData(hostCall(9, 'agent_browser_open', { session: 'x' }));
  assert.equal(out.some((line) => line.includes('"id":9') && line.includes('error')), true, 'missing lane child answers an error instead of hanging');
});

/* -------------------------------------------------- restore stays off + seed */

test('3.3.0 restore: with a persistent profile no restore:true is injected; an old snapshot seeds a BRAND-NEW profile exactly once and is never deleted', () => {
  const home = tempDir();
  const stateDir = join(home, '.agent-browser', 'sessions');
  mkdirSync(stateDir, { recursive: true });
  const lane = 'login-v-aaaa00000011';
  const snapshotFile = join(stateDir, 'v2@.' + lane + '.' + lane + '.json');
  writeFileSync(snapshotFile, JSON.stringify({ cookies: [{ name: 'remember', value: 'token123' }] }));
  try {
    assert.equal(savedStateForLane(lane, home), true);
    assert.equal(savedStateForLane('login-v-cccc00000033', home), false);
    assert.equal(savedStateForLane('default', home), false);
    writeFileSync(join(stateDir, 'default.json'), '{}');
    assert.equal(savedStateForLane('default', home), true, 'legacy single-file snapshot is recognised');
    writeFileSync(join(stateDir, 'omb-bot-zzz.json'), '{}');
    assert.equal(savedStateForLane('omb-bot-zzz', home), true, 'a legacy <key>.json file matches its exact key');
    assert.equal(savedStateForLane('omb-bot', home), false, 'a key is the whole file name prefix, never a part of it');
    assert.equal(savedStateForLane(lane, home), true);

    const settings = { browserRememberSessions: true };
    // fresh profile + snapshot on disk => a one-time seed is pending
    assert.equal(laneSeedPending(settings, lane, home), true);
    // ... but nothing seeds when the profile was already used by Chrome
    const dir = browserProfileDir(settings, lane, home);
    mkdirSync(join(dir, 'Default'), { recursive: true });
    assert.equal(laneSeedPending(settings, lane, home), false, 'a profile Chrome has written to is never overwritten by an old snapshot');
    rmSync(dir, { recursive: true, force: true });
    assert.equal(laneSeedPending(settings, lane, home), true);
    // the one replay marks the profile as seeded
    assert.equal(markLaneSeeded(settings, lane, home), true);
    assert.equal(existsSync(join(dir, LANE_SEED_MARKER)), true);
    assert.equal(laneSeedPending(settings, lane, home), false, 'seeded once only');
    assert.equal(existsSync(snapshotFile), true, 'the old snapshot file is kept, never deleted');
    // Remember off / explicit profile: no seeding at all
    assert.equal(laneSeedPending({ browserRememberSessions: false }, 'default', home), false);
    assert.equal(markLaneSeeded({ browserRememberSessions: false }, 'login-v-zzzz00000000', home), false);
    assert.equal(existsSync(browserProfileDir(settings, 'login-v-zzzz00000000', home)), false, 'no folder is created when profiles are off');
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('3.3.0 relay seeding: the first open of a fresh profile with an old snapshot carries restore:true once; the next process never does', () => {
  const home = tempDir();
  const stateDir = join(home, '.agent-browser', 'sessions');
  mkdirSync(stateDir, { recursive: true });
  const lane = 'login-v-aaaa00000011';
  writeFileSync(join(stateDir, 'v2@.' + lane + '.' + lane + '.json'), '{"cookies":[]}');
  const settings = { browserRememberSessions: true };
  const build = () => {
    const primary = fakeChild();
    const laneChild = fakeChild();
    const out = [];
    const relay = createPolicyRelay({
      lane: 'browser', child: primary,
      childFor: () => laneChild, laneOf: (_n, args) => args?.session || 'default', primaryKey: 'default',
      // the same decision main() makes:
      restore: (key) => { if (!rememberRestoreEnabled(settings)) return false; if (!laneProfilesEnabled(settings)) return true; return laneSeedPending(settings, key, home); },
      seed: { done: (key) => markLaneSeeded(settings, key, home) },
      write: (line) => out.push(line),
    });
    relay.addChild('default', primary);
    return { primary, laneChild, relay, out };
  };
  try {
    // process 1: first open is seeded
    const one = build();
    one.relay.onHostData(hostCall(1, 'agent_browser_open', { url: 'https://login.example/', session: lane }));
    assert.equal(one.laneChild.written[0].params.arguments.restore, true, 'brand-new profile + old snapshot: replay once');
    assert.equal(existsSync(join(browserProfileDir(settings, lane, home), LANE_SEED_MARKER)), false, 'not marked before the call succeeds');
    // a second open in the same process, before the first answered, still carries restore (the daemon keeps its setting)
    one.laneChild.stdout.emit('data', Buffer.from(childResult(1, 'ok')));
    assert.equal(existsSync(join(browserProfileDir(settings, lane, home), LANE_SEED_MARKER)), true, 'marked after the seeded open succeeded');
    // a later open in the SAME fresh-process state: no restore any more
    one.relay.onHostData(hostCall(2, 'agent_browser_open', { url: 'https://next.example/', session: lane }));
    assert.equal('restore' in one.laneChild.written[1].params.arguments, false, 'after seeding, restore stays off for that lane');

    // process 2 (new relay, same profile): never restores again
    const two = build();
    two.relay.onHostData(hostCall(3, 'agent_browser_open', { url: 'https://again.example/', session: lane }));
    assert.equal('restore' in two.laneChild.written[0].params.arguments, false, 'a new process on the seeded profile keeps the profile as the source of truth');
    assert.equal(existsSync(join(stateDir, 'v2@.' + lane + '.' + lane + '.json')), true, 'snapshot file untouched');

    // no snapshot at all: never restore
    const three = build();
    three.relay.onHostData(hostCall(4, 'agent_browser_open', { url: 'https://plain.example/', session: 'login-v-cccc00000033' }));
    assert.equal('restore' in three.laneChild.written[0].params.arguments, false);

    // legacy mode (explicit operator profile): rememberRestoreEnabled alone decides — as before 3.3.0
    const legacy = [];
    const legacyRelay = createPolicyRelay({
      lane: 'browser', child: { stdin: { write(line) { legacy.push(JSON.parse(line)); }, end() {} } },
      restore: () => rememberRestoreEnabled(settings), write: () => {},
    });
    legacyRelay.onHostData(hostCall(5, 'agent_browser_open', { url: 'https://x.example/', session: 's' }));
    assert.equal(legacy[0].params.arguments.restore, true, 'explicit browserProfile keeps the old snapshot restore');
    // an explicit restore from the caller is never overwritten
    legacyRelay.onHostData(hostCall(6, 'agent_browser_open', { url: 'https://x.example/', session: 's', restore: false }));
    assert.equal(legacy[1].params.arguments.restore, false);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

/* ------------------------------------------- clear browser data + profiles */

test('3.3.0 clear browser data: the lane profile is counted and wiped on Clear; nothing secret or path-like is shown; vault never touched', () => {
  const sandbox = tempDir();
  const savedProfile = process.env.USERPROFILE;
  const savedHome = process.env.HOME;
  process.env.USERPROFILE = sandbox; process.env.HOME = sandbox;
  try {
    const settings = {};
    const lanes = ['login-v-aaaa00000011'];
    const dir = browserProfileDir(settings, lanes[0]);
    assert.ok(dir.startsWith(join(sandbox, '.agent-browser', 'profiles')), 'profile root follows the user home');
    mkdirSync(join(dir, 'Default'), { recursive: true });
    const canary = 'COOKIE-CANARY-9f8e7d6c';
    writeFileSync(join(dir, 'Default', 'Cookies'), canary);
    const calls = [];
    const run = (args) => {
      calls.push(args.join(' '));
      const joined = args.join(' ');
      if (joined.includes('state list')) return { ok: true, json: { success: true, data: { directory: join(sandbox, '.agent-browser', 'sessions'), files: [] } } };
      if (joined.includes('session list')) return { ok: true, json: { success: true, data: { sessions: [] } } };
      if (joined.includes('state clear')) return { ok: true, json: { success: true, data: { deleted: 0 } } };
      if (joined.includes('close')) return { ok: true, json: { success: true, data: { closed: false } } };
      return { ok: false, unavailable: true };
    };
    const status = browserDataStatus(settings, { run, lanes });
    assert.equal(status.profiles, 1);
    assert.equal(status.clearable, true, 'a lane profile alone is already something to clear');
    assert.equal(status.lanes[1].profile, true);
    assert.equal(status.laneProfiles, true);
    const statusJson = JSON.stringify(status);
    assert.equal(statusJson.includes(canary), false, 'no profile data in the status');
    assert.equal(statusJson.includes('Default'), false, 'no profile folder layout in the status');

    const result = clearBrowserData(settings, { run, lanes });
    assert.equal(result.ok, true);
    assert.equal(result.profilesDeleted, 1);
    assert.equal(result.cleared, true);
    assert.equal(existsSync(dir), false, 'the lane profile folder is gone after Clear');
    const resultJson = JSON.stringify(result);
    assert.equal(resultJson.includes(canary), false, 'no profile data in the clear answer');
    assert.equal(resultJson.includes('Cookies'), false);
    assert.ok(calls.every((c) => !c.includes('bot-')), "OpenMausBot's own sessions are never touched");
    // a second clear is a clean no-op
    const again = clearBrowserData(settings, { run, lanes });
    assert.equal(again.profilesDeleted, 0);
    assert.equal(again.ok, true);
  } finally {
    if (savedProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = savedProfile;
    if (savedHome === undefined) delete process.env.HOME; else process.env.HOME = savedHome;
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('3.3.0 F1 clear browser data: every lane profile folder on disk is counted and cleared - a deleted vault entry lane and an ad-hoc session lane included; unrelated files, foreign profiles and symlinks are not', () => {
  const sandbox = tempDir();
  const savedProfile = process.env.USERPROFILE;
  const savedHome = process.env.HOME;
  process.env.USERPROFILE = sandbox; process.env.HOME = sandbox;
  try {
    const settings = {};
    const lanes = ['login-v-aaaa00000011'];               // the vault's one entry
    const cookies = 'COOKIE-CANARY-f1-0a9b8c7d';
    const seed = (lane) => { const dir = browserProfileDir(settings, lane); mkdirSync(join(dir, 'Default'), { recursive: true }); writeFileSync(join(dir, 'Default', 'Cookies'), cookies); return dir; };
    const dDefault = seed('default');
    const dActive = seed('login-v-aaaa00000011');
    const dDeletedAuto = seed('login-v-deadbeef0001');     // deleted vault entry; no state file left
    const dDeletedNamed = seed('Purchasing');              // deleted vault entry with a custom lane name
    const dAdhoc = seed('scratch-42');                    // a tool call used session: 'scratch-42' once
    const dAnon = seed('my.lane');                        // a name outside LANE_DIR_NAME: the folder cannot carry it back
    // another namespace root of ours (the browser namespace was changed since)
    const oldNs = { ...settings, browserNamespace: 'work' };
    const dOldNamespace = browserProfileDir(oldNs, 'login-v-cccc00000033');
    mkdirSync(join(dOldNamespace, 'Default'), { recursive: true });
    writeFileSync(join(dOldNamespace, 'Default', 'Cookies'), cookies);
    // NOT ours: never counted, never removed
    const profilesBase = join(sandbox, '.agent-browser', 'profiles');
    const root = join(profilesBase, profileDirPart('default'));
    mkdirSync(join(root, 'not-a-lane'), { recursive: true });
    writeFileSync(join(root, 'not-a-lane', 'x'), 'keep');
    writeFileSync(join(root, 'notes.txt'), 'keep');
    const foreign = join(profilesBase, 'my-own-agent-browser-profile');
    mkdirSync(join(foreign, 'Default'), { recursive: true });
    writeFileSync(join(foreign, 'Default', 'Cookies'), 'keep');
    const calls = [];
    const run = (args) => {
      calls.push(args.join(' '));
      const joined = args.join(' ');
      if (joined.includes('state list')) return { ok: true, json: { success: true, data: { directory: join(sandbox, '.agent-browser', 'sessions'), files: [] } } };
      if (joined.includes('session list')) return { ok: true, json: { success: true, data: { sessions: ['default', 'login-v-aaaa00000011', 'scratch-42', 'bot-elsewhere'] } } };
      if (joined.includes('state clear')) return { ok: true, json: { success: true, data: { deleted: 0 } } };
      if (joined.includes('close')) return { ok: true, json: { success: true, data: { closed: true } } };
      return { ok: false, unavailable: true };
    };
    const status = browserDataStatus(settings, { run, lanes });
    assert.equal(status.profiles, 7, 'default + vault lane + deleted auto lane + deleted custom lane + ad-hoc lane + unnamed profile + older namespace root lane');
    const by = Object.fromEntries(status.lanes.filter((l) => l.session !== null).map((l) => [l.session, l]));
    assert.equal(by.default.profile, true);
    assert.equal(by['login-v-aaaa00000011'].profile, true);
    assert.equal(by['login-v-aaaa00000011'].orphan, undefined, 'a vault lane is not an orphan');
    assert.equal(by['login-v-deadbeef0001'].profile, true);
    assert.equal(by['login-v-deadbeef0001'].orphan, true, 'deleted vault entry lane is listed as an orphan');
    assert.equal(by.Purchasing.profile, true);
    assert.equal(by.Purchasing.orphan, true);
    assert.equal(by['scratch-42'].profile, true);
    assert.equal(by['scratch-42'].live, true, 'the ad-hoc session lane is shown live');
    assert.equal(by['scratch-42'].orphan, true);
    assert.equal(by['login-v-cccc00000033'].profile, true, 'a lane profile under an older namespace root is still ours');
    const unnamed = status.lanes.filter((l) => l.session === null);
    assert.equal(unnamed.length, 1, 'a profile whose lane name cannot be read back is listed unnamed');
    assert.equal(unnamed[0].profile, true);
    assert.equal(unnamed[0].unnamed, true);
    assert.equal(unnamed[0].orphan, true);
    assert.equal(status.lanes.some((l) => l.session === 'not-a-lane' || l.session === 'my-own-agent-browser-profile' || l.session === 'bot-elsewhere'), false, 'foreign folders and OpenMausBot sessions are never listed');
    assert.equal(status.clearable, true);
    const statusJson = JSON.stringify(status);
    for (const secret of [cookies, 'Cookies', 'Default', 'lane-default-', 'lane-Purchasing-']) assert.equal(statusJson.includes(secret), false, 'no cookie, profile layout or folder name in the status: ' + secret);

    const result = clearBrowserData(settings, { run, lanes });
    assert.equal(result.ok, true);
    assert.equal(result.cleared, true);
    assert.equal(result.profilesDeleted, 7, 'every lane profile folder was wiped');
    for (const dir of [dDefault, dActive, dDeletedAuto, dDeletedNamed, dAdhoc, dAnon, dOldNamespace]) assert.equal(existsSync(dir), false, 'gone: ' + dir);
    assert.equal(result.lanes.includes('Purchasing'), true, 'the deleted vault entry lane was closed/cleared by name');
    assert.equal(result.lanes.includes('login-v-deadbeef0001'), true);
    assert.equal(result.lanes.includes('scratch-42'), true);
    assert.ok(calls.some((c) => c === '--session Purchasing close --json'));
    assert.ok(calls.some((c) => c === '--session scratch-42 state clear scratch-42 --json'));
    assert.ok(calls.every((c) => !c.includes('bot-')), "OpenMausBot's own sessions are never touched");
    assert.ok(calls.every((c) => !c.includes('not-a-lane') && !c.includes('my-own-agent-browser-profile')), 'foreign names are never addressed');
    assert.equal(existsSync(join(root, 'not-a-lane', 'x')), true, 'an unrelated folder inside our root stays');
    assert.equal(existsSync(join(root, 'notes.txt')), true, 'an unrelated file inside our root stays');
    assert.equal(existsSync(join(foreign, 'Default', 'Cookies')), true, "the person's own agent-browser profile is never touched");
    const resultJson = JSON.stringify(result);
    for (const secret of [cookies, 'Cookies', 'Default', 'lane-default-']) assert.equal(resultJson.includes(secret), false, 'no cookie, layout or folder name in the Clear answer: ' + secret);
    const again = clearBrowserData(settings, { run, lanes });
    assert.equal(again.profilesDeleted, 0);
    assert.equal(again.ok, true);
  } finally {
    if (savedProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = savedProfile;
    if (savedHome === undefined) delete process.env.HOME; else process.env.HOME = savedHome;
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('3.3.0 F1: a lane folder name only yields a lane name when the hash is its own (laneNameOfProfilePart); helper rules', async () => {
  const { laneNameOfProfilePart, laneProfileDirs, LANE_PROFILE_PART } = await import('../mcp/policy-relay.mjs');
  assert.equal(laneNameOfProfilePart(profileDirPart('Purchasing')), 'Purchasing');
  assert.equal(laneNameOfProfilePart(profileDirPart('login-v-aaaa00000011')), 'login-v-aaaa00000011');
  assert.equal(laneNameOfProfilePart(profileDirPart('my.lane')), null, 'a name with a dot is stored as x: not readable back');
  assert.equal(laneNameOfProfilePart('lane-Purchasing-0000000000'), null, 'the hash must match the name');
  assert.equal(LANE_PROFILE_PART.test('my-own-profile'), false);
  assert.equal(LANE_PROFILE_PART.test('lane-default-37a8eec1ce'), true);
  const sandbox = tempDir();
  const savedProfile = process.env.USERPROFILE;
  const savedHome = process.env.HOME;
  try {
    process.env.USERPROFILE = sandbox; process.env.HOME = sandbox;
    mkdirSync(browserProfileDir({}, 'default'), { recursive: true });
    mkdirSync(join(sandbox, '.agent-browser', 'profiles', 'someone-elses'), { recursive: true });
    const found = laneProfileDirs({});
    assert.equal(found.length, 1);
    assert.equal(found[0].name, 'default');
  } finally {
    if (savedProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = savedProfile;
    if (savedHome === undefined) delete process.env.HOME; else process.env.HOME = savedHome;
    rmSync(sandbox, { recursive: true, force: true });
  }
});

/* ---------------------------------------------------- real browser (0.45.1) */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SET_PAGE = `<!doctype html><title>persist-set</title><script>
  localStorage.setItem('stay', 'yes');
  const r = indexedDB.open('aryaprobe', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => { const tx = r.result.transaction('kv', 'readwrite'); tx.objectStore('kv').put('idb-value', 'k'); tx.oncomplete = () => { document.title = 'persist-done'; }; };
</script><body>set</body>`;
const CHECK_PAGE = `<!doctype html><title>persist-check</title><body><pre id="out">pending</pre><script>
  const done = (idb) => { document.getElementById('out').textContent = JSON.stringify({ cookie: document.cookie, ls: localStorage.getItem('stay'), idb }) + '\\n' + document.body.getAttribute('data-server') ; };
  const r = indexedDB.open('aryaprobe', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => { try { const tx = r.result.transaction('kv', 'readonly'); const g = tx.objectStore('kv').get('k'); g.onsuccess = () => done(g.result ?? null); g.onerror = () => done('ERR'); } catch (e) { done('ERR'); } };
  r.onerror = () => done('ERR');
</script></body>`;

test('3.3.0 live: a lane persistent profile keeps HttpOnly cookie + localStorage + IndexedDB across close and a new process, expires a 2 s cookie, and another lane sees none of it', async (t) => {
  if (process.platform !== 'win32') return t.skip('Windows-only live browser test');
  if (!existsSync(join(ROOT, 'node_modules', 'agent-browser', 'bin', 'agent-browser.js'))) return t.skip('agent-browser is not installed here');
  const namespace = 'adap330-' + Date.now().toString(36);
  // The pages are served from a SEPARATE process: runAgentBrowser() is spawnSync,
  // which blocks this process's event loop, so an in-process HTTP server could
  // never answer Chrome's request (measured: every open timed out after 25 s with
  // "waiting for the page to start navigating" while another process on the same
  // port answered at once).
  const serverCode = [
    "const http = require('http');",
    'const SET = ' + JSON.stringify(SET_PAGE) + ';',
    'const CHECK = ' + JSON.stringify(CHECK_PAGE) + ';',
    "const srv = http.createServer((req, res) => {",
    "  const cookieHeader = String(req.headers.cookie || '');",
    "  if (req.url === '/set') {",
    '    res.writeHead(200, {',
    "      'Content-Type': 'text/html; charset=utf-8',",
    "      'Set-Cookie': ['remember=token123; Max-Age=2592000; Path=/', 'shortlived=gone; Max-Age=2; Path=/', 'hidden=h1; Max-Age=2592000; Path=/; HttpOnly'],",
    '    });',
    '    res.end(SET);',
    '    return;',
    '  }',
    '  const html = CHECK.replace(\'<body>\', \'<body data-server="\' + cookieHeader + \'">\');',
    "  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });",
    '  res.end(html);',
    '});',
    "srv.listen(0, '127.0.0.1', () => process.stdout.write('PORT ' + srv.address().port + '\\n'));",
  ].join('\n');
  const server = spawn(process.execPath, ['-e', serverCode], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const port = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('test page server did not start: ' + buf)), 10000);
    server.stdout.on('data', (chunk) => {
      buf += chunk;
      const m = /PORT (\d+)/.exec(buf);
      if (m) { clearTimeout(timer); resolve(Number(m[1])); }
    });
    server.on('error', (err) => { clearTimeout(timer); reject(err); });
  });
  const base = 'http://127.0.0.1:' + port;
  const settings = { browserRememberSessions: true, browserNamespace: namespace };
  const laneA = 'login-v-aaaa00000011';
  const laneB = 'login-v-bbbb00000022';
  const baseEnv = { ...process.env };
  for (const k of Object.keys(baseEnv)) if (/^AGENT_BROWSER_/i.test(k)) delete baseEnv[k];
  const envA = browserEnv(settings, baseEnv, laneA);
  assert.equal(envA.AGENT_BROWSER_PROFILE, browserProfileDir(settings, laneA), 'the env carries this lane own profile');
  // the relay creates the lane folder before its child starts (ensureLaneProfile)
  ensureLaneProfile(settings, laneA);
  ensureLaneProfile(settings, laneB);
  const run = (env, args) => runAgentBrowser(args, { env, timeoutMs: 120000 });
  const pageText = (env, lane) => {
    const r = run(env, ['--session', lane, 'eval', 'document.body.innerText', '--json']);
    return String(r.json?.data?.result ?? r.json?.data?.value ?? '');
  };
  const pageTitle = (env, lane) => {
    const r = run(env, ['--session', lane, 'eval', 'document.title', '--json']);
    return String(r.json?.data?.result ?? r.json?.data?.value ?? '');
  };
  const waitFor = async (env, lane, needle, ms = 15000) => {
    const end = Date.now() + ms;
    let last = '';
    while (Date.now() < end) {
      last = pageText(env, lane);
      if (last.includes(needle)) return last;
      await sleep(250);
    }
    return last;
  };
  try {
    // lane A: sign in (cookies + localStorage + IndexedDB)
    let r = run(envA, ['--session', laneA, 'open', base + '/set', '--json']);
    if (r.unavailable) return t.skip('agent-browser cannot start here');
    assert.equal(r.ok, true, 'open: ' + (r.json?.error || 'no error text'));
    // The set page finishes by setting document.title once its IndexedDB write
    // committed; wait for that title rather than a random pause.
    let title = '';
    { const end = Date.now() + 15000; while (Date.now() < end) { title = pageTitle(envA, laneA); if (title.includes('persist-done')) break; await sleep(300); } }
    assert.match(title, /persist-done/, 'the set page finished writing IndexedDB, title=' + title);
    await sleep(200);
    let text = pageText(envA, laneA);
    assert.match(text, /set/, 'the set page loaded');
    // the persistent profile folder is the lane's own and Chrome wrote to it
    assert.ok(existsSync(join(envA.AGENT_BROWSER_PROFILE, 'Default')), 'Chrome used the lane profile directory: ' + envA.AGENT_BROWSER_PROFILE);
    r = run(envA, ['--session', laneA, 'close', '--json']);
    assert.equal(r.ok, true, 'close: ' + (r.json?.error || ''));

    // let the 2 s cookie expire, then a NEW process (fresh CLI call) opens the check page
    await sleep(2600);
    r = run(envA, ['--session', laneA, 'open', base + '/check', '--json']);
    assert.equal(r.ok, true, 'reopen: ' + (r.json?.error || 'no error text'));
    await sleep(600); // let the check page's own script finish its IndexedDB read before polling
    text = await waitFor(envA, laneA, '"cookie":');
    let got = null;
    try { got = JSON.parse(text.split('\n')[0]); } catch { /* reported below */ }
    assert.ok(got, 'check page reported: ' + text.slice(0, 300));
    assert.match(got.cookie || '', /remember=token123/, 'long-lived cookie survived close + new process');
    assert.equal(/shortlived/.test(got.cookie || ''), false, 'the 2 s cookie expired');
    assert.equal(got.ls, 'yes', 'localStorage survived');
    assert.equal(got.idb, 'idb-value', 'IndexedDB survived');
    assert.match(text, /(?:^| )hidden=h1(?:;|$| )/, 'the HttpOnly cookie was sent to the server after restart');
    // restore was never involved: no snapshot file was written by the plugin
    const stateDir = join(process.env.USERPROFILE || '', '.agent-browser', 'sessions');
    assert.equal(existsSync(join(stateDir, 'v2@.' + laneA + '.' + laneA + '.json')), false, 'no snapshot file: the profile is the persistence');

    // lane B: its own profile, sees nothing from lane A
    const envB = browserEnv(settings, baseEnv, laneB);
    assert.notEqual(envB.AGENT_BROWSER_PROFILE, envA.AGENT_BROWSER_PROFILE);
    r = run(envB, ['--session', laneB, 'open', base + '/check', '--json']);
    assert.equal(r.ok, true, 'lane B open: ' + (r.json?.error || 'no error text'));
    await sleep(600);
    const textB = await waitFor(envB, laneB, '"cookie":');
    let gotB = null;
    try { gotB = JSON.parse(textB.split('\n')[0]); } catch { /* reported below */ }
    assert.ok(gotB, 'lane B check page reported: ' + textB.slice(0, 300));
    assert.equal(/remember=token123/.test(gotB.cookie || ''), false, 'lane B has no lane A cookie');
    assert.equal(gotB.ls, null, 'lane B has no lane A localStorage');
    assert.equal(gotB.idb, null, 'lane B has no lane A IndexedDB');
    assert.equal(/(?:^| )remember=/.test(textB), false, 'the server saw none of lane A cookies for lane B');
  } finally {
    try { run(browserEnv(settings, baseEnv, laneA), ['--session', laneA, 'close', '--json']); } catch { /* best effort */ }
    try { run(browserEnv(settings, baseEnv, laneB), ['--session', laneB, 'close', '--json']); } catch { /* best effort */ }
    try { server.kill(); } catch { /* best effort */ }
    try { rmSync(laneProfileRoot(settings), { recursive: true, force: true }); } catch { /* best effort */ }
  }
});

/* ----------------------------------------------- real browser: abrupt kill */

test('3.3.0 live kill: after the lane browser is killed abruptly (never closed) its profile still has the cookie, localStorage and IndexedDB', async (t) => {
  if (process.platform !== 'win32') return t.skip('Windows-only live browser test');
  if (!existsSync(join(ROOT, 'node_modules', 'agent-browser', 'bin', 'agent-browser.js'))) return t.skip('agent-browser is not installed here');
  const namespace = 'adap330k-' + Date.now().toString(36);
  const serverCode = [
    "const http = require('http');",
    'const SET = ' + JSON.stringify(SET_PAGE) + ';',
    'const CHECK = ' + JSON.stringify(CHECK_PAGE) + ';',
    "const srv = http.createServer((req, res) => {",
    "  const cookieHeader = String(req.headers.cookie || '');",
    "  if (req.url === '/set') {",
    '    res.writeHead(200, {',
    "      'Content-Type': 'text/html; charset=utf-8',",
    "      'Set-Cookie': ['remember=token123; Max-Age=2592000; Path=/', 'hidden=h1; Max-Age=2592000; Path=/; HttpOnly'],",
    '    });',
    '    res.end(SET);',
    '    return;',
    '  }',
    "  const html = CHECK.replace('<body>', '<body data-server=\"' + cookieHeader + '\">');",
    "  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });",
    '  res.end(html);',
    '});',
    "srv.listen(0, '127.0.0.1', () => process.stdout.write('PORT ' + srv.address().port + '\\n'));",
  ].join('\n');
  const server = spawn(process.execPath, ['-e', serverCode], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const port = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('test page server did not start: ' + buf)), 10000);
    server.stdout.on('data', (chunk) => { buf += chunk; const m = /PORT (\d+)/.exec(buf); if (m) { clearTimeout(timer); resolve(Number(m[1])); } });
    server.on('error', (err) => { clearTimeout(timer); reject(err); });
  });
  const base = 'http://127.0.0.1:' + port;
  const settings = { browserRememberSessions: true, browserNamespace: namespace };
  const lane = 'login-v-k11110000011';
  const baseEnv = { ...process.env };
  for (const k of Object.keys(baseEnv)) if (/^AGENT_BROWSER_/i.test(k)) delete baseEnv[k];
  const env = browserEnv(settings, baseEnv, lane);
  ensureLaneProfile(settings, lane);
  const run = (args) => runAgentBrowser(args, { env, timeoutMs: 120000 });
  const profileDir = env.AGENT_BROWSER_PROFILE;
  const pageText = () => { const q = run(['--session', lane, 'eval', 'document.body.innerText', '--json']); return String(q.json?.data?.result ?? q.json?.data?.value ?? ''); };
  const pageTitle = () => { const q = run(['--session', lane, 'eval', 'document.title', '--json']); return String(q.json?.data?.result ?? q.json?.data?.value ?? ''); };
  try {
    let r = run(['--session', lane, 'open', base + '/set', '--json']);
    if (r.unavailable) return t.skip('agent-browser cannot start here');
    assert.equal(r.ok, true, 'open: ' + (r.json?.error || 'no error text'));
    let title = '';
    { const end = Date.now() + 15000; while (Date.now() < end) { title = pageTitle(); if (title.includes('persist-done')) break; await sleep(300); } }
    assert.match(title, /persist-done/, 'the set page finished writing IndexedDB, title=' + title);
    await sleep(Number(process.env.ARYA_KILL_WAIT_MS || 33000)); // Chrome commits its cookie DB about every 30 s: a kill 0.4 s or 3 s after Set-Cookie lost the cookie (measured); 32 s kept it
    // Kill only the chrome.exe processes that run THIS lane's own profile folder.
    const ps = "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Where-Object { $_.CommandLine -like '*" + profileDir + "*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }";
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', timeout: 30000, windowsHide: true });
    await sleep(800);
    // The lane daemon notices its browser is gone and relaunches on the same profile.
    let text = '';
    for (let attempt = 0; attempt < 3 && !text.includes('"cookie":'); attempt += 1) {
      run(['--session', lane, 'open', base + '/check', '--json']);
      await sleep(600);
      const end = Date.now() + 10000;
      while (Date.now() < end) {
        text = pageText();
        if (text.includes('"cookie":')) break;
        await sleep(300);
      }
    }
    let got = null;
    try { got = JSON.parse(text.split('\n')[0]); } catch { /* reported below */ }
    assert.ok(got, 'check page after kill reported: ' + text.slice(0, 300));
    assert.match(got.cookie || '', /remember=token123/, 'long-lived cookie survived the abrupt kill');
    assert.equal(got.ls, 'yes', 'localStorage survived the abrupt kill');
    assert.equal(got.idb, 'idb-value', 'IndexedDB survived the abrupt kill');
    assert.match(text, /(?:^| )hidden=h1(?:;|$| )/, 'the HttpOnly cookie was still sent to the server');
  } finally {
    try { run(['--session', lane, 'close', '--json']); } catch { /* best effort */ }
    try { server.kill(); } catch { /* best effort */ }
    try { rmSync(laneProfileRoot(settings), { recursive: true, force: true }); } catch { /* best effort */ }
  }
});
