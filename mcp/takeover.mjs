import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SETTINGS, normalizeSettings, readJsonFile } from './settings.mjs';

export const STOPPED = 'COMPUTER_USE_STOPPED_BY_USER: The user stopped this operation series with Esc or their custom shortcut. Do not retry desktop input in this turn. A new user turn, including a request to continue, can use the desktop automatically; no settings change is required.';
const helperScript = fileURLToPath(new URL('../scripts/windows-takeover.ps1', import.meta.url));
// What "Open overlay to adjust" shows: the same layout as a real run.
export const PREVIEW_PROGRESS = Object.freeze({ step: 2, status: 'acting', tool: 'scroll', action: 'scroll the page', steps: [
  { step: 1, actions: [{ label: 'open a new tab', state: 'done' }], reasoning: 'This is where DSH streams its thinking text, matching what you see in the chat.', reply: '' },
  { step: 2, actions: [{ label: 'scroll the page', state: 'running' }], reasoning: 'Long pages can be scrolled; once at the bottom it keeps following new output.', reply: '' }] });

// Windows refuses to replace a file that another process holds open without
// delete sharing (a reader, an antivirus scan) for a moment, with EPERM, EACCES
// or EBUSY. Retry the replace briefly, as graceful-fs does for rename on win32.
const BUSY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
function pause(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
  catch { const end = Date.now() + ms; while (Date.now() < end) { } }
}
function replaceFile(from, to) {
  for (let delay = 10, waited = 0; ; delay = Math.min(delay * 2, 100)) {
    try { renameSync(from, to); return; }
    catch (error) {
      if (!BUSY_CODES.has(error?.code) || waited >= 1000) throw error;
      pause(delay); waited += delay;
    }
  }
}

export function atomicJson(file, value) {
  if (!file) return;
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(value) + '\n', 'utf8');
    replaceFile(temporary, file);
  } catch (error) {
    // This temporary file belongs to this failed write and has no further use.
    try { unlinkSync(temporary); } catch { }
    throw error;
  }
}

// 2.1.0 overlay lifecycle: what the overlay should show for one activity lease.
// 'held' is the turn/series lease; 'desktop' is true only while a visible call
// is actually in flight (the activity publisher keeps `pending` at the number
// of running visible calls: every desktop call, and a browser call only while
// its lane shows a window - 3.0.1; headless browser calls keep it 0). The
// indicator and the progress panel follow 'desktop', so they end when the call
// returns, fails or times out - not when the whole turn later ends. (2.3.0: the
// ghost cursor is removed; the overlay draws the framed window, the banner and
// the progress panel only.)
export function overlayState(activity, now = Date.now()) {
  const held = !!activity && activity.active === true && Number.isFinite(activity.expiresAt) && activity.expiresAt > now;
  const pending = held && Number.isFinite(Number(activity.pending)) ? Math.max(0, Number(activity.pending)) : 0;
  const desktop = held && pending > 0;
  return { held, pending, desktop, indicator: desktop && activity.indicator !== false };
}

export class TakeoverControl {
  constructor({ powershell = 'powershell.exe', onStop = () => {}, configFile = process.env.ARYA_CONFIG_FILE,
    stateFile = process.env.ARYA_STATE_FILE, activityFile=process.env.ARYA_ACTIVITY_FILE,targetFile=process.env.ARYA_TARGET_FILE,testMode = false, config = {}, commandImpl = null } = {}) {
    this.powershell = powershell; this.onStop = onStop; this.configFile = configFile; this.stateFile = stateFile;
    this.testMode = testMode; this.config = normalizeSettings(config); this.active = 0; this.shown = 0; this.paused = false;
    // Test seam: when given, commands go to this function instead of the helper process.
    this.commandImpl = typeof commandImpl === 'function' ? commandImpl : null;
    this.layoutFile=process.env.ARYA_LAYOUT_FILE;
    this.targetFile=targetFile;
    this.progressPreviewToken=this.config.progressPreviewToken;
    this.activityFile=activityFile;this.seriesHeld=false;this.seriesIndicator=false;this.seriesKey=null;this.stoppedSeriesKey=null;this.blockedSeries=new Map();
    // 3.0.1: true while the helper is armed invisibly for a quiet (headless
    // browser) lease. A visible begin must then send a normal begin again.
    this.silentArm=false;
    // 3.0: callers (the host activity hook) subscribe here, so an Esc press
    // stops the call that is running right now for the desktop AND the browser
    // lane (fail() fires them with the stop message).
    this.stopListeners = new Set();
    this.eventName = `Local\\DSH-ARYA-${randomUUID()}`; this.waiters = new Map(); this.nextId = 0;
    this.resumeToken = this.config.resumeToken; this.previewToken = this.config.previewToken; this.pauseMessage = STOPPED;
    this.disabledForTest = process.env.NODE_ENV === 'test' && process.env.ARYA_TEST_NO_TAKEOVER === '1';
    try {
      const saved = readJsonFile(this.stateFile);
      this.paused = saved.paused === true;
      this.pauseMessage = saved.pauseMessage ?? STOPPED;
      this.resumeToken = saved.resumeToken ?? this.resumeToken;
      this.stoppedSeriesKey=saved.stoppedSeriesKey??null;
      this.blockedSeries=new Map(Object.entries(saved.blockedSeries??(this.stoppedSeriesKey?{[this.stoppedSeriesKey]:this.pauseMessage}:{})));
    } catch (error) { if (this.stateFile && error.code !== 'ENOENT') throw error; }
    if (configFile||activityFile) {
      this.poll = setInterval(() => { this.sync().catch(error => this.fail(error)); }, 250);
      this.poll.unref();
    }
  }
  persist(reason) {
    atomicJson(this.stateFile, { paused: this.paused, active: this.active, seriesActive:this.seriesHeld,reason: reason ?? null,
      resumeToken: this.resumeToken,stoppedSeriesKey:this.stoppedSeriesKey,blockedSeries:Object.fromEntries(this.blockedSeries),pauseMessage: this.paused ? this.pauseMessage : null, updatedAt: new Date().toISOString() });
  }
  // What the overlay should frame: the app window being driven. Written by the
  // MCP adapter after each call. 2.3.0: the ghost cursor is gone - only the
  // window rectangle travels now.
  readTarget() {
    let raw = null;
    try { raw = readJsonFile(this.targetFile); } catch { raw = null; }
    const window = raw?.window;
    const rect = window && Number.isFinite(window.width) && Number.isFinite(window.height) && window.width > 0 && window.height > 0
      ? { left: Math.round(window.left), top: Math.round(window.top), width: Math.round(window.width), height: Math.round(window.height) }
      : null;
    return { target: rect };
  }
  async resumeOperation(clearScope=true){
    if(this.child)await this.command('resume');
    this.paused=false;this.silentArm=false;if(clearScope)this.stoppedSeriesKey=null;
    this.persist('new-operation');
  }
  sync() {
    // Each caller needs a read after its own config/turn update. Reusing an
    // in-flight read can otherwise apply the previous turn's stopped state.
    const pending=(this.syncing??Promise.resolve()).catch(()=>{}).then(()=>this.syncInner());
    this.syncing=pending;
    return pending.finally(()=>{if(this.syncing===pending)this.syncing=null;});
  }
  async syncInner() {
    if (this.closed) return;
    // One synchronous read each: an async read keeps the file open across
    // event-loop turns, and a writer in the same process (tests run the host's
    // publisher here) retrying its replace synchronously would wait it out.
    if (this.configFile) this.config = normalizeSettings(readJsonFile(this.configFile));
    if(this.activityFile){
      const activity=readJsonFile(this.activityFile);
      const held=activity.active===true&&Number.isFinite(activity.expiresAt)&&activity.expiresAt>Date.now();
      const key=held?JSON.stringify([activity.sessionId,activity.turn]):this.seriesKey;
      // 2.1.0: the indicator and the progress panel belong to the visible call in
      // flight, not to the whole turn. overlayState() reads `pending` from the
      // lease: it is above 0 only while a desktop tool - or 3.0.1 a browser call
      // on a visible lane (Headed, CDP attached, AGENT_BROWSER_HEADED) - is
      // running, and drops to 0 when the call returns, fails or times out, when
      // the turn ends, and when the session/agent is disposed. A headless
      // browser call never sets pending, so nothing appears on screen.
      const {desktop,indicator}=overlayState(activity);
      const progress=JSON.stringify({enabled:this.config.progressOverlayEnabled&&desktop,remoteIndicatorVisible:this.config.remoteIndicatorVisible,settings:this.config,progress:{...activity.progress,status:this.paused&&held?'stopped':activity.progress?.status??'waiting'}});
      if(!this.disabledForTest&&this.sentProgress!==progress&&(this.available()||(this.config.progressOverlayEnabled&&desktop))){
        await this.command('progress',JSON.parse(progress));this.sentProgress=progress;
      }
      if(held&&!this.blockedSeries.has(key)&&this.paused&&this.active===0)await this.resumeOperation();
      if(held!==this.seriesHeld||key!==this.seriesKey||indicator!==this.seriesIndicator){
        this.seriesKey=key;
        this.seriesHeld=held;this.seriesIndicator=indicator;
        if(!this.paused&&!this.blockedSeries.has(key)&&!this.disabledForTest){
          if(indicator)await this.command('begin',this.config);
          else if(this.shown===0&&this.available())await this.command('end');
        }
        this.persist();
      }
    }
    const presentation=JSON.stringify([this.config.indicatorEnabled,this.config.remoteIndicatorVisible,this.config.indicatorText,this.config.pointerLabel,this.config.indicatorPosition,this.config.indicatorIdleMs,this.config.stopShortcut]);
    if (this.available() && this.sentPresentation!==presentation) {
      await this.command(((this.seriesHeld&&this.seriesIndicator)||this.shown>0)&&!this.paused&&!this.blockedSeries.has(this.seriesKey)?'begin':'configure', this.config);
      this.sentPresentation=presentation;
      this.sentShortcut = this.config.stopShortcut;this.sentRemoteVisible=this.config.remoteIndicatorVisible;
      // A new overlay host paints nothing until it is told where to look.
      this.sentTarget=null;
    }
    if (this.targetFile && this.available()) {
      const hint=this.readTarget();
      if(hint!==this.sentTarget){await this.command('hint',hint);this.sentTarget=hint;}
    }
    if (this.config.resumeToken !== this.resumeToken && this.active === 0) {
      if (this.available()) await this.command('resume');
      this.resumeToken = this.config.resumeToken; this.paused = false;this.stoppedSeriesKey=null;this.blockedSeries.clear(); this.persist('resumed-by-user');
      if(this.seriesHeld&&this.seriesIndicator&&!this.disabledForTest)await this.command('begin',this.config);
    }
    if (this.config.previewToken !== this.previewToken) {
      this.previewToken = this.config.previewToken;
      if(this.paused&&this.active===0&&!this.seriesHeld)await this.resumeOperation(false);
      if (!this.paused && this.active === 0 && !this.disabledForTest) await this.command('preview', this.config);
    }
    if(this.config.progressPreviewToken!==this.progressPreviewToken){
      this.progressPreviewToken=this.config.progressPreviewToken;
      if(!this.disabledForTest&&this.progressPreviewToken>0)await this.command('progress',{enabled:true,preview:true,settings:this.config,remoteIndicatorVisible:this.config.remoteIndicatorVisible,progress:PREVIEW_PROGRESS});
    }
  }
  // Subscribe to a stop (Esc or the custom shortcut). Returns the unsubscribe.
  onStopped(listener) {
    if (typeof listener !== 'function') return () => {};
    this.stopListeners.add(listener);
    return () => { this.stopListeners.delete(listener); };
  }
  // A quiet lease checks the stopped state and counts as an action in progress
  // without showing the indicator; 3.0 drove both lanes with the full lease
  // (visible banner + progress panel, Esc stops the running call). 3.0.1 gives
  // headless browser work the quiet lease: the helper is still armed the first
  // time, with indicatorEnabled:false, so Esc keeps stopping a running headless
  // browser call while nothing is drawn on screen. A visible lease re-sends a
  // normal begin, and end disarms the helper once no lease is left.
  async begin({ quiet = false } = {}) {
    await this.sync();
    if(this.seriesHeld&&this.blockedSeries.has(this.seriesKey))throw new Error(this.blockedSeries.get(this.seriesKey));
    if(this.paused&&!this.activityFile&&this.active===0)await this.resumeOperation();
    if (this.paused) throw new Error(this.pauseMessage);
    if (this.closed) throw new Error('COMPUTER_USE_STOPPING');
    if (!quiet&&!this.disabledForTest&&(!this.seriesHeld||!this.seriesIndicator||!this.child||this.silentArm)) {
      try { await this.command('begin', this.config); this.sentShortcut = this.config.stopShortcut;this.sentRemoteVisible=this.config.remoteIndicatorVisible; this.silentArm = false; }
      catch (error) { this.fail(error); throw error; }
    } else if (quiet&&!this.disabledForTest&&!this.silentArm) {
      try { await this.command('begin', { ...this.config, indicatorEnabled: false }); this.sentShortcut = this.config.stopShortcut;this.sentRemoteVisible=this.config.remoteIndicatorVisible; this.silentArm = true; }
      catch (error) { this.fail(error); throw error; }
    }
    if (this.paused) throw new Error(this.pauseMessage);
    this.active++; if (!quiet) this.shown++; this.persist();
  }
  async end({ quiet = false } = {}) {
    this.active = Math.max(0, this.active - 1); if (!quiet) this.shown = Math.max(0, this.shown - 1); this.persist(this.paused ? 'stopped-by-user' : null);
    if (this.shown === 0 && this.active === 0 && !(this.seriesHeld&&this.seriesIndicator) && this.available() && !this.paused) {
      this.silentArm = false;
      await this.command('end').catch(error => this.fail(error));
    }
  }
  fail(error) {
    if (this.closed || this.paused) return;
    this.paused = true;
    this.stoppedSeriesKey=this.seriesKey;
    this.pauseMessage = error?.message === STOPPED ? STOPPED : `COMPUTER_USE_PAUSED: ${error?.message ?? error}. This operation series is paused. Do not retry in this turn; a new user turn can retry the desktop connection.`;
    if(this.seriesKey!==null)this.blockedSeries.set(this.seriesKey,this.pauseMessage);
    this.persist(String(error?.message ?? error));
    // This also covers a control-file or presentation failure while input runs.
    this.child?.stdin.write(JSON.stringify({command:'stop'})+'\n',()=>{});
    for (const listener of [...this.stopListeners]) { try { listener(new Error(this.pauseMessage)); } catch { /* a listener must never break the stop */ } }
    this.onStop(new Error(this.pauseMessage));
  }
  async start() {
    if (this.starting) return this.starting;
    if (this.child) return;
    this.starting = new Promise((resolve, reject) => {
      let buffer = '', diagnostic = '', ready = false;
      const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', helperScript, '-CancelEvent', this.eventName];
      if (this.testMode) args.push('-TestMode');
      const child = this.child = spawn(this.powershell, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      this.silentArm = false;
      const deadline = setTimeout(() => { reject(new Error('Takeover stop listener startup timed out')); child.kill(); }, 15000);
      child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
      child.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-6000); });
      child.stdout.on('data', chunk => {
        buffer += chunk;
        for (;;) {
          const at = buffer.indexOf('\n'); if (at < 0) break;
          const line = buffer.slice(0, at).trim(); buffer = buffer.slice(at + 1); if (!line) continue;
          let message; try { message = JSON.parse(line); } catch { continue; }
          if (message.kind === 'ready') { ready = true; clearTimeout(deadline); resolve(); }
          else if (message.kind === 'stopped') this.fail(new Error(STOPPED));
          else if (message.kind === 'progress-layout') {
            if(this.layoutFile)try{atomicJson(this.layoutFile,{id:randomUUID(),patch:message.patch,base:message.base});}catch(error){process.stderr.write('Overlay settings sync failed: '+error.message+'\n');}
          }
          else {
            const pending = this.waiters.get(message.id); if (!pending) continue;
            clearTimeout(pending.timer); this.waiters.delete(message.id);
            message.ok ? pending.resolve(message) : pending.reject(new Error(message.error));
          }
        }
      });
      const died = error => {
        clearTimeout(deadline);
        if (this.child === child) { this.child = null; this.silentArm = false; }
        const failure = error ?? new Error(`Takeover stop listener exited${diagnostic ? ': ' + diagnostic : ''}`);
        if (!ready) reject(failure);
        for (const [id, pending] of this.waiters) { clearTimeout(pending.timer); pending.reject(failure); this.waiters.delete(id); }
        if (!this.closed) this.fail(failure);
      };
      child.once('error', died); child.once('exit', () => died());
      child.stdin.on('error', () => {});
    }).finally(() => { this.starting = null; });
    return this.starting;
  }
  available() { return !!(this.child || this.commandImpl); }
  async command(command, params = {}) {
    if(this.closed&&command!=='close')throw Error('COMPUTER_USE_STOPPING');
    if(this.commandImpl)return this.commandImpl(command, params);
    await this.start();
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiters.delete(id); reject(new Error(`Takeover ${command} timed out`)); }, 5000);
      this.waiters.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify({ ...params, id, command }) + '\n', error => {
        if (error) { clearTimeout(timer); this.waiters.delete(id); reject(error); }
      });
    });
  }
  async close() {
    this.closed = true; clearInterval(this.poll);
    if (this.child) {
      const child = this.child;
      await this.command('close').catch(() => {});
      child.stdin.end();
      const force = setTimeout(() => { if (child.exitCode === null) child.kill(); }, 1000); force.unref();
    }
  }
}
