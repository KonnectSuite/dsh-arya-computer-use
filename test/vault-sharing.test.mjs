// 3.3.0 login guides: the saved sign-in only (label, site, username, Remember me).
// A version 1 guide from an older build still imports; its old notes are kept
// read-only on the vault page and never returned to the model. Dummy data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildGuide, serialiseGuide, parseGuide, guideFileName, GuideError, GUIDE_MESSAGES, GUIDE_KEYS, LOGIN_GUIDE_VERSION,
} from '../mcp/login-guide.mjs';
import {
  addEntry, updateEntry, deleteEntry, listEntries, listPageEntries, findEntry, agentEntry,
  exportGuide, importGuide,
} from '../mcp/vault.mjs';
import { callVaultTool } from '../mcp/vault-relay.mjs';
import { createVaultHandler, VAULT_PATH, VAULT_TOKEN_HEADER } from '../mcp/vault-http.mjs';

const WIN = process.platform === 'win32';
const ROOT = join(import.meta.dirname, '..');
const DUMMY = 'DummyPass!234';
const TOKEN = 'test-vault-token';
const WHEN = '2026-11-01T10:00:00.000Z';
const tempDir = () => mkdtempSync(join(tmpdir(), 'arya-vault-share-'));
const code = (fn) => { try { fn(); return null; } catch (e) { return e instanceof GuideError ? e.code : 'other'; } };

const ROCK = { label: 'Rockwell Automation', site: 'https://rockwellautomation.com', username: 'ada.test@example.com', rememberMe: true };
const writeStore = (file, entries) => writeFileSync(file, JSON.stringify({ format: 1, entries }, null, 2));
const legacyRock = (over = {}) => ({
  id: 'v-aaaa00000001', ...ROCK, whenToUse: 'Rockwell knowledge base, TechConnect', instructions: 'Enter username, Continue, then password.\r\nPick "No" on Stay signed in.',
  createdAt: WHEN, updatedAt: WHEN, secret: { alg: 'dpapi-currentuser-v1', scope: 'CurrentUser', data: 'ZmFrZS1zZWNyZXQtZGF0YQ==' }, ...over,
});
const guideOf = (patch = {}) => ({ ...buildGuide({ label: 'Sample Login', site: 'sample.example', username: 'u@example.com', rememberMe: null }), ...patch });

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}
function httpCall(port, method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port, method, path, headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}), ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* not json */ }
        resolve({ status: res.statusCode, text, json });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

test('3.3.0 guide format: six keys in order — saved sign-in only, version 2, no notes and no secret', () => {
  const guide = buildGuide(ROCK);
  assert.deepEqual(Object.keys(guide), ['kind', 'version', 'label', 'site', 'username', 'rememberMe']);
  assert.deepEqual(GUIDE_KEYS, ['kind', 'version', 'label', 'site', 'username', 'rememberMe']);
  assert.equal(guide.version, LOGIN_GUIDE_VERSION);
  assert.equal(guide.version, 2);
  assert.equal(guide.kind, 'aryacode-login-guide');
  const text = serialiseGuide({ ...guide, whenToUse: 'ignored', instructions: 'ignored' });
  for (const banned of ['whenToUse', 'instructions', 'secret', 'password', 'dpapi', 'hasPassword', 'createdAt', 'id"']) assert.equal(text.includes(banned), false, 'guide text must not carry ' + banned);
  assert.deepEqual(Object.keys(JSON.parse(text)), ['kind', 'version', 'label', 'site', 'username', 'rememberMe']);
});

test('3.3.0 guide file name: <label-slug>.aryaguide.json with host and "login" fallbacks', () => {
  assert.equal(guideFileName('Rockwell Automation!', 'https://rockwellautomation.com'), 'rockwell-automation.aryaguide.json');
  assert.equal(guideFileName('', 'https://kb.contoso.example/login'), 'kb-contoso-example.aryaguide.json');
  assert.equal(guideFileName('', 'not a host'), 'login.aryaguide.json');
});

test('3.3.0 parseGuide: the canonical guide round-trips; BOM, prose, a fence and CRLF are tolerated; rememberMe unset is null', () => {
  const back = parseGuide(serialiseGuide(buildGuide(ROCK)));
  assert.deepEqual(back, { kind: 'aryacode-login-guide', version: 2, label: ROCK.label, site: ROCK.site, username: ROCK.username, rememberMe: true });
  const fenced = '\uFEFFHere is the guide:\r\n```json\r\n' + JSON.stringify(guideOf({ rememberMe: false }), null, 2).replace(/\n/g, '\r\n') + '\r\n```\r\nThanks';
  assert.equal(parseGuide(fenced).rememberMe, false);
  assert.equal(parseGuide(guideOf()).rememberMe, null);
});

test('3.3.0 parseGuide refusals: not a guide, a newer version, notes in a version 2 guide, wrong types, bad Remember me', () => {
  assert.equal(code(() => parseGuide('hello')), 'invalid_guide');
  assert.equal(code(() => parseGuide({ ...guideOf(), kind: 'other' })), 'invalid_guide');
  assert.equal(code(() => parseGuide({ ...guideOf(), version: 3 })), 'unsupported_version');
  assert.equal(code(() => parseGuide({ ...guideOf(), version: 0 })), 'invalid_guide');
  assert.equal(code(() => parseGuide({ ...guideOf(), whenToUse: 'kb' })), 'unknown_field');
  assert.equal(code(() => parseGuide({ ...guideOf(), instructions: 'steps' })), 'unknown_field');
  assert.equal(code(() => parseGuide({ ...guideOf(), extra: 'x' })), 'unknown_field');
  assert.equal(code(() => parseGuide({ ...guideOf(), username: ['a'] })), 'invalid_field');
  assert.equal(code(() => parseGuide({ ...guideOf(), rememberMe: 'yes' })), 'invalid_field');
  assert.equal(code(() => parseGuide({ ...guideOf(), site: 'not a host' })), 'invalid_site');
  assert.equal(code(() => parseGuide({ ...guideOf(), label: '' })), 'missing_label');
  try { parseGuide({ ...guideOf(), version: 3 }); } catch (e) { assert.equal(e.message, GUIDE_MESSAGES.newer); }
});

test('3.3.0 import refuses a file that carries a password or any secret-looking field, and never echoes its value', () => {
  const SECRET = 'Dummy!Leak-9x';
  for (const field of ['password', 'secret', 'token', 'dpapi']) {
    let caught = null;
    try { parseGuide(JSON.stringify({ ...guideOf(), [field]: SECRET })); } catch (e) { caught = e; }
    assert.ok(caught instanceof GuideError);
    assert.equal(caught.code, 'secret_field_present');
    assert.equal(caught.message, GUIDE_MESSAGES.secret);
    assert.equal(caught.message.includes(SECRET), false);
  }
});

test('3.3.0 version 1 guide: still imports; its old notes are kept read-only on the entry and hidden from the agent', async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    const v1 = { kind: 'aryacode-login-guide', version: 1, label: 'Rockwell Automation', site: 'rockwellautomation.com', username: 'ada.test@example.com', whenToUse: 'Rockwell KB, TechConnect', instructions: 'Enter username, Continue, then password.\r\nPick "No" on Stay signed in.', rememberMe: true };
    const parsed = parseGuide(JSON.stringify(v1));
    assert.equal(parsed.version, 2, 'a v1 guide is normalised to the current version');
    assert.deepEqual(parsed.legacyNotes, { whenToUse: 'Rockwell KB, TechConnect', instructions: 'Enter username, Continue, then password.\nPick "No" on Stay signed in.' });
    const res = importGuide(JSON.stringify(v1), {}, file);
    assert.equal(res.ok, true);
    assert.equal(res.updatedExisting, false);
    assert.equal(res.legacyNotesSaved, true);
    assert.match(res.entry.id, /^v-[0-9a-f]{12}$/);
    assert.equal(res.entry.hasPassword, false, 'a guide never carries a password');
    assert.equal(res.entry.rememberMe, true);
    assert.equal(res.entry.legacyNotes.whenToUse, 'Rockwell KB, TechConnect');
    const raw = JSON.parse(readFileSync(file, 'utf8')).entries[0];
    assert.equal(raw.whenToUse, 'Rockwell KB, TechConnect');
    assert.equal(raw.instructions, 'Enter username, Continue, then password.\nPick "No" on Stay signed in.');
    assert.equal('secret' in raw, false);
    // the model never sees the notes: listEntries and vault_list are clean
    assert.equal(JSON.stringify(listEntries(file)).includes('TechConnect'), false);
    assert.equal(listEntries(file)[0].whenToUse, undefined);
    const listedByTool = await callVaultTool('vault_list', {}, { file });
    assert.equal(listedByTool.content[0].text.includes('TechConnect'), false);
    assert.equal(listedByTool.content[0].text.includes('Stay signed in'), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('3.3.0 exportGuide: built from the agent view only; no password, ciphertext, id, timestamps or old notes', () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  writeStore(file, [legacyRock()]);
  try {
    const res = exportGuide('v-aaaa00000001', file);
    assert.deepEqual(res.guide, buildGuide(agentEntry(legacyRock())));
    assert.deepEqual(Object.keys(res.guide), ['kind', 'version', 'label', 'site', 'username', 'rememberMe']);
    for (const banned of [DUMMY, 'ZmFrZS1zZWNyZXQtZGF0YQ', 'v-aaaa00000001', 'createdAt', 'updatedAt', 'hasPassword', 'TechConnect', 'Stay signed in', 'whenToUse', 'instructions']) {
      assert.equal(res.text.includes(banned), false, 'export must not carry ' + banned);
    }
    assert.equal(exportGuide('v-nope', file), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('3.3.0 importGuide: a new entry with a fresh id, no secret, rememberMe carried; duplicate refused; update-guide refreshes Remember me and keeps the password', { skip: !WIN }, () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    const created = addEntry({ label: 'Original Label', site: 'rockwellautomation.com', username: 'ada.test@example.com', password: DUMMY, rememberMe: true }, file);
    const g = buildGuide({ label: 'Other Name', site: 'sap.example', username: 'b@example.com', rememberMe: false });
    const res = importGuide(JSON.stringify(g), {}, file);
    assert.equal(res.ok, true);
    assert.notEqual(res.entry.id, created.id);
    assert.equal(res.entry.hasPassword, false);
    assert.equal(res.entry.rememberMe, false);
    assert.equal(res.entry.legacyNotes, null);
    assert.equal('secret' in JSON.parse(readFileSync(file, 'utf8')).entries.find((e) => e.id === res.entry.id), false);
    // a guide for a login already in the vault is refused, never overwritten
    const dup = importGuide(JSON.stringify(buildGuide({ label: 'Original Label', site: 'rockwellautomation.com', username: 'ada.test@example.com', rememberMe: false })), {}, file);
    assert.equal(dup.ok, false);
    assert.equal(dup.error, 'duplicate_entry');
    assert.equal(findEntry(created.id, file).rememberMe, true, 'the existing entry is unchanged by a plain import');
    // update-guide refreshes Remember me (and fills old notes only when the entry has none) but keeps the password and label
    const v1 = { kind: 'aryacode-login-guide', version: 1, label: 'Ignored Label', site: 'rockwellautomation.com', username: 'ada.test@example.com', whenToUse: 'Old words', instructions: 'Old steps', rememberMe: false };
    const upd = importGuide(JSON.stringify(v1), { mode: 'update-guide' }, file);
    assert.equal(upd.ok, true);
    assert.equal(upd.updatedExisting, true);
    assert.equal(upd.legacyNotesSaved, true);
    const after = findEntry(created.id, file);
    assert.equal(after.rememberMe, false);
    assert.equal(after.label, 'Original Label');
    assert.equal(after.secret.data, findEntry(created.id, file).secret.data);
    assert.equal(after.whenToUse, 'Old words');
    assert.equal(listEntries(file).find((e) => e.id === created.id).whenToUse, undefined);
    // a second update-guide never overwrites the notes already kept
    importGuide(JSON.stringify({ ...v1, whenToUse: 'Newer words' }), { mode: 'update-guide' }, file);
    assert.equal(findEntry(created.id, file).whenToUse, 'Old words');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('3.3.0 needs-password entries: listed as hasPassword:false; vault_fill refuses with no_password before any page read or decrypt', async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    const res = importGuide(JSON.stringify(buildGuide(ROCK)), {}, file);
    assert.equal(res.ok, true);
    const listed = listEntries(file);
    assert.equal(listed[0].hasPassword, false);
    assert.equal(listed[0].rememberMe, true);
    assert.equal(findEntry(res.entry.id, file).secret, undefined);
    let called = false;
    const out = await callVaultTool('vault_fill', { id: res.entry.id }, {
      file,
      call: async () => { called = true; return { content: [], structuredContent: {} }; },
      decrypt: () => { called = true; throw new Error('decrypt must not be called'); },
    });
    assert.equal(out.isError, true);
    assert.equal(JSON.parse(out.content[0].text).error, 'no_password');
    assert.equal(called, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('3.3.0 canary: the password and the ciphertext appear in no export or import response, and no guide path ever decrypts', async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  writeStore(file, [legacyRock()]);
  try {
    const outputs = [];
    outputs.push(exportGuide('v-aaaa00000001', file));
    outputs.push(importGuide(serializedPlain(), {}, join(dir, 'b.json')));
    outputs.push(await callVaultTool('vault_list', {}, { file }));
    outputs.push(await callVaultTool('vault_get', { id: 'v-aaaa00000001' }, { file }));
    const text = JSON.stringify(outputs);
    assert.equal(text.includes('ZmFrZS1zZWNyZXQtZGF0YQ'), false);
    assert.equal(text.includes('dpapi'), false);
    for (const rel of ['mcp/login-guide.mjs', 'mcp/login-inventory.mjs']) {
      const src = readFileSync(join(ROOT, rel), 'utf8').replace(/^\s*\/\/[^\n]*$/gm, '');
      assert.equal(src.includes('unprotectSecret'), false, rel + ' never decrypts');
      assert.equal(src.includes('entry.secret'), false, rel + ' never reads a secret');
    }
    const vault = readFileSync(join(ROOT, 'mcp/vault.mjs'), 'utf8');
    const exp = vault.slice(vault.indexOf('export function exportGuide'), vault.indexOf('export function importGuide')).replace(/^\s*\/\/[^\n]*$/gm, '');
    assert.equal(exp.includes('unprotectSecret'), false, 'exportGuide never decrypts');
    assert.equal(exp.includes('entry.secret') || exp.includes('.secret'), false, 'exportGuide never touches the secret');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
function serializedPlain() {
  return serialiseGuide(buildGuide({ label: 'Plain Guide', site: 'plain.example', username: 'p@example.com', rememberMe: null }));
}

test('3.3.0 vault route: export/import keep the guards; GET carries credentials + legacyNotes but no guideProposal or pendingGuides', async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  writeStore(file, [legacyRock()]);
  const handler = createVaultHandler({ file, capabilityToken: TOKEN });
  const { server, port } = await startServer((req, res) => handler(req, res));
  const ok = { [VAULT_TOKEN_HEADER]: TOKEN };
  try {
    let r = await httpCall(port, 'GET', VAULT_PATH);
    assert.equal(r.status, 401, 'token header is required');
    r = await httpCall(port, 'GET', VAULT_PATH, { headers: ok });
    assert.equal(r.status, 200);
    assert.equal(r.json.entries[0].hasPassword, true);
    assert.equal(r.json.entries[0].legacyNotes.whenToUse, 'Rockwell knowledge base, TechConnect');
    assert.equal('guideProposal' in r.json.entries[0], false);
    assert.equal('pendingGuides' in r.json, false);

    r = await httpCall(port, 'POST', VAULT_PATH, { headers: ok, body: { action: 'export', id: 'v-aaaa00000001' } });
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.json.guide), ['kind', 'version', 'label', 'site', 'username', 'rememberMe']);
    assert.equal(r.text.includes('TechConnect'), false);
    assert.equal(r.text.includes('ZmFrZS'), false);

    r = await httpCall(port, 'POST', VAULT_PATH, { headers: { ...ok, Origin: 'https://evil.example' }, body: { action: 'import', guide: serializedPlain() } });
    assert.equal(r.status, 403, 'foreign Origin is refused');

    r = await httpCall(port, 'POST', VAULT_PATH, { headers: ok, body: { action: 'import', guide: serializedPlain(), dryRun: true } });
    assert.equal(r.status, 200);
    assert.equal(r.json.kind, 'guide');
    assert.equal(r.json.guide.label, 'Plain Guide');
    assert.equal(listEntries(file).length, 1, 'dryRun adds nothing');

    r = await httpCall(port, 'POST', VAULT_PATH, { headers: ok, body: { action: 'import', guide: serializedPlain() } });
    assert.equal(r.status, 200);
    assert.equal(r.json.entry.hasPassword, false);
    assert.equal(listEntries(file).length, 2);

    for (const action of ['approve-guide', 'reject-guide']) {
      r = await httpCall(port, 'POST', VAULT_PATH, { headers: ok, body: { action, id: 'v-aaaa00000001' } });
      assert.equal(r.status, 400);
      assert.equal(r.json.error, 'unknown_action');
    }
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.3.0 host gate unchanged: an imported guide for *.contoso.example still refuses vault_fill on contoso.example and any other host', async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    const res = importGuide(JSON.stringify(buildGuide({ label: 'Contoso', site: '*.contoso.example', username: 'jdoe@example.com', rememberMe: null })), {}, file);
    assert.equal(res.entry.site, '*.contoso.example');
    let called = false;
    const wrong = await callVaultTool('vault_fill', { id: res.entry.id }, { file, call: async () => { called = true; return { content: [], structuredContent: {} }; } });
    assert.equal(wrong.isError, true);
    assert.equal(JSON.parse(wrong.content[0].text).error, 'no_password');
    assert.equal(called, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('3.3.0 export of a real DPAPI entry never carries the password or ciphertext', { skip: !WIN }, () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    const created = addEntry({ label: 'Real Entry', site: 'login.example.com', username: 'ada@example.com', password: DUMMY, rememberMe: false, whenToUse: 'ignored note', instructions: 'ignored steps' }, file);
    const res = exportGuide(created.id, file);
    assert.equal(res.text.includes(DUMMY), false);
    assert.equal(res.text.includes(findEntry(created.id, file).secret.data), false);
    assert.equal(res.guide.rememberMe, false);
    assert.deepEqual(Object.keys(res.guide), ['kind', 'version', 'label', 'site', 'username', 'rememberMe']);
    assert.equal(res.text.includes('ignored'), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
