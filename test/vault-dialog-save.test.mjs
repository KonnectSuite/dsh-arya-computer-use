// 2.4.2 — the Password vault dialog's Save button did nothing.
//
// 2.4.0 added the "Browser lane" field to the vault dialog and put its check in the
// submit handler — `if (laneBad) { setDialogError(tr('vaultLaneBad')); return; }` — but the
// `const laneBad = ...` that defines it sat lines BELOW that check, after `setBusy(true)`.
// A const read before its declaration throws (temporal dead zone), so `submit` rejected
// with "ReferenceError: Cannot access 'laneBad' before initialization" before it sent
// anything: Save changes (edit) and Save sign-in (add) closed nothing, posted nothing and
// showed no error. The route tests talk to the HTTP route directly; only these cases run
// the dialog's own handler.
//
// The handler is taken out of the shipped client.js text and run in a vm context whose
// globals stand in for the dialog's state — the real handler, not a copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const client = readFileSync(join(ROOT, 'client.js'), 'utf8');

function submitSource() {
  const start = client.indexOf('const submit = async (event) => {');
  assert.ok(start > 0, 'the vault dialog has a submit handler');
  const arrow = client.indexOf('async (event) => {', start);
  const open = client.indexOf('{', arrow);
  let depth = 0;
  let i = open;
  for (; i < client.length; i++) {
    if (client[i] === '{') depth += 1;
    else if (client[i] === '}') { depth -= 1; if (depth === 0) break; }
  }
  assert.equal(depth, 0, 'the submit handler closes');
  return client.slice(arrow, i + 1);
}

function makeSubmit(overrides = {}) {
  const state = { posts: [], errors: [], said: [], closed: 0, loaded: 0, password: '', busy: [] };
  const ctx = {
    busy: false,
    site: 'example.com', username: 'ada.test@example.com', password: '', isEdit: true,
    label: 'Example', instructions: '',
    whenOver: false, instrOver: false, whenClean: 'kb', instrClean: '',
    rememberMe: '', lane: '', laneShared: false,
    editingId: 'v-0123456789ab', editingNeedsPw: false,
    editingOriginal: { when: 'kb', instr: '', remember: '', pending: false },
    tr: (key) => key,
    post: async (payload) => { state.posts.push(payload); return { ok: true }; },
    setDialogError: (message) => { state.errors.push(message); },
    setBusy: (value) => { state.busy.push(value); },
    setPassword: (value) => { state.password = value; },
    closeDialog: () => { state.closed += 1; },
    load: async () => { state.loaded += 1; },
    say: (...args) => { state.said.push(args); },
    ...overrides,
  };
  const fn = vm.runInNewContext('(' + submitSource() + ')', ctx);
  // submit() clears the dialog error first (setDialogError('')), so only the non-empty
  // entries are messages the person would read.
  const shown = () => state.errors.filter(Boolean);
  return { fn, ctx, state, shown };
}

test('2.4.2 vault dialog save: editing an entry posts the update, closes the dialog and reports Saved (the lane check no longer reads laneBad before its declaration)', async () => {
  // The declaration must come before the check in the shipped source.
  const src = submitSource();
  const declared = src.indexOf('const laneBad = !laneShared');
  const used = src.indexOf('if (laneBad) { setDialogError');
  assert.ok(declared > 0 && used > 0, 'laneBad is declared and checked');
  assert.ok(declared < used, 'const laneBad is declared before `if (laneBad)` reads it');
  assert.ok(src.indexOf('const laneTrim =') < used && src.indexOf('const lanePayload =') < used);

  const { fn, state, shown } = makeSubmit();
  await fn({ preventDefault() {} });
  assert.deepEqual(shown(), []);
  assert.equal(state.posts.length, 1);
  assert.equal(state.posts[0].action, 'update');
  assert.equal(state.posts[0].id, 'v-0123456789ab');
  assert.equal(state.posts[0].browserSession, null, 'an entry on its automatic lane posts null (the host drops the key)');
  assert.equal(state.closed, 1);
  assert.equal(state.loaded, 1);
  assert.deepEqual(state.said, [['ok', 'vaultSaved']]);
  assert.deepEqual(state.busy, [true, false]);
});

test('2.4.2 vault dialog save: the Browser lane field travels — a custom name posts as typed, the shared checkbox posts an empty string', async () => {
  const custom = makeSubmit({ lane: 'ms-infor' });
  await custom.fn({});
  assert.deepEqual(custom.shown(), []);
  assert.equal(custom.state.posts.length, 1);
  assert.equal(custom.state.posts[0].browserSession, 'ms-infor');

  const shared = makeSubmit({ lane: 'ignored', laneShared: true });
  await shared.fn({});
  assert.deepEqual(shared.shown(), []);
  assert.equal(shared.state.posts[0].browserSession, '');
});

test('2.4.2 vault dialog save: a lane name that breaks the rules is refused in the dialog before anything is sent', async () => {
  for (const lane of ['not a lane!', 'x'.repeat(65), 'bot-shared']) {
    const bad = makeSubmit({ lane });
    await bad.fn({});
    assert.deepEqual(bad.shown(), ['vaultLaneBad'], lane);
    assert.equal(bad.state.posts.length, 0, lane);
    assert.deepEqual(bad.state.busy, [], lane + ': nothing is marked busy');
  }
});

test('2.4.2 vault dialog save: adding a sign-in posts action add with the password and only sends browserSession when one was chosen', async () => {
  const own = makeSubmit({ isEdit: false, password: 'DummyPass!234' });
  await own.fn({});
  assert.equal(own.state.posts.length, 1);
  assert.equal(own.state.posts[0].action, 'add');
  assert.equal(own.state.posts[0].password, 'DummyPass!234');
  assert.ok(!('browserSession' in own.state.posts[0]), 'own automatic lane: no key posted');
  assert.equal(own.state.closed, 1);
  assert.deepEqual(own.state.said, [['ok', 'vaultSaved']]);

  const custom = makeSubmit({ isEdit: false, password: 'DummyPass!234', lane: 'team-shared' });
  await custom.fn({});
  assert.equal(custom.state.posts[0].browserSession, 'team-shared');

  // The dialog's own pre-checks still win: a missing username posts nothing.
  const empty = makeSubmit({ isEdit: false, password: 'DummyPass!234', username: '  ' });
  await empty.fn({});
  assert.deepEqual(empty.shown(), ['vaultNeedUsername']);
  assert.equal(empty.state.posts.length, 0);
});
