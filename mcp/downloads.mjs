// Plugin-owned downloads for the browser lane (3.0).
//
// agent-browser 0.45.1 saves downloads into AGENT_BROWSER_DOWNLOAD_PATH, but its
// JSON envelope is not trustworthy on Windows: measured on this PC, the file is
// byte-correct on disk while the tool answers {"success":false,"data":null,
// "error":"Download was canceled"}, and a wait started after the click can say
// the same. So the relay never takes the envelope's word for it: around the two
// download tools (agent_browser_download, agent_browser_wait_for_download) it
// snapshots the download folder, waits for a new file to appear and stop
// changing (no .crdownload companion, size steady), moves it into
// <folder>\<session>\<name> with collision safety, repairs a missing extension
// from the file's own magic bytes, and returns the verified on-disk path under
// `arya` while keeping the vendor's own verdict under `vendor`.
//
// Nothing here touches the browser: the file is the evidence.

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, statSync, unlinkSync, copyFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';

export const DOWNLOAD_TOOLS = Object.freeze(['agent_browser_download', 'agent_browser_wait_for_download']);
const PARTIAL = /\.(?:crdownload|tmp|part|partial)$/i;

export function parseEnvelope(result) {
  if (!result || typeof result !== 'object') return null;
  const sc = result.structuredContent;
  // 0.45.1 answers wrap the CLI's JSON: { exitCode, response: { success, data, error, warning }, stderr }.
  // Measured live 2026-12-19 through the relay (real agent-browser 0.45.1).
  if (sc && typeof sc === 'object' && ('ok' in sc || 'command' in sc || 'success' in sc || 'response' in sc || 'exitCode' in sc)) return sc;
  const block = Array.isArray(result.content) ? result.content.find((b) => b && b.type === 'text' && typeof b.text === 'string') : null;
  if (block) {
    try {
      const parsed = JSON.parse(block.text);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch { /* plain text answer */ }
  }
  return null;
}

// A file path the vendor mentioned in its own answer ("Download saved to C:\...").
// 0.45.1 MCP shape: { exitCode, response: { success, data, error, warning? }, stderr }.
// Older/simpler answers are flat: { ok | success, data, error }. unwrapEnvelope() names
// which one we got so the verdict and the rewrite can keep the vendor's own fields.
export function unwrapEnvelope(env) {
  if (env && typeof env === 'object' && env.response && typeof env.response === 'object' && ('success' in env.response || 'data' in env.response || 'error' in env.response)) {
    return { wrapped: true, root: env, inner: env.response };
  }
  return { wrapped: false, root: env, inner: env };
}

// The vendor's own success/error verdict as { ok, error }, whatever shape it came in.
export function vendorVerdict(env) {
  const w = unwrapEnvelope(env);
  if (w.wrapped) return { ok: w.inner.success === true, error: w.inner.error ?? null };
  const root = w.root || {};
  return { ok: root.ok === true || root.success === true, error: root.error ?? null };
}

export function vendorPath(result) {
  const env = parseEnvelope(result);
  if (env) {
    const w = unwrapEnvelope(env);
    for (const view of (w.wrapped ? [w.inner, w.root] : [w.root])) {
      const d = view && view.data;
      if (typeof d === 'string' && /^(?:[A-Za-z]:[\\/]|\/)/.test(d)) return d;
      if (d && typeof d === 'object') {
        for (const key of ['path', 'file', 'filename', 'savedTo']) {
          if (typeof d[key] === 'string' && /^(?:[A-Za-z]:[\\/]|\/)/.test(d[key])) return d[key];
        }
      }
      for (const key of ['path', 'file', 'savedTo']) {
        if (typeof view[key] === 'string' && /^(?:[A-Za-z]:[\\/]|\/)/.test(view[key])) return view[key];
      }
    }
  }
  const blocks = Array.isArray(result?.content) ? result.content : [];
  for (const block of blocks) {
    if (block?.type !== 'text' || typeof block.text !== 'string') continue;
    const m = /(?:saved to|Downloaded to|at)\s+((?:[A-Za-z]:[\\/]|\/)[^\r\n"']+?)\s*$/im.exec(block.text);
    if (m) return m[1].trim();
  }
  return null;
}

// Magic-byte extension for a file that arrived with no extension (or an
// unhelpful one). Returns '' when the bytes are not a format we recognise —
// never invent a type.
export function sniffExtension(file) {
  let buf;
  try {
    const fd = openSync(file, 'r');
    try {
      buf = Buffer.alloc(64);
      const read = readSync(fd, buf, 0, 64, 0);
      buf = buf.subarray(0, read);
    } finally { closeSync(fd); }
  } catch { return ''; }
  if (buf.length >= 4 && buf.subarray(0, 4).toString('latin1') === '%PDF') return '.pdf';
  if (buf.length >= 8 && buf[0] === 0x89 && buf.subarray(1, 4).toString('latin1') === 'PNG') return '.png';
  if (buf.length >= 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return '.jpg';
  if (buf.length >= 4 && buf.subarray(0, 4).toString('latin1') === 'GIF8') return '.gif';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return '.webp';
  if (buf.length >= 2 && buf[0] === 0x1F && buf[1] === 0x8B) return '.gz';
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4B && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07)) {
    // ZIP container: Office documents are ZIPs with a known top-level folder.
    try {
      const all = readFileSync(file);
      const text = all.subarray(0, Math.min(all.length, 400000)).toString('latin1');
      if (text.includes('word/')) return '.docx';
      if (text.includes('xl/')) return '.xlsx';
      if (text.includes('ppt/')) return '.pptx';
    } catch { /* fall through to .zip */ }
    return '.zip';
  }
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%!PS-') return '.ps';
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '{\\rtf') return '.rtf';
  if (buf.length >= 3 && buf[0] === 0x4D && buf[1] === 0x5A && buf[2] === 0x90) return '.exe';
  return '';
}

export function sanitizeName(name) {
  let out = String(name ?? '').replace(/[\x00-\x1f<>:"/\\|?*]/g, '_').replace(/[. ]+$/g, '').trim();
  if (!out || out === '.' || out === '..') out = 'download';
  if (out.length > 180) {
    const ext = extname(out);
    out = out.slice(0, 180 - ext.length) + ext;
  }
  return out;
}

// `<name> (2).<ext>` and so on: never overwrite a file that is already there.
export function uniqueTarget(dir, name, except = null) {
  const clean = sanitizeName(name);
  const ext = extname(clean), stem = clean.slice(0, clean.length - ext.length);
  let candidate = join(dir, clean);
  const skip = except ? String(except).toLowerCase() : null;
  for (let n = 2; existsSync(candidate) && candidate.toLowerCase() !== skip && n < 10000; n++) candidate = join(dir, `${stem} (${n})${ext}`);
  return candidate;
}

const normPath = (p) => String(p).replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase();

function moveFile(from, to) {
  try { renameSync(from, to); return; }
  catch (error) {
    if (!['EXDEV', 'EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) throw error;
  }
  copyFileSync(from, to);
  unlinkSync(from);
}

function safeStat(file) {
  try { const st = statSync(file); return st.isFile() ? { size: st.size, mtimeMs: st.mtimeMs } : null; } catch { return null; }
}

// What the relay passes to createPolicyRelay({ downloads }). A token is the
// folder snapshot taken before the tool call was sent to the engine.
//
// Measured live on this PC (agent-browser 0.45.1, 2026-12-19): a freshly started
// Chrome profile with webmcp on downloads the engine's own component once, ~15 s
// after launch, named `downloads.htm` (a CRX package, 883 KB - 33.6 MB, shown as
// `downloads.htm (N).crdownload` while in flight). It is the engine's business,
// never the model's download: isEngineArtifact() keeps the manager away from it.
const CRX_MAGIC = 'Cr24';
export function isEngineArtifact(name, file) {
  if (/^downloads(?: \(\d+\))?\.(?:htm|crdownload)$/i.test(String(name || ''))) return true;
  try {
    const fd = openSync(file, 'r');
    try {
      const b = Buffer.alloc(4);
      const n = readSync(fd, b, 0, 4, 0);
      return n === 4 && b.toString('latin1') === CRX_MAGIC;
    } finally { closeSync(fd); }
  } catch { return false; }
}

export function createDownloadManager({ dir, sessionDefault = () => 'default', pollMs = 150, stableMs = 250, defaultBudgetMs = 15000, recentTtlMs = 600000, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  const baseDir = () => { try { const d = dir?.(); return d ? String(d) : null; } catch { return null; } };
  const list = (folder) => {
    try {
      return readdirSync(folder).map((name) => {
        const st = safeStat(join(folder, name));
        return st ? { name, size: st.size, mtimeMs: st.mtimeMs } : null;
      }).filter(Boolean);
    } catch { return []; }
  };
  const hasPartial = (folder) => list(folder).some((f) => PARTIAL.test(f.name));
  // Files settled outside the two download tools (a click, eval, batch, or a
  // wait that started after the click). Each waits here to be claimed by one
  // wait_for_download; a claimed entry is never served again.
  const recent = [];

  function sessionFor(args) {
    const s = typeof args?.session === 'string' && args.session.trim() ? args.session.trim() : (sessionDefault?.() || 'default');
    return sanitizeName(s).replace(/\s+/g, '_');
  }

  // Settle one finished file: move from the managed folder root into
  // <folder>\<session>\<name>, repair a missing extension from its bytes,
  // verify on disk. A file already inside the folder (an explicit path the
  // engine wrote to) keeps its place; a file outside it is never moved.
  function settleSource(source, session) {
    const base = baseDir();
    let bytes = safeStat(source)?.size ?? 0;
    const baseNorm = normPath(base);
    const srcNorm = normPath(source);
    const insideBase = srcNorm === baseNorm || srcNorm.startsWith(baseNorm + '\\');
    let finalPath = source;
    let extensionUncertain = false;
    if (insideBase) {
      const sessionDir = join(base, session);
      mkdirSync(sessionDir, { recursive: true });
      let wanted = sanitizeName(basename(source));
      if (!extname(wanted) || PARTIAL.test(wanted)) {
        const ext = sniffExtension(source);
        if (ext) wanted = wanted.replace(PARTIAL, '') + ext;
        else extensionUncertain = true;
      }
      const candidate = uniqueTarget(sessionDir, wanted, source);
      if (normPath(candidate) !== srcNorm) moveFile(source, candidate);
      finalPath = candidate;
      const st = safeStat(finalPath);
      if (st) bytes = st.size;
    } else if (!extname(finalPath)) {
      const ext = sniffExtension(finalPath);
      if (!ext) extensionUncertain = true;
    }
    return { path: finalPath, name: basename(finalPath), bytes, session, verified: true, ...(extensionUncertain ? { extensionUncertain: true } : {}) };
  }

  function pruneRecent() { const cut = Date.now() - recentTtlMs; while (recent.length && recent[0].at < cut) recent.shift(); }

  // Finished, non-artifact files sitting in the managed folder root right now.
  function arrivals() {
    const folder = baseDir();
    if (!folder) return [];
    if (hasPartial(folder)) return [];
    const out = [];
    for (const f of list(folder)) {
      if (PARTIAL.test(f.name) || f.size <= 0) continue;
      const full = join(folder, f.name);
      if (isEngineArtifact(f.name, full)) continue;
      out.push(full);
    }
    return out;
  }

  // Settle files that arrived from an earlier call (click, eval, batch, page
  // script). Called after any other browser tool and at the start of a
  // download call, so a wait that starts after the click still finds its file.
  function harvest(args = {}) {
    pruneRecent();
    const session = sessionFor(args);
    const got = [];
    for (const source of arrivals()) {
      try { const info = settleSource(source, session); recent.push({ info, at: Date.now(), claimed: false }); got.push(info); } catch { /* leave it for the next pass */ }
    }
    return got;
  }

  function begin(name, args = {}) {
    if (!DOWNLOAD_TOOLS.includes(name)) return null;
    const folder = baseDir();
    if (!folder) return null;
    try { mkdirSync(folder, { recursive: true }); } catch { /* the engine will report a real failure */ }
    // Anything already finished in the folder root came from an earlier tool call.
    harvest(args);
    return { folder, before: new Set(list(folder).map((f) => f.name)), session: sessionFor(args) };
  }

  // Wait until a new, finished file sits in the folder (or at the vendor's hint
  // path). Resolves { source, bytes } or null at the deadline.
  async function awaitFile(token, { budgetMs, hintPath, allowScan = true }) {
    const deadline = Date.now() + Math.max(0, budgetMs);
    let lastSeen = null;
    for (;;) {
      let candidate = null;
      if (hintPath) {
        const st = safeStat(hintPath);
        if (st) candidate = { source: hintPath, size: st.size, mtimeMs: st.mtimeMs };
      }
      if (!candidate && allowScan) {
        const fresh = list(token.folder).filter((f) => !token.before.has(f.name) && !PARTIAL.test(f.name) && f.size > 0 && !isEngineArtifact(f.name, join(token.folder, f.name)));
        if (fresh.length && !hasPartial(token.folder)) {
          fresh.sort((a, b) => (b.mtimeMs - a.mtimeMs) || a.name.localeCompare(b.name));
          candidate = { source: join(token.folder, fresh[0].name), size: fresh[0].size, mtimeMs: fresh[0].mtimeMs };
        }
      }
      if (candidate) {
        if (lastSeen && lastSeen.source === candidate.source && lastSeen.size === candidate.size && lastSeen.mtimeMs === candidate.mtimeMs) {
          return { source: candidate.source, bytes: candidate.size };
        }
        lastSeen = candidate;
        await sleep(stableMs);
        const now = safeStat(candidate.source);
        if (now && now.size === candidate.size && now.mtimeMs === candidate.mtimeMs) return { source: candidate.source, bytes: candidate.size };
        continue;
      }
      if (Date.now() >= deadline) return null;
      await sleep(pollMs);
    }
  }

  // Put the verified facts into the vendor's own answer, keeping its verdict
  // under `vendor`. Handles both the 0.45.1 wrapper and the flat shape.
  function withInfo(result, info, rawVendor) {
    const { path: finalPath, bytes, session } = info;
    const note = rawVendor.ok === false && rawVendor.error ? `The engine reported "${rawVendor.error}" but the file was verified on disk (${bytes} bytes).` : null;
    const dataNow = (d) => ({ ...(d && typeof d === 'object' && !Array.isArray(d) ? d : {}), path: finalPath, name: info.name, bytes, session });
    const blocks = Array.isArray(result.content) ? result.content : [];
    const textIndex = blocks.findIndex((b) => b && b.type === 'text' && typeof b.text === 'string');
    const env = parseEnvelope(result);
    if (env) {
      const w = unwrapEnvelope(env);
      let next;
      if (w.wrapped) {
        // 0.45.1: keep exitCode/response/stderr, fix the response's own verdict, add the
        // verified facts at both levels so either reader finds them.
        const inner = { ...w.inner, success: true, error: null, data: dataNow(w.inner.data), arya: info, vendor: rawVendor };
        if (note) inner.note = note;
        next = { ...w.root, exitCode: 0, response: { ...inner, data: { ...inner.data } }, ok: true, error: null, vendor: rawVendor, arya: info };
        if (note) next.note = note;
      } else {
        next = { ...w.root, ok: true, error: null, vendor: rawVendor, arya: info, data: dataNow(w.root.data) };
        if ('success' in next) next.success = true;
        if (note) next.note = note;
      }
      const content = [...blocks];
      const textBlock = { type: 'text', text: JSON.stringify(next) };
      if (textIndex >= 0) content[textIndex] = textBlock; else content.unshift(textBlock);
      return { ...result, isError: false, content, structuredContent: next };
    }
    // A plain-text vendor answer: keep the text and add the verified facts.
    const content = [...blocks, { type: 'text', text: `\n[Arya Computer Use] Download verified on disk: ${finalPath} (${bytes} bytes).` }];
    return { ...result, isError: false, content, structuredContent: { ok: true, vendor: rawVendor, arya: info } };
  }

  // Called with the vendor's answer. Returns { result, settled } where settled
  // is null when no file was found (vendor answer passed through untouched).
  async function finish({ name, args = {}, result, token }) {
    if (!token) return { result, settled: null };
    const waitArg = Number(args?.waitTimeoutMs ?? args?.timeoutMs);
    const budgetMs = Number.isFinite(waitArg) && waitArg > 0 ? Math.min(waitArg, 60000) + 2000 : defaultBudgetMs;
    // A wait for a download that already finished in the managed folder (a click or
    // page script saved it, begin()/harvest() settled it) answers at once.
    if (name === 'agent_browser_wait_for_download') {
      pruneRecent();
      const r = recent.find((x) => !x.claimed);
      if (r) {
        r.claimed = true;
        const env0 = parseEnvelope(result);
        const v0 = env0 ? vendorVerdict(env0) : { ok: result?.isError !== true, error: null };
        return { result: withInfo(result, r.info, v0), settled: r.info };
      }
    }
    const explicitPath = typeof args?.path === 'string' && args.path.trim() ? args.path.trim() : null;
    const hintPath = explicitPath || vendorPath(result);
    // agent_browser_download names its own destination: only that path is its
    // file, never a scan of the folder (the engine's own component download can
    // be in flight at the same time).
    const allowScan = name !== 'agent_browser_download' && !explicitPath;
    const found = await awaitFile(token, { budgetMs, hintPath, allowScan });
    let info = null;
    if (found) {
      try { info = settleSource(found.source, sessionFor(args)); } catch { info = null; }
    }
    if (!info && name === 'agent_browser_wait_for_download') {
      // Measured case 2: the wait started after the click, so its file was already
      // in the folder (settled into `recent` by begin()/harvest). Claim the oldest.
      pruneRecent();
      const r = recent.find((x) => !x.claimed);
      if (r) { r.claimed = true; info = r.info; }
    }
    if (!info) return { result, settled: null };
    const env = parseEnvelope(result);
    const rawVendor = env ? vendorVerdict(env) : { ok: result?.isError !== true, error: null };
    return { result: withInfo(result, info, rawVendor), settled: info };
  }
  return { begin, finish, harvest, dir: baseDir, recent: () => recent.map((r) => ({ ...r.info, claimed: r.claimed })) };
}
