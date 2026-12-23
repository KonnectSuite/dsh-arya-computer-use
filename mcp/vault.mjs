// Arya Computer Use - password vault store.
//
// One encrypted file per Windows user:
//   %LOCALAPPDATA%\dsh-plugin-arya-desktop\vault\vault.json
//
// Every password is encrypted with Windows DPAPI (CurrentUser scope, plus a
// fixed application entropy string) by scripts/dpapi.ps1. The plaintext is
// passed to that helper over stdin, never on a command line, and only the
// ciphertext is written to disk. The vault file holds no key.
//
// Trust boundary, stated plainly: anything running as this Windows user can
// decrypt the vault - the same trust the browser's own password store has.
// There is no master password in this version. What the encryption does keep
// out is another Windows account and the plaintext sitting in a backup, a sync
// or a file copied off the machine.
//
// Nothing in this module returns a password except unprotectSecret(), which
// the fill path calls after the page host has been checked, and whose result
// is never written anywhere.

import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGuide, serialiseGuide, parseGuide, guideFileName, GuideError, MAX_GUIDE_BYTES, LOGIN_GUIDE_KIND } from './login-guide.mjs';
import { buildInventory, serialiseInventory, parseInventory, inventoryFileName, INVENTORY_MESSAGES } from './login-inventory.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DPAPI_SCRIPT = join(HERE, '..', 'scripts', 'dpapi.ps1');
const DPAPI_ALG = 'dpapi-currentuser-v1';
const VAULT_FORMAT = 1;
const MAX_PASSWORD_LENGTH = 1024;

export function pluginDataDir() {
  const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  return join(local, 'dsh-plugin-arya-desktop');
}

export function vaultFilePath() {
  return join(pluginDataDir(), 'vault', 'vault.json');
}

/* ------------------------------------------------------------ site matching */

// An entry's `site` is a host pattern: example.com, www.example.com, *.example.com
// (any subdomain, not the bare domain), optionally with a scheme
// (https://example.com) and a path prefix (https://example.com/login). A scheme
// pins the scheme; a port pins the port; a path prefix pins the path. The host
// comparison is exact otherwise - www.example.com is NOT example.com.
export function parseSiteSpec(input) {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw || raw.length > 300) return null;
  if (/[\s\x00-\x1f]/.test(raw)) return null;
  let scheme = null;
  let rest = raw;
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(raw);
  if (m) {
    scheme = m[1].toLowerCase();
    rest = raw.slice(m[0].length);
    if (scheme !== 'http' && scheme !== 'https') return null;
  }
  if (rest.includes('@') || rest.includes('\\')) return null;
  let path = '';
  const slash = rest.indexOf('/');
  if (slash >= 0) {
    path = rest.slice(slash);
    rest = rest.slice(0, slash);
  }
  if (!rest) return null;
  let host = rest;
  let port = '';
  const pm = /^(.*?):(\d{1,5})$/.exec(rest);
  if (pm) {
    host = pm[1];
    port = pm[2];
  }
  host = host.toLowerCase().replace(/\.$/, '');
  if (!host) return null;
  let wildcard = false;
  if (host.startsWith('*.')) {
    wildcard = true;
    host = host.slice(2);
  }
  const isIpv4 = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
  const validHost = host === 'localhost' || isIpv4 || /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(host);
  if (!validHost) return null;
  // A wildcard needs a real domain under it: *.com or *.1.2.3.4 is refused.
  if (wildcard && (isIpv4 || host === 'localhost' || !host.includes('.'))) return null;
  if (port) {
    const n = Number(port);
    if (!(n > 0 && n < 65536)) return null;
    port = String(n);
  }
  path = path.replace(/[?#].*$/, '');
  if (path === '/') path = '';
  return { raw, scheme, host, wildcard, port, path };
}

// Does the page the web lane is on belong to this vault entry's site? The fill
// refuses on anything but a match, so a look-alike domain (or a page that told
// the agent to fill credentials here) cannot harvest the password.
export function checkSiteMatch(entrySite, pageUrl) {
  const spec = parseSiteSpec(entrySite);
  if (!spec) return { ok: false, reason: 'invalid_entry_site' };
  let page;
  try {
    page = new URL(String(pageUrl));
  } catch {
    return { ok: false, reason: 'invalid_page_url' };
  }
  if (page.protocol !== 'http:' && page.protocol !== 'https:') return { ok: false, reason: 'not_a_web_page' };
  if (spec.scheme && page.protocol !== `${spec.scheme}:`) return { ok: false, reason: 'scheme_mismatch' };
  const host = page.hostname.toLowerCase().replace(/\.$/, '');
  const hostOk = spec.wildcard
    ? host.endsWith(`.${spec.host}`) && host !== spec.host
    : host === spec.host;
  if (!hostOk) return { ok: false, reason: 'host_mismatch' };
  if (spec.port) {
    const def = page.protocol === 'https:' ? '443' : '80';
    const pagePort = page.port || def;
    if (pagePort !== spec.port) return { ok: false, reason: 'port_mismatch' };
  }
  if (spec.path) {
    const p = page.pathname || '/';
    const prefix = spec.path.endsWith('/') ? spec.path : `${spec.path}/`;
    if (!(p === spec.path || p.startsWith(prefix))) return { ok: false, reason: 'path_mismatch' };
  }
  return { ok: true, host, scheme: page.protocol.slice(0, -1) };
}

function checkSiteInput(site) {
  const spec = parseSiteSpec(site);
  if (!spec) throw new Error('site must be a host such as example.com, *.example.com or https://example.com/login');
  return spec.raw;
}

/* --------------------------------------------------------------- DPAPI calls */

function dpapi(mode, inputBase64) {
  if (process.platform !== 'win32') throw new Error('the password vault needs Windows DPAPI and is available on Windows only');
  if (!existsSync(DPAPI_SCRIPT)) throw new Error('vault helper scripts/dpapi.ps1 is missing from this install');
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', DPAPI_SCRIPT, '-Mode', mode], {
    input: inputBase64, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024,
  });
  if (result.error) throw new Error(`vault encryption helper could not start: ${result.error.message}`);
  if (result.status !== 0) {
    const line = String(result.stderr || '').trim().split(/\r?\n/).filter(Boolean).pop() || `exit ${result.status}`;
    throw new Error(`vault encryption helper failed: ${line.slice(0, 200)}`);
  }
  const out = String(result.stdout || '').trim();
  if (!/^[A-Za-z0-9+/]+=*$/.test(out)) throw new Error('vault encryption helper returned an unexpected value');
  return out;
}

// Plaintext string -> { alg, scope, data } (DPAPI ciphertext, base64).
export function protectSecret(plain) {
  if (typeof plain !== 'string' || plain.length === 0) throw new Error('password is required');
  return { alg: DPAPI_ALG, scope: 'CurrentUser', data: dpapi('protect', Buffer.from(plain, 'utf8').toString('base64')) };
}

// { alg, scope, data } -> plaintext string. ONLY the fill path calls this, and
// only after the page has matched the entry's site. The result must never be
// returned to the model, written to a log or included in an error message.
export function unprotectSecret(secret) {
  if (!secret || secret.alg !== DPAPI_ALG || secret.scope !== 'CurrentUser' || typeof secret.data !== 'string') {
    throw new Error('vault entry has no usable DPAPI secret');
  }
  return Buffer.from(dpapi('unprotect', secret.data), 'base64').toString('utf8');
}

/* ------------------------------------------------------------------- storage */

function emptyStore() {
  return { format: VAULT_FORMAT, entries: [] };
}

function readStore(file) {
  if (!existsSync(file)) return emptyStore();
  const raw = readFileSync(file, 'utf8');
  const text = raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw;
  const parsed = JSON.parse(text);
  if (!parsed || parsed.format !== VAULT_FORMAT || !Array.isArray(parsed.entries)) {
    throw new Error('vault file is not a format 1 vault');
  }
  return parsed;
}

function writeStore(file, store) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(store, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, file);
  try { chmodSync(file, 0o600); } catch { /* Windows chmod does not change the inherited user-only ACL */ }
}

// Computer Use 3.3.0 — the vault holds credentials only: label, site, username,
// the encrypted password, the optional Remember me choice and the optional
// browser lane. Earlier versions also kept two plaintext notes on the entry
// ("whenToUse" — keywords — and "instructions" — how to sign in for the agent;
// `notes` before them). Sign-in steps now belong to the login skill.
//
// Existing notes are NOT deleted or rewritten: the old keys stay on disk as
// they were. No model-facing view returns them; the vault page alone offers
// them back read-only as "Old vault notes" (see legacyNotesOf / pageEntry). The
// file stays format 1 so an older build can still read it.
export const MAX_WHEN_TO_USE = 300;
export const MAX_INSTRUCTIONS = 4000;
export const MAX_INSTRUCTION_LINES = 40;

export function whenToUseOf(entry) {
  const current = typeof entry?.whenToUse === 'string' ? entry.whenToUse : '';
  if (current) return current;
  return typeof entry?.notes === 'string' ? entry.notes : '';
}

export function instructionsOf(entry) {
  return typeof entry?.instructions === 'string' ? entry.instructions : '';
}

// The old notes an earlier version stored for the agent. Read-only and
// page-only: the model's vault tools never see them, and no save path edits or
// deletes them.
export function legacyNotesOf(entry) {
  return { whenToUse: whenToUseOf(entry), instructions: instructionsOf(entry) };
}

export function hasLegacyNotes(entry) {
  const legacy = legacyNotesOf(entry);
  return Boolean(legacy.whenToUse.trim() || legacy.instructions.trim());
}

// 2.3.0: the optional "Remember me" choice for a sign-in, tri-state so that "the
// person never said" differs from "the person said no": true = tick the site's
// Remember me / Keep me signed in box, false = do not tick it, null = not set.
export function cleanRememberMe(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'boolean') throw new Error('rememberMe must be true, false or null');
  return value;
}

export function rememberMeOf(entry) {
  return entry?.rememberMe === true ? true : entry?.rememberMe === false ? false : null;
}

// 2.4.0: the browser lane of a saved sign-in ("one login, one lane").
// Each saved sign-in browses in its own agent-browser session so two logins on
// one sign-in site (two Microsoft accounts on login.microsoftonline.com, say)
// never meet in the same cookie jar. The stored field is optional and tri-state:
//   absent / null   -> automatic: the lane is 'login-' + the entry id
//   a name          -> a custom lane; the SAME name on two entries is a
//                      deliberate shared lane (one account, two apps)
//   '' (empty)      -> the shared lane: the host's default browser session
// The name follows agent-browser's own session rule (letters, numbers,
// hyphens, underscores). Nothing secret is ever part of a lane name.
export const LANE_PREFIX = 'login-';
export const MAX_BROWSER_SESSION_CHARS = 64;

export function cleanBrowserSession(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error('browserSession must be text');
  const text = value.trim();
  if (text === '') return '';
  if (text.length > MAX_BROWSER_SESSION_CHARS || !/^[\p{L}\p{N}_-]+$/u.test(text)) {
    throw new Error('browserSession may contain only letters, numbers, hyphens and underscores (at most 64)');
  }
  if (/^(omb|bot)-/i.test(text)) throw new Error('browserSession must not start with omb- or bot- (reserved for OpenMausBot)');
  return text;
}

// What the entry stores: null = automatic (no key), '' = shared, else the name.
export function browserSessionSettingOf(entry) {
  const raw = entry?.browserSession;
  if (typeof raw !== 'string') return null;
  return raw.trim();
}

// True when the entry has a lane of its own (automatic or custom), false when
// it uses the shared default session.
export function isOwnLane(entry) {
  return browserSessionSettingOf(entry) !== '';
}

// The browser session (agent-browser lane) this entry uses right now.
export function resolveBrowserSession(entry, settings = undefined) {
  const setting = browserSessionSettingOf(entry);
  if (setting === null) return LANE_PREFIX + String(entry.id ?? '');
  if (setting !== '') return setting;
  const fallback = typeof settings?.browserSession === 'string' ? settings.browserSession.trim() : '';
  return fallback || 'default';
}

// True when the entry carries a usable DPAPI ciphertext. A guide imported from
// someone else has none until its owner sets a password on this PC.
export function hasPassword(entry) {
  return Boolean(entry && entry.secret && typeof entry.secret === 'object' && typeof entry.secret.data === 'string');
}

// The agent-facing view of an entry: the saved sign-in only. No secret field,
// ever, and no notes: what the person wrote in an older version is not handed
// to the model.
export function agentEntry(entry, settings = undefined) {
  return {
    id: entry.id,
    label: entry.label ?? '',
    site: entry.site,
    username: entry.username,
    rememberMe: rememberMeOf(entry),
    browserSession: resolveBrowserSession(entry, settings),
    hasPassword: hasPassword(entry),
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

// The vault page's view of an entry: the agent view plus the RAW stored lane
// setting (null = automatic, '' = shared, a name = custom) and the person's old
// notes, read-only. This shape is only ever returned to the settings page.
export function pageEntry(entry, settings = undefined) {
  const legacy = legacyNotesOf(entry);
  return {
    ...agentEntry(entry, settings),
    browserSessionSetting: browserSessionSettingOf(entry),
    legacyNotes: hasLegacyNotes(entry) ? legacy : null,
  };
}

export function cleanWhenToUse(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new Error('whenToUse must be text');
  const text = value.trim();
  if (text.length > MAX_WHEN_TO_USE) throw new Error('whenToUse must be at most 300 characters');
  if (/[\r\n\x00-\x1f]/.test(text)) throw new Error('whenToUse must be one line');
  return text;
}

export function cleanInstructions(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new Error('instructions must be text');
  const text = value.replace(/\r\n?/g, '\n').trim();
  if (text === '') return '';
  if (text.length > MAX_INSTRUCTIONS) throw new Error('instructions must be at most 4000 characters');
  if (text.split('\n').length > MAX_INSTRUCTION_LINES) throw new Error('instructions must be at most 40 lines');
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) throw new Error('instructions contain characters that are not allowed');
  return text;
}

export function optionalLine(value, name, max) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new Error(`${name} must be text`);
  const text = value.trim();
  if (text.length > max) throw new Error(`${name} must be at most ${max} characters`);
  if (/[\r\n\x00-\x1f]/.test(text)) throw new Error(`${name} must be one line`);
  return text;
}

export function requireLine(value, name, max) {
  const text = optionalLine(value, name, max);
  if (!text) throw new Error(`${name} is required`);
  return text;
}

function requirePassword(value) {
  if (typeof value !== 'string' || value.length === 0) throw new Error('password is required');
  if (value.length > MAX_PASSWORD_LENGTH) throw new Error(`password must be at most ${MAX_PASSWORD_LENGTH} characters`);
  return value;
}

export function listEntries(file = vaultFilePath(), settings = undefined) {
  return readStore(file).entries.map((entry) => agentEntry(entry, settings));
}

// The vault page's view of every entry: the agent view plus the RAW stored lane
// setting and the old notes (read-only). Never sent to the model's vault tools.
export function listPageEntries(file = vaultFilePath(), settings = undefined) {
  return readStore(file).entries.map((entry) => pageEntry(entry, settings));
}

// Internal: the raw entry including its encrypted secret. Never return this to
// a model or a settings page; use publicEntry() for anything that leaves here.
export function findEntry(id, file = vaultFilePath()) {
  if (typeof id !== 'string' || !id.trim()) return null;
  return readStore(file).entries.find((entry) => entry.id === id.trim()) ?? null;
}

export function addEntry(input = {}, file = vaultFilePath()) {
  if (process.platform !== 'win32') throw new Error('the password vault needs Windows DPAPI and is available on Windows only');
  const site = checkSiteInput(input.site);
  const username = requireLine(input.username, 'username', 200);
  const password = requirePassword(input.password);
  const rememberMe = cleanRememberMe(input.rememberMe);
  const browserSession = cleanBrowserSession(input.browserSession);
  const label = optionalLine(input.label, 'label', 80) || (parseSiteSpec(site)?.host ?? 'sign-in');
  const store = readStore(file);
  const now = new Date().toISOString();
  // A new entry holds the saved sign-in only. Old guidance fields (whenToUse,
  // instructions, notes) are not accepted or stored any more.
  const entry = {
    id: `v-${randomBytes(6).toString('hex')}`,
    label, site, username,
    ...(rememberMe === null ? {} : { rememberMe }),
    ...(browserSession === undefined ? {} : { browserSession }),
    createdAt: now, updatedAt: now,
    secret: protectSecret(password),
  };
  store.entries.push(entry);
  writeStore(file, store);
  return agentEntry(entry);
}

// patch.password: a non-empty string replaces the encrypted secret; undefined or
// '' keeps the current password (the settings page never receives it back).
export function updateEntry(id, patch = {}, file = vaultFilePath()) {
  const store = readStore(file);
  const entry = store.entries.find((item) => item.id === id);
  if (!entry) return null;
  if (patch.site !== undefined) entry.site = checkSiteInput(patch.site);
  if (patch.username !== undefined) entry.username = requireLine(patch.username, 'username', 200);
  if (patch.label !== undefined) entry.label = optionalLine(patch.label, 'label', 80) || (parseSiteSpec(entry.site)?.host ?? 'sign-in');
  // Remember me and the browser lane are the only optional settings the dialog
  // edits. Old notes on the entry (whenToUse / instructions / notes) are never
  // touched, rewritten or deleted here.
  if (patch.rememberMe !== undefined) {
    const next = cleanRememberMe(patch.rememberMe);
    if (next === null) delete entry.rememberMe; else entry.rememberMe = next;
  }
  if (patch.browserSession !== undefined) {
    const nextLane = cleanBrowserSession(patch.browserSession);
    if (nextLane === undefined) delete entry.browserSession; else entry.browserSession = nextLane;
  }
  let newPassword = null;
  if (typeof patch.password === 'string' && patch.password.length > 0) newPassword = requirePassword(patch.password);
  if (newPassword !== null) entry.secret = protectSecret(newPassword);
  entry.updatedAt = new Date().toISOString();
  writeStore(file, store);
  return pageEntry(entry);
}

export function deleteEntry(id, file = vaultFilePath()) {
  const store = readStore(file);
  const before = store.entries.length;
  store.entries = store.entries.filter((entry) => entry.id !== id);
  if (store.entries.length === before) return false;
  writeStore(file, store);
  return true;
}

/* ---------------------------------------------- 2.3.0: guides and exports */

// Export one entry as a shareable login guide (label, site, username, Remember
// me). Built from the agent view only:
// this function never touches entry.secret and never calls unprotectSecret.
export function exportGuide(id, file = vaultFilePath()) {
  const entry = findEntry(id, file);
  if (!entry) return null;
  const view = agentEntry(entry);
  const guide = buildGuide(view);
  return { guide, fileName: guideFileName(view.label, view.site), text: serialiseGuide(guide) };
}

// Export EVERY entry's guide as one backup file (2.3.0): to keep a copy of the
// whole login list, or to share the sites the team uses. Built from the public
// view only - this function never touches entry.secret and never calls
// unprotectSecret. An entry without a password still exports: its guide was
// never about the password.
export function exportInventory(file = vaultFilePath(), now = new Date()) {
  const store = readStore(file);
  const bundle = buildInventory(store.entries.map((entry) => agentEntry(entry)));
  return { bundle, count: bundle.logins.length, fileName: inventoryFileName(now), text: serialiseInventory(bundle) };
}

const canonicalSite = (site) => {
  const spec = parseSiteSpec(site);
  if (!spec) return null;
  return [spec.scheme ?? '', spec.host, spec.wildcard ? '*' : '', spec.port, spec.path].join('|');
};

// Is there already an entry for this site + username? Matching is by the
// canonical site spec and the trimmed, case-insensitive username.
export function findDuplicate(site, username, file = vaultFilePath()) {
  const want = canonicalSite(site);
  const user = String(username ?? '').trim().toLowerCase();
  if (!want) return null;
  return readStore(file).entries.find((entry) => canonicalSite(entry.site) === want && String(entry.username ?? '').trim().toLowerCase() === user) ?? null;
}

// Import a login guide: text, file contents or a parsed object. A current
// (version 2) guide carries the saved sign-in only: label, site, username and
// Remember me — never a password. A version 1 guide from an older build may
// also carry its old agent notes (whenToUse, instructions): those go into the
// entry's legacy fields and stay read-only for the person (never returned to
// the model). Creates a NEW entry with a fresh id and NO secret
// (hasPassword:false) — the owner types their own password on this computer.
// The guide's site and username identify a duplicate; mode 'update-guide'
// refreshes Remember me (and keeps old notes when the entry has none yet) and
// keeps the password and label. Nothing here decrypts or encrypts anything.
export function importGuide(input, options = {}, file = vaultFilePath()) {
  const mode = options.mode === 'update-guide' ? 'update-guide' : 'add';
  let guide;
  try { guide = parseGuide(input); } catch (error) {
    if (error instanceof GuideError) return { ok: false, error: error.code, status: 400, message: error.message };
    throw error;
  }
  const store = readStore(file);
  const found = findDuplicate(guide.site, guide.username, file);
  // resolve against THIS store: the object findDuplicate() read lives in another copy, so a change to it would never be written
  const dup = found ? store.entries.find((entry) => entry.id === found.id) ?? null : null;
  const clash = store.entries.some((entry) => String(entry.label ?? '').trim().toLowerCase() === guide.label.toLowerCase());
  const legacy = guide.legacyNotes || { whenToUse: '', instructions: '' };
  const hasLegacy = Boolean(String(legacy.whenToUse ?? '').trim() || String(legacy.instructions ?? '').trim());
  if (dup) {
    if (mode === 'update-guide') {
      if (options.dryRun === true) return { ok: true, guide, duplicate: { id: dup.id, label: dup.label ?? '' }, labelClash: false, legacyNotesSaved: false };
      if (guide.rememberMe === null) delete dup.rememberMe; else dup.rememberMe = guide.rememberMe;
      let legacySaved = false;
      if (hasLegacy && !hasLegacyNotes(dup)) {
        dup.whenToUse = legacy.whenToUse;
        dup.instructions = legacy.instructions;
        legacySaved = true;
      }
      dup.updatedAt = new Date().toISOString();
      writeStore(file, store);
      return { ok: true, entry: pageEntry(dup), updatedExisting: true, legacyNotesSaved: legacySaved };
    }
    return { ok: false, error: 'duplicate_entry', status: 409, message: 'This login is already in your vault; nothing was added.', existingId: dup.id, existingLabel: dup.label ?? '' };
  }
  if (options.dryRun === true) return { ok: true, guide, duplicate: null, labelClash: clash && !dup, legacyNotesSaved: hasLegacy };
  const now = new Date().toISOString();
  const entry = {
    id: `v-${randomBytes(6).toString('hex')}`,
    label: guide.label, site: guide.site, username: guide.username,
    ...(hasLegacy ? { whenToUse: legacy.whenToUse ?? '', instructions: legacy.instructions ?? '' } : {}),
    ...(guide.rememberMe === null ? {} : { rememberMe: guide.rememberMe }),
    createdAt: now, updatedAt: now,
    // no secret: the password is typed on this PC by its owner
  };
  store.entries.push(entry);
  writeStore(file, store);
  return { ok: true, entry: pageEntry(entry), updatedExisting: false, legacyNotesSaved: hasLegacy };
}

const inventoryKey = (site, username) => `${canonicalSite(site)}|${String(username ?? '').trim().toLowerCase()}`;

// A refused item is named by its own label when it has one (trimmed, capped);
// nothing else from a refused item is shown.
const safeItemLabel = (item) => {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return '';
  return typeof item.label === 'string' ? item.label.trim().slice(0, 80) : '';
};

// Import a whole-inventory backup: every item is validated on its own with
// parseGuide(), so a bad item is refused with its reason and the rest of the
// backup still imports. A new login is added as an entry with a fresh id and NO
// secret (needs-password). A login already in the vault (same site + username)
// is skipped, never overwritten; a login listed twice in the same file is
// refused the second time. Nothing here decrypts or encrypts anything.
export function importInventory(input, options = {}, file = vaultFilePath()) {
  let bundle;
  try { bundle = parseInventory(input); } catch (error) {
    if (error instanceof GuideError) return { ok: false, error: error.code, status: 400, message: error.message };
    throw error;
  }
  const dryRun = options.dryRun === true;
  const store = readStore(file);
  const byKey = new Map();
  for (const entry of store.entries) byKey.set(inventoryKey(entry.site, entry.username), entry);
  const seen = new Set();
  const add = [];
  const skippedItems = [];
  const refusedItems = [];
  bundle.logins.forEach((rawItem, i) => {
    const index = i + 1;
    let guide;
    try {
      guide = parseGuide(rawItem);
    } catch (error) {
      if (error instanceof GuideError) {
        refusedItems.push({ index, label: safeItemLabel(rawItem), code: error.code, message: error.message });
        return;
      }
      throw error;
    }
    const key = inventoryKey(guide.site, guide.username);
    const existing = byKey.get(key) || null;
    if (existing) {
      skippedItems.push({ index, label: guide.label, site: guide.site, username: guide.username, reason: 'already_in_vault', existingId: existing.id });
      return;
    }
    if (seen.has(key)) {
      refusedItems.push({ index, label: guide.label, code: 'duplicate_in_bundle', message: INVENTORY_MESSAGES.duplicateInBundle });
      return;
    }
    seen.add(key);
    add.push({ index, guide });
  });
  const legacyOf = (guide) => (guide && guide.legacyNotes ? guide.legacyNotes : null);
  const hasLegacyOf = (guide) => { const l = legacyOf(guide); return Boolean(l && (String(l.whenToUse ?? '').trim() || String(l.instructions ?? '').trim())); };
  const legacyCount = add.filter((item) => hasLegacyOf(item.guide)).length;
  const summary = { total: bundle.logins.length, added: add.length, skipped: skippedItems.length, refused: refusedItems.length };
  const addedItems = add.map((item) => ({ index: item.index, label: item.guide.label, site: item.guide.site, username: item.guide.username }));
  if (dryRun) return { ok: true, kind: 'inventory', dryRun: true, ...summary, addedItems, skippedItems, refusedItems, legacyNotesSaved: legacyCount };
  const now = new Date().toISOString();
  const created = [];
  for (const item of add) {
    const g = item.guide;
    const l = legacyOf(g);
    const entry = {
      id: `v-${randomBytes(6).toString('hex')}`,
      label: g.label, site: g.site, username: g.username,
      ...(hasLegacyOf(g) ? { whenToUse: l.whenToUse ?? '', instructions: l.instructions ?? '' } : {}),
      ...(g.rememberMe === null ? {} : { rememberMe: g.rememberMe }),
      createdAt: now, updatedAt: now,
      // no secret: the password is typed on this PC by its owner
    };
    store.entries.push(entry);
    created.push(entry);
  }
  if (created.length > 0) writeStore(file, store);
  return { ok: true, kind: 'inventory', dryRun: false, ...summary, addedItems, skippedItems, refusedItems, legacyNotesSaved: legacyCount, entries: created.map((entry) => pageEntry(entry)) };
}

