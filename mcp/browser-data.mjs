// Arya Computer Use — "Clear browser data" (sign out of everything the web lane remembered).
//
// Mounted by index.js on the harness web server at /plugins/arya/browser, loopback only.
//
//   GET  -> { ok, session, namespace, attached, remember, profile, stateFile,
//             live, liveSessions, savedStates, clearable, unavailable, directory,
//             lanes: [{ session, live, savedStates, orphan? }] }
//   POST { action: 'clear' }
//        -> { ok, cleared, closed, closedLanes, deleted, session, namespace, lanes }
//
// 2.3.0 turned browser session persistence ON by default. 2.4.0 ("one login, one
// lane") gives every saved sign-in its own browser lane: an agent-browser session
// named after the entry (vault entry browserSession: automatic 'login-' + id, a
// custom name, or '' for the shared default session). Each lane keeps its own
// saved state under its own restore key (the session's own name; the relay adds
// restore: true per call). This route is the off-switch: turning Remember browser
// sessions off stops new state being saved, and clearing wipes what was saved
// for EVERY lane the vault names (plus orphaned 'login-v-…' lanes whose entry
// was deleted).
//
// What "clear" does, with agent-browser 0.45.1's own commands, per lane:
//   1. `--session <lane> close` ends that lane's session (its daemon and browser).
//   2. `--session <lane> state clear <lane>` deletes the saved restore-state files
//      for that restore key only -- its cookies and local storage. Other restore
//      keys (the person's own bot-* sessions, anything outside our lane names)
//      are never touched.
// It never opens the password vault, and it never deletes a browser profile
// folder or a state file the person chose themselves (browserProfile,
// browserStateFile): those are theirs. When the lane is attached to the person's
// own browser over CDP (browserCdp) nothing is persisted by us, so nothing is
// cleared -- the status says so (attached: true) and the page explains it.
//
// Loopback clients only; POST must be application/json, and when the browser
// sends an Origin header its host must equal the Host header (same-origin only).

import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { browserNativeBinSync, browserProfileDir, laneProfilesEnabled, laneProfileDirs, profileDirPart } from './policy-relay.mjs';
import { isLoopbackAddress, readJsonBody } from './vault-http.mjs';

export const BROWSER_PATH = '/plugins/arya/browser';
const MAX_BODY_BYTES = 16 * 1024;
const CLI_TIMEOUT_MS = 30000;

const text = (value) => (typeof value === 'string' ? value.trim() : '');

// What the web lane's agent-browser process is started with (mcp/policy-relay.mjs
// browserArgs): --session <browserSession|default>, --namespace if set. Remember
// browser sessions now travels per call (restore: true on open / tab_new), not
// as a server flag.
export function browserLane(settings = {}) {
  const session = text(settings.browserSession) || 'default';
  const namespace = text(settings.browserNamespace);
  const attached = Boolean(text(settings.browserCdp));
  return {
    session,
    namespace,
    attached,
    remember: settings.browserRememberSessions !== false && !attached,
    profile: Boolean(text(settings.browserProfile)),
    stateFile: Boolean(text(settings.browserStateFile)),
    // 3.3.0: Remember keeps one private persistent Chrome profile per lane
    // under ~/.agent-browser/profiles/<namespace>/ (see policy-relay.mjs).
    laneProfiles: laneProfilesEnabled(settings),
  };
}

// 2.4.0: the lane names this route may act on. The host default session (for
// browsing that is not a saved sign-in, and for shared-session entries) plus
// every vault entry's lane, handed in by index.js (getLanes) or a test (lanes).
export function laneNames(settings = {}, extra = []) {
  const names = [];
  const add = (value) => { const name = text(value); if (name && !names.includes(name)) names.push(name); };
  add(text(settings.browserSession) || 'default');
  for (const name of Array.isArray(extra) ? extra : []) add(name);
  return names;
}

// The restore key a saved state file belongs to. agent-browser 0.45.1 writes
// v2@.<key>.<session-id>.json (or .json.enc, with .previous backups); older
// files were <key>.json. Lane names contain no dots, so the key is unambiguous.
export function stateKeyOf(filename) {
  const name = typeof filename === 'string' ? filename : '';
  const v2 = /^v2@\.([^.]+)\./.exec(name);
  if (v2) return v2[1];
  const legacy = /^([^.@]+)\.json(?:\.enc)?(?:\.previous)?$/.exec(name);
  return legacy ? legacy[1] : '';
}

// Saved state for a lane whose entry was deleted: only the automatic lane shape
// ('login-v-' + 12 hex) can be recognised as ours without the vault.
export const ORPHAN_LANE_KEY = /^login-v-[0-9a-f]{12}$/;

function cliShim() {
  try {
    return createRequire(import.meta.url).resolve('agent-browser/bin/agent-browser.js');
  } catch {
    return null;
  }
}

// What runAgentBrowser will actually start. The native executable runs
// directly with windowsHide:true so no console window can be created: the
// JavaScript shim starts the native with windowsHide:false, and when this runs
// inside the desktop host (a GUI-subsystem process with no console) that
// allocates a fresh visible console for every CLI call - the black window
// that flashed for the length of each live-view stream enable/disable or CLI
// snapshot. The shim stays as a fallback for an install with no native binary.
export function agentBrowserCommand(args) {
  const native = browserNativeBinSync();
  if (native) return { command: native, args: [...args], via: 'native' };
  const shim = cliShim();
  if (!shim) return null;
  return { command: process.execPath, args: [shim, ...args], via: 'shim' };
}

// Run one agent-browser CLI command and parse its JSON answer. `--json` is put
// after the command word, the form verified against 0.45.1 on Windows.
export function runAgentBrowser(args, options = {}) {
  const launch = agentBrowserCommand(args);
  if (!launch) return { ok: false, unavailable: true, json: null };
  let result;
  try {
    result = spawnSync(launch.command, launch.args, {
      encoding: 'utf8', timeout: options.timeoutMs ?? CLI_TIMEOUT_MS, windowsHide: true, env: options.env ?? process.env,
    });
  } catch {
    return { ok: false, unavailable: true, json: null };
  }
  if (result.error) return { ok: false, unavailable: true, json: null };
  let json = null;
  try { json = JSON.parse(String(result.stdout || '').trim()); } catch { /* not json */ }
  const ok = Boolean(json && json.success !== false);
  return { ok, json };
}

const globalFlags = (lane) => ['--session', lane.session, ...(lane.namespace ? ['--namespace', lane.namespace] : [])];
const laneFlags = (lane, name) => ['--session', name, ...(lane.namespace ? ['--namespace', lane.namespace] : [])];

// A saved restore state file belongs to the restore key (= the session name
// with restore: true). agent-browser 0.45.1 writes v2@.<key>.<session-id>.json
// (or .json.enc), with .previous backups; older files were <key>.json.
export function stateFilesForKey(files, key) {
  const esc = String(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const v2 = new RegExp('^v2@\\.' + esc + '\\.[^/\\\\]+\\.json(?:\\.enc)?(?:\\.previous)?$');
  const legacy = new RegExp('^' + esc + '\\.json(?:\\.enc)?(?:\\.previous)?$');
  return (Array.isArray(files) ? files : []).filter((file) => typeof file?.filename === 'string' && (v2.test(file.filename) || legacy.test(file.filename)));
}

// Live agent-browser session names from `session list --json`
// ({ success, data: { sessions: [name, …] } }; objects with a name are accepted too).
export function liveSessionNames(result) {
  const raw = result?.json?.data?.sessions;
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => (typeof item === 'string' ? item : (item && typeof item === 'object' ? text(item.name ?? item.session ?? item.id) : ''))).filter(Boolean);
}

function stateFilesOf(run, lane) {
  const list = run([...globalFlags(lane), 'state', 'list', '--json']);
  if (!list || list.unavailable) return { unavailable: true, files: [], directory: null };
  const files = Array.isArray(list.json?.data?.files) ? list.json.data.files : [];
  const directory = typeof list.json?.data?.directory === 'string' ? list.json.data.directory : null;
  return { unavailable: false, files, directory };
}

function orphanLaneKeys(files, named) {
  const keys = [];
  for (const file of files) {
    const key = stateKeyOf(file?.filename);
    if (ORPHAN_LANE_KEY.test(key) && !named.includes(key) && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

// Is there anything to clear? Live lanes (close ends them) or saved state files.
// 3.3.0: every lane profile folder this plugin has on disk, read fresh from the
// fixed profiles root (all namespaces). A failure to list the folder is treated
// as "no profiles", never as an error of the route.
function laneProfilesNow(settings = {}) {
  try { return laneProfileDirs(settings); } catch { return []; }
}

// Is there anything to clear? Live lanes (close ends them), saved state files or
// lane profile folders: the default lane, every lane the vault names, an orphan
// of a deleted vault entry still saved, and any leftover profile folder (a
// deleted vault entry's lane, an ad-hoc session lane, an older namespace root).
export function browserDataStatus(settings = {}, options = {}) {
  const lane = browserLane(settings);
  if (lane.attached) {
    return { ...lane, live: false, liveSessions: 0, savedStates: 0, clearable: false, unavailable: false, directory: null, lanes: [] };
  }
  const run = options.run || ((args) => runAgentBrowser(args));
  const list = stateFilesOf(run, lane);
  if (list.unavailable) {
    return { ...lane, live: false, liveSessions: 0, savedStates: 0, clearable: false, unavailable: true, directory: null, lanes: [] };
  }
  const named = laneNames(settings, options.lanes);
  const orphans = orphanLaneKeys(list.files, named);
  const liveNames = liveSessionNames(run([...globalFlags(lane), 'session', 'list', '--json']));
  const disk = laneProfilesNow(settings);
  const lanes = [];
  const byName = new Map();
  const entryFor = (name) => {
    if (byName.has(name)) return byName.get(name);
    const entry = {
      session: name,
      live: liveNames.includes(name),
      savedStates: stateFilesForKey(list.files, name).length,
      ...(named.includes(name) ? {} : { orphan: true }),
    };
    byName.set(name, entry);
    lanes.push(entry);
    return entry;
  };
  for (const name of [...named, ...orphans]) entryFor(name);
  // A folder belongs to the lane whose name it was made from (profileDirPart).
  // A vault lane's or live session's name wins over the name read back from the
  // folder (both hash to the same folder); a folder made for a lane nobody names
  // any more - a deleted vault entry, an ad-hoc `session` a tool call used once -
  // is still that lane and is listed as an orphan. A folder whose lane name
  // cannot be read back is listed unnamed: still counted, still cleared.
  const ownerByName = new Map();
  for (const name of [...named, ...orphans, ...liveNames]) { const part = profileDirPart(name); if (!ownerByName.has(part)) ownerByName.set(part, name); }
  let profiles = 0;
  for (const item of disk) {
    profiles += 1;
    const name = ownerByName.get(item.part) || item.name || null;
    if (name) { entryFor(name).profile = true; }
    else { lanes.push({ session: null, live: false, savedStates: 0, orphan: true, profile: true, unnamed: true }); }
  }
  const liveSessions = lanes.filter((item) => item.live).length;
  const savedStates = lanes.reduce((sum, item) => sum + item.savedStates, 0);
  return {
    ...lane, live: liveSessions > 0, liveSessions, savedStates, profiles,
    clearable: liveSessions > 0 || savedStates > 0 || profiles > 0, unavailable: false, directory: list.directory, lanes,
  };
}

// Close every lane (closing saves per-lane state first), then clear the saved
// state for each lane's own restore key — the lanes the vault names and any
// orphaned automatic lane. Nothing outside those names is touched.
export function clearBrowserData(settings = {}, options = {}) {
  const lane = browserLane(settings);
  if (lane.attached) {
    return { ok: true, cleared: false, attached: true, closed: false, closedLanes: 0, deleted: 0, session: lane.session, namespace: lane.namespace, lanes: [] };
  }
  const run = options.run || ((args) => runAgentBrowser(args));
  const list = stateFilesOf(run, lane);
  if (list.unavailable) {
    return { ok: false, error: 'unavailable', cleared: false, closed: false, closedLanes: 0, deleted: 0, session: lane.session, namespace: lane.namespace, lanes: [] };
  }
  const named = laneNames(settings, options.lanes);
  const orphans = orphanLaneKeys(list.files, named);
  const disk = laneProfilesNow(settings);
  const dirsByPart = new Map();
  for (const item of disk) { if (!dirsByPart.has(item.part)) dirsByPart.set(item.part, []); dirsByPart.get(item.part).push(item.dir); }
  // Every lane to close and clear: the lanes the vault names, state-file orphans,
  // and every lane name a leftover profile folder still carries (a deleted vault
  // entry's lane, an ad-hoc session lane). A folder whose name cannot be read
  // back is removed by folder after the loop.
  const all = [...named, ...orphans];
  const add = (name) => { if (name && !all.includes(name)) all.push(name); };
  const unnamedDirs = [];
  for (const item of disk) {
    const name = item.name || all.find((known) => profileDirPart(known) === item.part) || null;
    if (name) add(name); else unnamedDirs.push(item.dir);
  }
  let closedLanes = 0;
  let deleted = 0;
  let profilesDeleted = 0;
  const touched = [];
  let failed = false;
  for (const name of all) {
    const closeRes = run([...laneFlags(lane, name), 'close', '--json']);
    if (!closeRes || closeRes.unavailable) { failed = true; continue; }
    if (closeRes.ok && closeRes.json?.data?.closed) { closedLanes += 1; touched.push(name); }
    const clearRes = run([...laneFlags(lane, name), 'state', 'clear', name, '--json']);
    if (!clearRes || clearRes.unavailable) { failed = true; continue; }
    if (!clearRes.ok) { failed = true; continue; }
    const raw = clearRes.json?.data?.deleted;
    const count = Number.isFinite(raw) ? raw : 0;
    if (count > 0) { deleted += count; if (!touched.includes(name)) touched.push(name); }
    // 3.3.0: delete the lane's own persistent Chrome profile folder(s): the one
    // under the current root and any left under an older namespace root. Only
    // the folder this lane's name maps to inside our own profiles root is
    // deleted (never an operator-chosen browserProfile folder, never anything else).
    try {
      const dirs = new Set(dirsByPart.get(profileDirPart(name)) || []);
      dirs.add(browserProfileDir(settings, name));
      for (const dir of dirs) {
        if (dir && existsSync(dir)) {
          rmSync(dir, { recursive: true, force: true });
          profilesDeleted += 1;
          if (!touched.includes(name)) touched.push(name);
        }
      }
    } catch { failed = true; }
  }
  for (const dir of unnamedDirs) {
    try {
      if (existsSync(dir)) {
        rmSync(dir, { recursive: true, force: true });
        profilesDeleted += 1;
      }
    } catch { failed = true; }
  }
  if (failed && closedLanes === 0 && deleted === 0 && profilesDeleted === 0) {
    return { ok: false, error: 'unavailable', cleared: false, closed: false, closedLanes: 0, deleted: 0, profilesDeleted: 0, session: lane.session, namespace: lane.namespace, lanes: [] };
  }
  return { ok: true, cleared: closedLanes > 0 || deleted > 0 || profilesDeleted > 0, closed: closedLanes > 0, closedLanes, deleted, profilesDeleted, session: lane.session, namespace: lane.namespace, lanes: touched };
}

function sendJson(res, code, body, extraHeaders = {}) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Referrer-Policy': 'no-referrer',
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

export function createBrowserDataHandler(options = {}) {
  const getSettings = typeof options.getSettings === 'function' ? options.getSettings : () => ({});
  const loopback = options.isLoopback ?? isLoopbackAddress;
  // 2.4.0: the vault's lane names (index.js reads the vault; this module never does).
  const lanesNow = () => {
    try {
      if (typeof options.getLanes === 'function') return options.getLanes() || [];
      return Array.isArray(options.lanes) ? options.lanes : [];
    } catch { return []; }
  };
  const runOptions = options.run ? { run: options.run, get lanes() { return lanesNow(); } } : { get lanes() { return lanesNow(); } };

  return async function browserDataHandler(req, res) {
    try {
      if (!loopback(req?.socket?.remoteAddress)) return sendJson(res, 403, { ok: false, error: 'loopback_only' });

      const method = String(req.method || '').toUpperCase();
      if (method === 'GET' || method === 'HEAD') {
        let status;
        try { status = browserDataStatus(getSettings(), runOptions); } catch { status = { live: false, savedStates: 0, clearable: false, unavailable: true, lanes: [] }; }
        return sendJson(res, 200, { ok: true, ...status });
      }
      if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' }, { Allow: 'GET, HEAD, POST' });

      const origin = req.headers?.origin;
      const host = req.headers?.host;
      if (origin !== undefined) {
        let same = false;
        try { same = new URL(String(origin)).host === String(host ?? ''); } catch { same = false; }
        if (!same) return sendJson(res, 403, { ok: false, error: 'origin_mismatch' });
      }
      const contentType = String(req.headers?.['content-type'] || '').toLowerCase();
      if (!contentType.startsWith('application/json')) return sendJson(res, 415, { ok: false, error: 'json_required' });

      let body;
      try {
        body = await readJsonBody(req, MAX_BODY_BYTES);
      } catch (error) {
        return sendJson(res, error?.status || 400, { ok: false, error: error?.code || 'bad_request', message: String(error?.message || 'bad request').slice(0, 160) });
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { ok: false, error: 'bad_request', message: 'the body must be a JSON object' });
      if (body.action !== 'clear') return sendJson(res, 400, { ok: false, error: 'unknown_action' });

      const result = clearBrowserData(getSettings(), runOptions);
      if (result.ok !== true) return sendJson(res, 500, { ok: false, error: result.error || 'clear_failed' });
      return sendJson(res, 200, { ok: true, ...result });
    } catch {
      try { return sendJson(res, 500, { ok: false, error: 'clear_failed' }); } catch { /* socket gone */ }
    }
  };
}
