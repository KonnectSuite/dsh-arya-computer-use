// 3.0 — plugin-owned downloads for the browser lane.
//
// agent-browser 0.45.1 saves downloads into AGENT_BROWSER_DOWNLOAD_PATH, but on
// this PC its JSON envelope is not trustworthy: measured three ways —
//   1. the tool answered {"success":false,"data":null,"error":"Download was canceled"}
//      while the file was byte-correct on disk;
//   2. a wait_for_download started after the click said the same while the file
//      was already in the folder;
//   3. a file arrived with no extension at all although its bytes were a PDF.
// mcp/downloads.mjs therefore snapshots the folder before the call, waits for a
// new file to appear and stop changing (no .crdownload companion), moves it into
// <folder>\<session>\<name> with collision safety, repairs a missing extension
// from the file's own magic bytes and returns the verified path under `arya`
// while keeping the vendor's own verdict under `vendor`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, openSync, writeFileSync, writeSync, closeSync, readFileSync, renameSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createDownloadManager, sniffExtension, sanitizeName, uniqueTarget, parseEnvelope, vendorPath, DOWNLOAD_TOOLS,
} from '../mcp/downloads.mjs';
import { createPolicyRelay, MAX_PENDING_CALLS } from '../mcp/policy-relay.mjs';
import { MAX_RELAY_WAIT_MS } from '../mcp/settings.mjs';

const PDF = Buffer.from('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n1 0 obj\n<<>>\nendobj\n');
const PNG = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const JPG = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0]);
const DOCX = Buffer.concat([Buffer.from([0x50, 0x4B, 0x03, 0x04]), Buffer.from('[Content_Types].xml word/document.xml')]);
const ZIP = Buffer.concat([Buffer.from([0x50, 0x4B, 0x03, 0x04]), Buffer.from('some other archive data')]);

function withDir(fn) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'arya-dl-'));
    try { await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
  };
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function envelope(env) {
  return { content: [{ type: 'text', text: JSON.stringify(env) }], structuredContent: env };
}
function manager(dir, extra = {}) {
  return createDownloadManager({ dir: () => dir, pollMs: 10, stableMs: 25, defaultBudgetMs: 1200, ...extra });
}

test('3.0 downloads: the two download tools are the managed ones', () => {
  assert.deepEqual([...DOWNLOAD_TOOLS], ['agent_browser_download', 'agent_browser_wait_for_download']);
});

test('3.0 downloads: extension sniffing reads magic bytes and never invents a type', withDir(async (dir) => {
  const put = (name, bytes) => { const p = join(dir, name); writeFileSync(p, bytes); return p; };
  assert.equal(sniffExtension(put('a', PDF)), '.pdf');
  assert.equal(sniffExtension(put('b', PNG)), '.png');
  assert.equal(sniffExtension(put('c', JPG)), '.jpg');
  assert.equal(sniffExtension(put('d', DOCX)), '.docx');
  assert.equal(sniffExtension(put('e', ZIP)), '.zip');
  assert.equal(sniffExtension(put('f', Buffer.from('just some plain text'))), '');
  assert.equal(sniffExtension(put('g', Buffer.alloc(0))), '');
  assert.equal(sniffExtension(join(dir, 'missing')), '');
}));

test('3.0 downloads: file names are made safe and never overwrite an existing file', withDir(async (dir) => {
  assert.equal(sanitizeName('a/b\\c:d?.pdf'), 'a_b_c_d_.pdf');
  assert.equal(sanitizeName('report.pdf... '), 'report.pdf');
  assert.equal(sanitizeName(''), 'download');
  assert.equal(sanitizeName('..'), 'download');
  writeFileSync(join(dir, 'report.pdf'), 'one');
  assert.equal(uniqueTarget(dir, 'report.pdf'), join(dir, 'report (2).pdf'));
  writeFileSync(join(dir, 'report (2).pdf'), 'two');
  assert.equal(uniqueTarget(dir, 'report.pdf'), join(dir, 'report (3).pdf'));
  assert.equal(uniqueTarget(dir, 'fresh.pdf'), join(dir, 'fresh.pdf'));
}));

test('3.0 downloads: the vendor envelope is parsed from structuredContent or the text block, and its path hint is read', () => {
  assert.deepEqual(parseEnvelope(envelope({ ok: true, data: 'x' })), { ok: true, data: 'x' });
  assert.deepEqual(parseEnvelope({ content: [{ type: 'text', text: '{"success":false,"error":"Download was canceled"}' }] }), { success: false, error: 'Download was canceled' });
  assert.equal(parseEnvelope({ content: [{ type: 'text', text: 'Download saved to C:\\Users\\me\\Downloads\\report.pdf' }] }), null);
  assert.equal(vendorPath(envelope({ ok: true, data: { path: 'C:\\Users\\me\\Downloads\\report.pdf' } })), 'C:\\Users\\me\\Downloads\\report.pdf');
  assert.equal(vendorPath(envelope({ ok: true, data: 'C:/Users/me/report.pdf' })), 'C:/Users/me/report.pdf');
  assert.equal(vendorPath({ content: [{ type: 'text', text: 'Download saved to C:\\Users\\me\\Downloads\\report.pdf' }] }), 'C:\\Users\\me\\Downloads\\report.pdf');
  assert.equal(vendorPath(envelope({ ok: true, data: null })), null);
});

test('3.0 downloads — measured case 1: envelope says "Download was canceled" while a .crdownload becomes a finished file on disk', withDir(async (dir) => {
  const m = manager(dir);
  const token = m.begin('agent_browser_download');
  assert.ok(token, 'a download call opens a folder snapshot');
  // the engine writes a partial file first (Chrome style), then finishes it
  const partial = join(dir, 'invoice.pdf.crdownload');
  const finalName = join(dir, 'invoice.pdf');
  writeFileSync(partial, PDF.subarray(0, 8));
  const finished = m.finish({
    // the engine's own destination for agent_browser_download (path is a required vendor arg)
    name: 'agent_browser_download', args: { path: finalName }, token,
    result: envelope({ success: false, data: null, error: 'Download was canceled' }),
  });
  await sleep(60);
  writeFileSync(finalName, PDF);
  rmSync(partial);
  const out = await finished;

  const env = out.result.structuredContent;
  assert.equal(out.settled.path, join(dir, 'default', 'invoice.pdf'));
  assert.equal(env.ok, true, 'the call is no longer reported as a failure');
  assert.equal(out.result.isError, false);
  assert.deepEqual(env.vendor, { ok: false, error: 'Download was canceled' }, "the vendor's own verdict is kept under vendor");
  assert.match(env.note, /verified on disk/);
  assert.equal(env.arya.path, join(dir, 'default', 'invoice.pdf'));
  assert.equal(env.arya.name, 'invoice.pdf');
  assert.equal(env.arya.bytes, PDF.length);
  assert.equal(env.arya.session, 'default');
  assert.equal(env.arya.verified, true);
  assert.equal(env.data.path, env.arya.path, 'data.path now points at the real file');
  // the file really is there, unchanged, and the loose copy is gone
  assert.equal(existsSync(join(dir, 'invoice.pdf')), false);
  assert.deepEqual(readFileSync(env.arya.path), PDF);
  assert.equal(JSON.parse(out.result.content[0].text).arya.path, env.arya.path, 'the text block carries the same answer');
}));

test('3.0 downloads — measured case 2: a wait_for_download started after the click finds the file already in the folder', withDir(async (dir) => {
  // the file was written by the earlier click, before this call's snapshot
  writeFileSync(join(dir, 'statement.pdf'), PDF);
  const m = manager(dir);
  const token = m.begin('agent_browser_wait_for_download');
  assert.ok(token);
  const out = await m.finish({
    name: 'agent_browser_wait_for_download', args: {}, token,
    result: envelope({ success: false, data: { path: join(dir, 'statement.pdf') }, error: 'Download was canceled' }),
  });
  assert.ok(out.settled, 'the existing file the vendor named is settled');
  assert.equal(out.settled.path, join(dir, 'default', 'statement.pdf'));
  assert.equal(existsSync(out.settled.path), true);
  assert.equal(out.result.structuredContent.ok, true);
  assert.equal(out.result.structuredContent.vendor.ok, false);
}));

test('3.0 downloads — measured case 3: an extensionless file gets its extension from its own bytes; unknown bytes stay unnamed and flagged', withDir(async (dir) => {
  const m = manager(dir);
  const t1 = m.begin('agent_browser_download');
  writeFileSync(join(dir, 'statement'), PDF);
  const out1 = await m.finish({ name: 'agent_browser_download', args: { path: join(dir, 'statement') }, token: t1, result: envelope({ ok: true, data: null }) });
  assert.equal(out1.settled.name, 'statement.pdf');
  assert.equal(out1.settled.extensionUncertain, undefined);
  assert.deepEqual(readFileSync(out1.settled.path), PDF);

  const t2 = m.begin('agent_browser_download');
  writeFileSync(join(dir, 'blob'), Buffer.from('not a format anyone knows'));
  const out2 = await m.finish({ name: 'agent_browser_download', args: { path: join(dir, 'blob') }, token: t2, result: envelope({ ok: true, data: null }) });
  assert.equal(out2.settled.name, 'blob');
  assert.equal(out2.settled.extensionUncertain, true);
  assert.equal(existsSync(out2.settled.path), true);
}));

test('3.0 downloads: a second file with the same name lands beside the first; the session names the subfolder', withDir(async (dir) => {
  const m = manager(dir, { sessionDefault: () => 'login-v-rockwell' });
  const t1 = m.begin('agent_browser_download');
  writeFileSync(join(dir, 'report.pdf'), PDF);
  const first = await m.finish({ name: 'agent_browser_download', args: { path: join(dir, 'report.pdf') }, token: t1, result: envelope({ ok: true, data: null }) });
  assert.equal(first.settled.path, join(dir, 'login-v-rockwell', 'report.pdf'));

  const t2 = m.begin('agent_browser_download');
  writeFileSync(join(dir, 'report.pdf'), Buffer.concat([PDF, Buffer.from('%again')]));
  const second = await m.finish({ name: 'agent_browser_download', args: { session: 'shared lane', path: join(dir, 'report.pdf') }, token: t2, result: envelope({ ok: true, data: null }) });
  assert.equal(second.settled.path, join(dir, 'shared_lane', 'report.pdf'), 'an explicit session argument wins and is sanitized');

  const t3 = m.begin('agent_browser_download');
  writeFileSync(join(dir, 'report.pdf'), PDF);
  const third = await m.finish({ name: 'agent_browser_download', args: { path: join(dir, 'report.pdf') }, token: t3, result: envelope({ ok: true, data: null }) });
  assert.equal(third.settled.path, join(dir, 'login-v-rockwell', 'report (2).pdf'), 'never overwrites');
  assert.equal(readFileSync(first.settled.path).length, PDF.length);
  assert.equal(readFileSync(third.settled.path).length, PDF.length);
}));

test('3.0 downloads: a file the engine saved outside the managed folder is returned where it is (with its extension repaired if missing)', withDir(async (dir) => {
  const base = join(dir, 'base');
  const elsewhere = join(dir, 'elsewhere');
  mkdirSync(base, { recursive: true });
  mkdirSync(elsewhere, { recursive: true });
  const outside = join(elsewhere, 'manual');
  writeFileSync(outside, PDF);
  const m = createDownloadManager({ dir: () => base, pollMs: 10, stableMs: 25, defaultBudgetMs: 600 });
  const token = m.begin('agent_browser_download');
  const out = await m.finish({ name: 'agent_browser_download', args: {}, token, result: envelope({ ok: true, data: { path: outside } }) });
  assert.equal(out.settled.path, outside, 'never moved: it is not ours to move');
  assert.equal(out.settled.extensionUncertain, undefined);
  assert.equal(existsSync(outside), true);
}));

test('3.0 downloads: nothing new on disk leaves the vendor answer untouched; a non-download tool is never tokenized', withDir(async (dir) => {
  const m = manager(dir, { defaultBudgetMs: 120 });
  assert.equal(m.begin('agent_browser_open'), null, 'other tools are never tokenized');
  const off = createDownloadManager({ dir: () => null });
  assert.equal(off.begin('agent_browser_download'), null, 'no folder configured: downloads are off');
  const on = manager(dir, { defaultBudgetMs: 120 });
  const token = on.begin('agent_browser_download');
  const original = envelope({ success: false, error: 'Download was canceled' });
  const out = await on.finish({ name: 'agent_browser_download', args: {}, token, result: original });
  assert.equal(out.settled, null);
  assert.equal(out.result, original, 'no file, no rewrite: the vendor verdict stands');
  assert.deepEqual(readdirSync(dir), [], 'nothing invented in the folder');
}));

/* ------------------------------------------------- relay integration (3.0) */

function fakeChild() {
  const sent = [];
  return { sent, child: { stdin: { write(line) { sent.push(JSON.parse(line)); }, end() {} } } };
}
async function pump(relay, sent, out, respond, until, timeoutMs = 4000) {
  const started = Date.now();
  let seen = 0;
  while (!until()) {
    while (seen < sent.length) {
      const req = sent[seen++];
      const res = respond(req);
      if (res) relay.onChildData(JSON.stringify(res) + '\n');
    }
    if (Date.now() - started > timeoutMs) throw new Error('pump timeout: out=' + JSON.stringify(out));
    await sleep(5);
  }
}

test('3.0 downloads relay: a browser download answered "Download was canceled" comes back with the verified arya.path, and the audit line records it', withDir(async (dir) => {
  const { child, sent } = fakeChild();
  const out = [], audit = [];
  const relay = createPolicyRelay({
    lane: 'browser', child, write: (line) => out.push(JSON.parse(line)), audit: (entry) => audit.push(entry),
    downloads: createDownloadManager({ dir: () => dir, pollMs: 10, stableMs: 25, defaultBudgetMs: 1200 }),
  });
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 41, method: 'tools/call', params: { name: 'agent_browser_download', arguments: { session: 'lane-a', selector: '#export', path: join(dir, 'export.pdf') } } }) + '\n');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].params.name, 'agent_browser_download');
  // the page starts writing the file after the call was sent, then the engine answers "canceled"
  setTimeout(() => writeFileSync(join(dir, 'export.pdf'), PDF), 30);
  await Promise.resolve();
  const respond = (req) => ({ jsonrpc: '2.0', id: req.id, result: envelope({ success: false, data: null, error: 'Download was canceled' }) });
  await pump(relay, sent, out, respond, () => out.length > 0);
  const answer = out[0];
  assert.equal(answer.id, 41);
  const env = answer.result.structuredContent;
  assert.equal(env.ok, true);
  assert.equal(env.vendor.error, 'Download was canceled');
  assert.equal(env.arya.path, join(dir, 'lane-a', 'export.pdf'));
  assert.equal(existsSync(env.arya.path), true);
  assert.equal(audit.length, 1);
  assert.equal(audit[0].tool, 'agent_browser_download');
  assert.equal(audit[0].lane, 'browser');
  assert.equal(audit[0].download.path, env.arya.path);
  assert.equal(audit[0].download.bytes, PDF.length);
}));

test('3.0 truthful limits relay: a longer wait than the harness can hold is clamped to MAX_RELAY_WAIT_MS, shorter waits and other tools are untouched', () => {
  assert.equal(MAX_RELAY_WAIT_MS, 300000);
  assert.ok(MAX_RELAY_WAIT_MS < 315000, 'below the harness toolCallTimeoutMs of 315000');
  assert.equal(MAX_PENDING_CALLS, 1024);
  const { child, sent } = fakeChild();
  const relay = createPolicyRelay({ lane: 'browser', child, write: () => {} });
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'agent_browser_wait_for_text', arguments: { text: 'x', waitTimeoutMs: 600000 } } }) + '\n');
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'agent_browser_wait_for_text', arguments: { text: 'x', waitTimeoutMs: 45000 } } }) + '\n');
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'agent_browser_wait_ms', arguments: { timeoutMs: 999999 } } }) + '\n');
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'desktop_wait', arguments: { timeoutMs: 999999 } } }) + '\n');
  assert.equal(sent[0].params.arguments.waitTimeoutMs, MAX_RELAY_WAIT_MS);
  assert.equal(sent[1].params.arguments.waitTimeoutMs, 45000);
  assert.equal(sent[2].params.arguments.timeoutMs, MAX_RELAY_WAIT_MS);
  assert.equal(sent[3].params.arguments.timeoutMs, MAX_RELAY_WAIT_MS, 'the same ceiling holds for any lane: no wait outlasts the harness call ceiling');
});

test('3.0 downloads relay: the download folder the relay passes is the settings value with native backslashes', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../mcp/policy-relay.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes("env.AGENT_BROWSER_DOWNLOAD_PATH = platform() === 'win32' ? downloadPath.replace(/\\//g, '\\\\') : downloadPath"));
  assert.ok(src.includes("if (downloadPath && !cdp) env.AGENT_BROWSER_DOWNLOAD_PATH"), 'never set while attached over CDP');
  assert.ok(src.includes('downloads: lane === \'browser\' ? createDownloadManager('), 'the relay owns the download manager for the browser lane only');
});
