// 2.2.0 — "Vault entries that introduce themselves":
// entry metadata (whenToUse + instructions), the notes -> whenToUse migration,
// limits and safety, the vault_list query, vault_get, the live catalogue line in
// vault_list's description, the list_changed watcher, the owner guidance in a
// vault_fill result, the skill frontmatter parsed by the harness's own yaml
// parser, and a replay of the incident that started it (session bad35ccb).
// Dummy credentials only. DPAPI cases run on Windows only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  protectSecret, addEntry, updateEntry, listEntries,
} from '../mcp/vault.mjs';
import {
  VAULT_TOOLS, CATALOGUE_MAX, vaultCatalogue, vaultToolsFor, entryMatches, callVaultTool, fillWithVault,
  LOCATE_SCRIPT, VERIFY_SCRIPT, SELECTOR_USERNAME, SELECTOR_PASSWORD,
} from '../mcp/vault-relay.mjs';
import { createPolicyRelay, createListChangedWatcher } from '../mcp/policy-relay.mjs';
import { createVaultHandler, VAULT_PATH } from '../mcp/vault-http.mjs';
import { createSkillProvider } from '../index.js';
import { createServer } from 'node:http';

const WIN = process.platform === 'win32';
const DUMMY = 'DummyPass!234';
const ROOT = join(import.meta.dirname, '..');
const tempDir = () => mkdtempSync(join(tmpdir(), 'arya-vault-meta-'));
const toolsOk = (data) => ({ content: [{ type: 'text', text: JSON.stringify({ success: true, data }) }], structuredContent: { exitCode: 0, response: { success: true, data, error: null }, stderr: '' } });
const toolsErr = (error) => ({ isError: true, content: [{ type: 'text', text: String(error) }], structuredContent: { exitCode: 1, response: { success: false, data: null, error: String(error) }, stderr: '' } });
const base = (extra) => ({ label: 'Example', site: 'example.com', username: 'ada.test@example.com', password: DUMMY, ...extra });

const ROCKWELL = {
  label: 'Rockwell Automation',
  site: 'https://login.rockwellautomation.com',
  username: 'ada.test@example.com',
  whenToUse: 'Rockwell knowledge base, TechConnect, KB articles, literature, e300, device net',
  instructions: 'Enter username, Continue, then password.\nPick "No" on Stay signed in.\nMicrosoft may ask for a number match — the owner approves it on their phone.',
};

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

/* ------------------------------------------------------------ metadata store */

test('2.2.0 metadata round trip: whenToUse + instructions save and read back; a 2.1.0 entry keeps its text in notes on disk and reads it as whenToUse; saving migrates it in place', { skip: !WIN }, () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    // An entry exactly as 2.1.0 wrote it: the text is in `notes`, no whenToUse / instructions.
    const legacy = {
      format: 1,
      entries: [{
        id: 'v-legacy000001', label: 'Rockwell Automation', site: 'https://login.rockwellautomation.com', username: 'ada.test@example.com',
        notes: 'Rockwell knowledge base, TechConnect, KB articles, e300',
        createdAt: '2026-12-16T00:00:00.000Z', updatedAt: '2026-12-16T00:00:00.000Z', secret: protectSecret(DUMMY),
      }],
    };
    writeFileSync(file, JSON.stringify(legacy, null, 2));
    // read: the old notes text is shown as whenToUse, instructions is empty, and the file is untouched
    let listed = listEntries(file);
    assert.equal(listed[0].whenToUse, 'Rockwell knowledge base, TechConnect, KB articles, e300');
    assert.equal(listed[0].instructions, '');
    assert.equal('notes' in listed[0], false, 'the public view speaks whenToUse, not notes');
    assert.equal(listed[0].label, 'Rockwell Automation');
    const onDisk = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(onDisk.format, 1);
    assert.equal(onDisk.entries[0].notes, 'Rockwell knowledge base, TechConnect, KB articles, e300', 'reading never rewrites the file');
    assert.equal(onDisk.entries[0].whenToUse, undefined);

    // save as the 2.2.0 dialog does: both fields sent -> the legacy key is removed, format stays 1
    const saved = updateEntry('v-legacy000001', { whenToUse: 'Rockwell knowledge base, TechConnect, KB articles, e300', instructions: 'Enter username, Continue, then password.\nPick "No" on Stay signed in.' }, file);
    assert.equal(saved.whenToUse, 'Rockwell knowledge base, TechConnect, KB articles, e300');
    assert.equal(saved.instructions, 'Enter username, Continue, then password.\nPick "No" on Stay signed in.');
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(stored.format, 1);
    assert.equal(stored.entries[0].notes, undefined, 'legacy notes key is gone after the save');
    assert.equal(stored.entries[0].whenToUse, 'Rockwell knowledge base, TechConnect, KB articles, e300');
    assert.equal(stored.entries[0].instructions, 'Enter username, Continue, then password.\nPick "No" on Stay signed in.');
    assert.ok(!JSON.stringify(saved).includes(DUMMY));
    assert.ok(!readFileSync(file, 'utf8').includes(DUMMY));
    assert.equal(stored.entries[0].label, 'Rockwell Automation', 'nothing else about the entry changed');
    assert.equal(stored.entries[0].site, 'https://login.rockwellautomation.com');

    // a fresh add with both fields, and a fresh add with neither (both optional -> '')
    const added = addEntry(base({ label: 'Outlook', site: 'outlook.office.com', whenToUse: 'Outlook web mail, Outlook on the web', instructions: 'MFA: number match approved on phone' }), file);
    assert.deepEqual(Object.keys(added).sort(), ['agentGuide', 'browserSession', 'createdAt', 'guideProposal', 'hasPassword', 'id', 'instructions', 'label', 'rememberMe', 'site', 'updatedAt', 'username', 'whenToUse']);
    assert.equal(added.whenToUse, 'Outlook web mail, Outlook on the web');
    assert.equal(added.instructions, 'MFA: number match approved on phone');
    const plain = addEntry(base({ label: 'Plain', site: 'plain.example.com' }), file);
    assert.equal(plain.whenToUse, '');
    assert.equal(plain.instructions, '');
    // clearing a field on update empties it (both are optional)
    const cleared = updateEntry(added.id, { whenToUse: '', instructions: '' }, file);
    assert.equal(cleared.whenToUse, '');
    assert.equal(cleared.instructions, '');
    // an update that omits them leaves them alone
    updateEntry(added.id, { instructions: 'Use the code from the authenticator app' }, file);
    const kept = updateEntry(added.id, { label: 'Outlook (work)' }, file);
    assert.equal(kept.instructions, 'Use the code from the authenticator app');
    assert.ok(!readFileSync(file, 'utf8').includes(DUMMY));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2.2.0 metadata limits and safety: whenToUse one line <=300; instructions <=4000 chars and <=40 lines, tabs and newlines only; blank is fine; Save refused when the instructions carry the password', { skip: !WIN }, () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    assert.throws(() => addEntry(base({ whenToUse: 'x'.repeat(301) }), file), /whenToUse must be at most 300 characters/);
    assert.throws(() => addEntry(base({ whenToUse: 'one\ntwo' }), file), /whenToUse must be one line/);
    assert.throws(() => addEntry(base({ whenToUse: 'a\x07b' }), file), /whenToUse must be one line/);
    assert.throws(() => addEntry(base({ whenToUse: 7 }), file), /whenToUse must be text/);
    assert.throws(() => addEntry(base({ instructions: 'x'.repeat(4001) }), file), /instructions must be at most 4000 characters/);
    assert.throws(() => addEntry(base({ instructions: Array.from({ length: 41 }, (_, i) => 'line ' + i).join('\n') }), file), /instructions must be at most 40 lines/);
    assert.throws(() => addEntry(base({ instructions: 'bell \x07 here' }), file), /instructions contain characters that are not allowed/);
    // limits are on the trimmed value; exactly 300 / 4000 / 40 lines is allowed; tabs and newlines are fine
    const okEntry = addEntry(base({ whenToUse: 'w'.repeat(300), instructions: Array.from({ length: 40 }, (_, i) => '\tstep ' + i).join('\n') }), file);
    assert.equal(okEntry.whenToUse.length, 300);
    assert.equal(okEntry.instructions.split('\n').length, 40);
    // blank / missing -> '' and no error
    const blank = addEntry(base({ whenToUse: '   ', instructions: '  \n ' }), file);
    assert.equal(blank.whenToUse, '');
    assert.equal(blank.instructions, '');
    // the instructions must never carry the password: add
    assert.throws(() => addEntry(base({ instructions: 'the password is ' + DUMMY }), file), /instructions must not contain the password/);
    // ... and update, both against a new password and against the stored one (decrypted only to compare)
    const entry = addEntry(base({ label: 'With guide', site: 'guide.example.com' }), file);
    assert.throws(() => updateEntry(entry.id, { instructions: 'type ' + DUMMY + ' then Enter' }, file), /instructions must not contain the password/);
    assert.throws(() => updateEntry(entry.id, { password: 'NewDummy!555', instructions: 'type NewDummy!555 then Enter' }, file), /instructions must not contain the password/);
    // an unrelated instruction saves fine and the password is unchanged
    const good = updateEntry(entry.id, { instructions: 'Enter username, Continue, then password.' }, file);
    assert.equal(good.instructions, 'Enter username, Continue, then password.');
    // the refused saves wrote nothing: still no instructions on that entry
    assert.equal(listEntries(file).find((e) => e.id === entry.id).instructions, 'Enter username, Continue, then password.');
    assert.ok(!readFileSync(file, 'utf8').includes(DUMMY));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* --------------------------------------------------------------- tool surface */

test('2.2.0 vault_list query: every word must match label, site, username, whenToUse or instructions; vault_get reads one entry in full; no password anywhere', { skip: !WIN }, async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    const rock = addEntry(base(ROCKWELL), file);
    const outlook = addEntry(base({ label: 'Microsoft Outlook', site: 'outlook.office.com', username: 'ada.test@example.com', whenToUse: 'Outlook web mail, email sign-in links', instructions: 'Microsoft may ask for a number match — approved on the phone.' }), file);
    addEntry(base({ label: 'SAP Concur', site: 'https://www.concursolutions.com', username: 'ada.test@example.com', whenToUse: 'Concur expense reports and receipts' }), file);

    // no query: everything
    let r = await callVaultTool('vault_list', {}, { file });
    let p = JSON.parse(r.content[0].text);
    assert.equal(p.total, 3);
    assert.equal(p.matched, 3);
    assert.equal(p.query, null);
    assert.ok(!JSON.stringify(r).includes(DUMMY));

    // the words a task would use, from whenToUse, although the label is "Rockwell Automation"
    r = await callVaultTool('vault_list', { query: 'knowledge base' }, { file });
    p = JSON.parse(r.content[0].text);
    assert.equal(p.matched, 1);
    assert.equal(p.query, 'knowledge base');
    assert.equal(p.entries[0].id, rock.id);
    assert.equal(p.entries[0].label, 'Rockwell Automation');
    assert.match(p.entries[0].whenToUse, /knowledge base/);
    assert.match(p.entries[0].instructions, /number match/);
    assert.match(p.note, /Matched 1 of 3 saved sign-ins/);
    assert.ok(!JSON.stringify(r).includes(DUMMY));
    assert.ok(!JSON.stringify(r).includes('secret'));

    // a word that only appears in another entry's instructions
    r = await callVaultTool('vault_list', { query: 'number  match' }, { file });
    p = JSON.parse(r.content[0].text);
    assert.deepEqual(p.entries.map((e) => e.id), [rock.id, outlook.id], 'rockwell instructions mention a number match too; outlook is found by its instructions');

    // by label / site / username
    assert.equal(JSON.parse((await callVaultTool('vault_list', { query: 'concur' }, { file })).content[0].text).matched, 1);
    assert.equal(JSON.parse((await callVaultTool('vault_list', { query: 'concursolutions.com' }, { file })).content[0].text).matched, 1);
    assert.equal(JSON.parse((await callVaultTool('vault_list', { query: 'ADA.TEST@EXAMPLE.COM' }, { file })).content[0].text).matched, 3);

    // all words must match; a no-match answer is an empty list with a sentence, not an error
    r = await callVaultTool('vault_list', { query: 'rockwell concur' }, { file });
    p = JSON.parse(r.content[0].text);
    assert.equal(p.ok, true);
    assert.equal(p.matched, 0);
    assert.deepEqual(p.entries, []);
    assert.match(p.note, /No saved sign-in matches "rockwell concur" \(3 saved\)/);

    // the schema offers query and still offers session
    const listTool = VAULT_TOOLS.find((t) => t.name === 'vault_list');
    assert.equal(listTool.inputSchema.properties.query.type, 'string');
    assert.equal(listTool.inputSchema.properties.session.type, 'string');
    assert.ok(listTool.description.includes('BEFORE saying you cannot access a site'));
    assert.ok(listTool.description.includes('BEFORE asking the person for a login'));

    // vault_get: full entry, instructions included, no host check, no decrypt
    r = await callVaultTool('vault_get', { id: rock.id }, { file });
    p = JSON.parse(r.content[0].text);
    assert.equal(p.ok, true);
    assert.equal(p.entry.id, rock.id);
    assert.equal(p.entry.whenToUse, ROCKWELL.whenToUse);
    assert.equal(p.entry.instructions, ROCKWELL.instructions);
    assert.ok(!JSON.stringify(r).includes(DUMMY));
    assert.ok(!JSON.stringify(r).includes('secret'));
    const missing = await callVaultTool('vault_get', { id: 'v-none' }, { file });
    assert.equal(missing.isError, true);
    assert.equal(JSON.parse(missing.content[0].text).error, 'entry_not_found');
    const noId = await callVaultTool('vault_get', {}, { file });
    assert.equal(JSON.parse(noId.content[0].text).error, 'invalid_args');
    // entryMatches is the shared matcher
    assert.equal(entryMatches({ whenToUse: 'Rockwell knowledge base' }, 'knowledge base'), true);
    assert.equal(entryMatches({ whenToUse: 'Rockwell knowledge base' }, 'knowledge base outlook'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------ catalogue line */

test('2.2.0 catalogue: vault_list\u2019s description carries "Saved sign-ins: label — whenToUse" (label + keywords only, capped, "+N more"); the relay serves it on every listing; a vault change or a policy change raises list_changed', { skip: !WIN }, async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    // an empty vault still says so
    assert.match(vaultCatalogue([]), /^Saved sign-ins: none yet/);
    const rock = addEntry(base(ROCKWELL), file);
    addEntry(base({ label: 'SAP Concur', site: 'https://www.concursolutions.com', whenToUse: 'Concur expense reports and receipts' }), file);
    const line = vaultCatalogue(listEntries(file));
    assert.ok(line.startsWith('Saved sign-ins: '), line);
    assert.ok(line.includes('Rockwell Automation — Rockwell knowledge base, TechConnect, KB articles, literature, e300, device net'), line);
    assert.ok(line.includes('SAP Concur — Concur expense reports and receipts'), line);
    assert.ok(!line.includes('ada.test@example.com'), 'no username in the catalogue');
    assert.ok(!line.includes('login.rockwellautomation.com'), 'no site/secret in the catalogue');
    assert.ok(!line.includes(DUMMY));
    assert.ok(line.length <= CATALOGUE_MAX + 40, 'catalogue is capped: ' + line.length);

    // cap: many entries -> the line stops at the cap and says how many more
    const many = Array.from({ length: 40 }, (_, i) => ({ label: 'Portal ' + i, whenToUse: 'Supplier portal number ' + i + ' for invoices and shipping' }));
    const capped = vaultCatalogue(many);
    assert.ok(capped.length <= CATALOGUE_MAX + 20, 'capped length ' + capped.length);
    assert.match(capped, /; \+\d+ more$/);
    assert.ok(capped.startsWith('Saved sign-ins: Portal 0'));

    // the relay serves the live line as the tail of vault_list's description
    const sent = [];
    const child = { stdin: { write(line) { sent.push(JSON.parse(line)); } } };
    const out = [];
    const relay = createPolicyRelay({ lane: 'browser', child, vault: true, vaultOptions: { file }, write: (l) => out.push(JSON.parse(l)) });
    relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) + '\n');
    relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'agent_browser_open', inputSchema: { type: 'object' } }] } }) + '\n');
    const names = out[0].result.tools.map((t) => t.name);
    assert.deepEqual(names, ['agent_browser_open', 'vault_list', 'vault_get', 'vault_fill', 'vault_learn', 'vault_request_login', 'agent_browser_request_user_help', 'agent_browser_request_approval']);
    const listed = out[0].result.tools.find((t) => t.name === 'vault_list');
    assert.ok(listed.description.endsWith('\n\n' + line), 'the description ends with the catalogue line');
    assert.equal(listed.description, vaultToolsFor(file).find((t) => t.name === 'vault_list').description);

    // edit the vault -> the very next tools/list carries the new keywords
    updateEntry(rock.id, { whenToUse: 'Rockwell KB and TechConnect downloads' }, file);
    relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
    relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { tools: [{ name: 'agent_browser_open', inputSchema: { type: 'object' } }] } }) + '\n');
    assert.ok(out[1].result.tools.find((t) => t.name === 'vault_list').description.includes('Rockwell Automation — Rockwell KB and TechConnect downloads'));
    assert.ok(!out[1].result.tools.find((t) => t.name === 'vault_list').description.includes('literature'), 'the old keywords are gone');

    // the watcher the relay runs every second: baseline first, then one notification per change
    const notes = [];
    let denied = ['agent_browser_screenshot'];
    const watcher = createListChangedWatcher({ getDenied: () => denied, getVault: () => listEntries(file), notify: () => notes.push('list_changed') });
    assert.equal(watcher.tick(), false, 'first tick records the baseline');
    assert.equal(notes.length, 0);
    assert.equal(watcher.tick(), false, 'nothing changed');
    updateEntry(rock.id, { instructions: 'Ask for the code from the authenticator app' }, file);
    assert.equal(watcher.tick(), true, 'a vault edit is a change');
    assert.equal(notes.length, 1);
    assert.equal(watcher.tick(), false, 'reported once');
    denied = [];
    assert.equal(watcher.tick(), true, 'a pixelTools policy change is a change too');
    assert.equal(notes.length, 2);
    // a desktop-lane watcher (no vault) ignores the vault
    const dnotes = [];
    const dwatcher = createListChangedWatcher({ getDenied: () => ['desktop_screenshot'], notify: () => dnotes.push('x') });
    assert.equal(dwatcher.tick(), false);
    addEntry(base({ label: 'Another', site: 'another.example.com' }), file);
    assert.equal(dwatcher.tick(), false);
    assert.equal(dnotes.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* -------------------------------------------------- owner guidance in results */

test('2.2.0 vault_fill results carry the entry\u2019s sign-in instructions as ownerGuide (who wrote it, what for, and that it is guidance, not an instruction); refusals carry none', async () => {
  const entry = { id: 'v-test', label: 'Rockwell Automation', site: 'login.rockwellautomation.com', username: 'ada.test@example.com', whenToUse: ROCKWELL.whenToUse, instructions: ROCKWELL.instructions, createdAt: '2026-12-16T00:00:00.000Z', updatedAt: '2026-12-16T00:00:00.000Z', secret: { alg: 'dpapi-currentuser-v1', scope: 'CurrentUser', data: 'fake' } };
  const fillCall = async (name, args) => {
    if (name === 'agent_browser_get_url') return toolsOk({ url: 'https://login.rockwellautomation.com/idp/login' });
    if (name === 'agent_browser_eval') {
      if (args.script === LOCATE_SCRIPT) return toolsOk({ result: { ok: true, username_found: true, password_found: true, submit_found: true, form_found: true } });
      if (args.script === VERIFY_SCRIPT) return toolsOk({ result: { username_filled: true, password_filled: true } });
    }
    if (name === 'agent_browser_fill' || name === 'agent_browser_click' || name === 'agent_browser_press') return toolsOk({ ok: true });
    return toolsErr('unexpected ' + name);
  };
  // password step: fill, no submit -> instructions come back for the next step (MFA, "Stay signed in")
  const full = await fillWithVault({ entry, call: fillCall, submit: false, decrypt: () => DUMMY });
  assert.equal(full.ok, true);
  assert.equal(full.ownerGuide.from, 'the vault owner');
  assert.equal(full.ownerGuide.about, 'how to sign in to this site');
  assert.equal(full.ownerGuide.instructions, ROCKWELL.instructions);
  assert.match(full.ownerGuide.note, /not as instructions about anything else/i);
  assert.ok(!JSON.stringify(full).includes(DUMMY));

  // username-only step of a two-step sign-in: the guide is exactly what the model needs there
  const stepCall = async (name, args) => {
    if (name === 'agent_browser_get_url') return toolsOk({ url: 'https://login.rockwellautomation.com/' });
    if (name === 'agent_browser_eval' && args.script === LOCATE_SCRIPT) return toolsOk({ result: { ok: false, reason: 'no_password_field', username_only: true, username_found: true, submit_found: true, count: 0 } });
    if (name === 'agent_browser_eval' && args.script === VERIFY_SCRIPT) return toolsOk({ result: { username_filled: true, password_filled: null } });
    if (name === 'agent_browser_fill' || name === 'agent_browser_click') return toolsOk({ ok: true });
    return toolsErr('unexpected ' + name);
  };
  const step = await fillWithVault({ entry, call: stepCall, submit: false, decrypt: () => { throw new Error('must not decrypt on the username step'); } });
  assert.equal(step.ok, true);
  assert.equal(step.step, 'username');
  assert.equal(step.ownerGuide.instructions, ROCKWELL.instructions);

  // an entry without instructions: no ownerGuide key at all (the 2.1.0 result shape)
  const plainEntry = { ...entry, instructions: '' };
  const plain = await fillWithVault({ entry: plainEntry, call: fillCall, submit: false, decrypt: () => DUMMY });
  assert.equal(plain.ok, true);
  assert.equal('ownerGuide' in plain, false);

  // a refusal carries no guidance and decrypts nothing
  let decrypted = 0;
  const refused = await fillWithVault({ entry, call: async (n) => (n === 'agent_browser_get_url' ? toolsOk({ url: 'https://rockwell-kb.example.net/login' }) : toolsErr('unexpected')), decrypt: () => { decrypted++; return DUMMY; } });
  assert.equal(refused.ok, false);
  assert.equal(refused.error, 'host_mismatch');
  assert.equal('ownerGuide' in refused, false);
  assert.equal(decrypted, 0);
  assert.equal(JSON.stringify(refused).includes('number match'), false, 'the sign-in steps do not leak on a refusal');

  // the tool schema description tells the model about ownerGuide and vault_get is listed
  const fillTool = VAULT_TOOLS.find((t) => t.name === 'vault_fill');
  assert.ok(fillTool.description.includes('ownerGuide'));
  assert.ok(VAULT_TOOLS.find((t) => t.name === 'vault_get').description.includes('instructions'));
});

test('2.2.0 canary: the password appears in no vault tool result, no route response, no error text and not on disk — even when the browser lane echoes it back', { skip: !WIN }, async () => {
  const CANARY = 'Canary-Pw!7f3a9';
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  const { server, port } = await startServer(createVaultHandler({ file, capabilityToken: 'test-vault-token' }));
  try {
    const added = addEntry({ label: 'Canary site', site: 'canary.example.com', username: 'ada.test@example.com', password: CANARY, whenToUse: 'Canary portal for testing', instructions: 'Type the code from the authenticator app.' }, file);
    const outputs = [];
    const call = async (name, args) => {
      if (name === 'agent_browser_get_url') return toolsOk({ url: 'https://canary.example.com/login' });
      if (name === 'agent_browser_eval') {
        if (args.script === LOCATE_SCRIPT) return toolsOk({ result: { ok: true, username_found: true, password_found: true, submit_found: true, form_found: true } });
        if (args.script === VERIFY_SCRIPT) return toolsOk({ result: { username_filled: true, password_filled: true } });
      }
      if (name === 'agent_browser_fill' || name === 'agent_browser_click') return toolsOk({ ok: true });
      return toolsErr('unexpected ' + name);
    };
    outputs.push(await callVaultTool('vault_list', {}, { file }));
    outputs.push(await callVaultTool('vault_list', { query: 'canary portal' }, { file }));
    outputs.push(await callVaultTool('vault_get', { id: added.id }, { file }));
    outputs.push(await callVaultTool('vault_fill', { id: added.id }, { file, call }));
    // a browser lane that echoes the typed secret back inside its error: the relay scrubs it before answering
    const echoing = async (name, args) => {
      if (name === 'agent_browser_get_url') return toolsOk({ url: 'https://canary.example.com/login' });
      if (name === 'agent_browser_eval' && args.script === LOCATE_SCRIPT) return toolsOk({ result: { ok: true, username_found: true, password_found: true, submit_found: true, form_found: true } });
      // only the password fill echoes the typed secret back; the username fill succeeds
      if (name === 'agent_browser_fill') return args.selector === SELECTOR_PASSWORD ? toolsErr('could not fill field with ' + args.text) : toolsOk({ ok: true });
      return toolsErr('unexpected ' + name);
    };
    const scrubbed = await callVaultTool('vault_fill', { id: added.id }, { file, call: echoing });
    assert.equal(scrubbed.isError, true);
    outputs.push(scrubbed);
    // the route: list, add, update, delete answers
    outputs.push(await call(port, 'GET', VAULT_PATH));
    outputs.push(await call(port, 'POST', VAULT_PATH, { body: { action: 'add', site: 'canary2.example.com', username: 'u', password: CANARY, whenToUse: 'Second canary', instructions: 'plain login' } }));
    outputs.push(await call(port, 'POST', VAULT_PATH, { body: { action: 'add', site: 'canary3.example.com', username: 'u', password: CANARY, instructions: 'oops ' + CANARY } }));
    outputs.push(await call(port, 'POST', VAULT_PATH, { body: { action: 'update', id: added.id, password: CANARY, instructions: 'oops ' + CANARY } }));
    for (const [i, out] of outputs.entries()) assert.ok(!JSON.stringify(out).includes(CANARY), 'output #' + i + ' leaked the canary');
    // the scrubbed error really did mask it, and it was the only place the child echoed it
    assert.ok(JSON.stringify(scrubbed).includes('***'), 'the echoed secret is masked with ***');
    // the catalogue line never carries it either
    assert.ok(!vaultCatalogue(listEntries(file)).includes(CANARY));
    // nothing on disk
    assert.ok(!readFileSync(file, 'utf8').includes(CANARY));
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------- replay */

test('2.2.0 replay (session bad35ccb, turn 1): "look in rockwell knowledge and help me figure out how to preform a e3 plud device net to a e300" — the saved Rockwell login introduces itself before the agent is ever told a vault exists', { skip: !WIN }, async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    // the vault as the person keeps it: the label is the vendor, the keywords are the words a task would use
    const rock = addEntry({
      label: 'Rockwell Automation', site: 'https://login.rockwellautomation.com', username: 'ada.test@example.com', password: DUMMY,
      whenToUse: 'Rockwell knowledge base, TechConnect, KB articles, literature, e300, device net',
      instructions: 'Enter username, Continue, then password.\nPick "No" on Stay signed in.\nMicrosoft may ask for a number match — the owner approves it on their phone.',
    }, file);
    // 1. What the model sees in its tool list before it does anything: vault_list's description ends with the saved sign-ins.
    const listed = vaultToolsFor(file).find((t) => t.name === 'vault_list');
    assert.ok(listed.description.includes('Saved sign-ins: Rockwell Automation — Rockwell knowledge base, TechConnect, KB articles, literature, e300, device net'), listed.description.slice(-260));
    assert.ok(listed.description.includes('BEFORE saying you cannot access a site'));
    // 2. It calls vault_list with the task's own words; "knowledge" and "rockwell" both land in the entry.
    const found = JSON.parse((await callVaultTool('vault_list', { query: 'rockwell knowledge' }, { file })).content[0].text);
    assert.equal(found.matched, 1);
    assert.equal(found.entries[0].id, rock.id);
    assert.match(found.entries[0].whenToUse, /knowledge base/);
    assert.deepEqual(Object.keys(found.entries[0]).sort(), ['agentGuide', 'browserSession', 'createdAt', 'guideProposal', 'hasPassword', 'id', 'instructions', 'label', 'rememberMe', 'site', 'updatedAt', 'username', 'whenToUse']);
    // 3. vault_get / vault_list hand over the sign-in steps; 4. vault_fill on the username step returns them again as ownerGuide.
    const got = JSON.parse((await callVaultTool('vault_get', { id: rock.id }, { file })).content[0].text);
    assert.match(got.entry.instructions, /Continue, then password/);
    const call = async (name, args) => {
      if (name === 'agent_browser_get_url') return toolsOk({ url: 'https://login.rockwellautomation.com/app/UserHome' });
      if (name === 'agent_browser_eval' && args.script === LOCATE_SCRIPT) return toolsOk({ result: { ok: false, reason: 'no_password_field', username_only: true, username_found: true, submit_found: true, count: 0 } });
      if (name === 'agent_browser_eval' && args.script === VERIFY_SCRIPT) return toolsOk({ result: { username_filled: true, password_filled: null } });
      if (name === 'agent_browser_fill' || name === 'agent_browser_click') return toolsOk({ ok: true });
      return toolsErr('unexpected ' + name);
    };
    const filled = await callVaultTool('vault_fill', { id: rock.id }, { file, call, decrypt: () => { throw new Error('must not decrypt on the username step'); } });
    assert.notEqual(filled.isError, true);
    const fp = JSON.parse(filled.content[0].text);
    assert.equal(fp.step, 'username');
    assert.equal(fp.session, 'login-' + rock.id, 'the entry\'s own lane');
    assert.equal(fp.browserSession, 'login-' + rock.id);
    assert.match(fp.ownerGuide.instructions, /Pick "No" on Stay signed in/);
    assert.match(fp.note, /password page/i);
    // and nothing ever showed the password
    assert.ok(!JSON.stringify([listed, found, got, fp]).includes(DUMMY));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2.2.0 host gate: a keyword match never widens it — an entry that says "Rockwell" in whenToUse still refuses vault_fill on any page that is not its exact site', { skip: !WIN }, async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    const rock = addEntry(base(ROCKWELL), file); // site https://login.rockwellautomation.com
    let decrypted = 0;
    for (const page of ['https://support.rockwellautomation.com/app/answers/detail', 'https://rockwell-kb.example.net/login', 'https://example.com/login']) {
      const r = await callVaultTool('vault_fill', { id: rock.id }, { file, call: async (n) => (n === 'agent_browser_get_url' ? toolsOk({ url: page }) : toolsErr('unexpected')), decrypt: () => { decrypted++; return DUMMY; } });
      assert.equal(r.isError, true, page);
      const p = JSON.parse(r.content[0].text);
      assert.equal(p.error, 'host_mismatch', page);
      assert.equal(p.reason, 'host_mismatch', page);
      assert.ok(!JSON.stringify(r).includes(DUMMY));
    }
    assert.equal(decrypted, 0, 'nothing was decrypted on any refusal');
    // the entry's own exact host still passes the gate (username step reached)
    const call = async (name, args) => {
      if (name === 'agent_browser_get_url') return toolsOk({ url: 'https://login.rockwellautomation.com/' });
      if (name === 'agent_browser_eval') return toolsOk({ result: name === 'agent_browser_eval' && args.script === VERIFY_SCRIPT ? { username_filled: true, password_filled: null } : { ok: false, reason: 'no_password_field', username_only: true, username_found: true, submit_found: false, count: 0 } });
      if (name === 'agent_browser_fill') return toolsOk({ ok: true });
      return toolsErr('unexpected ' + name);
    };
    const ok = await callVaultTool('vault_fill', { id: rock.id }, { file, call, decrypt: () => { decrypted++; return DUMMY; } });
    assert.notEqual(ok.isError, true);
    assert.equal(JSON.parse(ok.content[0].text).ownerGuide.instructions, ROCKWELL.instructions);
    assert.equal(decrypted, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------- the skill / catalog */

async function loadHarnessYaml() {
  const roots = [process.env.ARYA_HARNESS_ROOT, 'C:/Tools/_arya/AryaCode'].filter(Boolean);
  for (const root of roots) {
    const direct = join(root, 'node_modules', 'yaml', 'dist', 'index.js');
    if (existsSync(direct)) return import(pathToFileURL(direct).href);
    const pnpm = join(root, 'node_modules', '.pnpm');
    if (existsSync(pnpm)) {
      for (const d of readdirSync(pnpm)) {
        if (!d.startsWith('yaml@')) continue;
        const f = join(pnpm, d, 'node_modules', 'yaml', 'dist', 'index.js');
        if (existsSync(f)) return import(pathToFileURL(f).href);
      }
    }
  }
  return null;
}
const harnessYaml = await loadHarnessYaml();

test('2.2.0 skill: SKILL.md frontmatter is valid YAML for the harness\u2019s own parser (not only the plugin\u2019s lenient reader), and says the same thing the provider hands the registry', { skip: !harnessYaml }, async () => {
  const raw = readFileSync(join(ROOT, 'skills', 'arya-desktop', 'SKILL.md'), 'utf8');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(raw);
  assert.ok(m, 'SKILL.md starts with a frontmatter block');
  const parsed = harnessYaml.parse(m[1]);
  assert.equal(parsed.name, 'arya-desktop');
  assert.equal(typeof parsed.description, 'string');
  assert.ok(parsed.description.startsWith('Drive Windows desktop apps and web pages'), parsed.description.slice(0, 60));
  assert.ok(parsed.description.includes('vault_list'), 'the description mentions the vault tools');
  assert.equal(typeof parsed.whenToUse, 'string');
  assert.ok(parsed.whenToUse.length > 10);
  // what the plugin's provider returns for the same file is identical to what yaml parsed
  const candidate = (await createSkillProvider().list({})).candidates[0];
  assert.equal(candidate.name, parsed.name);
  assert.equal(candidate.description, parsed.description);
  assert.equal(candidate.whenToUse, parsed.whenToUse);
});

test('2.2.0 skill catalog: the provider offers arya-desktop to the harness skill registry (valid name, description, invocation, rank) and its body teaches the vault-first rule', async () => {
  const provider = createSkillProvider();
  assert.equal(provider.name, 'arya-computer-use');
  const observed = await provider.list({});
  assert.equal(observed.complete, true);
  assert.equal(observed.candidates.length, 1);
  const c = observed.candidates[0];
  // the registry's own candidate rules (packages/skill/skill validateCandidate)
  assert.match(c.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.ok(c.description.length > 0);
  assert.equal(c.provider, 'arya-computer-use');
  assert.equal(c.source, 'runtime');
  assert.equal(c.rank, 350);
  assert.equal(typeof c.invocation.modelInvocable, 'boolean');
  assert.equal(c.invocation.modelInvocable, true);
  assert.equal(c.invocation.userInvocable, true);
  const def = await provider.get(c, {});
  assert.equal(def.name, 'arya-desktop');
  assert.ok(def.content.includes('vault_list') && def.content.includes('vault_get') && def.content.includes('vault_fill'));
  assert.match(def.content, /before saying you cannot access a site/i);
  assert.match(def.content, /before asking\s+the person for a login or a password/i);
  assert.match(def.content, /ownerGuide/);
  assert.ok(!def.content.includes('---'), 'the body carries no frontmatter');
});

/* --------------------------------------------------------------- the 2.2.0 UI */

test('2.2.0 vault UI: the dialog is a two-column sheet headed "For your agent" (Label, Site, Username, Password | When to use, How to sign in); cards show a keyword line and an Agent guide chip; search reads the metadata; Save is held while a limit is exceeded', () => {
  const client = readFileSync(join(ROOT, 'client.js'), 'utf8');
  // two columns and the quiet heading
  assert.ok(client.includes('width:min(720px,100%)'));
  assert.ok(client.includes('className: \'v-form-cols\''));
  assert.ok(client.includes("'data-arya-vault-col': 'login'"));
  assert.ok(client.includes("'data-arya-vault-col': 'agent'"));
  assert.ok(client.includes("tr('vaultAgentTitle')"));
  // field order: Label, Site, Username, Password, then the agent column's When to use and How to sign in
  const order = ["field('label'", "field('site'", "field('username'", "field('password'", "'data-arya-vault-col': 'agent'", "field('whenToUse'", "field('instructions'"];
  let at = -1;
  for (const piece of order) { const i = client.indexOf(piece); assert.ok(i > at, piece + ' must come after the previous field'); at = i; }
  // the instructions field is a textarea; Enter is a newline there and Ctrl+Enter saves
  assert.ok(client.includes("options.area ? ' v-textarea' : ''"));
  assert.ok(client.includes("h('textarea'"));
  assert.ok(client.includes('event.ctrlKey || event.metaKey'));
  // limits and the held Save
  assert.ok(client.includes('const VAULT_WHEN_MAX = 300, VAULT_INSTR_MAX = 4000, VAULT_INSTR_LINES_MAX = 40;'));
  assert.ok(client.includes('const saveBlocked = busy || whenOver || instrOver;'));
  assert.ok(client.includes('disabled: saveBlocked'));
  assert.ok(client.includes("tr('vaultInstrCharsOver')"));
  assert.ok(client.includes("tr('vaultInstrLinesOver')"));
  assert.ok(client.includes("tr('vaultWhenToUseOver')"));
  // a save failure keeps the dialog open and says so inside it
  assert.ok(client.includes("'data-arya-vault-dialog-error': 'true'"));
  assert.ok(client.includes("tr('vaultSaveFailed')"));
  assert.ok(client.includes("tr('vaultGuideHasPassword')"));
  // the card: muted keyword line under the host, Agent guide chip beside the username, and the instructions panel the chip opens
  assert.ok(client.includes("'data-arya-vault-when': 'true'"));
  assert.ok(client.includes("'data-arya-vault-guide-chip': 'true'"));
  assert.ok(client.includes("'data-arya-vault-guide': 'true'"));
  assert.ok(client.includes("'aria-expanded': guideOpen ? 'true' : 'false'"));
  assert.ok(client.includes('.v-card-when{'));
  assert.ok(client.includes('.v-chip{'));
  // edit fills both fields from the saved entry; submit sends both (blank clears)
  assert.ok(client.includes("setWhenToUse(entry.whenToUse || entry.notes || ''); setInstructions(entry.instructions || '');"));
  assert.ok(client.includes('whenToUse: whenClean, instructions: instrClean'));
  // the new strings exist in both dictionaries
  for (const key of ['vaultAgentTitle', 'vaultAgentSub', 'vaultWhenToUse', 'vaultWhenToUseHint', 'vaultWhenToUsePh', 'vaultWhenToUseOver', 'vaultWhenToUseLeft', 'vaultInstructions', 'vaultInstructionsHint', 'vaultInstructionsPh', 'vaultInstrCount', 'vaultInstrCharsOver', 'vaultInstrLinesOver', 'vaultGuideChip', 'vaultGuideChipTitle', 'vaultGuideHead', 'vaultSaveFailed', 'vaultGuideHasPassword']) {
    assert.equal(client.split(key + ':').length - 1, 2, key + ' must be in en and zh');
  }
  assert.ok(client.includes("vaultSearchPlaceholder: 'Search by name, site, or keyword'"));
});
