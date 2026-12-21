// Arya Computer Use — secure password entry ("ask the person, never chat").
//
// The model calls vault_request_login with metadata only (site, optional url,
// username, label, reason, optional entryId, timeoutSeconds). The host opens a
// modal card inside AryaCode (owned by this plugin, served on its own loopback
// route). The person types the password into that card; the card posts it
// straight to this module's loopback resolve route, which saves it through the
// existing DPAPI vault store (addEntry / updateEntry). The password is never an
// argument of any tool, never part of a tool result, never written to a log or
// audit line, never returned to the page, and never echoed in a confirmation.
//
// Security model:
//  - Every route is loopback-only, loopback Host only, same-Origin only, and
//    (except GET /capability) needs a random 192-bit app-session capability
//    token. /capability is same-origin readable only.
//  - One request is active at a time. A request id ('s' + 128 bits) and a
//    per-request card token (192 bits) are random and bound to the tool call's
//    sessionId/callId in memory only. A submission is accepted only while that
//    exact prompt is active; once it settles (saved, cancelled or timed out) it
//    cannot be reused, and late submissions answer expired/not_active without
//    touching the vault.
//  - The agent cannot prefill or read the password field: no route returns it,
//    and the tool result carries metadata only (status, entry id, label, site,
//    username, browser lane).
//  - Update keeps every other field of the entry (whenToUse, instructions,
//    rememberMe, browserSession, createdAt, guideBy …) because only site,
//    username, label and the secret are passed to updateEntry.
//  - Existing vault routes/tools still never return or decrypt a password
//    except the fill path (vault_fill), which only fills after a site match.

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  sameOriginRequest, rendererBootstrapRequest, redactText, isSecretKey, clampNumber, parseArgs, sessionIdOf, callIdOf,
} from './live-hub.mjs';
import {
  parseSiteSpec, checkSiteMatch, addEntry, updateEntry, findEntry, listEntries, vaultFilePath,
} from './vault.mjs';

export const SECURE_PREFIX = '/plugins/arya/secure';
export const REQUEST_TOOL_NAME = 'vault_request_login';
export const REQUEST_TOOL_WIRE = 'mcp__arya_browser__vault_request_login';
export const DEFAULT_REQUEST_TIMEOUT_SEC = 180;
export const MIN_REQUEST_TIMEOUT_SEC = 30;
export const MAX_REQUEST_TIMEOUT_SEC = 240;
export const MAX_REQUEST_BODY_BYTES = 16 * 1024;
export const SECURE_TOKEN_HEADER = 'x-aryasecure-token';
// 3.2.1: the per-request card credentials travel in headers (never a URL).
export const SECURE_ID_HEADER = 'x-arya-secure-id';
export const SECURE_CARD_HEADER = 'x-arya-secure-card';
export const DEFAULT_CARD_FILE = new URL('./secure-card.html', import.meta.url);
const MAX_AUDIT_BYTES = 2 * 1024 * 1024;

const oneLine = (value, max) => String(value ?? '').replace(/[\r\n\t\x00-\x1f]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a ?? ''), 'utf8');
  const y = Buffer.from(String(b ?? ''), 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
};

/* --------------------------------------------------------- site/username matching */

// Two site specs overlap when they describe the same login host. The scheme is
// ignored (https://example.com and example.com are the same sign-in site); a
// wildcard covers subdomains; a port or path pin, when present on both, must
// agree. Username comparison is trimmed and case-insensitive.
export function sitesOverlap(a, b) {
  const x = parseSiteSpec(a);
  const y = parseSiteSpec(b);
  if (!x || !y) return false;
  if (x.port && y.port && x.port !== y.port) return false;
  if (x.path && y.path && x.path !== y.path) return false;
  if (x.wildcard && y.wildcard) return x.host === y.host;
  if (x.wildcard) return y.host.endsWith(`.${x.host}`) && y.host !== x.host;
  if (y.wildcard) return x.host.endsWith(`.${y.host}`) && x.host !== y.host;
  return x.host === y.host;
}

// 3.2.1 (M-25): two site specs describe the same login only when every pinned
// part agrees (scheme, host, wildcard, port, path). Used to leave site untouched
// on a password-only update.
export function sameSiteSpec(a, b) {
  const x = parseSiteSpec(a);
  const y = parseSiteSpec(b);
  if (!x || !y) return false;
  return x.scheme === y.scheme && x.host === y.host && x.wildcard === y.wildcard && x.port === y.port && x.path === y.path;
}

export function normalizedUsername(value) {
  return String(value ?? '').trim().toLowerCase();
}

export function findLoginMatches(entries, site, username, fileHint = null) {
  const user = normalizedUsername(username);
  const list = Array.isArray(entries) ? entries : [];
  const out = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    if (!sitesOverlap(entry.site, site)) continue;
    if (user && normalizedUsername(entry.username) !== user) continue;
    out.push({
      id: entry.id,
      label: entry.label ?? '',
      site: entry.site,
      username: entry.username,
      hasPassword: entry.hasPassword === true,
      updatedAt: entry.updatedAt ?? null,
    });
  }
  out.sort((left, right) => String(left.label || '').localeCompare(String(right.label || ''))
    || String(left.id).localeCompare(String(right.id)));
  return out;
}

function defaultLabelFor(site) {
  const spec = parseSiteSpec(site);
  return spec?.host ?? 'sign-in';
}

// 3.2.1 (M-46): the exact stored form the person is asked to confirm.
export function siteInfoOf(spec) {
  if (!spec) return null;
  const scheme = spec.scheme || null;
  const tail = (spec.port ? ':' + spec.port : '') + (spec.path || '');
  const canonical = (scheme ? scheme + '://' : '') + (spec.wildcard ? '*.' : '') + spec.host + tail;
  return {
    raw: spec.raw, scheme, host: spec.host, wildcard: spec.wildcard === true, port: spec.port || '', path: spec.path || '',
    canonical,
    display: spec.wildcard ? canonical + '  (any sub-domain of ' + spec.host + ')' : canonical,
    insecure: scheme === 'http',
    punycode: /(^|\.)xn--/i.test(spec.host),
    schemePinned: Boolean(scheme),
  };
}

function pageInfoOf(urlInput) {
  const raw = typeof urlInput === 'string' ? urlInput.trim() : '';
  if (!raw || raw.length > 2048) return { ok: !raw, page: null };
  let parsed;
  try { parsed = new URL(raw); } catch { return { ok: false, page: null, error: 'invalid_url' }; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { ok: false, page: null, error: 'invalid_url' };
  if (parsed.username || parsed.password) return { ok: false, page: null, error: 'invalid_url' };
  // Show the origin and path only: a query string can carry a token.
  const displayUrl = parsed.origin + (parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '');
  return { ok: true, page: { origin: parsed.origin, host: parsed.host, url: displayUrl }, parsed };
}

/* ---------------------------------------------------------------- audit (metadata only) */

function appendAuditFile(file, entry) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    try {
      if (existsSync(file) && statSync(file).size > MAX_AUDIT_BYTES) {
        renameSync(file, join(dirname(file), 'audit.prev.ndjson'));
      }
    } catch { /* no previous file */ }
    appendFileSync(file, JSON.stringify(entry) + '\n');
  } catch { /* audit is best effort; never fails a request */ }
}

/* --------------------------------------------------------------------- messages */

const SAFE_MESSAGES = new Map([
  ['site must be a host such as example.com, *.example.com or https://example.com/login', 'Enter a site such as example.com.'],
  ['username is required', 'Enter a username.'],
  ['username must be text', 'Enter a username.'],
  ['username must be at most 200 characters', 'The username is too long (200 characters at most).'],
  ['username must be one line', 'The username must be one line.'],
  ['password is required', 'Enter a password.'],
  ['password must be at most 1024 characters', 'The password is too long (1024 characters at most).'],
  ['label must be text', 'The label must be text.'],
  ['label must be at most 80 characters', 'The label is too long (80 characters at most).'],
  ['label must be one line', 'The label must be one line.'],
  ['instructions must not contain the password', 'The saved sign-in steps contain this password. Change the password or edit the sign-in steps in Settings → Plugins → Computer Use → Password vault.'],
  ['the password vault needs Windows DPAPI and is available on Windows only', 'The password vault is available on Windows only.'],
]);

function safeMessageFor(error, fallback = 'The vault could not save this login. Nothing was changed.') {
  const message = String(error?.message ?? '');
  if (SAFE_MESSAGES.has(message)) return SAFE_MESSAGES.get(message);
  if (message.startsWith('vault encryption helper')) return 'The Windows encryption helper failed; nothing was changed.';
  if (message.startsWith('vault file is not')) return 'The vault file could not be read; nothing was changed.';
  return fallback;
}

function json(res, code, body, extraHeaders = {}) {
  try {
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Referrer-Policy': 'no-referrer',
      ...extraHeaders,
    });
    res.end(JSON.stringify(body));
  } catch { /* socket gone */ }
}

function readJsonBody(req, limit = MAX_REQUEST_BODY_BYTES) {
  return new Promise((resolvePromise, reject) => {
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
      size += chunk.length;
      if (size > limit) {
        fail(413, 'body_too_large', 'request body is too large');
        try { req.destroy(); } catch { /* gone */ }
        return;
      }
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    req.on('end', () => {
      if (settled) return;
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return fail(400, 'empty_body', 'request body is empty');
      let parsed;
      try { parsed = JSON.parse(text); } catch { fail(400, 'invalid_json', 'request body is not valid JSON'); return; }
      settled = true;
      resolvePromise(parsed);
    });
    req.on('error', () => fail(400, 'request_aborted', 'the request stream failed'));
  });
}

/* ------------------------------------------------------------------- the broker */

export function createSecureLogin(options = {}) {
  const controlDir = options.controlDir;
  const file = options.file ?? vaultFilePath();
  const getSettings = typeof options.getSettings === 'function' ? options.getSettings : () => ({});
  const log = typeof options.log === 'function' ? options.log : () => {};
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const vault = options.vault ?? { addEntry, updateEntry, findEntry, listEntries };
  const cardFile = options.cardFile ?? DEFAULT_CARD_FILE;
  // Optional best-effort probe of the browser lane's current URL for the
  // anti-phishing warning (M-48). null = not wired (no warning shown).
  const readLaneUrl = typeof options.readLaneUrl === 'function' ? options.readLaneUrl : null;
  const auditFile = join(controlDir ?? dirname(file), 'secure', 'audit.ndjson');

  // Per host launch: the capability token the same-origin renderer and the card
  // need for every route (the one bootstrap route is origin-guarded only).
  const capToken = randomBytes(24).toString('hex');
  // 3.2.1: the capability token is accepted ONLY in its custom header. A
  // query-string token is ignored (tokens never belong in URLs).
  const headerValue = (req, name) => {
    const header = req?.headers?.[name];
    return String((Array.isArray(header) ? header[0] : header) || '').trim();
  };
  const tokenFrom = (req) => headerValue(req, SECURE_TOKEN_HEADER);
  const cardCredentials = (req) => ({ id: headerValue(req, SECURE_ID_HEADER), cardToken: headerValue(req, SECURE_CARD_HEADER) });
  const cardTokenMatches = (rec, candidate) => Boolean(rec && safeEqual(rec.cardToken, candidate));

  const state = {
    pending: null,
    last: null,
  };

  function audit(entry) {
    try { appendAuditFile(auditFile, { at: new Date(now()).toISOString(), ...entry }); } catch { /* best effort */ }
  }

  function settingsNow() {
    try { return getSettings() || {}; } catch { return {}; }
  }

  function listPublicEntries() {
    return vault.listEntries(file, settingsNow());
  }

  function matchesFor(site, username) {
    let entries = [];
    try { entries = listPublicEntries(); } catch { entries = []; }
    return findLoginMatches(entries, site, username);
  }

  function publicPending(rec) {
    if (!rec) return null;
    return {
      id: rec.id, cardToken: rec.cardToken, kind: REQUEST_TOOL_NAME,
      site: rec.site, label: rec.label, username: rec.username, reason: rec.reason,
      createdAt: rec.createdAt, expiresAt: rec.expiresAt,
    };
  }

  function cleanup(rec) {
    if (rec?.timer) { try { clearTimeout(rec.timer); } catch { /* gone */ } rec.timer = null; }
  }

  function settle(rec, outcome) {
    if (!rec || rec.settled) return;
    rec.settled = true;
    rec.phase = 'settled';
    cleanup(rec);
    if (state.pending === rec) state.pending = null;
    const last = {
      id: rec.id, status: outcome.answer, at: now(), site: rec.site, username: rec.username,
      entry: outcome.entry ? { id: outcome.entry.id, label: outcome.entry.label, site: outcome.entry.site, username: outcome.entry.username } : null,
    };
    state.last = last;
    audit({
      type: 'secure.resolve', id: rec.id, sessionId: rec.sessionId ?? null, site: rec.site,
      username: rec.username ?? '', status: outcome.answer,
      mode: outcome.mode ?? null, entryId: outcome.entry?.id ?? null,
    });
    try { rec.resolve(outcome); } catch { /* promise already gone */ }
  }

  function raise(recInput) {
    const rec = { ...recInput, phase: 'open', settled: false, timer: null };
    return new Promise((resolvePromise) => {
      rec.resolve = resolvePromise;
      state.pending = rec;
      audit({
        type: 'secure.raise', id: rec.id, sessionId: rec.sessionId ?? null, callId: rec.callId ?? null,
        site: rec.site, username: rec.username ?? '', label: rec.label ?? '',
        requestedEntryId: rec.requestedEntryId ?? null, expiresAt: rec.expiresAt,
      });
      const ms = Math.max(0, rec.expiresAt - now());
      rec.timer = setTimeout(() => settle(rec, { answer: 'timeout' }), ms);
      rec.timer.unref?.();
      // M-48 (best effort): compare the browser lane's current URL with the site.
      rec.laneCheck = { checked: false, ok: null, url: null, message: null };
      if (readLaneUrl) {
        Promise.resolve().then(() => readLaneUrl(rec)).then((laneUrl) => {
          if (!rec || rec.settled) return;
          const raw = typeof laneUrl === 'string' ? laneUrl.trim() : '';
          if (!raw) return;
          let origin = null;
          try { origin = new URL(raw).origin; } catch { origin = null; }
          if (!origin) return;
          if (checkSiteMatch(rec.site, raw).ok) rec.laneCheck = { checked: true, ok: true, url: origin, message: null };
          else rec.laneCheck = { checked: true, ok: false, url: origin, message: 'Arya\'s browser is currently on ' + origin + ', not on ' + rec.site + '. Check that this is the site you mean before saving.' };
        }).catch(() => { /* the warning is optional; the card stays valid */ });
      }
    });
  }

  /* ------------------------------------------------------- tool call (model side) */

  function errPayload(error, message, extra = {}) {
    return { isError: true, payload: { ok: false, error, message, ...extra } };
  }
  function okPayload(payload) {
    return { isError: false, payload };
  }
  // 3.2.2: every outcome is plain JSON in the harness' authored tool-result
  // shape. A success is { isError: false, content, value: { content } } (the
  // canonical MCP value). A failure is { isError: true, content, error } and
  // carries NO `value`: the tool registry's normalizeDispatchResult keeps
  // result.error, and materializeFinalResult then requires lossless JSON.
  // Returning a value beside isError:true (3.2.1) produced
  // { isError:true, error: undefined, content } and the model saw only
  // "Error: tool result must be losslessly JSON-serializable" instead of the
  // timeout/cancelled payload.
  function asResult({ isError, payload }) {
    const text = JSON.stringify(payload);
    const content = [{ type: 'text', text }];
    if (isError) {
      const code = typeof payload?.error === 'string' && payload.error ? payload.error : 'vault_request_login_failed';
      return {
        isError: true,
        content,
        error: { message: 'vault_request_login: ' + code, info: { name: 'VaultRequestLoginError', code, ...(typeof payload?.status === 'string' ? { reason: payload.status } : {}) } },
      };
    }
    return { isError: false, content, value: { content } };
  }
  // Last-resort failure for an unexpected throw inside handleToolCall: still
  // the same plain failure shape, never a secret and never a non-JSON value.
  function failureResult(error) {
    void error;
    return asResult(errPayload('internal_error', 'The secure password card could not be completed because of an internal error. Nothing was saved or changed.'));
  }

  async function handleToolCall(exec) {
    const args = parseArgs(exec?.arguments);
    // No secret ever travels in tool arguments. Refuse a call that tries.
    const secretKeys = Object.keys(args).filter((key) => isSecretKey(key));
    if (secretKeys.length > 0) {
      audit({ type: 'secure.call_refused', reason: 'secret_argument', keys: secretKeys.map((k) => oneLine(k, 40)) });
      return asResult(errPayload('password_not_accepted',
        'Never put a password, one-time code or other secret in a tool argument. Call vault_request_login with metadata only (site, url, username, label, reason); the person types the password into the secure card.'));
    }

    const pageInfo = pageInfoOf(args.url ?? args.origin);
    if (!pageInfo.ok) {
      return asResult(errPayload('invalid_url', 'url must be an http(s) web address such as https://example.com/login (no userinfo).'));
    }
    let siteRaw = oneLine(args.site, 300);
    if (!siteRaw && pageInfo.page) siteRaw = pageInfo.page.host;
    if (!siteRaw) {
      return asResult(errPayload('site_required', 'Pass site (for example example.com or https://example.com/login) or url.'));
    }
    const spec = parseSiteSpec(siteRaw);
    if (!spec) {
      return asResult(errPayload('invalid_site', 'site must be a host such as example.com, *.example.com or https://example.com/login.'));
    }
    if (pageInfo.page) {
      const match = checkSiteMatch(spec.raw, pageInfo.parsed.href);
      if (!match.ok) {
        return asResult(errPayload('site_url_mismatch',
          `The page URL ${pageInfo.page.url} does not belong to the requested site (${spec.raw}). Ask for the login of the exact site you are on.`));
      }
    }

    let username = '';
    if (args.username !== undefined && args.username !== null) {
      if (typeof args.username !== 'string') return asResult(errPayload('invalid_args', 'username must be text.'));
      username = oneLine(args.username, 200);
      if (args.username.trim().length > 200) return asResult(errPayload('invalid_args', 'username must be at most 200 characters.'));
    }
    let label = '';
    if (args.label !== undefined && args.label !== null) {
      if (typeof args.label !== 'string') return asResult(errPayload('invalid_args', 'label must be text.'));
      label = oneLine(args.label, 80);
      if (args.label.trim().length > 80) return asResult(errPayload('invalid_args', 'label must be at most 80 characters.'));
    }
    const reason = oneLine(redactText(args.reason ?? '', 300), 300);
    if (!reason) return asResult(errPayload('reason_required', 'Pass reason: one plain sentence shown to the person saying why Arya needs this login.'));

    let requestedEntryId = '';
    if (args.entryId !== undefined && args.entryId !== null && String(args.entryId).trim() !== '') {
      requestedEntryId = String(args.entryId).trim();
      let entry = null;
      try { entry = vault.findEntry(requestedEntryId, file); } catch (error) {
        return asResult(errPayload('vault_unavailable', safeMessageFor(error, 'The password vault could not be read.')));
      }
      if (!entry) return asResult(errPayload('entry_not_found', 'No vault entry has that entryId. Call vault_list to see the saved entries.'));
      if (!sitesOverlap(entry.site, spec.raw)) {
        return asResult(errPayload('entry_site_mismatch', `Entry ${requestedEntryId} is for ${entry.site}, which does not match the requested site ${spec.raw}.`));
      }
    }

    if (state.pending) {
      return asResult(errPayload('busy', 'Another secure password card is already open. Wait for it to be submitted, cancelled or timed out before opening another.', {
        pendingSite: state.pending.site, pendingExpiresAt: state.pending.expiresAt,
      }));
    }

    const timeoutSeconds = clampNumber(args.timeoutSeconds, MIN_REQUEST_TIMEOUT_SEC, MAX_REQUEST_TIMEOUT_SEC, DEFAULT_REQUEST_TIMEOUT_SEC);
    const createdAt = now();
    const rec = {
      id: 's' + randomBytes(16).toString('hex'),
      cardToken: randomBytes(24).toString('hex'),
      sessionId: sessionIdOf(exec),
      callId: callIdOf(exec),
      site: spec.raw,
      username,
      label,
      reason,
      page: pageInfo.page ? { origin: pageInfo.page.origin, url: pageInfo.page.url } : null,
      requestedEntryId: requestedEntryId || null,
      createdAt,
      expiresAt: createdAt + timeoutSeconds * 1000,
    };

    const outcome = await raise(rec);
    if (outcome.answer === 'saved' || outcome.answer === 'updated') {
      const entry = outcome.entry ?? {};
      const actionText = outcome.answer === 'updated' ? 'Updated the existing vault login in place' : 'Created a new vault login';
      return asResult(okPayload({
        ok: true,
        status: outcome.answer,
        requestId: rec.id,
        entry: {
          id: entry.id, label: entry.label ?? '', site: entry.site, username: entry.username,
          hasPassword: true, browserSession: entry.browserSession ?? null,
        },
        note: `${actionText}. The person typed the password in the secure card and it went straight into the Windows-encrypted vault; you never saw it. Next: call vault_fill with id ${entry.id} on the login page in this entry's browser lane (${entry.browserSession ?? 'default'}); if the page is not open yet, open it first with agent_browser_open {url, session:'${entry.browserSession ?? 'default'}'}.`,
      }));
    }
    if (outcome.answer === 'cancelled') {
      return asResult(errPayload('cancelled',
        `Cancelled: the person closed the secure password card for ${rec.site}. Nothing was saved or changed. Do not ask for a password in chat; call vault_request_login again only if the sign-in is still needed.`, { status: 'cancelled', requestId: rec.id }));
    }
    return asResult(errPayload('timeout',
      `Timed out waiting for the person to enter the password for ${rec.site} in the secure card. Nothing was saved or changed. Never ask the person to type a password in chat; call vault_request_login again if the login is still needed.`, { status: 'timeout', requestId: rec.id }));
  }

  /* --------------------------------------------------------- card-facing routes */

  function activeFor(id, cardToken) {
    const rec = state.pending;
    if (!rec) return null;
    if (String(id ?? '') !== rec.id) return null;
    if (!cardTokenMatches(rec, cardToken)) return null;
    return rec;
  }

  function expireIfDue(rec) {
    if (rec && rec.phase === 'open' && now() > rec.expiresAt) {
      settle(rec, { answer: 'timeout' });
      return true;
    }
    return false;
  }

  function cardData(rec) {
    let entries = [];
    try { entries = listPublicEntries(); } catch { entries = []; }
    const matches = findLoginMatches(entries, rec.site, rec.username);
    // Same site, different username: shown as a near-match note (never an update).
    let sameSiteOtherUsers = [];
    try {
      const user = normalizedUsername(rec.username);
      sameSiteOtherUsers = entries
        .filter((entry) => entry && sitesOverlap(entry.site, rec.site) && (!rec.username || normalizedUsername(entry.username) !== user))
        .map((entry) => ({ id: entry.id, label: entry.label ?? '', site: entry.site, username: entry.username }))
        .slice(0, 8);
    } catch { sameSiteOtherUsers = []; }
    let selectedEntryId = null;
    if (rec.requestedEntryId && matches.some((m) => m.id === rec.requestedEntryId)) selectedEntryId = rec.requestedEntryId;
    else if (matches.length === 1) selectedEntryId = matches[0].id;
    const selected = selectedEntryId ? (matches.find((m) => m.id === selectedEntryId) ?? null) : null;
    // M-25/M-27: for an update the card is prefilled with the stored entry's exact
    // fields, so an untouched Save changes only the password.
    const displaySite = selected ? selected.site : rec.site;
    const displayUsername = selected ? selected.username : rec.username;
    const displayLabel = selected ? (selected.label || defaultLabelFor(selected.site)) : (rec.label || defaultLabelFor(rec.site));
    const spec = parseSiteSpec(displaySite);
    const siteInfo = siteInfoOf(spec);
    const suggestedMode = selectedEntryId ? 'update' : matches.length > 1 ? 'choose' : matches.length === 0 ? 'create' : 'choose';
    return {
      ok: true,
      id: rec.id,
      site: displaySite,
      username: displayUsername,
      label: displayLabel,
      requested: { site: rec.site, username: rec.username, label: rec.label || '' },
      reason: rec.reason,
      page: rec.page,
      siteInfo,
      sameSiteOtherUsers,
      laneCheck: rec.laneCheck ?? { checked: false, ok: null, url: null, message: null },
      expiresAt: rec.expiresAt,
      serverTime: now(),
      matches,
      selectedEntryId,
      suggestedMode,
      limits: { maxUsername: 200, maxLabel: 80, maxPassword: 1024 },
    };
  }

  async function resolveRequest(body) {
    const rec = activeFor(body.id, body.cardToken);
    if (!rec) return { status: 404, body: { ok: false, error: 'not_active', message: 'This password request is no longer active. Nothing was saved.' } };
    if (expireIfDue(rec)) return { status: 410, body: { ok: false, error: 'expired', message: 'This password request expired. Nothing was saved.' } };
    if (rec.phase !== 'open') return { status: 409, body: { ok: false, error: 'already_in_progress', message: 'This password request is already being saved. Nothing else to do.' } };

    const action = body.action === 'cancel' ? 'cancel' : body.action === 'submit' ? 'submit' : null;
    if (!action) return { status: 400, body: { ok: false, error: 'bad_action', message: 'Unknown action.' } };
    if (action === 'cancel') {
      settle(rec, { answer: 'cancelled' });
      return { status: 200, body: { ok: true, status: 'cancelled', requestId: rec.id } };
    }

    // Submit: validate every field with fixed sentences, never echoing input.
    let siteSpec;
    try { siteSpec = parseSiteSpec(typeof body.site === 'string' ? body.site.trim() : ''); } catch { siteSpec = null; }
    if (!siteSpec) return { status: 400, body: { ok: false, error: 'invalid_entry', message: 'Enter a site such as example.com.' } };
    const site = siteSpec.raw;
    if (typeof body.username !== 'string') return { status: 400, body: { ok: false, error: 'invalid_entry', message: 'Enter a username.' } };
    if (body.username.trim().length > 200) return { status: 400, body: { ok: false, error: 'invalid_entry', message: 'The username is too long (200 characters at most).' } };
    const username = oneLine(body.username, 200);
    if (!username) return { status: 400, body: { ok: false, error: 'invalid_entry', message: 'Enter a username.' } };
    if (body.label !== undefined && body.label !== null && typeof body.label !== 'string') return { status: 400, body: { ok: false, error: 'invalid_entry', message: 'The label must be text.' } };
    if (typeof body.label === 'string' && body.label.trim().length > 80) return { status: 400, body: { ok: false, error: 'invalid_entry', message: 'The label is too long (80 characters at most).' } };
    const label = oneLine(body.label, 80) || defaultLabelFor(site);
    let password = typeof body.password === 'string' ? body.password : '';
    if (password.length === 0) return { status: 400, body: { ok: false, error: 'invalid_entry', message: 'Enter a password.' } };
    if (password.length > 1024) return { status: 400, body: { ok: false, error: 'invalid_entry', message: 'The password is too long (1024 characters at most).' } };

    // 3.2.1 (M-22..M-27): add-vs-update is re-resolved HERE, at save time, from
    // the confirmed canonical site + normalized username. A model-supplied
    // entryId is only a hint for the card's preselection and never decides the
    // target on its own: an edit of site or username recomputes the match, so a
    // different site/user creates a new login and can never overwrite another
    // account. Several exact matches need an explicit choice among them.
    const matches = matchesFor(site, username);
    const target = body.target && typeof body.target === 'object' && !Array.isArray(body.target) ? body.target : null;
    const requestedTarget = typeof target?.entryId === 'string' ? target.entryId.trim() : (typeof body.entryId === 'string' ? body.entryId.trim() : '');
    let mode;
    let entryId = '';
    if (matches.length === 0) {
      mode = 'create';
    } else if (matches.length === 1) {
      mode = 'update';
      entryId = matches[0].id;
    } else {
      if (!requestedTarget || !matches.some((m) => m.id === requestedTarget)) {
        return { status: 409, body: { ok: false, error: 'choose_target', message: 'More than one saved login matches this site and username. Choose which login to update; nothing was saved.' } };
      }
      mode = 'update';
      entryId = requestedTarget;
    }
    let existing = null;
    if (mode === 'update') {
      try { existing = vault.findEntry(entryId, file); } catch (error) {
        return { status: 500, body: { ok: false, error: 'vault_error', message: safeMessageFor(error) } };
      }
      if (!existing) return { status: 404, body: { ok: false, error: 'entry_not_found', message: 'That saved login no longer exists. Nothing was changed.' } };
    }

    rec.phase = 'saving';
    audit({ type: 'secure.submit', id: rec.id, site, username, label, mode, entryId: mode === 'update' ? entryId : null });
    let saved;
    let status;
    let publicMeta;
    try {
      if (mode === 'update') {
        // M-25: a password-only update changes ONLY secret and updatedAt. Site,
        // username and label are patched only when the person actually changed
        // them (compared canonically), so untouched metadata stays byte-identical.
        const patch = { password };
        if (!sameSiteSpec(site, existing.site)) patch.site = site;
        if (normalizedUsername(username) !== normalizedUsername(existing.username)) patch.username = username;
        if (label && label !== existing.label) patch.label = label;
        const updated = vault.updateEntry(entryId, patch, file);
        if (!updated) throw new Error('entry_not_found');
        saved = updated;
        status = 'updated';
      } else {
        saved = vault.addEntry({ site, username, label, password }, file);
        status = 'saved';
      }
      publicMeta = {
        id: saved.id, label: saved.label ?? label, site: saved.site, username: saved.username,
        hasPassword: true, browserSession: saved.browserSession ?? null, updatedAt: saved.updatedAt ?? null,
      };
    } catch (error) {
      rec.phase = 'open';
      const message = safeMessageFor(error);
      const known = [...SAFE_MESSAGES.values()].includes(message);
      audit({ type: 'secure.save_failed', id: rec.id, mode, code: known ? 'validation' : 'vault_error' });
      return { status: known ? 400 : 500, body: { ok: false, error: known ? 'invalid_entry' : 'vault_error', message } };
    } finally {
      password = null;
    }

    settle(rec, { answer: status, entry: publicMeta, mode });
    return { status: 200, body: { ok: true, status, requestId: rec.id, entry: publicMeta } };
  }

  function handleRequest(req, res, peer) {
    const guard = sameOriginRequest(req);
    if (!guard.ok) return json(res, 403, { ok: false, error: guard.error });
    let url;
    try { url = new URL(String(req?.url ?? '/'), 'http://127.0.0.1'); } catch { return json(res, 400, { ok: false, error: 'bad_url' }); }
    const pathname = url.pathname;
    if (!pathname.startsWith(SECURE_PREFIX)) return json(res, 404, { ok: false, error: 'not_secure' });
    const sub = pathname.slice(SECURE_PREFIX.length) || '/';
    const method = String(req.method ?? 'GET').toUpperCase();

    // Bootstrap token: same-origin only (guard above), never cross-origin readable.
    if (sub === '/capability') {
      if (method !== 'GET') return json(res, 405, { ok: false, error: 'method_not_allowed' });
      // 3.2.1 (G-02): only the AryaCode renderer's own same-origin fetch() gets
      // the token; a navigation, an image or a foreign page gets 403.
      const boot = rendererBootstrapRequest(req, peer);
      if (!boot.ok) return json(res, 403, { ok: false, error: boot.error });
      return json(res, 200, { ok: true, token: capToken });
    }
    // The card page is static HTML with no request data; the app window loads it
    // in an iframe and hands over the per-request values by postMessage, so no
    // token is ever put in a URL.
    if (method === 'GET' && sub === '/card') {
      let html;
      try { html = readFileSync(cardFile, 'utf8'); } catch { return json(res, 500, { ok: false, error: 'card_missing' }); }
      try {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
          'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
        });
        return res.end(html);
      } catch { return; }
    }
    if (!safeEqual(tokenFrom(req), capToken)) return json(res, 401, { ok: false, error: 'token_required' });

    if (method === 'GET' && sub === '/state') {
      if (state.pending) expireIfDue(state.pending);
      return json(res, 200, {
        ok: true, at: now(), pending: publicPending(state.pending),
        last: state.last ? { id: state.last.id, status: state.last.status, at: state.last.at } : null,
      });
    }
    if (method === 'GET' && sub === '/card-data') {
      const cred = cardCredentials(req);
      const rec = activeFor(cred.id, cred.cardToken);
      if (!rec) return json(res, 404, { ok: false, error: 'not_active', message: 'This password request is no longer active. Nothing was saved.' });
      if (expireIfDue(rec)) return json(res, 410, { ok: false, error: 'expired', message: 'This password request expired. Nothing was saved.' });
      return json(res, 200, cardData(rec));
    }
    if (method === 'GET' && sub === '/matches') {
      const cred = cardCredentials(req);
      const rec = activeFor(cred.id, cred.cardToken);
      if (!rec) return json(res, 404, { ok: false, error: 'not_active' });
      if (expireIfDue(rec)) return json(res, 410, { ok: false, error: 'expired' });
      const siteInput = String(url.searchParams.get('site') ?? '').trim();
      const spec = parseSiteSpec(siteInput);
      if (!spec) return json(res, 200, { ok: true, valid: false, matches: [], suggestedMode: 'create', selectedEntryId: null });
      const username = oneLine(url.searchParams.get('username') ?? '', 200);
      const matches = matchesFor(spec.raw, username);
      let selectedEntryId = null;
      if (rec.requestedEntryId && matches.some((m) => m.id === rec.requestedEntryId)) selectedEntryId = rec.requestedEntryId;
      else if (matches.length === 1) selectedEntryId = matches[0].id;
      return json(res, 200, {
        ok: true, valid: true, site: spec.raw, matches,
        selectedEntryId,
        suggestedMode: selectedEntryId ? 'update' : matches.length > 1 ? 'choose' : 'create',
      });
    }
    if (method === 'POST' && sub === '/resolve') {
      const contentType = String(req.headers?.['content-type'] || '').toLowerCase();
      if (!contentType.startsWith('application/json')) return json(res, 415, { ok: false, error: 'json_required' });
      return readJsonBody(req, MAX_REQUEST_BODY_BYTES).then(async (body) => {
        if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res, 400, { ok: false, error: 'bad_request' });
        const result = await resolveRequest(body);
        return json(res, result.status, result.body);
      }).catch((error) => {
        const status = Number(error?.status);
        return json(res, Number.isFinite(status) ? status : 400, { ok: false, error: error?.code || 'bad_request', message: String(error?.message || 'bad request').slice(0, 160) });
      });
    }
    return json(res, 404, { ok: false, error: 'not_found' });
  }

  function close() {
    if (state.pending) {
      settle(state.pending, { answer: 'cancelled' });
    }
  }

  // Test helpers (never used by production callers).
  function _testSetPending(rec) {
    state.pending = {
      id: rec.id ?? 's000000000000000000000000000000000', cardToken: rec.cardToken ?? 'c'.repeat(48),
      sessionId: rec.sessionId ?? null, callId: rec.callId ?? null,
      site: rec.site ?? 'example.com', username: rec.username ?? '', label: rec.label ?? '',
      reason: rec.reason ?? 'Test', page: rec.page ?? null, requestedEntryId: rec.requestedEntryId ?? null,
      createdAt: rec.createdAt ?? now(), expiresAt: rec.expiresAt ?? now() + 60000,
      phase: 'open', settled: false, timer: null, resolve: () => {},
    };
    return state.pending;
  }

  return {
    prefix: SECURE_PREFIX,
    handler: handleRequest, handleRequest,
    handleToolCall,
    toolFailureResult: failureResult,
    close,
    capabilityToken: () => capToken,
    state,
    auditFile,
    _test: { state, raise, settle, resolveRequest, cardData, matchesFor, expireIfDue, _testSetPending, siteInfoOf },
  };
}
