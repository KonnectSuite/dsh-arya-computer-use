// Password vault tests: store + DPAPI, site matching, vault_fill behaviour, and
// the lane relay's MCP handling. Dummy credentials only. Run with `npm test`
// (node --test test/*.test.mjs). DPAPI cases run on Windows only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
import { createPolicyRelay, deniedTools, PIXEL_TOOL_NAMES, pixelRefusal, targetFromResult } from '../mcp/policy-relay.mjs';
import { normalizeSettings, repairStaleSettings, DEFAULT_SETTINGS } from '../mcp/settings.mjs';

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

test('relay: Vercel tools pass through untouched, the deny-list filters every page, vault tools are appended once on the final page', () => {
  const { child, sent } = fakeChild();
  const out = [];
  const relay = createPolicyRelay({ lane: 'browser', child, vault: true, denied: ['agent_browser_screenshot'], write: (line) => out.push(JSON.parse(line)) });
  assert.deepEqual(VAULT_TOOL_NAMES, ['vault_list', 'vault_fill']);
  assert.equal(VAULT_TOOLS.length, 2);

  // page 1 (nextCursor present): screenshot dropped, everything else verbatim (schema keys included - no flag stripping any more), no vault tools yet
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) + '\n');
  assert.equal(sent[0].id, 1);
  relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [
    { name: 'agent_browser_open', inputSchema: { type: 'object', properties: { extraArgs: { type: 'array' }, session: { type: 'string' }, url: { type: 'string' } }, required: ['session', 'url'] } },
    { name: 'agent_browser_screenshot', inputSchema: { type: 'object' } },
  ], nextCursor: 'page2' } }) + '\n');
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].result.tools.map((tool) => tool.name), ['agent_browser_open']);
  assert.deepEqual(Object.keys(out[0].result.tools[0].inputSchema.properties), ['extraArgs', 'session', 'url']);
  assert.deepEqual(out[0].result.tools[0].inputSchema.required, ['session', 'url']);
  assert.equal(out[0].result.nextCursor, 'page2');

  // page 2 (final): screenshot dropped again, vault tools appended once
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: { cursor: 'page2' } }) + '\n');
  relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { tools: [{ name: 'agent_browser_get_url', inputSchema: { type: 'object' } }, { name: 'agent_browser_screenshot', inputSchema: { type: 'object' } }] } }) + '\n');
  assert.equal(out.length, 2);
  assert.deepEqual(out[1].result.tools.map((tool) => tool.name), ['agent_browser_get_url', 'vault_list', 'vault_fill']);
  const fillSchema = out[1].result.tools.find((tool) => tool.name === 'vault_fill').inputSchema;
  assert.deepEqual(fillSchema.required, ['id']);
  assert.ok(fillSchema.properties.submit.type === 'boolean');

  // facts: 4 tools offered by the engine over two pages, 2 listed after the filter (screenshot dropped twice)
  assert.equal(relay.facts().toolsDenied.length, 1);
  assert.equal(relay.facts().toolCount, 2); // Vercel's own tools listed after the deny filter: open + get_url
  assert.equal(relay.facts().toolsTotal, 4);
  assert.equal(relay.facts().vaultTools, 2);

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
  const relay = createPolicyRelay({ lane: 'browser', child, vault: true, write: (line) => out.push(line) });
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
    const relay = createPolicyRelay({ lane: 'browser', child, vault: true, vaultOptions: { file }, write: (line) => out.push(JSON.parse(line)) });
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
    const added = addEntry({ label: 'Example', site: 'example.com', username: 'ada.test@example.com', password: DUMMY }, file).id;
    const { child, sent } = fakeChild();
    const out = [];
    const relay = createPolicyRelay({ lane: 'browser', child, vault: true, vaultOptions: { file, decrypt: () => DUMMY }, write: (line) => out.push(JSON.parse(line)) });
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

/* ------------------------------------- pixel tools deny-list (D1) + wiring */

const SNAP_ENVELOPE = (data) => ({ command: 'snapshot', data, ok: true, version: '2.7' });

test('relay: desktop lane drops desktop_screenshot by default and refuses its call without reaching the engine; pixelTools on lists and forwards it', () => {
  const { child, sent } = fakeChild();
  const out = [];
  let settings = { pixelTools: false };
  const relay = createPolicyRelay({ lane: 'desktop', child, getDenied: () => deniedTools('desktop', settings), write: (line) => out.push(JSON.parse(line)) });
  assert.deepEqual(deniedTools('desktop', {}), ['desktop_screenshot']);
  assert.deepEqual(deniedTools('browser', {}), ['agent_browser_screenshot']);
  assert.deepEqual(deniedTools('desktop', { pixelTools: true }), []);
  assert.deepEqual(PIXEL_TOOL_NAMES.browser, ['agent_browser_screenshot']);

  // default list: Vercel's tools minus desktop_screenshot
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) + '\n');
  relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [
    { name: 'desktop_snapshot', description: 'Capture accessibility tree as structured JSON with @ref IDs', inputSchema: { type: 'object', properties: { app: { type: 'string' } } } },
    { name: 'desktop_screenshot', inputSchema: { type: 'object' } },
    { name: 'desktop_click', inputSchema: { type: 'object', properties: { ref_id: { type: 'string' } }, required: ['ref_id'] } },
  ] } }) + '\n');
  assert.deepEqual(out[0].result.tools.map((tool) => tool.name), ['desktop_snapshot', 'desktop_click']);
  assert.equal(out[0].result.tools[0].description, 'Capture accessibility tree as structured JSON with @ref IDs');
  assert.equal(relay.facts().toolCount, 2);
  assert.equal(relay.facts().toolsTotal, 3);
  assert.deepEqual(relay.facts().toolsDenied, ['desktop_screenshot']);

  // a direct call is refused here (fixed isError, TOOL_DISABLED) and never forwarded
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'desktop_screenshot', arguments: {} } }) + '\n');
  assert.equal(sent.some((req) => req.method === 'tools/call'), false, 'a denied tool must not reach the engine');
  assert.equal(out[1].id, 5);
  assert.equal(out[1].result.isError, true);
  assert.equal(out[1].result.structuredContent.error, 'TOOL_DISABLED');
  assert.deepEqual(out[1].result, pixelRefusal('desktop', 'desktop_screenshot'));

  // an allowed call is forwarded and its result passes back unchanged
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'desktop_snapshot', arguments: { app: 'Notepad' } } }) + '\n');
  assert.equal(sent.at(-1).params.name, 'desktop_snapshot');
  assert.deepEqual(sent.at(-1).params.arguments, { app: 'Notepad' });
  const result = { content: [{ type: 'text', text: JSON.stringify(SNAP_ENVELOPE({ snapshot_id: 's1', ref_count: 2 })) }], structuredContent: SNAP_ENVELOPE({ snapshot_id: 's1', ref_count: 2 }), isError: false };
  relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 6, result }) + '\n');
  assert.deepEqual(out[2].result, result);

  // pixelTools on: both listed again and the call is forwarded
  settings = { pixelTools: true };
  out.length = 0; sent.length = 0;
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list', params: {} }) + '\n');
  relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 7, result: { tools: [{ name: 'desktop_snapshot' }, { name: 'desktop_screenshot' }] } }) + '\n');
  assert.deepEqual(out[0].result.tools.map((tool) => tool.name), ['desktop_snapshot', 'desktop_screenshot']);
  assert.deepEqual(relay.facts().toolsDenied, []);
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'desktop_screenshot', arguments: { output_path: 'C:\\tmp\\shot.png' } } }) + '\n');
  assert.equal(sent.at(-1).params.name, 'desktop_screenshot');

  // off again: back to denied on the next call
  settings = { pixelTools: false };
  out.length = 0;
  relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'desktop_screenshot', arguments: {} } }) + '\n');
  assert.equal(out[0].result.isError, true);
  assert.equal(out[0].result.structuredContent.error, 'TOOL_DISABLED');
});

test('relay: overlay target is written from observed desktop results, never on a refusal, and only while the overlay is enabled', () => {
  const dir = tempDir();
  const targetFile = join(dir, 'target.json');
  try {
    const { child, sent } = fakeChild();
    const out = [];
    let overlay = true;
    const relay = createPolicyRelay({ lane: 'desktop', child, observe: { file: targetFile, enabled: () => overlay }, write: (line) => out.push(JSON.parse(line)) });
    // list-windows: the focused window carries the rectangle
    const listResult = { content: [{ type: 'text', text: JSON.stringify({ command: 'list-windows', ok: true, data: [
      { id: 'w-1', app_name: 'Notepad', is_focused: false, title: 'a', bounds: { x: 10, y: 20, width: 300, height: 200 } },
      { id: 'w-2', app_name: 'Notepad', is_focused: true, title: 'b', bounds: { x: 100.4, y: 150.6, width: 800, height: 600 } },
    ] }) }], structuredContent: { command: 'list-windows', ok: true, data: [
      { id: 'w-1', is_focused: false, bounds: { x: 10, y: 20, width: 300, height: 200 } },
      { id: 'w-2', is_focused: true, bounds: { x: 100.4, y: 150.6, width: 800, height: 600 } },
    ] }, isError: false };
    relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'desktop_list_windows', arguments: {} } }) + '\n');
    relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 1, result: listResult }) + '\n');
    let target = JSON.parse(readFileSync(targetFile, 'utf8'));
    assert.deepEqual(target.window, { left: 100, top: 151, width: 800, height: 600 });
    assert.deepEqual(target.pointer, { x: 500, y: 451 });
    assert.deepEqual(out[0].result, listResult, 'the result is forwarded untouched');

    // an element-bearing result moves the ghost cursor to the element centre, keeping the window
    const clickResult = { content: [{ type: 'text', text: '{}' }], structuredContent: { command: 'click', ok: true, data: { element: { bounds: { x: 120, y: 160, width: 40, height: 20 } } } }, isError: false };
    relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'desktop_click', arguments: { ref_id: '@s1:e1' } } }) + '\n');
    relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 2, result: clickResult }) + '\n');
    target = JSON.parse(readFileSync(targetFile, 'utf8'));
    assert.deepEqual(target.window, { left: 100, top: 151, width: 800, height: 600 });
    assert.deepEqual(target.pointer, { x: 140, y: 170 });

    // a refusal does not move the target
    const before = readFileSync(targetFile, 'utf8');
    relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'desktop_click', arguments: { ref_id: '@s1:e9' } } }) + '\n');
    relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { content: [{ type: 'text', text: '{"command":"click","ok":false,"error":{"code":"STALE_REF"}}' }], structuredContent: { command: 'click', ok: false, data: null, error: { code: 'STALE_REF' } }, isError: true } }) + '\n');
    assert.equal(readFileSync(targetFile, 'utf8'), before);

    // overlay off: no write (even a fresh result)
    overlay = false;
    relay.onHostData(JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'desktop_list_windows', arguments: {} } }) + '\n');
    relay.onChildData(JSON.stringify({ jsonrpc: '2.0', id: 4, result: { content: [{ type: 'text', text: '{}' }], structuredContent: { command: 'list-windows', ok: true, data: [{ id: 'w-9', is_focused: true, bounds: { x: 1, y: 2, width: 50, height: 60 } }] }, isError: false } }) + '\n');
    assert.equal(readFileSync(targetFile, 'utf8'), before);

    // rectOf / targetFromResult shapes
    assert.deepEqual(targetFromResult('desktop_list_windows', {}, listResult), { window: { left: 100, top: 151, width: 800, height: 600 }, pointer: null });
    assert.equal(targetFromResult('desktop_click', {}, { isError: true }), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('settings 2.0.0: pixelTools defaults off; legacy adapter fields are repaired away; retired switches are gone', () => {
  assert.equal(DEFAULT_SETTINGS.pixelTools, false);
  assert.equal(DEFAULT_SETTINGS.headedDefault, false);
  for (const key of ['toolPreset', 'browserToolFlags', 'screenshotDir', 'engineCallTimeoutMs', 'leaseRetryBaseMs']) assert.ok(!(key in DEFAULT_SETTINGS), key + ' must be gone');
  const stale = { toolPreset: 'lazy', browserToolFlags: 'lean', screenshotDir: 'C:\\shots', engineCallTimeoutMs: 150000, leaseRetryBaseMs: 800, pixelTools: true, browserTools: 'core' };
  const repair = repairStaleSettings(stale);
  assert.deepEqual(repair.repaired.map((r) => r.split(':')[0]).sort(), ['browserToolFlags', 'engineCallTimeoutMs', 'leaseRetryBaseMs', 'screenshotDir', 'toolPreset']);
  assert.ok(!('toolPreset' in repair.value));
  assert.equal(repair.value.pixelTools, true);
  const normalized = normalizeSettings(repair.value);
  assert.equal(normalized.pixelTools, true);
  assert.ok(!('toolPreset' in normalized));
  assert.equal(normalizeSettings({}).pixelTools, false);
});

test('2.0.0 wiring: the lanes are Vercel MCP servers behind the policy relay, registered through the MCP manager, and the old adapter is gone', () => {
  const root = join(import.meta.dirname, '..');
  const index = readFileSync(join(root, 'index.js'), 'utf8');
  const settings = readFileSync(join(root, 'mcp', 'settings.mjs'), 'utf8');
  const client = readFileSync(join(root, 'client.js'), 'utf8');
  const relay = readFileSync(join(root, 'mcp', 'policy-relay.mjs'), 'utf8');
  const skill = readFileSync(join(root, 'skills', 'arya-desktop', 'SKILL.md'), 'utf8');
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const adapter = readFileSync(join(root, 'mcp', 'activity.mjs'), 'utf8');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

  // the old adapter surface is gone from the tree and the manifest
  for (const gone of ['mcp/adapter-server.mjs', 'mcp/quiet-input.mjs', 'mcp/browser-launcher.mjs', 'scripts/quiet-input.ps1', 'scripts/ocr.ps1']) {
    assert.equal(existsSync(join(root, gone)), false, gone + ' must be deleted');
  }
  assert.equal(pkg.version, '2.0.0');
  assert.equal(pkg.bin, undefined);
  assert.ok(pkg.files.includes('mcp/policy-relay.mjs'));
  assert.ok(pkg.files.includes('mcp/vault-http.mjs'), 'the vault route ships');
  assert.ok(!pkg.files.some((f) => /adapter-server|quiet-input|ocr\.ps1|browser-launcher/.test(f)));

  // index.js: lane registration (manager first, mcp-client fallback), on-demand desktop loading, policy relay args
  assert.ok(index.includes("const relay = join(HERE, 'mcp', 'policy-relay.mjs');"));
  assert.ok(index.includes("serverName: 'arya_desktop', args: [relay, 'desktop'], toolLoading: 'on-demand'"));
  assert.ok(index.includes("serverName: 'arya_browser', args: [relay, 'browser'], toolLoading: 'eager'"));
  assert.ok(index.includes("ctx.inject(['mcpManager']"));
  assert.ok(index.includes("manager.register(lane.serverName, {"));
  assert.ok(index.includes("via: 'mcpManager'"));
  assert.ok(index.includes("via: 'mcp-client-fallback'"));
  assert.ok(index.includes("toolLoading: lane.toolLoading,"));
  assert.ok(index.includes("mcpRuntime.manager.restart('arya_desktop')"));
  assert.ok(!index.includes('adapter-server'));

  // settings + client: pixelTools kept (labelled as screenshots), retired fields gone
  assert.ok(settings.includes("pixelTools: false"));
  assert.ok(settings.includes('LEGACY_SETTINGS_KEYS'));
  assert.ok(!settings.includes('toolPreset:'));
  assert.ok(!settings.includes('browserToolFlags:'));
  assert.ok(!settings.includes('screenshotDir:'));
  assert.ok(client.includes("pixelTools: 'Pixel tools (screenshots)'"));
  assert.ok(client.includes("pixelTools: '像素工具（截图）'"));
  assert.ok(client.includes('desktop_screenshot'));
  assert.ok(!client.includes('toolPreset'));
  assert.ok(!client.includes('screenshotDir'));
  assert.ok(!client.includes("'ocr'"));
  assert.ok(index.includes("pixelTools: z.boolean().default(false)"));
  assert.ok(index.includes('desktop_screenshot'));
  assert.ok(!/ocr/i.test(index.split("/* ------------------------------------------------------------------ schema */")[1].split('export const SettingsConfig')[0]));

  // relay: the deny-list names are Vercel's, the vault tools ride the browser lane, observation is read-only
  assert.ok(relay.includes("desktop: ['desktop_screenshot']"));
  assert.ok(relay.includes("browser: ['agent_browser_screenshot']"));
  assert.ok(relay.includes("TOOL_DISABLED"));
  assert.ok(relay.includes("getDenied"));
  assert.ok(relay.includes("target.json"));
  assert.ok(relay.includes("--headed"));
  assert.ok(relay.includes("notifications/tools/list_changed"));

  // activity labels follow Vercel's names
  assert.ok(adapter.includes('/^mcp__arya_desktop__desktop_[a-z_]+$/'));
  assert.ok(adapter.includes('desktop_snapshot'));
  assert.ok(adapter.includes('desktop_batch'));

  // docs
  assert.ok(skill.includes('desktop_skills_get'));
  assert.ok(skill.includes('vault_list') && skill.includes('vault_fill'));
  assert.ok(skill.includes('--headed'));
  assert.ok(skill.includes('headless by default'));
  assert.ok(skill.includes('desktop_screenshot'));
  assert.ok(skill.includes('no per-call'));
  assert.ok(readme.includes('agent-desktop mcp') && readme.includes('agent-browser mcp'));
  assert.ok(readme.includes('75 desktop tools'));
  assert.ok(readme.includes('version-2.0.0'));
  assert.ok(!readme.includes('agent-browser 0.45.0'));
});

test('2.0.0 chat rows: client tool-view keys follow Vercel wire names and cover every tool both lanes expose', () => {
  const root = join(import.meta.dirname, '..');
  const client = readFileSync(join(root, 'client.js'), 'utf8');
  const activity = readFileSync(join(root, 'mcp', 'activity.mjs'), 'utf8');

  const table = client.match(/const actionKeys = \{([^}]*)\};/);
  assert.ok(table, 'actionKeys table found');
  const desktopKeys = [...table[1].matchAll(/([a-z_]+):\s*'/g)].map((m) => m[1]);
  assert.equal(desktopKeys.length, 75, 'one key per Vercel desktop tool');
  assert.ok(desktopKeys.every((k) => k.startsWith('desktop_')), 'every desktop key is a Vercel desktop_* name');
  for (const name of ['desktop_snapshot', 'desktop_click', 'desktop_skills_get', 'desktop_sandbox_exec']) assert.ok(desktopKeys.includes(name), name);
  assert.ok(!desktopKeys.includes('snapshot'), 'the old adapter name is not a key');

  const btable = client.match(/const browserActionKeys = \{([^}]*)\};/);
  assert.ok(btable, 'browserActionKeys table found');
  const browserKeys = [...btable[1].matchAll(/([a-z_]+):\s*'/g)].map((m) => m[1]);
  for (const name of ['open', 'snapshot', 'fill', 'dialog_status', 'dialog_accept', 'dialog_dismiss']) assert.ok(browserKeys.includes(name), name);

  // the registration builds the wire names the harness actually exposes
  assert.ok(client.includes("Object.keys(actionKeys).map((name) => 'mcp__arya_desktop__' + name)"));
  assert.ok(client.includes("Object.keys(browserActionKeys).map((name) => 'mcp__arya_browser__agent_browser_' + name)"));
  assert.ok(client.includes('/^mcp__arya_desktop__desktop_[a-z_]+$/.test'));
  assert.ok(client.includes("action === 'desktop_find'"));
  assert.ok(client.includes("action === 'desktop_launch'"));
  assert.ok(!client.includes('ocrAction'));

  // activity labels cover the Vercel names the chat rows use
  for (const label of ['desktop_sandbox_exec', 'desktop_cursor_overlay_enable', 'desktop_list_notifications', 'desktop_permissions', 'desktop_mouse_down', 'desktop_trace_export', 'desktop_session_gc']) assert.ok(activity.includes(label + ':'), label + ' labelled');
  assert.ok(client.includes('dialogPage:'));
});
