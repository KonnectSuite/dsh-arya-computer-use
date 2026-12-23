// 3.3.0 inventory backups: a version 2 bundle carries the saved sign-ins only
// (label, site, username, Remember me). A version 1 backup from an older build
// still imports; its old notes are kept read-only on the vault page and never
// returned to the model. Dummy data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildGuide, GuideError } from '../mcp/login-guide.mjs';
import {
  buildInventory, serialiseInventory, parseInventory, inventoryFileName, looksLikeInventory,
  INVENTORY_MESSAGES, LOGIN_INVENTORY_VERSION, LOGIN_INVENTORY_KIND,
} from '../mcp/login-inventory.mjs';
import { addEntry, listEntries, listPageEntries, findEntry, exportInventory, importInventory, importGuide } from '../mcp/vault.mjs';
import { createVaultHandler, VAULT_PATH, VAULT_TOKEN_HEADER } from '../mcp/vault-http.mjs';

const WIN = process.platform === 'win32';
const ROOT = join(import.meta.dirname, '..');
const DUMMY = 'DummyPass!234';
const TOKEN = 'test-vault-token';
const WHEN = '2026-11-01T10:00:00.000Z';
const tempDir = () => mkdtempSync(join(tmpdir(), 'arya-vault-inv-'));
const code = (fn) => { try { fn(); return null; } catch (e) { return e instanceof GuideError ? e.code : 'other'; } };

const ENTRIES = [
  { id: 'v-aaaa00000001', label: 'Contoso Knowledge Base', site: 'https://support.contoso.example', username: 'jdoe@example.com', rememberMe: true, createdAt: WHEN, updatedAt: WHEN, secret: { alg: 'dpapi-currentuser-v1', scope: 'CurrentUser', data: 'ZmFrZS1zZWNyZXQtZGF0YQ==' } },
  { id: 'v-aaaa00000002', label: 'Fabrikam Mail', site: 'mail.fabrikam.example', username: 'alex@example.com', createdAt: WHEN, updatedAt: WHEN },
  { id: 'v-aaaa00000003', label: 'Northwind Portal', site: 'portal.northwind.example', username: 'jdoe@example.com', rememberMe: false, createdAt: WHEN, updatedAt: WHEN },
  // an old entry with notes on disk from an earlier version
  { id: 'v-aaaa00000004', label: 'Litware Expenses', site: 'expenses.litware.example', username: 'jdoe@example.com', whenToUse: 'Litware expenses, receipts', instructions: 'Sign in with email link.', createdAt: WHEN, updatedAt: WHEN },
  { id: 'v-aaaa00000005', label: 'Legacy Words Only', site: 'words.example', username: 'w@example.com', whenToUse: 'ONLY-OLD-KEYWORDS', instructions: 'ONLY-OLD-STEPS', createdAt: WHEN, updatedAt: WHEN },
];
const writeStore = (file, entries) => writeFileSync(file, JSON.stringify({ format: 1, entries }, null, 2));
const single = (patch = {}) => ({ ...buildGuide({ label: 'Sample Login', site: 'sample.example', username: 'jdoe@example.com', rememberMe: null }), ...patch });
const bundleOf = (logins) => ({ kind: LOGIN_INVENTORY_KIND, version: LOGIN_INVENTORY_VERSION, logins });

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

test('3.3.0 inventory format: kind, version 2 and a logins array of six-key guides; no id, timestamp, note or secret', () => {
  const bundle = buildInventory(ENTRIES);
  assert.equal(bundle.kind, 'aryacode-login-inventory');
  assert.equal(bundle.version, 2);
  assert.equal(bundle.logins.length, 5);
  for (const item of bundle.logins) assert.deepEqual(Object.keys(item), ['kind', 'version', 'label', 'site', 'username', 'rememberMe']);
  assert.equal(bundle.logins[0].rememberMe, true);
  assert.equal(bundle.logins[1].rememberMe, null);
  assert.equal(bundle.logins[2].rememberMe, false);
  const text = serialiseInventory(bundle);
  for (const banned of ['v-aaaa', 'createdAt', 'updatedAt', 'hasPassword', 'whenToUse', 'instructions', 'ONLY-OLD', 'dpapi', 'ZmFrZS', '"secret"', '"id"', DUMMY]) {
    assert.equal(text.includes(banned), false, 'backup must not carry ' + banned);
  }
  assert.equal(inventoryFileName(new Date('2026-12-22T12:00:00Z')), 'aryacode-logins-2026-12-22.aryaguides.json');
  assert.ok(serialiseInventory(bundle).endsWith('\n'));
});

test('3.3.0 parseInventory: round-trips; prose, a fence, a BOM and CRLF are tolerated; version/envelope/cap refusals in their own words', () => {
  const text = serialiseInventory(buildInventory(ENTRIES));
  const back = parseInventory(text);
  assert.equal(back.kind, 'aryacode-login-inventory');
  assert.equal(back.version, 2);
  assert.equal(back.logins.length, 5);
  const wrapped = '\uFEFFSure, here it is:\r\n```json\r\n' + text.replace(/\n/g, '\r\n') + '```\r\n';
  assert.equal(parseInventory(wrapped).logins.length, 5);
  assert.equal(code(() => parseInventory('hello')), 'invalid_inventory');
  assert.equal(code(() => parseInventory({ ...bundleOf([]), version: 3 })), 'unsupported_version');
  try { parseInventory({ ...bundleOf([]), version: 3 }); } catch (e) { assert.equal(e.message, INVENTORY_MESSAGES.newer); }
  assert.equal(code(() => parseInventory(bundleOf([]))), 'empty_inventory');
  assert.equal(code(() => parseInventory({ ...bundleOf([single()]), extra: 1 })), 'unknown_field');
  assert.equal(code(() => parseInventory({ ...bundleOf([single()]), password: 'x' })), 'secret_field_present');
  try { parseInventory({ ...bundleOf([single()]), password: 'x' }); } catch (e) { assert.equal(e.message, INVENTORY_MESSAGES.secret); assert.equal(e.message.includes('x'), true); }
  assert.equal(code(() => parseInventory(bundleOf(Array.from({ length: 501 }, () => single())))), 'too_many_entries');
});

test('3.3.0 looksLikeInventory: a bundle (text, fenced, object) is recognised; a single guide is not', () => {
  const text = serialiseInventory(buildInventory(ENTRIES));
  assert.equal(looksLikeInventory(text), true);
  assert.equal(looksLikeInventory('```json\n' + text + '\n```'), true);
  assert.equal(looksLikeInventory(buildInventory(ENTRIES)), true);
  assert.equal(looksLikeInventory(JSON.stringify(single())), false);
  assert.equal(looksLikeInventory('hello'), false);
});

test('3.3.0 inventory round trip: fresh ids, NO secret, needs-password; Remember me travels; old notes never travel; source untouched', () => {
  const src = tempDir();
  const dst = tempDir();
  const fileA = join(src, 'vault.json');
  const fileB = join(dst, 'vault.json');
  writeStore(fileA, ENTRIES);
  try {
    const before = readFileSync(fileA, 'utf8');
    const exported = exportInventory(fileA, new Date('2026-12-22T12:00:00Z'));
    assert.equal(exported.count, 5);
    for (const banned of ['ONLY-OLD-KEYWORDS', 'ONLY-OLD-STEPS', 'Litware expenses, receipts', 'Sign in with email link', 'ZmFrZS']) {
      assert.equal(exported.text.includes(banned), false, 'exported backup must not carry old notes or secret: ' + banned);
    }
    const res = importInventory(exported.text, {}, fileB);
    assert.equal(res.ok, true);
    assert.equal(res.added, 5);
    assert.equal(res.skipped, 0);
    assert.equal(res.refused, 0);
    assert.equal(res.legacyNotesSaved, 0);
    const got = listPageEntries(fileB);
    assert.equal(got.length, 5);
    for (const e of got) {
      assert.equal(e.hasPassword, false);
      assert.equal(e.legacyNotes, null);
    }
    assert.equal(got[0].rememberMe, true, 'true travels');
    assert.equal(got[1].rememberMe, null, 'unset stays unset');
    assert.equal(got[2].rememberMe, false, 'false travels');
    for (const e of got) assert.equal(ENTRIES.some((o) => o.id === e.id), false, 'fresh ids');
    for (const raw of JSON.parse(readFileSync(fileB, 'utf8')).entries) assert.equal('secret' in raw, false);
    assert.equal(readFileSync(fileA, 'utf8'), before, 'the source vault is untouched');
    assert.equal(JSON.stringify(listEntries(fileB)).includes('ONLY-OLD'), false);
  } finally {
    rmSync(src, { recursive: true, force: true });
    rmSync(dst, { recursive: true, force: true });
  }
});

test('3.3.0 version 1 backup: still imports; each item\'s old notes are kept read-only on the vault page and never shown to the agent', () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    const v1 = {
      kind: 'aryacode-login-inventory', version: 1,
      logins: [
        { kind: 'aryacode-login-guide', version: 1, label: 'Old KB', site: 'kb.example', username: 'a@example.com', whenToUse: 'Old KB keywords', instructions: 'Old KB steps', rememberMe: true },
        { kind: 'aryacode-login-guide', version: 1, label: 'Plain Old', site: 'plain.example', username: 'b@example.com', whenToUse: '', instructions: '', rememberMe: null },
      ],
    };
    const dry = importInventory(JSON.stringify(v1), { dryRun: true }, file);
    assert.equal(dry.ok, true);
    assert.equal(dry.added, 2);
    assert.equal(dry.legacyNotesSaved, 1);
    const res = importInventory(JSON.stringify(v1), {}, file);
    assert.equal(res.ok, true);
    assert.equal(res.legacyNotesSaved, 1);
    const pages = listPageEntries(file);
    assert.equal(pages[0].legacyNotes.whenToUse, 'Old KB keywords');
    assert.equal(pages[0].legacyNotes.instructions, 'Old KB steps');
    assert.equal(pages[1].legacyNotes, null);
    assert.equal(pages[0].rememberMe, true);
    assert.equal(pages[0].hasPassword, false);
    assert.equal('secret' in JSON.parse(readFileSync(file, 'utf8')).entries[0], false);
    assert.equal(JSON.stringify(listEntries(file)).includes('Old KB keywords'), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('3.3.0 mixed backup: new logins added, one already in the vault skipped (never overwritten), bad items refused one by one — the rest still imports', () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  writeStore(file, [ENTRIES[0]]);
  try {
    const before = readFileSync(file, 'utf8');
    const bundle = bundleOf([
      single({ label: 'Contoso Knowledge Base', site: 'https://support.contoso.example', username: 'jdoe@example.com' }), // already in vault (skipped)
      single({ label: 'Adventure Works Store', site: 'https://store.adventureworks.example', username: 'jdoe@example.com', rememberMe: true }),
      single({ label: 'Bad Site', site: 'not a host', username: 'x@example.com' }),
      { ...single({ label: 'Secret Item' }), password: 'leak-me' },
      single({ label: 'Adventure Works Store', site: 'https://store.adventureworks.example', username: 'jdoe@example.com', rememberMe: false }), // twice in the bundle
    ]);
    const dry = importInventory(JSON.stringify(bundle), { dryRun: true }, file);
    assert.equal(dry.ok, true);
    assert.equal(dry.added, 1);
    assert.equal(dry.skipped, 1);
    assert.equal(dry.refused, 3);
    assert.equal(JSON.stringify(dry).includes('leak-me'), false);
    assert.equal(readFileSync(file, 'utf8'), before, 'dryRun wrote nothing');
    const res = importInventory(JSON.stringify(bundle), {}, file);
    assert.equal(res.ok, true);
    assert.equal(res.added, 1);
    assert.equal(res.skipped, 1);
    assert.equal(res.refused, 3);
    assert.equal(res.skippedItems[0].reason, 'already_in_vault');
    assert.equal(res.refusedItems.find((r) => r.code === 'duplicate_in_bundle').label, 'Adventure Works Store');
    assert.equal(res.refusedItems.find((r) => r.code === 'secret_field_present').label, 'Secret Item');
    const stored = JSON.parse(readFileSync(file, 'utf8')).entries;
    assert.equal(stored.length, 2);
    assert.equal(stored[0].id, ENTRIES[0].id, 'the existing login was not overwritten');
    assert.equal(stored[0].secret.data, ENTRIES[0].secret.data, 'its secret is untouched');
    assert.equal(stored[1].label, 'Adventure Works Store');
    assert.equal(stored[1].rememberMe, true, 'only the first copy of the duplicate was used');
    assert.equal('secret' in stored[1], false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('3.3.0 inventory import: a top-level secret or unknown field, or a wrong kind, refuses the WHOLE backup and nothing is added', () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    for (const bad of [{ ...bundleOf([single()]), password: 'leak-me' }, { ...bundleOf([single()]), extra: 1 }, { ...bundleOf([single()]), kind: 'other' }, { ...bundleOf([single()]), version: '2' }]) {
      const res = importInventory(JSON.stringify(bad), {}, file);
      assert.equal(res.ok, false);
    }
    const secret = importInventory(JSON.stringify({ ...bundleOf([single()]), password: 'leak-me' }), {}, file);
    assert.equal(secret.error, 'secret_field_present');
    assert.equal(secret.message, INVENTORY_MESSAGES.secret);
    assert.equal(JSON.stringify(secret).includes('leak-me'), false);
    assert.equal(listEntries(file).length, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('3.3.0 inventory import with a real DPAPI entry (Windows): the backup holds no plaintext password or ciphertext; the imported copy needs its own password', { skip: !WIN }, () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  const file2 = join(dir, 'vault2.json');
  try {
    const added = addEntry({ label: 'Contoso Mail', site: 'mail.contoso.example', username: 'jdoe@example.com', password: DUMMY, rememberMe: true }, file);
    const exported = exportInventory(file);
    assert.equal(exported.text.includes(DUMMY), false);
    assert.equal(exported.text.includes(findEntry(added.id, file).secret.data), false);
    const res = importInventory(exported.text, {}, file2);
    assert.equal(res.ok, true);
    const copy = listEntries(file2)[0];
    assert.equal(copy.hasPassword, false);
    assert.equal(copy.label, 'Contoso Mail');
    assert.equal(copy.rememberMe, true);
    assert.equal('secret' in JSON.parse(readFileSync(file2, 'utf8')).entries[0], false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('3.3.0 inventory route: export-all and import through the same action; guards hold; a backup larger than 16 KB imports while other actions keep the 16 KB ceiling', async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  writeStore(file, ENTRIES.slice(0, 2));
  const handler = createVaultHandler({ file, capabilityToken: TOKEN });
  const { server, port } = await startServer((req, res) => handler(req, res));
  const ok = { [VAULT_TOKEN_HEADER]: TOKEN };
  try {
    let r = await httpCall(port, 'POST', VAULT_PATH, { headers: ok, body: { action: 'export-all' } });
    assert.equal(r.status, 200);
    assert.equal(r.json.kind, 'inventory');
    assert.equal(r.json.count, 2);
    assert.deepEqual(Object.keys(r.json.bundle), ['kind', 'version', 'logins']);
    assert.equal(r.json.bundle.version, 2);
    assert.equal(r.text.includes('ZmFrZS'), false);

    r = await httpCall(port, 'POST', VAULT_PATH, { body: { action: 'export-all' } });
    assert.equal(r.status, 401, 'token header required');

    // a big backup (> 16 KB, < 2 MB, 40 logins) imports through the same import action
    const big = bundleOf(Array.from({ length: 60 }, (_, i) => single({ label: 'Big Backup Login ' + i, site: 'big' + i + '.example', username: 'u' + i + '.' + 'x'.repeat(180) + '@example.com', rememberMe: (i % 2) === 0 })));
    const text = JSON.stringify(big, null, 2);
    assert.ok(Buffer.byteLength(text, 'utf8') > 16 * 1024);
    r = await httpCall(port, 'POST', VAULT_PATH, { headers: ok, body: { action: 'import', guide: text } });
    assert.equal(r.status, 200);
    assert.equal(r.json.kind, 'inventory');
    assert.equal(r.json.added, 60);
    assert.equal(listEntries(file).length, 62);

    // other actions keep the 16 KB ceiling
    r = await httpCall(port, 'POST', VAULT_PATH, { headers: ok, body: { action: 'update', id: 'v-aaaa00000001', label: 'x'.repeat(20 * 1024) } });
    assert.equal(r.status, 413);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.3.0 client: Export all / Import sheets still exist and speak of saved sign-ins, not guides with notes', () => {
  const client = readFileSync(join(ROOT, 'client.js'), 'utf8');
  for (const kept of ['export-all', 'data-arya-vault-action', 'vaultImportSub', 'vaultExportAllSub']) assert.ok(client.includes(kept), 'missing ' + kept);
  assert.ok(client.includes("vaultExportAllSub: 'A backup of every saved sign-in — keep it safe, or share it with your team.'"));
  assert.ok(client.includes("vaultImportSub: 'Paste a login guide or a backup your team shared, or choose the file they sent. It adds the saved sign-ins (label, site, username, Remember me). Never a password.'"));
  assert.ok(client.includes("vaultLegacyImported"));
});
