// Arya Computer Use — Host plugin entry.
//
// Registers:
//  - the arya-desktop workflow skill (provider, global + per-agent, rank 350;
//    pattern derived from @axyatech/dsh-plugin-rea (MIT));
//  - the settings store (settings.register('arya-computer-use', …, applies
//    'live'), derived from dsh-computer-use-win (MIT));
//  - the takeover helper (scripts/windows-takeover.ps1: edge glow, banner,
//    progress overlay, cursor indicator, global Esc kill) driven by
//    TakeoverControl from the host-side activity file;
//  - the driver lock (one conversation drives the desktop at a time —
//    enforced in mcp/activity.mjs via the global tools/execute hook);
//  - a loopback-only GET /plugins/arya/status for panels and diagnostics.
//  - a loopback-only /plugins/arya/vault route (GET list, POST add/update/delete)
//    for the password vault section of the settings page.
//
// The two MCP lanes are Vercel's own MCP servers -- `agent-desktop mcp` and
// `agent-browser mcp` -- spawned by a thin policy relay (mcp/policy-relay.mjs)
// that only applies the pixel-tools deny-list, adds the vault tools to the
// browser lane and feeds the overlay its target. The lanes are registered with
// the harness MCP manager (ctx.mcpManager.register) when that service is present,
// otherwise mounted in-process through @deepseek-ai/dsh-mcp-client.

import z from '@deepseek-ai/schemastery';
import os from 'node:os';
import { readFileSync, readdirSync, existsSync, statSync, unlinkSync } from 'node:fs';
// 2.2.0: readSkill used the callback-style node:fs readFile as if it returned a promise, so it
// always threw into the catch below and the workflow skill was never offered (zero candidates).
import { readFile } from 'node:fs/promises';
import { execFileSync, spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_SETTINGS, DEFAULT_BROWSER_TOOLS, MAX_BROWSER_DEFAULT_TIMEOUT_MS, normalizeSettings, STOP_SHORTCUT_PATTERN, repairStaleSettings, readJsonFile, laneSettingsChanged, defaultDownloadPath } from './mcp/settings.mjs';
import { TakeoverControl, atomicJson } from './mcp/takeover.mjs';
import { installActivity } from './mcp/activity.mjs';
import { isBrowserTool as isComputerUseBrowserTool } from './mcp/activity.mjs';
import { createLiveHub, LIVE_PREFIX, HELP_TOOL_WIRE, APPROVAL_TOOL_WIRE } from './mcp/live-hub.mjs';
import { browserEnv, ensureLaneProfile } from './mcp/policy-relay.mjs';
import { runAgentBrowser } from './mcp/browser-data.mjs';
import { createVaultHandler, VAULT_PATH } from './mcp/vault-http.mjs';
import { createSecureLogin, SECURE_PREFIX, REQUEST_TOOL_WIRE } from './mcp/secure-login.mjs';
import { readJsonBody } from './mcp/vault-http.mjs';
import { createBrowserDataHandler, BROWSER_PATH } from './mcp/browser-data.mjs';
import { listEntries, vaultFilePath } from './mcp/vault.mjs';
import { desktopLaneMountState } from './mcp/lane-backoff.mjs';

export const name = 'arya-computer-use';
export const inject = ['tools'];

const HERE = dirname(fileURLToPath(import.meta.url));
const SKILL_DIR = join(HERE, 'skills', 'arya-desktop');
const SKILL_FILE = join(SKILL_DIR, 'SKILL.md');
const CONSOLE_HIDER_SCRIPT = join(HERE, 'scripts', 'hide-consoles.ps1');
const PROVIDER_NAME = 'arya-computer-use';
const RANK = 350;
const STATUS_PATH = '/plugins/arya/status';
const LANES_PATH = '/plugins/arya/lanes';
// Market index that lists this plugin. The market ships no default source, so the
// plugin registers its own on first apply: users then see "Arya Computer Use" in
// Plugins -> Arya Plugin Market without pasting a URL, and every tagged release
// shows up there as an update pinned to that tag's commit.
// @latest (the newest tag), not @main: a branch URL sits behind a 12-hour edge cache
// that keeps serving the old listing after a release, and an untagged repo has no
// @latest at all — which is why the listing drifted. Tags ship with the release.
// The listing commit carries the updated index.json, so @latest serves it; the
// version entry itself points at the tag's parent (the code commit that installs).
const MARKET_INDEX_URL = 'https://cdn.jsdelivr.net/gh/KonnectSuite/dsh-arya-computer-use@latest/index.json';
const PLUGIN_VERSION = (() => {
  try { return JSON.parse(readFileSync(join(HERE, 'package.json'), 'utf8')).version ?? '0.0.0'; }
  catch { return '0.0.0'; }
})();

// The MCP servers are mounted in-process through the harness's own mcp-client
// plugin (the same one a patch row names), so this bundle carries no absolute
// paths and survives installation from a git tag or a checkout. Resolution order: an explicit
// override, the profile's own resolution, then the running harness install.
const HOST_DSH_ROOT = (() => {
  try { return join(dirname(process.execPath), 'resources', 'app.asar', 'dsh'); }
  catch { return null; }
})();

let mcpStatus = { mounted: false, servers: [], resolveErrors: [] };
// Which registration path won (mcpManager or the mcp-client fallback) and, for
// the manager path, the manager itself so a headed change can restart the lane.
let mcpRuntime = { via: null, manager: null };
// 3.4.0: per-lane mount handles. The manager path stores the disposer
// register() returned for that lane; the mcp-client fallback stores the fiber.
// The desktop handle is null while the lane is withdrawn (built-in Computer
// Use enabled) or not yet mounted; the browser lane is never withdrawn.
const laneHandles = { desktop: null, browser: null };
// True once the first mount pass has run. Probe transitions before then are
// read by the mount pass itself (builtInCuaEnabled), not replayed here.
let mountReady = false;
// 3.4.0: the built-in Computer Use back-off. DSH >= 0.4 ships
// @deepseek-ai/dsh-cua, which provides `cuaEnabled` — a service whose value
// is constant true and whose availability CHECK tracks its enabled setting.
// While that check passes (probe active) the built-in covers desktop control,
// so our desktop lane withdraws; the browser lane, vault and settings never
// withdraw — the built-in has no browser control.
let builtInCuaEnabled = false;
// Last lane-restart result and a pending fallback notice, reported on the
// status route (3.0); the 3.4.0 back-off also sets needsRestart.desktop when
// it cannot restore the lane.
const laneState = { restarts: { browser: null, desktop: null }, needsRestart: { browser: false, desktop: false } };

// Every place a host's mcp-client copy can live: the profile that installed us
// (pnpm gives a registry install its peer link beside our own node_modules), the
// running harness image, and a dev override. First hit wins.
function mcpBridgeCandidates() {
  const candidates = [];
  if (process.env.ARYA_MCP_CLIENT_PATH) candidates.push(pathToFileURL(process.env.ARYA_MCP_CLIENT_PATH).href);
  candidates.push('@deepseek-ai/dsh-mcp-client');
  const suffix = join('node_modules', '@deepseek-ai', 'dsh-mcp-client', 'lib', 'index.js');
  if (HOST_DSH_ROOT) candidates.push(pathToFileURL(join(HOST_DSH_ROOT, suffix)).href);
  const home = os.homedir();
  const roots = [join(HERE, suffix)];
  try {
    const profiles = join(home, '.aryacode', 'profiles');
    for (const profile of readdirSync(profiles)) roots.push(join(profiles, profile, suffix));
  } catch { /* no dev profiles on this host */ }
  roots.push(join(home, '.aryacode', suffix));
  for (const root of roots) candidates.push(pathToFileURL(root).href);
  return candidates;
}

async function loadMcpBridge() {
  const resolveErrors = [];
  for (const specifier of mcpBridgeCandidates()) {
    try {
      const module = await import(specifier);
      if (typeof module?.apply === 'function') return { bridge: module, resolveErrors };
      resolveErrors.push(`${specifier}: no apply export`);
    } catch (error) {
      resolveErrors.push(`${specifier}: ${error?.code ?? error?.message ?? String(error)}`);
    }
  }
  return { bridge: null, resolveErrors };
}

// ---------------------------------------------------------------------------
// Engine binaries.
//
// The two engines reach their native binary differently, and the difference
// matters for a market install:
//  - agent-desktop ships the natives inside its own bin/ and downloads any
//    missing one in a postinstall script. pnpm (and therefore the plugin
//    manager) refuses to run dependency build scripts unless they are approved,
//    so the install can leave it without a binary.
//  - agent-browser 0.45.0 ships bin/agent-browser.js only; the native arrives as
//    an optional platform package (@agent-browser/cli-<platform>), which the
//    installer places WITHOUT running any script. Its postinstall is a
//    convenience, not the delivery path — so a bin/ scan reports "missing" for
//    a perfectly healthy install. Ask the launcher's resolver instead, because
//    that resolver asks the engine where its native lives.
// Rather than fail with an opaque spawn error much later, repair what really is
// missing and report which rung answered in the status route.
// ---------------------------------------------------------------------------

const ENGINE_PACKAGES = ['agent-desktop', 'agent-browser'];

function engineRoot(pkg) {
  try {
    return dirname(createRequire(import.meta.url).resolve(`${pkg}/package.json`));
  } catch {
    return null;
  }
}

function engineBinaryReady(root) {
  const binDir = join(root, 'bin');
  const token = `${process.platform}-${process.arch}`;
  const wantSuffix = process.platform === 'win32' ? '.exe' : '';
  try {
    return readdirSync(binDir).some(name => {
      if (name.endsWith('.sha256') || !name.includes(token)) return false;
      return name.slice(name.indexOf(token) + token.length) === wantSuffix;
    });
  } catch {
    return false;
  }
}

// Which rung answers for this package: the engine's own resolver (agent-browser,
// any layout — flat node_modules, pnpm virtual store, platform package hoisted
// or not), then the legacy bin/ scan (agent-desktop, or a <=0.42 agent-browser,
// or a copy materialized into bin/ by a manual CLI run).
async function engineBinaryFor(pkg) {
  if (pkg === 'agent-browser') {
    try {
      const launcher = await import('./mcp/policy-relay.mjs');
      const found = await launcher.nativeBin();
      if (found?.bin) return { binary: found.mode, path: found.bin };
    } catch { /* resolver unavailable: fall back to the scan + vendor repair */ }
  }
  const root = engineRoot(pkg);
  if (root && engineBinaryReady(root)) return { binary: 'package-bin' };
  return null;
}

async function ensureEngine(pkg) {
  const root = engineRoot(pkg);
  if (!root) return { package: pkg, ok: false, reason: 'not-installed' };
  const ready = await engineBinaryFor(pkg);
  if (ready) return { package: pkg, ok: true, binary: ready.binary, path: ready.path };
  const script = join(root, 'scripts', 'postinstall.js');
  try {
    if (!statSync(script).isFile()) return { package: pkg, ok: false, reason: 'no-postinstall' };
  } catch {
    return { package: pkg, ok: false, reason: 'no-postinstall' };
  }
  try {
    execFileSync(process.execPath, [script], { cwd: root, stdio: 'ignore', timeout: 600000, windowsHide: true });
  } catch (error) {
    return { package: pkg, ok: false, reason: 'postinstall-failed', message: error?.message ?? String(error) };
  }
  const after = await engineBinaryFor(pkg);
  return { package: pkg, ok: after !== null, binary: 'downloaded', path: after?.path };
}

async function ensureEngines() {
  const results = [];
  for (const pkg of ENGINE_PACKAGES) results.push(await ensureEngine(pkg));
  return results;
}

// Internal hook so a diagnostic can exercise the repair without a host.
export { ensureEngines as ensureEngineBinaries };

// The MCP lanes: Vercel's own two MCP servers, spawned through the policy relay
// (mcp/policy-relay.mjs <lane>). The relay is what adds the pixel-tools
// deny-list, the vault tools and the overlay target; the tool schemas,
// descriptions and results are the Vercel servers' own.
//
// Registration goes through the harness MCP manager when the host has it
// (ctx.mcpManager.register -> Settings -> MCP servers sees the fleet and the
// harness owns the connection). If the service is absent or refuses, the lanes
// mount in-process through @deepseek-ai/dsh-mcp-client exactly as before.
const MCP_LANES = () => {
  const relay = join(HERE, 'mcp', 'policy-relay.mjs');
  return [
    { serverName: 'arya_desktop', args: [relay, 'desktop'], toolLoading: 'on-demand' },
    { serverName: 'arya_browser', args: [relay, 'browser'], toolLoading: 'eager' },
  ];
};

const laneKeyOf = (serverName) => (serverName === 'arya_browser' ? 'browser' : 'desktop');

function disposeLaneHandles() {
  for (const key of ['desktop', 'browser']) {
    const dispose = laneHandles[key];
    laneHandles[key] = null;
    if (dispose) { try { dispose(); } catch { /* already gone */ } }
  }
}

// The status route's `mcp` block mirrors what is mounted right now: after a
// back-off transition or a failed restore, the server list and the suppression
// flag follow the handles, not the settings.
function recordLaneMountState() {
  const mounted = MCP_LANES().filter(lane => laneHandles[laneKeyOf(lane.serverName)]);
  mcpStatus = {
    ...mcpStatus,
    mounted: mounted.length > 0,
    servers: mounted.map(lane => lane.serverName),
    toolLoading: Object.fromEntries(mounted.map(lane => [lane.serverName, lane.toolLoading])),
    desktopSuppressed: builtInCuaEnabled,
  };
}

// 3.4.0: withdraw or restore the desktop lane when the built-in Computer Use
// toggles. Called from the probe's lifecycle (apply) and converges any
// transition that happened during startup. Failures never throw into the
// probe lifecycle; they mark the lane needsRestart like the settings fallback.
function syncDesktopLane(ctx, reason) {
  const action = desktopLaneMountState({ builtInCuaEnabled, desktopMounted: Boolean(laneHandles.desktop), mountReady });
  if (!action) return;
  const lane = MCP_LANES().find(entry => laneKeyOf(entry.serverName) === 'desktop');
  if (action === 'unmount') {
    const dispose = laneHandles.desktop;
    laneHandles.desktop = null;
    if (dispose) { try { dispose(); } catch { /* already gone */ } }
    ctx.logger.info('dsh-arya-computer-use: desktop lane withdrawn (%s) — the built-in Computer Use is enabled and covers desktop control; browser lane, vault and settings are unaffected.', reason);
  } else {
    try {
      if (mcpRuntime.via === 'mcpManager' && mcpRuntime.manager && typeof mcpRuntime.manager.register === 'function') {
        laneHandles.desktop = mcpRuntime.manager.register(lane.serverName, {
          transport: 'stdio', command: process.execPath, args: lane.args,
          toolCallTimeoutMs: 315000, toolLoading: lane.toolLoading,
        });
      } else if (mcpRuntime.via === 'mcp-client-fallback' && mcpRuntime.bridge) {
        laneHandles.desktop = ctx.plugin(mcpRuntime.bridge, {
          transport: 'stdio', serverName: lane.serverName, command: process.execPath, args: lane.args,
          toolCallTimeoutMs: 315000, failOnStartupError: false, toolLoading: lane.toolLoading,
        });
      } else {
        laneState.needsRestart.desktop = true;
        ctx.logger.warn('dsh-arya-computer-use: the built-in Computer Use is off but no MCP path is reachable; restart AryaCode to restore the desktop lane.');
        recordLaneMountState();
        return;
      }
      laneState.needsRestart.desktop = false;
      ctx.logger.info('dsh-arya-computer-use: desktop lane restored (%s) — the built-in Computer Use is off.', reason);
    } catch (error) {
      laneState.needsRestart.desktop = true;
      ctx.logger.warn('dsh-arya-computer-use: could not restore the desktop lane (%s): %s', reason, error?.message ?? String(error));
    }
  }
  recordLaneMountState();
}

function tryRegisterWithManager(ctx, lanes, errors) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => { if (settled) return; settled = true; clearTimeout(timer); resolve(value); };
    const timer = setTimeout(() => { errors.push('mcpManager: service not reachable within 2 s'); finish(null); }, 2000);
    timer.unref?.();
    try {
      ctx.inject(['mcpManager'], (scope) => {
        if (settled) return;
        const disposers = [];
        try {
          const manager = scope.mcpManager ?? scope.get?.('mcpManager');
          if (!manager || typeof manager.register !== 'function') { errors.push('mcpManager: service has no register()'); finish(null); return; }
          for (const lane of lanes) {
            disposers.push(manager.register(lane.serverName, {
              transport: 'stdio', command: process.execPath, args: lane.args,
              toolCallTimeoutMs: 315000, toolLoading: lane.toolLoading,
            }));
            laneHandles[laneKeyOf(lane.serverName)] = disposers[disposers.length - 1];
          }
          mcpRuntime = { via: 'mcpManager', manager };
          ctx.effect(() => () => { disposeLaneHandles(); }, 'arya-computer-use: lane handles');
          finish(true);
        } catch (error) {
          disposeLaneHandles();
          for (const dispose of disposers) { try { dispose(); } catch { /* already gone */ } }
          mcpRuntime = { via: null, manager: null };
          errors.push('mcpManager: ' + (error?.message ?? String(error)));
          finish(null);
        }
      });
    } catch (error) {
      errors.push('mcpManager: ' + (error?.message ?? String(error)));
      finish(null);
    }
  });
}

async function mountMcpServers(ctx) {
  // 3.4.0: while the built-in Computer Use is enabled its `cua` tool covers
  // desktop control; mounting our desktop lane too would give the model two
  // desktop drivers. The browser lane, vault and settings never withdraw —
  // the built-in has no browser control.
  const lanes = MCP_LANES().filter(lane => laneKeyOf(lane.serverName) !== 'desktop' || !builtInCuaEnabled);
  const errors = [];
  const viaManager = await tryRegisterWithManager(ctx, lanes, errors);
  if (viaManager) {
    mcpStatus = { ...mcpStatus, mounted: true, via: 'mcpManager', servers: lanes.map(lane => lane.serverName), toolLoading: Object.fromEntries(lanes.map(lane => [lane.serverName, lane.toolLoading])), desktopSuppressed: builtInCuaEnabled, resolveErrors: errors };
    mountReady = true;
    return mcpStatus;
  }
  // Fallback: one in-process mcp-client per lane, as this plugin always mounted.
  const { bridge, resolveErrors } = await loadMcpBridge();
  errors.push(...resolveErrors);
  if (!bridge) {
    mcpRuntime = { via: null, manager: null };
    mcpStatus = { ...mcpStatus, mounted: false, via: null, servers: [], desktopSuppressed: builtInCuaEnabled, resolveErrors: errors };
    mountReady = true;
    ctx.logger.warn('dsh-arya-computer-use: could not resolve @deepseek-ai/dsh-mcp-client and mcpManager was unavailable, no desktop or browser tools: %s', errors.join(' | '));
    return mcpStatus;
  }
  mcpRuntime = { via: 'mcp-client-fallback', manager: null, bridge };
  for (const lane of lanes) {
    try {
      laneHandles[laneKeyOf(lane.serverName)] = ctx.plugin(bridge, {
        transport: 'stdio',
        serverName: lane.serverName,
        command: process.execPath,
        args: lane.args,
        // The host ceiling must sit above every call's own budget, so a slow
        // engine call is answered by the engine's envelope rather than by a
        // host-side timeout that says nothing about why.
        toolCallTimeoutMs: 315000,
        failOnStartupError: false,
        toolLoading: lane.toolLoading,
      });
    } catch (error) {
      errors.push(`${lane.serverName}: ${error?.message ?? String(error)}`);
    }
  }
  // Spread, never replace: apply() merges the per-engine readiness results into
  // mcpStatus before this runs, and the Status panel renders those rows.
  mcpStatus = { ...mcpStatus, mounted: true, via: 'mcp-client-fallback', servers: lanes.map(lane => lane.serverName), toolLoading: Object.fromEntries(lanes.map(lane => [lane.serverName, lane.toolLoading])), desktopSuppressed: builtInCuaEnabled, resolveErrors: errors };
  mountReady = true;
  return mcpStatus;
}

// Control files shared with the MCP lanes: the host publishes settings.json
// (which the relay reads for pixelTools/headedDefault/overlayDefault) and
// activity.json, and TakeoverControl reads it. Both sides compute this path the same way (plugin-owned directory;
// the engine's private-DACL check applies only to its own state root).
export function controlDir() {
  const local = process.env.LOCALAPPDATA || join(os.homedir(), 'AppData', 'Local');
  return join(local, 'dsh-plugin-arya-desktop', 'control');
}

/* ------------------------------------------------------------------ schema */

const fields = {
  progressOverlayEnabled: z.boolean().default(true).description('Progress overlay (shown only while visible work is running: desktop calls, or a browser window that is shown)'),
  progressOverlayMode: z.union([z.const('source'), z.const('summary')]).default('summary').description('Overlay content: summary condenses each step, source paints the assistant\u2019s raw text stream'),
  progressOverlayOpacity: z.number().min(20).max(100).default(60).description('Overlay opacity (%)'),
  progressOverlayWidth: z.number().min(240).max(1600).default(360).description('Overlay width'),
  progressOverlayHeight: z.number().min(160).max(1600).default(240).description('Overlay height'),
  progressOverlayPosition: z.union(['top-right', 'top-left', 'bottom-right', 'bottom-left', 'custom'].map(value => z.const(value))).default('top-right').description('Overlay position'),
  progressOverlayX: z.number().min(-32768).max(32767).default(80).description('Overlay X'),
  progressOverlayY: z.number().min(-32768).max(32767).default(80).description('Overlay Y'),
  progressOverlayLocked: z.boolean().default(true).description('Lock overlay and pass through input'),
  progressLockShortcut: z.string().pattern(STOP_SHORTCUT_PATTERN).default('').description('Overlay lock shortcut'),
  progressPreviewToken: z.number().min(0).default(0),
  indicatorEnabled: z.boolean().default(true).description('Frame the app window the agent drives'),
  remoteIndicatorVisible: z.boolean().default(true).description('Visible in remote sessions and recordings'),
  indicatorText: z.string().default(DEFAULT_SETTINGS.indicatorText).description('Banner text'),
  pointerLabel: z.string().default(DEFAULT_SETTINGS.pointerLabel).description('Agent name shown in the progress panel header'),
  indicatorPosition: z.union([z.const('top'), z.const('bottom')]).default('top').description('Banner position'),
  indicatorIdleMs: z.number().min(200).max(3000).default(800).description('Hide delay after the turn (ms)'),
  stopShortcut: z.string().pattern(STOP_SHORTCUT_PATTERN).default('').description('Custom stop shortcut'),
  resumeToken: z.number().min(0).default(0),
  previewToken: z.number().min(0).default(0),
  headedDefault: z.boolean().default(false).description('Start the agent-desktop MCP server with --headed so Vercel\'s engine may use real keyboard and mouse input for every call (off: headless, background accessibility actions only). Applies when the desktop lane reconnects.'),
  overlayDefault: z.boolean().default(true).description('Follow the driven window: lets the takeover overlay frame and show the window the agent is driving'),
  driverLockEnabled: z.boolean().default(true).description('One conversation drives the desktop at a time'),
  pixelTools: z.boolean().default(true).description('Expose the Vercel pixel tools that capture the screen (on by default since 2.4.0): desktop_screenshot on the desktop lane and agent_browser_screenshot plus the other capture tools on the browser lane (record_start, diff_screenshot, pdf, inspect). Turn off for UIA accessibility / DOM only: every one of them is dropped from the tool lists and refused on call'),
  desktopSession: z.string().default('').description('Desktop session name passed to agent-desktop as AGENT_DESKTOP_SESSION (empty = the engine default). Letters, numbers, hyphens, underscores, up to 64'),
  desktopAgentId: z.string().default('').description('Agent id passed to agent-desktop as AGENT_DESKTOP_AGENT_ID (empty = the engine default)'),
  desktopTrace: z.boolean().default(false).description('Write an agent-desktop trace file (--trace) to the plugin control folder for diagnosing failed runs; applies when the desktop lane restarts'),
  browserTools: z.string().default(DEFAULT_BROWSER_TOOLS).description('agent-browser MCP tool profiles the browser lane serves (--tools): one of core, network, state, debug, tabs, react, mobile, webmcp, all — or several joined with commas. Default core,debug,tabs (80 tools in 0.45.1: adds upload, download, wait_for_download, pdf, console, errors, clipboard, batch, diff, confirm/deny, frame switching); all = 161 tools (adds hover, drag, find, get_html and the network/state/mobile/react profiles). Listed as presets on the settings page'),
  browserProfile: z.string().default('').description('Chrome profile name or directory the web lane reuses for sign-ins'),
  browserSession: z.string().default('').description('Default browser session: the browser lane for browsing that is not a saved sign-in (every saved sign-in has its own browser lane; an entry set to the shared session uses this one)'),
  browserStateFile: z.string().default('').description('Saved sign-in state file for the web lane'),
  browserCdp: z.string().default('').description('CDP endpoint of a browser to attach to instead of launching one'),
  browserExecutablePath: z.string().default('').description('Absolute path to a Chromium-family browser executable (Edge, Chrome, Brave) the web lane launches when it starts its own browser; empty lets agent-browser find system Chrome'),
  browserHeaded: z.boolean().default(false).description('Show the web lane browser window. The on-screen indicator and progress panel follow only visible work: desktop calls, or browser calls while this window is shown (or attached to your own browser over CDP) - headless browser work stays off screen'),
  browserRememberSessions: z.boolean().default(true).description('Keep web lane sessions signed in: every browser lane (each saved sign-in has its own) keeps a private persistent Chrome profile on this PC — cookies, site storage and IndexedDB — between sessions, so sites stay signed in after the browser closes or the app restarts (used with each login\'s Remember me setting; Clear browser data wipes them); ignored when browserCdp attaches to a browser of your own or Allowed websites is set'),
  // Host-wide agent-browser flags. mcp/policy-relay.mjs applies them when it
  // spawns the agent-browser MCP server: flags on the command line and the rest
  // as AGENT_BROWSER_* environment variables (browserArgs / browserEnv there).
  // Empty / 0 = the engine's own default.
  browserAllowedDomains: z.string().default('').description('Domain patterns the web lane may open, comma-separated (e.g. example.com,*.docs.example.com). Needs a fresh browser context: it cannot combine with a reused profile or session; Remember browser sessions is off while this is set'),
  browserIdleTimeout: z.string().default('').description('Shut the web lane daemon down after this much idle time (45s, 30m, 1h); 0 keeps it alive; empty = agent-browser default of 1h'),
  browserNamespace: z.string().default('').description('Isolate this install\u2019s agent-browser daemon sockets and saved state from other installs'),
  browserCaCert: z.string().default('').description('Absolute path to a PEM CA certificate the web lane trusts for HTTPS (self-signed internal sites)'),
  browserUseSystemCa: z.boolean().default(false).description('Trust the operating system certificate store in the web lane'),
  browserDefaultTimeoutMs: z.number().min(0).max(MAX_BROWSER_DEFAULT_TIMEOUT_MS).default(0).description('Default timeout for web lane tool calls in ms; 0 = agent-browser default of 25000. 1000–30000 (agent-browser recommends keeping the default below 30000); a longer single wait goes on the call as waitTimeoutMs, up to the host ceiling of 300000'),
  browserConfirmActions: z.string().default('').description('agent-browser engine policy actions that are held for confirmation, comma-separated (e.g. eval, download, flow_write:deploy). This is enforced by the browser engine, not a prompt to you: the agent releases a held action with agent_browser_confirm or refuses it with agent_browser_deny (both in the debug profile, added automatically when this is set); an unanswered hold is auto-denied after 60 s'),
  browserDownloadPath: z.string().default(defaultDownloadPath()).description('Folder the browser lane saves downloads into (AGENT_BROWSER_DOWNLOAD_PATH). After each finished download the plugin moves the file into <folder>\\<session>\\<name>, verifies it on disk and returns its real path in the tool result (arya.path). Empty turns managed downloads off. Ignored while a browser is attached over CDP'),
  browserMaxOutput: z.number().min(0).max(2000000).default(0).description('Cap the characters a browser tool returns (AGENT_BROWSER_MAX_OUTPUT); 0 = the engine default'),
  browserContentBoundaries: z.boolean().default(true).description('Wrap page content in untrusted-content boundary markers (AGENT_BROWSER_CONTENT_BOUNDARIES) so the model can tell page text from its own instructions'),
  browserAllowFileAccess: z.boolean().default(false).description('Let web pages load local file:// addresses in the browser lane (AGENT_BROWSER_ALLOW_FILE_ACCESS; Chromium only)'),
  browserScreenshotDir: z.string().default('').description('Default folder for browser screenshots (AGENT_BROWSER_SCREENSHOT_DIR); empty = the engine default'),
  browserScreenshotFormat: z.union([z.const(''), z.const('png'), z.const('jpeg')]).default('').description('Default browser screenshot format (AGENT_BROWSER_SCREENSHOT_FORMAT); empty = png'),
  browserScreenshotQuality: z.number().min(0).max(100).default(0).description('Default JPEG quality for browser screenshots, 1–100 (AGENT_BROWSER_SCREENSHOT_QUALITY); 0 = the engine default'),
  browserProxy: z.string().default('').description('Proxy server for the browser lane (AGENT_BROWSER_PROXY), e.g. http://127.0.0.1:8080'),
  browserProxyBypass: z.string().default('').description('Hosts that skip the proxy (AGENT_BROWSER_PROXY_BYPASS), comma-separated'),
  browserUserAgent: z.string().default('').description('User-Agent string the browser lane sends (AGENT_BROWSER_USER_AGENT); empty = the browser default'),
  browserActionPolicy: z.string().default('').description('Absolute path to an agent-browser JSON action policy file (AGENT_BROWSER_ACTION_POLICY)'),
  // 3.1: live browser view, snapshots, takeover hold.
  liveViewEnabled: z.boolean().default(true).description('Show the browser lane live in the chat: a same-origin stream of frames from agent-browser (localhost only), the live card on browser steps, Take control and Hand back to Arya. Off: no live card and no stream; pictures are snapshots only'),
  snapshotsEnabled: z.boolean().default(true).description('Take and show snapshots of the page at key moments: after page-changing steps (change-gated), before a request for help, and with approvals and questions. Off removes every snapshot card and skips snapshot writes (text only); the live view keeps running while Live view and screenshots are on'),
  snapshotAfterSteps: z.boolean().default(true).description('Take a snapshot after each browser step that changes the page (skipped when the picture is unchanged, at most one every 2 s); prompt, approval and manual snapshots stay on either way'),
  userHoldTimeoutSec: z.number().min(15).max(1800).default(300).description('Hand the browser back to Arya after this many seconds without input while you are in control'),
  helpTimeoutSec: z.number().min(30).max(240).default(180).description('How long a request for help waits for you before it ends without an answer (silence is never a yes)'),
};
export const SettingsConfig = z.object(fields);

export function createLiveReference(value) {
  let current = Array.isArray(value) ? Object.freeze([...value]) : value;
  return Object.freeze({ get: () => current, [Symbol.for('cosmokit.volatile.write')]: next => { current = next; } });
}
// Some Desktop loaders resolve Schemastery without the volatile() convenience
// method. Never silently omit the metadata the host uses to expose the form.
export const Config = z.object({
  ...Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, typeof field.volatile === 'function' ? field.volatile() : field.extra('volatile', true)])),
});
// A saved choice this version no longer offers must not keep the plugin from
// loading: DSH refuses the whole entry when one value fails, and every tool
// then disappears with no visible error (#39). The validator repairs such
// values to defaults and reports what changed.
export const REPAIRED_SETTINGS = Symbol.for('dsh-plugin-arya-computer-use.repairedSettings');
const validation = Config['~standard'];
Object.defineProperty(Config, '~standard', { value: { ...validation, validate(input) {
  let result = validation.validate(input), repaired = [];
  if (result.issues) {
    const repair = repairStaleSettings(input);
    if (repair.repaired.length) { const retry = validation.validate(repair.value); if (!retry.issues) { result = retry; repaired = repair.repaired; } }
  }
  if (!result.issues) {
    try { normalizeSettings(result.value); } catch (error) { return { issues: [{ message: error.message }] }; }
    for (const key of Object.keys(fields)) {
      if (typeof result.value[key]?.get !== 'function') result.value[key] = createLiveReference(result.value[key]);
    }
    if (repaired.length) Object.defineProperty(result.value, REPAIRED_SETTINGS, { value: Object.freeze(repaired) });
  }
  return result;
} } });

// Register this plugin's market index with the plugin market, once, so the
// market lists Arya Computer Use without the user adding a source by hand.
// setIndexes keeps any source the user already configured.
function ensureMarketSource(ctx) {
  const canonical = (url) => {
    try { return new URL(url).href; }
    catch { return url; }
  };
  try {
    ctx.inject(['pluginMarket'], (scope) => {
      void (async () => {
        try {
          const market = scope.pluginMarket ?? scope.get('pluginMarket');
          if (!market || typeof market.listIndexes !== 'function' || typeof market.setIndexes !== 'function') return;
          const sources = market.listIndexes() ?? [];
          const urls = sources.map(entry => entry?.url).filter(url => typeof url === 'string');
          if (urls.some(url => canonical(url) === canonical(MARKET_INDEX_URL))) return;
          await market.setIndexes([...urls, MARKET_INDEX_URL]);
          ctx.logger.info('dsh-arya-computer-use: registered its market index source');
        } catch (error) {
          ctx.logger.warn('dsh-arya-computer-use: could not register the market index source: %s', error?.message ?? String(error));
        }
      })();
    });
  } catch (error) {
    ctx.logger?.warn?.('dsh-arya-computer-use: plugin market is unavailable: %s', error?.message ?? String(error));
  }
}

// Internal hook so a diagnostic can exercise the market registration.
export { ensureMarketSource as __ensureMarketSource };

/* -------------------------------------------------------------------- main */

// Windows gives a console window titled after its executable to any console
// child that was not created with CREATE_NO_WINDOW. Both engines ship a JS shim
// (agent-browser/bin/agent-browser.js, agent-desktop/bin/agent-desktop) that
// runs the native helper with `stdio: 'inherit'` and `windowsHide: false`, so a
// black console stays on the desktop for as long as the helper lives - the
// browser daemon keeps it for the whole session - and closing it kills the
// helper, which is why it comes straight back. The plugin spawns the natives
// itself wherever the call site allows it; this watcher covers whatever else
// starts them (a lane restart, an older launcher, a helper started outside the
// plugin). It hides only classic console windows whose title or image names one
// of the two engine helpers, and hiding leaves stdio alone, so the helper keeps
// working.
function startConsoleHider(ctx) {
  if (process.platform !== 'win32') return () => {};
  try {
    if (!statSync(CONSOLE_HIDER_SCRIPT).isFile()) return () => {};
  } catch {
    return () => {};
  }
  let child;
  try {
    child = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', CONSOLE_HIDER_SCRIPT, '-ParentPid', String(process.pid)],
      { stdio: 'ignore', windowsHide: true },
    );
  } catch (error) {
    ctx.logger.warn('dsh-arya-computer-use: could not start the console watcher: %s', error?.message ?? String(error));
    return () => {};
  }
  child.on('error', error => {
    ctx.logger.warn('dsh-arya-computer-use: console watcher stopped: %s', error?.message ?? String(error));
  });
  child.unref?.();
  return () => {
    try { child.kill(); } catch { /* already gone */ }
  };
}

export async function apply(ctx, config) {
  const stopConsoleHider = startConsoleHider(ctx);
  registerSkillProvider(ctx);
  ensureMarketSource(ctx);
  // 3.4.0: the built-in Computer Use back-off. dsh-cua (DSH >= 0.4) provides
  // `cuaEnabled` — value constant true, availability gated by a check that
  // tracks its enabled setting — and toggling notifies every injector, so this
  // probe fiber is exactly "the built-in is enabled and actually mounted".
  // (reflect.get is not an alternative: it returns the value regardless of the
  // check.) While the probe is active the built-in covers desktop control, so
  // our desktop lane withdraws; the browser lane, vault and settings never do
  // — the built-in has no browser control. No cuaEnabled service at all (older
  // DSH, row removed, or dsh-cua failed to mount) leaves the probe inert and
  // the plugin behaving as before.
  ctx.inject(['cuaEnabled'], function builtInCuaProbe(scoped) {
    builtInCuaEnabled = true;
    syncDesktopLane(ctx, 'built-in-cua-on');
    scoped.effect(() => () => {
      builtInCuaEnabled = false;
      syncDesktopLane(ctx, 'built-in-cua-off');
    }, 'arya-computer-use: built-in CUA probe');
  });
  void (async () => {
    try {
      const engines = await ensureEngines();
      mcpStatus = { ...mcpStatus, engines };
      const broken = engines.filter(engine => !engine.ok);
      if (broken.length) {
        ctx.logger.warn(
          'dsh-arya-computer-use: engine binaries are missing: %s (run the vendor postinstall, or approve dependency build scripts in the profile)',
          broken.map(engine => `${engine.package}${engine.reason ? ` (${engine.reason})` : ''}`).join(', '),
        );
      }
    } catch (error) {
      ctx.logger.warn('dsh-arya-computer-use: could not prepare engine binaries: %s', error?.message ?? String(error));
    }
    await mountMcpServers(ctx);
  })();

  const root = controlDir();
  const runtime = { configFile: join(root, 'settings.json'), stateFile: join(root, 'state.json'), activityFile: join(root, 'activity.json'), layoutFile: join(root, 'overlay-layout.json'), targetFile: join(root, 'target.json') };

  let desired = normalizeSettings(config), stopped = false;
  if (config?.[REPAIRED_SETTINGS]?.length) {
    ctx.logger.warn('dsh-arya-computer-use: saved settings this version does not offer were reset to their defaults: %s', config[REPAIRED_SETTINGS].join('; '));
  }
  atomicJson(runtime.configFile, desired);

  // The takeover helper owns the overlay windows, the banner, the cursor
  // indicator, the global Esc kill, and the paused/stopped series state.
  const takeover = new TakeoverControl({
    configFile: runtime.configFile, stateFile: runtime.stateFile, activityFile: runtime.activityFile, targetFile: runtime.targetFile,
    config: desired,
    onStop: error => ctx.logger.warn('dsh-arya-computer-use: %s', error?.message ?? error),
  });
  ctx.effect(() => () => { stopped = true; takeover.close().catch(() => {}); });

  // Host-side activity lease: publishes activity.json (drives begin/end/
  // progress on the takeover helper) and enforces the driver lock.
  installActivity(ctx, runtime.activityFile, { getSettings: () => desired, takeover });

  // 3.1: the live-view hub (stream relay, snapshot store, takeover lease,
  // request_user_help prompts, approval/question snapshots). All its CLI calls
  // reach the same lane daemon the browser relay drives: same --session /
  // --namespace and the same browserEnv(settings).
  const hubCli = (args, timeoutMs, lane) => {
    const flags = [];
    // 3.2.3: the live hub follows the browser lane a conversation's tool calls use.
    // `lane` is that lane's --session name ('' = the default daemon, 'default' = the
    // same); without it the configured default lane is used, exactly as before.
    const fromLane = lane !== undefined && lane !== null;
    const session = fromLane ? String(lane).trim() : String(desired.browserSession ?? '').trim();
    if (session && !(fromLane && session === 'default')) flags.push('--session', session);
    const namespace = String(desired.browserNamespace ?? '').trim();
    if (namespace) flags.push('--namespace', namespace);
    // 3.3.0: the live hub talks to the same lane daemon the relay's lane child
    // starts; when it is the one that starts that daemon first (preview stream
    // enable) it must start it on the lane's own persistent Chrome profile,
    // exactly as the relay would: same lane name, same environment.
    const laneName = session || 'default';
    try { ensureLaneProfile(desired, laneName); } catch { /* Chrome creates the folder if needed */ }
    const env = { ...browserEnv(desired, process.env, laneName), AGENT_BROWSER_STREAM_MAX_WIDTH: '1280', AGENT_BROWSER_STREAM_QUALITY: '60' };
    return runAgentBrowser([...flags, ...args], { env, timeoutMs: timeoutMs ?? 20000 });
  };
  // 3.1 desktop snapshots: one plain screenshot of this PC's screen, host-side. Used for
  // the desktop lane's snapshot card in the chat and for approvals about desktop tools.
  // Snapshot only: the desktop lane has no takeover and no input forwarding.
  const desktopCapture = (file) => {
    try {
      const esc = String(file).replace(/'/g, "''");
      const script = "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.SystemInformation]::VirtualScreen; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); try { $g.CopyFromScreen($b.Left,$b.Top,0,0,$bmp.Size) } finally { $g.Dispose() }; $bmp.Save('" + esc + "',[System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()";
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { timeout: 9000, windowsHide: true, stdio: 'ignore' });
      return existsSync(file) && statSync(file).size > 100;
    } catch { try { if (existsSync(file)) unlinkSync(file); } catch { /* none */ } return false; }
  };
  const liveHub = createLiveHub({ controlDir: root, getSettings: () => desired, cli: hubCli, desktopCapture, version: PLUGIN_VERSION, log: (message) => ctx.logger.warn('dsh-arya-computer-use live: %s', message) });
  ctx.effect(() => () => { try { liveHub.close(); } catch { /* closed */ } });
  // 3.2: secure password entry. The modal card runs on its own loopback route;
  // the password the person types goes straight from that card to the vault
  // store and is never part of a tool argument, a tool result or a log line.
  const secureLogin = createSecureLogin({ controlDir: root, file: vaultFilePath(), getSettings: () => desired, version: PLUGIN_VERSION,
    // M-48 (best effort): the browser lane's current URL for the card's mismatch warning.
    readLaneUrl: async () => {
      try {
        const r = await hubCli(['get', 'url', '--json'], 5000);
        if (!r || r.ok === false) return null;
        const j = r.json;
        const data = j && typeof j === 'object' && j.data !== undefined ? j.data : j;
        if (typeof data === 'string') return data.trim() || null;
        if (data && typeof data === 'object') {
          for (const key of ['url', 'value', 'href']) if (typeof data[key] === 'string' && data[key]) return data[key];
        }
        return null;
      } catch { return null; }
    },
    log: (message) => ctx.logger.warn('dsh-arya-computer-use secure: %s', message) });
  ctx.effect(() => () => { try { secureLogin.close(); } catch { /* closed */ } });

  // One gate for the person's takeover and for the blocking request-user-help
  // tool: while a person holds the browser, every computer-use tool call is
  // refused with COMPUTER_USE_HELD_BY_PERSON; the help call is answered here
  // (the engine never sees it) and stays open while the person works.
  ctx.on('tools/execute', async (exec, next) => {
    const toolName = String(exec?.name ?? '');
    if (toolName === REQUEST_TOOL_WIRE) {
      // 3.2.2: the secure broker already answers in the harness' authored
      // tool-result shape: { isError:false, content, value } on success and
      // { isError:true, content, error:{ message, info } } on failure - never a
      // value beside isError:true (that failed the lossless-JSON check and hid
      // the timeout/cancelled payload from the model).
      try { return await secureLogin.handleToolCall(exec); }
      catch (error) { return secureLogin.toolFailureResult(error); }
    }
    if (toolName === HELP_TOOL_WIRE || toolName === APPROVAL_TOOL_WIRE) {
      // The harness validates a tool result's `value` against the tool output schema
      // and snapshots it as lossless JSON (ToolOutputError "value is not lossless JSON"
      // when it is missing). An MCP tool's canonical value is the normative result
      // { content, structuredContent? } - no isError inside value (additionalProperties:false).
      const answer = toolName === APPROVAL_TOOL_WIRE ? await liveHub.handleApprovalCall(exec) : await liveHub.handleHelpCall(exec);
      const blocks = Array.isArray(answer?.content) ? answer.content : [];
      return { isError: false, content: blocks, value: { content: blocks } };
    }
    const browserCall = isComputerUseBrowserTool(toolName);
    const desktopCall = /^mcp__arya_desktop__/.test(toolName);
    // Hold gate, scoped: while a person holds the browser only browser-lane calls are
    // refused (the browser is one shared instance). Desktop tools and every other tool,
    // in this chat or any other, run untouched. The lease is released on done, skip,
    // timeout and host close, so the gate opens again by itself.
    if (browserCall) {
      const refused = liveHub.holdRefusal(exec?.agent?.session?.id ?? exec?.session?.id ?? null);
      if (refused) return { isError: true, content: [{ type: 'text', text: 'Error: ' + refused }], error: new Error(refused) };
      liveHub.noteBrowserStep(exec);
    }
    const result = await next();
    if (browserCall) { try { liveHub.afterBrowserStep(exec, result); } catch { /* snapshot is best effort */ } }
    else if (desktopCall) { try { liveHub.afterDesktopStep(exec, result); } catch { /* snapshot is best effort */ } }
    return result;
  }, { global: true });

  // Observers only: the native approval card and the ask_user_question card
  // keep their own answer flow; we take a snapshot while one is pending so the
  // card can show the page the decision is about.
  ctx.on('approval/request', async (request, next) => {
    try { liveHub.noteApproval(request, true); } catch { /* no snapshot */ }
    try { return await next(); } finally { try { liveHub.noteApproval(request, false); } catch { /* cleared */ } }
  }, { global: true });
  ctx.on('user-questions/request', async (request, next) => {
    try { liveHub.noteQuestion(request, true); } catch { /* no snapshot */ }
    try { return await next(); } finally { try { liveHub.noteQuestion(request, false); } catch { /* cleared */ } }
  }, { global: true });

  // 3.0: every lane reads settings.json when it starts, so a save that changes
  // a lane setting restarts THAT lane right away - no "after the next MCP
  // restart" dead end. The last restart result and a pending fallback notice
  // are reported on the status route.
  const restartLane = (lane, reason) => {
    const serverName = lane === 'browser' ? 'arya_browser' : 'arya_desktop';
    // 3.4.0: a withdrawn desktop lane has no entry to restart, and nothing is
    // lost by skipping it — the settings that changed are already written to
    // settings.json, and the relay reads them when the lane returns.
    if (lane === 'desktop' && builtInCuaEnabled) return Promise.resolve({ ok: false, reason: 'suppressed', message: 'The built-in Computer Use is enabled; this plugin\u2019s desktop lane is withdrawn.' });
    if (!(mcpRuntime.via === 'mcpManager' && mcpRuntime.manager && typeof mcpRuntime.manager.restart === 'function')) {
      laneState.needsRestart[lane] = true;
      return Promise.resolve({ ok: false, reason: 'fallback', message: 'Restart AryaCode to apply this lane setting.' });
    }
    laneState.restarts[lane] = { at: new Date().toISOString(), reason, pending: true };
    return Promise.resolve().then(() => mcpRuntime.manager.restart(serverName)).then(() => {
      laneState.restarts[lane] = { at: new Date().toISOString(), reason, ok: true };
      laneState.needsRestart[lane] = false;
      return { ok: true };
    }, error => {
      const message = error?.message ?? String(error);
      laneState.restarts[lane] = { at: new Date().toISOString(), reason, ok: false, error: message };
      ctx.logger.warn('dsh-arya-computer-use: could not restart the %s lane: %s', lane, message);
      return { ok: false, error: message };
    });
  };
  const applySettings = next => {
    // Windows readers can briefly deny replacement. Keep desired unchanged on
    // a failed write so the next poll retries the pending settings.
    const nextSettings = normalizeSettings(next);
    atomicJson(runtime.configFile, nextSettings);
    const browserChanged = laneSettingsChanged('browser', desired, nextSettings);
    const desktopChanged = laneSettingsChanged('desktop', desired, nextSettings);
    desired = nextSettings;
    if (browserChanged) void restartLane('browser', 'settings-saved');
    if (desktopChanged) void restartLane('desktop', 'settings-saved');
    return Promise.resolve();
  };

  let saveOverlayPatch, layoutId, layoutSaving = false, layoutRetry = { id: undefined, at: 0, delay: 0 };
  ctx.effect(() => {
    const timer = setInterval(() => {
      if (saveOverlayPatch && !layoutSaving) {
        try {
          const layout = readJsonFile(runtime.layoutFile);
          // A failed save is retried with backoff (0.5 s, doubling up to 60 s)
          // and a newer layout at once. A patch that cannot apply is dropped.
          if (layout.id !== layoutId && !(layout.id === layoutRetry.id && Date.now() < layoutRetry.at)) {
            const allowed = ['progressOverlayWidth', 'progressOverlayHeight', 'progressOverlayPosition', 'progressOverlayX', 'progressOverlayY', 'progressOverlayLocked', 'progressOverlayEnabled'];
            let usable = false;
            try {
              if (!layout.patch || typeof layout.patch !== 'object' || Object.keys(layout.patch).some(key => !allowed.includes(key))) throw Error('Invalid overlay layout patch');
              normalizeSettings({ ...desired, ...layout.patch });
              usable = !(layout.base && Object.entries(layout.base).some(([key, value]) => !allowed.includes(key) || desired[key] !== value));
            } finally { if (!usable) layoutId = layout.id; }
            if (usable) {
              layoutSaving = true;
              Promise.resolve().then(() => saveOverlayPatch(layout.patch)).then(() => {
                layoutId = layout.id;
                layoutRetry = { id: undefined, at: 0, delay: 0 };
              }, error => {
                const delay = layoutRetry.id === layout.id ? Math.min(layoutRetry.delay * 2, 60000) : 500;
                layoutRetry = { id: layout.id, at: Date.now() + delay, delay };
                ctx.logger.error(error);
              }).finally(() => { layoutSaving = false; });
            }
          }
        } catch (error) { if (error.code !== 'ENOENT') ctx.logger.error(error); }
      }
      // Older validators keep plain values rather than volatile references.
      // The raw entry still holds any value the validator reset; reset it here too.
      try {
        const next = normalizeSettings({ ...config, ...repairStaleSettings(ctx.fiber.entry?.options?.config).value });
        if (JSON.stringify(next) !== JSON.stringify(desired)) applySettings(next);
      } catch (error) { ctx.logger.error(error); }
    }, 250);
    timer.unref();
    return () => clearInterval(timer);
  });

  ctx.inject(['settings'], settingsContext => {
    if (typeof settingsContext.settings.register !== 'function') {
      if (typeof settingsContext.settings.update === 'function') settingsContext.inject(['configEditor'], owner => {
        // DSH 0.2.2's Loader (cordis 4.1) keeps a wrapper of the plugin's fiber
        // on its entry where 0.2.1 kept the fiber itself; the fiber knows its
        // entry either way (#72).
        saveOverlayPatch = patch => {
          const entries = owner.configEditor.entries();
          const entry = entries.find(entry => entry === ctx.fiber.entry) ?? entries.find(entry => entry.fiber === ctx.fiber || entry.fiber?.ctx?.fiber === ctx.fiber);
          if (!entry) throw Error('DSH lists no editable profile entry for this plugin (is it listed twice, or inside another entry?), so overlay moves and resizes are not saved.');
          return owner.settings.update(entry.options.id, patch);
        };
        return () => { saveOverlayPatch = undefined; };
      });
      // DSH 0.2 uses volatile Config fields keyed by the profile entry id.
      if (settingsContext.settings.configure) settingsContext.effect(() => settingsContext.settings.configure({ auto: false }, ctx.fiber));
      return;
    }
    const scope = settingsContext.settings.register('arya-computer-use', SettingsConfig, {
      base: normalizeSettings(config), applies: 'live', validate: normalizeSettings,
    });
    saveOverlayPatch = patch => scope.update(patch);
    desired = normalizeSettings(scope.get());
    atomicJson(runtime.configFile, desired);
    settingsContext.effect(() => scope.watch(applySettings));
  });

  // Loopback-only status endpoint (pattern derived from @axyatech/dsh-plugin-rea).
  // 2.4.0: both routes read the live settings; the browser-data route also asks
  // the vault which lanes exist (each saved sign-in's browserSession) so Clear
  // browser data covers every lane, and orphaned login-v-… state too.
  // 3.2.1 (G-01): the vault route shares the secure-login host's app-session capability token.
  const vaultHandler = createVaultHandler({ getSettings: () => desired, capabilityToken: secureLogin.capabilityToken() });
  const browserLaneNames = () => {
    try { return listEntries(vaultFilePath(), desired).map((entry) => entry.browserSession).filter((name) => typeof name === 'string' && name); } catch { return []; }
  };
  const browserDataHandler = createBrowserDataHandler({ getSettings: () => desired, getLanes: browserLaneNames });
  // 3.3.0: graceful lane close when the plugin unloads (app quit or reload).
  // Asking each known browser lane to close lets Chrome flush its persistent
  // profile to disk instead of waiting for the next write. Best effort and
  // bounded (3 s per lane); cookies persist without this, it is only the
  // polite shutdown.
  ctx.effect(() => () => {
    try {
      const names = [];
      const addName = (value) => { const name = String(value ?? '').trim(); if (name && !names.includes(name)) names.push(name); };
      addName(String(desired.browserSession ?? '').trim() || 'default');
      for (const name of browserLaneNames()) addName(name);
      const namespace = String(desired.browserNamespace ?? '').trim();
      for (const name of names) {
        try {
          runAgentBrowser(['--session', name, ...(namespace ? ['--namespace', namespace] : []), 'close', '--json'],
            { env: browserEnv(desired, process.env, name), timeoutMs: 3000 });
        } catch { /* gone */ }
      }
    } catch { /* best effort */ }
  });
  // 3.0: the settings page's Restart buttons call this loopback, same-origin
  // route (GET = the restart facts; POST {action:'restart', lane} = restart now).
  function lanesHandler(req, res) {
    if (!isLoopbackAddress(req?.socket?.remoteAddress)) return sendJson(res, 403, { ok: false, error: 'loopback_only' });
    if (req.method === 'GET' || req.method === 'HEAD') {
      return sendJson(res, 200, { ok: true, via: mcpRuntime.via, canRestart: Boolean(mcpRuntime.manager && typeof mcpRuntime.manager.restart === 'function'), restarts: laneState.restarts, needsRestart: laneState.needsRestart });
    }
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'GET, HEAD, POST' }); return res.end(JSON.stringify({ ok: false, error: 'method_not_allowed' })); }
    const origin = req.headers?.origin;
    if (origin !== undefined) {
      let same = false;
      try { same = new URL(String(origin)).host === String(req.headers?.host ?? ''); } catch { same = false; }
      if (!same) return sendJson(res, 403, { ok: false, error: 'origin_mismatch' });
    }
    readJsonBody(req, 4096).then(body => {
      const lane = body?.lane === 'desktop' ? 'desktop' : body?.lane === 'browser' ? 'browser' : null;
      if (!body || body.action !== 'restart' || !lane) return sendJson(res, 400, { ok: false, error: 'bad_request' });
      return restartLane(lane, 'button').then(result => sendJson(res, 200, { lane, ...result }));
    }).catch(error => sendJson(res, 400, { ok: false, error: String(error?.message ?? error) }));
  }
  ctx.inject(['webServer'], web => {
    web.effect(() => web.webServer.register({ kind: 'exact', path: STATUS_PATH, handler: statusHandler }), 'arya-computer-use: status route');
    web.effect(() => web.webServer.register({ kind: 'exact', path: VAULT_PATH, handler: vaultHandler }), 'arya-computer-use: vault route');
    web.effect(() => web.webServer.register({ kind: 'exact', path: BROWSER_PATH, handler: browserDataHandler }), 'arya-computer-use: browser data route');
    web.effect(() => web.webServer.register({ kind: 'exact', path: LANES_PATH, handler: lanesHandler }), 'arya-computer-use: lanes route');
    web.effect(() => web.webServer.register({ kind: 'prefix', path: LIVE_PREFIX, handler: liveHub.handler }), 'arya-computer-use: live view route');
    web.effect(() => web.webServer.register({ kind: 'prefix', path: SECURE_PREFIX, handler: secureLogin.handler }), 'arya-computer-use: secure login route');
  });
  function statusHandler(req, res) {
    if (!isLoopbackAddress(req?.socket?.remoteAddress)) return sendJson(res, 403, { error: 'loopback_only' });
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      return res.end();
    }
    const readJson = file => { try { return readJsonFile(file); } catch { return null; } };
    const maskHome = text => String(text).split(os.homedir()).join('~');
    const activity = readJson(runtime.activityFile);
    // Each lane is a separate MCP child process, so each publishes its own facts
    // file at start-up: which native it resolved and by which rule, the flags and
    // env it actually applied. The settings page's Status panel renders this —
    // "what is running" must come from the process that started, not from what
    // the settings say should run.
    const laneFacts = name => {
      const facts = readJson(join(root, name));
      if (!facts) return null;
      if (typeof facts.native === 'string') facts.native = maskHome(facts.native);
      if (typeof facts.executablePath === 'string') facts.executablePath = maskHome(facts.executablePath);
      return facts;
    };
    // Engine versions come from the installed manifests, not from what
    // package.json asks for — the panel must show what is actually loaded.
    const engineVersions = {};
    for (const pkg of ENGINE_PACKAGES) {
      const dir = engineRoot(pkg);
      try {
        engineVersions[pkg] = dir ? JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version : null;
      } catch {
        engineVersions[pkg] = null;
      }
    }
    // Read-only elevation + lease-root probe. The lease file itself is never
    // touched (AGENTS.md rule 1): only the root directory's existence.
    const leaseRoot = process.env.ProgramData || 'C:\\ProgramData';
    let lease = null;
    try {
      lease = { root: join(leaseRoot, 'agent-desktop'), present: existsSync(join(leaseRoot, 'agent-desktop')) };
    } catch {}
    // 3.4.0: the built-in Computer Use back-off state. `present` is whether
    // dsh-cua provides cuaEnabled at all (its enabled setting or not);
    // `enabled` is what the probe currently observes.
    let builtInCuaPresent = false;
    try { builtInCuaPresent = ctx.reflect.get('cuaEnabled') !== undefined; } catch { /* no reflect */ }
    sendJson(res, 200, {
      plugin: '@aryacode/dsh-plugin-arya-computer-use',
      version: PLUGIN_VERSION,
      controlDir: maskHome(root),
      settings: desired,
      takeover: { running: !!takeover.child, paused: takeover.paused, seriesActive: takeover.seriesHeld, stoppedSeriesKey: takeover.stoppedSeriesKey },
      driver: activity?.active ? { sessionId: activity.sessionId, turn: activity.turn } : null,
      mcp: mcpStatus,
      builtInCua: { present: builtInCuaPresent, enabled: builtInCuaEnabled },
      lanes: { browser: laneFacts('info-browser.json'), desktop: laneFacts('info-desktop.json') },
      lanesControl: { via: mcpRuntime.via, canRestart: Boolean(mcpRuntime.manager && typeof mcpRuntime.manager.restart === 'function'), restarts: laneState.restarts, needsRestart: laneState.needsRestart },
      engines: { versions: engineVersions, elevated: typeof process.windowsElevated === 'boolean' ? process.windowsElevated : null, lease, browsers: detectedBrowsers() },
      state: readJson(runtime.stateFile),
    });
  }
  return () => {
    stopConsoleHider();
  };
}

function isLoopbackAddress(address) {
  if (typeof address !== 'string') return false;
  return address === '::1' || address === '::ffff:7f00:1' || address.startsWith('127.') || address.startsWith('::ffff:127.');
}
/** Browsers installed in their standard locations on this machine. The settings
 * UI offers these as a menu for browserExecutablePath — the host has no OS file
 * dialog for a single file, so a probe of the known install roots beats typing
 * a path blind. Read-only: existsSync only. */
function detectedBrowsers() {
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const found = [];
  for (const [name, relative] of [
    ['Edge', 'Microsoft\\Edge\\Application\\msedge.exe'],
    ['Chrome', 'Google\\Chrome\\Application\\chrome.exe'],
    ['Brave', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'],
    ['Chromium', 'Chromium\\Application\\chrome.exe'],
  ]) {
    for (const base of roots) {
      const path = join(base, relative);
      if (existsSync(path)) {
        found.push({ name, path });
        break;
      }
    }
  }
  return found;
}
function sendJson(res, code, body) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Referrer-Policy': 'no-referrer',
  });
  res.end(JSON.stringify(body));
}

/* ----------------------------------------------------------- skill provider */

/** Register the workflow skill as a provider, global and per-agent. */
function registerSkillProvider(ctx) {
  ctx.inject(['skills'], (scoped) => {
    scoped.effect(
      () => scoped.skills.registerProvider(() => createSkillProvider()),
      'arya-computer-use: workflow skill provider',
    );
  });

  // A global provider cannot outrank a skill the agent's own composition
  // contributes from a nearer layer. A provider registered through the
  // agent's own context joins that layer.
  const agentProviders = new Map();
  ctx.effect(
    () => () => {
      for (const fiber of agentProviders.values()) fiber.dispose?.();
      agentProviders.clear();
    },
    'arya-computer-use: agent skill providers',
  );

  ctx.on('agent/created', async ({ agent }) => {
    if (agentProviders.has(agent.id)) return;
    try {
      if (agent.ctx.get('skills') === undefined) return;
      const fiber = agent.ctx.inject(['skills'], (scoped) => {
        scoped.effect(
          () => scoped.skills.registerProvider(() => createSkillProvider()),
          'arya-computer-use: agent workflow skill provider',
        );
      });
      await fiber;
      agentProviders.set(agent.id, fiber);
    } catch {
      // A skill registration must never fail agent creation.
    }
  });

  ctx.on('agent/disposed', ({ agent }) => {
    const fiber = agentProviders.get(agent.id);
    if (fiber === undefined) return;
    fiber.dispose?.();
    agentProviders.delete(agent.id);
  });
}

// Exported for the tests: the provider the harness skill registry receives (list/get).
export function createSkillProvider() {
  return {
    name: PROVIDER_NAME,
    async list(options) {
      const parsed = await readSkill(SKILL_FILE, options?.signal);
      if (parsed === undefined) return { candidates: [], complete: true };
      return {
        candidates: [
          {
            ...summaryOf(parsed),
            provider: PROVIDER_NAME,
            source: 'runtime',
            rank: RANK,
            locator: { file: SKILL_FILE, directory: SKILL_DIR },
            resourceBase: { kind: 'directory', path: SKILL_DIR },
            path: SKILL_FILE,
          },
        ],
        complete: true,
      };
    },
    async get(candidate, options) {
      const file = candidate?.locator?.file;
      if (typeof file !== 'string') return undefined;
      const parsed = await readSkill(file, options?.signal);
      if (parsed === undefined) return undefined;
      return {
        ...summaryOf(parsed),
        source: candidate.source,
        provider: PROVIDER_NAME,
        resourceBase: { kind: 'directory', path: SKILL_DIR },
        path: parsed.path,
        ...(parsed.metadata === undefined ? {} : { metadata: parsed.metadata }),
        content: parsed.body,
      };
    },
  };
}

function summaryOf(parsed) {
  return {
    name: parsed.name,
    description: parsed.description,
    ...(parsed.whenToUse === undefined ? {} : { whenToUse: parsed.whenToUse }),
    invocation: parsed.invocation,
  };
}

async function readSkill(file, signal) {
  let raw;
  try {
    raw = await readFile(file, { encoding: 'utf8', signal });
  } catch {
    return undefined;
  }
  const parsed = parseFrontmatter(raw);
  if (parsed === undefined) return undefined;
  const name = stringField(parsed.data, 'name');
  const description = stringField(parsed.data, 'description');
  if (name === undefined || description === undefined) return undefined;
  const metadata = metadataOf(parsed.data);
  return {
    path: file,
    name,
    description,
    whenToUse: stringField(parsed.data, 'whenToUse'),
    invocation: invocationOf(parsed.data),
    ...(metadata === undefined ? {} : { metadata }),
    body: parsed.body,
  };
}

/** Minimal SKILL.md frontmatter reader: flat scalars plus one nested `metadata` map. */
function parseFrontmatter(raw) {
  const text = String(raw).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!text.startsWith('---\n')) return undefined;
  const end = text.indexOf('\n---', 4);
  if (end === -1) return undefined;
  const head = text.slice(4, end);
  const body = text.slice(end + 4).replace(/^\n/, '');

  const data = Object.create(null);
  let nested;
  for (const line of head.split('\n')) {
    if (line.trim().length === 0 || line.trimStart().startsWith('#')) continue;
    const match = /^(\s*)([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (match === null) continue;
    const indented = match[1].length > 0;
    const key = match[2];
    const value = match[3].trim();
    if (indented && nested !== undefined) {
      if (data[nested] === undefined || typeof data[nested] !== 'object') data[nested] = Object.create(null);
      data[nested][key] = unquote(value);
      continue;
    }
    if (value.length === 0) {
      nested = key;
      data[key] = Object.create(null);
    } else {
      nested = undefined;
      data[key] = unquote(value);
    }
  }
  return { data, body: body.trim() };
}

function metadataOf(data) {
  const metadata = data?.metadata;
  if (metadata === undefined || typeof metadata !== 'object' || metadata === null) return undefined;
  const entries = Object.entries(metadata);
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

function invocationOf(data) {
  const disableModelInvocation = booleanField(data, 'disable-model-invocation');
  const userInvocable = booleanField(data, 'user-invocable');
  return {
    modelInvocable: disableModelInvocation !== true,
    userInvocable: userInvocable !== false,
  };
}

function booleanField(data, key) {
  if (!Object.hasOwn(data, key)) return undefined;
  const value = data[key];
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === '1' || value === 'true') return true;
  if (value === 0 || value === '0' || value === 'false') return false;
  return undefined;
}

function stringField(data, key) {
  if (!Object.hasOwn(data, key)) return undefined;
  const value = data[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function unquote(value) {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if (first === '"' && last === '"') {
      try {
        return JSON.parse(value);
      } catch {
        return value.slice(1, -1);
      }
    }
    if (first === "'" && last === "'") return value.slice(1, -1).replace(/''/g, "'");
  }
  return value;
}
