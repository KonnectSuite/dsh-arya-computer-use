// Password vault tests: store + DPAPI, site matching, vault_fill behaviour, and
// the lane relay's MCP handling. Dummy credentials only. Run with `npm test`
// (node --test test/*.test.mjs). DPAPI cases run on Windows only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import {
  protectSecret, unprotectSecret, parseSiteSpec, checkSiteMatch,
  addEntry, updateEntry, deleteEntry, listEntries, findEntry,
} from '../mcp/vault.mjs';
import {
  VAULT_TOOLS, VAULT_TOOL_NAMES, SELECTOR_USERNAME, SELECTOR_PASSWORD, SELECTOR_SUBMIT,
  LOCATE_SCRIPT, VERIFY_SCRIPT, childResponse, fillWithVault, callVaultTool,
} from '../mcp/vault-relay.mjs';
import { createLaneRelay } from '../mcp/browser-launcher.mjs';

const WIN = process.platform === 'win32';
const DUMMY = 'DummyPass!234';
const tempDir = () => mkdtempSync(join(tmpdir(), 'arya-vault-test-'));
const fakeEntry = (site = 'example.com') => ({
  id: 'v-test', label: 'Test site', site, username: 'ada.test@example.com', notes: '',
  secret: { alg: 'dpapi-currentuser-v1', scope: 'CurrentUser', data: 'fake' },
});
const toolsOk = (data) => ({ content: [{ type: 'text', text: JSON.stringify({ success: true, data }) }], structuredContent: { exitCode: 0, response: { success: true, data, error: null }, stderr: '' } });
const toolsErr = (error) => ({ isError: true, content: [{ type: 'text', text: String(error) }], structuredContent: { exitCode: 1, response: { success: false, data: null, error: String(error) }, stderr: '' } });

/* ------------------------------------------------------------- DPAPI + store */

test('DPAPI round-trip: protect then unprotect returns the same text; ciphertext is not the plaintext', { skip: !WIN }, () => {
  const enc = protectSecret(DUMMY);
  assert.equal(enc.alg, 'dpapi-currentuser-v1');
  assert.equal(enc.scope, 'CurrentUser');
  assert.notEqual(enc.data, DUMMY);
  assert.ok(!enc.data.includes(DUMMY));
  assert.equal(unprotectSecret(enc), DUMMY);
  // DPAPI adds per-call entropy: the same password never yields the same blob twice.
  assert.notEqual(protectSecret(DUMMY).data, enc.data);
});

test('vault store round-trip: list adds, add/edit/delete; the file never holds the plaintext password', { skip: !WIN }, () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    const added = addEntry({ label: 'Example', site: 'example.com', username: 'ada.test@example.com', password: DUMMY }, file);
    assert.match(added.id, /^v-[0-9a-f]{12}$/);
    assert.deepEqual(Object.keys(added).sort(), ['createdAt', 'id', 'label', 'notes', 'site', 'updatedAt', 'username']);
    assert.ok(!JSON.stringify(added).includes(DUMMY));

    const raw = readFileSync(file, 'utf8');
    assert.ok(!raw.includes(DUMMY), 'plaintext password must not be on disk');
    assert.ok(!raw.includes('"password"'));
    assert.ok(raw.includes('dpapi-currentuser-v1'));
    const stored = JSON.parse(raw);
    assert.equal(stored.format, 1);
    assert.equal(stored.entries.length, 1);
    assert.notEqual(stored.entries[0].secret.data, DUMMY);

    const listed = listEntries(file);
    assert.equal(listed.length, 1);
    assert.ok(!JSON.stringify(listed).includes('secret'));
    assert.ok(!JSON.stringify(listed).includes(DUMMY));

    const found = findEntry(added.id, file);
    assert.equal(unprotectSecret(found.secret), DUMMY);

    // Edit without a password keeps the current secret.
    const renamed = updateEntry(added.id, { label: 'Renamed', username: 'other@example.com' }, file);
    assert.equal(renamed.label, 'Renamed');
    assert.equal(renamed.username, 'other@example.com');
    assert.equal(unprotectSecret(findEntry(added.id, file).secret), DUMMY);

    // Edit with a new password replaces the secret and the old plaintext is nowhere.
    updateEntry(added.id, { password: 'Second!Pass9' }, file);
    assert.equal(unprotectSecret(findEntry(added.id, file).secret), 'Second!Pass9');
    assert.ok(!readFileSync(file, 'utf8').includes(DUMMY));
    assert.ok(!readFileSync(file, 'utf8').includes('Second!Pass9'));

    // A missing or empty password on update keeps the secret; adding with no password is refused.
    updateEntry(added.id, { password: '' }, file);
    assert.equal(unprotectSecret(findEntry(added.id, file).secret), 'Second!Pass9');
    assert.throws(() => addEntry({ site: 'example.com', username: 'x', password: '' }, file), /password is required/);
    assert.throws(() => addEntry({ site: 'not a host', username: 'x', password: 'y' }, file), /site must be/);

    assert.equal(deleteEntry(added.id, file), true);
    assert.equal(listEntries(file).length, 0);
    assert.equal(deleteEntry(added.id, file), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------- site matching */

test('site matching: exact host only, wildcard subdomains, optional scheme/port/path pins', () => {
  const ok = (site, url) => checkSiteMatch(site, url).ok === true;
  // exact host
  assert.ok(ok('example.com', 'https://example.com/login'));
  assert.ok(ok('example.com', 'https://EXAMPLE.COM./login'));
  assert.ok(ok('example.com', 'http://example.com/sign-in'));
  // look-alikes and siblings are refused
  assert.equal(ok('example.com', 'https://example.com.evil.test/login'), false);
  assert.equal(ok('example.com', 'https://evil-example.com/login'), false);
  assert.equal(ok('example.com', 'https://example.com.evil.test/'), false);
  assert.equal(ok('example.com', 'https://www.example.com/login'), false);
  // wildcard: subdomains only, never the apex, never a look-alike
  assert.ok(ok('*.example.com', 'https://app.example.com/login'));
  assert.ok(ok('*.example.com', 'https://a.b.example.com/login'));
  assert.equal(ok('*.example.com', 'https://example.com/login'), false);
  assert.equal(ok('*.example.com', 'https://app.example.com.evil.test/'), false);
  // scheme pin (entry with https refuses http downgrade)
  assert.ok(ok('https://example.com', 'https://example.com/login'));
  assert.equal(ok('https://example.com', 'http://example.com/login'), false);
  // port pin
  assert.ok(ok('example.com:8443', 'https://example.com:8443/login'));
  assert.equal(ok('example.com:8443', 'https://example.com/login'), false);
  assert.ok(ok('https://example.com:443', 'https://example.com/login'));
  // path prefix pin
  assert.ok(ok('https://example.com/login', 'https://example.com/login'));
  assert.ok(ok('https://example.com/login', 'https://example.com/login/step2'));
  assert.equal(ok('https://example.com/login', 'https://example.com/loginx'), false);
  assert.equal(ok('https://example.com/login', 'https://example.com/account'), false);
  // non-web pages are refused
  assert.equal(ok('example.com', 'about:blank'), false);
  assert.equal(ok('example.com', 'file:///C:/x.html'), false);
  assert.equal(ok('example.com', 'javascript:alert(1)'), false);
  assert.equal(ok('example.com', 'not a url'), false);
});

test('site patterns: malformed or over-broad entries are refused at save time', () => {
  assert.deepEqual(parseSiteSpec('example.com'), { raw: 'example.com', scheme: null, host: 'example.com', wildcard: false, port: '', path: '' });
  assert.equal(parseSiteSpec('*.com'), null);
  assert.equal(parseSiteSpec('*.1.2.3.4'), null);
  assert.equal(parseSiteSpec('ftp://example.com'), null);
  assert.equal(parseSiteSpec('user@example.com'), null);
  assert.equal(parseSiteSpec('exa mple.com'), null);
  assert.equal(parseSiteSpec(''), null);
  assert.equal(parseSiteSpec('https://'), null);
  assert.ok(parseSiteSpec('https://app.example.com:8443/login'));
});

/* -------------------------------------------------------- fillWithVault (unit) */

function fakeBrowser({ url, locate, verify = { username_filled: true, password_filled: true }, failFill, submitFound = true } = {}) {
  const calls = [];
  const call = async (name, args) => {
    calls.push({ name, args });
    if (name === 'agent_browser_get_url') return toolsOk({ url });
    if (name === 'agent_browser_eval') {
      if (args.script === LOCATE_SCRIPT) return toolsOk({ result: locate ?? { ok: true, username_found: true, password_found: true, submit_found: submitFound, form_found: true } });
      if (args.script === VERIFY_SCRIPT) return toolsOk({ result: verify });
    }
    if (name === 'agent_browser_fill') {
      if (failFill) {
        const message = failFill(args);
        if (message) return toolsErr(message);
      }
      return toolsOk({ ok: true });
    }
    if (name === 'agent_browser_click' || name === 'agent_browser_press') return toolsOk({ ok: true });
    return toolsErr('unexpected tool ' + name);
  };
  return { call, calls };
}

test('fillWithVault: a look-alike page is refused before any decrypt or fill', async () => {
  const { call, calls } = fakeBrowser({ url: 'https://example.com.evil.test/login' });
  let decrypted = 0;
  const result = await fillWithVault({ entry: fakeEntry('example.com'), call, decrypt: () => { decrypted += 1; return DUMMY; } });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'host_mismatch');
  assert.equal(result.reason, 'host_mismatch');
  assert.equal(decrypted, 0, 'the secret must not even be decrypted on a mismatch');
  assert.ok(!calls.some((c) => c.name === 'agent_browser_fill'));
  assert.ok(!JSON.stringify(result).includes(DUMMY));
  assert.equal(result.entry.site, 'example.com');
});

test('fillWithVault: fills username then password on a matching page and returns only booleans', async () => {
  const { call, calls } = fakeBrowser({ url: 'https://example.com/login' });
  const result = await fillWithVault({ entry: fakeEntry('example.com'), call, decrypt: () => DUMMY, submit: false });
  assert.equal(result.ok, true);
  assert.deepEqual(result.filled, { username: true, password: true });
  assert.deepEqual(result.verified, { username: true, password: true });
  assert.equal(result.submitted, false);
  assert.equal(result.entry.username, 'ada.test@example.com');
  const fills = calls.filter((c) => c.name === 'agent_browser_fill');
  assert.equal(fills.length, 2);
  assert.deepEqual(fills[0], { name: 'agent_browser_fill', args: { selector: SELECTOR_USERNAME, text: 'ada.test@example.com' } });
  assert.deepEqual(fills[1], { name: 'agent_browser_fill', args: { selector: SELECTOR_PASSWORD, text: DUMMY } });
  assert.ok(!calls.some((c) => c.name === 'agent_browser_click' || c.name === 'agent_browser_press'));
  // The result object handed to the model must not contain the password anywhere.
  assert.ok(!JSON.stringify(result).includes(DUMMY));
});

test('fillWithVault: submit:true clicks the submit control, or presses Enter when there is none', async () => {
  const withButton = fakeBrowser({ url: 'https://example.com/login', submitFound: true });
  const r1 = await fillWithVault({ entry: fakeEntry(), call: withButton.call, decrypt: () => DUMMY, submit: true });
  assert.equal(r1.ok, true);
  assert.equal(r1.submitted, true);
  assert.equal(r1.submitted_with, 'submit_button');
  assert.deepEqual(withButton.calls.at(-1), { name: 'agent_browser_click', args: { selector: SELECTOR_SUBMIT } });
  assert.ok(!JSON.stringify(r1).includes(DUMMY));

  const noButton = fakeBrowser({ url: 'https://example.com/login', submitFound: false });
  const r2 = await fillWithVault({ entry: fakeEntry(), call: noButton.call, decrypt: () => DUMMY, submit: true });
  assert.equal(r2.ok, true);
  assert.equal(r2.submitted_with, 'enter_key');
  assert.deepEqual(noButton.calls.at(-1), { name: 'agent_browser_press', args: { key: 'Enter' } });
});

test('fillWithVault: no password field means no decrypt and no fill; a page error is reported without the secret', async () => {
  const none = fakeBrowser({ url: 'https://example.com/', locate: { ok: false, reason: 'no_password_field', count: 0 } });
  let decrypted = 0;
  const r0 = await fillWithVault({ entry: fakeEntry(), call: none.call, decrypt: () => { decrypted += 1; return DUMMY; } });
  assert.equal(r0.ok, false);
  assert.equal(r0.error, 'no_password_field');
  assert.equal(decrypted, 0);
  assert.ok(!none.calls.some((c) => c.name === 'agent_browser_fill'));

  // A lane error that echoes the typed text must come back scrubbed.
  const broken = fakeBrowser({ url: 'https://example.com/login', failFill: (args) => (args.selector === SELECTOR_PASSWORD ? `fill failed for value ${args.text} on ${args.selector}` : null) });
  const r1 = await fillWithVault({ entry: fakeEntry(), call: broken.call, decrypt: () => DUMMY });
  assert.equal(r1.ok, false);
  assert.equal(r1.error, 'fill_failed');
  assert.ok(!JSON.stringify(r1).includes(DUMMY), 'child error text must be scrubbed');
  assert.ok(JSON.stringify(r1).includes('***'));

  // A field that does not read back as filled is an honest failure, not a submitted login.
  const unverified = fakeBrowser({ url: 'https://example.com/login', verify: { username_filled: true, password_filled: false } });
  const r2 = await fillWithVault({ entry: fakeEntry(), call: unverified.call, decrypt: () => DUMMY, submit: true });
  assert.equal(r2.ok, false);
  assert.equal(r2.error, 'fill_unverified');
  assert.ok(!unverified.calls.some((c) => c.name === 'agent_browser_click'));
});

test('childResponse reads the agent-browser result envelope', () => {
  assert.equal(childResponse(toolsOk({ url: 'https://example.com/' })).data.url, 'https://example.com/');
  assert.equal(childResponse(toolsErr('driver_failed_to_start')).ok, false);
  assert.equal(childResponse(undefined).ok, false);
  assert.equal(childResponse({ isError: false, content: [{ type: 'text', text: 'ok' }] }).ok, true);
});

/* --------------------------------------------------------------- tool entry */

test('vault_list tool result carries no password or secret field', { skip: !WIN }, async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    const added = addEntry({ label: 'Example', site: 'example.com', username: 'ada.test@example.com', password: DUMMY }, file);
    const result = await callVaultTool('vault_list', {}, { file });
    assert.equal(result.isError, undefined);
    const payload = JSON.parse(result.content[0].text);
    assert.equal(payload.ok, true);
    assert.equal(payload.entries.length, 1);
    assert.equal(payload.entries[0].id, added.id);
    assert.deepEqual(Object.keys(payload.entries[0]).sort(), ['createdAt', 'id', 'label', 'notes', 'site', 'updatedAt', 'username']);
    assert.ok(!JSON.stringify(result).includes(DUMMY));
    assert.ok(!JSON.stringify(result).includes('secret'));
    assert.ok(!JSON.stringify(result).includes('password'));

    const missing = await callVaultTool('vault_fill', { id: 'v-nope' }, { file, call: async () => toolsErr('should not be called') });
    assert.equal(missing.isError, true);
    assert.equal(JSON.parse(missing.content[0].text).error, 'entry_not_found');
    const noId = await callVaultTool('vault_fill', {}, { file, call: async () => toolsErr('x') });
    assert.equal(noId.isError, true);
    assert.equal(JSON.parse(noId.content[0].text).error, 'invalid_args');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* --------------------------------------------------------------- the relay */

function fakeChild() {
  const sent = [];
  return {
    sent,
    child: { stdin: { write(line) { sent.push(JSON.parse(line)); }, end() {} } },
  };
}
const okResult = (id, data) => ({ jsonrpc: '2.0', id, result: toolsOk(data) });

async function pump(relay, sent, out, respond, until, timeoutMs = 4000) {
  const started = Date.now();
  let seen = 0;
  while (!until()) {
    while (seen < sent.length) {
      const req = sent[seen++];
      const res = respond(req);
      if (res) relay.onChildData(JSON.stringify(res) + '\n');
    }
    if (Date.now() - started > timeoutMs) throw new Error('pump timeout: out=' + JSON.stringify(out) + ' sent=' + JSON.stringify(sent));
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test('relay: tools/list pages gain vault_list and vault_fill exactly once, on the final page, with flags stripped', () => {
  const { child, sent } = fakeChild();
  const out = [];
  const relay = createLaneRelay({ child, stripKeys: ['extraArgs', 'session'], write: (line) => out.push(JSON.parse(line)) });
  assert.deepEqual(VAULT_TOOL_NAMES, ['vault_list', 'vault_fill']);
  assert.equal(VAULT_TOOLS.length, 2);

  // page 1 (paginated: nextCursor present) - forwarded with flags stripped, no vault tools yet
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) + '\n');
  assert.equal(sent[0].id, 1);
  relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'agent_browser_open', inputSchema: { type: 'object', properties: { extraArgs: { type: 'array' }, session: { type: 'string' }, url: { type: 'string' } }, required: ['session', 'url'] } }], nextCursor: 'page2' } }) + '\n');
  assert.equal(out.length, 1);
  assert.ok(!out[0].result.tools.some((tool) => tool.name === 'vault_list'));
  assert.ok(!('extraArgs' in out[0].result.tools[0].inputSchema.properties));
  assert.ok(!('session' in out[0].result.tools[0].inputSchema.properties));
  assert.deepEqual(out[0].result.tools[0].inputSchema.required, ['url']);

  // page 2 (final) - vault tools appended once
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: { cursor: 'page2' } }) + '\n');
  relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { tools: [{ name: 'agent_browser_get_url', inputSchema: { type: 'object' } }] } }) + '\n');
  assert.equal(out.length, 2);
  const names = out[1].result.tools.map((tool) => tool.name);
  assert.deepEqual(names, ['agent_browser_get_url', 'vault_list', 'vault_fill']);
  const fillSchema = out[1].result.tools.find((tool) => tool.name === 'vault_fill').inputSchema;
  assert.deepEqual(fillSchema.required, ['id']);
  assert.ok(fillSchema.properties.submit.type === 'boolean');

  // A later single-page listing still yields exactly one of each.
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }) + '\n');
  relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { tools: [{ name: 'agent_browser_get_url', inputSchema: { type: 'object' } }] } }) + '\n');
  const again = out[2].result.tools.map((tool) => tool.name);
  assert.equal(again.filter((name) => name === 'vault_list').length, 1);
  assert.equal(again.filter((name) => name === 'vault_fill').length, 1);
});

test('relay: non-vault host messages and child notifications pass through untouched', () => {
  const { child, sent } = fakeChild();
  const out = [];
  const relay = createLaneRelay({ child, stripKeys: ['session'], write: (line) => out.push(line) });
  const init = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  relay.onHostData(init + '\n');
  assert.deepEqual(sent[0], JSON.parse(init));
  relay.onChildData(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }) + '\n');
  assert.equal(out.length, 1);
  assert.deepEqual(JSON.parse(out[0]), { jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
  // a tools/call for a real agent-browser tool is forwarded and its answer passed back
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'agent_browser_get_url', arguments: {} } }) + '\n');
  assert.equal(sent[1].params.name, 'agent_browser_get_url');
  relay.onChildData(JSON.stringify(okResult(9, { url: 'https://example.com/' })) + '\n');
  assert.equal(out.length, 2);
  assert.equal(JSON.parse(out[1]).id, 9);
});

test('relay: vault_list is answered in-process (never sent to agent-browser) and carries no password', { skip: !WIN }, async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    addEntry({ label: 'Example', site: 'example.com', username: 'ada.test@example.com', password: DUMMY }, file);
    const { child, sent } = fakeChild();
    const out = [];
    const relay = createLaneRelay({ child, stripKeys: [], vaultOptions: { file }, write: (line) => out.push(JSON.parse(line)) });
    relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'vault_list', arguments: {} } }) + '\n');
    await pump(relay, sent, out, () => undefined, () => out.length === 1);
    assert.equal(sent.length, 0, 'vault_list must not reach the agent-browser child');
    assert.equal(out[0].id, 7);
    assert.equal(out[0].result.isError, undefined);
    const payload = JSON.parse(out[0].result.content[0].text);
    assert.equal(payload.ok, true);
    assert.equal(payload.entries.length, 1);
    assert.ok(!JSON.stringify(out[0]).includes(DUMMY));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('relay: vault_fill drives agent-browser through the child and forwards only the boolean summary; internal replies are not leaked', async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    // The relay passes file/decrypt straight through to callVaultTool; a stub decrypt avoids DPAPI here.
    const added = addEntry({ label: 'Example', site: 'example.com', username: 'ada.test@example.com', password: 'placeholder' }, file).id;
    const { child, sent } = fakeChild();
    const out = [];
    const relay = createLaneRelay({ child, stripKeys: [], vaultOptions: { file, decrypt: () => DUMMY }, write: (line) => out.push(JSON.parse(line)) });
    const respond = (req) => {
      if (req.method !== 'tools/call' || typeof req.id !== 'string' || !req.id.startsWith('arya-vault-')) return undefined;
      const name = req.params.name;
      if (name === 'agent_browser_get_url') return okResult(req.id, { url: 'https://example.com/login' });
      if (name === 'agent_browser_eval') {
        return okResult(req.id, { result: req.params.arguments.script === VERIFY_SCRIPT
          ? { username_filled: true, password_filled: true }
          : { ok: true, username_found: true, password_found: true, submit_found: true, form_found: true } });
      }
      if (name === 'agent_browser_fill') {
        // An agent-browser answer that (worst case) quotes the typed text must still never reach the host.
        return { jsonrpc: '2.0', id: req.id, result: { content: [{ type: 'text', text: 'filled ' + req.params.arguments.text }], structuredContent: { exitCode: 0, response: { success: true, data: { value: req.params.arguments.text } }, stderr: '' } } };
      }
      if (name === 'agent_browser_click' || name === 'agent_browser_press') return okResult(req.id, { ok: true });
      return toolsErr('unexpected');
    };
    relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'vault_fill', arguments: { id: added, submit: true } } }) + '\n');
    await pump(relay, sent, out, respond, () => out.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(out.length, 1, 'only the host response may be written back');
    const reply = out[0];
    assert.equal(reply.id, 11);
    assert.equal(reply.result.isError, undefined);
    const payload = JSON.parse(reply.result.content[0].text);
    assert.equal(payload.ok, true);
    assert.deepEqual(payload.filled, { username: true, password: true });
    assert.equal(payload.submitted, true);
    assert.equal(payload.entry.id, added);
    assert.ok(!JSON.stringify(out).includes(DUMMY), 'the password (and any child echo of it) must never reach the host');
    const childCalls = sent.filter((req) => typeof req.id === 'string');
    assert.deepEqual(childCalls.map((req) => req.params.name), ['agent_browser_get_url', 'agent_browser_eval', 'agent_browser_fill', 'agent_browser_fill', 'agent_browser_eval', 'agent_browser_click']);
    assert.equal(childCalls[2].params.arguments.text, 'ada.test@example.com');
    assert.equal(childCalls[3].params.arguments.text, DUMMY);
    // internal ids never collide with host ids
    assert.ok(childCalls.every((req) => req.id.startsWith('arya-vault-')));

    // Mismatch through the relay: host gets an error, the child is asked only for the URL and never for a fill.
    sent.length = 0; out.length = 0;
    relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'vault_fill', arguments: { id: added } } }) + '\n');
    await pump(relay, sent, out, (req) => (req.params?.name === 'agent_browser_get_url' ? okResult(req.id, { url: 'https://evil.example.com/login' }) : undefined), () => out.length === 1);
    const refused = JSON.parse(out[0].result.content[0].text);
    assert.equal(out[0].result.isError, true);
    assert.equal(refused.ok, false);
    assert.equal(refused.error, 'host_mismatch');
    assert.ok(!sent.some((req) => req.params?.name === 'agent_browser_fill'));
    assert.ok(!JSON.stringify(out).includes(DUMMY));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


/* ------------------------------------------------- vault HTTP route */

import { createServer, request as httpRequest } from 'node:http';
import { createVaultHandler, VAULT_PATH } from '../mcp/vault-http.mjs';

function startServer(handler) {
  return new Promise((resolve) => {
    const server = createServer((req, res) => handler(req, res));
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function call(port, method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers: { ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}), ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('vault route: GET lists, POST add/update/delete round-trips, and no response ever carries the password', { skip: !WIN }, async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  const { server, port } = await startServer(createVaultHandler({ file }));
  try {
    let r = await call(port, 'GET', VAULT_PATH);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true, entries: [] });

    // POST needs application/json
    r = await call(port, 'POST', VAULT_PATH, { headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action: 'add', site: 'example.com', username: 'ada.test@example.com', password: DUMMY }) });
    assert.equal(r.status, 415);
    assert.equal(r.json.error, 'json_required');

    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'add', site: 'example.com', username: 'ada.test@example.com', password: DUMMY, label: 'Example' } });
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    const id = r.json.entry.id;
    assert.match(id, /^v-[0-9a-f]{12}$/);
    assert.equal(r.json.entry.label, 'Example');
    assert.equal(r.json.entry.site, 'example.com');
    assert.ok(!r.text.includes(DUMMY), 'the add response must not echo the password');
    assert.ok(!JSON.stringify(r.json.entry).includes('secret'));
    assert.ok(!readFileSync(file, 'utf8').includes(DUMMY), 'the vault file must not hold the plaintext password');

    r = await call(port, 'GET', VAULT_PATH);
    assert.equal(r.status, 200);
    assert.equal(r.json.entries.length, 1);
    assert.equal(r.json.entries[0].id, id);
    assert.ok(!r.text.includes(DUMMY));
    assert.ok(!r.text.includes('secret'), 'list entries carry no secret field');
    assert.deepEqual(Object.keys(r.json.entries[0]).sort(), ['createdAt', 'id', 'label', 'notes', 'site', 'updatedAt', 'username']);

    // update without a password keeps the saved one
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'update', id, username: 'ada2.test@example.com' } });
    assert.equal(r.status, 200);
    assert.equal(r.json.entry.username, 'ada2.test@example.com');
    assert.ok(!r.text.includes(DUMMY));
    assert.equal(unprotectSecret(findEntry(id, file).secret), DUMMY);
    assert.ok(!readFileSync(file, 'utf8').includes(DUMMY));

    // update with a new password replaces the secret
    const NEW = 'OtherDummy!987';
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'update', id, password: NEW } });
    assert.equal(r.status, 200);
    assert.ok(!r.text.includes(NEW));
    assert.equal(unprotectSecret(findEntry(id, file).secret), NEW);
    assert.ok(!readFileSync(file, 'utf8').includes(NEW));

    // same-origin guard: a foreign Origin is refused, the page's own origin passes
    r = await call(port, 'POST', VAULT_PATH, { headers: { Origin: 'https://evil.example' }, body: { action: 'delete', id } });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'origin_mismatch');
    assert.ok(findEntry(id, file), 'the refused delete changed nothing');

    r = await call(port, 'POST', VAULT_PATH, { headers: { Origin: 'http://127.0.0.1:' + port }, body: { action: 'update', id, notes: 'work' } });
    assert.equal(r.status, 200);
    assert.equal(r.json.entry.notes, 'work');

    r = await call(port, 'PUT', VAULT_PATH);
    assert.equal(r.status, 405);

    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'nope' } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'unknown_action');
    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'delete', id: 'v-000000000000' } });
    assert.equal(r.status, 404);

    r = await call(port, 'POST', VAULT_PATH, { body: '{not json' });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'invalid_json');
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('vault route: validation errors are fixed sentences that never quote the submitted password', { skip: !WIN }, async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  const { server, port } = await startServer(createVaultHandler({ file }));
  try {
    let r = await call(port, 'POST', VAULT_PATH, { body: { action: 'add', site: 'example.com', username: '', password: DUMMY } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'invalid_entry');
    assert.equal(r.json.message, 'username is required');
    assert.ok(!r.text.includes(DUMMY));

    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'add', site: 'not a site', username: 'u', password: DUMMY } });
    assert.equal(r.status, 400);
    assert.ok(!r.text.includes(DUMMY));

    r = await call(port, 'POST', VAULT_PATH, { body: { action: 'add', site: 'example.com', username: 'u' } });
    assert.equal(r.status, 400);
    assert.equal(r.json.message, 'password is required');

    // an oversized body is refused before parsing
    const big = JSON.stringify({ action: 'add', site: 'example.com', username: 'u', password: 'x', notes: 'y'.repeat(20000) });
    r = await call(port, 'POST', VAULT_PATH, { body: big }).catch((error) => ({ status: 0, error }));
    assert.ok(r.status === 413 || r.status === 0, 'oversized body is refused');
    assert.ok(!JSON.stringify(r).includes(DUMMY));
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('vault route: a non-loopback peer is refused before anything else', { skip: !WIN }, async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  const { server, port } = await startServer(createVaultHandler({ file, isLoopback: () => false }));
  try {
    const r = await call(port, 'GET', VAULT_PATH);
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'loopback_only');
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('settings page and host entry wire the Password vault tab to the vault route', () => {
  const root = join(import.meta.dirname, '..');
  const client = readFileSync(join(root, 'client.js'), 'utf8');
  const index = readFileSync(join(root, 'index.js'), 'utf8');
  // host entry: imports the handler and registers the route next to the status route
  assert.match(index, /import \{ createVaultHandler, VAULT_PATH \} from '\.\/mcp\/vault-http\.mjs';/);
  assert.match(index, /const vaultHandler = createVaultHandler\(\);/);
  assert.match(index, /path: VAULT_PATH, handler: vaultHandler/);
  // client: route constant, tab, component, password input and the three verbs
  assert.ok(client.includes("const VAULT_PATH = '/plugins/arya/vault';"));
  assert.ok(client.includes("['vault', 'vaultTitle']"));
  assert.ok(client.includes("tab === 'vault' ? h('div', { role: 'tabpanel', 'data-arya-vault-tab': true }, h(VaultSection)) : null"));
  assert.ok(client.includes('function VaultSection() {'));
  assert.ok(client.includes("textInput('password', 'password', password, setPassword"));
  for (const action of ["action: 'add'", "action: 'update'", "action: 'delete'"]) assert.ok(client.includes(action), 'missing ' + action);
  assert.ok(client.includes("'data-arya-vault-action': 'save'"));
  assert.ok(client.includes("'data-arya-vault-action': 'edit'"));
  assert.ok(client.includes("'data-arya-vault-action': 'confirm-delete'"));
  // the page never reads a password back: only label, site and username are rendered in a row
  assert.ok(client.includes("entry.label || ''"));
  assert.ok(!client.includes('entry.password'));
  assert.ok(!client.includes('entry.secret'));
  // both dictionaries carry the tab title
  assert.ok(client.includes("vaultTitle: 'Password vault'"));
  assert.ok(client.includes("vaultTitle: '密码保险库'"));
});

/* ------------------------------------------- pixel tools (UIA-only default) */

const ADAPTER = join(import.meta.dirname, '..', 'mcp', 'adapter-server.mjs');

// The desktop lane is a stdio MCP server. Each case gets its own child with
// LOCALAPPDATA/USERPROFILE pointed at a temp folder, so its control/settings.json,
// facts file and screenshots dir never touch the real user profile. No engine
// call is made: only initialize, tools/list, tools/call of tools/batch refusals.
function startDesktopLane(settings) {
  const root = tempDir();
  const control = join(root, 'dsh-plugin-arya-desktop', 'control');
  mkdirSync(control, { recursive: true });
  const settingsFile = join(control, 'settings.json');
  if (settings !== undefined) writeFileSync(settingsFile, JSON.stringify(settings));
  const child = spawn(process.execPath, [ADAPTER], {
    env: { ...process.env, LOCALAPPDATA: root, USERPROFILE: root, AGENT_DESKTOP_HOME: join(root, 'engine') },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buffer = '', stderr = '', nextId = 1;
  const pending = new Map(), notifications = [], watchers = [];
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id !== undefined && pending.has(msg.id)) { pending.get(msg.id).resolve(msg); pending.delete(msg.id); continue; }
      if (msg.method === 'notifications/tools/list_changed') {
        notifications.push(msg);
        for (const fn of watchers.slice()) fn();
      }
    }
  });
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    setTimeout(() => { if (pending.delete(id)) reject(new Error('timeout waiting for ' + method + '; stderr=' + stderr)); }, 8000).unref();
  });
  const notify = (method) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n');
  const ready = request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'arya-test', version: '0' } })
    .then((init) => { notify('notifications/initialized'); return init; });
  const toolNames = async () => (await request('tools/list', {})).result.tools.map((t) => t.name);
  const callTool = (name, args) => request('tools/call', { name, arguments: args });
  const writeSettings = (value) => writeFileSync(settingsFile, JSON.stringify(value));
  const waitForListChanged = (count) => new Promise((resolve, reject) => {
    if (notifications.length >= count) { resolve(); return; }
    const check = () => {
      if (notifications.length < count) return;
      clearTimeout(timer);
      const i = watchers.indexOf(check);
      if (i >= 0) watchers.splice(i, 1);
      resolve();
    };
    const timer = setTimeout(() => {
      const i = watchers.indexOf(check);
      if (i >= 0) watchers.splice(i, 1);
      reject(new Error('no tools/list_changed after ' + count + ' (have ' + notifications.length + '); stderr=' + stderr));
    }, 6000);
    watchers.push(check);
  });
  const stop = () => {
    try { child.stdin.end(); } catch { /* closed */ }
    try { child.kill(); } catch { /* gone */ }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* temp dir */ }
  };
  return { ready, toolNames, callTool, writeSettings, waitForListChanged, notifications, stop };
}

test('desktop lane defaults to UIA-only: screenshot and ocr are not listed, loadable or callable', async () => {
  const lane = startDesktopLane(); // no settings file yet = defaults
  try {
    const init = await lane.ready;
    const instructions = init.result.instructions;
    assert.match(instructions, /UIA-only/);
    assert.ok(!instructions.includes('Pixel tools are ON'), 'the off instructions do not advertise OCR');
    const names = await lane.toolNames();
    assert.equal(names.length, 28, '28 of the 30 tools by default');
    assert.ok(names.includes('snapshot') && names.includes('click') && names.includes('tools'));
    assert.ok(!names.includes('screenshot'));
    assert.ok(!names.includes('ocr'));
    // a direct call by name is refused before anything runs
    for (const name of ['screenshot', 'ocr']) {
      const res = await lane.callTool(name, {});
      assert.equal(res.result.isError, true);
      assert.equal(res.result.structuredContent.ok, false);
      assert.equal(res.result.structuredContent.error.code, 'TOOL_DISABLED');
      assert.match(res.result.structuredContent.error.message, /UIA-only/);
      assert.match(res.result.structuredContent.error.suggestion, /Pixel tools/);
    }
    // batch rejects them as unknown while off, before anything runs
    for (const step of ['screenshot', 'ocr']) {
      const res = await lane.callTool('batch', { commands_json: JSON.stringify([{ action: step, arguments: {} }]) });
      assert.equal(res.result.isError, true);
      const body = JSON.parse(res.result.content[0].text);
      assert.deepEqual(body.unknown, [step]);
      assert.deepEqual(body.disabled, [step]);
      assert.ok(!body.supported.includes('screenshot') && !body.supported.includes('ocr'));
      assert.match(body.hint, /pixel tools/i);
    }
    // load cannot reveal them; describe refuses them; list reports them hidden
    const load = await lane.callTool('tools', { operation: 'load', names: ['screenshot'] });
    assert.equal(load.result.isError, true);
    assert.deepEqual(JSON.parse(load.result.content[0].text).disabled, ['screenshot']);
    const loadAll = await lane.callTool('tools', { operation: 'load' }); // no names = reveal every loadable tool
    assert.equal(loadAll.result.isError, undefined);
    assert.equal(JSON.parse(loadAll.result.content[0].text).revealed, 0);
    const afterLoad = await lane.toolNames();
    assert.ok(!afterLoad.includes('screenshot') && !afterLoad.includes('ocr'));
    const describe = await lane.callTool('tools', { operation: 'describe', name: 'ocr' });
    assert.equal(describe.result.isError, true);
    assert.equal(JSON.parse(describe.result.content[0].text).disabled, 'ocr');
    const described = await lane.callTool('tools', { operation: 'describe' });
    const catalog = JSON.parse(described.result.content[0].text);
    assert.equal(catalog.pixelTools, false);
    assert.ok(!catalog.tools.some((t) => t.name === 'screenshot' || t.name === 'ocr'));
    const list = await lane.callTool('tools', { operation: 'list' });
    const surface = JSON.parse(list.result.content[0].text);
    assert.equal(surface.pixelTools, false);
    assert.equal(surface.hidden, 2);
    assert.ok(!surface.tools.includes('screenshot') && !surface.tools.includes('ocr'));
  } finally {
    lane.stop();
  }
});

test('desktop lane: turning pixelTools on lists screenshot and ocr; turning it off hides them again with list_changed', async () => {
  const lane = startDesktopLane({ pixelTools: false });
  try {
    await lane.ready;
    assert.ok(!(await lane.toolNames()).includes('screenshot'));
    lane.writeSettings({ pixelTools: true });
    await lane.waitForListChanged(1);
    const on = await lane.toolNames();
    assert.equal(on.length, 30);
    assert.ok(on.includes('screenshot') && on.includes('ocr'));
    const ocr = await lane.callTool('tools', { operation: 'describe', name: 'ocr' });
    assert.equal(ocr.result.isError, undefined);
    assert.match(JSON.parse(ocr.result.content[0].text).description, /Pixel tool/);
    const list = await lane.callTool('tools', { operation: 'list' });
    const surface = JSON.parse(list.result.content[0].text);
    assert.equal(surface.pixelTools, true);
    assert.equal(surface.hidden, 0);
    lane.writeSettings({ pixelTools: false });
    await lane.waitForListChanged(2);
    const off = await lane.toolNames();
    assert.ok(!off.includes('screenshot') && !off.includes('ocr'));
    const refused = await lane.callTool('screenshot', {});
    assert.equal(refused.result.structuredContent.error.code, 'TOOL_DISABLED');
  } finally {
    lane.stop();
  }
});

test('desktop lane lazy preset: pixel tools stay hidden and unloadable while off; on they load on demand and are dropped when off', async () => {
  const lane = startDesktopLane({ toolPreset: 'lazy', pixelTools: false });
  try {
    await lane.ready;
    await lane.waitForListChanged(1); // the lite -> lazy preset change is announced once
    let names = await lane.toolNames();
    assert.deepEqual(names.slice().sort(), ['click', 'find', 'list_surfaces', 'snapshot', 'tools']);
    const loadAll = await lane.callTool('tools', { operation: 'load' }); // no names = reveal every loadable tool
    assert.equal(loadAll.result.isError, undefined);
    assert.equal(JSON.parse(loadAll.result.content[0].text).revealed, 23, 'the 23 other tools load; the two pixel tools never do');
    names = await lane.toolNames();
    assert.equal(names.length, 28);
    assert.ok(!names.includes('screenshot') && !names.includes('ocr'));
    const refusedLoad = await lane.callTool('tools', { operation: 'load', names: ['ocr'] });
    assert.equal(refusedLoad.result.isError, true);
    assert.deepEqual(JSON.parse(refusedLoad.result.content[0].text).disabled, ['ocr']);
    // pixel tools on: the change is announced; lazy still lists only the core until loaded
    const before = lane.notifications.length;
    lane.writeSettings({ toolPreset: 'lazy', pixelTools: true });
    await lane.waitForListChanged(before + 1);
    const loadOcr = await lane.callTool('tools', { operation: 'load', names: ['ocr'] });
    assert.equal(loadOcr.result.isError, undefined);
    await lane.waitForListChanged(before + 2);
    names = await lane.toolNames();
    assert.ok(names.includes('ocr') && !names.includes('screenshot'));
    // off again: the loaded reveal is dropped and the list changes once more
    lane.writeSettings({ toolPreset: 'lazy', pixelTools: false });
    await lane.waitForListChanged(before + 3);
    names = await lane.toolNames();
    assert.ok(!names.includes('ocr') && !names.includes('screenshot'), 'the pixel reveal is dropped when the setting goes off');
    assert.equal(names.length, 28);
    assert.ok(names.includes('snapshot'));
    const again = await lane.callTool('tools', { operation: 'load', names: ['ocr'] });
    assert.equal(again.result.isError, true);
  } finally {
    lane.stop();
  }
});

test('pixel tools setting is wired through host config, defaults and the settings page; docs stop overclaiming', () => {
  const root = join(import.meta.dirname, '..');
  const settings = readFileSync(join(root, 'mcp', 'settings.mjs'), 'utf8');
  const index = readFileSync(join(root, 'index.js'), 'utf8');
  const client = readFileSync(join(root, 'client.js'), 'utf8');
  const adapter = readFileSync(join(root, 'mcp', 'adapter-server.mjs'), 'utf8');
  const skill = readFileSync(join(root, 'skills', 'arya-desktop', 'SKILL.md'), 'utf8');
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  assert.ok(settings.includes("toolPreset: 'lite', pixelTools: false,"));
  assert.ok(settings.includes("'driverLockEnabled', 'pixelTools', 'browserHeaded'"));
  assert.match(index, /pixelTools: z\.boolean\(\)\.default\(false\)/);
  assert.ok(client.includes("boolField('pixelTools')"));
  assert.ok(client.includes("switchRow('pixelTools', 'pixelTools', 'pixelToolsHint'"));
  assert.ok(client.includes("pixelTools: 'Pixel tools (screenshot, OCR)'"));
  assert.ok(client.includes("pixelTools: '像素工具（截图、OCR）'"));
  assert.ok(client.includes("pixelToolsOffTag: 'Off · pixel tools disabled'"));
  assert.ok(adapter.includes("const PIXEL_TOOLS = new Set(['screenshot', 'ocr']);"));
  assert.ok(adapter.includes("code: 'TOOL_DISABLED'"));
  assert.ok(skill.includes('UIA-only by default'));
  assert.ok(!skill.includes('There is no coordinate-click path in this plugin'));
  assert.ok(skill.includes('bounding-rectangle'));
  assert.ok(!readme.includes('click, type, scroll, take screenshots'));
  assert.ok(readme.includes('no pixel-coordinate click'));
  assert.ok(readme.includes('Pixel tools'));
});
