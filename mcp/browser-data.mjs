// Arya Computer Use — "Clear browser data" (sign out of everything the web lane remembered).
//
// Mounted by index.js on the harness web server at /plugins/arya/browser, loopback only.
//
//   GET  -> { ok, session, namespace, attached, remember, profile, stateFile,
//             live, savedStates, clearable, unavailable, directory }
//   POST { action: 'clear' }
//        -> { ok, cleared, closed, deleted, session, namespace }
//
// 2.3.0 turned browser session persistence ON by default (browserRememberSessions:
// the agent-browser MCP server gets a bare --restore, whose restore key is the
// session name). This route is the off-switch: turning the setting off stops new
// state being saved, and this clears what was already saved.
//
// What "clear" does, with agent-browser 0.45.1's own commands:
//   1. `close` ends this lane's session (its daemon and the browser it owns).
//   2. `state clear <session>` deletes the saved restore-state files for that
//      restore key only -- cookies and local storage kept by --restore. Other
//      sessions' files and other restore keys are left alone.
// It never opens the password vault, and it never deletes a browser profile
// folder or a state file the person chose themselves (browserProfile,
// browserStateFile): those are theirs. When the lane is attached to the person's
// own browser over CDP (browserCdp) nothing is persisted by us, so nothing is
// cleared -- the status says so (attached: true) and the page explains it.
//
// Loopback clients only; POST must be application/json, and when the browser
// sends an Origin header its host must equal the Host header (same-origin only).

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { isLoopbackAddress, readJsonBody } from './vault-http.mjs';

export const BROWSER_PATH = '/plugins/arya/browser';
const MAX_BODY_BYTES = 16 * 1024;
const CLI_TIMEOUT_MS = 30000;

const text = (value) => (typeof value === 'string' ? value.trim() : '');

// What the web lane's agent-browser process is started with (mcp/policy-relay.mjs
// browserArgs): --session <browserSession|default>, --namespace if set, and a bare
// --restore unless the person turned Remember sessions off or attached a browser.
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
  };
}

function cliShim() {
  try {
    return createRequire(import.meta.url).resolve('agent-browser/bin/agent-browser.js');
  } catch {
    return null;
  }
}

// Run one agent-browser CLI command and parse its JSON answer. `--json` is put
// after the command word, the form verified against 0.45.1 on Windows.
export function runAgentBrowser(args, options = {}) {
  const shim = cliShim();
  if (!shim) return { ok: false, unavailable: true, json: null };
  let result;
  try {
    result = spawnSync(process.execPath, [shim, ...args], {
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

// A saved restore state file belongs to the restore key (= the session name
// with a bare --restore). agent-browser 0.45.1 writes v2@.<key>.<session-id>.json
// (or .json.enc), with .previous backups; older files were <key>.json.
export function stateFilesForKey(files, key) {
  const esc = String(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const v2 = new RegExp('^v2@\\.' + esc + '\\.[^/\\\\]+\\.json(?:\\.enc)?(?:\\.previous)?$');
  const legacy = new RegExp('^' + esc + '\\.json(?:\\.enc)?(?:\\.previous)?$');
  return (Array.isArray(files) ? files : []).filter((file) => typeof file?.filename === 'string' && (v2.test(file.filename) || legacy.test(file.filename)));
}

// Is there anything to clear? Live session (close ends it) or saved state files.
export function browserDataStatus(settings = {}, options = {}) {
  const lane = browserLane(settings);
  if (lane.attached) {
    return { ...lane, live: false, savedStates: 0, clearable: false, unavailable: false, directory: null };
  }
  const run = options.run || ((args) => runAgentBrowser(args));
  const info = run([...globalFlags(lane), 'session', 'info', '--json']);
  if (!info || info.unavailable) {
    return { ...lane, live: false, savedStates: 0, clearable: false, unavailable: true, directory: null };
  }
  const live = Boolean(info.ok && info.json?.data?.active);
  const list = run([...globalFlags(lane), 'state', 'list', '--json']);
  const files = stateFilesForKey(list?.json?.data?.files, lane.session);
  const directory = typeof list?.json?.data?.directory === 'string' ? list.json.data.directory : null;
  return { ...lane, live, savedStates: files.length, clearable: live || files.length > 0, unavailable: false, directory };
}

// Close the lane's live session, then remove the saved state for its restore key.
export function clearBrowserData(settings = {}, options = {}) {
  const lane = browserLane(settings);
  if (lane.attached) return { ok: true, cleared: false, attached: true, closed: false, deleted: 0, session: lane.session, namespace: lane.namespace };
  const run = options.run || ((args) => runAgentBrowser(args));
  const closeRes = run([...globalFlags(lane), 'close', '--json']);
  if (!closeRes || closeRes.unavailable) return { ok: false, error: 'unavailable', cleared: false, closed: false, deleted: 0, session: lane.session, namespace: lane.namespace };
  const closed = Boolean(closeRes.ok && closeRes.json?.data?.closed);
  const clearRes = run([...globalFlags(lane), 'state', 'clear', lane.session, '--json']);
  if (!clearRes || clearRes.unavailable) return { ok: false, error: 'unavailable', cleared: closed, closed, deleted: 0, session: lane.session, namespace: lane.namespace };
  if (!clearRes.ok) return { ok: false, error: 'clear_failed', cleared: closed, closed, deleted: 0, session: lane.session, namespace: lane.namespace };
  const raw = clearRes.json?.data?.deleted;
  const deleted = Number.isFinite(raw) ? raw : 0;
  return { ok: true, cleared: closed || deleted > 0, closed, deleted, session: lane.session, namespace: lane.namespace };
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
  const runOptions = options.run ? { run: options.run } : {};

  return async function browserDataHandler(req, res) {
    try {
      if (!loopback(req?.socket?.remoteAddress)) return sendJson(res, 403, { ok: false, error: 'loopback_only' });

      const method = String(req.method || '').toUpperCase();
      if (method === 'GET' || method === 'HEAD') {
        let status;
        try { status = browserDataStatus(getSettings(), runOptions); } catch { status = { live: false, savedStates: 0, clearable: false, unavailable: true }; }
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
