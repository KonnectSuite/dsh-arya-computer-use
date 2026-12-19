// Host-side activity tracking for dsh-arya-computer-use. Derived from
// dsh-computer-use-win (MIT): the host knows turn boundaries, the stdio
// adapter only knows individual calls, so the lease lives here. Publishes
// activity.json (read by TakeoverControl for the overlay/indicator/Esc-kill)
// and enforces the driver lock: one conversation drives the desktop at a time.
import { atomicJson, STOPPED } from './takeover.mjs';

export function isDesktopTool(name = '') {
  // The lanes are Vercel's own MCP servers: desktop tools are named desktop_*.
  return /^mcp__arya_desktop__desktop_[a-z_]+$/.test(name);
}

// 3.0: the browser lane is part of the same control surface - its agent_browser_*
// tools and vault_fill (the one vault tool that drives that browser) count for
// the driver lock, the progress panel and the Esc stop. vault_list / vault_get /
// vault_learn are local vault reads and proposals: they neither show the
// indicator nor hold the lock.
// 3.0.1: the on-screen overlay (indicator, framed window, progress panel) only
// follows work the person can see: every desktop call, and a browser call only
// while that lane is visible (Headed on, attached to their own browser over CDP,
// or AGENT_BROWSER_HEADED set for this host). Headless browser work is invisible
// by design and never arms the overlay.
export function isBrowserTool(name = '') {
  return /^mcp__arya_browser__(?:agent_browser_[a-z_]+|vault_fill)$/.test(name);
}
export function browserLaneVisible(settings = {}, env = {}) {
  if (settings?.browserHeaded === true) return true;
  if (String(settings?.browserCdp ?? '').trim()) return true;
  const headed = String(env?.AGENT_BROWSER_HEADED ?? '').trim().toLowerCase();
  return headed === '1' || headed === 'true' || headed === 'yes' || headed === 'on';
}
export function isVisibleCall(name = '', settings = {}, env = {}) {
  if (isDesktopTool(name)) return true;
  if (isBrowserTool(name)) return browserLaneVisible(settings, env);
  return false;
}
export function isComputerUseTool(name = '') {
  return isDesktopTool(name) || isBrowserTool(name);
}

export const ACTIVITY_IDLE_MS = 30000;
// After a turn ends the overlay keeps its last state this long, so the user
// can read the result without raising the DSH window.
export const PROGRESS_LINGER_MS = 20000;
// Bounded history: the most recent steps, older steps keep only the tail of
// their text, the current step keeps more.
const MAX_STEPS = 24, MAX_ACTIONS = 6, OLD_STEP_TEXT = 400, CURRENT_TEXT = 1200, INTENT_TEXT = 300;

const callArguments = value => {
  if (typeof value === 'string') try { return JSON.parse(value); } catch { return {}; }
  return value && typeof value === 'object' ? value : {};
};
const shortName = name => String(name ?? '').replace(/^mcp__arya_desktop__/, '').replace(/^mcp__arya_browser__agent_browser_/, '').replace(/^mcp__arya_browser__/, '');
const cleanText = text => text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
const tail = (text, limit) => text.length > limit ? '…' + text.slice(-(limit - 1)) : text;

// Plain-language names for what a call does. They come from the tool name and
// the shape of the call, never from values: no typed text, URLs, selectors or
// coordinates.
// Vercel agent-desktop MCP tool names (desktop_*): the tool's own command.
const LABELS = {
  desktop_snapshot: 'read window content', desktop_find: 'find elements', desktop_get: 'read element', desktop_is: 'check element state',
  desktop_click: 'click element', desktop_double_click: 'double-click element', desktop_right_click: 'right-click element', desktop_triple_click: 'triple-click element',
  desktop_focus: 'focus element', desktop_set_value: 'set value', desktop_clear: 'clear field', desktop_type: 'type text', desktop_press: 'press keys',
  desktop_scroll: 'scroll', desktop_scroll_to: 'scroll to element', desktop_select: 'select option', desktop_check: 'check element', desktop_uncheck: 'uncheck element',
  desktop_toggle: 'toggle element', desktop_expand: 'expand element', desktop_collapse: 'collapse element',
  desktop_hover: 'hover element', desktop_drag: 'drag', desktop_mouse_move: 'move pointer', desktop_mouse_click: 'click pointer', desktop_mouse_wheel: 'scroll wheel',
  desktop_key_down: 'hold key', desktop_key_up: 'release key',
  desktop_list_windows: 'list windows', desktop_list_apps: 'list apps', desktop_list_surfaces: 'list surfaces', desktop_list_displays: 'list displays',
  desktop_launch: 'launch app', desktop_close_app: 'close app', desktop_focus_window: 'focus window', desktop_resize_window: 'resize window', desktop_move_window: 'move window',
  desktop_minimize: 'minimize window', desktop_maximize: 'maximize window', desktop_restore: 'restore window', desktop_open_system_surface: 'open system surface',
  desktop_wait: 'wait', desktop_screenshot: 'take screenshot', desktop_status: 'read engine status',
  desktop_clipboard_get: 'read clipboard', desktop_clipboard_set: 'set clipboard', desktop_clipboard_clear: 'clear clipboard',
  desktop_batch: 'run a batch', desktop_session_start: 'start session', desktop_session_end: 'end session', desktop_skills_get: 'read guide',
  desktop_mouse_down: 'press pointer button', desktop_mouse_up: 'release pointer button',
  desktop_list_notifications: 'list notifications', desktop_dismiss_notification: 'dismiss notification', desktop_dismiss_all_notifications: 'dismiss all notifications', desktop_notification_action: 'act on a notification',
  desktop_permissions: 'read permissions', desktop_version: 'read engine version',
  desktop_skills_list: 'list engine guides', desktop_skills_path: 'locate engine guides',
  desktop_session_list: 'list sessions', desktop_session_gc: 'clean up sessions',
  desktop_cursor_overlay_enable: 'enable engine overlay', desktop_cursor_overlay_disable: 'disable engine overlay',
  desktop_trace_show: 'show engine trace', desktop_trace_export: 'export engine trace',
  desktop_sandbox_install: 'install sandbox', desktop_sandbox_create: 'create sandbox', desktop_sandbox_start: 'start sandbox', desktop_sandbox_stop: 'stop sandbox', desktop_sandbox_status: 'read sandbox status', desktop_sandbox_list: 'list sandboxes', desktop_sandbox_rm: 'remove sandbox', desktop_sandbox_exec: 'run in the sandbox',
  // 3.0: the browser lane (agent-browser 0.45.1 tools, by short name).
  open: 'open a web page', read: 'read the web page', snapshot: 'look at the web page', click: 'click in the web page', dblclick: 'double-click in the web page',
  fill: 'fill in the web page', type: 'type in the web page', press: 'send a key press to the page', keydown: 'hold a key in the page', keyup: 'release a key in the page',
  keyboard_type: 'type with the keyboard', keyboard_insert_text: 'insert text in the page', select: 'choose an option in the page', check: 'tick a page checkbox', uncheck: 'untick a page checkbox',
  scroll: 'scroll the web page', scroll_into_view: 'scroll to an element', hover: 'hover over the page', focus: 'focus a page element', drag: 'drag in the web page',
  upload: 'upload a file to the web page', download: 'download a file from the web page', wait_for_download: 'wait for the download', pdf: 'save the page as PDF',
  screenshot: 'take a page screenshot', eval: 'run a script in the page', close: 'close the browser', back: 'go back in the browser', forward: 'go forward in the browser', reload: 'reload the web page',
  tab_new: 'open a new tab', tab_list: 'list the tabs', tab_switch: 'switch tabs', tab_close: 'close a tab', tab_keep: 'keep a tab', window_new: 'open a window', frame_switch: 'switch into a frame', frame_main: 'switch to the main frame',
  wait_ms: 'wait', wait_for_selector: 'wait for an element', wait_for_text: 'wait for text', wait_for_url: 'wait for the address', wait_for_load: 'wait for the page to load', wait_for_function: 'wait for the page state',
  get_text: 'read page text', get_html: 'read page HTML', get_value: 'read a field value', get_attr: 'read an attribute', get_url: 'read the page address', get_title: 'read the page title',
  get_count: 'count page elements', get_box: 'measure a page element', get_styles: 'read element styles', is_visible: 'check if visible', is_enabled: 'check if enabled', is_checked: 'check if ticked',
  find: 'find page elements', console: 'read the browser console', errors: 'read page errors', network_requests: 'read network requests', network_request: 'read a network request',
  clipboard_read: 'read the clipboard', clipboard_write: 'write the clipboard', clipboard_copy: 'copy in the page', clipboard_paste: 'paste in the page',
  batch: 'run a page batch', diff_snapshot: 'compare page snapshots', diff_screenshot: 'compare page screenshots', diff_url: 'compare page addresses',
  confirm: 'confirm a held page action', deny: 'deny a held page action', dialog_status: 'read a page dialog', dialog_accept: 'accept a page dialog', dialog_dismiss: 'dismiss a page dialog',
  tools_profiles: 'view tool profiles', a11y: 'read accessibility', trace_start: 'start a page trace', trace_stop: 'stop the page trace', record_start: 'record the page', record_stop: 'stop recording the page',
  highlight: 'highlight a page element', inspect: 'inspect the page', mouse_move: 'move the pointer in the page', mouse_down: 'press the pointer in the page', mouse_up: 'release the pointer in the page', mouse_wheel: 'scroll the wheel in the page',
  set_viewport: 'set the viewport', set_device: 'set the device', set_geo: 'set the location', set_offline: 'set offline mode', set_headers: 'set request headers', set_credentials: 'set credentials', set_media: 'set media mode',
  storage_get: 'read site storage', storage_set: 'write site storage', storage_clear: 'clear site storage', cookies_get: 'read cookies', cookies_set: 'set cookies', cookies_clear: 'clear cookies',
  state_save: 'save browser state', state_load: 'load browser state', state_list: 'list browser state', state_clear: 'clear browser state', state_show: 'show browser state',
  auth_save: 'save a browser sign-in', auth_login: 'sign in in the browser', auth_list: 'list browser sign-ins', auth_show: 'show a browser sign-in', auth_delete: 'delete a browser sign-in',
  flow_list: 'list page flows', flow_run: 'run a saved flow', flow_steps: 'read flow steps', flow_save: 'save a page flow',
  vault_list: 'read saved sign-ins', vault_get: 'read a saved sign-in', vault_fill: 'fill a saved sign-in', vault_learn: 'propose sign-in notes',
  // DSH's own tools that often run inside a computer-use turn.
  read_image: 'view screenshot', web_search: 'search web', web_fetch: 'read web page',
};
export function actionLabel(name = '', args = {}) {
  const tool = shortName(name);
  if (tool === 'desktop_batch' || tool === 'batch') {
    const steps = Array.isArray(args.steps) ? args.steps : (Array.isArray(args.commands) ? args.commands : []);
    const kinds = [...new Set(steps.map(step => {
      const raw = String(Array.isArray(step) ? step[0] : step?.action ?? step?.command ?? '');
      return actionLabel('mcp__arya_desktop__' + (raw.startsWith('desktop_') ? raw : 'desktop_' + raw), callArguments(step?.arguments ?? step?.args));
    }).filter(Boolean))];
    return `run ${steps.length} actions${kinds.length ? ': ' + kinds.slice(0, 2).join(', ') + (kinds.length > 2 ? '…' : '') : ''}`;
  }
  return LABELS[tool] ?? LABELS['desktop_' + tool] ?? '';
}

// DSH's stop button aborts a call with a plain object ({kind:'user'}), and its
// MCP client passes that object on as the error, so the agent would read
// "Error: [object Object]". Say what happened instead.
export function readableAbort(exec, result) {
  if (!result?.isError || !exec.signal?.aborted || result.error?.message !== '[object Object]') return result;
  const message = exec.signal.reason?.kind === 'user'
    ? 'COMPUTER_USE_STOPPED_IN_DSH: The user stopped this call with the DSH stop button. Do not retry it in this turn. A new user turn, including a request to continue, can use the desktop again.'
    : 'COMPUTER_USE_CANCELLED: DSH cancelled this call before it finished.';
  return { ...result, content: [{ type: 'text', text: 'Error: ' + message }], error: { ...result.error, message } };
}

const newProgress = (startedAt = Date.now()) => ({ status: 'waiting', step: 0, tool: '', action: '', reasoning: '', reply: '', steps: [], startedAt });
// One entry per model step: the actions it took and the text DSH showed for it.
function stepEntry(progress, step) {
  let entry = progress.steps.at(-1);
  if (entry?.step === step) return entry;
  for (const old of progress.steps) { old.reasoning = tail(old.reasoning, OLD_STEP_TEXT); old.reply = tail(old.reply, OLD_STEP_TEXT); }
  entry = { step, actions: [], reasoning: '', reply: '' };
  progress.steps.push(entry);
  if (progress.steps.length > MAX_STEPS) progress.steps.splice(0, progress.steps.length - MAX_STEPS);
  return entry;
}
function addAction(progress, label) {
  const entry = stepEntry(progress, progress.step || 1), action = { label, state: 'running' };
  entry.actions.push(action);
  if (entry.actions.length > MAX_ACTIONS) entry.actions.splice(0, entry.actions.length - MAX_ACTIONS);
  progress.action = label;
  return action;
}

export function installActivity(ctx, file, { idleMs = ACTIVITY_IDLE_MS, lingerMs = PROGRESS_LINGER_MS, getSettings = () => ({}), takeover = null, env = process.env } = {}) {
  let owner, lingering, closed = false, needsPublish = true;
  // A turn's text that arrived before its first computer-use call (usually the
  // model deciding to use the desktop). Kept in memory only, per running turn,
  // and shown only if that turn starts using the desktop.
  const early = new Map();
  // The start of each step's reply, in memory only. While a reply streams the
  // file keeps its last characters so the overlay follows the end; when the
  // turn finishes, a final reply longer than that is shown from its start.
  const replyStarts = new WeakMap();
  const expireIdle = () => { if (owner && owner.pending === 0 && Date.now() - owner.lastActive >= idleMs) owner = undefined; };
  const publish = () => {
    needsPublish = true;
    expireIdle();
    if (lingering && (owner || Date.now() >= lingering.until)) lingering = undefined;
    const shown = owner ?? lingering?.owner;
    // 3.0.1: pending counts only calls the person can see: every desktop call
    // and a browser call only while its lane is visible (Headed, attached over
    // CDP, or AGENT_BROWSER_HEADED). A headless browser call still holds the
    // driver lock and stays stoppable with Esc, but never arms the overlay.
    const visiblePending = owner ? owner.visiblePending : 0;
    // Only the overlay reads this text. While the overlay is off the text
    // stays in memory, so turning it on mid-turn still shows the whole turn.
    atomicJson(file, {
      active: !!owner, sessionId: owner?.id ?? null, turn: owner?.turn ?? null, indicator: visiblePending > 0,
      expiresAt: owner ? Date.now() + 5000 : 0,
      // Visible computer-use calls in flight right now: desktop calls, or a
      // browser call whose lane shows a window. TakeoverControl arms the
      // overlay on pending > 0 and ends it when pending falls back to 0;
      // headless browser work keeps pending at 0, so no indicator, frame or
      // progress panel appears.
      pending: visiblePending,
      lane: owner?.lane ?? null,
      ...(shown && getSettings().progressOverlayEnabled !== false ? { progress: shown.progress } : {}),
      ...(!owner && lingering ? { lingerUntil: lingering.until } : {}),
    });
    needsPublish = false;
  };
  publish();
  const startOwner = (session, turn) => {
    const seed = early.get(session.id);
    early.delete(session.id);
    const progress = newProgress(seed?.turn === turn ? seed.startedAt : Date.now());
    if (seed?.turn === turn && seed.step) {
      progress.step = seed.step;
      const entry = stepEntry(progress, seed.step);
      entry.reasoning = progress.reasoning = seed.reasoning;
      entry.reply = progress.reply = seed.reply;
      if (seed.reasoning) { progress.intent = seed.reasoning.slice(0, INTENT_TEXT); progress.intentStep = seed.step; }
    }
    return progress;
  };
  ctx.on('tools/execute', async (exec, next) => {
    const session = exec.agent?.session;
    const turn = exec.agent?.phase?.kind === 'running' ? exec.agent.phase.turn : undefined;
    const computerTool = isComputerUseTool(exec.name);
    if (!computerTool) {
      // Another DSH tool inside a computer-use turn gets a line in the step
      // history when it has a plain-language name; nothing else changes.
      const label = owner && session?.id === owner.id && turn === owner.turn ? actionLabel(exec.name, callArguments(exec.arguments)) : '';
      if (!label) return next();
      const current = owner, progress = current.progress, action = addAction(progress, label);
      progress.status = 'acting';
      needsPublish = true;
      try { const result = await next(); action.state = result?.isError ? 'error' : 'done'; return result; }
      catch (error) { action.state = 'error'; throw error; }
      finally {
        current.lastActive = Date.now();
        if (current.pending === 0 && progress.action === label) { progress.status = 'waiting'; progress.action = ''; }
        needsPublish = true;
      }
    }
    if (exec.signal?.aborted) return readableAbort(exec, await next());
    if (session && turn !== undefined) {
      expireIdle();
      if (owner && owner.id !== session.id) {
        // Driver lock: one conversation drives the desktop at a time.
        if (getSettings().driverLockEnabled !== false) {
          throw new Error('COMPUTER_USE_BUSY: Another conversation is driving the computer (desktop or browser). Wait for that operation series to finish, ask the user to stop it (Esc), or turn off the driver lock in Computer Use settings before retrying.');
        }
        owner = undefined; // driver lock off: the newest conversation takes over
      }
      if (!owner) {
        owner = { id: session.id, session, turn, pending: 0, visiblePending: 0, lastActive: Date.now(), desktop: false, progress: startOwner(session, turn) };
        lingering = undefined;
      }
      const current = owner;
      if (current.turn !== turn) { current.turn = turn; current.desktop = false; current.progress = startOwner(session, turn); }
      const args = callArguments(exec.arguments), tool = shortName(exec.name);
      current.desktop = isDesktopTool(exec.name);
      current.lane = current.desktop ? 'desktop' : 'browser';
      // 3.0.1: visible work (every desktop call, a browser call on a visible
      // lane) takes the visual lease and counts as pending for the overlay; a
      // headless browser call takes the quiet lease - same driver lock and Esc
      // stop, nothing drawn on screen.
      const visible = isVisibleCall(exec.name, getSettings(), env);
      const action = addAction(current.progress, actionLabel(tool, args) || tool);
      current.pending++;
      if (visible) current.visiblePending++;
      current.progress.status = 'acting';
      current.progress.tool = tool;
      publish();
      // 3.0: the takeover lease (Esc stop + indicator + progress) for both
      // lanes. The lease is taken after the first publish so the takeover sees
      // this turn's own series key and can auto-resume a new request after an
      // earlier stop; a series the person stopped is refused here. 3.0.1: the
      // quiet lease keeps the stop check and the Esc listener without opening
      // the overlay, for headless browser work.
      let leased = false, stopPromise = null, releaseStop = null;
      if (takeover && computerTool) {
        try {
          await takeover.begin({ quiet: !visible });
          leased = true;
        } catch (error) {
          action.state = 'error';
          current.pending--;
          if (visible) current.visiblePending = Math.max(0, current.visiblePending - 1);
          current.lastActive = Date.now();
          if (current.pending === 0) { current.progress.status = 'waiting'; current.progress.tool = ''; current.progress.action = ''; }
          publish();
          throw error;
        }
        if (typeof takeover.onStopped === 'function') {
          stopPromise = new Promise((resolve) => {
            releaseStop = takeover.onStopped((error) => {
              const message = error?.message && error.message !== 'Error' ? error.message : STOPPED;
              resolve({ __aryaStopped: true, message });
            });
          });
        }
      }
      try {
        let result;
        if (stopPromise) {
          const raced = await Promise.race([next(), stopPromise]);
          if (raced && raced.__aryaStopped) {
            result = { isError: true, content: [{ type: 'text', text: 'Error: ' + raced.message }], error: new Error(raced.message) };
          } else result = readableAbort(exec, raced);
        } else result = readableAbort(exec, await next());
        action.state = result?.isError ? 'error' : 'done';
        current.progress.lastAction = { tool, status: result?.isError ? 'error' : 'returned' };
        return result;
      } catch (error) {
        action.state = 'error';
        current.progress.lastAction = { tool, status: 'error' };
        throw error;
      } finally {
        try { releaseStop?.(); } catch { /* already gone */ }
        if (leased && takeover) { try { await takeover.end({ quiet: !visible }); } catch { /* helper gone */ } }
        current.pending--;
        if (visible) current.visiblePending = Math.max(0, current.visiblePending - 1);
        current.lastActive = Date.now();
        if (current.pending === 0) { current.progress.status = 'waiting'; current.progress.tool = ''; current.progress.action = ''; }
        if (owner === current) publish();
      }
    }
    return readableAbort(exec, await next());
  }, { global: true });
  ctx.on('session/event', (session, event) => {
    const turn = event.data?.turn;
    if (event.type === 'turn/end') {
      early.delete(session.id);
      if (owner?.id === session.id && owner.turn === turn) {
        const kind = event.data.reason?.kind, progress = owner.progress;
        progress.status = kind === 'aborted' ? 'stopped' : kind === 'error' ? 'failed' : 'done';
        progress.endedAt = Date.now();
        progress.tool = '';
        progress.action = '';
        const last = progress.steps.at(-1), start = last && replyStarts.get(last);
        if (start && start.length > CURRENT_TEXT) { last.reply = start.text.slice(0, CURRENT_TEXT - 1) + '…'; if (progress.step === last.step) progress.reply = last.reply; }
        lingering = lingerMs > 0 ? { owner, until: Date.now() + lingerMs } : undefined;
        owner = undefined;
        publish();
      }
      return;
    }
    const step = Number.isSafeInteger(event.data?.step) ? event.data.step : undefined;
    if (event.type === 'step/start') stepStarted(session.id, turn, step);
    // Older hosts recorded streamed text as assistant/chunk session events.
    const chunk = event.type === 'assistant/chunk' ? event.data.chunk : undefined;
    if (chunk) acceptText(session.id, turn, step, chunk);
  }, { global: true });
  // DSH streams the model's output as agent/assistant-stream frames: a start
  // frame names the turn and step of one model attempt, its chunk frames carry
  // the text, and an abandoned attempt is retried from the start.
  const attempts = new Map(), retried = new Set();
  ctx.on('agent/assistant-stream', ({ agent, frame } = {}) => {
    const sessionId = agent?.session?.id;
    if (!sessionId || !frame) return;
    if (frame.type === 'start') {
      if (!Number.isSafeInteger(frame.turn)) return;
      const key = JSON.stringify([sessionId, frame.turn, frame.step]);
      attempts.set(frame.attemptId, { sessionId, turn: frame.turn, step: Number.isSafeInteger(frame.step) ? frame.step : undefined, key });
      while (attempts.size > 32) attempts.delete(attempts.keys().next().value);
      if (retried.delete(key)) clearStepText(sessionId, frame.turn, frame.step);
      stepStarted(sessionId, frame.turn, frame.step);
      return;
    }
    const attempt = attempts.get(frame.attemptId);
    if (!attempt) return;
    if (frame.type === 'end') {
      attempts.delete(frame.attemptId);
      if (frame.outcome?.kind === 'abandoned') { retried.add(attempt.key); while (retried.size > 32) retried.delete(retried.values().next().value); }
      return;
    }
    if (frame.type === 'chunk') acceptText(sessionId, attempt.turn, attempt.step, frame.chunk);
  }, { global: true });
  function stepStarted(sessionId, turn, step) {
    if (turn === undefined) return;
    if (owner?.id === sessionId && owner.turn === turn) {
      const progress = owner.progress;
      if (step === undefined || step === progress.step && progress.steps.at(-1)?.step === step) return;
      progress.step = step;
      stepEntry(progress, step);
      progress.reasoning = '';
      progress.reply = '';
      progress.status = 'waiting';
      needsPublish = true;
      return;
    }
    const seed = early.get(sessionId);
    if (seed?.turn === turn && seed.step === step) return;
    early.set(sessionId, { turn, step: step ?? 0, reasoning: '', reply: '', startedAt: seed?.turn === turn ? seed.startedAt : Date.now() });
    while (early.size > 8) early.delete(early.keys().next().value);
  }
  function clearStepText(sessionId, turn, step) {
    if (owner?.id === sessionId && owner.turn === turn) {
      const entry = owner.progress.steps.find(item => item.step === step);
      if (entry) { entry.reasoning = ''; entry.reply = ''; replyStarts.delete(entry); }
      if (owner.progress.step === step) { owner.progress.reasoning = ''; owner.progress.reply = ''; }
      needsPublish = true;
    } else {
      const seed = early.get(sessionId);
      if (seed?.turn === turn && seed.step === step) { seed.reasoning = ''; seed.reply = ''; }
    }
  }
  // Only text already emitted by the host is displayed; never synthesize
  // reasoning or copy tool arguments, user prompts or another session.
  function acceptText(sessionId, turn, step, chunk) {
    const field = chunk?.type === 'reasoning-delta' ? 'reasoning' : chunk?.type === 'text-delta' ? 'reply' : null;
    const text = field && typeof chunk.text === 'string' ? cleanText(chunk.text) : '';
    if (!text || turn === undefined) return;
    if (!owner || owner.id !== sessionId || owner.turn !== turn) {
      const seed = early.get(sessionId);
      if (seed?.turn === turn && (step === undefined || seed.step === step)) seed[field] = (seed[field] + text).slice(-CURRENT_TEXT);
      return;
    }
    const progress = owner.progress;
    owner.lastActive = Date.now();
    // The turn's first reasoning usually restates the task; the summary needs it.
    if (field === 'reasoning') {
      const at = step ?? progress.step;
      if (progress.intentStep === undefined) progress.intentStep = at;
      if (progress.intentStep === at && (progress.intent ?? '').length < INTENT_TEXT) progress.intent = ((progress.intent ?? '') + text).slice(0, INTENT_TEXT);
    }
    if (step !== undefined && step !== progress.step) { progress.step = step; progress.reasoning = ''; progress.reply = ''; }
    const entry = stepEntry(progress, progress.step || 1);
    progress[field] = (progress[field] + text).slice(-CURRENT_TEXT);
    entry[field] = (entry[field] + text).slice(-CURRENT_TEXT);
    if (field === 'reply') {
      const start = replyStarts.get(entry) ?? { text: '', length: 0 };
      if (start.text.length < CURRENT_TEXT) start.text = (start.text + text).slice(0, CURRENT_TEXT);
      start.length += text.length;
      replyStarts.set(entry, start);
    }
    progress.status = field === 'reasoning' ? 'thinking' : 'replying';
    needsPublish = true;
  }
  // The overlay ends now, not at the idle timeout, when the harness disposes the
  // conversation (session/disposed) or its agent (agent/disposed): the lease is
  // released and the published `active` flips to false.
  const release = (sessionId) => {
    if (owner && (sessionId === undefined || owner.id === sessionId || owner.session?.id === sessionId)) { owner = undefined; lingering = undefined; publish(); }
    if (sessionId !== undefined) early.delete(sessionId);
  };
  ctx.on('session/disposed', (session) => release(session?.id), { global: true });
  ctx.on('agent/disposed', ({ agent } = {}) => { if (owner && agent?.session?.id === owner.id) release(owner.id); }, { global: true });
  ctx.effect(() => {
    // One more write when the linger time is over takes the finished text out of the file.
    const timer = setInterval(() => {
      if ((owner || needsPublish || (lingering && Date.now() >= lingering.until)) && !closed) {
        try { publish(); } catch (error) { ctx.logger.error(error); }
      }
    }, 1000);
    timer.unref();
    return () => { closed = true; clearInterval(timer); owner = undefined; lingering = undefined; early.clear(); publish(); };
  });
  return { release };
}
