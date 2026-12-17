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

// 2.2.0 entry metadata, written by the person in the settings dialog:
//   whenToUse     one line (<=300 chars): what the login unlocks and how the
//                 person would ask for it - the words a task would mention.
//   instructions  up to 4000 chars / 40 lines: how to sign in when it is more
//                 than a username and a password (two-step sign-in, MFA, ...).
// Both are plaintext, person-authored guidance like the `notes` line they
// replace: they are never on the decrypt path, never mistaken for the password,
// and never logged. An entry saved by an older version keeps its text in
// `notes` on disk; it is read back as `whenToUse` (notes -> whenToUse) and the
// legacy key is removed the next time the entry is saved. The file stays
// format 1.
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

// The model-facing / page-facing view of an entry. No secret field, ever.
export function publicEntry(entry) {
  return {
    id: entry.id,
    label: entry.label ?? '',
    site: entry.site,
    username: entry.username,
    whenToUse: whenToUseOf(entry),
    instructions: instructionsOf(entry),
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

function cleanWhenToUse(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new Error('whenToUse must be text');
  const text = value.trim();
  if (text.length > MAX_WHEN_TO_USE) throw new Error('whenToUse must be at most 300 characters');
  if (/[\r\n\x00-\x1f]/.test(text)) throw new Error('whenToUse must be one line');
  return text;
}

function cleanInstructions(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new Error('instructions must be text');
  const text = value.replace(/\r\n?/g, '\n').trim();
  if (text === '') return '';
  if (text.length > MAX_INSTRUCTIONS) throw new Error('instructions must be at most 4000 characters');
  if (text.split('\n').length > MAX_INSTRUCTION_LINES) throw new Error('instructions must be at most 40 lines');
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) throw new Error('instructions contain characters that are not allowed');
  return text;
}

// The sign-in instructions are read back to the model by vault_fill, so they
// must never carry the password itself. Checked on save: exact match, and the
// trimmed password when it is long enough to be meaningful.
function containsPassword(text, password) {
  if (typeof password !== 'string' || password.length === 0) return false;
  if (text.includes(password)) return true;
  const trimmed = password.trim();
  return trimmed.length >= 4 && trimmed !== password && text.includes(trimmed);
}

function optionalLine(value, name, max) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new Error(`${name} must be text`);
  const text = value.trim();
  if (text.length > max) throw new Error(`${name} must be at most ${max} characters`);
  if (/[\r\n\x00-\x1f]/.test(text)) throw new Error(`${name} must be one line`);
  return text;
}

function requireLine(value, name, max) {
  const text = optionalLine(value, name, max);
  if (!text) throw new Error(`${name} is required`);
  return text;
}

function requirePassword(value) {
  if (typeof value !== 'string' || value.length === 0) throw new Error('password is required');
  if (value.length > MAX_PASSWORD_LENGTH) throw new Error(`password must be at most ${MAX_PASSWORD_LENGTH} characters`);
  return value;
}

export function listEntries(file = vaultFilePath()) {
  return readStore(file).entries.map(publicEntry);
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
  // `notes` is the legacy alias of `whenToUse` (an older settings page still sends it).
  const whenToUse = cleanWhenToUse(input.whenToUse !== undefined ? input.whenToUse : input.notes);
  const instructions = cleanInstructions(input.instructions);
  if (instructions && containsPassword(instructions, password)) throw new Error('instructions must not contain the password');
  const label = optionalLine(input.label, 'label', 80) || (parseSiteSpec(site)?.host ?? 'sign-in');
  const store = readStore(file);
  const now = new Date().toISOString();
  const entry = {
    id: `v-${randomBytes(6).toString('hex')}`,
    label, site, username, whenToUse, instructions,
    createdAt: now, updatedAt: now,
    secret: protectSecret(password),
  };
  store.entries.push(entry);
  writeStore(file, store);
  return publicEntry(entry);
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
  // Metadata. `notes` is the legacy name of `whenToUse`: accepted as an alias and removed from the entry on save.
  const whenInput = patch.whenToUse !== undefined ? patch.whenToUse : patch.notes;
  if (whenInput !== undefined) {
    entry.whenToUse = cleanWhenToUse(whenInput);
    delete entry.notes;
  }
  if (patch.instructions !== undefined) entry.instructions = cleanInstructions(patch.instructions);
  let newPassword = null;
  if (typeof patch.password === 'string' && patch.password.length > 0) newPassword = requirePassword(patch.password);
  // The sign-in instructions must never carry the password: check a new password
  // directly, or - only when the instructions themselves change - the stored one.
  const guidance = instructionsOf(entry);
  if (guidance) {
    if (newPassword !== null) {
      if (containsPassword(guidance, newPassword)) throw new Error('instructions must not contain the password');
    } else if (patch.instructions !== undefined && entry.secret) {
      let stored = null;
      try { stored = unprotectSecret(entry.secret); } catch { stored = null; }
      if (stored && containsPassword(guidance, stored)) throw new Error('instructions must not contain the password');
    }
  }
  if (newPassword !== null) entry.secret = protectSecret(newPassword);
  entry.updatedAt = new Date().toISOString();
  writeStore(file, store);
  return publicEntry(entry);
}

export function deleteEntry(id, file = vaultFilePath()) {
  const store = readStore(file);
  const before = store.entries.length;
  store.entries = store.entries.filter((entry) => entry.id !== id);
  if (store.entries.length === before) return false;
  writeStore(file, store);
  return true;
}
