// Arya Computer Use - the whole-inventory backup.
//
// One file holds every login's shareable guide - for a backup, or to hand a
// team the same set of sites. It is the single-guide format (login-guide.mjs)
// wrapped in an envelope:
//
//   { "kind": "aryacode-login-inventory", "version": 2,
//     "logins": [ { "kind": "aryacode-login-guide", "version": 2, "label": "...", ... }, ... ] }
//
// Version 2 items carry ONLY the saved sign-in (label, site, username,
// Remember me) - never old guidance. A version 1 backup still imports: each
// version 1 item may carry whenToUse / instructions, which the vault store
// keeps as read-only legacy notes (never returned to the model).
//
// NEVER a password, ciphertext, id or timestamp: every item is built by
// buildGuide() from the agent view only. Nothing in this module reads a vault
// secret, calls unprotectSecret or touches DPAPI.
//
// The envelope is strict (kind, version and logins only); each item is
// validated on its own by parseGuide() when it is imported, so one bad login is
// refused with its reason while the rest of the backup still imports.

import {
  buildGuide, extractObject, GuideError, GUIDE_MESSAGES,
  LOGIN_GUIDE_KIND, LOGIN_GUIDE_VERSION,
} from './login-guide.mjs';

export const LOGIN_INVENTORY_KIND = 'aryacode-login-inventory';
export const LOGIN_INVENTORY_VERSION = 2;
export const LEGACY_INVENTORY_VERSION = 1;
// Caps: one backup holds at most 500 logins and at most 2 MB of text.
export const MAX_INVENTORY_ENTRIES = 500;
export const MAX_INVENTORY_BYTES = 2 * 1024 * 1024;
export const INVENTORY_KEYS = ['kind', 'version', 'logins'];
const SECRET_KEY_RE = /pass|passw|pwd|secret|token|otp|totp|cookie|credential|cipher|dpapi|key|pin|answer/i;

// Fixed, value-free sentences. None of them echoes a submitted value.
export const INVENTORY_MESSAGES = Object.freeze({
  invalid: "That isn't a login inventory backup from Arya Computer Use. Paste the whole backup or choose the file that was shared with you.",
  newer: 'This backup was made by a newer version of Arya Computer Use. Update Computer Use and try again.',
  secret: 'This file contains a password and was not imported. Only import a backup exported from the Password vault; a backup never includes passwords.',
  unknownField: 'This backup has an unexpected field.',
  tooMany: 'This backup has more than 500 logins — more than one file can hold. Split it and import again.',
  tooBig: 'That file is too big to be a login inventory backup (2 MB max).',
  noLogins: 'This backup has no logins in it.',
  duplicateInBundle: 'This login is listed twice in the backup; only the first one was used.',
});

/* ------------------------------------------------------------------- build */

// agentEntry()-shaped entries -> the bundle. Each item is a version 2 guide
// object (six keys, kind + version first), exactly what exportGuide writes.
export function buildInventory(publicEntries) {
  if (!Array.isArray(publicEntries)) throw new GuideError('invalid_inventory', INVENTORY_MESSAGES.invalid);
  const logins = publicEntries.map((entry) => buildGuide(entry));
  return { kind: LOGIN_INVENTORY_KIND, version: LOGIN_INVENTORY_VERSION, logins };
}

export function serialiseInventory(bundle) {
  const ordered = {
    kind: LOGIN_INVENTORY_KIND,
    version: LOGIN_INVENTORY_VERSION,
    logins: (Array.isArray(bundle?.logins) ? bundle.logins : []).map((guide) => ({
      kind: LOGIN_GUIDE_KIND,
      version: LOGIN_GUIDE_VERSION,
      label: guide.label,
      site: guide.site,
      username: guide.username,
      rememberMe: guide.rememberMe === true ? true : guide.rememberMe === false ? false : null,
    })),
  };
  return JSON.stringify(ordered, null, 2) + '\n';
}

// "aryacode-logins-<YYYY-MM-DD>.aryaguides.json"
export function inventoryFileName(now = new Date()) {
  let date = '';
  try { date = new Date(now).toISOString().slice(0, 10); } catch { date = ''; }
  return `aryacode-logins-${date || 'backup'}.aryaguides.json`;
}

/* ------------------------------------------------------------------- parse */

// Does this pasted text / file / object look like a whole-inventory backup
// rather than a single guide? Cheap and never throws: a very large text is
// recognised by its marker so the inventory parser can refuse it in its own words.
export function looksLikeInventory(input) {
  const check = (raw) => Boolean(raw && typeof raw === 'object' && !Array.isArray(raw)
    && (raw.kind === LOGIN_INVENTORY_KIND || Array.isArray(raw.logins)));
  if (input && typeof input === 'object') return check(input);
  if (typeof input !== 'string') return false;
  let text = input;
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  if (Buffer.byteLength(text, 'utf8') > MAX_INVENTORY_BYTES) return /"kind"\s*:\s*"aryacode-login-inventory"|"logins"\s*:\s*\[/.test(text);
  try { return check(extractObject(text)); } catch { return false; }
}

// Text (pasted or from a file) or an already-parsed object -> { kind, version,
// logins } where logins are the raw items, each validated later by parseGuide().
// A version 1 backup (from before 3.3.0) is accepted and read like a current
// one; its items may carry the old notes, handled by parseGuide().
// Throws GuideError { code, message, status: 400 } with a fixed sentence.
export function parseInventory(input) {
  let raw;
  if (typeof input === 'string') {
    let text = input;
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    if (Buffer.byteLength(text, 'utf8') > MAX_INVENTORY_BYTES) throw new GuideError('inventory_too_large', INVENTORY_MESSAGES.tooBig);
    if (!text.trim()) throw new GuideError('invalid_inventory', INVENTORY_MESSAGES.invalid);
    try { raw = extractObject(text); } catch { throw new GuideError('invalid_inventory', INVENTORY_MESSAGES.invalid); }
  } else if (input && typeof input === 'object') {
    raw = input;
  } else {
    throw new GuideError('invalid_inventory', INVENTORY_MESSAGES.invalid);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new GuideError('invalid_inventory', INVENTORY_MESSAGES.invalid);

  // Envelope keys only: a password (or anything secret-looking) at the top is
  // refused in its own words and nothing from such a file is used.
  for (const key of Object.keys(raw)) {
    if (INVENTORY_KEYS.includes(key)) continue;
    if (SECRET_KEY_RE.test(key)) throw new GuideError('secret_field_present', INVENTORY_MESSAGES.secret);
    throw new GuideError('unknown_field', INVENTORY_MESSAGES.unknownField);
  }
  if (raw.kind !== LOGIN_INVENTORY_KIND) throw new GuideError('invalid_inventory', INVENTORY_MESSAGES.invalid);
  if (!Number.isInteger(raw.version)) throw new GuideError('invalid_inventory', INVENTORY_MESSAGES.invalid);
  if (raw.version > LOGIN_INVENTORY_VERSION) throw new GuideError('unsupported_version', INVENTORY_MESSAGES.newer);
  if (raw.version !== LEGACY_INVENTORY_VERSION && raw.version !== LOGIN_INVENTORY_VERSION) throw new GuideError('invalid_inventory', INVENTORY_MESSAGES.invalid);
  if (!Array.isArray(raw.logins)) throw new GuideError('invalid_inventory', INVENTORY_MESSAGES.invalid);
  if (raw.logins.length === 0) throw new GuideError('empty_inventory', INVENTORY_MESSAGES.noLogins);
  if (raw.logins.length > MAX_INVENTORY_ENTRIES) throw new GuideError('too_many_entries', INVENTORY_MESSAGES.tooMany);
  return { kind: LOGIN_INVENTORY_KIND, version: LOGIN_INVENTORY_VERSION, logins: raw.logins };
}
