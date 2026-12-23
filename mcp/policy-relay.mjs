// Policy relay for the two Vercel MCP servers this plugin is built on.
//
//   node mcp/policy-relay.mjs desktop   ->  agent-desktop mcp [--headed]
//   node mcp/policy-relay.mjs browser   ->  agent-browser mcp --tools <profile> ...
//
// The Vercel MCP server is the source of truth for the tools: this process
// spawns it unchanged and relays MCP JSON-RPC verbatim, with four additions
// that are the plugin's own policy and nothing else:
//
//  - Pixel tools deny-list (D1). `pixelTools` is ON by default since 2.4.0:
//    the two Vercel screenshot tools are listed and work like any other tool.
//    When the person turns it off, `desktop_screenshot` (desktop lane) and
//    `agent_browser_screenshot` (browser lane) are dropped from every
//    tools/list page and a tools/call for them is refused here with a fixed
//    isError result. The settings file is re-read for every tools/list and
//    tools/call, so a toggle applies to the next call; a change is also
//    announced to the host with notifications/tools/list_changed so the
//    harness re-lists.
//  - Password vault tools (browser lane only): `vault_list`, `vault_get` and
//    `vault_fill` are appended once to the final tools/list page and answered
//    in-process while driving the same agent-browser session
//    (mcp/vault-relay.mjs). vault_list's description carries the live
//    "Saved sign-ins: label" catalogue; a change to the vault (or to
//    the pixel-tools policy) raises notifications/tools/list_changed.
//  - Overlay target (desktop lane only, observation): a successful desktop
//    tool result that names a window rectangle updates control/target.json,
//    the file the takeover overlay already reads. No tool or argument changes.
//  - Facts: control/info-desktop.json / control/info-browser.json describe what
//    this relay actually started and how many tools were listed.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, appendFileSync, chmodSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, platform, arch } from 'node:os';
import { dirname, join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { DEFAULT_SETTINGS, MAX_RELAY_WAIT_MS, readJsonFile } from './settings.mjs';
import { createDownloadManager, DOWNLOAD_TOOLS, parseEnvelope, sanitizeName, unwrapEnvelope } from './downloads.mjs';
import { isVaultTool, callVaultTool, vaultToolsFor } from './vault-relay.mjs';
import { HELP_TOOL_DEFINITION, APPROVAL_TOOL_DEFINITION } from './live-hub.mjs';
import { listEntries, vaultFilePath } from './vault.mjs';

const require = createRequire(import.meta.url);

export const LANES = ['desktop', 'browser'];

/* ------------------------------------------------------------ pixel policy */

// The Vercel tools that turn the screen or page into pixels. With pixelTools
// off every one of them is dropped from the tool lists and refused on call:
// not only the two screenshot tools but every other capture surface the debug
// profile carries (video recording, screenshot diff, PDF print, DevTools
// inspect), so "pixel tools off" really means nothing is captured.
export const PIXEL_TOOL_NAMES = Object.freeze({
  desktop: ['desktop_screenshot'],
  browser: ['agent_browser_screenshot', 'agent_browser_record_start', 'agent_browser_diff_screenshot', 'agent_browser_pdf', 'agent_browser_inspect'],
});

// 2.4.1 (Windows): the one extra Chrome launch argument the browser lane adds
// through AGENT_BROWSER_ARGS. See browserEnv() for why.
export const DE_ELEVATE_ARG = '--do-not-de-elevate';

// Names denied on a lane for these settings. Nothing else is ever denied.
export function deniedTools(lane, settings = {}) {
  if (settings?.pixelTools === true) return [];
  return [...(PIXEL_TOOL_NAMES[lane] ?? [])];
}

// Fixed refusal for a denied tools/call. Nothing is sent to the engine.
export function pixelRefusal(lane, name) {
  const message = lane === 'desktop'
    ? `${name} captures the screen as pixels and pixel tools are off: the desktop lane is UIA-only. Turn on Pixel tools in Settings -> Plugins -> Computer Use to allow screenshots. Nothing ran.`
    : `${name} captures the page as pixels and pixel tools are off (screenshots, recording, PDF print and page inspection are all capture surfaces). Turn on Pixel tools in Settings -> Plugins -> Computer Use to allow them. Nothing ran.`;
  const payload = { ok: false, error: 'TOOL_DISABLED', tool: name, lane, message };
  return { content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload, isError: true };
}

// Drop the denied names from one tools/list result. Returns how many were
// removed. The tools that stay are Vercel's own objects, untouched.
export function filterTools(tools, denied) {
  const drop = new Set(denied);
  if (!Array.isArray(tools) || drop.size === 0) return 0;
  let removed = 0;
  for (let i = tools.length - 1; i >= 0; i--) {
    if (drop.has(tools[i]?.name)) { tools.splice(i, 1); removed++; }
  }
  return removed;
}

/* ----------------------------------------------- browser engine resolution */

// Lazy on purpose: index.js imports nativeBin() to report engine readiness, and
// importing this module on a machine without agent-browser must not throw.
const shimPath = () => require.resolve('agent-browser/bin/agent-browser.js');
const browserPackageRoot = () => dirname(require.resolve('agent-browser/package.json'));

function hostLibc() {
  if (platform() !== 'linux') return undefined;
  try {
    const header = process.report?.getReport?.()?.header;
    if (header?.glibcVersionRuntime) return 'glibc';
    const shared = Array.isArray(header?.sharedObjects) ? header.sharedObjects : [];
    if (shared.some((p) => /(?:^|\/)ld-musl-|libc\.musl-/.test(String(p)))) return 'musl';
  } catch { /* no report on this runtime */ }
  const so = arch() === 'arm64' ? 'aarch64' : 'x86_64';
  return existsSync(`/lib/ld-musl-${so}.so.1`) ? 'musl' : 'glibc';
}

function legacyNativeBin() {
  const dir = dirname(shimPath());
  const os = platform();
  const osKey = os === 'linux'
    ? (hostLibc() === 'musl' ? 'linux-musl' : 'linux')
    : (os === 'darwin' || os === 'win32') ? os : null;
  let archKey = { x64: 'x64', x86_64: 'x64', arm64: 'arm64', aarch64: 'arm64' }[arch()];
  if (!osKey || !archKey) return null;
  if (osKey === 'win32' && archKey === 'arm64' && !existsSync(join(dir, 'agent-browser-win32-arm64.exe'))) {
    archKey = 'x64';
  }
  const bin = join(dir, `agent-browser-${osKey}-${archKey}${osKey === 'win32' ? '.exe' : ''}`);
  return existsSync(bin) ? bin : null;
}

function anchoredPlatformBin() {
  const libc = hostLibc();
  const archKey = arch() === 'arm64' ? 'arm64' : 'x64';
  let packageName;
  let file;
  if (platform() === 'win32') {
    packageName = '@agent-browser/cli-win32-x64-msvc';
    file = 'agent-browser.exe';
  } else if (platform() === 'darwin') {
    packageName = `@agent-browser/cli-darwin-${archKey}`;
    file = 'agent-browser';
  } else if (platform() === 'linux') {
    packageName = `@agent-browser/cli-linux-${archKey}-${libc === 'musl' ? 'musl' : 'gnu'}`;
    file = 'agent-browser';
  } else {
    return null;
  }
  try {
    const engineRequire = createRequire(join(browserPackageRoot(), 'package.json'));
    const pkg = engineRequire.resolve(`${packageName}/package.json`);
    const bin = join(dirname(pkg), 'bin', file);
    return existsSync(bin) ? bin : null;
  } catch {
    return null;
  }
}

// Resolve the agent-browser platform native and say HOW it was found (the
// status panel shows this). Exported so the resolution is testable.
export async function nativeBin() {
  try {
    const root = browserPackageRoot();
    const upstream = await import('agent-browser/scripts/native.js');
    const target = upstream.nativeTarget(platform(), arch(), upstream.hostLibc ? upstream.hostLibc() : undefined);
    const found = upstream.findNativeBinary(root, target);
    if (found && existsSync(found)) {
      return { bin: found, mode: dirname(found) === dirname(shimPath()) ? 'package-bin' : 'platform-package' };
    }
  } catch { /* <=0.42 engine, or an exports field: fall through to the ladder */ }
  const legacy = (() => { try { return legacyNativeBin(); } catch { return null; } })();
  if (legacy) return { bin: legacy, mode: 'package-bin' };
  const anchored = anchoredPlatformBin();
  if (anchored) return { bin: anchored, mode: 'platform-package' };
  return null;
}

// Synchronous form of the same ladder for callers that cannot await.
// mcp/browser-data.mjs runAgentBrowser runs spawnSync from the desktop host:
// the native executable must be started directly with windowsHide:true. The
// JavaScript shim starts the native with windowsHide:false, and from a
// GUI-subsystem host (no console) that allocates a fresh visible console
// window for every CLI call.
export function browserNativeBinSync() {
  const legacy = (() => { try { return legacyNativeBin(); } catch { return null; } })();
  const bin = legacy || anchoredPlatformBin();
  if (!bin) return null;
  ensureExecutable(bin);
  return bin;
}

// agent-desktop ships its natives inside its own bin/ folder (one per
// platform-arch). Returns the one for this machine, or null.
export function desktopNativeBin() {
  const root = dirname(require.resolve('agent-desktop/package.json'));
  const archKey = arch() === 'arm64' ? 'arm64' : 'x64';
  const osKey = platform();
  const exe = osKey === 'win32' ? '.exe' : '';
  const candidates = [join(root, 'bin', `agent-desktop-${osKey}-${archKey}${exe}`)];
  if (osKey === 'win32' && archKey === 'arm64') candidates.push(join(root, 'bin', 'agent-desktop-win32-x64.exe'));
  for (const bin of candidates) if (existsSync(bin)) return { bin, mode: 'package-bin' };
  return null;
}

function ensureExecutable(bin) {
  if (platform() === 'win32') return;
  try {
    accessSync(bin, constants.X_OK);
  } catch {
    try {
      chmodSync(bin, 0o755);
    } catch (error) {
      process.stderr.write(`arya policy relay: cannot make ${bin} executable: ${error.message}\n`);
    }
  }
}

/* ----------------------------------------------------------- lane settings */

export function controlDir() {
  const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  return join(local, 'dsh-plugin-arya-desktop', 'control');
}

function readSettings() {
  const file = join(controlDir(), 'settings.json');
  // 2.4.0: merge over the current defaults, so a settings file that omits a key
  // (a fresh install, a hand edit) or an older host config takes today's default
  // (pixelTools is ON by default now) rather than reading "absent" as "off".
  if (!existsSync(file)) return { ...DEFAULT_SETTINGS };
  try {
    const parsed = readJsonFile(file);
    return { ...DEFAULT_SETTINGS, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

const text = (value) => (typeof value === 'string' ? value.trim() : '');

// Comma/space separated list -> trimmed entries, no empties.
export function domainList(value) {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,\s]+/) : [];
  return raw.map((item) => String(item).trim()).filter(Boolean);
}

// 2.4.3: is the per-call Remember persistence (restore: true on open / tab_new) in
// force? Remember browser sessions is on by default, but agent-browser 0.45.1
// refuses to combine an allowlist with a restore replay: with
// AGENT_BROWSER_ALLOWED_DOMAINS set, a restore:true open fails with "Auto-launch
// failed: --allowed-domains is not supported with --restore because saved state
// can replay origins before agent-browser can verify they are in the allowlist"
// (measured; the same open without restore works). So Remember is off while
// Allowed domains is set - the relay injects no restore and the lane opens
// normally - and off as before when Remember is off or a browser of the person's
// own is attached over CDP.
export function rememberRestoreEnabled(settings = {}) {
  if (settings.browserRememberSessions === false) return false;
  if (text(settings.browserCdp)) return false;
  if (domainList(settings.browserAllowedDomains).length) return false;
  return true;
}

// 3.3.0: a private, persistent Chrome profile for every browser lane.
//
// Remember used to be a snapshot only: cookies + localStorage/sessionStorage
// restored into a brand-new temp Chrome profile on every run. Everything else a
// signed-in site keeps (IndexedDB, service workers, cache, cookies for domains
// other than the first URL's host, device bindings) was thrown away, so SSO
// sites such as Microsoft/Outlook and Infor CSD asked for a password again the
// next day even with "stay signed in" ticked. With Remember on, and no
// operator-chosen browserProfile / browserStateFile / browserCdp / Allowed
// domains, every lane now launches Chrome on its own user-data-dir under
// ~/.agent-browser/profiles/<namespace>/<lane dir>/, so that lane's whole
// browser state survives the browser closing and the app restarting, and two
// lanes (two saved sign-ins, or the default lane) never share a Chrome profile.
// The directory name carries a hash of the exact lane name, so names that
// differ only by case cannot collide on Windows.
//
// Remember off, or any explicit operator profile/state file, CDP attachment or
// Allowed domains list, keeps the previous behaviour (fresh temp profile).
export const LANE_DIR_NAME = /^[\p{L}\p{N}_-]{1,64}$/u;

// One filesystem-safe directory name for a lane or namespace ("lane-default-…").
export function profileDirPart(name) {
  const value = text(name) || 'default';
  const hash = createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 10);
  const safe = LANE_DIR_NAME.test(value) ? value : 'x';
  return `lane-${safe}-${hash}`;
}

export function laneProfilesEnabled(settings = {}) {
  if (!rememberRestoreEnabled(settings)) return false;
  if (text(settings.browserProfile)) return false;
  if (text(settings.browserStateFile)) return false;
  return true;
}

export function laneProfileRoot(settings = {}, home = homedir()) {
  const namespace = text(settings.browserNamespace) || 'default';
  return join(home, '.agent-browser', 'profiles', profileDirPart(namespace));
}

// The fixed parent of every profile root: ~/.agent-browser/profiles.
export function profilesBase(home = homedir()) {
  return join(home, '.agent-browser', 'profiles');
}

// The shape of a folder this plugin itself names: lane-<name or x>-<sha256[0:10]>.
// Both a namespace root (laneProfileRoot) and a lane's own folder (browserProfileDir)
// carry it; anything else under ~/.agent-browser/profiles is not ours and is never
// counted or deleted (the person's own agent-browser CLI profiles live there too).
export const LANE_PROFILE_PART = /^lane-(?:x|[\p{L}\p{N}_-]{1,64})-[0-9a-f]{10}$/u;

// The lane name a folder name still carries, or null when it cannot be read back
// (a name outside LANE_DIR_NAME was stored as 'x'). The hash is recomputed, so a
// folder that was not made by profileDirPart() never yields a name.
export function laneNameOfProfilePart(part) {
  const m = /^lane-(.+)-[0-9a-f]{10}$/.exec(String(part || ''));
  if (!m) return null;
  const mid = m[1];
  if (mid === 'x') return null;
  return profileDirPart(mid) === String(part) ? mid : null;
}

// Every lane profile folder this plugin has on disk, across the current namespace
// root and any older one (the browser namespace may have been changed since):
// [{ dir, part, root, name }] where name is the lane name when recoverable, else
// null. Only real directories directly inside one of our own roots, named like
// our own lane folders, are returned: unrelated files, symlinks and the person's
// own agent-browser profiles are never counted or removed.
export function laneProfileDirs(settings = {}, home = homedir()) {
  const out = [];
  const base = profilesBase(home);
  let roots = [];
  try { roots = readdirSync(base, { withFileTypes: true }); } catch { return out; }
  const rootsFound = roots
    .filter((entry) => entry.isDirectory() && LANE_PROFILE_PART.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  for (const root of rootsFound) {
    let entries = [];
    try { entries = readdirSync(join(base, root), { withFileTypes: true }); } catch { continue; }
    const lanesFound = entries
      .filter((entry) => entry.isDirectory() && LANE_PROFILE_PART.test(entry.name))
      .map((entry) => entry.name)
      .sort();
    for (const part of lanesFound) {
      out.push({ dir: join(base, root, part), part, root, name: laneNameOfProfilePart(part) });
    }
  }
  return out;
}

// The profile directory a lane owns (whether or not Remember is on right now).
export function browserProfileDir(settings = {}, lane = '', home = homedir()) {
  const name = text(lane) || text(settings.browserSession) || 'default';
  return join(laneProfileRoot(settings, home), profileDirPart(name));
}

// The directory browserEnv() passes for this lane, or null when lanes keep the
// old temp-profile behaviour.
export function laneProfileDir(settings = {}, lane = '', home = homedir()) {
  if (!laneProfilesEnabled(settings)) return null;
  return browserProfileDir(settings, lane, home);
}

// Create the lane's profile folder (user-only where the platform has POSIX
// modes; on Windows the folder inherits the private %USERPROFILE% ACL). Returns
// the directory, or null when this configuration does not use one.
export function ensureLaneProfile(settings = {}, lane = '', home = homedir()) {
  const dir = laneProfileDir(settings, lane, home);
  if (!dir) return null;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { chmodSync(dir, 0o700); } catch { /* Windows: no POSIX mode */ }
    return dir;
  } catch (error) {
    process.stderr.write(`arya browser lane: could not create the profile folder for '${lane}': ${error.message}\n`);
    return null;
  }
}

// Which lane a tool call belongs to: its own `session` argument, else the
// configured default lane ('default' when none is set).
export function laneNameOf(args, settings = {}) {
  const given = args && typeof args === 'object' && typeof args.session === 'string' ? args.session.trim() : '';
  return given || text(settings.browserSession) || 'default';
}

export const LANE_INIT_ID = 'arya-lane-init-';

// 3.3.0 one-time migration: a lane that already has an agent-browser saved
// state snapshot (~/.agent-browser/sessions/v2@.<lane>.*.json, written by the
// 2.4.0-3.2.x Remember snapshots) keeps its files. When the lane's NEW
// persistent profile has never been launched, the first open replays that
// snapshot once (restore: true) so its cookies are written into the profile;
// from then on restore stays off and the profile is the source of truth. A
// profile Chrome has already written to is never seeded (that is the stale
// overwrite measured beside a live profile), and no state file is deleted
// here: old snapshots stay on disk until the person clears browser data.
export const LANE_SEED_MARKER = '.arya-seeded';

export function savedStateDir(home = homedir()) { return join(home, '.agent-browser', 'sessions'); }

export function savedStateForLane(lane, home = homedir()) {
  const key = text(lane) || 'default';
  let names = [];
  try { names = readdirSync(savedStateDir(home)); } catch { return false; }
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const v2 = new RegExp('^v2@\\.' + esc + '\\.[^/\\\\]+\\.json(?:\\.enc)?$');
  const legacy = new RegExp('^' + esc + '\\.json(?:\\.enc)?$');
  return names.some((name) => v2.test(name) || legacy.test(name));
}

export function laneSeedPending(settings = {}, lane = '', home = homedir()) {
  if (!laneProfilesEnabled(settings)) return false;
  const dir = browserProfileDir(settings, lane, home);
  try {
    if (existsSync(join(dir, LANE_SEED_MARKER))) return false;
    if (existsSync(join(dir, 'Default'))) return false;
  } catch { return false; }
  return savedStateForLane(lane, home);
}

export function markLaneSeeded(settings = {}, lane = '', home = homedir()) {
  if (!laneProfilesEnabled(settings)) return false;
  const dir = browserProfileDir(settings, lane, home);
  try { mkdirSync(dir, { recursive: true, mode: 0o700 }); writeFileSync(join(dir, LANE_SEED_MARKER), JSON.stringify({ at: new Date().toISOString() })); return true; } catch { return false; }
}

// The agent-browser MCP server command line (flags after `mcp`). Only --tools
// (the tool profile, chosen once at server start) and --session (the default
// session name) are passed here: those are the only two the 0.45.1 MCP server
// acts on. Its manual says host-wide options go "in the MCP server's
// environment or selected config", and 2.4.3 measured that --profile, --state,
// --headed, --idle-timeout, --confirm-actions, --cdp and --executable-path on
// `mcp` are dropped for the CLI child it starts per tool call. Every such
// setting goes through browserEnv() instead.
export function browserArgs(settings = {}, lane = '') {
  const args = [shimPath(), 'mcp'];
  const tools = text(settings.browserTools);
  if (tools) args.push('--tools', tools);
  // 2.4.3: only the two flags the agent-browser 0.45.1 MCP server itself acts
  // on go on this command line: --tools (the tools it serves) and --session
  // (a server started with its own session names it on every tool call; docs,
  // MCP Server). Every other browser setting is a host-wide launch option, and
  // the manual says to set those "in the MCP server's environment or selected
  // config": each tool call is a fresh CLI child that inherits the server's
  // environment, and the 0.45.1 MCP server does NOT forward its own --profile,
  // --state, --headed, --idle-timeout, --confirm-actions, --cdp or
  // --executable-path flags to that child. Measured on this PC (0.45.1):
  // `mcp --headed` still launched headless Chrome (--headless in its command
  // line); `--profile <dir>` was ignored (a temp agent-browser-chrome dir);
  // `--idle-timeout 8000` was ignored (daemon and Chrome still alive 12 s
  // later); `--confirm-actions click` was ignored (the click went through).
  // The AGENT_BROWSER_* forms of the same settings all took effect (headed
  // Chrome, the profile dir as --user-data-dir, daemon gone after 8 s idle,
  // click answered confirmation_required). browserEnv() carries them now.
  // (One --confirm-actions flag per action was also wrong for a flag parser:
  // the CLI keeps only the last value. One comma-joined
  // AGENT_BROWSER_CONFIRM_ACTIONS replaces the loop.)
  const session = text(lane) || text(settings.browserSession);
  if (session) args.push('--session', session);
  // 2.4.0 Remember me, per lane: agent-browser's `mcp` server takes only --tools
  // and --session from us, so no restore flag is passed here. The relay adds
  // restore: true to agent_browser_open / agent_browser_tab_new per call instead
  // (the session's own name is then the restore key), so each lane keeps and
  // restores its own saved state and never another lane's. Off when Remember is
  // off or attached.
  return args;
}

// 2.4.3: the browserIdleTimeout setting ("45s", "30m", "1h", "0", "500ms",
// "1.5h") as whole milliseconds for AGENT_BROWSER_IDLE_TIMEOUT_MS. A bare
// number is milliseconds, as the variable's name says. Empty or unreadable
// text returns null and no variable is set (the engine keeps its own default).
export function idleTimeoutMs(value) {
  const s = text(value);
  if (!s) return null;
  const m = /^(\d+(?:\.\d+)?)(ms|s|m|h|d)?$/i.exec(s);
  if (!m) return null;
  const factor = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 }[(m[2] || 'ms').toLowerCase()];
  const ms = Math.round(Number(m[1]) * factor);
  return Number.isFinite(ms) ? ms : null;
}

// Environment for the daemon (see browserArgs for why these go through env).
export function browserEnv(settings = {}, base = process.env, lane = '') {
  const env = { ...base };
  const executablePath = text(settings.browserExecutablePath);
  if (executablePath) env.AGENT_BROWSER_EXECUTABLE_PATH = executablePath;
  // `agent-browser mcp --help` lists only --tools and --config on the server command line:
  // the --cdp flag in browserArgs() is for CLI mode. In mcp mode the CDP endpoint is read from
  // AGENT_BROWSER_CDP, so the browserCdp setting has to travel in the environment (2.1.0).
  const cdp = text(settings.browserCdp);
  if (cdp) env.AGENT_BROWSER_CDP = cdp;
  // 2.4.0: never a server-wide restore key. One AGENT_BROWSER_RESTORE made every
  // session restore the same saved state - a second lane came up signed in as
  // the first lane's account (measured on 0.45.1). Persistence is per lane now:
  // the relay passes restore: true on agent_browser_open / agent_browser_tab_new
  // (see createPolicyRelay) and the session's own name is the restore key, so
  // each lane saves to and restores from ~/.agent-browser/sessions/v2@.<lane>.*.json.
  // A stray environment value is removed so it cannot re-impose one key.
  delete env.AGENT_BROWSER_RESTORE;
  // 2.4.1: keep the Windows browser process that Chrome itself starts. With no
  // extra launch argument, Chrome 158 launched headless from a fresh temp
  // profile hands over to a new browser process and the first chrome.exe exits
  // 0 about 70 ms in (measured on this PC); agent-browser 0.45.1 watches only
  // that direct child and fails the open with "Chrome exited early (exit code:
  // 0) without a DevTools endpoint" although the DevTools port is written a
  // moment later. --do-not-de-elevate stops the hand-over, so the child stays
  // the browser process and the lane starts normally. MCP callers may not pass
  // --args (agent-browser excludes it), so the launch argument travels in
  // AGENT_BROWSER_ARGS, merged with any value the machine already sets.
  if (platform() === 'win32') {
    const prior = text(env.AGENT_BROWSER_ARGS);
    if (!prior) env.AGENT_BROWSER_ARGS = DE_ELEVATE_ARG;
    else if (!prior.includes(DE_ELEVATE_ARG)) env.AGENT_BROWSER_ARGS = `${prior},${DE_ELEVATE_ARG}`;
  }
  // 2.4.3: every remaining host-wide browser setting travels in the environment.
  // The 0.45.1 MCP server keeps none of its own launch flags for the CLI child
  // it starts per tool call (see browserArgs); that child inherits this env.
  // Each name below is one agent-browser 0.45.1 reads (its own strings:
  // AGENT_BROWSER_PROFILE, _STATE, _HEADED, _IDLE_TIMEOUT_MS, _NAMESPACE,
  // _CA_CERT, _USE_SYSTEM_CA, _CONFIRM_ACTIONS).
  const profile = text(settings.browserProfile);
  if (profile) env.AGENT_BROWSER_PROFILE = profile;
  // 3.3.0: per-lane persistent profile (see laneProfileDir). Only the lane
  // named here gets its own directory; callers with no lane (pure settings
  // inspection) get the old environment.
  else if (lane) {
    const laneDir = laneProfileDir(settings, lane);
    if (laneDir) env.AGENT_BROWSER_PROFILE = laneDir;
  }
  const state = text(settings.browserStateFile);
  if (state) env.AGENT_BROWSER_STATE = state;
  if (settings.browserHeaded === true) env.AGENT_BROWSER_HEADED = '1';
  const idleMs = idleTimeoutMs(settings.browserIdleTimeout);
  if (idleMs !== null) env.AGENT_BROWSER_IDLE_TIMEOUT_MS = String(idleMs);
  const namespace = text(settings.browserNamespace);
  if (namespace) env.AGENT_BROWSER_NAMESPACE = namespace;
  const caCert = text(settings.browserCaCert);
  if (caCert) env.AGENT_BROWSER_CA_CERT = caCert;
  if (settings.browserUseSystemCa === true) env.AGENT_BROWSER_USE_SYSTEM_CA = '1';
  // One comma-joined policy list. Measured with 0.45.1: AGENT_BROWSER_CONFIRM_ACTIONS=click,eval
  // put click under confirmation (the click answered confirmation_required with
  // an id), so the engine reads the list the way the setting is written.
  const confirmActions = domainList(settings.browserConfirmActions);
  if (confirmActions.length) env.AGENT_BROWSER_CONFIRM_ACTIONS = confirmActions.join(',');
  const domains = domainList(settings.browserAllowedDomains);
  if (domains.length) env.AGENT_BROWSER_ALLOWED_DOMAINS = domains.join(',');
  const timeout = Number(settings.browserDefaultTimeoutMs);
  if (Number.isFinite(timeout) && timeout >= 1000) env.AGENT_BROWSER_DEFAULT_TIMEOUT = String(Math.round(timeout));
  // 3.0: downloads — native Windows separators (a forward-slash path measured
  // as "Download was canceled" on 0.45.1) and never while attached over CDP
  // (the engine rejects a download path there).
  const downloadPath = text(settings.browserDownloadPath);
  if (downloadPath && !cdp) env.AGENT_BROWSER_DOWNLOAD_PATH = platform() === 'win32' ? downloadPath.replace(/\//g, '\\') : downloadPath;
  // 3.0: high-value upstream knobs, one AGENT_BROWSER_* variable each.
  const maxOutput = Number(settings.browserMaxOutput);
  if (Number.isInteger(maxOutput) && maxOutput > 0) env.AGENT_BROWSER_MAX_OUTPUT = String(maxOutput);
  if (settings.browserContentBoundaries === true) env.AGENT_BROWSER_CONTENT_BOUNDARIES = '1';
  if (settings.browserAllowFileAccess === true) env.AGENT_BROWSER_ALLOW_FILE_ACCESS = '1';
  const shotDir = text(settings.browserScreenshotDir);
  if (shotDir) env.AGENT_BROWSER_SCREENSHOT_DIR = platform() === 'win32' ? shotDir.replace(/\//g, '\\') : shotDir;
  const shotFormat = text(settings.browserScreenshotFormat);
  if (shotFormat) env.AGENT_BROWSER_SCREENSHOT_FORMAT = shotFormat;
  const shotQuality = Number(settings.browserScreenshotQuality);
  if (Number.isInteger(shotQuality) && shotQuality > 0) env.AGENT_BROWSER_SCREENSHOT_QUALITY = String(shotQuality);
  const proxy = text(settings.browserProxy);
  if (proxy) env.AGENT_BROWSER_PROXY = proxy;
  const proxyBypass = text(settings.browserProxyBypass);
  if (proxyBypass) env.AGENT_BROWSER_PROXY_BYPASS = proxyBypass;
  const userAgent = text(settings.browserUserAgent);
  if (userAgent) env.AGENT_BROWSER_USER_AGENT = userAgent;
  const actionPolicy = text(settings.browserActionPolicy);
  if (actionPolicy) env.AGENT_BROWSER_ACTION_POLICY = actionPolicy;
  return env;
}

/* --------------------------------------------------------- overlay target */

const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : null));

// A rectangle from a window record. Vercel's list-windows records look like
// { id: 'w-123', bounds: { x, y, width, height }, is_focused, app_name, ... };
// other payloads may carry left/top or w/h instead.
export function rectOf(record) {
  if (!record || typeof record !== 'object') return null;
  const box = record.bounds && typeof record.bounds === 'object' ? record.bounds : record;
  const left = num(box.left ?? box.x);
  const top = num(box.top ?? box.y);
  const width = num(box.width ?? box.w);
  const height = num(box.height ?? box.h);
  if (left === null || top === null || width === null || height === null || width <= 0 || height <= 0) return null;
  return { left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) };
}

function pointOf(record) {
  if (!record || typeof record !== 'object') return null;
  const x = num(record.x), y = num(record.y);
  return x === null || y === null ? null : { x: Math.round(x), y: Math.round(y) };
}

function envelopeOf(result) {
  if (!result || typeof result !== 'object') return null;
  const sc = result.structuredContent;
  if (sc && typeof sc === 'object' && ('ok' in sc || 'command' in sc)) return sc;
  const block = Array.isArray(result.content) ? result.content.find((b) => b && b.type === 'text' && typeof b.text === 'string') : null;
  if (block) { try { return JSON.parse(block.text); } catch { /* plain text answer */ } }
  return null;
}

// What one successful desktop tool result says about the window being driven.
// Observation only: nothing here changes the call or its result. 2.3.0: the
// ghost cursor is gone, so only the window rectangle is tracked - the target
// window the takeover overlay frames and the progress panel anchors to.
export function targetFromResult(name, args, result) {
  if (!result || result.isError === true) return null;
  const env = envelopeOf(result);
  if (!env || env.ok !== true) return null;
  const data = env.data;
  let window = null;
  let windowId = null;
  if (name === 'desktop_list_windows' && Array.isArray(data)) {
    const wanted = args?.window_id;
    const pick = (wanted && data.find((w) => w && w.id === wanted)) || data.find((w) => w && w.is_focused === true) || null;
    // A minimised window has no usable rectangle: nothing to frame until it is restored.
    const hidden = !!pick && (pick.is_minimized === true || pick.minimized === true || pick.state === 'minimized');
    window = hidden ? null : rectOf(pick);
    if (pick && pick.id !== undefined) windowId = pick.id;
  } else if (data && typeof data === 'object' && !Array.isArray(data)) {
    for (const key of ['window', 'focused_window', 'window_rect', 'target_window']) {
      const candidate = data[key];
      if (!candidate) continue;
      const rect = rectOf(candidate);
      if (rect) { window = rect; break; }
    }
    if (!window && name === 'desktop_focus_window') window = rectOf(data);
  }
  if (!window) return null;
  return { window, windowId };
}

// agent-browser's pointer/input tools name the element with `selector` and take a
// snapshot ref ("@e12") there. Models often pass a `ref` argument instead (seen in
// a real session log: "Unknown argument(s) ... ref"). Map it so the call works.
const REF_TO_SELECTOR = /^agent_browser_(click|hover|fill|type|select|check|uncheck)$/;
export function mapRefArgs(name, args) {
  if (!REF_TO_SELECTOR.test(String(name))) return null;
  if (!args || typeof args !== 'object' || typeof args.ref !== 'string' || args.selector !== undefined) return null;
  const next = { ...args, selector: args.ref };
  delete next.ref;
  return next;
}

// Vercel's engine answers some desktop failures with "needs headed mode ... Use
// --headed only if the user explicitly asked for that". Our users have no such
// flag: headed is the Headed switch in Settings -> Plugins -> Computer Use. Add
// that pointer to the text of such an error so the model stops retrying and
// tells the user the one thing to turn on. Only the isError text is touched.
export const HEADED_NOTE = '\n\n[Arya Computer Use] Headed mode is the "Headed" switch in Settings -> Plugins -> Computer Use (server-wide; changing it restarts the desktop lane). Do not retry this tool: tell the user to turn Headed on, then stop.';
export function annotateHeaded(result) {
  if (!result || result.isError !== true) return false;
  const content = Array.isArray(result.content) ? result.content : [];
  let hit = false;
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string' && /\bheaded\b/i.test(block.text) && !block.text.includes('[Arya Computer Use]')) { block.text += HEADED_NOTE; hit = true; }
  }
  return hit;
}

/* ------------------------------------------------------------- the relay */

// The core relay, in-process so tests can drive it with a fake child.
//   lane     'desktop' | 'browser'
//   child    { stdin: { write(line) }, ... }  the Vercel MCP server process
//   denied   string[] names to drop/refuse (default: none)
//   getDenied  optional () => string[] re-evaluated per tools/list & tools/call
//   vault    true on the browser lane: append and answer vault_list/vault_fill
//   observe  { file, enabled? } desktop only: write the overlay target file
//   onFacts  optional (facts) => void after a tools/list response
//   write    where host-bound lines go (default process.stdout)
export const MAX_PENDING_CALLS = 1024;

// 3.2.1 (G-03/M-35): a just-filled vault password is held here for the lifetime
// of the lane relay while it sits in the page (vault_fill with submit:false).
// Every child->host line is passed through scrub(): the exact live secret (and
// its JSON / HTML / URL encodings, as a page read-back would echo it) becomes
// [redacted], so agent_browser_eval / get_html / snapshot / read cannot put the
// password into the transcript. Only the exact secret is touched; ordinary
// page and browser text passes through unchanged.
export const MIN_LIVE_SECRET_SCRUB_CHARS = 4;
export const LIVE_SECRET_REDACTION = '[redacted]';
export function createLiveSecrets() {
  let variants = [];
  const escHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  return {
    hold(secret) {
      const s = typeof secret === 'string' ? secret : '';
      if (s.length < MIN_LIVE_SECRET_SCRUB_CHARS) { variants = []; return false; }
      const set = new Set();
      set.add(s);
      set.add(JSON.stringify(s).slice(1, -1));
      const html = escHtml(s);
      set.add(html);
      set.add(JSON.stringify(html).slice(1, -1));
      try { set.add(encodeURIComponent(s)); } catch { /* lone surrogate */ }
      variants = [...set].filter(Boolean).sort((a, b) => b.length - a.length);
      return true;
    },
    release() { variants = []; },
    active() { return variants.length > 0; },
    scrub(text) {
      if (variants.length === 0) return text;
      let out = String(text);
      for (const v of variants) out = out.split(v).join(LIVE_SECRET_REDACTION);
      return out;
    },
  };
}
// A completed navigation replaces the document; the filled value is gone with it.
const NAVIGATION_TOOL_NAMES = new Set(['agent_browser_open', 'agent_browser_navigate', 'agent_browser_back', 'agent_browser_forward', 'agent_browser_reload', 'agent_browser_tab_close']);
function navigationClearsLiveSecret(name, result) {
  return NAVIGATION_TOOL_NAMES.has(String(name)) && !(result && result.isError === true);
}
// 3.0: a finished download that a non-download tool started (click, eval, batch, a
// page script) is reported on that tool's own result under \`arya\`; the vendor's
// verdict and fields are untouched. Measured live 2026-12-19: a plain click on a
// link saves the file into the managed folder with the server's own filename.
function attachDownloads(result, got) {
  const env = parseEnvelope(result);
  if (!env) return result;
  const arya = got.length === 1 ? got[0] : { ...got[0], downloads: got };
  const w = unwrapEnvelope(env);
  const next = w.wrapped ? { ...w.root, response: { ...w.inner, arya }, arya } : { ...w.root, arya };
  const blocks = Array.isArray(result.content) ? result.content : [];
  const textIndex = blocks.findIndex((b) => b && b.type === 'text' && typeof b.text === 'string');
  const content = [...blocks];
  const textBlock = { type: 'text', text: JSON.stringify(next) };
  if (textIndex >= 0) content[textIndex] = textBlock; else content.unshift(textBlock);
  return { ...result, content, structuredContent: next };
}

export function createPolicyRelay({ lane = 'desktop', child, childFor = null, laneOf = null, primaryKey = '', seed = null, denied = [], getDenied = null, vault = false, vaultOptions = {}, restore = null, write = (line) => process.stdout.write(line + '\n'), observe = null, onFacts = null, downloads = null, audit = null, maxWaitMs = MAX_RELAY_WAIT_MS } = {}) {
  const pendingVault = new Map();
  const pendingList = new Set();
  const pendingCalls = new Map();
  const outDecoder = new StringDecoder('utf8');
  const inDecoder = new StringDecoder('utf8');
  let outBuf = '';
  let inBuf = '';
  const liveSecrets = createLiveSecrets();
  const writeModel = (text) => write(liveSecrets.scrub(typeof text === 'string' ? text : String(text)));
  let seq = 0;
  let listingTotal = 0;
  let listingKept = 0;
  const state = { window: null, windowId: null, lastTarget: null };
  const facts = { toolCount: null, toolsTotal: null, toolsDenied: null, vaultTools: null, hostTools: null };
  const deniedNow = () => new Set(typeof getDenied === 'function' ? (getDenied() ?? []) : denied);

  // 3.3.0 per-lane children (browser lane). Without childFor the relay is the
  // single-child relay it always was: every line goes to `child`. With childFor
  // the relay keeps one `agent-browser mcp` child per browser lane, because
  // agent-browser 0.45.1 reads AGENT_BROWSER_PROFILE from the environment of
  // the process it runs in: a tools/call naming session X is written to lane
  // X's child (started on first use with that lane's profile), while
  // initialize / tools/list and notifications stay on the primary child.
  const pool = typeof childFor === 'function';
  const laneFn = typeof laneOf === 'function' ? laneOf : () => primaryKey;
  const poolChildren = new Map();
  function addPoolChild(key, c) {
    const entry = { child: c, outBuf: '', outDecoder: new StringDecoder('utf8'), key };
    poolChildren.set(key, entry);
    if (c.stdout) {
      c.stdout.on('data', (chunk) => {
        entry.outBuf += typeof chunk === 'string' ? chunk : entry.outDecoder.write(chunk);
        let cut;
        while ((cut = entry.outBuf.indexOf('\n')) >= 0) {
          const line = entry.outBuf.slice(0, cut);
          entry.outBuf = entry.outBuf.slice(cut + 1);
          if (line.length) handleChildLine(line, key);
        }
      });
      c.stdout.on('end', () => {
        entry.outBuf += entry.outDecoder.end();
        if (entry.outBuf) { handleChildLine(entry.outBuf, key); entry.outBuf = ''; }
      });
    }
    if (typeof c.on === 'function') {
      c.on('exit', () => { if (poolChildren.get(key) === entry) poolChildren.delete(key); });
    }
    return entry;
  }
  function poolEntryFor(key) {
    let entry = poolChildren.get(key);
    if (entry) return entry;
    const c = childFor(key);
    if (!c) throw new Error('no engine process for browser lane ' + key);
    return addPoolChild(key, c);
  }
  function writeToPool(key, line) {
    const entry = poolEntryFor(key);
    entry.child.stdin.write(line + '\n');
  }

  function callChildTool(name, args) {
    return new Promise((resolve) => {
      const id = `arya-vault-${++seq}`;
      pendingVault.set(id, resolve);
      try {
        const line = JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
        if (pool) writeToPool(laneFn(name, args), line);
        else child.stdin.write(line + '\n');
      } catch (error) {
        pendingVault.delete(id);
        resolve({ isError: true, content: [{ type: 'text', text: String(error?.message ?? error) }] });
      }
    });
  }

  function writeTarget(window) {
    if (!observe?.file) return;
    if (typeof observe.enabled === 'function' && !observe.enabled()) return;
    try {
      const payload = JSON.stringify({ window: window ?? null, at: Date.now() });
      if (payload === state.lastTarget) return;
      state.lastTarget = payload;
      mkdirSync(dirname(observe.file), { recursive: true });
      const temp = `${observe.file}.${process.pid}.tmp`;
      writeFileSync(temp, payload);
      renameSync(temp, observe.file);
    } catch { /* the overlay is optional */ }
  }

  function clearTarget() {
    state.window = null; state.windowId = null;
    writeTarget(null);
  }
  function observeResult(name, args, msg) {
    if (lane !== 'desktop') return;
    try {
      // The desktop session ended or the app was closed: no window is being
      // driven any more, so the overlay's target is cleared at once.
      if (name === 'desktop_session_end' || name === 'desktop_close_app') { clearTarget(); return; }
      const seen = targetFromResult(name, args, msg.result);
      // The framed window is gone (closed, no longer listed, or minimised):
      // clear it at once, even when another window now has focus - the overlay
      // frames the window that is being driven, not whatever happens to be focused.
      if (name === 'desktop_list_windows' && state.windowId) {
        const env = envelopeOf(msg.result);
        const rows = Array.isArray(env?.data) ? env.data : [];
        const mine = rows.find((w) => w && w.id === state.windowId);
        const hidden = !!mine && (mine.is_minimized === true || mine.minimized === true || mine.state === 'minimized');
        if (!mine || hidden) { clearTarget(); return; }
      }
      if (!seen) return;
      if (seen.windowId) state.windowId = seen.windowId;
      if (seen.window) state.window = seen.window;
      if (state.window) writeTarget(state.window);
    } catch { /* observation must never break a call */ }
  }

  function handleChildLine(line, fromKey = null) {
    const fromPrimary = !pool || fromKey === primaryKey;
    let msg = null;
    try { msg = JSON.parse(line); } catch { /* not JSON: forward as-is */ }
    if (!msg) { if (fromPrimary) writeModel(line); return; }
    // The relay's own initialize greeting for a lane child: never shown to the host.
    if (typeof msg.id === 'string' && msg.id.startsWith(LANE_INIT_ID)) return;
    if (msg.id !== undefined && pendingVault.has(msg.id)) {
      const resolve = pendingVault.get(msg.id);
      pendingVault.delete(msg.id);
      if (msg.error) resolve({ isError: true, content: [{ type: 'text', text: `browser lane error ${msg.error.code ?? ''}: ${msg.error.message ?? ''}`.trim() }] });
      else resolve(msg.result);
      return;
    }
    if (msg.id !== undefined && pendingList.has(msg.id)) {
      pendingList.delete(msg.id);
      const result = msg.result;
      if (result && Array.isArray(result.tools)) {
        const engineOffered = result.tools.length;
        const deniedNames = [...deniedNow()];
        filterTools(result.tools, deniedNames);
        // Paginated discovery: the client collects every page; our vault tools
        // are appended only to the final page so they appear exactly once.
        let added = 0;
        let addedVault = 0;
        let addedHost = 0;
        if (vault && !result.nextCursor) {
          // vaultToolsFor() reads the vault now, so vault_list's description carries
          // the current "Saved sign-ins: ..." catalogue line (label + any set lane).
          for (const tool of vaultToolsFor(vaultOptions.file)) if (!result.tools.some((entry) => entry?.name === tool.name)) { result.tools.push(tool); added++; addedVault++; }
          // 3.1: the blocking request-user-help tool. The host answers calls to it
          // in tools/execute (the engine never sees one); it is listed here so the
          // model can call it. It is a browser-lane tool, not a vault tool.
          if (!result.tools.some((entry) => entry?.name === HELP_TOOL_DEFINITION.name)) { result.tools.push(HELP_TOOL_DEFINITION); added++; addedHost++; }
          // 3.1 rework: our own approval prompt (`agent_browser_request_approval`) - the host answers it in tools/execute with the picture + Yes — do it / No — cancel card.
          if (!result.tools.some((entry) => entry?.name === APPROVAL_TOOL_DEFINITION.name)) { result.tools.push(APPROVAL_TOOL_DEFINITION); added++; addedHost++; }
        }
        listingTotal += engineOffered;
        listingKept += result.tools.length - added;
        if (!result.nextCursor) {
          facts.toolsTotal = listingTotal;
          facts.toolCount = listingKept;
          facts.toolsDenied = deniedNames;
          // Honest split, from the real tools/list: vaultTools = the vault tools added,
          // hostTools = the host-answered browser tools (request_user_help, request_approval).
          facts.vaultTools = vault ? addedVault : 0;
          facts.hostTools = addedHost;
          listingTotal = 0;
          listingKept = 0;
          if (typeof onFacts === 'function') { try { onFacts({ ...facts }); } catch { /* facts are best effort */ } }
        }
        writeModel(JSON.stringify(msg));
        return;
      }
    }
    if (msg.id !== undefined && pendingCalls.has(msg.id)) {
      const call = pendingCalls.get(msg.id);
      pendingCalls.delete(msg.id);
      observeResult(call.name, call.args, msg);
      const finishWith = (result, settled) => {
        if (typeof audit === 'function') {
          try {
            audit({ ts: new Date().toISOString(), lane, tool: call.name, ok: !(result && result.isError === true), durationMs: Date.now() - call.at, session: typeof call.args?.session === 'string' ? call.args.session : null, ...(settled ? { download: { path: settled.path, bytes: settled.bytes, name: settled.name, session: settled.session } } : {}) });
          } catch { /* audit is best effort */ }
        }
        const annotated = result && lane === 'desktop' ? annotateHeaded(result) : false;
        if (navigationClearsLiveSecret(call.name, result)) liveSecrets.release();
        if (result !== msg.result || annotated) writeModel(JSON.stringify({ ...msg, result }));
        else writeModel(line);
        // 3.3.0: the one-time seed replay finished on a fresh persistent
        // profile: remember it so later opens never replay the snapshot again.
        if (call.restoreInjected && seed && typeof seed.done === 'function') { try { seed.done(call.key); } catch { /* best effort */ } }
      };
      // MCP-level errors (bad arguments and the like) come back at once: there is no
      // download to wait for (measured: "path must be a string" used to sit behind
      // the whole download wait).
      if (msg.error) { writeModel(line); return; }
      // 3.0 downloads: wait for the file on disk before answering, whatever
      // the vendor envelope said (see mcp/downloads.mjs).
      if (call.dl && downloads) {
        Promise.resolve(downloads.finish({ name: call.name, args: call.args, result: msg.result, token: call.dl }))
          .then((out) => finishWith(out?.result ?? msg.result, out?.settled ?? null))
          .catch(() => finishWith(msg.result, null));
        return;
      }
      // 3.0: any other browser tool can start a download (click, eval, batch, a
      // page script). Finished files that landed in the managed folder are settled
      // into <folder>\<session>\<name> at once and reported on this tool's result.
      if (downloads && call.name !== 'agent_browser_wait_for_download' && msg.result) {
        let got = [];
        try { got = downloads.harvest(call.args || {}); } catch { got = []; }
        if (got.length) { finishWith(attachDownloads(msg.result, got), null); return; }
      }
      finishWith(msg.result, null);
      return;
    }
    // A lane child's own notifications are noise to the host; only the primary
    // child speaks for the lane (its tools/list is the one the host cached).
    if (fromPrimary) writeModel(line);
  }

  function handleHostLine(line) {
    let msg = null;
    try { msg = JSON.parse(line); } catch { /* not JSON */ }
    if (!msg) {
      if (pool) { try { writeToPool(primaryKey, line); } catch { /* primary gone */ } return; }
      child.stdin.write(line + '\n'); return;
    }
    let rewritten = false;
    let targetKey = primaryKey;
    if (msg.method === 'tools/call' && msg.id !== undefined) {
      const name = msg.params?.name;
      let args = msg.params?.arguments ?? {};
      if (vault && isVaultTool(name)) {
        const id = msg.id;
        Promise.resolve()
          .then(() => callVaultTool(name, args, { call: callChildTool, ...vaultOptions, secretScrubber: liveSecrets }))
          .then((result) => writeModel(JSON.stringify({ jsonrpc: '2.0', id, result })))
          .catch((error) => writeModel(JSON.stringify({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'vault_error', message: String(error?.message ?? error).slice(0, 300) }) }] } })));
        return;
      }
      if (deniedNow().has(name)) {
        writeModel(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: pixelRefusal(lane, name) }));
        return;
      }
      // 3.0: no single wait may outlast the harness's 315 s call ceiling. A
      // longer waitTimeoutMs / timeoutMs from the model is clamped to the
      // relay ceiling so the engine answers (or times out) first instead of
      // the host cutting the call with an answer that explains nothing.
      for (const key of ['waitTimeoutMs', 'timeoutMs']) {
        const value = Number(args?.[key]);
        if (Number.isFinite(value) && value > maxWaitMs) { args = { ...args, [key]: maxWaitMs }; msg.params.arguments = args; rewritten = true; }
      }
      const mapped = mapRefArgs(name, args);
      if (mapped) { args = mapped; msg.params.arguments = mapped; rewritten = true; }
      // 2.4.0 Remember browser sessions, per lane. agent-browser 0.45.1 keeps a
      // session's cookies and local storage when the call that opens it carries
      // restore: true (the session's own name is the restore key). One
      // server-wide key restored the same state into every lane; this injects
      // the per-call flag on the only two tools that declare it, while Remember
      // is on, no browser of the person's own is attached and Allowed domains is
      // not set (2.4.3: the engine refuses restore together with an allowlist). An explicit
      // restore from the caller is left alone; later calls in the session keep
      // restoring because the session's daemon keeps the setting.
      if (pool) targetKey = laneFn(name, args);
      let restoreInjected = false;
      if (restore !== null && args.restore === undefined && (name === 'agent_browser_open' || name === 'agent_browser_tab_new')) {
        let on = false;
        try { on = typeof restore === 'function' ? Boolean(restore(targetKey)) : Boolean(restore); } catch { on = false; }
        if (on) { args = { ...args, restore: true }; msg.params.arguments = args; rewritten = true; restoreInjected = true; }
      }
      // 3.0: agent_browser_download needs a destination (vendor schema: path is
      // required — without it the engine answers "path must be a string"). When the
      // model leaves it out, or gives a bare name, the plugin names a file inside
      // its own download folder; the manager then settles it into <session>.
      if (downloads && name === 'agent_browser_download') {
        let dirNow = null;
        try { dirNow = typeof downloads.dir === 'function' ? downloads.dir() : null; } catch { dirNow = null; }
        if (dirNow) {
          const rawPath = typeof args?.path === 'string' ? args.path.trim() : '';
          const absolute = /^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(rawPath);
          if (!rawPath || !absolute) {
            const wanted = rawPath ? sanitizeName(rawPath.replace(/[\\/]+/g, '_')) : 'download';
            args = { ...args, path: join(dirNow, wanted) };
            msg.params.arguments = args;
            rewritten = true;
          }
        }
      }
      pendingCalls.set(msg.id, { name, args, at: Date.now(), dl: downloads ? downloads.begin(name, args) : null, key: targetKey, restoreInjected });
      if (pendingCalls.size > MAX_PENDING_CALLS) pendingCalls.delete(pendingCalls.keys().next().value);
    }
    if (msg.method === 'tools/list' && msg.id !== undefined) {
      pendingList.add(msg.id);
      if (!msg.params?.cursor) { listingTotal = 0; listingKept = 0; }
    }
    if (pool) {
      try {
        writeToPool(targetKey, rewritten ? JSON.stringify(msg) : line);
      } catch (error) {
        if (msg.method === 'tools/call' && msg.id !== undefined) {
          writeModel(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: 'browser lane unavailable: ' + String(error?.message ?? error) } }));
        }
      }
      return;
    }
    child.stdin.write((rewritten ? JSON.stringify(msg) : line) + '\n');
  }

  function onChildData(chunk) {
    outBuf += typeof chunk === 'string' ? chunk : outDecoder.write(chunk);
    let cut;
    while ((cut = outBuf.indexOf('\n')) >= 0) {
      const line = outBuf.slice(0, cut);
      outBuf = outBuf.slice(cut + 1);
      if (line.length) handleChildLine(line);
    }
  }
  function endChild() {
    liveSecrets.release();
    outBuf += outDecoder.end();
    if (outBuf) { handleChildLine(outBuf); outBuf = ''; }
  }
  function onHostData(chunk) {
    inBuf += typeof chunk === 'string' ? chunk : inDecoder.write(chunk);
    let cut;
    while ((cut = inBuf.indexOf('\n')) >= 0) {
      const line = inBuf.slice(0, cut);
      inBuf = inBuf.slice(cut + 1);
      if (line.length) handleHostLine(line);
    }
  }
  function endHost() {
    liveSecrets.release();
    inBuf += inDecoder.end();
    if (inBuf) { handleHostLine(inBuf); inBuf = ''; }
  }
  return { onChildData, endChild, onHostData, endHost, addChild: (key, c) => addPoolChild(key, c), poolSize: () => poolChildren.size, pendingVault, pendingList, liveSecrets, facts: () => ({ ...facts }), state: () => ({ ...state }) };
}

// Re-list notification: the host's cached tools/list answer depends on the
// pixel-tools policy and (browser lane) on the saved sign-ins that make up
// vault_list's catalogue line. One tick compares a compact snapshot with the
// previous one and raises ONE notifications/tools/list_changed on any change;
// the first tick only records the baseline. Exported so a test can drive it.
export function createListChangedWatcher({ getDenied = () => [], getVault = null, notify = () => {} } = {}) {
  let last = null;
  const snapshot = () => {
    let denied = [];
    let vault = null;
    try { denied = getDenied() ?? []; } catch { denied = []; }
    if (typeof getVault === 'function') { try { vault = getVault() ?? null; } catch { vault = null; } }
    return JSON.stringify({ denied, vault });
  };
  return {
    tick() {
      const now = snapshot();
      const first = last === null;
      const changed = !first && now !== last;
      last = now;
      if (changed) { try { notify(); } catch { /* host gone */ } }
      return changed;
    },
  };
}

/* ------------------------------------------------------------------- main */

function publishFacts(file, facts) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ ...facts, at: new Date().toISOString() }, null, 2));
  } catch (error) {
    process.stderr.write(`arya policy relay: could not publish status facts: ${error.message}\n`);
  }
}

// 3.0 persistent audit trail: one JSONL line per tool call (desktop and
// browser lanes), bounded to the current and one previous 2 MB file.
export function appendAudit(file, entry) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    try { if (statSync(file).size > 2 * 1024 * 1024) renameSync(file, join(dirname(file), 'audit.prev.jsonl')); } catch { /* no file yet */ }
    appendFileSync(file, JSON.stringify(entry) + '\n');
  } catch { /* audit is best effort: never fail a call for it */ }
}

async function main() {
  const laneArg = (process.argv[2] || process.env.ARYA_RELAY_LANE || 'desktop').toLowerCase();
  const lane = laneArg === 'browser' ? 'browser' : 'desktop';
  const settings = readSettings();
  const control = controlDir();
  const factsFile = join(control, lane === 'desktop' ? 'info-desktop.json' : 'info-browser.json');

  let child;
  let native = null;
  let nativeMode = 'shim';
  let env = process.env;
  let base;
  // 3.3.0 browser lane: per-lane persistent profiles (lanePool = spawn one MCP
  // child per lane; null = the single-child relay used before).
  let lanePool = null;
  let defaultLaneKey = '';
  let laneChildren = null;

  if (lane === 'desktop') {
    const found = desktopNativeBin();
    native = found?.bin ?? null;
    nativeMode = found?.mode ?? 'missing';
    if (!native) {
      process.stderr.write(`arya desktop lane: no native agent-desktop binary for ${platform()}-${arch()}\n`);
      publishFacts(factsFile, { lane, server: 'agent-desktop mcp', native: null, nativeMode, error: 'native_missing' });
      process.exit(1);
    }
    // D3: the headed switch is a server-start flag; every call shares it.
    const flags = ['mcp', ...(settings.headedDefault === true ? ['--headed'] : [])];
    env = { ...process.env };
    // 3.0: optional desktop session identity (agent-desktop 1.4.1 reads both
    // AGENT_DESKTOP_SESSION and AGENT_DESKTOP_AGENT_ID) and an optional trace
    // file written into our control folder.
    if (text(settings.desktopSession)) env.AGENT_DESKTOP_SESSION = text(settings.desktopSession);
    if (text(settings.desktopAgentId)) env.AGENT_DESKTOP_AGENT_ID = text(settings.desktopAgentId);
    const traceFile = join(control, 'desktop-trace.jsonl');
    if (settings.desktopTrace === true) flags.push('--trace', traceFile);
    child = spawn(native, flags, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env });
    base = {
      lane, server: 'agent-desktop mcp', native, nativeMode,
      headed: settings.headedDefault === true, flags: flags.slice(1),
      pixelTools: settings.pixelTools === true,
      desktopSession: text(settings.desktopSession) || null,
      desktopAgentId: text(settings.desktopAgentId) || null,
      trace: settings.desktopTrace === true ? traceFile : null,
    };
  } else {
    let args = browserArgs(settings);
    const found = await nativeBin();
    native = found?.bin ?? null;
    nativeMode = found?.mode ?? 'shim';
    if (!native) {
      process.stderr.write(`arya browser lane: no native agent-browser binary for ${platform()}-${arch()}; using the npm shim\n`);
    } else {
      ensureExecutable(native);
    }
    if (laneProfilesEnabled(settings)) {
      // 3.3.0: one private persistent Chrome profile per browser lane; one
      // `agent-browser mcp` child per lane (its environment carries that
      // lane's AGENT_BROWSER_PROFILE). Children start on first use; the default
      // lane's child is also the primary MCP child for initialize / tools/list.
      defaultLaneKey = text(settings.browserSession) || 'default';
      laneChildren = new Set();
      lanePool = (key) => {
        const laneEnv = browserEnv(settings, process.env, key);
        const laneArgs = browserArgs(settings, key);
        const dir = laneProfileDir(settings, key);
        if (dir) {
          try { mkdirSync(dir, { recursive: true, mode: 0o700 }); try { chmodSync(dir, 0o700); } catch { /* Windows */ } }
          catch (error) { process.stderr.write(`arya browser lane: profile folder for '${key}': ${error.message}\n`); }
        }
        const c = native
          ? spawn(native, laneArgs.slice(1), { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: laneEnv })
          : spawn(process.execPath, laneArgs, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: laneEnv });
        if (c.stderr) c.stderr.pipe(process.stderr);
        c.on('error', (error) => { process.stderr.write(`arya browser lane (${key}): engine error: ${error.message}\n`); });
        // Each lane child is its own MCP server: greet it once; the relay
        // swallows the answer (LANE_INIT_ID).
        try {
          c.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: LANE_INIT_ID + key, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'arya-lane-relay', version: '1' } } }) + '\n');
          c.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
        } catch { /* the first call reports a dead child */ }
        laneChildren.add(c);
        return c;
      };
      env = browserEnv(settings, process.env, defaultLaneKey);
      args = browserArgs(settings, defaultLaneKey);
      child = lanePool(defaultLaneKey);
    } else {
      env = browserEnv(settings);
      child = native
        ? spawn(native, args.slice(1), { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env })
        : spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env });
    }
    base = {
      lane, server: 'agent-browser mcp', native, nativeMode,
      laneProfiles: laneProfilesEnabled(settings),
      toolsProfile: text(settings.browserTools) || 'core',
      flags: args.slice(args.indexOf('mcp') + 1),
      env: Object.keys(env).filter((k) => k.startsWith('AGENT_BROWSER_')),
      executablePath: text(settings.browserExecutablePath) || null,
      pixelTools: settings.pixelTools === true,
      downloadPath: text(settings.browserDownloadPath) && !text(settings.browserCdp) ? (platform() === 'win32' ? text(settings.browserDownloadPath).replace(/\//g, '\\') : text(settings.browserDownloadPath)) : null,
    };
  }

  child.on('error', (error) => {
    process.stderr.write(`arya policy relay (${lane}): could not start the engine: ${error.message}\n`);
    process.exit(1);
  });
  child.on('exit', (code, signal) => {
    // The lane is gone: nothing is being driven, so the overlay target is cleared.
    if (lane === 'desktop') { try { writeFileSync(join(control, 'target.json'), JSON.stringify({ window: null, at: Date.now() })); } catch { /* best effort */ } }
    process.exit(code ?? (signal ? 1 : 0));
  });

  // 3.0: the download folder for this lane (never while attached over CDP).
  const downloadDirNow = () => {
    const current = readSettings();
    const dir = text(current.browserDownloadPath);
    if (!dir || text(current.browserCdp)) return null;
    return platform() === 'win32' ? dir.replace(/\//g, '\\') : dir;
  };
  if (lane === 'browser' && downloadDirNow()) { try { mkdirSync(downloadDirNow(), { recursive: true }); } catch { /* best effort */ } }
  const relay = createPolicyRelay({
    lane,
    child,
    ...(lanePool ? { childFor: lanePool, laneOf: (_name, args) => laneNameOf(args, readSettings()), primaryKey: defaultLaneKey } : {}),
    getDenied: () => deniedTools(lane, readSettings()),
    downloads: lane === 'browser' ? createDownloadManager({ dir: downloadDirNow, sessionDefault: () => text(readSettings().browserSession) || 'default' }) : null,
    audit: (entry) => { try { if (entry?.tool) appendAudit(join(control, 'audit.jsonl'), entry); } catch { /* best effort */ } },
    vault: lane === 'browser',
    vaultOptions: lane === 'browser' ? { getSettings: readSettings } : {},
    // 3.3.0: with per-lane persistent profiles the profile is the source of
    // truth; a restore replay would put the OLDER saved snapshot over newer
    // profile state (measured: it replaced a cookie updated after the last
    // save). Snapshot restore stays only where a profile cannot be used (an
    // explicit browserProfile / state file, or Remember off).
    restore: lane === 'browser' ? (key) => {
      const now = readSettings();
      if (!rememberRestoreEnabled(now)) return false;
      if (!laneProfilesEnabled(now)) return true;
      try { return laneSeedPending(now, key); } catch { return false; }
    } : null,
    seed: lane === 'browser' ? { done: (key) => { try { markLaneSeeded(readSettings(), key); } catch { /* best effort */ } } } : null,
    observe: lane === 'desktop' ? { file: join(control, 'target.json'), enabled: () => readSettings().overlayDefault !== false } : null,
    onFacts: (facts) => publishFacts(factsFile, { ...base, ...facts, denied: deniedTools(lane, readSettings()) }),
  });
  publishFacts(factsFile, { ...base, denied: deniedTools(lane, settings), toolCount: null, toolsTotal: null, toolsDenied: null });

  process.stdin.on('data', (chunk) => relay.onHostData(chunk));
  process.stdin.on('end', () => {
    relay.endHost();
    try { child.stdin.end(); } catch { /* child gone */ }
    if (laneChildren) for (const c of laneChildren) { try { c.stdin.end(); } catch { /* gone */ } }
  });
  if (lanePool) {
    // The relay owns every lane child's stdout (one decoder per child); the
    // primary child is the one that answered the host's initialize.
    relay.addChild(defaultLaneKey, child);
  } else {
    child.stdout.on('data', (chunk) => relay.onChildData(chunk));
    child.stdout.on('end', () => relay.endChild());
    child.stderr.pipe(process.stderr);
  }
  child.stdin.on('error', () => { /* child gone mid-write; the exit handler ends us */ });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => { try { child.kill(signal); } catch { /* already gone */ } });
  }

  // A pixelTools toggle or an edit to the saved sign-ins re-lists on the next
  // request anyway; also tell the host so its cached tool list refreshes now
  // (the harness re-syncs on notifications/tools/list_changed).
  const watcher = createListChangedWatcher({
    getDenied: () => deniedTools(lane, readSettings()),
    getVault: lane === 'browser' ? () => listEntries(vaultFilePath()) : null,
    notify: () => { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }) + '\n'); },
  });
  watcher.tick();
  const timer = setInterval(() => { try { watcher.tick(); } catch { /* ignore */ } }, 1000);
  timer.unref?.();
}

// Self-invocation guard: this module is imported by index.js (engine readiness)
// as well as run as the lane's entry point, so main() must not fire on import.
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  main().catch((error) => {
    process.stderr.write(`arya policy relay: ${error?.stack || error}\n`);
    process.exit(1);
  });
}
