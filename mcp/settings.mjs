// Settings for dsh-arya-computer-use. Derived from dsh-computer-use-win (MIT),
// trimmed to the takeover/indicator fields this plugin uses, plus behavior
// switches for the lanes (headedDefault, overlayDefault, driverLockEnabled,
// pixelTools) and the browser-lane knobs (3.0: downloads, output limits,
// screenshot defaults, proxy, desktop session identity).

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// The harness kills an MCP tool call at this ceiling (index.js registers both
// lanes with toolCallTimeoutMs 315000). No wait the relay forwards may be
// longer than that, or the host cuts the call with an answer that says nothing
// about why; the relay clamps per-call waits to MAX_RELAY_WAIT_MS, leaving the
// engine a moment to answer first.
export const HARNESS_TOOL_TIMEOUT_MS = 315000;
export const MAX_RELAY_WAIT_MS = 300000;

// agent-browser 0.45.1 recommends a default call timeout below 30 s so its own
// daemon IPC answers before it gives up; longer single waits belong on the call
// (waitTimeoutMs), which the relay allows up to MAX_RELAY_WAIT_MS.
export const MAX_BROWSER_DEFAULT_TIMEOUT_MS = 30000;

// Where the browser lane saves every download by default: a folder of its own
// inside the person's Downloads, never their Downloads folder itself. The
// relay hands this to agent-browser as AGENT_BROWSER_DOWNLOAD_PATH and then
// moves each finished file into <folder>\<session>\.
export function defaultDownloadPath() {
  return join(homedir(), 'Downloads', 'Arya Computer Use');
}

// The one JSON reader for every control-file read in this package (settings,
// takeover state, activity, target, layout). The control files are documented as
// hand-editable, and Windows editors — Notepad included — write a UTF-8 BOM by
// default, which JSON.parse rejects. Strip the BOM, keep the throw for genuinely
// broken JSON so callers still report it.
export function readJsonFile(file) {
  const raw = readFileSync(file, 'utf8');
  return JSON.parse(raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw);
}

// 3.0: the everyday browser surface. Measured on agent-browser 0.45.1 (MCP
// tools/list): core 36, debug 40 (adds upload, download, wait_for_download,
// pdf, console, errors, clipboard_*, batch, diff_*, confirm/deny, record,
// trace, profiler, inspect, a11y ...), tabs 14 (core already carries most of
// them; the tabs profile adds tab_keep, window_new, frame_switch, frame_main),
// so core,debug,tabs is 80 tools. `all` is 161 (every tool, including the
// all-only ones: hover, focus, drag, dblclick, find, get_html/value/attr/
// count/box/styles, is_*, scroll_into_view, wait_for_url/function...).
export const DEFAULT_BROWSER_TOOLS = 'core,debug,tabs';
export const BROWSER_TOOL_PROFILE_COUNTS = Object.freeze({ core: 36, network: 9, state: 27, debug: 40, tabs: 14, react: 8, mobile: 15, webmcp: 4, all: 161 });
export const BROWSER_COMBINED_COUNTS = Object.freeze({ 'core,debug': 76, 'core,debug,tabs': 80 });

export const DEFAULT_SETTINGS = Object.freeze({
  // 'source' paints the assistant's raw text stream on the user's desktop. The
  // default is the condensed lane; 'source' stays available for anyone who wants
  // the verbatim panel.
  progressOverlayEnabled: true, progressOverlayMode: 'summary',
  progressOverlayOpacity: 60, progressOverlayWidth: 360, progressOverlayHeight: 240, progressOverlayPosition: 'top-right', progressOverlayX: 80, progressOverlayY: 80, progressOverlayLocked: true, progressLockShortcut: '', progressPreviewToken: 0,
  indicatorEnabled: true, remoteIndicatorVisible: true, indicatorText: 'Arya is controlling your computer', pointerLabel: 'Arya',
  indicatorPosition: 'top', indicatorIdleMs: 800, stopShortcut: '',
  resumeToken: 0, previewToken: 0,
  // Desktop lane: headedDefault becomes --headed on the agent-desktop MCP
  // server (server-wide, set at start); pixelTools exposes the Vercel screen
  // capture tools (on since 2.4.0; turning it off is the person's opt-out and
  // also drops the browser lane's other capture tools).
  headedDefault: false, overlayDefault: true, driverLockEnabled: true, pixelTools: true,
  // 3.0 desktop identity: passed as AGENT_DESKTOP_SESSION / AGENT_DESKTOP_AGENT_ID
  // (empty = the engine's own defaults); desktopTrace adds --trace <file>.
  desktopSession: '', desktopAgentId: '', desktopTrace: false,
  // Browser lane: agent-browser MCP server flags (mcp/policy-relay.mjs).
  browserTools: DEFAULT_BROWSER_TOOLS, browserProfile: '', browserSession: '', browserStateFile: '', browserCdp: '', browserHeaded: false, browserRememberSessions: true,
  browserExecutablePath: '',
  browserAllowedDomains: '', browserIdleTimeout: '', browserNamespace: '', browserCaCert: '',
  browserUseSystemCa: false, browserDefaultTimeoutMs: 0, browserConfirmActions: '',
  // 3.0 downloads: plugin-owned folder the browser lane saves into; empty = off.
  browserDownloadPath: defaultDownloadPath(),
  // 3.0 high-value upstream browser knobs (each maps to one AGENT_BROWSER_* variable).
  browserMaxOutput: 0, browserContentBoundaries: true, browserAllowFileAccess: false,
  browserScreenshotDir: '', browserScreenshotFormat: '', browserScreenshotQuality: 0,
  browserProxy: '', browserProxyBypass: '', browserUserAgent: '', browserActionPolicy: '',
  // 3.1: in-chat live view, snapshots and user takeover (mcp/live-hub.mjs).
  liveViewEnabled: true, snapshotsEnabled: true, snapshotAfterSteps: true, userHoldTimeoutSec: 300, helpTimeoutSec: 180,
});

// Which settings are baked into a lane's process at start, so a save that
// changes one of them needs that lane restarted to take effect. pixelTools is
// not here: the relay reads it on every tools/list and tools/call.
export const BROWSER_LANE_KEYS = Object.freeze([
  'browserTools', 'browserProfile', 'browserSession', 'browserStateFile', 'browserCdp', 'browserHeaded',
  'browserExecutablePath', 'browserAllowedDomains', 'browserIdleTimeout', 'browserNamespace', 'browserCaCert',
  'browserUseSystemCa', 'browserDefaultTimeoutMs', 'browserConfirmActions', 'browserDownloadPath',
  'browserMaxOutput', 'browserContentBoundaries', 'browserAllowFileAccess', 'browserScreenshotDir',
  'browserScreenshotFormat', 'browserScreenshotQuality', 'browserProxy', 'browserProxyBypass', 'browserUserAgent',
  'browserActionPolicy',
]);
export const DESKTOP_LANE_KEYS = Object.freeze(['headedDefault', 'desktopSession', 'desktopAgentId', 'desktopTrace']);
export function laneSettingsChanged(lane, previous, next) {
  const keys = lane === 'browser' ? BROWSER_LANE_KEYS : DESKTOP_LANE_KEYS;
  const a = previous ?? {}, b = next ?? {};
  return keys.some((key) => JSON.stringify(a[key]) !== JSON.stringify(b[key]));
}

export const STOP_SHORTCUT_PATTERN = /^(?:(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:Win\+)?(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Enter|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right|Pause|CapsLock|NumLock|ScrollLock))?$/;

export function normalizeStopShortcut(value) {
  if (typeof value !== 'string') throw new Error('stopShortcut must be a string');
  if (!value) return '';
  const parts = value.split('+'), key = parts.pop();
  const modifiers = ['Ctrl', 'Alt', 'Shift', 'Win'];
  if (parts.some(part => !modifiers.includes(part)) || new Set(parts).size !== parts.length ||
      !/^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Enter|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right|Pause|CapsLock|NumLock|ScrollLock)$/.test(key)) {
    throw new Error('stopShortcut must be a supported key with optional Ctrl, Alt, Shift, Win modifiers; Esc is always reserved');
  }
  return [...modifiers.filter(part => parts.includes(part)), key].join('+');
}

// Settings 1.1.0 and earlier offered fields that 2.0.0 no longer has (the
// desktop adapter is gone, so its preset, schema trimming, screenshot folder
// and call ceilings went with it). A saved config that still carries them must
// not keep the plugin from loading — they are dropped like any other stale
// choice, and reported.
// 2.3.0: the ghost cursor is gone (the agent's synthetic arrow could not follow
// the actions of the default lane), so a saved `cursorIndicatorEnabled` is a
// retired key like the 2.0.0 ones and is dropped with a report.
export const LEGACY_SETTINGS_KEYS = Object.freeze(['toolPreset', 'browserToolFlags', 'screenshotDir', 'engineCallTimeoutMs', 'leaseRetryBaseMs', 'cursorIndicatorEnabled']);

// A saved value this version does not offer (chosen in another version, or
// edited by hand) must not keep the plugin from loading: DSH refuses the whole
// entry when one value fails, and every tool then disappears with no visible
// error (#39). Such choices fall back to their defaults; each change is
// returned so it can be reported. Values typed on the settings page (shortcut,
// text, numbers) stay strict, so a mistyped one is still refused when saved.
const SETTING_CHOICES = { indicatorPosition: ['top', 'bottom'] };
const SETTING_SWITCHES = ['progressOverlayEnabled', 'indicatorEnabled', 'remoteIndicatorVisible', 'progressOverlayLocked', 'headedDefault', 'overlayDefault', 'driverLockEnabled', 'pixelTools', 'browserHeaded', 'browserRememberSessions', 'browserUseSystemCa', 'browserContentBoundaries', 'browserAllowFileAccess', 'desktopTrace', 'liveViewEnabled', 'snapshotsEnabled', 'snapshotAfterSteps'];
const SETTING_SWITCHES_31 = true;
SETTING_CHOICES.progressOverlayPosition = ['top-right','top-left','bottom-right','bottom-left','custom'];
SETTING_CHOICES.progressOverlayMode = ['source','summary'];
SETTING_CHOICES.browserScreenshotFormat = ['', 'png', 'jpeg'];
// 2.4.3: agent-browser accepts comma-combined tool profiles (`--tools core,debug`).
// A saved value is a list of these names; normalizeToolProfile() gives its canonical
// form, and anything else is stale (falls back to the default like a bad choice).
export const BROWSER_TOOL_PROFILES = Object.freeze(['core', 'network', 'state', 'debug', 'tabs', 'react', 'mobile', 'webmcp', 'all']);
export function normalizeToolProfile(value) {
  const parts = String(value ?? '').split(',').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.some((part) => !BROWSER_TOOL_PROFILES.includes(part))) return null;
  return [...new Set(parts)].join(',');
}
export function repairStaleSettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { value: input, repaired: [] };
  const value = { ...input }, repaired = [];
  const read = key => typeof value[key]?.get === 'function' ? value[key].get() : value[key];
  const reset = key => { repaired.push(`${key}: ${JSON.stringify(read(key))}`); delete value[key]; };
  for (const key of LEGACY_SETTINGS_KEYS) if (read(key) != null) reset(key);
  for (const [key, allowed] of Object.entries(SETTING_CHOICES)) if (read(key) != null && !allowed.includes(read(key))) reset(key);
  const toolsValue = read('browserTools');
  if (toolsValue != null) {
    const canonical = typeof toolsValue === 'string' ? normalizeToolProfile(toolsValue) : null;
    if (canonical === null) reset('browserTools');
    else if (canonical !== toolsValue) value.browserTools = canonical;
  }
  for (const key of SETTING_SWITCHES) if (read(key) != null && typeof read(key) !== 'boolean') reset(key);
  return { value, repaired };
}

const ABSOLUTE_PATH = /^(?:[A-Za-z]:[\\/]|\/|\\\\)/;
const ABSOLUTE_OR_EMPTY = ['browserDownloadPath', 'browserScreenshotDir', 'browserActionPolicy'];

export function normalizeSettings(input = {}) {
  const value = { ...DEFAULT_SETTINGS, ...Object.fromEntries(Object.entries(input).map(([key,value])=>[key,typeof value?.get === 'function' ? value.get() : value])) };
  for (const key of SETTING_SWITCHES) {
    if (typeof value[key] !== 'boolean') throw new Error(`${key} must be boolean`);
  }
  if (typeof value.indicatorText !== 'string' || !value.indicatorText.trim() || value.indicatorText.length > 120 || /[\r\n\x00-\x1f]/.test(value.indicatorText)) {
    throw new Error('indicatorText must be one line of 1–120 characters');
  }
  if (typeof value.pointerLabel !== 'string' || !value.pointerLabel.trim() || value.pointerLabel.trim().length > 16 || /[\r\n\x00-\x1f]/.test(value.pointerLabel)) {
    throw new Error('pointerLabel must be one line of 1–16 characters');
  }
  value.pointerLabel = value.pointerLabel.trim();
  if (!['top', 'bottom'].includes(value.indicatorPosition)) throw new Error('indicatorPosition must be top or bottom');
  if (!Number.isInteger(value.indicatorIdleMs) || value.indicatorIdleMs < 200 || value.indicatorIdleMs > 3000) throw new Error('indicatorIdleMs must be 200–3000');
  value.stopShortcut = normalizeStopShortcut(value.stopShortcut);
  value.progressLockShortcut = normalizeStopShortcut(value.progressLockShortcut);
  if (value.progressLockShortcut && value.progressLockShortcut === value.stopShortcut) throw new Error('progressLockShortcut must differ from the stop shortcut');
  for (const [key,min,max] of [['progressOverlayOpacity',20,100],['progressOverlayWidth',240,1600],['progressOverlayHeight',160,1600],['progressOverlayX',-32768,32767],['progressOverlayY',-32768,32767]]) {
    if (!Number.isInteger(value[key]) || value[key] < min || value[key] > max) throw new Error(`${key} must be an integer between ${min} and ${max}`);
  }
  if (!SETTING_CHOICES.progressOverlayPosition.includes(value.progressOverlayPosition)) throw new Error('Invalid progressOverlayPosition');
  if (!SETTING_CHOICES.progressOverlayMode.includes(value.progressOverlayMode)) throw new Error('Invalid progressOverlayMode');
  const toolsProfile = typeof value.browserTools === 'string' ? normalizeToolProfile(value.browserTools) : null;
  if (!toolsProfile) throw new Error('browserTools must be one of ' + BROWSER_TOOL_PROFILES.join(', ') + ' or several joined with commas (for example core,debug)');
  value.browserTools = toolsProfile;
  for (const key of ['browserProfile', 'browserSession', 'browserStateFile', 'browserCdp', 'browserExecutablePath', 'browserDownloadPath', 'browserScreenshotDir', 'browserActionPolicy', 'browserProxy', 'browserProxyBypass', 'browserUserAgent', 'desktopSession', 'desktopAgentId']) {
    if (typeof value[key] !== 'string') throw new Error(`${key} must be a string`);
    if (/[\r\n\x00-\x1f]/.test(value[key])) throw new Error(`${key} must be one line`);
    value[key] = value[key].trim();
  }
  if (value.browserSession && !/^[\p{L}\p{N}_-]+$/u.test(value.browserSession)) throw new Error('browserSession may contain letters, numbers, hyphens and underscores');
  if (value.browserCdp && !/^(?:\d{1,5}|https?:\/\/\S+|wss?:\/\/\S+)$/.test(value.browserCdp)) throw new Error('browserCdp must be a port, an http(s):// URL or a ws:// URL');
  if (value.browserStateFile && !ABSOLUTE_PATH.test(value.browserStateFile)) throw new Error('browserStateFile must be an absolute path');
  if (value.browserExecutablePath && !ABSOLUTE_PATH.test(value.browserExecutablePath)) throw new Error('browserExecutablePath must be an absolute path');
  if (value.browserCaCert && !ABSOLUTE_PATH.test(value.browserCaCert)) throw new Error('browserCaCert must be an absolute path to a PEM file');
  for (const key of ABSOLUTE_OR_EMPTY) {
    if (value[key] && !ABSOLUTE_PATH.test(value[key])) throw new Error(`${key} must be an absolute path (or empty)`);
  }
  if (value.browserDownloadPath && value.browserDownloadPath.length > 400) throw new Error('browserDownloadPath is too long');
  for (const key of ['browserProxy', 'browserProxyBypass', 'browserUserAgent']) {
    if (value[key].length > 500) throw new Error(`${key} is too long`);
  }
  if (value.desktopSession && !/^[\p{L}\p{N}_-]{1,64}$/u.test(value.desktopSession)) throw new Error('desktopSession may contain letters, numbers, hyphens and underscores (up to 64)');
  if (value.desktopAgentId && !/^[\p{L}\p{N}_.:-]{1,64}$/u.test(value.desktopAgentId)) throw new Error('desktopAgentId may contain letters, numbers, _ . : - (up to 64)');
  // agent-browser takes these as a comma-joined list / a single value; keep them
  // one-line and shape-checked so a bad value fails at save, not at daemon start.
  for (const key of ['browserAllowedDomains', 'browserIdleTimeout', 'browserNamespace', 'browserCaCert', 'browserConfirmActions']) {
    if (typeof value[key] !== 'string') throw new Error(`${key} must be a string`);
    if (/[\r\n\x00-\x1f]/.test(value[key])) throw new Error(`${key} must be one line`);
    value[key] = value[key].trim();
  }
  if (value.browserNamespace && !/^[\p{L}\p{N}_-]+$/u.test(value.browserNamespace)) throw new Error('browserNamespace may contain letters, numbers, hyphens and underscores');
  if (value.browserIdleTimeout && !/^(?:0|[0-9]+(?:\.[0-9]+)?(?:ms|s|m|h|d)?)$/i.test(value.browserIdleTimeout)) throw new Error('browserIdleTimeout must be a duration such as 45s, 30m, 1h, or 0 to disable');
  for (const entry of value.browserAllowedDomains.split(/[,\s]+/).filter(Boolean)) {
    if (!/^(?:\*\.)?[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(entry)) throw new Error(`browserAllowedDomains: "${entry}" is not a domain pattern`);
  }
  for (const entry of value.browserConfirmActions.split(/[,\s]+/).filter(Boolean)) {
    if (!/^[A-Za-z0-9_:*.-]+$/.test(entry)) throw new Error(`browserConfirmActions: "${entry}" is not a policy action id`);
  }
  // 3.0: a listed confirmation action is answered by agent_browser_confirm /
  // agent_browser_deny, which only exist in the debug profile. Without them a
  // held action has no way to proceed and is auto-denied after 60 s — so the
  // profile gets `debug` added automatically instead of leaving that dead end.
  if (value.browserConfirmActions.split(/[,\s]+/).filter(Boolean).length) {
    const parts = value.browserTools.split(',');
    if (!parts.includes('debug') && !parts.includes('all')) value.browserTools = [...parts, 'debug'].join(',');
  }
  if (!Number.isInteger(value.browserDefaultTimeoutMs) || value.browserDefaultTimeoutMs < 0) throw new Error('browserDefaultTimeoutMs must be 0 (engine default) or 1000–30000');
  if (value.browserDefaultTimeoutMs > 0 && value.browserDefaultTimeoutMs < 1000) throw new Error('browserDefaultTimeoutMs must be 0 (engine default) or at least 1000');
  if (value.browserDefaultTimeoutMs > MAX_BROWSER_DEFAULT_TIMEOUT_MS) throw new Error(`browserDefaultTimeoutMs must be 0 (engine default 25000) or 1000–${MAX_BROWSER_DEFAULT_TIMEOUT_MS} — agent-browser recommends a default below 30000; pass a longer waitTimeoutMs on the single call that needs it`);
  if (!Number.isInteger(value.browserMaxOutput) || value.browserMaxOutput < 0 || value.browserMaxOutput > 2000000) throw new Error('browserMaxOutput must be an integer between 0 and 2000000 (0 = engine default)');
  if (!Number.isInteger(value.browserScreenshotQuality) || value.browserScreenshotQuality < 0 || value.browserScreenshotQuality > 100) throw new Error('browserScreenshotQuality must be an integer between 0 and 100 (0 = engine default)');
  if (!SETTING_CHOICES.browserScreenshotFormat.includes(value.browserScreenshotFormat)) throw new Error('browserScreenshotFormat must be empty, png or jpeg');
  for (const key of ['resumeToken', 'previewToken', 'progressPreviewToken']) {
    if (!Number.isSafeInteger(value[key]) || value[key] < 0) throw new Error(`${key} must be a nonnegative integer`);
  }
  // 3.1: takeover hold and help wait bounds (seconds).
  for (const [key, min, max] of [['userHoldTimeoutSec', 15, 1800], ['helpTimeoutSec', 30, 240]]) {
    if (!Number.isInteger(value[key]) || value[key] < min || value[key] > max) throw new Error(`${key} must be an integer between ${min} and ${max}`);
  }
  return Object.fromEntries(Object.keys(DEFAULT_SETTINGS).map(key => [key, value[key]]));
}
