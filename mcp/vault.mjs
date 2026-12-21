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
import { proposalState, readProposals, addPendingProposal, decideProposal, supersedePendingFor, orphanPendingFor, proposalsFilePath, PROPOSAL_TTL_MS } from './vault-proposals.mjs';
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

// The model-facing / page-facing view of an entry. No secret field, ever.
// 2.3.0 adds: hasPassword (a guide-imported entry has none yet), agentGuide
// (the text was written by the agent and approved by the person) and
// guideProposal ('' | 'pending' | 'rejected' - the approval layer's state).
export function publicEntry(entry, guideProposal = '', settings = undefined) {
  return {
    id: entry.id,
    label: entry.label ?? '',
    site: entry.site,
    username: entry.username,
    whenToUse: whenToUseOf(entry),
    instructions: instructionsOf(entry),
    rememberMe: rememberMeOf(entry),
    browserSession: resolveBrowserSession(entry, settings),
    hasPassword: hasPassword(entry),
    agentGuide: entry.guideBy === 'agent',
    guideProposal: guideProposal || '',
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

// The approval state for one entry id ('', 'pending' or 'rejected'); never throws.
export function guideStateFor(entryId, file = vaultFilePath()) {
  try { return proposalState(entryId, proposalsFilePath(file)); } catch { return ''; }
}

// One entry's page/model view including its proposal state.
export function entryView(entry, file = vaultFilePath(), settings = undefined) {
  return publicEntry(entry, guideStateFor(entry.id, file), settings);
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

// The sign-in instructions are read back to the model by vault_fill, so they
// must never carry the password itself. Checked on save: exact match, and the
// trimmed password when it is long enough to be meaningful.
function containsPassword(text, password) {
  if (typeof password !== 'string' || password.length === 0) return false;
  if (text.includes(password)) return true;
  const trimmed = password.trim();
  return trimmed.length >= 4 && trimmed !== password && text.includes(trimmed);
}

// 3.2.1 (G-05): the entry's current password, decrypted ONLY for a containment
// check (propose/approve of agent notes). null when it cannot be decrypted: a
// check that cannot run must never block learning or rejecting a proposal.
function secretForContainmentCheck(entry) {
  try {
    if (!entry || !entry.secret) return null;
    const value = unprotectSecret(entry.secret);
    return typeof value === 'string' && value.length > 0 ? value : null;
  } catch { return null; }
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
  const proposals = proposalsFilePath(file);
  let now = Date.now();
  return readStore(file).entries.map((entry) => {
    let state = '';
    try { state = proposalState(entry.id, proposals, now); } catch { state = ''; }
    return publicEntry(entry, state, settings);
  });
}

// The vault page's view of every entry: the model view plus the RAW stored lane
// setting (null = automatic, '' = shared, a name = custom) so the dialog can
// show the lane as it was saved. Never sent to the model's vault tools.
export function listPageEntries(file = vaultFilePath(), settings = undefined) {
  const proposals = proposalsFilePath(file);
  const now = Date.now();
  return readStore(file).entries.map((entry) => {
    let state = '';
    try { state = proposalState(entry.id, proposals, now); } catch { state = ''; }
    return { ...publicEntry(entry, state, settings), browserSessionSetting: browserSessionSettingOf(entry) };
  });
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
  const rememberMe = cleanRememberMe(input.rememberMe);
  const browserSession = cleanBrowserSession(input.browserSession);
  if (instructions && containsPassword(instructions, password)) throw new Error('instructions must not contain the password');
  const label = optionalLine(input.label, 'label', 80) || (parseSiteSpec(site)?.host ?? 'sign-in');
  const store = readStore(file);
  const now = new Date().toISOString();
  const entry = {
    id: `v-${randomBytes(6).toString('hex')}`,
    label, site, username, whenToUse, instructions,
    ...(rememberMe === null ? {} : { rememberMe }),
    ...(browserSession === undefined ? {} : { browserSession }),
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
  // 2.3.0: a person's edit of either agent note changes its author back to the
  // person and supersedes any update the agent had waiting for approval. An edit
  // that only touches label/site/username/password leaves both alone.
  let guideEdited = false;
  if (whenInput !== undefined) {
    const next = cleanWhenToUse(whenInput);
    if (next !== whenToUseOf(entry)) guideEdited = true;
    entry.whenToUse = next;
    delete entry.notes;
  }
  if (patch.instructions !== undefined) {
    const next = cleanInstructions(patch.instructions);
    if (next !== instructionsOf(entry)) guideEdited = true;
    entry.instructions = next;
  }
  if (patch.rememberMe !== undefined) {
    const next = cleanRememberMe(patch.rememberMe);
    if (next !== rememberMeOf(entry)) guideEdited = true;
    if (next === null) delete entry.rememberMe; else entry.rememberMe = next;
  }
  // 2.4.0: the lane is routing, not guide text: changing it never rewrites who
  // wrote the notes and never supersedes a pending proposal.
  if (patch.browserSession !== undefined) {
    const nextLane = cleanBrowserSession(patch.browserSession);
    if (nextLane === undefined) delete entry.browserSession; else entry.browserSession = nextLane;
  }
  if (guideEdited) entry.guideBy = 'person';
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
  if (guideEdited) { try { supersedePendingFor(entry.id, proposalsFilePath(file)); } catch { /* proposals are separate; a read failure must not lose the save */ } }
  return entryView(entry, file);
}

export function deleteEntry(id, file = vaultFilePath()) {
  const store = readStore(file);
  const before = store.entries.length;
  store.entries = store.entries.filter((entry) => entry.id !== id);
  if (store.entries.length === before) return false;
  writeStore(file, store);
  try { orphanPendingFor(id, proposalsFilePath(file)); } catch { /* proposals are separate */ }
  return true;
}

/* ------------------------------------------- 2.3.0: guides and proposals */

// Export one entry as a shareable login guide. Built from the public view only:
// this function never touches entry.secret and never calls unprotectSecret.
export function exportGuide(id, file = vaultFilePath()) {
  const entry = findEntry(id, file);
  if (!entry) return null;
  const view = publicEntry(entry, '');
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
  const bundle = buildInventory(store.entries.map((entry) => publicEntry(entry, '')));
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

// Import a login guide: text, file contents or a parsed object. Creates a NEW
// entry with a fresh id and NO secret (hasPassword:false) - the owner types
// their own password on this computer. The guide's site and username together
// identify a duplicate; mode 'update-guide' refreshes that entry's notes and
// keeps its password and label. Nothing here decrypts or encrypts anything.
export function importGuide(input, options = {}, file = vaultFilePath()) {
  const mode = options.mode === 'update-guide' ? 'update-guide' : 'add';
  let guide;
  try { guide = parseGuide(input); } catch (error) {
    if (error instanceof GuideError) return { ok: false, error: error.code, status: 400, message: error.message };
    throw error;
  }
  const store = readStore(file);
  const dup = findDuplicate(guide.site, guide.username, file);
  const clash = store.entries.some((entry) => String(entry.label ?? '').trim().toLowerCase() === guide.label.toLowerCase());
  if (dup) {
    if (mode === 'update-guide') {
      if (options.dryRun === true) return { ok: true, guide, duplicate: { id: dup.id, label: dup.label ?? '' }, labelClash: false };
      dup.whenToUse = guide.whenToUse;
      dup.instructions = guide.instructions;
      if (guide.rememberMe === null) delete dup.rememberMe; else dup.rememberMe = guide.rememberMe;
      delete dup.notes;
      dup.guideBy = 'person';
      dup.updatedAt = new Date().toISOString();
      writeStore(file, store);
      try { supersedePendingFor(dup.id, proposalsFilePath(file)); } catch { /* proposals are separate */ }
      return { ok: true, entry: entryView(dup, file), updatedExisting: true };
    }
    return { ok: false, error: 'duplicate_entry', status: 409, message: 'This login is already in your vault; nothing was added.', existingId: dup.id, existingLabel: dup.label ?? '' };
  }
  if (options.dryRun === true) return { ok: true, guide, duplicate: null, labelClash: clash && !dup };
  const now = new Date().toISOString();
  const entry = {
    id: `v-${randomBytes(6).toString('hex')}`,
    label: guide.label, site: guide.site, username: guide.username,
    whenToUse: guide.whenToUse, instructions: guide.instructions,
    ...(guide.rememberMe === null ? {} : { rememberMe: guide.rememberMe }),
    createdAt: now, updatedAt: now,
    // no secret: the password is typed on this PC by its owner
  };
  store.entries.push(entry);
  writeStore(file, store);
  return { ok: true, entry: entryView(entry, file), updatedExisting: false };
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
  const summary = { total: bundle.logins.length, added: add.length, skipped: skippedItems.length, refused: refusedItems.length };
  const addedItems = add.map((item) => ({ index: item.index, label: item.guide.label, site: item.guide.site, username: item.guide.username }));
  if (dryRun) return { ok: true, kind: 'inventory', dryRun: true, ...summary, addedItems, skippedItems, refusedItems };
  const now = new Date().toISOString();
  const created = [];
  for (const item of add) {
    const g = item.guide;
    const entry = {
      id: `v-${randomBytes(6).toString('hex')}`,
      label: g.label, site: g.site, username: g.username,
      whenToUse: g.whenToUse, instructions: g.instructions,
      ...(g.rememberMe === null ? {} : { rememberMe: g.rememberMe }),
      createdAt: now, updatedAt: now,
      // no secret: the password is typed on this PC by its owner
    };
    store.entries.push(entry);
    created.push(entry);
  }
  if (created.length > 0) writeStore(file, store);
  return { ok: true, kind: 'inventory', dryRun: false, ...summary, addedItems, skippedItems, refusedItems, entries: created.map((entry) => entryView(entry, file)) };
}

// vault_learn: propose new "For your agent" text. Validates with the dialog's
// own cleaners, resolves the final text (replace, or append:true), and writes a
// PENDING PROPOSAL only. vault.json is never opened for writing here. No
// secret is read; no password check is possible here on purpose (the agent
// never sees the password, the person reviews the exact text before it lands).
export function proposeGuideUpdate(id, patch = {}, options = {}, file = vaultFilePath()) {
  const entry = findEntry(id, file);
  if (!entry) return { ok: false, error: 'entry_not_found', message: 'No vault entry has that id. Call vault_list to see the saved entries.' };
  const hasWhen = patch.whenToUse !== undefined;
  const hasInstr = patch.instructions !== undefined;
  const hasRemember = patch.rememberMe !== undefined;
  if (!hasWhen && !hasInstr && !hasRemember) return { ok: false, error: 'invalid_args', message: 'vault_learn needs whenToUse, instructions and/or rememberMe to propose.' };
  const current = { whenToUse: whenToUseOf(entry), instructions: instructionsOf(entry), rememberMe: rememberMeOf(entry) };
  const append = options.append === true;
  let nextWhen = current.whenToUse;
  let nextInstr = current.instructions;
  try {
    if (hasWhen) {
      if (typeof patch.whenToUse !== 'string') throw new Error('whenToUse must be text');
      const incoming = patch.whenToUse.trim();
      const joined = append ? [current.whenToUse, incoming].filter(Boolean).join('; ') : patch.whenToUse;
      nextWhen = cleanWhenToUse(joined);
    }
    if (hasInstr) {
      if (typeof patch.instructions !== 'string') throw new Error('instructions must be text');
      const incoming = patch.instructions.replace(/\r\n?/g, '\n').trim();
      const joined = append ? [current.instructions, incoming].filter(Boolean).join('\n') : patch.instructions;
      nextInstr = cleanInstructions(joined);
    }
  } catch (error) {
    const message = String(error?.message ?? '');
    if (message.startsWith('whenToUse ') || message.startsWith('instructions ')) return { ok: false, error: 'invalid_entry', message };
    throw error;
  }
  let nextRemember = current.rememberMe;
  if (hasRemember) {
    try { nextRemember = cleanRememberMe(patch.rememberMe); } catch (error) { return { ok: false, error: 'invalid_entry', message: String(error?.message ?? '') }; }
  }
  const changed = [];
  if (hasWhen && nextWhen !== current.whenToUse) changed.push('whenToUse');
  if (hasInstr && nextInstr !== current.instructions) changed.push('instructions');
  if (hasRemember && nextRemember !== current.rememberMe) changed.push('rememberMe');
  if (changed.length === 0) return { ok: false, error: 'no_change', message: 'The entry already says that; nothing was proposed.' };
  // 3.2.1 (G-05): never let a proposal carry the saved password into plaintext
  // notes. The secret is decrypted only for this check and never returned.
  const currentPassword = secretForContainmentCheck(entry);
  if (currentPassword !== null && (containsPassword(nextWhen, currentPassword) || containsPassword(nextInstr, currentPassword))) {
    return { ok: false, error: 'password_in_text', message: "The proposed notes contain this entry's saved password, so nothing was proposed. Write the notes without the password." };
  }
  const proposal = addPendingProposal(entry.id, current, { whenToUse: nextWhen, instructions: nextInstr, rememberMe: nextRemember }, changed, proposalsFilePath(file));
  return {
    ok: true, status: 'pending_approval', proposalId: proposal.id,
    entry: { id: entry.id, label: entry.label ?? '', site: entry.site, username: entry.username },
    changed,
    proposed: {
      whenToUse: hasWhen ? (changed.includes('whenToUse') ? { from: current.whenToUse, to: nextWhen } : { unchanged: true, to: nextWhen }) : { unchanged: true },
      instructions: hasInstr ? (changed.includes('instructions') ? { from: current.instructions, to: nextInstr } : { unchanged: true, to: nextInstr }) : { unchanged: true },
      rememberMe: hasRemember ? (changed.includes('rememberMe') ? { from: current.rememberMe, to: nextRemember } : { unchanged: true, to: nextRemember }) : { unchanged: true },
    },
    current, final: { whenToUse: nextWhen, instructions: nextInstr, rememberMe: nextRemember },
  };
}

// Approve a pending proposal: write the EXACT proposed text, mark the guide as
// agent-written (approved by the person), and decide the proposal. Metadata
// path only - secret and unprotectSecret are never touched here.
export function approveGuideProposal(proposalId, file = vaultFilePath(), now = Date.now()) {
  const pf = proposalsFilePath(file);
  return decideProposal(proposalId, pf, (proposal, _store, at) => {
    if (proposal.status !== 'pending') return { ok: false, error: 'proposal_not_pending', status: 409, message: 'That update is no longer waiting for approval.' };
    if (Date.parse(proposal.expiresAt) <= at) {
      proposal.status = 'expired';
      proposal.decidedAt = new Date(at).toISOString();
      return { ok: false, error: 'proposal_expired', status: 409, message: 'This proposal has expired. Nothing was changed.' };
    }
    if (!existsSync(file)) { proposal.status = 'orphaned'; proposal.decidedAt = new Date(at).toISOString(); return { ok: false, error: 'not_found', status: 404, message: 'This sign-in no longer exists; the proposed update was discarded.' }; }
    const store = readStore(file);
    const entry = store.entries.find((item) => item.id === proposal.entryId);
    if (!entry) {
      proposal.status = 'orphaned';
      proposal.decidedAt = new Date(at).toISOString();
      return { ok: false, error: 'not_found', status: 404, message: 'This sign-in no longer exists; the proposed update was discarded.' };
    }
    // 3.2.1 (G-05): refuse a stored proposal whose text contains the CURRENT
    // password (it may have changed since the proposal was written). Decrypt
    // only for the check; an undecryptable secret never blocks a rejection and
    // cannot be checked here.
    const approvedWhen = cleanWhenToUse(proposal.proposed?.whenToUse ?? '');
    const approvedInstr = cleanInstructions(proposal.proposed?.instructions ?? '');
    const approvedPassword = secretForContainmentCheck(entry);
    if (approvedPassword !== null && (containsPassword(approvedWhen, approvedPassword) || containsPassword(approvedInstr, approvedPassword))) {
      proposal.status = 'refused';
      proposal.decidedAt = new Date(at).toISOString();
      proposal.decidedBy = 'system';
      return { ok: false, error: 'password_in_text', status: 400, message: "The proposed notes contain this sign-in's saved password, so the update was refused. Nothing was changed." };
    }
    entry.whenToUse = approvedWhen;
    entry.instructions = approvedInstr;
    const approvedRemember = cleanRememberMe(proposal.proposed?.rememberMe);
    if (approvedRemember === null) delete entry.rememberMe; else entry.rememberMe = approvedRemember;
    delete entry.notes;
    entry.guideBy = 'agent';
    entry.updatedAt = new Date(at).toISOString();
    writeStore(file, store);
    proposal.status = 'approved';
    proposal.decidedAt = new Date(at).toISOString();
    proposal.decidedBy = 'ui';
    return { ok: true, entry: publicEntry(entry, ''), proposal: { id: proposal.id, status: 'approved', decidedAt: proposal.decidedAt } };
  }, now);
}

// Reject a pending proposal. vault.json is not opened at all: it stays
// byte-identical. The agent's next read sees guideProposal:'rejected'.
export function rejectGuideProposal(proposalId, file = vaultFilePath(), now = Date.now()) {
  const pf = proposalsFilePath(file);
  return decideProposal(proposalId, pf, (proposal, _store, at) => {
    if (proposal.status !== 'pending') return { ok: false, error: 'proposal_not_pending', status: 409, message: 'That update is no longer waiting for approval.' };
    proposal.status = 'rejected';
    proposal.decidedAt = new Date(at).toISOString();
    proposal.decidedBy = 'ui';
    return { ok: true, proposal: { id: proposal.id, status: 'rejected', decidedAt: proposal.decidedAt } };
  }, now);
}
