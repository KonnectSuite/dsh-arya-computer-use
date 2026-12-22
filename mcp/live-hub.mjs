// Arya Computer Use 3.1 — live browser view, user takeover and snapshot hub.
//
// One host-side object owns everything the person sees while the browser lane
// works:
//   - a server-side WebSocket client on agent-browser's own stream server
//     (`stream enable` -> ws://127.0.0.1:<port>), keeping the latest JPEG frame
//     and relaying it to our renderer over a same-origin SSE route;
//   - the snapshot store (control/live/snaps) and its index;
//   - the user-takeover lease: while a person holds the browser every
//     computer-use tool call is refused with COMPUTER_USE_HELD_BY_PERSON;
//   - the blocking request_user_help prompt broker (one prompt at a time);
//   - the observers for native approval / ask-question requests (snapshot taken,
//     shown to the renderer, cleared when decided).
//
// Everything user-facing is served under LIVE_PREFIX on the harness's loopback
// web server (index.js registers the prefix route). No secret, typed value,
// password or one-time code is ever stored, logged or put in a caption.

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const LIVE_PREFIX = '/plugins/arya/live';
export const HELP_TOOL_NAME = 'agent_browser_request_user_help';
export const HELP_TOOL_WIRE = 'mcp__arya_browser__agent_browser_request_user_help';
export const HELD_BY_PERSON = 'COMPUTER_USE_HELD_BY_PERSON';
export const DEFAULT_USER_HOLD_SEC = 300;
export const DEFAULT_HELP_TIMEOUT_SEC = 180;
export const MIN_HELP_TIMEOUT_SEC = 30;
export const MAX_HELP_TIMEOUT_SEC = 240;
// Rework #4 (D-9): snapshots are kept far longer than a 30-minute window and the step
// pictures are change-gated, capped and spaced out, so a busy page cannot push the
// meaningful moments (Start, approval, needs-you, After you) out of the ring.
export const MAX_SNAPSHOTS_PER_SESSION = 48;
export const SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_STEP_SNAPSHOTS_PER_SESSION = 12;
export const STEP_SNAPSHOT_MIN_GAP_MS = 2000;
export const FRAME_FRESH_MS = 1500;
export const STREAM_MAX_FPS = 10;
export const STREAM_MAX_WIDTH = 1280;
export const STREAM_QUALITY = 60;
export const INPUT_RATE_LIMIT = 120; // events per rolling second

// Tools whose result changes what the page shows: a snapshot is taken after
// them (settings.snapshotAfterSteps) so the chat shows what just happened.
// Rework #4 (D-9): only real actions. Pointer travel (mouse_move, mouse_down,
// mouse_up, hover, focus), scrolling and the wheel never earn a picture - they
// are what turned one search into a dozen snapshots. After the step the frame
// is also change-gated (identical picture = no new snapshot), spaced by
// STEP_SNAPSHOT_MIN_GAP_MS, and only the newest MAX_STEP_SNAPSHOTS_PER_SESSION
// step pictures are kept.
export const PAGE_CHANGING_TOOLS = new Set([
  'open', 'navigate', 'back', 'forward', 'reload', 'click', 'dblclick', 'fill', 'type', 'press',
  'select', 'check', 'uncheck', 'drag', 'tab_new', 'tab_close', 'tab_switch', 'close',
  'keyboard_type', 'keyboard_insert_text',
]);
// Pointer-only / viewport-only tools: never a step snapshot.
export const POINTER_ONLY_TOOLS = new Set(['scroll', 'mouse_move', 'mouse_down', 'mouse_up', 'mouse_wheel', 'hover', 'focus']);

// Rework #8 (3.1.0 post-release): agent-browser 0.45.1 makes a tab that the active
// tab opens during an activating command (click, key press, eval) the ACTIVE tab. A
// click on a control that calls window.open() with no URL therefore leaves the whole
// session - the live stream, snapshots and the agent's own screenshot tool - on an
// empty white about:blank popup tab. The hub switches the session back once to the
// tab the agent was working on, unless the agent asked for that tab itself.
export const TAB_INTENT_TOOLS = new Set(['tab', 'tabs', 'tab_new', 'tab_close', 'tab_switch', 'window_new']);
export const TAB_INTENT_GRACE_MS = 8000;
export const BLANK_RECOVER_CLI_TIMEOUT_MS = 8000;
// Rework #8 follow-up: never switch away at once. A page may open an empty popup and
// write its content straight into it (document.write or w.document.body...). Such a
// popup stays about:blank but is a real page with words in it. The hub waits this
// long, then asks the active tab whether its body has any content: content -> the
// popup is left active as the working tab; still empty -> switch back.
export const BLANK_RECOVER_SETTLE_MS = 1200;
export const POPUP_CONTENT_EVAL = 'document.body ? document.body.innerHTML.length : -1';

export function isBlankTabUrl(url) {
  const s = String(url ?? '').trim().toLowerCase();
  return s === 'about:blank' || s.startsWith('about:blank#');
}

// Characters written into the active popup's body (0 = empty about:blank document);
// -1 when the CLI gave no usable answer.
export function popupContentLength(result) {
  const v = result?.json?.data?.result;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') { const n = Number(v); return Number.isFinite(n) ? n : v.length; }
  return -1;
}

export const HELP_REASONS = ['login', 'mfa', 'captcha', 'permission', 'approval', 'choice', 'other'];

// The tool definition the browser relay appends to its tools/list (once, on
// the final page). The host answers calls to it itself in tools/execute, so
// the engine never sees one.
export const HELP_TOOL_DEFINITION = Object.freeze({
  name: HELP_TOOL_NAME,
  title: 'Ask the person for help in the browser',
  description: 'Ask the person to take over the browser for something only they can do: sign in, enter a one-time code, solve a human check (CAPTCHA), or approve a change. Use this BEFORE giving up, guessing, or asking the person in plain text. The call stays open while they work: the chat shows them the live page, a picture and the buttons Take control, I\u2019m done and Skip (in control the primary button is Hand back to Arya). It returns when they press I\u2019m done (Finished: …), cancel it (Cancelled: …) or nobody answers (Timed out … — that is never a yes). After Finished: call agent_browser_snapshot again to check the result before continuing. In prompt say in one plain sentence what you need or what will change; put nothing secret in prompt or detail (never a password, one-time code or card number — the person types those themselves).',
  annotations: { readOnlyHint: true, openWorldHint: false },
  inputSchema: {
    type: 'object',
    properties: {
      reason: { type: 'string', enum: HELP_REASONS, description: 'login = sign-in page, mfa = one-time code or second factor, captcha = human check, permission = a permission/consent prompt, approval = approve a change before it is made, choice = pick between options, other = anything else' },
      prompt: { type: 'string', description: 'One sentence shown to the person: what to do or what you are asking them' },
      detail: { type: 'string', description: 'Optional extra context for the person (one or two sentences). Never a password, code or card number' },
      timeoutSeconds: { type: 'number', description: 'How long to wait for the person, 30–240 seconds (default 180)' },
    },
    required: ['reason', 'prompt'],
  },
});

// 3.1 rework: the plugin's OWN approval prompt. The person said the native
// approval card is not something we can rely on for a picture, so the browser
// lane asks for approval through this blocking call: the card shows the live
// page / snapshot with the target highlighted and exactly two choices,
// "Yes — do it" then "No — cancel". One yes covers one action, a stale picture
// turns Yes off until a fresh one is taken, and a timeout is never a yes.
export const APPROVAL_TOOL_NAME = 'agent_browser_request_approval';
export const APPROVAL_TOOL_WIRE = 'mcp__arya_browser__agent_browser_request_approval';
export const APPROVAL_FRESH_MS = 90000;

export const APPROVAL_TOOL_DEFINITION = Object.freeze({
  name: APPROVAL_TOOL_NAME,
  title: 'Ask the person to approve one action before doing it',
  description: 'Ask the person to approve ONE action before you do it (submit, buy, send, delete, publish, change a setting). The call blocks while your chat shows the person the live page and a picture of what the action is about, with the target highlighted where you give its position, one plain sentence of what will change, and exactly two buttons: "Yes — do it" and "No — cancel". It returns Approved: only when they press Yes — do it on a fresh picture; that approval covers only the one action you described, so ask again before any other action. Declined: means they pressed No — cancel. Timed out means nobody answered and nothing was approved — silence is never a yes; do not do the action. Put nothing secret in any field.',
  annotations: { readOnlyHint: true, openWorldHint: false },
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', description: 'One plain sentence: the single action you want to do, e.g. "Click Submit order on the order page"' },
      changes: { type: 'string', description: 'One plain sentence: what will change if the person says yes' },
      targetLabel: { type: 'string', description: 'Optional short name of the element the action concerns, e.g. "Submit order button"' },
      targetX: { type: 'number', description: 'Optional x of the target on the page, in CSS pixels' },
      targetY: { type: 'number', description: 'Optional y of the target on the page, in CSS pixels' },
      timeoutSeconds: { type: 'number', description: 'How long to wait for the person, 30–240 seconds (default 180)' },
    },
    required: ['action'],
  },
});

/* ------------------------------------------------------------- pure helpers */

const oneLine = (value, max) => String(value ?? '').replace(/[\r\n\t\x00-\x1f]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);

// Captions and URLs never carry a query string, a fragment, or a credential.
function scrubSecrets(text) {
  let out = String(text ?? '');
  out = out.replace(/([a-z][a-z0-9+.-]*:\/\/[^\s?#]+)[?#][^\s]*/gi, '$1');
  out = out.replace(/(?:password|passwd|pwd|passcode|secret|token|api[_-]?key|otp|cvv|card)\s*[=:]\s*\S+/gi, '[redacted]');
  out = out.replace(/\b\d{13,19}\b/g, '[redacted]');
  return out;
}

export function scrubCaption(text) {
  return oneLine(scrubSecrets(text), 160);
}

// A model-supplied title, detail, note or label: one line, secret-looking values redacted.
export function redactText(text, max = 200) {
  return oneLine(scrubSecrets(text), max);
}

// Argument names whose values must never appear in a summary.
export function isSecretKey(key = '') {
  return /pass(word|wd|code)?|passcode|secret|token|otp|one[-_ ]?time|verification|cvv|cvc|pin\b|ssn|api[-_ ]?key|card/i.test(String(key));
}

export function redactArgs(args = {}) {
  const out = {};
  for (const [key, value] of Object.entries(args && typeof args === 'object' ? args : {})) {
    if (isSecretKey(key)) { out[key] = '[redacted]'; continue; }
    out[key] = typeof value === 'string' ? scrubCaption(value) : value;
  }
  return out;
}

export const LIVE_TOKEN_HEADER = 'x-aryalive-token';

// The live routes are loopback-only. A peer address counts only when it is
// loopback (IPv4 127.x, ::1, or the IPv4-mapped form), and the Host header must
// name loopback too (127.0.0.1 / localhost / [::1]) so a DNS-rebinding page
// cannot reach the routes under its own host name.
export function isLoopbackAddress(address) {
  const a = String(address ?? '').trim().replace(/^::ffff:/i, '');
  if (a === '::1') return true;
  const m = a.match(/^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  return Boolean(m) && Number(m[1]) <= 255 && Number(m[2]) <= 255 && Number(m[3]) <= 255;
}

export function isLoopbackHost(hostHeader) {
  const host = String(hostHeader ?? '').trim().toLowerCase();
  if (!host) return false;
  const m = host.match(/^(\[::1\]|localhost|[a-z0-9.-]+)(?::(\d{1,5}))?$/);
  if (!m) return false;
  if (m[2] !== undefined && Number(m[2]) > 65535) return false;
  const name = m[1];
  return name === 'localhost' || name === '127.0.0.1' || name === '[::1]' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(name);
}

// Loopback peer + loopback Host + (when the browser sends one) an Origin that is
// this very same origin. Cross-origin pages in the person's own browser fail here
// before any route code runs.
export function sameOriginRequest(req) {
  if (!isLoopbackAddress(req?.socket?.remoteAddress)) return { ok: false, error: 'loopback_only' };
  const host = String(req?.headers?.host ?? '').trim().toLowerCase();
  if (!isLoopbackHost(host)) return { ok: false, error: 'host_not_loopback' };
  const origin = req?.headers?.origin;
  if (origin !== undefined && origin !== null && String(origin) !== '') {
    let parsed = null;
    try { parsed = new URL(String(origin)); } catch { parsed = null; }
    if (!parsed || String(parsed.host).toLowerCase() !== host) return { ok: false, error: 'origin_mismatch' };
  }
  return { ok: true };
}

// 3.2.1 (G-02): which requests may read the per-launch capability bootstrap.
// A page the agent's browser lane can open (top-level navigation, <img>, form,
// or a cross-origin fetch) cannot set a custom header and is not Sec-Fetch-Mode
// cors; only the AryaCode renderer's own fetch carries all three.
// 3.2.2 (packaged path): Electron main's forwardWebRequest() proxies every
// dsh-app://app request to the owned Host and deletes `host`, `origin`,
// `cookie` and `sec-fetch-site` from it, then injects the desktop-private
// `dsh-desktop-session` cookie. The Host verifies that cookie before dispatch
// (host-authentication-desktop) and hands this route an owner Peer
// (peer.principal.kind === 'owner'); an unauthenticated request is refused
// before the handler runs. So exactly two request shapes may bootstrap:
//   direct   the renderer talks to its own origin (web host, tests):
//            Sec-Fetch-Site: same-origin
//   proxied  the packaged Electron renderer came through main:
//            NO Sec-Fetch-Site and NO Origin (the proxy deleted both) AND the
//            Host admitted the request with an owner Peer
// Both still need the renderer-only custom header (a foreign page cannot send
// it without a CORS preflight, which the origin guard refuses) and a fetch
// metadata (Sec-Fetch-Mode cors|same-origin, Sec-Fetch-Dest empty). A page in
// the agent's browser lane carries no desktop cookie, so it never gets a Peer;
// a script that omits Sec-Fetch-Site by hand gets no Peer either.
export const CLIENT_BOOTSTRAP_HEADER = 'x-arya-client';
export function isOwnerPeer(peer) {
  try { return Boolean(peer) && peer.principal?.kind === 'owner'; } catch { return false; }
}
export function rendererBootstrapRequest(req, peer) {
  const headers = req?.headers ?? {};
  const client = String(headers[CLIENT_BOOTSTRAP_HEADER] ?? '').trim().toLowerCase();
  if (client !== 'aryacode') return { ok: false, error: 'renderer_only' };
  const site = String(headers['sec-fetch-site'] ?? '').trim().toLowerCase();
  const mode = String(headers['sec-fetch-mode'] ?? '').trim().toLowerCase();
  const dest = String(headers['sec-fetch-dest'] ?? '').trim().toLowerCase();
  const origin = String(headers['origin'] ?? '').trim();
  if (mode !== 'cors' && mode !== 'same-origin') return { ok: false, error: 'renderer_only' };
  if (dest && dest !== 'empty') return { ok: false, error: 'renderer_only' };
  if (site === 'same-origin') return { ok: true, via: 'direct' };
  if (site === '' && origin === '' && isOwnerPeer(peer)) return { ok: true, via: 'electron-proxy' };
  return { ok: false, error: 'renderer_only' };
}

export function normalizeReason(value) {
  const reason = String(value ?? '').toLowerCase();
  return HELP_REASONS.includes(reason) ? reason : 'other';
}

export function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

// Validate one renderer input message before it is forwarded to the engine.
// Returns {event} or {error}.
export function validateInputEvent(evt, bounds = {}) {
  if (!evt || typeof evt !== 'object') return { error: 'not_an_object' };
  const maxX = Number.isFinite(bounds.w) && bounds.w > 0 ? bounds.w : 10000;
  const maxY = Number.isFinite(bounds.h) && bounds.h > 0 ? bounds.h : 10000;
  const coord = (v, max) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;
  const type = evt.type;
  if (type === 'input_mouse') {
    const eventType = evt.eventType;
    if (!['mouseMoved', 'mousePressed', 'mouseReleased', 'mouseWheel'].includes(eventType)) return { error: 'bad_mouse_event' };
    if (eventType === 'mouseWheel') {
      const dx = Number(evt.deltaX ?? 0), dy = Number(evt.deltaY ?? 0);
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.abs(dx) > 5000 || Math.abs(dy) > 5000) return { error: 'bad_wheel_delta' };
      return { event: { type: 'input_mouse', eventType, x: Math.max(0, Math.min(maxX, Number(evt.x) || 0)), y: Math.max(0, Math.min(maxY, Number(evt.y) || 0)), deltaX: dx, deltaY: dy } };
    }
    if (!coord(evt.x, maxX) || !coord(evt.y, maxY)) return { error: 'bad_coordinates' };
    const out = { type: 'input_mouse', eventType, x: Math.round(evt.x * 100) / 100, y: Math.round(evt.y * 100) / 100 };
    if (eventType === 'mousePressed' || eventType === 'mouseReleased') {
      out.button = ['left', 'middle', 'right'].includes(evt.button) ? evt.button : 'left';
      out.clickCount = clampNumber(evt.clickCount, 1, 3, 1);
    }
    return { event: out };
  }
  if (type === 'input_keyboard') {
    if (!['keyDown', 'keyUp'].includes(evt.eventType)) return { error: 'bad_keyboard_event' };
    if (typeof evt.key !== 'string' || !evt.key || evt.key.length > 32) return { error: 'bad_key' };
    const out = { type: 'input_keyboard', eventType: evt.eventType, key: evt.key };
    if (typeof evt.text === 'string' && evt.text.length <= 8) out.text = evt.text;
    if (Number.isInteger(evt.modifiers) && evt.modifiers >= 0 && evt.modifiers < 16) out.modifiers = evt.modifiers;
    return { event: out };
  }
  return { error: 'unsupported_event_type' };
}

export function holdMessage(sessionId, lease) {
  if (!lease) return null;
  if (lease.sessionId === sessionId) {
    return `${HELD_BY_PERSON}: the person has taken control of the browser. Do not call computer-use tools and do not retry in this turn. Wait for their next message; they are looking at the page in the chat.`;
  }
  return `${HELD_BY_PERSON}: another conversation is listening — the person is in control of the browser right now. Wait for that request to finish.`;
}

/* ------------------------------------------------- lane helpers (pure) */

// agent-browser keeps one daemon per --session name; '' is its default daemon.
// A tool call's `session` argument names another lane, and the literal 'default'
// sentinel (used by the vault tools for the host's default lane) resolves to the
// configured default session.
export function resolveLaneName(value, defaultLane = '') {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || raw === 'default') return String(defaultLane ?? '').trim();
  return raw;
}

// The lane a browser tool call runs in: its explicit `session` argument, else
// the lane the relay itself defaults to (settings.browserSession).
export function laneFromToolArgs(args, defaultLane = '') {
  const p = parseArgs(args);
  return resolveLaneName(p?.session, defaultLane);
}

// A vault_fill with no explicit session fills its entry's own lane; its result
// payload { session, browserSession } names the lane it actually used.
export function laneFromToolResult(result, defaultLane = '') {
  let payload = null;
  try { payload = result?.structuredContent ?? null; } catch { payload = null; }
  if (!payload) {
    try {
      const text = Array.isArray(result?.content) ? result.content.filter((c) => c && c.type === 'text').map((c) => c.text).join('') : '';
      if (text) payload = JSON.parse(text);
    } catch { payload = null; }
  }
  if (!payload || typeof payload !== 'object') return '';
  for (const key of ['session', 'browserSession']) {
    if (typeof payload[key] === 'string' && payload[key].trim()) return resolveLaneName(payload[key], defaultLane);
  }
  return '';
}

/* ---------------------------------------------------------------- the hub */

export function createLiveHub(options = {}) {
  const now = options.now ?? (() => Date.now());
  const controlDir = options.controlDir;
  const liveDir = join(controlDir, 'live');
  const snapsDir = join(liveDir, 'snaps');
  const getSettings = options.getSettings ?? (() => ({}));
  const cli = options.cli ?? (() => ({ ok: false, json: null }));
  const settleMs = clampNumber(options.blankRecoverSettleMs, 0, 10000, BLANK_RECOVER_SETTLE_MS);
  const log = options.log ?? ((message) => { try { void message; } catch { /* noop */ } });
  const version = options.version ?? '';
  const panelFile = options.panelFile ?? resolve(new URL('./live-panel.html', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

  // Per-app-session capability token for the live routes: new on every host
  // launch, never derivable from anything on disk. The renderer (same origin)
  // reads it once from GET /capability; a foreign page cannot read that response.
  const capToken = randomBytes(24).toString('hex');
  const tokenFor = (candidate) => {
    const a = Buffer.from(String(candidate ?? ''), 'utf8');
    const b = Buffer.from(capToken, 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const tokenFrom = (req, url) => {
    const header = req?.headers?.[LIVE_TOKEN_HEADER];
    const fromHeader = Array.isArray(header) ? header[0] : header;
    return String(fromHeader || url?.searchParams?.get('token') || '');
  };
  const withToken = (urlPath) => urlPath + (urlPath.includes('?') ? '&' : '?') + 'token=' + capToken;

  const state = {
    frame: null,                 // {seq, data, meta, at, lane}
    stream: { wanted: false, enabled: false, port: null, ws: null, connected: false, screencasting: false, viewport: null, url: '', title: '', lastError: null, retry: 0, timer: null, lastRealTabId: null, blankRecover: null, blankPending: null, activeTabId: '', lastBrowserTool: '', lastBrowserToolAt: 0, lane: defaultLaneName(), engine: null },
    conversationId: null,        // the conversation whose browser action the hub follows
    lane: defaultLaneName(),     // active browser lane (agent-browser --session name; '' = default daemon)
    laneByConversation: new Map(), // conversationId -> lane it last browsed in
    streamGen: 0,                // bumped on every lane/conversation switch; stale sockets and frames are dropped
    lease: null,                 // {sessionId, token, since, lastSeen, expiresAt}
    prompt: null,                // {id, sessionId, kind, reason, title, detail, snapId, createdAt, expiresAt, resolve, controlled}
    approval: null,              // {sessionId, callId, toolName, at, snapId}
    question: null,              // {sessionId, callId, at, snapId}
    lastHelp: null,              // last settled request_user_help: {id, answer, seconds, controlledMs, endedAt}
    helpByCall: new Map(),       // callId -> settled outcome (settled rows look up their own result)
    snapshots: new Map(),        // id -> record
    viewers: new Set(),          // {res, sessionId}
    lastSnapshot: null,
    inputTimes: [],
    callSnaps: new Map(),        // callId -> snapId
    lastStepHash: new Map(),     // sessionId -> sha256 of the last step picture (change gate)
    lastStepAt: new Map(),       // sessionId -> when the last step picture was taken (cadence)
  };

  function ensureDirs() {
    try { mkdirSync(snapsDir, { recursive: true }); } catch { /* exists / racy */ }
  }
  function audit(entry) {
    try {
      ensureDirs();
      appendFileSync(join(liveDir, 'audit.ndjson'), JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
    } catch { /* audit is best effort */ }
  }
  ensureDirs();

  /* -------------------------------------------------- lanes + conversations */

  function defaultLaneName() {
    const s = getSettings() || {};
    return String(s.browserSession ?? '').trim();
  }

  // The lane a conversation last browsed in; a conversation never seen before
  // starts on the configured default lane (not on whatever lane was shown last).
  function laneForConversation(conversationId) {
    const key = conversationId == null ? '' : String(conversationId);
    if (key && state.laneByConversation.has(key)) return state.laneByConversation.get(key);
    if (!key || key === String(state.conversationId ?? '')) return state.lane;
    return defaultLaneName();
  }

  // A viewer belongs to one conversation (the panel iframe's ?session=). A viewer
  // with no conversation (standalone panel, legacy) sees whatever is followed; a
  // viewer whose conversation the hub has not followed yet (conversationId null)
  // also sees the active view, so a standalone panel keeps working.
  function viewerMatches(viewer, conversationId = state.conversationId) {
    if (!viewer || !viewer.sessionId) return true;
    if (conversationId == null) return true;
    return String(viewer.sessionId) === String(conversationId);
  }

  function viewerSeesSnapshot(viewer, rec) {
    if (!viewer || !viewer.sessionId) return true;
    if (!rec || rec.sessionId == null) return true;
    return String(rec.sessionId) === String(viewer.sessionId);
  }

  // Forget everything the old lane/conversation showed: the picture, url, title,
  // tabs and any in-flight socket. The generation bump makes every late frame or
  // status from the old socket a no-op.
  function resetView() {
    state.streamGen += 1;
    const ws = state.stream.ws;
    state.stream.ws = null;
    try { ws?.close(); } catch { /* closed */ }
    if (state.stream.timer) { clearTimeout(state.stream.timer); state.stream.timer = null; }
    state.frame = null;
    state.lastSnapshot = null;
    cancelBlankPending();
    state.stream.connected = false; state.stream.screencasting = false; state.stream.viewport = null;
    state.stream.enabled = false; state.stream.port = null; state.stream.retry = 0;
    state.stream.url = ''; state.stream.title = ''; state.stream.activeTabId = '';
    state.stream.lastRealTabId = null; state.stream.blankRecover = null;
    state.stream.lastBrowserTool = ''; state.stream.lastBrowserToolAt = 0;
    state.stream.engine = null;
  }

  function notifyReset() {
    const payload = { gen: state.streamGen, lane: state.lane, conversationId: state.conversationId, at: now() };
    for (const viewer of [...state.viewers]) if (viewerMatches(viewer)) sendEvent(viewer, 'reset', payload);
    broadcastStatus();
  }

  // Make `lane` the lane the hub shows and follows for `conversationId`. Switching
  // lane OR conversation clears the old picture and restarts the stream on the new
  // lane (when opts.start); while the person holds control for another conversation
  // the view is never moved away from them.
  function activateLane(lane, conversationId = null, opts = {}) {
    const target = resolveLaneName(lane, defaultLaneName());
    const conv = conversationId == null ? null : String(conversationId);
    const convChanged = Boolean(conv && state.conversationId != null && conv !== String(state.conversationId));
    const laneChanged = target !== state.lane;
    const oldLane = state.stream.lane || state.lane;
    if (conv) state.laneByConversation.set(conv, target);
    if (!laneChanged && !convChanged) {
      if (conv) state.conversationId = conv;
      state.lane = target;
      return { switched: false, lane: target, conversationId: state.conversationId };
    }
    const lease = leaseActive();
    if (lease && lease.sessionId != null && conv && String(lease.sessionId) !== conv) {
      return { switched: false, lane: state.lane, conversationId: state.conversationId, held: true };
    }
    const wasStreaming = Boolean(state.stream.wanted || state.stream.enabled || state.stream.ws);
    resetView();
    state.lane = target;
    state.stream.lane = target;
    if (conv) state.conversationId = conv;
    const liveOn = getSettings().liveViewEnabled !== false && getSettings().pixelTools !== false;
    const shouldStream = liveOn && opts.start === true;
    audit({ type: 'view.follow', lane: target, fromLane: oldLane, conversationId: state.conversationId, why: opts.why || null, laneChanged, convChanged, stream: shouldStream });
    notifyReset();
    if (oldLane !== target && wasStreaming) { try { cli(['stream', 'disable', '--json'], 4000, oldLane); } catch { /* best effort */ } }
    if (shouldStream) startStream(target);
    else state.stream.wanted = false; // nothing is streaming on the new lane until its own call starts it
    return { switched: true, lane: target, conversationId: state.conversationId };
  }

  // A prompt-raising call (help / approval) follows its own conversation; the lane
  // is the one that conversation last browsed in.
  function followConversation(exec, opts = {}) {
    const conv = sessionIdOf(exec);
    if (!conv) return { switched: false };
    const remembered = state.laneByConversation.get(String(conv));
    const lane = typeof opts.lane === 'string' ? opts.lane : (remembered !== undefined ? remembered : defaultLaneName());
    const liveOn = getSettings().liveViewEnabled !== false && getSettings().pixelTools !== false;
    return activateLane(lane, conv, { why: opts.why || 'prompt', start: liveOn });
  }

  /* ---------------------------------------------------------- snapshots */

  function publicSnap(rec) {
    if (!rec) return null;
    return { id: rec.id, kind: rec.kind, caption: rec.caption ?? '', mime: rec.mime, w: rec.w ?? null, h: rec.h ?? null, takenAt: rec.takenAt, source: rec.source, callId: rec.callId ?? null, url: withToken(`${LIVE_PREFIX}/snap/${rec.id}`) };
  }

  function persistIndex() {
    try {
      ensureDirs();
      const list = [...state.snapshots.values()].map((rec) => publicSnap(rec));
      writeFileSync(join(liveDir, 'index.json'), JSON.stringify({ updatedAt: now(), snapshots: list }, null, 1));
    } catch { /* best effort */ }
  }

  function prune() {
    const cutoff = now() - SNAPSHOT_TTL_MS;
    for (const rec of [...state.snapshots.values()]) {
      if (rec.takenAt < cutoff) {
        try { unlinkSync(rec.file); } catch { /* gone */ }
        state.snapshots.delete(rec.id);
      }
    }
    // Per-session ring buffer: newest MAX survive.
    const bySession = new Map();
    for (const rec of state.snapshots.values()) {
      const key = rec.sessionId ?? '';
      if (!bySession.has(key)) bySession.set(key, []);
      bySession.get(key).push(rec);
    }
    for (const list of bySession.values()) {
      list.sort((a, b) => a.takenAt - b.takenAt);
      while (list.length > MAX_SNAPSHOTS_PER_SESSION) {
        const old = list.shift();
        try { unlinkSync(old.file); } catch { /* gone */ }
        state.snapshots.delete(old.id);
      }
    }
  }

  function remember(rec) {
    state.snapshots.set(rec.id, rec);
    state.lastSnapshot = rec;
    if (rec.callId) state.callSnaps.set(rec.callId, rec.id);
    prune();
    persistIndex();
    broadcast('snapshot', publicSnap(rec));
    return rec;
  }

  function pictureHash(bytes) {
    try { return createHash('sha256').update(bytes).digest('hex'); } catch { return ''; }
  }

  // Take one snapshot now. Uses the live frame when it is fresh (free), else
  // the CLI screenshot path. Returns null when capture is off or failed.
  // Rework #4 (D-9): with extra.changeGate (the step path) an identical picture
  // is not stored again and the oldest step picture beyond
  // MAX_STEP_SNAPSHOTS_PER_SESSION is dropped; every record carries a content
  // hash. Prompt, approval, error, manual and After-you pictures are never gated.
  function captureSnapshot(kind = 'manual', extra = {}) {
    const s = getSettings() || {};
    if (s.snapshotsEnabled === false || s.pixelTools === false) return null;
    try {
      ensureDirs();
      const sessionId = extra.sessionId ?? state.lease?.sessionId ?? null;
      const lane = extra.lane !== undefined ? resolveLaneName(extra.lane, defaultLaneName()) : laneForConversation(sessionId);
      const frame = state.frame;
      const id = randomBytes(12).toString('hex');
      let rec;
      // Rework #8: a frame drawn while the stream sat on a blank popup tab is never
      // saved as a snapshot; fall back to the CLI screenshot, which follows the tab
      // the hub switched back to.
      // 3.2.3: only a frame from the lane this snapshot is for can be used, and the
      // CLI fallback asks that same lane (--session), never a different daemon.
      if (frame && (frame.lane ?? state.lane) === lane && frame.blankTab !== true && !isBlankTabUrl(state.stream.url) && now() - frame.at < FRAME_FRESH_MS) {
        const bytes = Buffer.from(frame.data, 'base64');
        const file = join(snapsDir, `${id}.jpg`);
        writeFileSync(file, bytes);
        rec = { id, sessionId, lane, kind, callId: extra.callId ?? null, caption: scrubCaption(extra.caption ?? (lane === state.lane ? state.stream.title : '') ?? ''), file, mime: 'image/jpeg', w: frame.meta?.deviceWidth ?? null, h: frame.meta?.deviceHeight ?? null, takenAt: frame.at, source: 'frame', hash: pictureHash(bytes) };
      } else {
        const file = join(snapsDir, `${id}.png`);
        const r = cli(['screenshot', file, '--json'], 8000, lane);
        if (!r?.ok || !existsSync(file) || statSync(file).size < 100) { try { unlinkSync(file); } catch { /* none */ } return null; }
        rec = { id, sessionId, lane, kind, callId: extra.callId ?? null, caption: scrubCaption(extra.caption ?? (lane === state.lane ? state.stream.title : '') ?? ''), file, mime: 'image/png', w: null, h: null, takenAt: now(), source: 'cli', hash: pictureHash(readFileSync(file)) };
      }
      if (extra.changeGate) {
        const key = String(sessionId ?? '');
        if (rec.hash && state.lastStepHash.get(key) === rec.hash) { try { unlinkSync(rec.file); } catch { /* none */ } return null; }
        if (rec.hash) state.lastStepHash.set(key, rec.hash);
        if (extra.capSteps) {
          const steps = [...state.snapshots.values()].filter((r) => r.kind === 'step' && String(r.sessionId ?? '') === key).sort((a, b) => a.takenAt - b.takenAt);
          while (steps.length >= MAX_STEP_SNAPSHOTS_PER_SESSION) {
            const old = steps.shift();
            try { unlinkSync(old.file); } catch { /* gone */ }
            state.snapshots.delete(old.id);
          }
        }
      }
      return remember(rec);
    } catch (error) { log('snapshot failed: ' + (error?.message ?? error)); return null; }
  }

  function getSnapshot(id) {
    const rec = state.snapshots.get(String(id ?? ''));
    return rec && existsSync(rec.file) ? rec : null;
  }

  /* -------------------------------------------------------------- stream */

  function frameEvent() {
    const f = state.frame;
    if (!f) return null;
    return { seq: f.seq, data: f.data, w: f.meta?.deviceWidth ?? null, h: f.meta?.deviceHeight ?? null, ts: f.meta?.timestamp ?? f.at, at: f.at, lane: f.lane ?? state.lane, gen: state.streamGen, convId: state.conversationId };
  }

  function streamPublic() {
    const s = getSettings() || {};
    const st = state.stream;
    return {
      enabled: s.liveViewEnabled !== false,
      supported: typeof globalThis.WebSocket === 'function',
      wanted: st.wanted, enabledNow: st.enabled, connected: st.connected, screencasting: st.screencasting,
      port: st.port, url: scrubCaption(st.url), title: oneLine(st.title, 120), viewport: st.viewport,
      frameAt: state.frame?.at ?? null, seq: state.frame?.seq ?? null, lastError: st.lastError,
      maxFps: STREAM_MAX_FPS,
      lane: st.lane || state.lane, conversationId: state.conversationId, gen: state.streamGen,
    };
  }

  // 3.2.3: a viewer of another conversation is never shown the active lane's
  // address, title, status or connection: it gets the same shape, neutral.
  function streamPublicFor(viewer) {
    const pub = streamPublic();
    if (viewerMatches(viewer)) return pub;
    return { ...pub, wanted: false, enabledNow: false, connected: false, screencasting: false, port: null, url: '', title: '', viewport: null, frameAt: null, seq: null, lastError: null, lane: laneForConversation(viewer?.sessionId), conversationId: viewer?.sessionId ?? null, gen: 0 };
  }

  function broadcastStatus() {
    for (const viewer of [...state.viewers]) sendEvent(viewer, 'status', streamPublicFor(viewer));
  }

  // One decoded message from agent-browser's stream socket (ws.onmessage and tests).
  function handleStreamMessage(msg, fromLane = state.stream.lane || state.lane) {
    if (!msg || typeof msg !== 'object') return;
    const lane = resolveLaneName(fromLane, defaultLaneName());
    if (lane !== (state.stream.lane || state.lane)) return; // a late message from a lane we no longer follow
    const ws = state.stream.ws;
    if (msg.type === 'frame' && typeof msg.data === 'string') {
      const blankTab = isBlankTabUrl(state.stream.url);
      state.frame = { seq: msg.seq, data: msg.data, meta: msg.metadata ?? {}, at: now(), blankTab, lane: state.stream.lane || state.lane, gen: state.streamGen, convId: state.conversationId };
      try { ws?.send(JSON.stringify({ type: 'ack', seq: msg.seq })); } catch { /* closed */ }
      const payload = frameEvent();
      for (const viewer of state.viewers) if (viewerMatches(viewer)) sendEvent(viewer, 'frame', payload);
      return;
    }
    if (msg.type === 'status') {
      state.stream.screencasting = Boolean(msg.screencasting);
      state.stream.viewport = Number.isFinite(msg.viewportWidth) ? { w: msg.viewportWidth, h: msg.viewportHeight } : null;
      if (msg.engine) state.stream.engine = msg.engine;
      broadcastStatus();
      return;
    }
    if (msg.type === 'url') {
      const nextUrl = String(msg.url ?? '');
      state.stream.url = nextUrl;
      if (!isBlankTabUrl(nextUrl)) cancelBlankPending();
      broadcastStatus();
      return;
    }
    if (msg.type === 'tabs' && Array.isArray(msg.tabs)) {
      const active = msg.tabs.find((tab) => tab?.active) ?? msg.tabs[0];
      if (active) {
        state.stream.activeTabId = String(active.tabId ?? active.id ?? '');
        state.stream.title = String(active.title ?? '');
        state.stream.url = String(active.url ?? state.stream.url ?? '');
      }
      recoverBlankActiveTab(active, msg.tabs);
      broadcastStatus();
    }
  }

  function cancelBlankPending() {
    const st = state.stream;
    if (!st.blankPending) return;
    try { clearTimeout(st.blankPending.timer); } catch { /* gone */ }
    st.blankPending = null;
  }

  // Rework #8: when a blank popup tab becomes the active tab while the agent was
  // working on a real page, wait BLANK_RECOVER_SETTLE_MS before judging it. A page
  // that opened an empty popup and wrote content into it keeps that popup active
  // (it is a real page); a popup that is still an empty about:blank document is
  // switched away from, once, back to the page the agent was working on. Never
  // while the person holds control, never for a tab the agent asked for, never
  // twice for the same popup tab.
  function recoverBlankActiveTab(active, tabs) {
    const st = state.stream;
    const tabIdOf = (tab) => String(tab?.tabId ?? tab?.id ?? '');
    if (!active || !isBlankTabUrl(active.url)) {
      cancelBlankPending();
      if (tabIdOf(active)) st.lastRealTabId = tabIdOf(active);
      return;
    }
    const popupId = tabIdOf(active);
    if (!popupId) return;
    if (st.blankRecover && st.blankRecover.tabId === popupId) return;
    if (st.blankPending && st.blankPending.tabId === popupId) return;
    if (st.blankPending) cancelBlankPending();
    const prevId = st.lastRealTabId;
    if (!prevId || prevId === popupId) return;
    const prev = tabs.find((tab) => tabIdOf(tab) === prevId);
    if (!prev || prev.active || isBlankTabUrl(prev.url)) return;
    if (leaseActive()) return;
    const waitedSinceTool = now() - (st.lastBrowserToolAt ?? 0);
    if (waitedSinceTool >= 0 && waitedSinceTool < TAB_INTENT_GRACE_MS && TAB_INTENT_TOOLS.has(st.lastBrowserTool)) return;
    const timer = setTimeout(() => settleBlankPopup(popupId), settleMs);
    try { timer.unref?.(); } catch { /* not a timer object in a test stub */ }
    st.blankPending = { tabId: popupId, prevId, since: now(), timer };
  }

  function settleBlankPopup(popupId) {
    const st = state.stream;
    const pending = st.blankPending;
    if (!pending || pending.tabId !== popupId) return;
    st.blankPending = null;
    if (st.blankRecover && st.blankRecover.tabId === popupId) return;
    if (leaseActive()) return;
    // Only when the popup is still the active tab and is still about:blank.
    if (st.activeTabId !== popupId || !isBlankTabUrl(st.url)) return;
    const prevId = st.lastRealTabId;
    if (!prevId || prevId === popupId) return;
    const waitedSinceTool = now() - (st.lastBrowserToolAt ?? 0);
    if (waitedSinceTool >= 0 && waitedSinceTool < TAB_INTENT_GRACE_MS && TAB_INTENT_TOOLS.has(st.lastBrowserTool)) return;
    // Has the page written anything into the popup? One bounded eval in the active tab.
    let content = -1;
    try { content = popupContentLength(cli(['eval', POPUP_CONTENT_EVAL, '--json'], BLANK_RECOVER_CLI_TIMEOUT_MS, state.stream.lane)); } catch { content = -1; }
    if (content > 0) {
      // The page filled the popup: it is a real page, leave it active and follow it.
      st.lastRealTabId = popupId;
      st.blankRecover = { tabId: popupId, to: popupId, at: now(), outcome: 'popup_has_content' };
      audit({ type: 'stream.blank_tab_popup_kept', tabId: popupId, content, tool: st.lastBrowserTool || null });
      broadcast('status', streamPublic());
      return;
    }
    st.blankRecover = { tabId: popupId, to: prevId, at: now(), outcome: 'still_blank' };
    audit({ type: 'stream.blank_tab_recover', from: popupId, to: prevId, tool: st.lastBrowserTool || null });
    try { cli(['tab', prevId, '--json'], BLANK_RECOVER_CLI_TIMEOUT_MS, state.stream.lane); } catch { /* bounded: one try per popup tab */ }
  }

  function connectWs(port, gen = state.streamGen, lane = state.stream.lane || state.lane) {
    const WS = globalThis.WebSocket;
    if (typeof WS !== 'function') { state.stream.lastError = 'no_websocket'; return; }
    let ws;
    try { ws = new WS(`ws://127.0.0.1:${port}/?pacing=ack&maxFps=${STREAM_MAX_FPS}`); } catch (error) { state.stream.lastError = 'ws_open_failed'; scheduleRetry(); return; }
    state.stream.ws = ws;
    const current = () => gen === state.streamGen && lane === (state.stream.lane || state.lane);
    ws.onopen = () => {
      if (!current() || state.stream.ws !== ws) { try { ws.close(); } catch { /* closed */ } return; }
      state.stream.connected = true; state.stream.lastError = null; state.stream.retry = 0;
      try { ws.send(JSON.stringify({ type: 'config', maxFps: STREAM_MAX_FPS, pacing: 'ack' })); } catch { /* closed */ }
      broadcastStatus();
    };
    ws.onmessage = (ev) => {
      // 3.2.3: a late frame from an old lane's socket can never be painted into the
      // lane the hub follows now (generation + lane guard).
      if (!current()) return;
      let msg; try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; }
      handleStreamMessage(msg, lane);
    };
    ws.onclose = () => {
      if (state.stream.ws === ws) state.stream.ws = null;
      if (gen !== state.streamGen) return;
      state.stream.connected = false; state.stream.screencasting = false;
      broadcastStatus();
      if (state.stream.wanted) scheduleRetry();
    };
    ws.onerror = () => { if (gen === state.streamGen) state.stream.lastError = 'ws_error'; };
  }

  function scheduleRetry() {
    if (state.stream.timer || !state.stream.wanted) return;
    const delay = Math.min(8000, 800 * Math.pow(2, Math.min(4, state.stream.retry)));
    state.stream.retry += 1;
    state.stream.timer = setTimeout(() => { state.stream.timer = null; if (state.stream.wanted) startStream(state.stream.lane || state.lane); }, delay);
    state.stream.timer.unref?.();
  }

  function startStream(lane = state.lane) {
    const s = getSettings() || {};
    if (s.liveViewEnabled === false) { state.stream.lastError = 'live_view_off'; return false; }
    if (s.pixelTools === false) { state.stream.lastError = 'screenshots_off'; return false; }
    if (typeof globalThis.WebSocket !== 'function') { state.stream.lastError = 'no_websocket'; return false; }
    const target = resolveLaneName(lane, defaultLaneName());
    if (state.stream.lane !== target && (state.stream.wanted || state.stream.ws)) {
      // Never keep the old lane's socket under a new lane's name.
      resetView();
    }
    state.stream.lane = target;
    state.lane = target;
    if (!state.stream.laneByConvSet) { state.stream.laneByConvSet = true; }
    if (state.conversationId != null) state.laneByConversation.set(String(state.conversationId), target);
    state.stream.wanted = true;
    let r = null;
    try { r = cli(['stream', 'enable', '--json'], 8000, target); } catch (error) { state.stream.lastError = 'cli_failed'; }
    const port = Number(r?.json?.data?.port ?? r?.json?.port ?? 0);
    if (r?.ok && port > 0) {
      state.stream.enabled = true; state.stream.port = port; state.stream.lastError = null;
      if (!state.stream.ws || state.stream.ws.readyState > 1) connectWs(port, state.streamGen, target);
      return true;
    }
    state.stream.lastError = 'stream_enable_failed';
    scheduleRetry();
    return false;
  }

  // Called when the browser lane runs a tool: with live view on, this is what
  // starts the stream so frames and free snapshots exist by the time the
  // person looks. With live view off, snapshots still come from the CLI.
  // 3.2.3: a call's `session` argument names the lane it runs in; the hub follows
  // that lane (a vault_fill without one names its lane only in its result).
  function noteBrowserStep(exec) {
    const s = getSettings() || {};
    state.lastActivityAt = now();
    const name = String(exec?.name ?? '');
    // Rework #8: remember which browser tool is running, so a blank tab the agent
    // asked for (tab new / tab switch / click with newTab) is never undone.
    const shortTool = name.replace(/^mcp__arya_browser__agent_browser_/, '');
    const toolArgs = parseArgs(exec?.arguments);
    const conversationId = sessionIdOf(exec);
    const liveOn = s.liveViewEnabled !== false && s.pixelTools !== false;
    const isVaultFill = shortTool === 'vault_fill' || /(?:^|__)vault_fill$/.test(name);
    const explicit = typeof toolArgs?.session === 'string' && toolArgs.session.trim() ? toolArgs.session.trim() : '';
    state.stream.lastBrowserTool = (toolArgs?.newTab === true || toolArgs?.new_tab === true) ? 'tab_new' : shortTool;
    state.stream.lastBrowserToolAt = now();
    if (isVaultFill && !explicit) {
      // Its lane is the entry's own lane, known only from the result: follow the
      // conversation now (a conversation switch still clears the old picture) and
      // let afterBrowserStep switch the lane to the one its answer names. Never
      // start a stream on the default lane in the meantime.
      const conv = conversationId == null ? null : String(conversationId);
      if (conv && (state.conversationId == null || conv !== String(state.conversationId))) {
        activateLane(laneForConversation(conv), conv, { why: shortTool, start: false });
      }
      return;
    }
    const lane = explicit ? resolveLaneName(explicit, defaultLaneName()) : defaultLaneName();
    activateLane(lane, conversationId, { why: shortTool, start: liveOn });
    // Rework #4 (D-11): the live stream follows Live view and screenshots, never the
    // snapshot switch - snapshotsEnabled:false only removes the snapshot cards.
    if (liveOn && !state.stream.wanted) startStream(state.lane);
  }

  function afterBrowserStep(exec, result) {
    const s = getSettings() || {};
    const name = String(exec?.name ?? '');
    const short = name.replace(/^mcp__arya_browser__agent_browser_/, '');
    // 3.2.3: a vault_fill without an explicit session names its lane only in its
    // answer (payload session / browserSession). Follow that lane for this
    // conversation, then take the picture from it.
    if (short === 'vault_fill' || /(?:^|__)vault_fill$/.test(name)) {
      const answered = laneFromToolResult(result, defaultLaneName());
      if (answered) {
        const liveOn = s.liveViewEnabled !== false && s.pixelTools !== false;
        activateLane(answered, sessionIdOf(exec), { why: 'vault_fill', start: liveOn });
      }
    }
    if (s.snapshotsEnabled === false || s.pixelTools === false) return;
    const callId = callIdOf(exec);
    const isError = result?.isError === true;
    if (!isError && s.snapshotAfterSteps !== false && PAGE_CHANGING_TOOLS.has(short)) {
      if (!state.stream.wanted && s.liveViewEnabled !== false && s.pixelTools !== false) startStream(state.lane);
      const sessionId = sessionIdOf(exec);
      const key = String(sessionId ?? '');
      const at = now();
      // Rework #4 (D-9): at most one step picture every STEP_SNAPSHOT_MIN_GAP_MS.
      if (at - (state.lastStepAt.get(key) ?? 0) < STEP_SNAPSHOT_MIN_GAP_MS) return;
      // The first picture of a session is its Start moment; the rest are Steps.
      const hasStart = [...state.snapshots.values()].some((r) => (r.kind === 'start' || r.kind === 'step') && String(r.sessionId ?? '') === key);
      const rec = captureSnapshot(hasStart ? 'step' : 'start', { sessionId, callId, caption: state.stream.title, changeGate: true, capSteps: true });
      if (rec) { state.lastStepAt.set(key, at); if (callId) { /* remembered via callId */ } }
      return;
    }
    // A failed step still gets a picture: the person sees what the error left on screen.
    if (isError) captureSnapshot('error', { sessionId: sessionIdOf(exec), callId, caption: state.stream.title || 'After an error' });
  }

  // Desktop lane: a picture of the desktop after a desktop tool call (snapshot only;
  // there is no takeover for the desktop lane).
  function afterDesktopStep(exec, result) {
    const s = getSettings() || {};
    if (s.snapshotsEnabled === false || s.snapshotAfterSteps === false) return null;
    const extra = { sessionId: sessionIdOf(exec), callId: callIdOf(exec), caption: 'Desktop' };
    return captureDesktopSnapshot(result?.isError === true ? 'desktop-error' : 'desktop-step', extra);
  }

  function captureDesktopSnapshot(kind = 'desktop-step', extra = {}) {
    const s = getSettings() || {};
    if (s.snapshotsEnabled === false) return null;
    if (typeof options.desktopCapture !== 'function') return null;
    try {
      ensureDirs();
      const id = randomBytes(12).toString('hex');
      const file = join(snapsDir, `${id}.png`);
      const ok = options.desktopCapture(file);
      if (!ok || !existsSync(file) || statSync(file).size < 100) { try { unlinkSync(file); } catch { /* none */ } return null; }
      return remember({ id, sessionId: extra.sessionId ?? state.lease?.sessionId ?? null, kind, callId: extra.callId ?? null, caption: scrubCaption(extra.caption ?? 'Desktop'), file, mime: 'image/png', w: null, h: null, takenAt: now(), source: 'desktop' });
    } catch (error) { log('desktop snapshot failed: ' + (error?.message ?? error)); return null; }
  }

  // Latest snapshot taken for one tool call (the approval/question correlation key).
  function snapForCall(callId, kindPrefix = '') {
    if (!callId) return null;
    const list = [...state.snapshots.values()].filter((r) => r.callId === callId && String(r.id) && (!kindPrefix || String(r.kind).startsWith(kindPrefix)));
    list.sort((a, b) => b.takenAt - a.takenAt);
    return list[0] ?? null;
  }

  function stopStream() {
    const hadStream = Boolean(state.stream.enabled || state.stream.ws);
    const lane = state.stream.lane || state.lane;
    state.stream.wanted = false;
    state.streamGen += 1;
    if (state.stream.timer) { clearTimeout(state.stream.timer); state.stream.timer = null; }
    try { state.stream.ws?.close(); } catch { /* closed */ }
    state.stream.ws = null; state.stream.connected = false; state.stream.screencasting = false; state.stream.enabled = false; state.stream.port = null;
    cancelBlankPending();
    state.stream.lastRealTabId = null; state.stream.blankRecover = null; state.stream.activeTabId = ''; state.stream.lastBrowserTool = ''; state.stream.lastBrowserToolAt = 0;
    try { if (hadStream) cli(['stream', 'disable', '--json'], 4000, lane); } catch { /* best effort */ }
  }

  /* ---------------------------------------------------------------- lease */

  function leaseActive() {
    const lease = state.lease;
    if (!lease) return null;
    if (now() >= lease.expiresAt) {
      state.lease = null;
      audit({ type: 'lease.expire', sessionId: lease.sessionId });
      broadcast('lease', leasePublic());
      return null;
    }
    return lease;
  }

  function leasePublic() {
    const lease = leaseActive();
    return lease ? { mode: 'user', sessionId: lease.sessionId, since: lease.since, expiresAt: lease.expiresAt } : { mode: 'view' };
  }

  function holdTtl() {
    const s = getSettings() || {};
    return clampNumber(s.userHoldTimeoutSec, 15, 1800, DEFAULT_USER_HOLD_SEC) * 1000;
  }

  function takeControl(sessionId) {
    if (sessionId === '') sessionId = null;
    // 3.2.3: control is only ever taken of the conversation (and lane) the hub shows.
    if (sessionId != null && state.conversationId != null && String(sessionId) !== String(state.conversationId)) return { ok: false, error: 'not_the_shown_conversation', lease: leasePublic() };
    const current = leaseActive();
    if (current && current.sessionId !== sessionId) return { ok: false, error: 'other_session_in_control', lease: leasePublic() };
    const ttl = holdTtl();
    const shownLane = state.stream.lane || state.lane;
    const lease = current ?? { sessionId: sessionId ?? null, token: randomBytes(16).toString('hex'), since: now() };
    lease.lastSeen = now();
    lease.expiresAt = Math.min(now() + ttl, lease.since + 15 * 60 * 1000);
    lease.lane = shownLane;
    state.lease = lease;
    if (state.prompt && (state.prompt.sessionId === sessionId || sessionId == null)) { state.prompt.controlled = true; state.prompt.controlSince ??= now(); state.prompt.extend?.(ttl); }
    audit({ type: current ? 'lease.refresh' : 'lease.take', sessionId: lease.sessionId, expiresAt: lease.expiresAt });
    broadcast('lease', leasePublic());
    return { ok: true, lease: { ...leasePublic(), token: lease.token } };
  }

  function releaseLease(sessionId, token) {
    const lease = leaseActive();
    if (!lease) return { ok: true, lease: leasePublic() };
    if (sessionId != null && lease.sessionId !== sessionId) return { ok: false, error: 'not_yours', lease: leasePublic() };
    if (token !== undefined && token !== null && token !== '' && token !== lease.token) return { ok: false, error: 'bad_token', lease: leasePublic() };
    state.lease = null;
    audit({ type: 'lease.release', sessionId: lease.sessionId });
    broadcast('lease', leasePublic());
    return { ok: true, lease: leasePublic() };
  }

  // The tools/execute gate: a refusal text while a person holds the browser.
  function holdRefusal(sessionId) {
    return holdMessage(sessionId, leaseActive());
  }

  function pruneInputRate() {
    const cutoff = now() - 1000;
    while (state.inputTimes.length && state.inputTimes[0] < cutoff) state.inputTimes.shift();
  }

  function forwardInput(sessionId, token, evt) {
    const lease = leaseActive();
    if (!lease) return { ok: false, error: 'not_in_control' };
    if (sessionId != null && lease.sessionId !== sessionId) return { ok: false, error: 'not_yours' };
    if (!token || token !== lease.token) return { ok: false, error: 'bad_token' };
    if (lease.lane !== undefined && lease.lane !== (state.stream.lane || state.lane)) return { ok: false, error: 'lane_changed' };
    const ws = state.stream.ws;
    if (!ws || ws.readyState !== 1) return { ok: false, error: 'stream_not_connected' };
    pruneInputRate();
    if (state.inputTimes.length >= INPUT_RATE_LIMIT) return { ok: false, error: 'rate_limited' };
    // The page is the frame's own device size (CSS px). The stream status viewport can
    // lag or disagree with the frame; the frame metadata is what the picture shows.
    const bounds = { w: state.frame?.meta?.deviceWidth ?? state.stream.viewport?.w, h: state.frame?.meta?.deviceHeight ?? state.stream.viewport?.h };
    const validated = validateInputEvent(evt, bounds);
    if (validated.error) return { ok: false, error: validated.error };
    try { ws.send(JSON.stringify(validated.event)); } catch { return { ok: false, error: 'send_failed' }; }
    state.inputTimes.push(now());
    const ev = validated.event;
    // Never log what a person types: single-character keys are recorded as "char" only;
    // named keys (Enter, Tab, Backspace…) are kept. Text values are never logged.
    if (ev.eventType !== 'mouseMoved') audit({ type: 'input', eventType: ev.eventType, x: ev.x ?? null, y: ev.y ?? null, button: ev.button ?? null, clickCount: ev.clickCount ?? null, key: typeof ev.key === 'string' && ev.key.length > 1 ? ev.key : null, keyClass: typeof ev.key === 'string' ? (ev.key.length > 1 ? 'named' : 'char') : null, deltaY: ev.deltaY ?? null });
    lease.lastSeen = now();
    lease.expiresAt = Math.min(now() + holdTtl(), lease.since + 15 * 60 * 1000);
    lease.inputs = (lease.inputs ?? 0) + 1;
    if (state.prompt && state.prompt.controlled && (state.prompt.sessionId === sessionId || state.prompt.sessionId == null)) state.prompt.extend?.(holdTtl());
    return { ok: true };
  }

  /* -------------------------------------------------------------- prompts */

  // Exact labels and order for an approval: Yes — do it first, then No — cancel.
  function promptChoices(p) {
    if (p.kind === 'approval') return [{ value: 'yes', label: 'Yes — do it', primary: true }, { value: 'no', label: 'No — cancel' }];
    return [{ value: 'done', label: 'I\u2019m done' }, { value: 'cancel', label: 'Skip' }];
  }
  function promptPublic() {
    const p = state.prompt;
    if (!p) return null;
    const sn = p.snapId ? getSnapshot(p.snapId) : null;
    return { id: p.id, kind: p.kind, reason: p.reason, title: p.title, detail: p.detail ?? '', sessionId: p.sessionId, callId: p.callId ?? null, createdAt: p.createdAt, expiresAt: p.expiresAt, controlled: Boolean(p.controlled), snapId: p.snapId ?? null, snapUrl: p.snapId ? withToken(`${LIVE_PREFIX}/snap/${p.snapId}`) : null, pictureAt: sn ? sn.takenAt : null, snapError: p.snapError ?? null, freshMs: p.freshMs ?? APPROVAL_FRESH_MS, target: p.target ?? null, choices: promptChoices(p) };
  }

  function raiseHelp({ sessionId = null, callId = null, reason, title, detail, timeoutSeconds, kind = 'request_user_help', target = null, freshMs } = {}) {
    if (state.prompt) {
      return Promise.resolve({ answer: kind === 'approval' ? 'no' : 'cancel', note: 'Another request is already waiting for the user.' });
    }
    const s = getSettings() || {};
    const seconds = clampNumber(timeoutSeconds ?? s.helpTimeoutSec, MIN_HELP_TIMEOUT_SEC, MAX_HELP_TIMEOUT_SEC, DEFAULT_HELP_TIMEOUT_SEC);
    const approval = kind === 'approval';
    let targetOut = null;
    if (target && typeof target === 'object') {
      const x = Number(target.x), y = Number(target.y);
      const label = redactText(target.label, 80);
      if (Number.isFinite(x) && Number.isFinite(y)) targetOut = { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, label };
      else if (label) targetOut = { label };
    }
    const rec = {
      id: (approval ? 'a' : 'h') + randomBytes(8).toString('hex'), kind: approval ? 'approval' : 'request_user_help', sessionId, callId: callId ? String(callId) : null,
      reason: approval ? 'approval' : normalizeReason(reason), title: redactText(title, 200) || (approval ? 'Approve an action' : 'The agent needs your help'),
      detail: redactText(detail, 500), target: targetOut, freshMs: approval ? clampNumber(freshMs, 3000, 120000, APPROVAL_FRESH_MS) : null,
      createdAt: now(), expiresAt: now() + seconds * 1000,
      snapId: null, snapError: null, controlled: false, controlSince: null,
    };
    return new Promise((resolvePromise) => {
      let settled = false;
      let timer = null;
      // While the person holds the browser for this request, the clock waits for
      // them: taking control (and each input while in control) pushes the deadline
      // out by the hold timeout. When they stop, it runs out and is a timeout again.
      rec.extend = (extraMs) => {
        if (settled) return;
        clearTimeout(timer);
        rec.expiresAt = Math.max(rec.expiresAt, now() + extraMs);
        timer = setTimeout(() => rec.resolve('timeout'), Math.max(0, rec.expiresAt - now()));
        timer.unref?.();
        audit({ type: 'prompt.extend', id: rec.id, sessionId, expiresAt: rec.expiresAt });
        broadcast('prompt', promptPublic());
      };
      rec.resolve = (answer, note) => {
        if (settled) return; settled = true;
        clearTimeout(timer);
        if (state.prompt === rec) state.prompt = null;
        const controlledMs = rec.controlSince ? Math.max(0, now() - rec.controlSince) : 0;
        // A prompt that ends (answer, cancel, timeout) while the person still holds
        // the browser hands it back: done, skipped, timed out or closed all release the lease.
        if (state.lease && state.lease.sessionId === rec.sessionId) releaseLease(null, undefined);
        const outcome = { id: rec.id, sessionId, callId: rec.callId ?? null, kind: rec.kind, reason: rec.reason, title: rec.title, answer, seconds: Math.round((now() - rec.createdAt) / 1000), controlledMs, endedAt: now() };
        state.lastHelp = outcome;
        if (rec.callId) { state.helpByCall.set(rec.callId, outcome); if (state.helpByCall.size > 40) { const oldest = state.helpByCall.keys().next().value; state.helpByCall.delete(oldest); } }
        // "After you": the page as the person left it, tied to this request's call.
        if (answer === 'done') { try { captureSnapshot('after', { sessionId, callId: rec.callId ?? null, caption: 'After you' }); } catch { /* best effort */ } }
        audit({ type: 'prompt.resolve', id: rec.id, sessionId, answer, seconds: outcome.seconds, controlledMs });
        broadcast('help', { ...outcome, line: helpOutcomeLine(outcome) });
        broadcast('prompt', { id: rec.id, cleared: true });
        resolvePromise({ answer, note: note ?? '', controlledMs });
      };
      state.prompt = rec;
      audit({ type: 'prompt.raise', id: rec.id, sessionId, reason: rec.reason, title: rec.title });
      broadcast('prompt', promptPublic());
      // Snapshot for the card: from the live frame when fresh, else the CLI.
      Promise.resolve().then(() => {
        if (state.prompt !== rec) return;
        const snap = captureSnapshot(rec.kind === 'approval' ? 'approval' : 'request_user_help', { sessionId, caption: rec.title });
        if (snap && state.prompt === rec) { rec.snapId = snap.id; rec.snapError = null; broadcast('prompt', promptPublic()); }
        else if (!snap && state.prompt === rec) {
          // Rework #4 (D-10): say why there is no picture instead of waiting forever.
          const st = getSettings() || {};
          rec.snapError = (st.snapshotsEnabled === false || st.pixelTools === false) ? 'screenshots_off' : 'capture_failed';
          audit({ type: 'prompt.snapshot_failed', id: rec.id, reason: rec.snapError });
          broadcast('prompt', promptPublic());
        }
      }).catch(() => {});
      timer = setTimeout(() => rec.resolve('timeout'), seconds * 1000);
      timer.unref?.();
    });
  }

  // Take a fresh picture for the prompt that is waiting, and broadcast it. The
  // approval question stays open: a refreshed picture is asked again, never
  // taken as a yes.
  function refreshPromptSnapshot(id) {
    const p = state.prompt;
    if (!p || (id && p.id !== String(id))) return { ok: false, error: 'no_such_prompt' };
    const snap = captureSnapshot(p.kind === 'approval' ? 'approval' : 'request_user_help', { sessionId: p.sessionId, caption: p.title });
    if (!snap) {
      const code = getSettings().snapshotsEnabled === false || getSettings().pixelTools === false ? 'screenshots_off' : 'capture_failed';
      if (state.prompt === p) { p.snapError = code; broadcast('prompt', promptPublic()); }
      return { ok: false, error: code };
    }
    if (state.prompt !== p) return { ok: false, error: 'no_such_prompt' };
    p.snapId = snap.id; p.snapError = null;
    audit({ type: 'prompt.snapshot', id: p.id, snapId: snap.id });
    broadcast('prompt', promptPublic());
    return { ok: true, prompt: promptPublic() };
  }

  function answerPrompt(id, answer, note) {
    const p = state.prompt;
    if (!p || p.id !== String(id ?? '')) return { ok: false, error: 'no_such_prompt' };
    const cleanNote = typeof note === 'string' ? redactText(note, 300) : '';
    if (p.kind === 'approval') {
      // Only the two buttons are answers. 'yes' needs a fresh picture when
      // snapshots are on: a stale picture turns Yes off and the question is
      // asked again after a fresh picture is taken. A timeout never comes here.
      if (answer !== 'yes' && answer !== 'no') return { ok: false, error: 'bad_answer' };
      if (answer === 'yes') {
        const s = getSettings() || {};
        const snapshotsOn = s.snapshotsEnabled !== false && s.pixelTools !== false;
        if (snapshotsOn) {
          const sn = p.snapId ? getSnapshot(p.snapId) : null;
          const age = sn ? now() - Number(sn.takenAt || 0) : Infinity;
          const freshMs = p.freshMs ?? APPROVAL_FRESH_MS;
          // Rework #4 (D-10): a capture that failed falls back to a text-only approval
          // (the prompt stays answerable); a stale picture still turns Yes off.
          const captureFailed = p.snapError === 'capture_failed';
          if ((!sn || age > freshMs) && !captureFailed) {
            audit({ type: 'approval.stale', id: p.id, ageMs: Number.isFinite(age) ? age : null, freshMs });
            return { ok: false, error: 'stale_picture', ageMs: Number.isFinite(age) ? age : null, freshMs };
          }
        }
      }
      p.resolve(answer, cleanNote);
      return { ok: true, answer };
    }
    // Only a person's answer ends a prompt. Timeout is a separate path and is
    // never an approval; an unknown answer changes nothing.
    if (answer !== 'done' && answer !== 'cancel') return { ok: false, error: 'bad_answer' };
    p.resolve(answer, cleanNote);
    return { ok: true, answer };
  }

  async function handleHelpCall(exec) {
    const args = parseArgs(exec?.arguments);
    followConversation(exec, { why: 'help' });
    if (getSettings().liveViewEnabled !== false && state.stream.wanted === false) startStream();
    const title = redactText(args.prompt ?? args.title ?? 'The agent needs your help', 200);
    const detail = redactText(args.detail ?? '', 500);
    // The call's arguments are audited with secret-named fields redacted, never raw.
    audit({ type: 'prompt.call', tool: HELP_TOOL_NAME, callId: callIdOf(exec), args: redactArgs(args) });
    const res = await raiseHelp({ sessionId: sessionIdOf(exec), callId: callIdOf(exec), reason: args.reason, title, detail, timeoutSeconds: args.timeoutSeconds });
    let text;
    if (res.answer === 'done') {
      const mins = res.controlledMs ? ` The person had control for about ${Math.max(1, Math.round(res.controlledMs / 60000))} min.` : '';
      text = `Finished: the person completed "${title}"${res.note ? ' — their note: ' + res.note : ''}.${mins} Take a fresh snapshot with agent_browser_snapshot before your next action, then verify the result.`;
    } else if (res.answer === 'cancel') {
      text = `Cancelled: the person declined or closed the request "${title}". Do not repeat it; ask again only if still needed.`;
    } else {
      text = `Timed out waiting for the person ("${title}"). Nobody answered and nothing was approved — do not treat silence as a yes. Ask again only if still needed.`;
    }
    return { content: [{ type: 'text', text }], isError: false };
  }

  // Our own approval prompt: the browser lane calls agent_browser_request_approval
  // before an action it should not take alone. The host answers the call itself.
  async function handleApprovalCall(exec) {
    const args = parseArgs(exec?.arguments);
    followConversation(exec, { why: 'approval' });
    if (getSettings().liveViewEnabled !== false && state.stream.wanted === false) startStream();
    const action = redactText(args.action ?? args.prompt ?? args.title ?? 'Approve an action', 200);
    const changes = redactText(args.changes ?? args.detail ?? '', 300);
    const targetLabel = redactText(args.targetLabel ?? '', 80);
    audit({ type: 'prompt.call', tool: APPROVAL_TOOL_NAME, callId: callIdOf(exec), args: redactArgs(args) });
    const tx = Number(args.targetX), ty = Number(args.targetY);
    const target = (Number.isFinite(tx) && Number.isFinite(ty)) ? { x: tx, y: ty, label: targetLabel } : (targetLabel ? { label: targetLabel } : null);
    const detail = changes || (targetLabel ? 'Target: ' + targetLabel : '');
    const res = await raiseHelp({ sessionId: sessionIdOf(exec), callId: callIdOf(exec), kind: 'approval', reason: 'approval', title: action, detail, timeoutSeconds: args.timeoutSeconds, target });
    let text;
    if (res.answer === 'yes') text = `Approved: the person pressed "Yes — do it" for "${action}". This approval covers only that one action: do it now, then call agent_browser_snapshot to check the result.`;
    else if (res.answer === 'no') text = `Declined: the person pressed "No — cancel" for "${action}". Nothing was approved — do not do it.`;
    else text = `Timed out waiting for the person ("${action}"). Nobody answered and nothing was approved — do not treat silence as a yes. Do not do it; ask again only if still needed.`;
    return { content: [{ type: 'text', text }], isError: false };
  }

  /* ------------------------------------------- approval / question watchers */

  function reqInfo(request) {
    if (!request || typeof request !== 'object') return {};
    const sessionId = request.session?.id ?? request.sessionId ?? request.agent?.session?.id ?? null;
    const callId = request.callId ?? request.call?.id ?? request.toolCallId ?? request.wait?.callId ?? request.wait?.toolCallId ?? null;
    const toolName = request.toolName ?? request.tool?.name ?? request.name ?? request.wait?.toolName ?? '';
    return { sessionId, callId, toolName };
  }

  function noteApproval(request, active) {
    if (!active) { state.approval = null; broadcast('approval', null); return; }
    const info = reqInfo(request);
    const reason = oneLine(request?.displayReason ?? request?.reason ?? '', 200);
    const desktop = /arya_desktop/i.test(String(info.toolName || '')) || /desktop/i.test(String(request?.lane ?? ''));
    const rec = { ...info, reason, desktop, at: now(), snapId: null };
    state.approval = rec;
    audit({ type: 'approval.seen', sessionId: info.sessionId, callId: info.callId, toolName: info.toolName, desktop });
    broadcast('approval', approvalPublic());
    Promise.resolve().then(() => {
      let snap = null;
      if (desktop) snap = captureDesktopSnapshot('desktop-approval', { sessionId: info.sessionId, callId: info.callId });
      if (!snap) snap = captureSnapshot('approval', { sessionId: info.sessionId, callId: info.callId, caption: state.stream.title });
      if (!snap) snap = captureDesktopSnapshot('desktop-approval', { sessionId: info.sessionId, callId: info.callId });
      if (snap && state.approval === rec) { rec.snapId = snap.id; audit({ type: 'approval.snapshot', callId: info.callId, snapId: snap.id, kind: snap.kind }); broadcast('approval', approvalPublic()); }
    }).catch(() => {});
  }

  function approvalPublic() {
    const a = state.approval;
    if (!a) return null;
    return { ...a, snapUrl: a.snapId ? withToken(`${LIVE_PREFIX}/snap/${a.snapId}`) : null };
  }

  function questionPublic() {
    const q = state.question;
    if (!q) return null;
    return { ...q, snapId: q.snapId ?? null, snapUrl: q.snapId ? withToken(`${LIVE_PREFIX}/snap/${q.snapId}`) : null };
  }

  function noteQuestion(request, active) {
    if (!active) { state.question = null; broadcast('question', null); return; }
    const info = reqInfo(request);
    const rec = { sessionId: info.sessionId, callId: info.callId, at: now(), snapId: null };
    state.question = rec;
    audit({ type: 'question.seen', sessionId: info.sessionId, callId: info.callId });
    broadcast('question', questionPublic());
    Promise.resolve().then(() => {
      let snap = captureSnapshot('ask_user_question', { sessionId: info.sessionId, callId: info.callId, caption: state.stream.title });
      if (!snap) snap = captureDesktopSnapshot('desktop-question', { sessionId: info.sessionId, callId: info.callId });
      if (snap && state.question === rec) { rec.snapId = snap.id; audit({ type: 'question.snapshot', callId: info.callId, snapId: snap.id, kind: snap.kind }); broadcast('question', questionPublic()); }
    }).catch(() => {});
  }

  /* ------------------------------------------------------------- viewers */

  function sendEvent(viewer, event, data) {
    try { viewer.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { /* gone */ }
  }
  function broadcast(event, data) {
    for (const viewer of [...state.viewers]) sendEvent(viewer, event, data);
  }

  function publicState(sessionId = null) {
    const s = getSettings() || {};
    return {
      ok: true, at: now(), version, sessionId,
      lease: leasePublic(),
      live: streamPublicFor({ sessionId }),
      snapshot: publicSnap(state.lastSnapshot && viewerSeesSnapshot({ sessionId }, state.lastSnapshot) ? state.lastSnapshot : ([...state.snapshots.values()].filter((rec) => viewerSeesSnapshot({ sessionId }, rec)).slice(-1)[0] ?? null)),
      prompt: promptPublic(),
      approval: approvalPublic(),
      question: questionPublic(),
      help: state.lastHelp ? { ...state.lastHelp, line: helpOutcomeLine(state.lastHelp) } : null,
      snapshots: [...state.snapshots.values()].filter((rec) => viewerSeesSnapshot({ sessionId }, rec)).slice(-6).reverse().map(publicSnap),
      capabilities: { snapshots: s.snapshotsEnabled !== false && s.pixelTools !== false, liveView: s.liveViewEnabled !== false, screenshots: s.pixelTools !== false, desktopTakeover: false, desktopSnapshots: typeof options.desktopCapture === 'function' && s.snapshotsEnabled !== false, holdTimeoutSec: Math.round(holdTtl() / 1000), helpTimeoutSec: clampNumber(s.helpTimeoutSec, MIN_HELP_TIMEOUT_SEC, MAX_HELP_TIMEOUT_SEC, DEFAULT_HELP_TIMEOUT_SEC) },
    };
  }

  /* ------------------------------------------------------------- routing */

  function json(res, code, body) {
    try {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify(body));
    } catch { /* gone */ }
  }

  function readBody(req, limit = 65536) {
    return new Promise((resolvePromise, reject) => {
      let size = 0; const chunks = [];
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > limit) { reject(new Error('too_large')); try { req.destroy(); } catch { /* gone */ } return; }
        chunks.push(chunk);
      });
      req.on('end', () => { try { resolvePromise(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (error) { reject(error); } });
      req.on('error', reject);
    });
  }

  function serveFile(res, rec) {
    try {
      const bytes = readFileSync(rec.file);
      res.writeHead(200, { 'Content-Type': rec.mime, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Length': bytes.length });
      res.end(bytes);
    } catch { json(res, 404, { ok: false, error: 'snap_gone' }); }
  }

  function handleRequest(req, res, peer) {
    // Security guard for every live route: loopback peer, loopback Host, same Origin.
    const guard = sameOriginRequest(req);
    if (!guard.ok) return json(res, 403, { ok: false, error: guard.error });
    let url;
    try { url = new URL(String(req?.url ?? '/'), 'http://127.0.0.1'); } catch { return json(res, 400, { ok: false, error: 'bad_url' }); }
    const pathname = url.pathname;
    if (!pathname.startsWith(LIVE_PREFIX)) return json(res, 404, { ok: false, error: 'not_live' });
    const sub = pathname.slice(LIVE_PREFIX.length) || '/';
    const method = String(req.method ?? 'GET').toUpperCase();
    const sessionId = url.searchParams.get('session') || null;

    // The one bootstrap route: the same-origin renderer reads this app-session's
    // capability token here. A cross-origin page cannot read the response, and the
    // origin/host guard above refuses its requests before this line.
    if (sub === '/capability') {
      if (method !== 'GET') return json(res, 405, { ok: false, error: 'method_not_allowed' });
      // 3.2.1 (G-02): the token is issued only to the AryaCode renderer's own
      // same-origin fetch; a top-level navigation or foreign page gets nothing.
      const boot = rendererBootstrapRequest(req, peer);
      if (!boot.ok) return json(res, 403, { ok: false, error: boot.error });
      return json(res, 200, { ok: true, token: capToken });
    }
    // Every other live route needs the capability token (header or ?token=).
    if (!tokenFor(tokenFrom(req, url))) return json(res, 401, { ok: false, error: 'token_required' });

    if (method === 'GET' && sub === '/state') {
      if (getSettings().liveViewEnabled !== false && state.viewers.size === 0) { /* state polls do not start the stream */ }
      return json(res, 200, publicState(sessionId));
    }
    if (method === 'GET' && sub === '/panel') {
      try {
        const html = readFileSync(panelFile, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end(html);
      } catch { return json(res, 500, { ok: false, error: 'panel_missing' }); }
    }
    if (method === 'GET' && sub === '/stream') {
      const s = getSettings() || {};
      try {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write('retry: 1500\n\n');
      } catch { return; }
      const viewer = { res, sessionId };
      state.viewers.add(viewer);
      sendEvent(viewer, 'hello', publicState(sessionId));
      // 3.2.3: only a viewer of the conversation the hub follows gets its picture.
      if (state.frame && viewerMatches(viewer)) sendEvent(viewer, 'frame', frameEvent());
      const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* gone */ } }, 15000);
      ping.unref?.();
      const cleanup = () => { clearInterval(ping); state.viewers.delete(viewer); };
      req.on('close', cleanup); res.on('close', cleanup); res.on('error', cleanup);
      // 3.2.3: opening a live card never starts a stream on its own: the stream is
      // started by the browser call of the conversation it belongs to (lane routing).
      // A standalone panel with no conversation yet keeps the old auto-start.
      if (s.liveViewEnabled !== false && s.pixelTools !== false && state.conversationId == null && !state.stream.wanted) startStream(state.lane);
      return;
    }
    if (method === 'GET' && sub === '/frame') {
      const f = state.frame;
      if (!f || !viewerMatches({ sessionId })) { try { res.writeHead(204, { 'Cache-Control': 'no-store' }); return res.end(); } catch { return; } }
      try {
        const bytes = Buffer.from(f.data, 'base64');
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Aria-Seq': String(f.seq ?? ''), 'X-Aria-Lane': encodeURIComponent(f.lane ?? state.lane), 'X-Aria-Gen': String(state.streamGen) });
        return res.end(bytes);
      } catch { return; }
    }
    if (method === 'GET' && sub.startsWith('/snap/')) {
      const rec = getSnapshot(sub.slice('/snap/'.length));
      if (!rec) return json(res, 404, { ok: false, error: 'no_such_snapshot' });
      return serveFile(res, rec);
    }
    if (method === 'GET' && sub === '/snap-of') {
      const rec = snapForCall(url.searchParams.get('callId') || '', url.searchParams.get('kind') || '');
      return json(res, 200, { ok: true, snapshot: rec ? publicSnap(rec) : null });
    }
    if (method === 'GET' && sub === '/help-of') {
      const cid = url.searchParams.get('callId') || '';
      const outcome = cid ? state.helpByCall.get(cid) : null;
      return json(res, 200, { ok: true, help: outcome ? { ...outcome, line: helpOutcomeLine(outcome) } : null });
    }
    if (method === 'GET' && sub === '/snaps') {
      return json(res, 200, { ok: true, snapshots: [...state.snapshots.values()].filter((rec) => !sessionId || rec.sessionId === sessionId).slice(-24).reverse().map(publicSnap) });
    }
    if (method !== 'POST') return json(res, 405, { ok: false, error: 'method_not_allowed' });

    return readBody(req).then((body) => {
      const sess = body?.session ?? sessionId ?? null;
      if (sub === '/control') {
        if (body?.action === 'take') return json(res, 200, takeControl(sess));
        if (body?.action === 'release') return json(res, 200, releaseLease(sess, body?.token));
        if (body?.action === 'heartbeat') {
          const lease = leaseActive();
          if (!lease || lease.sessionId !== sess) return json(res, 200, { ok: false, error: 'not_in_control', lease: leasePublic() });
          lease.lastSeen = now(); lease.expiresAt = Math.min(now() + holdTtl(), lease.since + 15 * 60 * 1000);
          return json(res, 200, { ok: true, lease: leasePublic() });
        }
        return json(res, 400, { ok: false, error: 'bad_action' });
      }
      if (sub === '/input') return json(res, 200, forwardInput(sess, body?.token, body?.event ?? body?.message));
      if (sub === '/prompt-answer') return json(res, 200, answerPrompt(body?.id, body?.answer, body?.note));
      if (sub === '/snapshot') {
        const waiting = state.prompt && (!body?.promptId || state.prompt.id === String(body.promptId)) ? state.prompt : null;
        if (waiting) { const r = refreshPromptSnapshot(waiting.id); return json(res, r.ok ? 200 : 409, r); }
        const rec = captureSnapshot('manual', { sessionId: sess, caption: body?.caption ?? '' });
        return json(res, rec ? 200 : 409, rec ? { ok: true, snapshot: publicSnap(rec) } : { ok: false, error: getSettings().snapshotsEnabled === false || getSettings().pixelTools === false ? 'screenshots_off' : 'capture_failed' });
      }
      return json(res, 404, { ok: false, error: 'not_found' });
    }).catch((error) => json(res, 400, { ok: false, error: String(error?.message ?? error) }));
  }

  function close() {
    for (const viewer of [...state.viewers]) { try { viewer.res.end(); } catch { /* gone */ } }
    state.viewers.clear();
    if (state.prompt) state.prompt.resolve('cancel', 'The plugin stopped.');
    if (state.lease) { state.lease = null; try { audit({ type: 'lease.release', sessionId: null, reason: 'closed' }); } catch { /* closed */ } }
    if (state.stream.wanted) stopStream();
  }

  return {
    state,
    handleRequest, handler: handleRequest,
    startStream, stopStream, noteBrowserStep, afterBrowserStep, afterDesktopStep,
    captureSnapshot, captureDesktopSnapshot, getSnapshot, snapForCall,
    takeControl, releaseLease, leaseActive, leasePublic, holdRefusal, forwardInput,
    raiseHelp, answerPrompt, handleHelpCall, handleApprovalCall, refreshPromptSnapshot,
    noteApproval, noteQuestion,
    publicState,
    capabilityToken: () => capToken,
    close,
    audit,
    dirs: { liveDir, snapsDir },
    _test: { setFrame(frame) { state.frame = frame; }, setLease(lease) { state.lease = lease; }, setWs(ws) { state.stream.ws = ws; state.stream.connected = Boolean(ws); state.stream.viewport = state.stream.viewport ?? { w: 1280, h: 720 }; }, emitStream(msg) { handleStreamMessage(msg); } },
  };
}

/* ------------------------------------------------------------- utilities */

export function parseArgs(value) {
  if (typeof value === 'string') { try { const p = JSON.parse(value); return p && typeof p === 'object' ? p : {}; } catch { return {}; } }
  return value && typeof value === 'object' ? value : {};
}

export function sessionIdOf(exec) {
  return exec?.agent?.session?.id ?? exec?.session?.id ?? exec?.sessionId ?? exec?.agent?.sessionId ?? null;
}

// One plain line for a settled request_user_help row.
export function helpOutcomeLine(rec) {
  if (!rec) return '';
  const mins = rec.controlledMs > 0 ? Math.max(1, Math.round(rec.controlledMs / 60000)) : 0;
  if (rec.kind === 'approval') {
    if (rec.answer === 'yes') return 'Approved — Yes, do it';
    if (rec.answer === 'no') return 'Declined — nothing was approved';
    return 'Timed out — nothing was approved';
  }
  if (rec.answer === 'done') return mins > 0 ? `You had control · ${mins} min · then Arya continued` : 'Finished — Arya continued';
  if (rec.answer === 'cancel') return 'Skipped — nothing was approved';
  return 'Timed out — nothing was approved';
}

export function callIdOf(exec) {
  return exec?.callId ?? exec?.call?.id ?? exec?.toolCallId ?? null;
}

export { readdirSync as _readdirSync };
