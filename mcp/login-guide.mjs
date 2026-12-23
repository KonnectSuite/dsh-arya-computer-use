// Arya Computer Use - the shareable login guide.
//
// A login guide is the saved sign-in part of a vault entry - its label, site,
// username and Remember me choice - in a small, self-describing, versioned
// JSON file that one person can hand to another.
//
// Current guides (version 2) carry ONLY the saved sign-in:
//
//   { "kind": "aryacode-login-guide", "version": 2,
//     "label": "...", "site": "...", "username": "...", "rememberMe": true }
//
// It NEVER carries a password or any secret material. The password is DPAPI
// ciphertext for one Windows account and cannot travel; a guide is not a
// credential handover. Nothing in this module reads a vault secret, calls
// unprotectSecret or touches DPAPI: it works on agentEntry()-shaped data only.
//
// Version 1 guides (from Computer Use before 3.3.0) also carried the old agent
// notes whenToUse and instructions. They still import: their notes are returned
// as `legacyNotes` and the vault store keeps them read-only, page-only, never
// returned to the model.
//
// Exactly these keys, in this order, always all present for a version 2 guide
// (rememberMe is true, false or null = not set): kind, version, label, site,
// username, rememberMe. No id, no timestamps, no hasPassword, no secret.
// Validation uses the store's own cleaners and site parser (mcp/vault.mjs) so a
// guide accepts exactly what the dialog accepts.

import {
  MAX_WHEN_TO_USE, MAX_INSTRUCTIONS, MAX_INSTRUCTION_LINES,
  cleanWhenToUse, cleanInstructions, requireLine, parseSiteSpec,
} from './vault.mjs';

export const LOGIN_GUIDE_KIND = 'aryacode-login-guide';
// Tolerated alias on import only (never written): an early draft of the spec
// spelled the kind without the "code".
export const LOGIN_GUIDE_KIND_ALIAS = 'arya-login-guide';
export const LOGIN_GUIDE_VERSION = 2;
export const LEGACY_GUIDE_VERSION = 1;
// A valid guide is under ~1 KB; 12 KB leaves room for padding without ever
// letting a hostile file through.
export const MAX_GUIDE_BYTES = 12 * 1024;

export const GUIDE_KEYS = ['kind', 'version', 'label', 'site', 'username', 'rememberMe'];
// Keys only a version 1 guide may carry (the old agent notes).
export const LEGACY_GUIDE_KEYS = ['whenToUse', 'instructions'];
const FIELD_KEYS = ['label', 'site', 'username'];
const SECRET_KEY_RE = /pass|passw|pwd|secret|token|otp|totp|cookie|credential|cipher|dpapi|key|pin|answer/i;

// Fixed, value-free sentences (Luigi's UI spec, section 3.2). They never echo a
// submitted value; only counts computed from the limit are included.
export const GUIDE_MESSAGES = Object.freeze({
  invalid: "That isn't a login guide from Arya Computer Use. Paste the whole guide or choose the file that was shared with you.",
  newer: 'This guide was made by a newer version of Arya Computer Use. Update Computer Use and try again.',
  secret: 'This file contains a password and was not imported. Only import a guide exported from the Password vault; a guide never includes the password.',
  noLabel: 'This guide has no name. Ask the person who shared it for the complete guide.',
  badSite: "This guide's site is missing or invalid. It should look like example.com or www.example.com.",
  noUsername: 'This guide has no username.',
  tooBig: 'That file is too big to be a login guide.',
  duplicate: 'This login is already in your vault; nothing was added.',
  unknownField: 'This login guide has an unexpected field.',
  labelLong: "This guide's name is too long (80 characters max).",
  labelLine: "This guide's name must be one line.",
  usernameLong: "This guide's username is too long (200 characters max).",
  usernameLine: "This guide's username must be one line.",
  whenLine: 'The old note "When to use this login" must be one line.',
  instrChars: 'The old sign-in notes contain characters that are not allowed.',
  badRemember: 'This login guide has an invalid Remember me value.',
});

export class GuideError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'GuideError';
    this.code = code;
    this.status = 400;
  }
}

/* ------------------------------------------------------------------- build */

const lf = (text) => String(text ?? '').replace(/\r\n?/g, '\n');

// agentEntry()-shaped data -> the six-key guide object, keys in order.
export function buildGuide(entry) {
  if (!entry || typeof entry !== 'object') throw new GuideError('invalid_guide', GUIDE_MESSAGES.invalid);
  return {
    kind: LOGIN_GUIDE_KIND,
    version: LOGIN_GUIDE_VERSION,
    label: lf(entry.label).trim(),
    site: lf(entry.site).trim(),
    username: lf(entry.username).trim(),
    rememberMe: entry.rememberMe === true ? true : entry.rememberMe === false ? false : null,
  };
}

export function serialiseGuide(guide) {
  const ordered = {
    kind: LOGIN_GUIDE_KIND, version: LOGIN_GUIDE_VERSION,
    label: guide.label, site: guide.site, username: guide.username,
    rememberMe: guide.rememberMe === true ? true : guide.rememberMe === false ? false : null,
  };
  return JSON.stringify(ordered, null, 2) + '\n';
}

// "<label-slug>.aryaguide.json": lower-case a-z 0-9 and hyphen, <=48 chars;
// falls back to the site host, then "login".
export function guideFileName(label, site) {
  const slugOf = (text, max) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/g, '');
  let slug = slugOf(label, 48);
  if (!slug) slug = slugOf(parseSiteSpec(site)?.host ?? '', 48);
  if (!slug) slug = 'login';
  return `${slug}.aryaguide.json`;
}

/* ------------------------------------------------------------------- parse */

// Pull the first JSON object out of text: the whole text, or a ```json fence, or
// the first balanced {...} block inside surrounding prose.
export function extractObject(text) {
  const trimmed = text.trim();
  try { const direct = JSON.parse(trimmed); return direct; } catch { /* look inside */ }
  let from = trimmed.indexOf('{');
  while (from >= 0) {
    let depth = 0, inString = false, escaped = false;
    for (let i = from; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; continue; }
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          try { return JSON.parse(trimmed.slice(from, i + 1)); } catch { break; }
        }
      }
    }
    from = trimmed.indexOf('{', from + 1);
  }
  throw new GuideError('invalid_guide', GUIDE_MESSAGES.invalid);
}

// Text (pasted or from a file) or an already-parsed object -> the normalised
// guide (always version 2; a version 1 guide's old notes come back as
// `legacyNotes`). Throws GuideError {code, message, status:400} with a fixed
// sentence.
export function parseGuide(input) {
  let raw;
  if (typeof input === 'string') {
    let text = input;
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    if (Buffer.byteLength(text, 'utf8') > MAX_GUIDE_BYTES) throw new GuideError('guide_too_large', GUIDE_MESSAGES.tooBig);
    if (!text.trim()) throw new GuideError('invalid_guide', GUIDE_MESSAGES.invalid);
    raw = extractObject(text);
  } else if (input && typeof input === 'object') {
    raw = input;
  } else {
    throw new GuideError('invalid_guide', GUIDE_MESSAGES.invalid);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new GuideError('invalid_guide', GUIDE_MESSAGES.invalid);

  // Every key must be an allow-listed field: a password (or anything secret-
  // looking) is refused in its own words and nothing from such a file is used.
  for (const key of Object.keys(raw)) {
    if (GUIDE_KEYS.includes(key) || LEGACY_GUIDE_KEYS.includes(key)) continue;
    if (SECRET_KEY_RE.test(key)) throw new GuideError('secret_field_present', GUIDE_MESSAGES.secret);
    throw new GuideError('unknown_field', GUIDE_MESSAGES.unknownField);
  }

  if (raw.kind !== LOGIN_GUIDE_KIND && raw.kind !== LOGIN_GUIDE_KIND_ALIAS) throw new GuideError('invalid_guide', GUIDE_MESSAGES.invalid);
  if (!Number.isInteger(raw.version)) throw new GuideError('invalid_guide', GUIDE_MESSAGES.invalid);
  if (raw.version > LOGIN_GUIDE_VERSION) throw new GuideError('unsupported_version', GUIDE_MESSAGES.newer);
  if (raw.version !== LEGACY_GUIDE_VERSION && raw.version !== LOGIN_GUIDE_VERSION) throw new GuideError('invalid_guide', GUIDE_MESSAGES.invalid);
  const isLegacy = raw.version === LEGACY_GUIDE_VERSION;
  // A current guide has no notes: the two old text keys are only for version 1.
  if (!isLegacy && (raw.whenToUse !== undefined || raw.instructions !== undefined)) throw new GuideError('unknown_field', GUIDE_MESSAGES.unknownField);
  const checkedKeys = isLegacy ? [...FIELD_KEYS, ...LEGACY_GUIDE_KEYS] : FIELD_KEYS;
  for (const key of checkedKeys) {
    if (raw[key] !== undefined && typeof raw[key] !== 'string') throw new GuideError('invalid_field', GUIDE_MESSAGES.invalid);
  }
  // rememberMe is optional (older guides have none = not set) and tri-state: true, false or null.
  if (raw.rememberMe !== undefined && raw.rememberMe !== null && typeof raw.rememberMe !== 'boolean') throw new GuideError('invalid_field', GUIDE_MESSAGES.badRemember);

  // label: required, one line, <=80
  let label;
  try { label = requireLine(raw.label, 'label', 80); } catch (error) {
    const message = String(error?.message ?? '');
    if (message === 'label is required') throw new GuideError('missing_label', GUIDE_MESSAGES.noLabel);
    if (message.startsWith('label must be at most')) throw new GuideError('invalid_label', GUIDE_MESSAGES.labelLong);
    throw new GuideError('invalid_label', GUIDE_MESSAGES.labelLine);
  }
  // site: same rule as the Add form
  const spec = parseSiteSpec(raw.site);
  if (!spec) throw new GuideError('invalid_site', GUIDE_MESSAGES.badSite);
  // username: required, one line, <=200
  let username;
  try { username = requireLine(raw.username, 'username', 200); } catch (error) {
    const message = String(error?.message ?? '');
    if (message === 'username is required') throw new GuideError('missing_username', GUIDE_MESSAGES.noUsername);
    if (message.startsWith('username must be at most')) throw new GuideError('invalid_username', GUIDE_MESSAGES.usernameLong);
    throw new GuideError('invalid_username', GUIDE_MESSAGES.usernameLine);
  }

  // Version 1 only: the old agent notes. They are kept as legacy notes by the
  // store and never become live guidance.
  let legacyNotes = null;
  if (isLegacy) {
    let whenToUse;
    try { whenToUse = cleanWhenToUse(raw.whenToUse ?? ''); } catch (error) {
      const message = String(error?.message ?? '');
      const over = /at most 300/.exec(message);
      if (over) {
        const over_by = lf(raw.whenToUse).trim().length - MAX_WHEN_TO_USE;
        throw new GuideError('when_too_long', `Shorten the old "When to use this login" note by ${over_by} characters (${MAX_WHEN_TO_USE} max).`);
      }
      throw new GuideError('when_one_line', GUIDE_MESSAGES.whenLine);
    }
    let instructions;
    try { instructions = cleanInstructions(raw.instructions ?? ''); } catch (error) {
      const message = String(error?.message ?? '');
      if (/at most 4000/.test(message)) {
        const over_by = lf(raw.instructions).replace(/\r\n?/g, '\n').trim().length - MAX_INSTRUCTIONS;
        throw new GuideError('instructions_too_long', `Shorten the old sign-in notes by ${over_by} characters (${MAX_INSTRUCTIONS} max).`);
      }
      if (/at most 40 lines/.test(message)) {
        const over_by = lf(raw.instructions).trim().split('\n').length - MAX_INSTRUCTION_LINES;
        throw new GuideError('instructions_too_many_lines', `Shorten the old sign-in notes by ${over_by} lines (${MAX_INSTRUCTION_LINES} max).`);
      }
      throw new GuideError('instructions_bad_chars', GUIDE_MESSAGES.instrChars);
    }
    if (whenToUse || instructions) legacyNotes = { whenToUse: whenToUse || '', instructions: instructions || '' };
  }

  return {
    kind: LOGIN_GUIDE_KIND, version: LOGIN_GUIDE_VERSION, label, site: spec.raw, username,
    rememberMe: raw.rememberMe === true ? true : raw.rememberMe === false ? false : null,
    ...(legacyNotes ? { legacyNotes } : {}),
  };
}
