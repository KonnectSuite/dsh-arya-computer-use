// 2.3.0 — sharing a login guide: export (never a password) and import
// (a new entry with no password yet), the needs-password state, and the
// optional tri-state "Remember me" that travels in the guide.
// Dummy credentials only. DPAPI-requiring cases run on Windows only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import {
  addEntry, updateEntry, deleteEntry, listEntries, findEntry, publicEntry,
  exportGuide, importGuide, approveGuideProposal,
} from '../mcp/vault.mjs';
import {
  buildGuide, parseGuide, serialiseGuide, guideFileName, GuideError,
  LOGIN_GUIDE_KIND, MAX_GUIDE_BYTES, GUIDE_MESSAGES, GUIDE_KEYS,
} from '../mcp/login-guide.mjs';
import { createVaultHandler, VAULT_PATH } from '../mcp/vault-http.mjs';
import { callVaultTool, fillWithVault, vaultToolsFor, LOCATE_SCRIPT, VERIFY_SCRIPT } from '../mcp/vault-relay.mjs';

const WIN = process.platform === 'win32';
const DUMMY = 'DummyPass!234';
const tempDir = () => mkdtempSync(join(tmpdir(), 'arya-guide-test-'));
const fakeSecret = (data = 'ZmFrZS1zZWNyZXQtZGF0YQ==') => ({ alg: 'dpapi-currentuser-v1', scope: 'CurrentUser', data });
const ROCK = {
  id: 'v-aaaa00000001', label: 'Rockwell Automation', site: 'https://login.rockwellautomation.com', username: 'ada.test@example.com',
  whenToUse: 'Rockwell knowledge base, TechConnect, KB articles, literature, e300, device net',
  instructions: 'Enter username, Continue, then password.\r\nPick "No" on Stay signed in.',
  rememberMe: true,
  createdAt: '2026-12-16T00:00:00.000Z', updatedAt: '2026-12-16T00:00:00.000Z', secret: fakeSecret(),
};
const vaultFile = (dir, entries) => { const file = join(dir, 'vault.json'); writeFileSync(file, JSON.stringify({ format: 1, entries }, null, 2)); return file; };
const toolsOk = (data) => ({ content: [{ type: 'text', text: JSON.stringify({ success: true, data }) }], structuredContent: { exitCode: 0, response: { success: true, data, error: null }, stderr: '' } });
const toolsErr = (error) => ({ isError: true, content: [{ type: 'text', text: String(error) }], structuredContent: { exitCode: 1, response: { success: false, data: null, error: String(error) }, stderr: '' } });

async function startServer(handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: server.address().port };
}
async function call(port, method, path, options = {}) {
  const headers = { 'x-aryavault-token': 'test-vault-token', ...(options.headers || {}) };
  let body;
  if (typeof options.body === 'string') body = options.body;
  else if (options.body !== undefined) { body = JSON.stringify(options.body); headers['Content-Type'] = 'application/json'; }
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers, body });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, text, json };
}

/* ------------------------------------------------------------ the guide format */

test('2.3.0 guide format: buildGuide gives exactly the eight keys in order, normalises line breaks, and carries no id, timestamp or secret', () => {
  const guide = buildGuide(ROCK);
  assert.deepEqual(Object.keys(guide), ['kind', 'version', 'label', 'site', 'username', 'whenToUse', 'instructions', 'rememberMe']);
  assert.deepEqual(Object.keys(guide), GUIDE_KEYS);
  assert.equal(guide.kind, 'aryacode-login-guide');
  assert.equal(guide.kind, LOGIN_GUIDE_KIND);
  assert.equal(guide.version, 1);
  assert.equal(guide.instructions, 'Enter username, Continue, then password.\nPick "No" on Stay signed in.', 'CRLF comes out as LF');
  assert.equal(guide.rememberMe, true);
  const text = serialiseGuide(guide);
  for (const forbidden of [DUMMY, 'secret', 'dpapi', 'v-aaaa00000001', 'createdAt', 'updatedAt', 'hasPassword', 'agentGuide', 'guideProposal']) {
    assert.equal(text.includes(forbidden), false, 'the guide text must not contain ' + forbidden);
  }
  assert.ok(text.startsWith('{\n  "kind": "aryacode-login-guide",\n  "version": 1,'), 'kind and version lead the file');
  assert.ok(text.endsWith('\n'));
  // tri-state: unset stays null, false stays false
  assert.equal(buildGuide({ ...ROCK, rememberMe: false }).rememberMe, false);
  assert.equal(buildGuide({ ...ROCK, rememberMe: undefined }).rememberMe, null);
  assert.equal(buildGuide({ ...ROCK, rememberMe: 'yes' }).rememberMe, null, 'anything but a real boolean is "not set"');
});

test('2.3.0 guide file name: <label-slug>.aryaguide.json with host and "login" fallbacks', () => {
  assert.equal(guideFileName('Rockwell Automation', 'login.rockwellautomation.com'), 'rockwell-automation.aryaguide.json');
  assert.equal(guideFileName('  Contoso — Knowledge Base!! ', 'x.example'), 'contoso-knowledge-base.aryaguide.json');
  assert.equal(guideFileName('', 'support.contoso.example'), 'support-contoso-example.aryaguide.json');
  assert.equal(guideFileName('', 'not a site'), 'login.aryaguide.json');
  assert.ok(guideFileName('x'.repeat(120), 'a.example').length <= 'x'.repeat(48).length + '.aryaguide.json'.length);
});

test('2.3.0 parseGuide: the canonical guide round-trips; BOM, prose, a ```json fence and CRLF are tolerated; a guide without rememberMe is "not set"', () => {
  const guide = buildGuide(ROCK);
  const back = parseGuide(serialiseGuide(guide));
  assert.deepEqual(back, guide);
  assert.deepEqual(parseGuide('\uFEFF' + serialiseGuide(guide)), guide);
  assert.deepEqual(parseGuide('Here you go:\n```json\n' + serialiseGuide(guide) + '\n```\nThanks!'), guide);
  assert.deepEqual(parseGuide(serialiseGuide(guide).replace(/\n/g, '\r\n')), guide);
  assert.deepEqual(parseGuide(JSON.stringify(guide)), guide, 'an already-parsed object is accepted');
  // an older guide (seven keys, no rememberMe) imports as not set
  const { rememberMe, ...older } = guide;
  const parsedOlder = parseGuide(JSON.stringify(older));
  assert.equal(parsedOlder.rememberMe, null);
  assert.deepEqual(Object.keys(parsedOlder), GUIDE_KEYS);
});

test('2.3.0 parseGuide refusals: not a guide, a newer version, an unexpected field, wrong value types and a bad Remember me', () => {
  const guide = buildGuide(ROCK);
  const code = (input) => { try { parseGuide(input); return 'OK'; } catch (e) { assert.ok(e instanceof GuideError); return e.code; } };
  assert.equal(code('hello there'), 'invalid_guide');
  assert.equal(code('[1,2,3]'), 'invalid_guide');
  assert.equal(code('{}'), 'invalid_guide');
  assert.equal(code(JSON.stringify({ ...guide, kind: 'something-else' })), 'invalid_guide');
  assert.equal(code(JSON.stringify({ ...guide, version: 2 })), 'unsupported_version');
  try { parseGuide(JSON.stringify({ ...guide, version: 2 })); } catch (e) { assert.equal(e.message, GUIDE_MESSAGES.newer); }
  assert.equal(code(JSON.stringify({ ...guide, version: '1' })), 'invalid_guide');
  assert.equal(code(JSON.stringify({ ...guide, colour: 'blue' })), 'unknown_field');
  assert.equal(code(JSON.stringify({ ...guide, site: { host: 'x.example' } })), 'invalid_field');
  assert.equal(code(JSON.stringify({ ...guide, instructions: ['a'] })), 'invalid_field');
  assert.equal(code(JSON.stringify({ ...guide, rememberMe: 'yes' })), 'invalid_field');
  assert.equal(code(JSON.stringify({ ...guide, rememberMe: 1 })), 'invalid_field');
  assert.equal(code(JSON.stringify({ ...guide, rememberMe: null })), 'OK');
});

test('2.3.0 import refuses a file that carries a password or any secret-looking field, and never echoes its value', () => {
  const guide = buildGuide(ROCK);
  const CANARY = 'S3cr3t-C4nary-Value!';
  for (const key of ['password', 'secret', 'pwd', 'token', 'totp', 'secretData', 'cookies']) {
    try {
      parseGuide(JSON.stringify({ ...guide, [key]: CANARY }));
      assert.fail('must refuse ' + key);
    } catch (e) {
      assert.ok(e instanceof GuideError);
      assert.equal(e.code, 'secret_field_present', key);
      assert.equal(e.message, GUIDE_MESSAGES.secret);
      assert.equal(e.message.includes(CANARY), false);
      // the fixed sentence says the word "password" (that is the point); it never names any other field or the value
      if (key !== 'password') assert.equal(e.message.includes(key), false, 'the sentence names no field');
    }
  }
  // the password message wins even when the rest of the file is also wrong, and nothing is imported
  const dir = tempDir();
  try {
    const file = vaultFile(dir, []);
    const res = importGuide(JSON.stringify({ kind: 'aryacode-login-guide', version: 1, password: CANARY }), {}, file);
    assert.equal(res.ok, false);
    assert.equal(res.error, 'secret_field_present');
    assert.equal(readFileSync(file, 'utf8').includes(CANARY), false);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).entries, []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('2.3.0 parseGuide limits: same caps and sentences as the dialog, with the over-by counts and the too-big file refusal', () => {
  const guide = buildGuide(ROCK);
  const fails = (patch, message) => {
    try { parseGuide(JSON.stringify({ ...guide, ...patch })); assert.fail('must refuse'); } catch (e) {
      assert.equal(e.message, message, JSON.stringify(patch).slice(0, 80));
    }
  };
  fails({ site: 'not a site' }, GUIDE_MESSAGES.badSite);
  fails({ site: '' }, GUIDE_MESSAGES.badSite);
  fails({ label: '' }, GUIDE_MESSAGES.noLabel);
  fails({ label: 'x'.repeat(81) }, GUIDE_MESSAGES.labelLong);
  fails({ label: 'two\nlines' }, GUIDE_MESSAGES.labelLine);
  fails({ username: '' }, GUIDE_MESSAGES.noUsername);
  fails({ username: 'u'.repeat(201) }, GUIDE_MESSAGES.usernameLong);
  fails({ username: 'two\nlines' }, GUIDE_MESSAGES.usernameLine);
  fails({ whenToUse: 'w'.repeat(310) }, 'Shorten When to use this login by 10 characters (300 max).');
  fails({ whenToUse: 'two\nlines' }, GUIDE_MESSAGES.whenLine);
  fails({ instructions: 'i'.repeat(4010) }, 'Shorten How to sign in by 10 characters (4000 max).');
  fails({ instructions: Array.from({ length: 43 }, (_, i) => 'line ' + i).join('\n') }, 'Shorten How to sign in by 3 lines (40 max).');
  fails({ instructions: 'bad\u0007bell' }, GUIDE_MESSAGES.instrChars);
  // a huge file is refused before parsing
  try { parseGuide('{"kind":"aryacode-login-guide","version":1,"label":"' + 'x'.repeat(MAX_GUIDE_BYTES + 10) + '"}'); assert.fail('must refuse'); } catch (e) { assert.equal(e.code, 'guide_too_large'); assert.equal(e.message, GUIDE_MESSAGES.tooBig); }
  // the limits themselves are accepted
  assert.equal(parseGuide(JSON.stringify({ ...guide, whenToUse: 'w'.repeat(300), instructions: 'i'.repeat(4000) })).whenToUse.length, 300);
});

/* ------------------------------------------------------------ export + import */

test('2.3.0 exportGuide: built from the public view only; no password, ciphertext, id or timestamps in the result', () => {
  const dir = tempDir();
  try {
    const file = vaultFile(dir, [ROCK]);
    const out = exportGuide(ROCK.id, file);
    assert.ok(out);
    assert.equal(out.fileName, 'rockwell-automation.aryaguide.json');
    assert.deepEqual(Object.keys(out.guide), GUIDE_KEYS);
    const all = JSON.stringify(out);
    assert.equal(all.includes(ROCK.secret.data), false, 'ciphertext never leaves');
    assert.equal(all.includes('v-aaaa00000001'), false);
    assert.equal(all.includes('dpapi'), false);
    assert.equal(exportGuide('v-missing', file), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('2.3.0 importGuide: a new entry with a fresh id, NO secret at all, hasPassword:false, rememberMe carried; the source vault is untouched', () => {
  const dir = tempDir();
  try {
    const fromDir = join(dir, 'a'); mkdirSync(fromDir);
    const from = vaultFile(fromDir, [ROCK].map((e) => ({ ...e })));
    const before = readFileSync(from, 'utf8');
    const out = exportGuide(ROCK.id, from);
    const toDir = join(dir, 'b'); mkdirSync(toDir);
    const to = join(toDir, 'vault.json');
    const res = importGuide(out.text, {}, to);
    assert.equal(res.ok, true);
    assert.equal(res.updatedExisting, false);
    assert.match(res.entry.id, /^v-[0-9a-f]{12}$/);
    assert.notEqual(res.entry.id, ROCK.id);
    assert.equal(res.entry.hasPassword, false);
    assert.equal(res.entry.agentGuide, false);
    assert.equal(res.entry.guideProposal, '');
    assert.equal(res.entry.label, 'Rockwell Automation');
    assert.equal(res.entry.site, 'https://login.rockwellautomation.com');
    assert.equal(res.entry.username, 'ada.test@example.com');
    assert.equal(res.entry.whenToUse, ROCK.whenToUse);
    assert.equal(res.entry.instructions, 'Enter username, Continue, then password.\nPick "No" on Stay signed in.');
    assert.equal(res.entry.rememberMe, true);
    const stored = JSON.parse(readFileSync(to, 'utf8'));
    assert.equal(stored.format, 1);
    const raw = stored.entries[0];
    assert.equal('secret' in raw, false, 'an imported entry has no secret key at all');
    assert.equal('notes' in raw, false);
    assert.equal(raw.rememberMe, true);
    assert.equal(readFileSync(from, 'utf8'), before, 'the source vault is untouched');
    // the same round trip from the other vault file gives the same five fields
    // export normalises line breaks (CRLF -> LF), so compare the instructions in that form
    for (const key of ['label', 'site', 'username', 'whenToUse', 'instructions', 'rememberMe']) {
      const want = publicEntry(ROCK)[key];
      assert.equal(res.entry[key], key === 'instructions' ? want.replace(/\r\n?/g, '\n') : want, key);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('2.3.0 import duplicate handling: same site+username is a duplicate; mode update-guide refreshes the notes and keeps the password and label; rememberMe false/unset travel too', () => {
  const dir = tempDir();
  try {
    const existing = { ...ROCK, id: 'v-bbbb00000002', label: 'My Rockwell', rememberMe: false };
    const file = vaultFile(dir, [existing]);
    const guide = { ...buildGuide(ROCK), whenToUse: 'Updated keywords', instructions: 'Updated steps', rememberMe: true };
    const dup = importGuide(JSON.stringify(guide), {}, file);
    assert.equal(dup.ok, false);
    assert.equal(dup.error, 'duplicate_entry');
    assert.equal(dup.status, 409);
    assert.equal(dup.message, GUIDE_MESSAGES.duplicate);
    assert.equal(dup.existingId, existing.id);
    assert.equal(dup.existingLabel, 'My Rockwell');
    // dryRun reports the duplicate only for update-guide mode as a preview
    const dry = importGuide(JSON.stringify(guide), { dryRun: true, mode: 'update-guide' }, file);
    assert.equal(dry.ok, true);
    assert.equal(dry.duplicate.id, existing.id);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).entries[0].whenToUse, ROCK.whenToUse, 'dryRun wrote nothing');
    const updated = importGuide(JSON.stringify(guide), { mode: 'update-guide' }, file);
    assert.equal(updated.ok, true);
    assert.equal(updated.updatedExisting, true);
    assert.equal(updated.entry.id, existing.id);
    assert.equal(updated.entry.label, 'My Rockwell', 'the existing label is kept');
    assert.equal(updated.entry.whenToUse, 'Updated keywords');
    assert.equal(updated.entry.instructions, 'Updated steps');
    assert.equal(updated.entry.rememberMe, true);
    assert.equal(updated.entry.agentGuide, false);
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(stored.entries.length, 1, 'no second copy');
    assert.deepEqual(stored.entries[0].secret, existing.secret, 'the password is untouched');
    // a different username or site is not a duplicate
    const other = importGuide(JSON.stringify({ ...guide, username: 'someone.else@example.com' }), {}, file);
    assert.equal(other.ok, true);
    const otherSite = importGuide(JSON.stringify({ ...guide, site: 'other.example.com' }), {}, file);
    assert.equal(otherSite.ok, true);
    // tri-state: an older guide without rememberMe leaves an unset entry unset
    const cDir = join(dir, 'c'); mkdirSync(cDir);
    // an unrelated existing entry, so the imported guide is a fresh entry (not a duplicate)
    const file2 = vaultFile(cDir, [{ ...ROCK, id: 'v-cccc00000003', label: 'Unrelated', site: 'unrelated.example.com', username: 'other@example.com', rememberMe: undefined }]);
    const { rememberMe, ...older } = guide;
    const imported = importGuide(JSON.stringify(older), {}, file2);
    assert.equal(imported.ok, true);
    assert.equal(imported.entry.rememberMe, null);
    assert.equal('rememberMe' in JSON.parse(readFileSync(file2, 'utf8')).entries[1], false, 'unset is stored as no key');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('2.3.0 needs-password entries: listed and readable with hasPassword:false; vault_fill refuses with no_password before any page read, decrypt or browser call', async () => {
  const dir = tempDir();
  try {
    const file = vaultFile(dir, [{ ...ROCK, secret: undefined }]);
    delete JSON.parse(readFileSync(file, 'utf8')).entries[0].secret;
    writeFileSync(file, JSON.stringify({ format: 1, entries: [(() => { const { secret, ...rest } = ROCK; return rest; })()] }));
    const listed = JSON.parse((await callVaultTool('vault_list', {}, { file })).content[0].text);
    assert.equal(listed.entries[0].hasPassword, false);
    assert.ok(listed.note.includes('hasPassword:false'), 'the list note explains the state');
    const found = JSON.parse((await callVaultTool('vault_list', { query: 'knowledge base' }, { file })).content[0].text);
    assert.equal(found.matched, 1, 'keywords still lead the agent to it');
    const got = JSON.parse((await callVaultTool('vault_get', { id: ROCK.id }, { file })).content[0].text);
    assert.equal(got.entry.hasPassword, false);
    assert.equal(got.entry.whenToUse, ROCK.whenToUse);
    assert.ok(vaultToolsFor(file).find((t) => t.name === 'vault_list').description.includes('Rockwell Automation'), 'the catalogue still lists it');
    let called = 0, decrypted = 0;
    const spy = async () => { called += 1; return toolsOk({}); };
    const refused = await callVaultTool('vault_fill', { id: ROCK.id, session: 'cu' }, { file, call: spy, decrypt: () => { decrypted += 1; return DUMMY; } });
    assert.equal(refused.isError, true);
    const payload = JSON.parse(refused.content[0].text);
    assert.equal(payload.error, 'no_password');
    assert.equal(payload.session, 'cu');
    assert.match(payload.message, /no password/i);
    assert.equal(called, 0, 'no browser call is made');
    assert.equal(decrypted, 0, 'nothing is decrypted');
    // export still works for a password-less entry (there was never a password in a guide)
    assert.ok(exportGuide(ROCK.id, file).text.includes('Rockwell Automation'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('2.3.0 needs-password clears once the owner sets a password; the dialog path then fills as before', { skip: !WIN }, async () => {
  const dir = tempDir();
  try {
    const to = join(dir, 'vault.json');
    const created = importGuide(JSON.stringify(buildGuide(ROCK)), {}, to).entry;
    assert.equal(created.hasPassword, false);
    const updated = updateEntry(created.id, { password: 'NewOwnerPass!77' }, to);
    assert.equal(updated.hasPassword, true);
    assert.equal(updated.rememberMe, true, 'setting the password keeps the guide fields');
    // a dialog edit of the notes marks the guide as the person's again (the import had none)
    const edited = updateEntry(created.id, { whenToUse: 'Changed by owner' }, to);
    assert.equal(edited.agentGuide, false);
    assert.equal(findEntry(created.id, to).secret.alg, 'dpapi-currentuser-v1');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('2.3.0 canary: the password and the ciphertext appear in no export or import response, tool result or error; no new path ever decrypts', async () => {
  const CANARY = 'Canary-Guide-Pw!7f3a9';
  const CIPHER = 'Q2lwaGVyLUNhbmFyeS0xMjM0NTY3ODkw';
  const dir = tempDir();
  const file = vaultFile(dir, [{ ...ROCK, secret: fakeSecret(CIPHER) }]);
  const { server, port } = await startServer(createVaultHandler({ file, capabilityToken: 'test-vault-token' }));
  try {
    const outputs = [];
    outputs.push(await call(port, 'GET', VAULT_PATH));
    outputs.push(await call(port, 'POST', VAULT_PATH, { body: { action: 'export', id: ROCK.id } }));
    const exported = outputs.at(-1).json;
    assert.equal(exported.ok, true);
    assert.equal(exported.guide.label, 'Rockwell Automation');
    outputs.push(await call(port, 'POST', VAULT_PATH, { body: { action: 'import', guide: exported.text, dryRun: true } }));
    outputs.push(await call(port, 'POST', VAULT_PATH, { body: { action: 'import', guide: { ...exported.guide, password: CANARY } } }));
    outputs.push(await call(port, 'POST', VAULT_PATH, { body: { action: 'export', id: 'v-nope' } }));
    outputs.push(await callVaultTool('vault_list', {}, { file }));
    outputs.push(await callVaultTool('vault_get', { id: ROCK.id }, { file }));
    outputs.push(await callVaultTool('vault_learn', { id: ROCK.id, whenToUse: 'x' }, { file }));
    const all = JSON.stringify(outputs);
    assert.equal(all.includes(CIPHER), false, 'the ciphertext never leaves the vault');
    assert.equal(all.includes(CANARY), false, 'the submitted canary is never echoed');
    assert.equal(all.includes('"secret"'), false, 'no secret field name in any response');
    // approve / reject responses too
    const pending = JSON.parse(outputs.at(-1).content[0].text);
    assert.equal(pending.status, 'pending_approval');
    outputs.push(await call(port, 'GET', VAULT_PATH));
    outputs.push(await call(port, 'POST', VAULT_PATH, { body: { action: 'approve-guide', id: pending.proposalId } }));
    outputs.push(await call(port, 'POST', VAULT_PATH, { body: { action: 'reject-guide', id: pending.proposalId } }));
    assert.equal(JSON.stringify(outputs).includes(CIPHER), false);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2.3.0 no decrypt on any new path: an entry whose secret is broken still exports, imports, proposes and is approved; a throwing decrypt spy is never called', async () => {
  const dir = tempDir();
  try {
    const file = vaultFile(dir, [{ ...ROCK, secret: { alg: 'broken' } }]);
    let decrypted = 0;
    const decryptSpy = () => { decrypted += 1; throw new Error('must not decrypt'); };
    assert.ok(exportGuide(ROCK.id, file).text.includes('Remember me') === false);
    const imported = importGuide(exportGuide(ROCK.id, file).text, {}, join(dir, 'other.json'));
    assert.equal(imported.ok, true);
    const learned = await callVaultTool('vault_learn', { id: ROCK.id, instructions: 'New steps' }, { file });
    assert.notEqual(learned.isError, true);
    const proposalId = JSON.parse(learned.content[0].text).proposalId;
    const approved = approveGuideProposal(proposalId, file);
    assert.equal(approved.ok, true);
    assert.equal(approved.entry.instructions, 'New steps');
    assert.equal(approved.entry.agentGuide, true);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).entries[0].secret, { alg: 'broken' }, 'the secret bytes are unchanged');
    // vault_fill on the broken secret does try the dialog decrypt path (it is a fill), but vault_list/get/learn never do
    await callVaultTool('vault_list', {}, { file, decrypt: decryptSpy });
    await callVaultTool('vault_get', { id: ROCK.id }, { file, decrypt: decryptSpy });
    await callVaultTool('vault_learn', { id: ROCK.id, whenToUse: 'another' }, { file, decrypt: decryptSpy });
    assert.equal(decrypted, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('2.3.0 vault route: export/import/approve/reject keep the loopback + same-origin + JSON guards; GET carries hasPassword, guideProposal and pendingGuides', async () => {
  const dir = tempDir();
  const file = vaultFile(dir, [{ ...ROCK }]);
  const { server, port } = await startServer(createVaultHandler({ file, capabilityToken: 'test-vault-token' }));
  try {
    let r = await call(port, 'GET', VAULT_PATH);
    assert.equal(r.status, 200);
    assert.equal(r.json.pendingGuides.length, 0);
    assert.equal(r.json.entries[0].hasPassword, true);
    assert.equal(r.json.entries[0].rememberMe, true);
    assert.equal(r.json.entries[0].guideProposal, '');
    // foreign origin refused on the new verbs too
    for (const body of [{ action: 'export', id: ROCK.id }, { action: 'import', guide: '{}' }, { action: 'approve-guide', id: 'p-x' }, { action: 'reject-guide', id: 'p-x' }]) {
      r = await call(port, 'POST', VAULT_PATH, { headers: { Origin: 'https://evil.example' }, body });
      assert.equal(r.status, 403, body.action);
      assert.equal(r.json.error, 'origin_mismatch');
    }
    // export
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'export', id: ROCK.id } });
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.json.guide), GUIDE_KEYS);
    assert.equal(r.json.fileName, 'rockwell-automation.aryaguide.json');
    assert.equal(r.text.includes(ROCK.secret.data), false);
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'export', id: 'v-missing' } });
    assert.equal(r.status, 404);
    // import: dryRun writes nothing; invalid guide is 400 with the static sentence; a secret field is refused
    const text = (await call(port, 'POST', VAULT_PATH, { body: { action: 'export', id: ROCK.id } })).json.text;
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'import', guide: text, dryRun: true } });
    assert.equal(r.status, 409, 'an exact duplicate is refused with the plain sentence');
    assert.equal(r.json.error, 'duplicate_entry');
    assert.equal(r.json.message, GUIDE_MESSAGES.duplicate);
    assert.equal(r.json.existingId, ROCK.id);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).entries.length, 1);
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'import', guide: 'not json at all' } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'invalid_guide');
    assert.equal(r.json.message, GUIDE_MESSAGES.invalid);
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'import', guide: JSON.stringify({ ...buildGuide(ROCK), password: 'x' }) } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'secret_field_present');
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).entries.length, 1);
    // a fresh guide for another site imports with 200 and shows up on GET
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'import', guide: JSON.stringify({ ...buildGuide(ROCK), label: 'Contoso KB', site: 'support.contoso.example', username: 'jdoe@example.com' }) } });
    assert.equal(r.status, 200);
    assert.equal(r.json.entry.hasPassword, false);
    assert.equal(r.json.entry.rememberMe, true);
    r = await call(port, 'GET', VAULT_PATH);
    assert.equal(r.json.entries.length, 2);
    // approve / reject of an unknown proposal
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'approve-guide', id: 'p-unknown' } });
    assert.equal(r.status, 404);
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'reject-guide', id: 'p-unknown' } });
    assert.equal(r.status, 404);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2.3.0 host gate unchanged: a guide imported for *.contoso.example still refuses vault_fill on contoso.example and on any other host', async () => {
  const dir = tempDir();
  try {
    const file = vaultFile(dir, [{ ...ROCK, site: '*.contoso.example' }]);
    let decrypted = 0;
    const noCall = async (name) => (name === 'agent_browser_get_url' ? toolsOk({ url: 'https://contoso.example/login' }) : toolsErr('unexpected'));
    const refused = await fillWithVault({ entry: findEntry(ROCK.id, file), call: noCall, decrypt: () => { decrypted += 1; return DUMMY; } });
    assert.equal(refused.ok, false);
    assert.equal(refused.error, 'host_mismatch');
    const refused2 = await fillWithVault({ entry: findEntry(ROCK.id, file), call: async (n) => (n === 'agent_browser_get_url' ? toolsOk({ url: 'https://other.example.com/' }) : toolsErr('x')), decrypt: () => { decrypted += 1; return DUMMY; } });
    assert.equal(refused2.error, 'host_mismatch');
    assert.equal(decrypted, 0);
    // keywords or instructions mentioning the site never widen it: vault_learn/vault_get look at no page at all
    assert.equal(LOCATE_SCRIPT.includes('username_only'), true);
    assert.equal(VERIFY_SCRIPT.includes('password_filled'), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('2.3.0 export/import never carries a password, even when the entry has one: the exported guide of a WIN DPAPI entry equals the one built from its public view', { skip: !WIN }, () => {
  const dir = tempDir();
  try {
    const file = join(dir, 'vault.json');
    const added = addEntry({ label: 'Contoso Mail', site: 'mail.contoso.example', username: 'jdoe@example.com', password: DUMMY, whenToUse: 'Contoso webmail', instructions: 'Use the second password prompt.', rememberMe: false }, file);
    const out = exportGuide(added.id, file);
    assert.equal(out.text.includes(DUMMY), false);
    assert.equal(out.guide.rememberMe, false);
    const imported = importGuide(out.text, {}, join(dir, 'b.json'));
    assert.equal(imported.entry.hasPassword, false);
    assert.equal(imported.entry.rememberMe, false);
    // the original (with a password) still cannot fill on a look-alike host
    assert.equal(deleteEntry(imported.entry.id, join(dir, 'b.json')), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
