// Arya Computer Use - password vault HTTP route for the settings page.
//
// Mounted by index.js on the harness web server at /plugins/arya/vault, next to
// the loopback-only status route. Two verbs:
//
//   GET  -> { ok: true, entries: [{ id, label, site, username, whenToUse, instructions, rememberMe, browserSession, browserSessionSetting, hasPassword, agentGuide, guideProposal, createdAt, updatedAt }], pendingGuides: [...] }
//   POST -> { action: 'add',    site, username, password, label?, whenToUse?, instructions? }
//           { action: 'update', id, site?, username?, password? (blank keeps), label?, whenToUse?, instructions? }
//           { action: 'delete', id }
//           2.3.0:
//           { action: 'export', id }                       -> { ok, guide, fileName, text } (never a password)
//           { action: 'import', guide: text|object, mode?: 'add'|'update-guide', dryRun?: boolean }
//                                                          -> a single guide, OR a whole-inventory backup (kind detected);
//                                                             a backup adds kind: 'inventory' with total/added/skipped/refused
//           { action: 'export-all' }                       -> { ok, kind: 'inventory', count, fileName, text, bundle } (never a password)
//           { action: 'approve-guide', id }                -> applies the EXACT proposed text (metadata only)
//           { action: 'reject-guide', id }                 -> vault.json is not opened at all
//
// There is no approve verb on the agent's tool surface: only this loopback,
// same-origin route (called by the vault page) can approve or reject.
// (`notes` is still accepted as the legacy name of `whenToUse`.)
//
// Rules this module enforces:
//  - loopback clients only (same check as the status route); anything else 403;
//  - POST must be application/json, and when the browser sends an Origin header
//    its host must equal the Host header (same-origin only), so another page in
//    the same browser cannot drive the vault;
//  - no response, error message or log line ever contains a password: every
//    answer is built from publicEntry() (which has no secret field) and errors
//    are fixed strings chosen here.
//
// The store and DPAPI live in mcp/vault.mjs; this file is only the wire.

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { sameOriginRequest } from './live-hub.mjs';
import { addEntry, deleteEntry, listPageEntries, updateEntry, vaultFilePath, exportGuide, importGuide, exportInventory, importInventory, approveGuideProposal, rejectGuideProposal } from './vault.mjs';
import { looksLikeInventory } from './login-inventory.mjs';
import { livePendingProposals, proposalsFilePath } from './vault-proposals.mjs';

export const VAULT_PATH = '/plugins/arya/vault';
// 3.2.1: the app-session capability token travels in this header only (never a
// query string, never a cookie).
export const VAULT_TOKEN_HEADER = 'x-aryavault-token';
export const MAX_BODY_BYTES = 16 * 1024;
// A single guide is at most 12 KB (MAX_GUIDE_BYTES) and a whole-inventory
// backup at most 2 MB (MAX_INVENTORY_BYTES); a JSON body can be up to about
// twice the pasted text (escaped newlines and quotes), so `import` may carry up
// to 6 MB. The guide and inventory parsers refuse an oversized text in their own
// words. Every other action keeps the 16 KB ceiling (MAX_BODY_BYTES).
const BODY_LIMIT = 6 * 1024 * 1024;

export function isLoopbackAddress(address) {
  if (typeof address !== 'string') return false;
  return address === '::1' || address === '::ffff:7f00:1' || address.startsWith('127.') || address.startsWith('::ffff:127.');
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

// Read at most `limit` bytes of a JSON request body. Rejects with an Error that
// carries .status and .code, never any input text.
export function readJsonBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    const fail = (status, code, message) => {
      if (settled) return;
      settled = true;
      const error = new Error(message);
      error.status = status;
      error.code = code;
      reject(error);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      size += buf.length;
      if (size > limit) {
        fail(413, 'body_too_large', `request body is larger than ${limit} bytes`);
        try { req.destroy(); } catch { /* already closed */ }
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const text = Buffer.concat(chunks).toString('utf8');
      try { req.aryaBytes = size; } catch { /* a bare mock request */ }
      if (!text.trim()) {
        const error = new Error('request body is empty');
        error.status = 400;
        error.code = 'empty_body';
        return reject(error);
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        const error = new Error('request body is not valid JSON');
        error.status = 400;
        error.code = 'invalid_json';
        reject(error);
      }
    });
    req.on('error', () => fail(400, 'request_aborted', 'the request stream failed'));
  });
}

// Field allow-lists: nothing a client sends is passed through wholesale, and a
// secret only ever travels in the one `password` slot.
function pickAdd(body) {
  return { site: body.site, username: body.username, password: body.password, label: body.label, whenToUse: body.whenToUse, instructions: body.instructions, notes: body.notes,
    // 2.4.0: the Remember me choice (2.3.0) and the browser lane (2.4.0) travel
    // through this allow-list like every other field the dialog edits.
    rememberMe: body.rememberMe, browserSession: body.browserSession };
}
function pickUpdate(body) {
  const patch = {};
  for (const key of ['site', 'username', 'password', 'label', 'whenToUse', 'instructions', 'notes', 'rememberMe', 'browserSession']) {
    if (body[key] !== undefined) patch[key] = body[key];
  }
  return patch;
}

// Turn a vault.mjs validation error into a fixed, value-free sentence. The
// thrown messages are static and never quote their input; anything unexpected
// (a filesystem error path, say) is replaced by a generic line so a path or a
// stray value cannot leak through.
const KNOWN_VALIDATION = [
  'site must be a host such as example.com, *.example.com or https://example.com/login',
  'username is required', 'username must be text', 'username must be at most 200 characters', 'username must be one line',
  'password is required', 'password must be at most 1024 characters',
  'label must be text', 'label must be at most 80 characters', 'label must be one line',
  'notes must be text', 'notes must be at most 400 characters', 'notes must be one line',
  'whenToUse must be text', 'whenToUse must be at most 300 characters', 'whenToUse must be one line',
  'instructions must be text', 'instructions must be at most 4000 characters', 'instructions must be at most 40 lines',
  'instructions contain characters that are not allowed', 'instructions must not contain the password',
  'rememberMe must be true, false or null',
  'browserSession must be text',
  'browserSession may contain only letters, numbers, hyphens and underscores (at most 64)',
  'browserSession must not start with omb- or bot- (reserved for OpenMausBot)',
  'the password vault needs Windows DPAPI and is available on Windows only',
];
function safeVaultMessage(error) {
  const message = String(error?.message ?? '');
  if (KNOWN_VALIDATION.includes(message)) return message;
  if (message.startsWith('vault encryption helper')) return 'the vault encryption helper failed; the password was not saved';
  if (message.startsWith('vault file is not')) return 'the vault file could not be read';
  return 'the vault could not complete that request';
}

export function createVaultHandler(options = {}) {
  const file = options.file ?? vaultFilePath();
  const loopback = options.isLoopback ?? isLoopbackAddress;
  // 3.2.1 (G-01): every vault request (GET and POST) also needs this host
  // launch's capability token in a custom header. index.js passes the secure
  // login host's token, so one renderer bootstrap covers both routes.
  const capToken = typeof options.capabilityToken === 'string' && options.capabilityToken ? options.capabilityToken : randomBytes(24).toString('hex');
  const tokenOk = (candidate) => {
    const a = Buffer.from(String(candidate ?? ''), 'utf8');
    const b = Buffer.from(capToken, 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
  };
  // 2.4.0: the settings let an entry that uses the shared browser session show
  // the lane it really lands in (the host default session).
  const settingsNow = () => { try { return typeof options.getSettings === 'function' ? (options.getSettings() || {}) : {}; } catch { return {}; } };

  const vaultHandler = async function vaultHandler(req, res) {
    try {
      if (!loopback(req?.socket?.remoteAddress)) return sendJson(res, 403, { ok: false, error: 'loopback_only' });
      // 3.2.1 (G-01): loopback peer + loopback Host allowlist + same Origin
      // when present refuses DNS rebinding and cross-origin pages; the token
      // header then refuses anything that is not the app renderer.
      const hostGuard = sameOriginRequest(req);
      if (!hostGuard.ok) return sendJson(res, 403, { ok: false, error: hostGuard.error });
      const headerTok = req?.headers?.[VAULT_TOKEN_HEADER];
      if (!tokenOk(Array.isArray(headerTok) ? headerTok[0] : headerTok)) return sendJson(res, 401, { ok: false, error: 'token_required' });

      const method = String(req.method || '').toUpperCase();
      if (method === 'GET' || method === 'HEAD') {
        let entries, pendingGuides = [];
        try {
          entries = listPageEntries(file, settingsNow());
          pendingGuides = livePendingProposals(entries, proposalsFilePath(file));
        } catch (error) {
          return sendJson(res, 500, { ok: false, error: 'vault_unreadable', message: safeVaultMessage(error) });
        }
        return sendJson(res, 200, { ok: true, entries, pendingGuides });
      }
      if (method !== 'POST') {
        return sendJson(res, 405, { ok: false, error: 'method_not_allowed' }, { Allow: 'GET, HEAD, POST' });
      }

      // Origin/Host were already checked by the guard above.
      const contentType = String(req.headers?.['content-type'] || '').toLowerCase();
      if (!contentType.startsWith('application/json')) {
        return sendJson(res, 415, { ok: false, error: 'json_required' });
      }

      let body;
      try {
        body = await readJsonBody(req, BODY_LIMIT);
      } catch (error) {
        return sendJson(res, error?.status || 400, { ok: false, error: error?.code || 'bad_request', message: String(error?.message || 'bad request').slice(0, 160) });
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return sendJson(res, 400, { ok: false, error: 'bad_request', message: 'the body must be a JSON object' });
      }

      const action = body.action;
      // Every action but `import` keeps the 16 KB ceiling: only a pasted guide may
      // be larger (up to 80 KB on the wire), and the guide parser refuses anything
      // over 12 KB in its own words.
      if (action !== 'import' && Number(req.aryaBytes || 0) > MAX_BODY_BYTES) {
        return sendJson(res, 413, { ok: false, error: 'body_too_large', message: `request body is larger than ${MAX_BODY_BYTES} bytes` });
      }
      try {
        if (action === 'add') {
          const entry = addEntry(pickAdd(body), file);
          return sendJson(res, 200, { ok: true, entry });
        }
        if (action === 'update') {
          const id = typeof body.id === 'string' ? body.id.trim() : '';
          if (!id) return sendJson(res, 400, { ok: false, error: 'id_required' });
          const entry = updateEntry(id, pickUpdate(body), file);
          if (!entry) return sendJson(res, 404, { ok: false, error: 'not_found' });
          return sendJson(res, 200, { ok: true, entry });
        }
        if (action === 'delete') {
          const id = typeof body.id === 'string' ? body.id.trim() : '';
          if (!id) return sendJson(res, 400, { ok: false, error: 'id_required' });
          const removed = deleteEntry(id, file);
          if (!removed) return sendJson(res, 404, { ok: false, error: 'not_found' });
          return sendJson(res, 200, { ok: true, deleted: true, id });
        }
        if (action === 'export') {
          const id = typeof body.id === 'string' ? body.id.trim() : '';
          if (!id) return sendJson(res, 400, { ok: false, error: 'id_required' });
          const result = exportGuide(id, file);
          if (!result) return sendJson(res, 404, { ok: false, error: 'not_found' });
          // The guide is built from the public view: no password, no id, no timestamps.
          return sendJson(res, 200, { ok: true, guide: result.guide, fileName: result.fileName, text: result.text });
        }
        if (action === 'export-all') {
          const result = exportInventory(file);
          // Every item is built from the public view: no password, no id, no timestamps.
          return sendJson(res, 200, { ok: true, kind: 'inventory', count: result.count, fileName: result.fileName, text: result.text, bundle: result.bundle });
        }
        if (action === 'import') {
          if (looksLikeInventory(body.guide)) {
            const result = importInventory(body.guide, { dryRun: body.dryRun === true }, file);
            if (!result.ok) return sendJson(res, result.status || 400, { ok: false, error: result.error, message: result.message });
            return sendJson(res, 200, result);
          }
          const result = importGuide(body.guide, { mode: body.mode, dryRun: body.dryRun === true }, file);
          if (!result.ok) {
            const extra = {};
            if (result.existingId) { extra.existingId = result.existingId; extra.existingLabel = result.existingLabel; }
            return sendJson(res, result.status || 400, { ok: false, error: result.error, message: result.message, ...extra });
          }
          if (body.dryRun === true) return sendJson(res, 200, { ok: true, kind: 'guide', guide: result.guide, duplicate: result.duplicate || null, labelClash: result.labelClash === true });
          return sendJson(res, 200, { ok: true, kind: 'guide', entry: result.entry, updatedExisting: result.updatedExisting === true });
        }
        if (action === 'approve-guide') {
          const id = typeof body.id === 'string' ? body.id.trim() : '';
          if (!id) return sendJson(res, 400, { ok: false, error: 'id_required' });
          const result = approveGuideProposal(id, file);
          if (!result.ok) return sendJson(res, result.status || 409, { ok: false, error: result.error, message: result.message });
          return sendJson(res, 200, { ok: true, entry: result.entry, proposal: result.proposal });
        }
        if (action === 'reject-guide') {
          const id = typeof body.id === 'string' ? body.id.trim() : '';
          if (!id) return sendJson(res, 400, { ok: false, error: 'id_required' });
          const result = rejectGuideProposal(id, file);
          if (!result.ok) return sendJson(res, result.status || 409, { ok: false, error: result.error, message: result.message });
          return sendJson(res, 200, { ok: true, proposal: result.proposal });
        }
        return sendJson(res, 400, { ok: false, error: 'unknown_action' });
      } catch (error) {
        const message = safeVaultMessage(error);
        const validation = KNOWN_VALIDATION.includes(String(error?.message ?? ''));
        return sendJson(res, validation ? 400 : 500, { ok: false, error: validation ? 'invalid_entry' : 'vault_error', message });
      }
    } catch {
      // Last line of defence: an unexpected throw still answers, with no detail.
      try { return sendJson(res, 500, { ok: false, error: 'vault_error' }); } catch { /* socket gone */ }
    }
  };
  try { vaultHandler.capabilityToken = capToken; } catch { /* frozen */ }
  return vaultHandler;
}
