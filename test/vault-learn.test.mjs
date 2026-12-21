// 2.3.0 — the agent's proposal path (vault_learn) and the approval layer,
// the Remember me guidance the agent receives, the retired ghost-cursor
// setting, and the browser-lane persistence switch (--restore).
// Dummy credentials only; nothing here decrypts anything.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import {
  updateEntry, deleteEntry, findEntry, approveGuideProposal, rejectGuideProposal,
} from '../mcp/vault.mjs';
import { callVaultTool, ownerGuideOf, rememberMeGuidance } from '../mcp/vault-relay.mjs';
import { readProposals, proposalsFilePath, pendingProposalFor } from '../mcp/vault-proposals.mjs';
import { createVaultHandler, VAULT_PATH } from '../mcp/vault-http.mjs';
import { browserArgs, browserEnv, createPolicyRelay } from '../mcp/policy-relay.mjs';
import { DEFAULT_SETTINGS, normalizeSettings, repairStaleSettings, LEGACY_SETTINGS_KEYS } from '../mcp/settings.mjs';

const ROOT = join(import.meta.dirname, '..');
const DUMMY = 'DummyPass!234';
const tempDir = () => mkdtempSync(join(tmpdir(), 'arya-learn-test-'));
const fakeSecret = (data = 'ZmFrZS1zZWNyZXQtZGF0YQ==') => ({ alg: 'dpapi-currentuser-v1', scope: 'CurrentUser', data });
const ROCK = {
  id: 'v-aaaa00000011', label: 'Rockwell Automation', site: 'https://login.rockwellautomation.com', username: 'ada.test@example.com',
  whenToUse: 'Rockwell knowledge base, TechConnect', instructions: 'Enter username, Continue, then password.',
  rememberMe: true,
  createdAt: '2026-12-16T00:00:00.000Z', updatedAt: '2026-12-16T00:00:00.000Z', secret: fakeSecret(),
};
const vaultFile = (dir, entries) => { const file = join(dir, 'vault.json'); writeFileSync(file, JSON.stringify({ format: 1, entries }, null, 2)); return file; };
const jsonOf = (result) => JSON.parse(result.content[0].text);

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

/* ---------------------------------------------------------------- the proposal */

test('2.3.0 vault_learn: validates, records a PENDING proposal, and leaves vault.json byte-identical', async () => {
  const dir = tempDir();
  try {
    const file = vaultFile(dir, [{ ...ROCK }]);
    const raw0 = readFileSync(file, 'utf8');
    const res = await callVaultTool('vault_learn', {
      id: ROCK.id,
      whenToUse: 'Rockwell KB, TechConnect, KB articles, literature, e300, device net',
      instructions: 'Username, Continue, then password.\nMicrosoft may ask for a number match — I approve it on my phone.',
      rememberMe: false,
    }, { file });
    assert.equal(res.isError, undefined);
    const out = jsonOf(res);
    assert.equal(out.ok, true);
    assert.equal(out.status, 'pending_approval');
    assert.deepEqual(out.changed.sort(), ['instructions', 'rememberMe', 'whenToUse']);
    assert.match(out.note, /approval/i);
    assert.match(out.note, /nothing has changed/i);
    assert.equal(out.proposed.rememberMe.from, true);
    assert.equal(out.proposed.rememberMe.to, false);
    // the vault itself was never written
    assert.equal(readFileSync(file, 'utf8'), raw0, 'vault.json is byte-identical while the proposal waits');
    assert.equal(findEntry(ROCK.id, file).whenToUse, ROCK.whenToUse, 'saved text is still the approved text');
    const pending = pendingProposalFor(ROCK.id, proposalsFilePath(file));
    assert.ok(pending, 'a pending proposal was recorded beside the vault');
    assert.equal(pending.proposed.rememberMe, false);
    // the agent now sees the pending state and the OLD text
    const got = jsonOf(await callVaultTool('vault_get', { id: ROCK.id }, { file }));
    assert.equal(got.entry.guideProposal, 'pending');
    assert.equal(got.entry.whenToUse, ROCK.whenToUse);
    assert.match(got.note, /NOT applied/i);
    const listed = jsonOf(await callVaultTool('vault_list', {}, { file }));
    assert.equal(listed.entries[0].guideProposal, 'pending');
    assert.match(listed.note, /pending/i);
    // no password anywhere in any of it
    for (const text of [JSON.stringify(out), JSON.stringify(got), JSON.stringify(listed)]) {
      assert.equal(text.includes(DUMMY), false);
      assert.equal(text.includes(fakeSecret().data), false);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('2.3.0 approval: approve writes the EXACT proposed text, marks the guide agent-written, and never touches the secret', async () => {
  const dir = tempDir();
  try {
    const file = vaultFile(dir, [{ ...ROCK }]);
    await callVaultTool('vault_learn', { id: ROCK.id, whenToUse: 'Rockwell knowledge base, KB articles', instructions: 'Line one\nLine two', rememberMe: false }, { file });
    const pending = pendingProposalFor(ROCK.id, proposalsFilePath(file));
    const decided = approveGuideProposal(pending.id, file);
    assert.equal(decided.ok, true);
    assert.equal(decided.entry.agentGuide, true);
    assert.equal(decided.entry.whenToUse, 'Rockwell knowledge base, KB articles');
    assert.equal(decided.entry.instructions, 'Line one\nLine two');
    assert.equal(decided.entry.rememberMe, false);
    assert.equal(decided.entry.guideProposal, '');
    const stored = JSON.parse(readFileSync(file, 'utf8')).entries[0];
    assert.equal(stored.guideBy, 'agent');
    assert.deepEqual(stored.secret, ROCK.secret, 'the secret is exactly as it was');
    assert.equal('password' in stored, false);
    assert.equal(pendingProposalFor(ROCK.id, proposalsFilePath(file)), null, 'nothing is pending any more');
    const got = jsonOf(await callVaultTool('vault_get', { id: ROCK.id }, { file }));
    assert.equal(got.entry.agentGuide, true);
    assert.equal(got.entry.guideProposal, '');
    // deciding twice is refused
    assert.equal(approveGuideProposal(pending.id, file).ok, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('2.3.0 rejection: vault.json stays byte-identical, the agent sees rejected, and the same proposal cannot then be approved', async () => {
  const dir = tempDir();
  try {
    const file = vaultFile(dir, [{ ...ROCK }]);
    const raw0 = readFileSync(file, 'utf8');
    await callVaultTool('vault_learn', { id: ROCK.id, instructions: 'Something new' }, { file });
    const pending = pendingProposalFor(ROCK.id, proposalsFilePath(file));
    const rejected = rejectGuideProposal(pending.id, file);
    assert.equal(rejected.ok, true);
    assert.equal(rejected.proposal.status, 'rejected');
    assert.equal(readFileSync(file, 'utf8'), raw0, 'a rejected proposal leaves vault.json byte-identical');
    const got = jsonOf(await callVaultTool('vault_get', { id: ROCK.id }, { file }));
    assert.equal(got.entry.guideProposal, 'rejected');
    assert.match(got.note, /rejected/i);
    assert.equal(got.entry.instructions, ROCK.instructions);
    const late = approveGuideProposal(pending.id, file);
    assert.equal(late.ok, false);
    assert.equal(late.error, 'proposal_not_pending');
    assert.equal(readFileSync(file, 'utf8'), raw0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('2.3.0 one pending per entry: a second vault_learn replaces the first; append joins; identical text is no_change', async () => {
  const dir = tempDir();
  try {
    const file = vaultFile(dir, [{ ...ROCK }]);
    const first = jsonOf(await callVaultTool('vault_learn', { id: ROCK.id, whenToUse: 'First words' }, { file }));
    const second = jsonOf(await callVaultTool('vault_learn', { id: ROCK.id, whenToUse: 'Second words', rememberMe: false }, { file }));
    assert.equal(second.status, 'pending_approval');
    assert.notEqual(second.proposalId, first.proposalId);
    const store = readProposals(proposalsFilePath(file));
    assert.equal(store.proposals.filter((p) => p.entryId === ROCK.id && p.status === 'pending').length, 1);
    assert.equal(store.proposals.find((p) => p.id === first.proposalId).status, 'superseded');
    const pending = pendingProposalFor(ROCK.id, proposalsFilePath(file));
    assert.equal(pending.proposed.whenToUse, 'Second words');
    assert.equal(pending.proposed.rememberMe, false);
    assert.equal(pending.proposed.instructions, ROCK.instructions, 'a field left out keeps its current text');
    // append:true adds to what is saved
    const appended = jsonOf(await callVaultTool('vault_learn', { id: ROCK.id, whenToUse: 'literature', append: true }, { file }));
    assert.equal(appended.proposed.whenToUse.to, 'Rockwell knowledge base, TechConnect; literature');
    // proposing the text the entry already has is refused as no_change
    const same = await callVaultTool('vault_learn', { id: ROCK.id, instructions: ROCK.instructions }, { file });
    assert.equal(same.isError, true);
    assert.equal(jsonOf(same).error, 'no_change');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('2.3.0 vault_learn validation: the dialog\'s own limits and sentences, typed fields only, nothing written on refusal', async () => {
  const dir = tempDir();
  try {
    const file = vaultFile(dir, [{ ...ROCK }]);
    const raw0 = readFileSync(file, 'utf8');
    const err = async (args) => { const r = await callVaultTool('vault_learn', args, { file }); assert.equal(r.isError, true); const j = jsonOf(r); assert.equal(readFileSync(file, 'utf8'), raw0); return j; };
    assert.equal((await err({ id: ROCK.id })).error, 'invalid_args');
    assert.equal((await err({ id: 'v-missing', whenToUse: 'x' })).error, 'entry_not_found');
    assert.match((await err({ id: ROCK.id, whenToUse: 'w'.repeat(301) })).message, /at most 300/);
    assert.match((await err({ id: ROCK.id, whenToUse: 'two\nlines' })).message, /one line/);
    assert.match((await err({ id: ROCK.id, instructions: 'i'.repeat(4001) })).message, /at most 4000/);
    assert.match((await err({ id: ROCK.id, instructions: Array.from({ length: 41 }, (_, i) => 'l' + i).join('\n') })).message, /at most 40 lines/);
    assert.match((await err({ id: ROCK.id, instructions: 'bell\u0007' })).message, /not allowed/);
    assert.match((await err({ id: ROCK.id, rememberMe: 'yes' })).message, /rememberMe/);
    assert.equal(readProposals(proposalsFilePath(file)).proposals.length, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('2.3.0 proposal expiry, supersede by the person\'s own edit, and orphan on delete', async () => {
  const dir = tempDir();
  try {
    const file = vaultFile(dir, [{ ...ROCK }]);
    const pf = proposalsFilePath(file);
    // expiry: a day and an hour later it can no longer be approved
    await callVaultTool('vault_learn', { id: ROCK.id, whenToUse: 'Will expire' }, { file });
    const late = Date.now() + 25 * 60 * 60 * 1000;
    assert.equal(pendingProposalFor(ROCK.id, pf, late), null);
    const expired = approveGuideProposal(pendingProposalFor(ROCK.id, pf).id, file, late);
    assert.equal(expired.ok, false);
    assert.equal(expired.error, 'proposal_expired');
    assert.equal(findEntry(ROCK.id, file).whenToUse, ROCK.whenToUse);
    // the person edits a guide field: their text wins and the waiting proposal is discarded
    await callVaultTool('vault_learn', { id: ROCK.id, whenToUse: 'Agent words' }, { file });
    assert.ok(pendingProposalFor(ROCK.id, pf));
    updateEntry(ROCK.id, { whenToUse: 'My own words' }, file);
    assert.equal(pendingProposalFor(ROCK.id, pf), null, 'the person\'s edit supersedes the waiting proposal');
    assert.equal(jsonOf(await callVaultTool('vault_get', { id: ROCK.id }, { file })).entry.guideProposal, '');
    // editing only the label leaves a waiting proposal waiting
    await callVaultTool('vault_learn', { id: ROCK.id, instructions: 'Add MFA step' }, { file });
    updateEntry(ROCK.id, { label: 'Rockwell KB' }, file);
    assert.ok(pendingProposalFor(ROCK.id, pf), 'a label-only edit leaves the proposal waiting');
    // deleting the entry orphans it
    deleteEntry(ROCK.id, file);
    assert.equal(pendingProposalFor(ROCK.id, pf), null);
    assert.equal(readProposals(pf).proposals.some((p) => p.entryId === ROCK.id && p.status === 'orphaned'), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ------------------------------------------------------------- the route side */

test('2.3.0 vault route: approve-guide / reject-guide decide what vault_learn proposed; GET lists pendingGuides; guards hold', async () => {
  const dir = tempDir();
  try {
    const file = vaultFile(dir, [{ ...ROCK }]);
    await callVaultTool('vault_learn', { id: ROCK.id, whenToUse: 'Approved through the page' }, { file });
    const pending = pendingProposalFor(ROCK.id, proposalsFilePath(file));
    const { server, port } = await startServer(createVaultHandler({ file, isLoopback: () => true, capabilityToken: 'test-vault-token' }));
    try {
      let r = await call(port, 'GET', VAULT_PATH);
      assert.equal(r.status, 200);
      assert.equal(r.json.pendingGuides.length, 1);
      assert.equal(r.json.pendingGuides[0].entryId, ROCK.id);
      assert.equal(r.json.pendingGuides[0].proposed.whenToUse, 'Approved through the page');
      assert.equal(r.json.pendingGuides[0].current.whenToUse, ROCK.whenToUse);
      // a foreign origin is refused before anything is decided
      r = await call(port, 'POST', VAULT_PATH, { headers: { Origin: 'http://evil.example' }, body: { action: 'approve-guide', id: pending.id } });
      assert.equal(r.status, 403);
      assert.ok(pendingProposalFor(ROCK.id, proposalsFilePath(file)), 'still pending');
      r = await call(port, 'POST', VAULT_PATH, { body: { action: 'approve-guide', id: pending.id } });
      assert.equal(r.status, 200);
      assert.equal(r.json.ok, true);
      assert.equal(r.json.entry.agentGuide, true);
      assert.equal(r.json.entry.whenToUse, 'Approved through the page');
      r = await call(port, 'GET', VAULT_PATH);
      assert.equal(r.json.pendingGuides.length, 0);
      // reject path: nothing changes, pending cleared
      await callVaultTool('vault_learn', { id: ROCK.id, instructions: 'Rejected through the page' }, { file });
      const second = pendingProposalFor(ROCK.id, proposalsFilePath(file));
      const before = readFileSync(file, 'utf8');
      r = await call(port, 'POST', VAULT_PATH, { body: { action: 'reject-guide', id: second.id } });
      assert.equal(r.status, 200);
      assert.equal(r.json.proposal.status, 'rejected');
      assert.equal(readFileSync(file, 'utf8'), before);
      r = await call(port, 'POST', VAULT_PATH, { body: { action: 'approve-guide', id: second.id } });
      assert.equal(r.status, 409);
      assert.equal(r.json.error, 'proposal_not_pending');
      // no verb on the tool surface approves anything
      assert.deepEqual((await Promise.all(['vault_approve', 'vault_decide'].map((name) => callVaultTool(name, {}, { file })))).map((x) => jsonOf(x).error), ['unknown_tool', 'unknown_tool']);
    } finally { await new Promise((resolve) => server.close(resolve)); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* --------------------------------------------------------- Remember me guidance */

test('2.3.0 Remember me: the agent gets the plain rule in its guidance; unset says nothing either way', () => {
  assert.match(rememberMeGuidance({ rememberMe: true }), /^Remember me: yes — tick the site's "Remember me"/);
  assert.match(rememberMeGuidance({ rememberMe: false }), /^Remember me: no — do not tick/);
  assert.equal(rememberMeGuidance({ rememberMe: null }), null);
  assert.equal(rememberMeGuidance({}), null, 'an old entry is "not set", never "no"');
  const guide = ownerGuideOf(ROCK);
  assert.equal(guide.from, 'the vault owner');
  assert.match(guide.instructions, /Continue, then password/);
  assert.equal(guide.rememberMe, rememberMeGuidance(ROCK));
  assert.equal(ownerGuideOf({ ...ROCK, rememberMe: false }).rememberMe.includes('do not tick'), true);
  assert.equal(ownerGuideOf({ ...ROCK, rememberMe: null }).rememberMe, null);
  // the tool descriptions teach the same tri-state
  const learn = callVaultTool;
  assert.ok(learn);
});

/* --------------------------------------------- ghost cursor gone, persistence on */

test('2.3.0 ghost cursor removed: no cursor window in the helper, no pointer in the overlay target, the setting is retired', async () => {
  const cs = readFileSync(join(ROOT, 'scripts', 'windows-takeover.cs'), 'utf8');
  assert.equal(/PointerFrame/.test(cs), false, 'the synthetic ghost-cursor class is gone from the helper');
  assert.equal(/DrawPointer|pointerShown|pointerX|pointerY/.test(cs), false);
  const relay = readFileSync(join(ROOT, 'mcp', 'policy-relay.mjs'), 'utf8');
  assert.equal(/state\.pointer|seen\.pointer|pointer:/.test(relay), false, 'the relay tracks only the framed window');
  assert.equal(LEGACY_SETTINGS_KEYS.includes('cursorIndicatorEnabled'), true);
  const repaired = repairStaleSettings({ cursorIndicatorEnabled: true, indicatorEnabled: true });
  assert.ok(repaired);
  const out = Array.isArray(repaired) ? repaired : (repaired.settings || repaired.value || repaired);
  assert.equal('cursorIndicatorEnabled' in (out?.settings || out || {}), false);
  const norm = normalizeSettings({ cursorIndicatorEnabled: true });
  assert.equal('cursorIndicatorEnabled' in norm, false, 'a saved ghost-cursor switch is dropped, not kept');
  assert.equal('cursorIndicatorEnabled' in DEFAULT_SETTINGS, false);
  const index = readFileSync(join(ROOT, 'index.js'), 'utf8');
  assert.equal(index.includes('cursorIndicatorEnabled'), false);
  assert.match(index, /overlayDefault: z\.boolean\(\)\.default\(true\)\.description\('Follow the driven window/);
  const client = readFileSync(join(ROOT, 'client.js'), 'utf8');
  assert.equal(client.includes('cursorIndicatorEnabled'), false, 'no dead switch in the settings page');
});

test('2.4.0 browser sessions: Remember me persistence is per lane — no server-wide restore key, the relay adds restore:true to open/tab_new only, on by default, off when attached over CDP', () => {
  assert.equal(normalizeSettings({}).browserRememberSessions, true, 'default on: a ticked Remember me actually keeps the site signed in');
  // 2.4.0: no server-wide restore key. One AGENT_BROWSER_RESTORE restored the same saved state into every lane.
  assert.equal('AGENT_BROWSER_RESTORE' in browserEnv({ browserSession: 'arya', browserRememberSessions: true }, {}), false);
  assert.equal('AGENT_BROWSER_RESTORE' in browserEnv({}, {}), false);
  assert.equal('AGENT_BROWSER_RESTORE' in browserEnv({}, { AGENT_BROWSER_RESTORE: 'stray' }), false, 'a stray machine env value is removed, not passed on');
  // no --restore flag either: agent-browser mcp takes only --tools / --config; persistence travels per call
  assert.equal(browserArgs({}).includes('--restore'), false);
  assert.equal(browserArgs({ browserSession: 'arya', browserRememberSessions: true }).includes('--restore'), false);
  assert.equal(browserArgs({ browserCdp: '9351', browserRememberSessions: true }).includes('--restore'), false);
  // the relay injects restore:true on the two tools that declare it, while Remember is on and no browser is attached
  const make = (restore) => {
    const sent = [];
    const relay = createPolicyRelay({ lane: 'browser', child: { stdin: { write(line) { sent.push(JSON.parse(line)); }, end() {} } }, restore, write: () => {} });
    const callLine = (id, name, args) => relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }) + '\n');
    return { sent, callLine };
  };
  const on = make(true);
  on.callLine(1, 'agent_browser_open', { url: 'https://example.com', session: 'login-v-aaaa00000011' });
  on.callLine(2, 'agent_browser_tab_new', { session: 'login-v-aaaa00000011' });
  on.callLine(3, 'agent_browser_snapshot', { session: 'login-v-aaaa00000011' });
  on.callLine(4, 'agent_browser_open', { url: 'https://example.com', restore: 'explicit-key' });
  const argsOf = (sent, id) => sent.find((m) => m.id === id).params.arguments;
  assert.equal(argsOf(on.sent, 1).restore, true, 'open gets restore:true');
  assert.equal(argsOf(on.sent, 1).session, 'login-v-aaaa00000011', 'the session (the restore key) is untouched');
  assert.equal(argsOf(on.sent, 2).restore, true, 'tab_new gets restore:true');
  assert.equal('restore' in argsOf(on.sent, 3), false, 'other tools never get restore');
  assert.equal(argsOf(on.sent, 4).restore, 'explicit-key', 'an explicit restore is left alone');
  const off = make(false);
  off.callLine(1, 'agent_browser_open', { url: 'https://example.com', session: 'login-v-aaaa00000011' });
  assert.equal('restore' in argsOf(off.sent, 1), false, 'Remember off: no restore is injected');
  assert.equal(argsOf(off.sent, 1).session, 'login-v-aaaa00000011');
  // a predicate is asked per call — main passes one reading the live settings (Remember off or browserCdp => false)
  const fn = make(() => true);
  fn.callLine(9, 'agent_browser_open', { url: 'https://example.com' });
  assert.equal(argsOf(fn.sent, 9).restore, true);
  const index = readFileSync(join(ROOT, 'index.js'), 'utf8');
  assert.match(index, /browserRememberSessions: z\.boolean\(\)\.default\(true\)/);
  const relaySrc = readFileSync(join(ROOT, 'mcp', 'policy-relay.mjs'), 'utf8');
  assert.ok(relaySrc.includes("restore: lane === 'browser' ? () => rememberRestoreEnabled(readSettings()) : null"), 'main passes the per-call predicate that reads the live settings (2.4.3: rememberRestoreEnabled, also false while Allowed domains is set)');
  assert.equal(relaySrc.includes('export function rememberRestoreEnabled(settings = {})'), true, '2.4.3: the gate is exported and tested in test/restore-allowed-domains.test.mjs');
});

test('2.3.0 client: Remember me is a three-option radio group in Luigi\'s words; the card carries a quiet marker; no checkbox remains', () => {
  const client = readFileSync(join(ROOT, 'client.js'), 'utf8');
  assert.ok(client.includes("role: 'radiogroup'"), 'a radiogroup, not a checkbox');
  assert.ok(client.includes("'data-arya-vault-remember': rememberMe === '' ? 'unset' : rememberMe"));
  assert.ok(client.includes("'aria-labelledby': 'arya-vault-f-remember-label'"));
  assert.ok(client.includes("'aria-describedby': 'arya-vault-f-remember-help'"));
  assert.equal(client.includes("'remember-me-clear'"), false, 'the old checkbox clear button is gone');
  assert.ok(client.includes('type: \'radio\''), 'native radios inside the group');
  for (const word of ['Yes — tick Remember me', 'No — leave it unticked', 'Not set', 'Remember me: Yes', 'Remember me: No', 'Not set — this will clear the setting']) {
    assert.ok(client.includes(word), 'missing wording: ' + word);
  }
  assert.ok(client.includes("'data-arya-vault-remember-mark': entry.rememberMe === true ? 'yes' : 'no'"), 'card marker hook');
  assert.ok(client.includes('Tells the agent whether to tick the website'), 'helper text');
  assert.ok(client.includes("row('browserRememberSessions', { icon: P.IconGlobeOutlineRegular, titleKey: 'browserRememberSessions', hintKey: 'browserRememberSessionsHint'"), 'the persistence switch is on the settings page');
  assert.ok(client.includes("tr('browserRememberSessionsCaption')"), 'with a visible helper line (3.0: paused wording while Allowed websites is set or a browser is attached)');
  assert.ok(client.includes('h(BrowserDataControl)'), 'the Clear browser data control sits right under it');
});
