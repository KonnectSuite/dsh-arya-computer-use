// 3.0 — download manager shapes measured LIVE against real agent-browser 0.45.1
// (2026-12-19, throwaway harness, Windows Chrome 158):
//   * the vendor's MCP answer wraps the CLI JSON: { exitCode, response: { success, data, error, warning? }, stderr }
//     and an MCP-level argument error arrives as a JSON-RPC `error` ("path must be a string");
//   * agent_browser_download requires `path`; when it fails it leaves nothing on disk;
//   * a plain click saves the file into the download folder with the server's filename — the
//     relay's harvest() files it from the click's own result;
//   * a wait_for_download started after the click is answered from that filed download at once;
//   * a fresh Chrome profile downloads a CRX of its own as downloads.htm — never the model's file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createDownloadManager, unwrapEnvelope, vendorVerdict, isEngineArtifact,
} from '../mcp/downloads.mjs';
import { createPolicyRelay } from '../mcp/policy-relay.mjs';

const PDF = Buffer.from('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
const TXT = Buffer.from('late download body\n');
const CRX = Buffer.concat([Buffer.from('Cr24', 'latin1'), Buffer.alloc(200, 7)]);

function withDir(fn) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'arya-dl-live-'));
    try { await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
  };
}
const wrapped = (exitCode, response) => ({ exitCode, response, stderr: '' });
const envelope = (env) => ({ content: [{ type: 'text', text: JSON.stringify(env) }], structuredContent: env });
const fakeChild = () => { const sent = []; return { sent, child: { stdin: { write(line) { sent.push(JSON.parse(line)); }, end() {} } } }; };
const parse = (line) => JSON.parse(line);

test('3.0 live envelope: the 0.45.1 wrapper is recognised, its verdict is read, and the rewrite keeps exitCode/response and adds arya at both levels', async () => {
  const w = wrapped(1, { data: null, error: 'Download was canceled', success: false, warning: 'Chrome 158 is behind' });
  assert.equal(unwrapEnvelope(w).wrapped, true);
  assert.deepEqual(vendorVerdict(w), { ok: false, error: 'Download was canceled' });
  const ok = wrapped(0, { data: { path: 'C:\\x\\a.pdf' }, error: null, success: true });
  assert.deepEqual(vendorVerdict(ok), { ok: true, error: null });

  const dir = mkdtempSync(join(tmpdir(), 'arya-dl-live-'));
  try {
    const dest = join(dir, 'quarterly-report.pdf');
    const m = createDownloadManager({ dir: () => dir, pollMs: 10, stableMs: 25, defaultBudgetMs: 1200, sessionDefault: () => 'lane-a' });
    const token = m.begin('agent_browser_download', { path: dest });
    const finished = m.finish({ name: 'agent_browser_download', args: { path: dest }, token, result: envelope(w) });
    setTimeout(() => writeFileSync(dest, PDF), 30);
    const out = await finished;
    const env = out.result.structuredContent;
    assert.equal(out.result.isError, false);
    assert.equal(env.exitCode, 0);
    assert.equal(env.ok, true);
    assert.equal(env.response.success, true, 'the response verdict is fixed too');
    assert.equal(env.response.error, null);
    assert.deepEqual(env.vendor, { ok: false, error: 'Download was canceled' });
    assert.deepEqual(env.response.vendor, env.vendor);
    assert.equal(env.arya.path, join(dir, 'lane-a', 'quarterly-report.pdf'));
    assert.equal(env.response.arya.path, env.arya.path);
    assert.equal(env.arya.bytes, PDF.length);
    assert.equal(env.arya.verified, true);
    assert.equal(env.response.data.path, env.arya.path);
    assert.equal(env.response.warning, 'Chrome 158 is behind', 'the engine warning is kept');
    assert.match(env.note, /verified on disk/);
    assert.deepEqual(readFileSync(env.arya.path), PDF);
    assert.equal(existsSync(dest), false, 'moved out of the folder root into the session folder');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('3.0 live artifact: the engine\'s own CRX download (downloads.htm, Cr24 bytes) is never settled as the model\'s file', withDir(async (dir) => {
  assert.equal(isEngineArtifact('downloads.htm', join(dir, 'nope')), true);
  assert.equal(isEngineArtifact('downloads (2).htm', join(dir, 'nope')), true);
  const crxFile = join(dir, 'whatever.bin'); writeFileSync(crxFile, CRX);
  assert.equal(isEngineArtifact('whatever.bin', crxFile), true, 'CRX magic gives it away whatever its name');
  const real = join(dir, 'real.pdf'); writeFileSync(real, PDF);
  assert.equal(isEngineArtifact('real.pdf', real), false);
  rmSync(real);

  writeFileSync(join(dir, 'downloads.htm'), CRX);
  const m = createDownloadManager({ dir: () => dir, pollMs: 10, stableMs: 25, defaultBudgetMs: 200, sessionDefault: () => 'lane' });
  const t = m.begin('agent_browser_wait_for_download', {});
  const out = await m.finish({ name: 'agent_browser_wait_for_download', args: {}, token: t, result: envelope(wrapped(1, { data: null, error: 'Download was canceled', success: false })) });
  assert.equal(out.settled, null, 'the CRX artifact is not a download');
  assert.equal(existsSync(join(dir, 'downloads.htm')), true, 'left alone where the engine put it');
  assert.equal(existsSync(join(dir, 'lane')), false);
}));

test('3.0 live click+wait: a click that saves the file reports it on its own result; a wait started after it claims that file at once, even when the engine says "Download was canceled"', withDir(async (dir) => {
  const { child, sent } = fakeChild();
  const out = [];
  const relay = createPolicyRelay({
    lane: 'browser', child, write: (line) => out.push(parse(line)),
    downloads: createDownloadManager({ dir: () => dir, pollMs: 10, stableMs: 25, defaultBudgetMs: 150, sessionDefault: () => 'default' }),
  });
  // the click answers; the file is on disk when the answer is processed
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'agent_browser_click', arguments: { selector: '#late', session: 'lane-a' } } }) + '\n');
  writeFileSync(join(dir, 'late-note.txt'), TXT);
  relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 1, result: envelope(wrapped(0, { success: true, error: null, data: { clicked: '#late' } })) }) + '\n');
  assert.equal(out.length, 1);
  const clickEnv = out[0].result.structuredContent;
  assert.equal(clickEnv.exitCode, 0);
  assert.equal(clickEnv.arya.path, join(dir, 'lane-a', 'late-note.txt'));
  assert.equal(clickEnv.arya.bytes, TXT.length);
  assert.equal(clickEnv.arya.verified, true);
  assert.equal(clickEnv.response.data.clicked, '#late', 'the vendor data stays');
  assert.equal(existsSync(join(dir, 'lane-a', 'late-note.txt')), true);
  assert.equal(existsSync(join(dir, 'late-note.txt')), false);

  // the wait starts now: the engine says canceled, the plugin claims the filed download at once
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'agent_browser_wait_for_download', arguments: { session: 'lane-a' } } }) + '\n');
  const t0 = Date.now();
  relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 2, result: envelope(wrapped(1, { success: false, data: null, error: 'Download was canceled' })) }) + '\n');
  await new Promise((r) => setTimeout(r, 40));
  const answer = out[1];
  assert.equal(answer.id, 2);
  assert.ok(Date.now() - t0 < 100, 'answered at once, no second wait');
  const env = answer.result.structuredContent;
  assert.equal(env.ok, true);
  assert.equal(answer.result.isError, false);
  assert.deepEqual(env.vendor, { ok: false, error: 'Download was canceled' });
  assert.equal(env.arya.path, join(dir, 'lane-a', 'late-note.txt'));
  assert.equal(env.response.data.path, env.arya.path);
  assert.match(env.note, /verified on disk/);

  // a second wait has nothing left to claim: the vendor answer passes through untouched
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'agent_browser_wait_for_download', arguments: { session: 'lane-a' } } }) + '\n');
  relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 3, result: envelope(wrapped(1, { success: false, data: null, error: 'Download was canceled' })) }) + '\n');
  // nothing to claim: the relay waits out its short budget (150 ms) for a new file, then passes the vendor answer through
  for (let i = 0; i < 40 && out.length < 3; i++) await new Promise((r) => setTimeout(r, 25));
  assert.equal(out.length, 3, 'the third wait is answered');
  assert.equal(out[2].result.structuredContent.exitCode, 1, 'no file was claimed twice');
  assert.equal(out[2].result.structuredContent.arya, undefined);
  assert.equal(sent.length, 3, 'all three calls reached the engine');
}));

test('3.0 live default destination: agent_browser_download without a path (or with a bare name) is given one inside the managed folder by the relay', withDir(async (dir) => {
  const { child, sent } = fakeChild();
  const out = [];
  const relay = createPolicyRelay({ lane: 'browser', child, write: (line) => out.push(parse(line)), downloads: createDownloadManager({ dir: () => dir, sessionDefault: () => 'lane' }) });
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'agent_browser_download', arguments: { selector: '#dl' } } }) + '\n');
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'agent_browser_download', arguments: { selector: '#dl', path: 'report final.pdf' } } }) + '\n');
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 13, method: 'tools/call', params: { name: 'agent_browser_download', arguments: { selector: '#dl', path: 'C:\\elsewhere\\mine.pdf' } } }) + '\n');
  assert.equal(sent[0].params.arguments.path, join(dir, 'download'));
  assert.equal(sent[1].params.arguments.path, join(dir, 'report final.pdf'));
  assert.equal(sent[2].params.arguments.path, 'C:\\elsewhere\\mine.pdf', 'an absolute path the model chose is left alone');
}));

test('3.0 live MCP error: an argument error on a download call comes back at once instead of sitting behind the download wait', withDir(async (dir) => {
  const { child } = fakeChild();
  const out = [];
  const relay = createPolicyRelay({ lane: 'browser', child, write: (line) => out.push(parse(line)), downloads: createDownloadManager({ dir: () => dir, defaultBudgetMs: 5000, sessionDefault: () => 'lane' }) });
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 21, method: 'tools/call', params: { name: 'agent_browser_download', arguments: { selector: '#dl' } } }) + '\n');
  const t0 = Date.now();
  relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 21, error: { code: -32602, message: 'path must be a string' } }) + '\n');
  assert.equal(out.length, 1);
  assert.ok(Date.now() - t0 < 200, 'no wait for a file that no call was started for');
  assert.equal(out[0].error.code, -32602);
  assert.equal(out[0].error.message, 'path must be a string');
}));

test('3.0 live extensionless: a file the click saved without an extension gets .pdf from its own bytes in the session folder', withDir(async (dir) => {
  const m = createDownloadManager({ dir: () => dir, pollMs: 10, stableMs: 25, defaultBudgetMs: 1200, sessionDefault: () => 'lane-a' });
  const t = m.begin('agent_browser_wait_for_download', {});
  const finished = m.finish({ name: 'agent_browser_wait_for_download', args: {}, token: t, result: envelope(wrapped(1, { success: false, data: null, error: 'Download completed but no file is at C:\\x\\statement' })) });
  setTimeout(() => writeFileSync(join(dir, 'statement'), PDF), 30);
  const out = await finished;
  assert.equal(out.settled.path, join(dir, 'lane-a', 'statement.pdf'));
  assert.equal(out.settled.name, 'statement.pdf');
  assert.equal(out.settled.bytes, PDF.length);
  assert.equal(out.settled.extensionUncertain, undefined);
  assert.equal(out.result.structuredContent.ok, true);
  assert.equal(out.result.structuredContent.arya.name, 'statement.pdf');
  assert.deepEqual(out.result.structuredContent.vendor, { ok: false, error: 'Download completed but no file is at C:\\x\\statement' });
}));
