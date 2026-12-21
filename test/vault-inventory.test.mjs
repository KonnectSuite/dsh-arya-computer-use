// 2.3.0 — the whole-inventory backup: export every login's guide as ONE file
// and import it again (a backup, or the same sites for a team). It never
// carries a password, ciphertext, id or timestamp.
// Dummy credentials only. DPAPI-requiring cases run on Windows only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { addEntry, listEntries, exportInventory, importInventory } from '../mcp/vault.mjs';
import { buildGuide, GuideError, GUIDE_KEYS, GUIDE_MESSAGES } from '../mcp/login-guide.mjs';
import {
  buildInventory, parseInventory, serialiseInventory, inventoryFileName, looksLikeInventory,
  INVENTORY_MESSAGES, INVENTORY_KEYS, MAX_INVENTORY_BYTES, LOGIN_INVENTORY_KIND, LOGIN_INVENTORY_VERSION,
} from '../mcp/login-inventory.mjs';
import { createVaultHandler, VAULT_PATH } from '../mcp/vault-http.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const tempDir = () => mkdtempSync(join(tmpdir(), 'arya-inventory-test-'));
const fakeSecret = (data = 'ZmFrZS1zZWNyZXQtZGF0YQ==') => ({ alg: 'dpapi-currentuser-v1', scope: 'CurrentUser', data });
const WHEN = '2026-12-16T00:00:00.000Z';

// Four demo logins: rememberMe true, false, unset; and one without a password (needs-password).
const ENTRIES = [
  { id: 'v-aaaa00000001', label: 'Contoso Knowledge Base', site: 'https://support.contoso.example', username: 'jdoe@example.com', whenToUse: 'Contoso knowledge base, KB articles', instructions: 'Enter username, Continue, then password.\r\nPick "No" on Stay signed in.', rememberMe: true, createdAt: WHEN, updatedAt: WHEN, secret: fakeSecret() },
  { id: 'v-aaaa00000002', label: 'Fabrikam Mail', site: 'mail.fabrikam.example', username: 'alex@example.com', whenToUse: 'Fabrikam Mail, webmail', instructions: 'Approve the number match.', rememberMe: false, createdAt: WHEN, updatedAt: WHEN, secret: fakeSecret('Q2lwaGVyLVR3bw==') },
  { id: 'v-aaaa00000003', label: 'Northwind Portal', site: 'portal.northwind.example', username: 'jdoe@example.com', whenToUse: 'Northwind portal, order status', instructions: '', createdAt: WHEN, updatedAt: WHEN, secret: fakeSecret() },
  { id: 'v-aaaa00000004', label: 'Litware Expenses', site: 'expenses.litware.example', username: 'jdoe@example.com', whenToUse: 'Litware expenses, receipts', instructions: 'Sign in with email link.', createdAt: WHEN, updatedAt: WHEN },
];
const PUBLIC = ENTRIES.map((e) => ({ label: e.label, site: e.site, username: e.username, whenToUse: e.whenToUse, instructions: e.instructions, rememberMe: e.rememberMe }));
const vaultFile = (dir, entries) => { const file = join(dir, 'vault.json'); writeFileSync(file, JSON.stringify({ format: 1, entries }, null, 2)); return file; };
const guideOf = (patch = {}) => ({ ...buildGuide({ label: 'Sample Login', site: 'sample.example', username: 'u@example.com', whenToUse: '', instructions: '', rememberMe: null }), ...patch });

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

/* ------------------------------------------------------------ the backup format */

test('2.3.0 inventory format: kind, version and a logins array of full guides (eight keys each); no id, timestamp or secret; file name carries the date', () => {
  const bundle = buildInventory(PUBLIC);
  assert.deepEqual(Object.keys(bundle), ['kind', 'version', 'logins']);
  assert.deepEqual(Object.keys(bundle), INVENTORY_KEYS);
  assert.equal(bundle.kind, 'aryacode-login-inventory');
  assert.equal(bundle.kind, LOGIN_INVENTORY_KIND);
  assert.equal(bundle.version, 1);
  assert.equal(bundle.version, LOGIN_INVENTORY_VERSION);
  assert.equal(bundle.logins.length, 4);
  for (const g of bundle.logins) assert.deepEqual(Object.keys(g), GUIDE_KEYS, 'each login is a full guide with the eight keys in order');
  assert.equal(bundle.logins[0].rememberMe, true);
  assert.equal(bundle.logins[1].rememberMe, false);
  assert.equal(bundle.logins[2].rememberMe, null);
  assert.equal(bundle.logins[3].rememberMe, null);
  assert.equal(bundle.logins[0].instructions.includes('\r'), false, 'CRLF comes out as LF');
  const text = serialiseInventory(bundle);
  assert.ok(text.startsWith('{\n  "kind": "aryacode-login-inventory",\n  "version": 1,\n  "logins": ['), 'kind, version and logins lead the file');
  assert.ok(text.endsWith('\n'));
  for (const forbidden of ['v-aaaa', 'createdAt', 'updatedAt', 'hasPassword', 'agentGuide', 'guideProposal', '"secret"', 'dpapi', 'ZmFrZS', 'Q2lwaGVy', '"id"']) {
    assert.equal(text.includes(forbidden), false, 'the backup text must not contain ' + forbidden);
  }
  assert.equal(inventoryFileName(new Date('2026-12-17T15:00:00Z')), 'aryacode-logins-2026-12-17.aryaguides.json');
});

test('2.3.0 parseInventory: round-trips; prose, a ```json fence, a BOM and CRLF are tolerated; the envelope and its caps are refused in their own sentences', () => {
  const bundle = buildInventory(PUBLIC);
  const text = serialiseInventory(bundle);
  assert.deepEqual(parseInventory(text), bundle);
  assert.deepEqual(parseInventory('\uFEFF' + text), bundle);
  assert.deepEqual(parseInventory('Here is the backup:\n```json\n' + text + '\n```\nThanks!'), bundle);
  assert.deepEqual(parseInventory(text.replace(/\n/g, '\r\n')), bundle);
  assert.deepEqual(parseInventory(bundle), bundle, 'an already-parsed object is accepted');
  const code = (input) => { try { parseInventory(input); return 'OK'; } catch (e) { assert.ok(e instanceof GuideError); return e.code; } };
  assert.equal(code('hello there'), 'invalid_inventory');
  assert.equal(code('[1,2,3]'), 'invalid_inventory');
  assert.equal(code('{}'), 'invalid_inventory');
  assert.equal(code(JSON.stringify({ ...bundle, kind: 'something-else' })), 'invalid_inventory');
  assert.equal(code(JSON.stringify({ ...bundle, version: 2 })), 'unsupported_version');
  try { parseInventory(JSON.stringify({ ...bundle, version: 2 })); } catch (e) { assert.equal(e.message, INVENTORY_MESSAGES.newer); }
  assert.equal(code(JSON.stringify({ ...bundle, version: '1' })), 'invalid_inventory');
  assert.equal(code(JSON.stringify({ ...bundle, colour: 'blue' })), 'unknown_field');
  try { parseInventory(JSON.stringify({ ...bundle, colour: 'blue' })); } catch (e) { assert.equal(e.message, INVENTORY_MESSAGES.unknownField); }
  // a password at the top of the file refuses the whole backup, in the password sentence, never echoing the value
  const CANARY = 'TopLevel-Canary-77x';
  try { parseInventory(JSON.stringify({ ...bundle, password: CANARY })); assert.fail('must refuse'); } catch (e) {
    assert.equal(e.code, 'secret_field_present');
    assert.equal(e.message, GUIDE_MESSAGES.secret);
    assert.equal(e.message.includes(CANARY), false);
  }
  assert.equal(code(JSON.stringify({ ...bundle, logins: 'nope' })), 'invalid_inventory');
  assert.equal(code(JSON.stringify({ ...bundle, logins: [] })), 'empty_inventory');
  try { parseInventory(JSON.stringify({ ...bundle, logins: [] })); } catch (e) { assert.equal(e.message, INVENTORY_MESSAGES.noLogins); }
  // caps: 500 logins at most, 2 MB at most
  assert.equal(code(JSON.stringify({ ...bundle, logins: Array.from({ length: 501 }, () => bundle.logins[0]) })), 'too_many_entries');
  assert.equal(parseInventory(JSON.stringify({ ...bundle, logins: Array.from({ length: 500 }, () => bundle.logins[0]) })).logins.length, 500);
  const huge = JSON.stringify({ kind: LOGIN_INVENTORY_KIND, version: 1, logins: [], padding: 'x'.repeat(MAX_INVENTORY_BYTES) });
  assert.equal(code(huge), 'inventory_too_large');
  try { parseInventory(huge); } catch (e) { assert.equal(e.message, INVENTORY_MESSAGES.tooBig); }
});

test('2.3.0 looksLikeInventory: a bundle (text, fenced, object or oversized) is recognised; a single guide is not', () => {
  const bundle = buildInventory(PUBLIC);
  const text = serialiseInventory(bundle);
  assert.equal(looksLikeInventory(text), true);
  assert.equal(looksLikeInventory('Here:\n```json\n' + text + '\n```'), true);
  assert.equal(looksLikeInventory(bundle), true);
  assert.equal(looksLikeInventory({ kind: LOGIN_INVENTORY_KIND, version: 1, logins: [] }), true);
  assert.equal(looksLikeInventory(JSON.stringify(buildGuide(PUBLIC[0]))), false, 'a single guide stays a guide');
  assert.equal(looksLikeInventory('not json'), false);
  assert.equal(looksLikeInventory(null), false);
  assert.equal(looksLikeInventory('{"kind":"aryacode-login-inventory","version":1,"logins":"' + 'x'.repeat(MAX_INVENTORY_BYTES) + '"}'), true, 'an oversized bundle is still routed to the inventory parser so it is refused in its own words');
});

/* --------------------------------------------------------------- export all */

test('2.3.0 exportInventory: every entry\'s guide in one bundle, built from the public view only; a needs-password entry still exports; an empty vault is a valid empty bundle', () => {
  const dir = tempDir();
  try {
    const file = vaultFile(dir, ENTRIES);
    const out = exportInventory(file, new Date('2026-12-17T12:00:00Z'));
    assert.equal(out.count, 4);
    assert.equal(out.fileName, 'aryacode-logins-2026-12-17.aryaguides.json');
    assert.deepEqual(Object.keys(out.bundle), INVENTORY_KEYS);
    assert.deepEqual(Object.keys(out.bundle.logins[0]), GUIDE_KEYS);
    assert.deepEqual(out.bundle.logins.map((g) => g.label), ['Contoso Knowledge Base', 'Fabrikam Mail', 'Northwind Portal', 'Litware Expenses']);
    assert.equal(out.bundle.logins[3].label, 'Litware Expenses', 'the needs-password login is in the backup');
    const all = JSON.stringify(out);
    for (const forbidden of ['ZmFrZS1zZWNyZXQtZGF0YQ==', 'Q2lwaGVyLVR3bw==', 'v-aaaa00000001', 'dpapi', 'createdAt', 'updatedAt', '"secret"', '"id"']) {
      assert.equal(all.includes(forbidden), false, 'exportInventory leaked ' + forbidden);
    }
    const empty = exportInventory(join(dir, 'empty.json'), new Date('2026-12-17T12:00:00Z'));
    assert.equal(empty.count, 0);
    assert.deepEqual(empty.bundle.logins, []);
    assert.equal(JSON.parse(empty.text).logins.length, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ----------------------------------------------------------------- import */

test('2.3.0 inventory round trip: export the whole vault, import into a fresh one — fresh ids, NO secret, needs-password; rememberMe true/false/unset and the notes travel; the source vault is untouched', () => {
  const dir = tempDir();
  try {
    const fromDir = join(dir, 'a'); mkdirSync(fromDir);
    const from = vaultFile(fromDir, ENTRIES);
    const before = readFileSync(from, 'utf8');
    const out = exportInventory(from, new Date('2026-12-17T12:00:00Z'));
    const toDir = join(dir, 'b'); mkdirSync(toDir);
    const to = join(toDir, 'vault.json');
    const res = importInventory(out.text, {}, to);
    assert.equal(res.ok, true);
    assert.equal(res.kind, 'inventory');
    assert.equal(res.dryRun, false);
    assert.equal(res.total, 4);
    assert.equal(res.added, 4);
    assert.equal(res.skipped, 0);
    assert.equal(res.refused, 0);
    assert.equal(res.entries.length, 4);
    assert.deepEqual(res.entries.map((e) => e.label), ['Contoso Knowledge Base', 'Fabrikam Mail', 'Northwind Portal', 'Litware Expenses']);
    for (const [i, e] of res.entries.entries()) {
      assert.match(e.id, /^v-[0-9a-f]{12}$/);
      assert.notEqual(e.id, ENTRIES[i].id, 'a fresh id');
      assert.equal(e.hasPassword, false, 'needs-password until its owner sets one');
      assert.equal(e.agentGuide, false);
      assert.equal(e.guideProposal, '');
    }
    assert.equal(res.entries[0].rememberMe, true);
    assert.equal(res.entries[1].rememberMe, false);
    assert.equal(res.entries[2].rememberMe, null);
    assert.equal(res.entries[3].rememberMe, null);
    assert.equal(res.entries[0].instructions, 'Enter username, Continue, then password.\nPick "No" on Stay signed in.');
    assert.equal(res.entries[0].whenToUse, 'Contoso knowledge base, KB articles');
    assert.equal(res.entries[3].whenToUse, 'Litware expenses, receipts');
    assert.equal(res.entries[2].instructions, '');
    const stored = JSON.parse(readFileSync(to, 'utf8'));
    assert.equal(stored.format, 1);
    assert.equal(stored.entries.length, 4);
    for (const raw of stored.entries) {
      assert.equal('secret' in raw, false, 'no secret key at all');
      assert.equal('notes' in raw, false);
    }
    assert.equal(stored.entries[0].rememberMe, true);
    assert.equal(stored.entries[1].rememberMe, false);
    assert.equal('rememberMe' in stored.entries[2], false, 'unset is stored as no key');
    assert.equal(readFileSync(from, 'utf8'), before, 'the source vault is untouched');
    for (const e of listEntries(to)) assert.equal(e.hasPassword, false, 'every imported login is listed as needs-password');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('2.3.0 importInventory again: every login is already in the vault — all skipped, nothing added, vault.json byte-identical', () => {
  const dir = tempDir();
  try {
    const from = vaultFile(dir, ENTRIES);
    const out = exportInventory(from);
    const to = join(dir, 'other.json');
    assert.equal(importInventory(out.text, {}, to).added, 4);
    const again = readFileSync(to, 'utf8');
    const res = importInventory(out.text, {}, to);
    assert.equal(res.ok, true);
    assert.equal(res.added, 0);
    assert.equal(res.skipped, 4);
    assert.equal(res.refused, 0);
    assert.deepEqual(res.skippedItems.map((it) => [it.index, it.reason]), [[1, 'already_in_vault'], [2, 'already_in_vault'], [3, 'already_in_vault'], [4, 'already_in_vault']]);
    assert.deepEqual(res.entries, []);
    assert.equal(res.entries.length, 0);
    assert.equal(readFileSync(to, 'utf8'), again, 'nothing was written');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('2.3.0 mixed backup: new logins are added, one already in the vault is skipped (never overwritten), and bad items are refused one by one with their reason — the rest still imports', () => {
  const dir = tempDir();
  try {
    const file = vaultFile(dir, [{ ...ENTRIES[0] }]);
    const CANARY = 'CanaryBackupPw!7q4z';
    const bundle = {
      kind: LOGIN_INVENTORY_KIND, version: 1,
      logins: [
        guideOf({ label: 'Contoso Knowledge Base', site: 'https://support.contoso.example', username: 'jdoe@example.com', whenToUse: 'Old words from the file', instructions: 'Different steps from the file' }), // 1 skipped (already in the vault)
        guideOf({ label: 'Adventure Works Store', site: 'https://store.adventureworks.example', username: 'jdoe@example.com', whenToUse: 'Adventure Works store, returns', instructions: 'Pick up in store.', rememberMe: true }), // 2 new
        guideOf({ label: 'Trey Research Wiki', site: 'wiki.treyresearch.example', username: 'jdoe@example.com' }), // 3 new
        guideOf({ label: 'Adventure Works Store', site: 'https://store.adventureworks.example', username: 'jdoe@example.com' }), // 4 refused: listed twice in the backup
        guideOf({ label: 'Bad Host Login', site: 'not a site', username: 'jdoe@example.com' }), // 5 refused: bad site
        { ...guideOf({ label: 'Leaky Backup', site: 'leak.example', username: 'jdoe@example.com' }), password: CANARY }, // 6 refused: a password in the file
        'not a guide at all', // 7 refused: not an object / not a guide
        guideOf({ label: 'Wingtip Toys', site: 'toys.wingtip.example', username: 'jdoe@example.com', rememberMe: false }), // 8 new
      ],
    };
    const dry = importInventory(JSON.stringify(bundle), { dryRun: true }, file);
    assert.equal(dry.ok, true);
    assert.equal(dry.dryRun, true);
    assert.equal(dry.total, 8);
    assert.equal(dry.added, 3);
    assert.equal(dry.skipped, 1);
    assert.equal(dry.refused, 4);
    assert.deepEqual(dry.addedItems.map((it) => [it.index, it.label]), [[2, 'Adventure Works Store'], [3, 'Trey Research Wiki'], [8, 'Wingtip Toys']]);
    assert.deepEqual(dry.skippedItems.map((it) => [it.index, it.label, it.reason, it.existingId]), [[1, 'Contoso Knowledge Base', 'already_in_vault', 'v-aaaa00000001']]);
    assert.deepEqual(dry.refusedItems.map((it) => [it.index, it.code]), [[4, 'duplicate_in_bundle'], [5, 'invalid_site'], [6, 'secret_field_present'], [7, 'invalid_guide']]);
    assert.equal(dry.refusedItems[0].message, INVENTORY_MESSAGES.duplicateInBundle);
    assert.equal(dry.refusedItems[1].message, GUIDE_MESSAGES.badSite);
    assert.equal(dry.refusedItems[1].label, 'Bad Host Login');
    assert.equal(dry.refusedItems[2].message, GUIDE_MESSAGES.secret);
    assert.equal(dry.refusedItems[2].label, 'Leaky Backup');
    assert.equal(dry.refusedItems[2].message.includes(CANARY), false, 'the submitted password is never echoed');
    assert.equal(dry.refusedItems[3].message, GUIDE_MESSAGES.invalid);
    assert.equal(dry.refusedItems[3].label, '');
    assert.equal(JSON.stringify(dry).includes(CANARY), false);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).entries.length, 1, 'dryRun wrote nothing');
    // the real run: the same counts, and only the new logins land
    const res = importInventory(JSON.stringify(bundle), {}, file);
    assert.equal(res.ok, true);
    assert.equal(res.added, 3);
    assert.equal(res.skipped, 1);
    assert.equal(res.refused, 4);
    assert.equal(JSON.stringify(res).includes(CANARY), false);
    assert.equal(res.entries.length, 3);
    for (const e of res.entries) { assert.equal(e.hasPassword, false); assert.match(e.id, /^v-[0-9a-f]{12}$/); }
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(stored.entries.length, 4);
    assert.deepEqual(stored.entries.map((e) => e.label), ['Contoso Knowledge Base', 'Adventure Works Store', 'Trey Research Wiki', 'Wingtip Toys']);
    assert.equal(stored.entries[0].whenToUse, ENTRIES[0].whenToUse, 'the existing login was not overwritten');
    assert.equal(stored.entries[0].instructions, ENTRIES[0].instructions, 'its sign-in steps are untouched');
    assert.deepEqual(stored.entries[0].secret, ENTRIES[0].secret, 'its password is untouched');
    for (const raw of stored.entries.slice(1)) { assert.equal('secret' in raw, false); assert.equal('notes' in raw, false); }
    assert.equal(stored.entries[1].rememberMe, true);
    assert.equal('rememberMe' in stored.entries[2], false, 'unset is stored as no key');
    assert.equal(stored.entries[3].rememberMe, false);
    assert.equal(stored.entries[1].instructions, 'Pick up in store.');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('2.3.0 inventory import: a top-level secret or unknown field, or a wrong kind, refuses the WHOLE backup and nothing is added', () => {
  const dir = tempDir();
  try {
    const file = vaultFile(dir, []);
    const CANARY = 'TopLevel-Canary-77';
    const good = guideOf({ label: 'Contoso KB', site: 'support.contoso.example', username: 'jdoe@example.com' });
    const a = importInventory(JSON.stringify({ kind: LOGIN_INVENTORY_KIND, version: 1, logins: [good], password: CANARY }), {}, file);
    assert.equal(a.ok, false);
    assert.equal(a.error, 'secret_field_present');
    assert.equal(a.status, 400);
    assert.equal(a.message, GUIDE_MESSAGES.secret);
    assert.equal(JSON.stringify(a).includes(CANARY), false);
    const b = importInventory(JSON.stringify({ kind: LOGIN_INVENTORY_KIND, version: 1, logins: [good], colour: 'blue' }), {}, file);
    assert.equal(b.ok, false);
    assert.equal(b.error, 'unknown_field');
    assert.equal(b.message, INVENTORY_MESSAGES.unknownField);
    const c = importInventory(JSON.stringify({ kind: 'aryacode-login-guide', version: 1, logins: [good] }), {}, file);
    assert.equal(c.ok, false);
    assert.equal(c.error, 'invalid_inventory');
    assert.equal(c.message, INVENTORY_MESSAGES.invalid);
    assert.equal(readFileSync(file, 'utf8').includes('Contoso KB'), false, 'nothing was written');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('2.3.0 inventory import with a real DPAPI entry (Windows): the backup holds no plaintext password or ciphertext; the imported copy needs its own password', { skip: !WIN }, () => {
  const dir = tempDir();
  try {
    const from = join(dir, 'vault.json');
    const DUMMY = 'DummyPass!234';
    const added = addEntry({ label: 'Contoso Mail', site: 'mail.contoso.example', username: 'jdoe@example.com', password: DUMMY, whenToUse: 'Contoso webmail', instructions: 'Use the second password prompt.', rememberMe: false }, from);
    const out = exportInventory(from, new Date('2026-12-17T12:00:00Z'));
    assert.equal(out.count, 1);
    for (const forbidden of [DUMMY, added.id, 'dpapi', added.secret ? added.secret.data : 'no-such-cipher']) {
      assert.equal(out.text.includes(forbidden), false, 'exportInventory leaked ' + forbidden);
    }
    assert.equal(readFileSync(from, 'utf8').includes(DUMMY), false, 'the vault file itself holds no plaintext password');
    const to = join(dir, 'b.json');
    const res = importInventory(out.text, {}, to);
    assert.equal(res.ok, true);
    assert.equal(res.added, 1);
    assert.equal(res.entries[0].hasPassword, false);
    assert.equal(res.entries[0].rememberMe, false);
    assert.equal(res.entries[0].label, 'Contoso Mail');
    assert.equal(res.entries[0].whenToUse, 'Contoso webmail');
    assert.equal('secret' in JSON.parse(readFileSync(to, 'utf8')).entries[0], false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ------------------------------------------------------------------- route */

test('2.3.0 inventory route: export-all and a backup through the same import action; guards hold; a backup larger than the old 80 KB body cap imports while other actions keep the 16 KB ceiling', async () => {
  const dir = tempDir();
  const file = vaultFile(dir, [ENTRIES[0]]);
  const { server, port } = await startServer(createVaultHandler({ file, capabilityToken: 'test-vault-token' }));
  try {
    // foreign origin refused on the new verbs too
    for (const body of [{ action: 'export-all' }, { action: 'import', guide: '{}', dryRun: true }]) {
      const r = await call(port, 'POST', VAULT_PATH, { headers: { Origin: 'https://evil.example' }, body });
      assert.equal(r.status, 403, body.action);
      assert.equal(r.json.error, 'origin_mismatch');
    }
    let r = await call(port, 'POST', VAULT_PATH, { headers: { 'Content-Type': 'text/plain' }, body: '{"action":"export-all"}' });
    assert.equal(r.status, 415);
    // export-all
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'export-all' } });
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.kind, 'inventory');
    assert.equal(r.json.count, 1);
    assert.deepEqual(Object.keys(r.json.bundle), INVENTORY_KEYS);
    assert.equal(r.json.bundle.logins[0].label, 'Contoso Knowledge Base');
    assert.equal(r.json.fileName, 'aryacode-logins-' + new Date().toISOString().slice(0, 10) + '.aryaguides.json');
    assert.equal(JSON.stringify(r.json).includes(ENTRIES[0].secret.data), false);
    // the same Import action accepts a backup: a login already in the vault is skipped, the new one is previewed then added
    const single = (patch) => buildGuide({ label: 'Sample Login', site: 'sample.example', username: 'jdoe@example.com', whenToUse: '', instructions: '', rememberMe: null, ...patch });
    const bundle = {
      kind: LOGIN_INVENTORY_KIND, version: 1,
      logins: [
        buildGuide(ENTRIES[0]),
        single({ label: 'Wingtip Toys', site: 'toys.wingtip.example', username: 'jdoe@example.com', whenToUse: 'Wingtip orders', instructions: 'Ask for the service desk.', rememberMe: false }),
      ],
    };
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'import', guide: bundle, dryRun: true } });
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.kind, 'inventory');
    assert.equal(r.json.dryRun, true);
    assert.equal(r.json.total, 2);
    assert.equal(r.json.added, 1);
    assert.equal(r.json.skipped, 1);
    assert.equal(r.json.refused, 0);
    assert.equal(r.json.addedItems[0].label, 'Wingtip Toys');
    assert.equal(r.json.skippedItems[0].label, 'Contoso Knowledge Base');
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).entries.length, 1, 'dryRun wrote nothing');
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'import', guide: bundle } });
    assert.equal(r.status, 200);
    assert.equal(r.json.kind, 'inventory');
    assert.equal(r.json.added, 1);
    assert.equal(r.json.skipped, 1);
    assert.equal(r.json.refused, 0);
    assert.equal(r.json.entries.length, 1);
    assert.equal(r.json.entries[0].hasPassword, false);
    assert.equal(r.json.entries[0].rememberMe, false);
    let all = await call(port, 'GET', VAULT_PATH);
    assert.equal(all.json.entries.length, 2);
    // a single guide still travels through the same action and is reported as kind guide (unchanged shape)
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'import', guide: single({ label: 'Adventure Works Store', site: 'https://store.adventureworks.example', rememberMe: true }), dryRun: true } });
    assert.equal(r.status, 200);
    assert.equal(r.json.kind, 'guide');
    assert.deepEqual(Object.keys(r.json.guide), GUIDE_KEYS);
    assert.equal(r.json.guide.label, 'Adventure Works Store');
    // refusals keep their own sentences: a single guide, a bad envelope
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'import', guide: 'not json at all' } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'invalid_guide');
    assert.equal(r.json.message, GUIDE_MESSAGES.invalid);
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'import', guide: { kind: LOGIN_INVENTORY_KIND, version: 1, logins: [] } } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'empty_inventory');
    assert.equal(r.json.message, INVENTORY_MESSAGES.noLogins);
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'import', guide: { kind: LOGIN_INVENTORY_KIND, version: 2, logins: [] } } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'unsupported_version');
    assert.equal(r.json.message, INVENTORY_MESSAGES.newer);
    // a big backup: 40 logins with long instructions, past the old 80 KB body cap and under 2 MB
    const big = {
      kind: LOGIN_INVENTORY_KIND, version: 1,
      logins: Array.from({ length: 40 }, (_, i) => single({ label: 'Big Backup Login ' + i, site: 'big' + i + '.example', whenToUse: '', instructions: 'Line ' + i + ' ' + 'x'.repeat(3400), rememberMe: null })),
    };
    const bigText = JSON.stringify(big);
    assert.ok(bigText.length > 80 * 1024 && bigText.length < MAX_INVENTORY_BYTES, 'the test bundle is ' + bigText.length + ' bytes');
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'import', guide: bigText, dryRun: true } });
    assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 240));
    assert.equal(r.json.kind, 'inventory');
    assert.equal(r.json.added, 40);
    assert.equal(r.json.skipped, 0);
    assert.equal(r.json.refused, 0);
    // other actions keep the 16 KB ceiling
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'add', site: 'x.example', username: 'u', password: 'p', padding: 'x'.repeat(20 * 1024) } });
    assert.equal(r.status, 413);
    assert.equal(r.json.error, 'body_too_large');
    // an oversized backup is refused in its own words
    const huge = JSON.stringify({ kind: LOGIN_INVENTORY_KIND, version: 1, logins: [], padding: 'x'.repeat(MAX_INVENTORY_BYTES) });
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'import', guide: huge, dryRun: true } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'inventory_too_large');
    assert.equal(r.json.message, INVENTORY_MESSAGES.tooBig);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ client */

test('2.3.0 client: Export all guides… in the header opens the backup sheet; the Import sheet previews a backup (new / skipped / refused with reasons) and adds it', () => {
  const client = readFileSync(join(ROOT, 'client.js'), 'utf8');
  for (const needle of [
    "vaultExportAll: 'Export all guides…'",
    "'data-arya-vault-action': 'export-all', 'data-arya-vault-export-all-open': 'header'",
    "'data-arya-vault-export-all': 'true'",
    "action: 'export-all'",
    "'data-arya-vault-action': 'copy-all-guides'",
    "'data-arya-vault-action': 'save-all-guides'",
    "'data-arya-vault-export-all-count': 'true'",
    "vaultExportAllCount: '{n} logins — passwords are not included'",
    "'data-arya-vault-inventory-new': 'true'",
    "'data-arya-vault-inventory-skip': 'true'",
    "'data-arya-vault-inventory-refused': 'true'",
    "'data-arya-vault-inventory-added-item': 'true'",
    "body.kind === 'inventory'",
    "vaultInventoryAdded: 'Added {n}, skipped {m} already in your vault, refused {k}.'",
    "vaultInventoryNothingNew: 'Nothing new to add'",
    '.aryaguides.json',
    'const VAULT_IMPORT_FILE_MAX = 2 * 1024 * 1024;',
    'dialog, exportSheet, exportAllSheet, importSheet, approvalSheet);',
  ]) assert.ok(client.includes(needle), 'missing: ' + needle);
  // both dictionaries (en + zh) carry every new key
  for (const key of ['vaultExportAll', 'vaultExportAllTitle', 'vaultExportAllCount', 'vaultExportAllCopy', 'vaultExportAllSaved', 'vaultExportAllFailed', 'vaultInventoryHeading', 'vaultInventoryNew', 'vaultInventorySkipped', 'vaultInventoryRefused', 'vaultInventoryAdd', 'vaultInventoryAdded', 'vaultInventoryNoPassword', 'vaultInventoryNothingNew']) {
    const n = client.split(key + ':').length - 1;
    assert.ok(n >= 2, 'key ' + key + ' must be in en and zh (found ' + n + ')');
  }
  assert.equal(client.includes('entry.secret'), false, 'the page still never reads a secret field');
  assert.equal(client.includes('entry.password'), false, 'the page still never reads a password field');
});
