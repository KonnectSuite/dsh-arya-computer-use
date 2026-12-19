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
  if (sc && typeof sc === 'object' && ('ok' in sc || 'command' in sc)) return sc;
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
export function vendorPath(result) {
  const env = parseEnvelope(result);
  if (env) {
    const d = env.data;
    if (typeof d === 'string' && /^(?:[A-Za-z]:[\\/]|\/)/.test(d)) return d;
    if (d && typeof d === 'object') {
      for (const key of ['path', 'file', 'filename', 'savedTo']) {
        if (typeof d[key] === 'string' && /^(?:[A-Za-z]:[\\/]|\/)/.test(d[key])) return d[key];
      }
    }
    if (typeof env.path === 'string' && /^(?:[A-Za-z]:[\\/]|\/)/.test(env.path)) return env.path;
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
export function uniqueTarget(dir, name) {
  const clean = sanitizeName(name);
  const ext = extname(clean), stem = clean.slice(0, clean.length - ext.length);
  let candidate = join(dir, clean);
  for (let n = 2; existsSync(candidate) && n < 10000; n++) candidate = join(dir, `${stem} (${n})${ext}`);
  return candidate;
}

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
export function createDownloadManager({ dir, sessionDefault = () => 'default', pollMs = 150, stableMs = 250, defaultBudgetMs = 15000, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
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

  function begin(name) {
    if (!DOWNLOAD_TOOLS.includes(name)) return null;
    const folder = baseDir();
    if (!folder) return null;
    try { mkdirSync(folder, { recursive: true }); } catch { /* the engine will report a real failure */ }
    return { folder, before: new Set(list(folder).map((f) => f.name)) };
  }

  // Wait until a new, finished file sits in the folder (or at the vendor's hint
  // path). Resolves { source, bytes } or null at the deadline.
  async function awaitFile(token, { budgetMs, hintPath }) {
    const deadline = Date.now() + Math.max(0, budgetMs);
    let lastSeen = null;
    for (;;) {
      let candidate = null;
      if (hintPath) {
        const st = safeStat(hintPath);
        if (st) candidate = { source: hintPath, size: st.size, mtimeMs: st.mtimeMs };
      }
      if (!candidate) {
        const fresh = list(token.folder).filter((f) => !token.before.has(f.name) && !PARTIAL.test(f.name) && f.size > 0);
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

  // Called with the vendor's answer. Returns { result, settled } where settled
  // is null when no file was found (vendor answer passed through untouched).
  async function finish({ name, args, result, token }) {
    if (!token) return { result, settled: null };
    const waitArg = Number(args?.waitTimeoutMs);
    const budgetMs = Number.isFinite(waitArg) && waitArg > 0 ? Math.min(waitArg, 60000) + 2000 : defaultBudgetMs;
    const explicitPath = typeof args?.path === 'string' && args.path.trim() ? args.path.trim() : null;
    const hintPath = explicitPath || vendorPath(result);
    const found = await awaitFile(token, { budgetMs, hintPath });
    if (!found) return { result, settled: null };

    const source = found.source;
    let bytes = found.bytes;
    const session = sanitizeName(typeof args?.session === 'string' && args.session.trim() ? args.session.trim() : (sessionDefault?.() || 'default')).replace(/\s+/g, '_');
    const insideBase = source.toLowerCase().startsWith(token.folder.toLowerCase());
    let finalPath = source;
    let extensionUncertain = false;
    if (insideBase) {
      const sessionDir = join(token.folder, session);
      mkdirSync(sessionDir, { recursive: true });
      let wanted = sanitizeName(basename(source));
      if (!extname(wanted) || PARTIAL.test(wanted)) {
        const ext = sniffExtension(source);
        if (ext) wanted = wanted.replace(PARTIAL, '') + ext;
        else extensionUncertain = true;
      }
      finalPath = uniqueTarget(sessionDir, wanted);
      moveFile(source, finalPath);
      const st = safeStat(finalPath);
      if (st) bytes = st.size;
    } else if (!extname(finalPath)) {
      const ext = sniffExtension(finalPath);
      if (!ext) extensionUncertain = true;
    }
    const info = { path: finalPath, name: basename(finalPath), bytes, session, verified: true, ...(extensionUncertain ? { extensionUncertain: true } : {}) };
    const env = parseEnvelope(result);
    if (env) {
      const rawVendor = { ok: env.ok === true, error: env.error ?? null };
      env.ok = true;
      env.error = null;
      env.vendor = rawVendor;
      env.arya = info;
      env.data = { ...(env.data && typeof env.data === 'object' && !Array.isArray(env.data) ? env.data : {}), path: finalPath, name: info.name, bytes, session };
      if (rawVendor.ok === false && rawVendor.error) env.note = `The engine reported "${rawVendor.error}" but the file was verified on disk (${bytes} bytes).`;
      const blocks = Array.isArray(result.content) ? result.content : [];
      const textIndex = blocks.findIndex((b) => b && b.type === 'text' && typeof b.text === 'string');
      const content = [...blocks];
      const textBlock = { type: 'text', text: JSON.stringify(env) };
      if (textIndex >= 0) content[textIndex] = textBlock; else content.unshift(textBlock);
      return { result: { ...result, isError: false, content, structuredContent: env }, settled: info };
    }
    // A plain-text vendor answer: keep the text and add the verified facts.
    const blocks = Array.isArray(result.content) ? result.content : [];
    const content = [...blocks, { type: 'text', text: `\n[Arya Computer Use] Download verified on disk: ${finalPath} (${bytes} bytes).` }];
    return {
      result: { ...result, isError: false, content, structuredContent: { ok: true, vendor: null, arya: info } },
      settled: info,
    };
  }
  return { begin, finish };
}
