// 2.3.1 — the settings page's field tables stay in lockstep.
//
// 2.3.0 added the "Remember browser sessions" switch to the Web lane tab, which reads
// model.field('browserRememberSessions'). The host's SettingsFormModel only knows the
// fields named in the `specs` array the client hands it, and it throws
// "plugin card has no field <name>" for anything else. That throw during render unmounted
// the plugin's settings card: the Plugins -> Computer Use page showed only the host header
// and a blank body. These two checks make the lockstep mechanical, so a new control cannot
// ship without its spec and its default.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const read = (file) => readFileSync(join(ROOT, file), 'utf8');

test('2.3.1 settings fields: every field the settings page renders has a spec in the client specs table (the host model throws on an undeclared field)', () => {
  const client = read('client.js');
  const specsStart = client.indexOf('const specs = [');
  assert.ok(specsStart > 0, 'the client has a specs table');
  const specsSrc = client.slice(specsStart, client.indexOf('];', specsStart));
  const declared = new Set([...specsSrc.matchAll(/(?:boolField|choiceField|intField|textField)\('([a-zA-Z0-9_]+)'/g)].map((m) => m[1]));
  assert.ok(declared.size > 30, 'specs parsed (' + declared.size + ')');

  const used = new Set();
  for (const m of client.matchAll(/model\.field\('([a-zA-Z0-9_]+)'\)/g)) used.add(m[1]);
  for (const helper of ['switchRow', 'segRow', 'numRow', 'valueRow', 'iconCardsRow']) {
    for (const m of client.matchAll(new RegExp(helper + "\\('([a-zA-Z0-9_]+)'", 'g'))) used.add(m[1]);
  }
  const missing = [...used].filter((field) => !declared.has(field));
  assert.deepEqual(missing, [], 'rendered without a spec (host throw: plugin card has no field ...): ' + missing.join(', '));

  // the exact field whose read threw in 2.3.0
  assert.match(specsSrc, /boolField\('browserRememberSessions'\)/, 'the Remember browser sessions switch is declared as a boolean field');
  // 3.0: the rebuilt page reads every field through fieldText()/on(), both built on model.field(name).text
  assert.ok(client.includes("const fieldText = (name) => { try { return model.field(name).text; } catch { return ''; } };"), 'every field read goes through model.field(name).text');
  assert.ok(client.includes("const on = (name) => fieldText(name) === 'true';"), 'switches read their boolean through the model');
  assert.ok(client.includes("on('browserRememberSessions')"), 'the Web lane tab reads Remember browser sessions through the model');
  assert.ok(declared.has('browserRememberSessions'));
});

test('2.3.1 settings defaults: every Config field has an entry in the client defaults table, and browserRememberSessions defaults on', () => {
  const client = read('client.js');
  const index = read('index.js');
  const fields = [...index.matchAll(/^\s{2}([a-zA-Z0-9_]+): z\./gm)].map((m) => m[1]);
  assert.ok(fields.length > 30, 'Config fields parsed (' + fields.length + ')');
  const defaultsStart = client.indexOf('const defaults = {');
  assert.ok(defaultsStart > 0, 'the client has a defaults table');
  const block = client.slice(defaultsStart, client.indexOf('};', defaultsStart));
  const defaults = new Set([...block.matchAll(/([a-zA-Z0-9_]+):/g)].map((m) => m[1]));
  const missing = fields.filter((field) => !defaults.has(field));
  assert.deepEqual(missing, [], 'Config fields missing from the client defaults: ' + missing.join(', '));
  assert.match(block, /browserRememberSessions: true/, 'Remember browser sessions defaults on in the client table (matches index.js)');
});
