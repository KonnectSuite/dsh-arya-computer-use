// Arya Computer Use - password vault HTTP route for the settings page.
//
// Mounted by index.js on the harness web server at /plugins/arya/vault, next to
// the loopback-only status route. Two verbs:
//
//   GET  -> { ok: true, entries: [{ id, label, site, username, whenToUse, instructions, createdAt, updatedAt }] }
//   POST -> { action: 'add',    site, username, password, label?, whenToUse?, instructions? }
//           { action: 'update', id, site?, username?, password? (blank keeps), label?, whenToUse?, instructions? }
//           { action: 'delete', id }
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

import { addEntry, deleteEntry, listEntries, updateEntry, vaultFilePath } from './vault.mjs';

export const VAULT_PATH = '/plugins/arya/vault';
export const MAX_BODY_BYTES = 16 * 1024;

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
  return { site: body.site, username: body.username, password: body.password, label: body.label, whenToUse: body.whenToUse, instructions: body.instructions, notes: body.notes };
}
function pickUpdate(body) {
  const patch = {};
  for (const key of ['site', 'username', 'password', 'label', 'whenToUse', 'instructions', 'notes']) {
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

  return async function vaultHandler(req, res) {
    try {
      if (!loopback(req?.socket?.remoteAddress)) return sendJson(res, 403, { ok: false, error: 'loopback_only' });

      const method = String(req.method || '').toUpperCase();
      if (method === 'GET' || method === 'HEAD') {
        let entries;
        try {
          entries = listEntries(file);
        } catch (error) {
          return sendJson(res, 500, { ok: false, error: 'vault_unreadable', message: safeVaultMessage(error) });
        }
        return sendJson(res, 200, { ok: true, entries });
      }
      if (method !== 'POST') {
        return sendJson(res, 405, { ok: false, error: 'method_not_allowed' }, { Allow: 'GET, HEAD, POST' });
      }

      // Same-origin guard for the state-changing verb.
      const origin = req.headers?.origin;
      const host = req.headers?.host;
      if (origin !== undefined) {
        let same = false;
        try { same = new URL(String(origin)).host === String(host ?? ''); } catch { same = false; }
        if (!same) return sendJson(res, 403, { ok: false, error: 'origin_mismatch' });
      }
      const contentType = String(req.headers?.['content-type'] || '').toLowerCase();
      if (!contentType.startsWith('application/json')) {
        return sendJson(res, 415, { ok: false, error: 'json_required' });
      }

      let body;
      try {
        body = await readJsonBody(req);
      } catch (error) {
        return sendJson(res, error?.status || 400, { ok: false, error: error?.code || 'bad_request', message: String(error?.message || 'bad request').slice(0, 160) });
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return sendJson(res, 400, { ok: false, error: 'bad_request', message: 'the body must be a JSON object' });
      }

      const action = body.action;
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
}
