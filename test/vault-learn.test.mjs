// 3.3.0 — the vault holds credentials only. vault_learn and the agent guide
// proposal flow are retired: no agent tool, no approval UI, no proposal store.
// Old notes already on disk stay there, read-only for the person (see
// vault-metadata.test.mjs). Dummy credentials only.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { proposalsFilePath } from '../mcp/vault-proposals.mjs';
import { createVaultHandler, VAULT_PATH, VAULT_TOKEN_HEADER } from '../mcp/vault-http.mjs';
import { VAULT_TOOLS, VAULT_TOOL_NAMES, callVaultTool, vaultCatalogue, vaultToolsFor } from '../mcp/vault-relay.mjs';

const ROOT = join(import.meta.dirname, '..');
const tempDir = () => mkdtempSync(join(tmpdir(), 'arya-vault-learn-'));
const TOKEN = 'test-vault-token';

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

test('3.3.0 vault tools: credentials only — four tools, no vault_learn, and no guidance field in any description', () => {
  assert.deepEqual(VAULT_TOOL_NAMES, ['vault_list', 'vault_get', 'vault_fill', 'vault_request_login']);
  assert.equal(VAULT_TOOLS.length, 4);
  for (const tool of VAULT_TOOLS) {
    const text = JSON.stringify(tool);
    for (const banned of ['vault_learn', 'whenToUse', 'instructions', 'ownerGuide', 'agentGuide', 'guideProposal', 'guideBy']) {
      assert.equal(text.includes(banned), false, tool.name + ' must not mention ' + banned);
    }
    assert.equal(/when to use/i.test(text), false, tool.name + ' must not describe a when-to-use field');
  }
});

test('3.3.0 callVaultTool: vault_learn is an unknown tool, nothing written and no proposal store created', async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  try {
    const r = await callVaultTool('vault_learn', { id: 'v-x', whenToUse: 'kb', instructions: 'press next' }, { file });
    assert.equal(r.isError, true);
    assert.equal(JSON.parse(r.content[0].text).error, 'unknown_tool');
    assert.equal(existsSync(file), false, 'no vault file was written');
    assert.equal(existsSync(proposalsFilePath(file)), false, 'the retired proposals store is never created');
    assert.ok(!JSON.stringify(r).includes('press next'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('3.3.0 catalogue: the live Saved sign-ins line names labels only — no old keyword or how-to text', () => {
  const entries = [{ id: 'v-1', label: 'Rockwell Automation', site: 'rockwellautomation.com', username: 'ada@example.com', browserSession: 'login-v-1', whenToUse: 'TechConnect KB e300 device net', instructions: 'press Continue then No' }];
  const line = vaultCatalogue(entries);
  assert.equal(line.includes('TechConnect'), false);
  assert.equal(line.includes('Continue'), false);
  assert.ok(line.includes('Rockwell Automation'));
});

test('3.3.0 vault route: approve-guide and reject-guide are gone (unknown_action) and GET carries no pendingGuides', async () => {
  const dir = tempDir();
  const file = join(dir, 'vault.json');
  writeText(file, JSON.stringify({ format: 1, entries: [] }));
  const handler = createVaultHandler({ file, capabilityToken: TOKEN });
  const { server, port } = await startServer((req, res) => handler(req, res));
  const ok = { [VAULT_TOKEN_HEADER]: TOKEN };
  try {
    let r = await httpCall(port, 'GET', VAULT_PATH, { headers: ok });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true, entries: [] });
    assert.equal('pendingGuides' in r.json, false);
    for (const action of ['approve-guide', 'reject-guide']) {
      r = await httpCall(port, 'POST', VAULT_PATH, { headers: ok, body: { action, id: 'v-1', proposalId: 'p-1' } });
      assert.equal(r.status, 400);
      assert.equal(r.json.error, 'unknown_action');
    }
    assert.equal(existsSync(join(dir, 'vault-proposals.json')), false);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.3.0 client and skill: the guide-proposal UI and the vault_learn instruction are gone; Old vault notes remain', () => {
  const client = readFileSync(join(ROOT, 'client.js'), 'utf8');
  const code = client.replace(/^\s*\/\/[^\n]*$/gm, '');
  for (const gone of ['vault_learn', 'pendingGuides', 'guideProposal', 'approve-guide', 'reject-guide', 'vaultWhenToUse', 'vaultInstructions', 'vaultAgentTitle', 'vaultAgentSub', 'v-btn-guide']) {
    assert.equal(code.includes(gone), false, 'client.js must not carry the retired guide UI: ' + gone);
  }
  for (const kept of ["'data-arya-vault-action': 'old-notes'", "'data-arya-vault-old-notes': 'true'", "'data-arya-vault-old-when': 'true'", "'data-arya-vault-old-instructions': 'true'", "'data-arya-vault-action': 'copy-old-notes'", "'data-arya-vault-action': 'export-old-notes'", "'data-arya-vault-legacy-banner': 'true'"]) {
    assert.ok(client.includes(kept), 'Old vault notes UI missing: ' + kept);
  }
  for (const key of ['vaultOldNotesTitle', 'vaultOldNotesIntro', 'vaultOldCopy', 'vaultOldExport', 'vaultOldBanner']) {
    assert.equal(client.split(key + ':').length - 1, 2, key + ' must be in en and zh');
  }
  const skill = readFileSync(join(ROOT, 'skills/arya-desktop/SKILL.md'), 'utf8');
  for (const gone of ['vault_learn', 'ownerGuide', 'whenToUse`', 'instructions`', 'proposes a note']) {
    assert.equal(skill.includes(gone), false, 'SKILL.md must not teach the retired vault notes: ' + gone);
  }
  assert.ok(skill.includes('vault_list') && skill.includes('vault_fill') && skill.includes('vault_request_login'));
});

function writeText(file, text) {
  // node:fs writeFileSync via a throwaway require-free import
  writeFileSyncShim(file, text);
}
import { writeFileSync as writeFileSyncShim } from 'node:fs';
