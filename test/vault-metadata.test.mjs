// 3.3.0 — the vault holds credentials only.
// Old notes written by earlier versions (whenToUse / instructions / notes) are
// preserved on disk untouched, NEVER returned to the model, and offered to the
// person read-only as "Old vault notes" on the vault page. Dummy data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  addEntry, updateEntry, findEntry, listEntries, listPageEntries, agentEntry, pageEntry,
  legacyNotesOf, hasLegacyNotes, whenToUseOf, instructionsOf,
} from '../mcp/vault.mjs';
import { callVaultTool, VAULT_TOOLS } from '../mcp/vault-relay.mjs';
import { createVaultHandler, VAULT_PATH, VAULT_TOKEN_HEADER } from '../mcp/vault-http.mjs';

const WIN = process.platform === 'win32';
const ROOT = join(import.meta.dirname, '..');
const DUMMY = 'DummyPass!234';
const TOKEN = 'test-vault-token';
const tempDir = () => mkdtempSync(join(tmpdir(), 'arya-vault-meta-'));
const WHEN = '2026-11-01T10:00:00.000Z';

const AGENT_KEYS = ['browserSession', 'createdAt', 'hasPassword', 'id', 'label', 'rememberMe', 'site', 'updatedAt', 'username'];
const PAGE_KEYS = ['browserSession', 'browserSessionSetting', 'createdAt', 'hasPassword', 'id', 'label', 'legacyNotes', 'rememberMe', 'site', 'updatedAt', 'username'];

const legacyEntry = (over = {}) => ({
  id: 'v-aaaa00000001', label: 'Rockwell Automation', site: 'https://rockwellautomation.com', username: 'ada.test@example.com',
  whenToUse: 'TechConnect, KB articles, e300, device net', instructions: 'Enter username, Continue, then password.\nPick "No" on Stay signed in.',
  rememberMe: true, createdAt: WHEN, updatedAt: WHEN,
  secret: { alg: 'dpapi-currentuser-v1', scope: 'CurrentUser', data: 'ZmFrZS1zZWNyZXQtZGF0YQ==' },
  ...over,
});
const writeStore = (file, entries) => writeFileSync(file, JSON.stringify({ format: 1, entries }, null, 2));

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

test('3.3.0 agent view: stored old notes are never returned by listEntries, agentEntry, vault_list or vault_get', async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  writeStore(file, [legacyEntry()]);
  try {
    const listed = listEntries(file);
    assert.equal(listed.length, 1);
    assert.deepEqual(Object.keys(listed[0]).sort(), AGENT_KEYS);
    assert.equal(JSON.stringify(listed).includes('TechConnect'), false);
    assert.equal(JSON.stringify(listed).includes('Stay signed in'), false);
    assert.equal(JSON.stringify(listed).includes('secret'), false);

    const list = await callVaultTool('vault_list', {}, { file });
    const listText = list.content[0].text;
    assert.equal(listText.includes('TechConnect'), false);
    assert.equal(listText.includes('Stay signed in'), false);
    assert.equal(listText.includes('whenToUse'), false);
    assert.equal(listText.includes('instructions'), false);
    assert.deepEqual(Object.keys(JSON.parse(listText).entries[0]).sort(), AGENT_KEYS);

    // the query searches the saved sign-in only: label, site, username — never the old notes
    const byNote = JSON.parse((await callVaultTool('vault_list', { query: 'TechConnect' }, { file })).content[0].text);
    assert.equal(byNote.matched, 0);
    const byLabel = JSON.parse((await callVaultTool('vault_list', { query: 'rockwell' }, { file })).content[0].text);
    assert.equal(byLabel.matched, 1);

    const get = await callVaultTool('vault_get', { id: 'v-aaaa00000001' }, { file });
    const getText = get.content[0].text;
    assert.equal(getText.includes('TechConnect'), false);
    assert.equal(getText.includes('Stay signed in'), false);
    assert.deepEqual(Object.keys(JSON.parse(getText).entry).sort(), AGENT_KEYS);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('3.3.0 page view: legacy notes are kept, readable read-only as Old vault notes, and the file is untouched', () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  writeStore(file, [legacyEntry(), { ...legacyEntry({ id: 'v-bbbb00000002', label: 'Plain', whenToUse: '', instructions: '' }), notes: '' }]);
  try {
    const before = readFileSync(file, 'utf8');
    const pages = listPageEntries(file);
    assert.deepEqual(Object.keys(pages[0]).sort(), PAGE_KEYS);
    assert.deepEqual(pages[0].legacyNotes, { whenToUse: 'TechConnect, KB articles, e300, device net', instructions: 'Enter username, Continue, then password.\nPick "No" on Stay signed in.' });
    assert.equal(pages[1].legacyNotes, null, 'an entry without old notes says so');
    assert.equal(hasLegacyNotes(findEntry('v-aaaa00000001', file)), true);
    assert.equal(hasLegacyNotes(findEntry('v-bbbb00000002', file)), false);
    // a 2.1.0 entry kept its line in `notes`: still read as the old "when to use" note
    writeStore(file, [legacyEntry({ whenToUse: undefined, instructions: undefined, notes: 'old single note' })]);
    assert.equal(whenToUseOf(findEntry('v-aaaa00000001', file)), 'old single note');
    assert.equal(legacyNotesOf(findEntry('v-aaaa00000001', file)).whenToUse, 'old single note');
    assert.equal(instructionsOf(findEntry('v-aaaa00000001', file)), '');
    assert.equal(readFileSync(file, 'utf8').includes('old single note'), true);
    assert.ok(before.includes('TechConnect'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('3.3.0 updateEntry: editing label, Remember me or the lane never rewrites or deletes old notes; note fields in a patch are ignored', () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  writeStore(file, [legacyEntry()]);
  try {
    const out = updateEntry('v-aaaa00000001', {
      label: 'Rockwell KB', rememberMe: false, browserSession: 'Work-KB',
      whenToUse: 'overwritten?', instructions: 'overwritten?', notes: 'overwritten?', guideBy: 'agent',
    }, file);
    assert.equal(out.label, 'Rockwell KB');
    assert.equal(out.rememberMe, false);
    assert.equal(out.browserSession, 'Work-KB');
    assert.deepEqual(out.legacyNotes, { whenToUse: 'TechConnect, KB articles, e300, device net', instructions: 'Enter username, Continue, then password.\nPick "No" on Stay signed in.' });
    const raw = JSON.parse(readFileSync(file, 'utf8')).entries[0];
    assert.equal(raw.whenToUse, 'TechConnect, KB articles, e300, device net');
    assert.equal(raw.instructions, 'Enter username, Continue, then password.\nPick "No" on Stay signed in.');
    assert.equal(raw.guideBy, undefined);
    assert.equal(raw.notes, undefined);
    // an entry without old notes never gains them from a patch
    const again = updateEntry('v-aaaa00000001', { whenToUse: 'new keyword', instructions: 'new steps' }, file);
    assert.equal(again.legacyNotes.whenToUse, 'TechConnect, KB articles, e300, device net', 'a patch can never rewrite the old notes');
    assert.equal(again.legacyNotes.instructions.includes('Stay signed in'), true);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).entries[0].whenToUse, 'TechConnect, KB articles, e300, device net');
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).entries[0].instructions.includes('new steps'), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('3.3.0 addEntry: the saved sign-in only — old guidance fields are refused or ignored, never stored', { skip: !WIN }, () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    const added = addEntry({ label: 'Example', site: 'example.com', username: 'ada.test@example.com', password: DUMMY, whenToUse: 'kb', instructions: 'press next', notes: 'x', guideBy: 'agent' }, file);
    assert.deepEqual(Object.keys(added).sort(), AGENT_KEYS);
    const raw = JSON.parse(readFileSync(file, 'utf8')).entries[0];
    for (const key of ['whenToUse', 'instructions', 'notes', 'guideBy', 'guideProposal', 'agentGuide']) assert.equal(key in raw, false, 'stored entry must not have ' + key);
    assert.equal(pageEntry(raw).legacyNotes, null);
    assert.ok(!readFileSync(file, 'utf8').includes(DUMMY));
    assert.ok(!JSON.stringify(added).includes(DUMMY));
    const remembered = addEntry({ label: 'Rem', site: 'example.com', username: 'b@example.com', password: DUMMY, rememberMe: true, browserSession: 'login-rem' }, file);
    assert.equal(remembered.rememberMe, true);
    assert.equal(remembered.browserSession, 'login-rem');
    const unset = addEntry({ label: 'Unset', site: 'example.org', username: 'c@example.org', password: DUMMY }, file);
    assert.equal(unset.rememberMe, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('3.3.0 vault route: GET returns the page view with legacyNotes; old note fields posted to update are ignored; disk notes remain', async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  writeStore(file, [legacyEntry()]);
  const handler = createVaultHandler({ file, capabilityToken: TOKEN });
  const { server, port } = await startServer((req, res) => handler(req, res));
  const ok = { [VAULT_TOKEN_HEADER]: TOKEN };
  try {
    let r = await httpCall(port, 'GET', VAULT_PATH, { headers: ok });
    assert.equal(r.status, 200);
    assert.equal(r.json.entries[0].legacyNotes.whenToUse, 'TechConnect, KB articles, e300, device net');
    assert.equal('pendingGuides' in r.json, false);
    assert.equal('guideProposal' in r.json.entries[0], false);
    r = await httpCall(port, 'POST', VAULT_PATH, { headers: ok, body: { action: 'update', id: 'v-aaaa00000001', label: 'Renamed', whenToUse: 'IGNORED', instructions: 'IGNORED' } });
    assert.equal(r.status, 200);
    assert.equal(r.json.entry.label, 'Renamed');
    assert.deepEqual(r.json.entry.legacyNotes, { whenToUse: 'TechConnect, KB articles, e300, device net', instructions: 'Enter username, Continue, then password.\nPick "No" on Stay signed in.' });
    const raw = JSON.parse(readFileSync(file, 'utf8')).entries[0];
    assert.equal(raw.whenToUse, 'TechConnect, KB articles, e300, device net');
    assert.equal(raw.label, 'Renamed');
    assert.ok(!r.text.includes('IGNORED'));
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.3.0 tool results: no ownerGuide or agentGuide is added to a fill, and the vault tools never read old notes', async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  writeStore(file, [legacyEntry()]);
  try {
    const relaySrc = readFileSync(join(ROOT, 'mcp/vault-relay.mjs'), 'utf8').replace(/^\s*\/\/[^\n]*$/gm, '');
    assert.equal(relaySrc.includes('ownerGuide'), false);
    assert.equal(relaySrc.includes('agentGuide'), false);
    assert.equal(relaySrc.includes('vault_learn'), false);
    const vaultSrc = readFileSync(join(ROOT, 'mcp/vault.mjs'), 'utf8');
    assert.equal(/export function (proposeGuideUpdate|approveGuideProposal|rejectGuideProposal)/.test(vaultSrc), false);
    for (const tool of VAULT_TOOLS) {
      assert.equal(/ownerGuide|agentGuide/.test(JSON.stringify(tool)), false);
    }
    // the list answer carries no hint of the notes, whatever they say
    const r = await callVaultTool('vault_list', {}, { file });
    assert.equal(r.content[0].text.includes('Stay signed in'), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('3.3.0 vault UI: the dialog edits the saved sign-in only and Old vault notes are read-only with copy and export', () => {
  const client = readFileSync(join(ROOT, 'client.js'), 'utf8');
  // credential dialog fields only
  assert.ok(client.includes("vaultSettingsTitle: 'Sign-in settings'"));
  assert.ok(client.includes("vaultSettingsSub: 'Optional. These apply each time Arya signs in with this saved login.'"));
  for (const gone of ['vaultWhenToUse', 'vaultWhenToUseHint', 'vaultWhenToUsePh', 'vaultWhenToUseOver', 'vaultInstructions', 'vaultInstructionsHint', 'vaultInstructionsPh', 'vaultAgentTitle', 'vaultAgentSub', 'v-contenteditable']) {
    assert.equal(client.includes(gone), false, 'retired guidance UI must be gone: ' + gone);
  }
  // the old notes appear only in the read-only dialog: no input, no onChange, copy + export buttons
  const dialog = client.slice(client.indexOf("'data-arya-vault-old-notes': 'true'"), client.indexOf("'data-arya-vault-legacy-banner': 'true'"));
  assert.ok(dialog.length > 200);
  assert.equal(/h\('input'|h\('textarea'|contentEditable|onChange|onInput/.test(dialog), false, 'Old vault notes dialog has no editable control');
  assert.ok(dialog.includes("'data-arya-vault-old-when': 'true'"));
  assert.ok(dialog.includes("'data-arya-vault-old-instructions': 'true'"));
  assert.ok(dialog.includes("'data-arya-vault-action': 'copy-old-notes'"));
  assert.ok(dialog.includes("'data-arya-vault-action': 'export-old-notes'"));
  // read-only presentation: a scrollable region the person can select and copy from
  assert.ok(client.includes("tabIndex: 0, role: 'region', 'aria-label': tr('vaultOldWhen'), 'data-arya-vault-old-when': 'true'"));
  for (const text of ['Old vault notes — kept, read-only', 'Copy notes', 'Export old notes…', 'The vault now holds only saved sign-ins.']) {
    assert.ok(client.includes(text), 'missing copy: ' + text);
  }
  assert.ok(client.includes("vaultLegacyImported"));
  assert.ok(client.includes("vaultLegacySuffix"));
});
