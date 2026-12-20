// 3.1.0 rework: the plugin's OWN approval prompt (agent_browser_request_approval).
// The person said the native approval card cannot be relied on for a picture, so
// the browser lane asks through this blocking call: the card carries the live
// view / snapshot with the target highlighted, the exact choices "Yes — do it"
// then "No — cancel", a freshness caption, stale Yes off + re-ask, one yes = one
// action, and silence/timeout is never a yes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createLiveHub, APPROVAL_TOOL_DEFINITION, APPROVAL_TOOL_WIRE, APPROVAL_FRESH_MS,
  HELP_TOOL_WIRE, helpOutcomeLine,
} from '../mcp/live-hub.mjs';
import { DEFAULT_SETTINGS } from '../mcp/settings.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const client = readFileSync(join(root, 'client.js'), 'utf8');
const panel = readFileSync(join(root, 'mcp', 'live-panel.html'), 'utf8');
const relay = readFileSync(join(root, 'mcp', 'policy-relay.mjs'), 'utf8');
const index = readFileSync(join(root, 'index.js'), 'utf8');

const pngish = Buffer.from('RIFF....WEBPfakeimagebytes'.repeat(4)).toString('base64');
const tick = () => new Promise((r) => setImmediate(r));

function makeHub(settings = {}, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'arya-appr-'));
  let seq = 0;
  const hub = createLiveHub({
    controlDir: dir,
    getSettings: () => ({ ...DEFAULT_SETTINGS, ...settings }),
    cli: () => ({ ok: false, json: null }),
    ...extra,
  });
  const frame = (at) => hub._test.setFrame({ seq: ++seq, data: pngish, meta: { deviceWidth: 800, deviceHeight: 500 }, at });
  return { hub, dir, frame };
}

const callApproval = (hub, args) => hub.handleApprovalCall({ name: APPROVAL_TOOL_WIRE, agent: { session: { id: 's1' } }, arguments: JSON.stringify(args) });

test('approval: the call raises our own approval prompt with the exact choices in order', async () => {
  const { hub, frame } = makeHub();
  frame(Date.now());
  const call = callApproval(hub, { action: 'Click Submit order on the order page', changes: 'The order is sent to the supplier and cannot be edited afterwards', targetLabel: 'Submit order button', targetX: 412, targetY: 288 });
  const p = hub.publicState('s1').prompt;
  assert.equal(p.kind, 'approval');
  assert.equal(p.reason, 'approval');
  assert.equal(p.title, 'Click Submit order on the order page');
  assert.equal(p.detail, 'The order is sent to the supplier and cannot be edited afterwards');
  assert.deepEqual(p.choices, [{ value: 'yes', label: 'Yes — do it', primary: true }, { value: 'no', label: 'No — cancel' }]);
  assert.equal(p.freshMs, APPROVAL_FRESH_MS);
  assert.deepEqual(p.target, { x: 412, y: 288, label: 'Submit order button' });
  await tick(); await tick();
  const withPic = hub.publicState('s1').prompt;
  assert.ok(withPic.snapId, 'a picture is taken for the approval prompt');
  assert.ok(Number.isFinite(withPic.pictureAt), 'pictureAt is reported for the freshness caption');
  // One yes = one action: yes on a fresh picture resolves Approved and the prompt is gone.
  const ans = hub.answerPrompt(withPic.id, 'yes');
  assert.equal(ans.ok, true);
  assert.equal(hub.publicState('s1').prompt, null);
  const result = await call;
  assert.equal(result.isError, false);
  assert.match(result.content[0].text, /^Approved: the person pressed "Yes — do it"/);
  assert.match(result.content[0].text, /covers only that one action/);
  // the same answer replayed does nothing: one yes = one action
  assert.equal(hub.answerPrompt(withPic.id, 'yes').ok, false);
  assert.equal(hub.publicState('s1').help.line, 'Approved — Yes, do it');
  assert.equal(helpOutcomeLine({ kind: 'approval', answer: 'yes' }), 'Approved — Yes, do it');
  assert.equal(helpOutcomeLine({ kind: 'approval', answer: 'no' }), 'Declined — nothing was approved');
  assert.equal(helpOutcomeLine({ kind: 'approval', answer: 'timeout' }), 'Timed out — nothing was approved');
});

test('approval: No — cancel declines and nothing is approved', async () => {
  const { hub, frame } = makeHub({ snapshotsEnabled: false });
  frame(Date.now());
  const call = callApproval(hub, { action: 'Delete the draft', changes: 'The draft is removed' });
  const id = hub.publicState('s1').prompt.id;
  assert.equal(hub.answerPrompt(id, 'no').ok, true);
  const result = await call;
  assert.match(result.content[0].text, /^Declined: the person pressed "No — cancel"/);
  assert.match(result.content[0].text, /do not do it/i);
  // a help prompt never accepts an approval answer
  const { hub: h2 } = makeHub({ snapshotsEnabled: false });
  const help = h2.handleHelpCall({ name: HELP_TOOL_WIRE, agent: { session: { id: 's1' } }, arguments: { reason: 'approval', prompt: 'Send the message?' } });
  const hid = h2.publicState('s1').prompt.id;
  assert.equal(h2.publicState('s1').prompt.kind, 'request_user_help');
  assert.equal(h2.answerPrompt(hid, 'yes').ok, false, 'a help prompt is not an approval prompt');
  h2.answerPrompt(hid, 'cancel');
  await help;
});

test('approval: a timeout is never a yes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { hub } = makeHub({ helpTimeoutSec: 30, snapshotsEnabled: false });
  const call = callApproval(hub, { action: 'Publish the page' });
  const id = hub.publicState('s1').prompt.id;
  for (const bad of ['done', 'cancel', 'approve', 'yes ', 'true', '']) assert.equal(hub.answerPrompt(id, bad).ok, false, 'bad answer ' + JSON.stringify(bad));
  assert.ok(hub.publicState('s1').prompt, 'a refused answer leaves the prompt open');
  t.mock.timers.tick(30000);
  const result = await call;
  assert.match(result.content[0].text, /^Timed out waiting for the person/);
  assert.match(result.content[0].text, /nothing was approved/);
  assert.match(result.content[0].text, /do not treat silence as a yes/);
  assert.equal(hub.publicState('s1').help.answer, 'timeout');
  assert.equal(hub.publicState('s1').help.line, 'Timed out — nothing was approved');
});

test('approval: a stale picture turns Yes off server-side, a fresh picture asks again and then a new yes counts', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = 1_800_000_000_000;
  const { hub, frame } = makeHub({}, { now: () => clock });
  frame(clock);
  const call = callApproval(hub, { action: 'Click Pay now', changes: 'The card is charged' });
  await tick(); await tick();
  const p = hub.publicState('s1').prompt;
  assert.ok(p.snapId);
  assert.equal(p.pictureAt, clock);
  clock += APPROVAL_FRESH_MS + 1000;
  const stale = hub.answerPrompt(p.id, 'yes');
  assert.equal(stale.ok, false);
  assert.equal(stale.error, 'stale_picture');
  assert.ok(hub.publicState('s1').prompt, 'a stale yes leaves the question open (re-asked, not approved)');
  assert.equal(hub.publicState('s1').prompt.id, p.id);
  // a fresh picture is taken; the question is the same one, waiting for a new deliberate yes
  frame(clock);
  const refreshed = hub.refreshPromptSnapshot(p.id);
  assert.equal(refreshed.ok, true);
  assert.ok(refreshed.prompt.snapId && refreshed.prompt.snapId !== p.snapId);
  assert.equal(refreshed.prompt.pictureAt, clock);
  assert.equal(hub.answerPrompt(p.id, 'yes').ok, true);
  const result = await call;
  assert.match(result.content[0].text, /^Approved:/);
});

test('approval: with snapshots off the card is a text-only approval and still needs an explicit yes', async () => {
  const { hub } = makeHub({ snapshotsEnabled: false });
  const call = callApproval(hub, { action: 'Send the email', changes: 'The email leaves the outbox' });
  const p = hub.publicState('s1').prompt;
  assert.equal(p.kind, 'approval');
  assert.equal(p.pictureAt, null);
  assert.deepEqual(p.choices.map((c) => c.label), ['Yes — do it', 'No — cancel']);
  assert.equal(hub.answerPrompt(p.id, 'done').ok, false);
  assert.equal(hub.answerPrompt(p.id, 'yes').ok, true);
  assert.match((await call).content[0].text, /^Approved:/);
});

test('approval: the tool definition, relay listing and host gate are wired like request_user_help', () => {
  assert.equal(APPROVAL_TOOL_DEFINITION.name, 'agent_browser_request_approval');
  assert.equal(APPROVAL_TOOL_WIRE, 'mcp__arya_browser__agent_browser_request_approval');
  assert.deepEqual(APPROVAL_TOOL_DEFINITION.inputSchema.required, ['action']);
  for (const k of ['action', 'changes', 'targetLabel', 'targetX', 'targetY', 'timeoutSeconds']) assert.ok(APPROVAL_TOOL_DEFINITION.inputSchema.properties[k], k);
  assert.match(APPROVAL_TOOL_DEFINITION.description, /Yes — do it/);
  assert.match(APPROVAL_TOOL_DEFINITION.description, /No — cancel/);
  assert.match(APPROVAL_TOOL_DEFINITION.description, /never a yes/);
  assert.ok(relay.includes("import { HELP_TOOL_DEFINITION, APPROVAL_TOOL_DEFINITION } from './live-hub.mjs'"));
  assert.ok(relay.includes('result.tools.push(APPROVAL_TOOL_DEFINITION)'));
  assert.ok(index.includes('HELP_TOOL_WIRE, APPROVAL_TOOL_WIRE'));
  assert.ok(index.includes('toolName === HELP_TOOL_WIRE || toolName === APPROVAL_TOOL_WIRE'));
  assert.ok(index.includes('liveHub.handleApprovalCall(exec)'));
});

test('approval: the panel renders our own card - Yes before No, target ring, stale Yes off, re-ask (rework #6 quiet card)', () => {
  assert.ok(panel.indexOf('id="p-yes"') > 0 && panel.indexOf('id="p-no"') > panel.indexOf('id="p-yes"'));
  assert.ok(panel.includes('>Yes — do it</button>'));
  assert.ok(panel.includes('>No — cancel</button>'));
  // rework #6 (M3): the red blocked sentence is gone - the pill and the ask say it once
  assert.equal(panel.includes('Arya is blocked — waiting for your approval before it continues.'), false);
  assert.ok(panel.includes("What will change: "));
  assert.ok(panel.includes('id="targethl"'));
  assert.ok(panel.includes('function placeTarget(p)'));
  assert.ok(panel.includes('yes.disabled = stale && !captureFailed;'));
  assert.ok(panel.includes("p.snapError === 'capture_failed'"));
  // rework #6 (M11): no ticking age, no target suffix; the stale sentence turns Yes off
  assert.ok(panel.includes("' is stale — Yes is off. Take a fresh picture.'"));
  assert.ok(panel.includes('>Take a fresh picture</button>'));
  assert.equal(panel.includes(' · Target: '), false, 'target is named by the ring and the ask only');
  assert.ok(panel.includes('Snapshots are off — text-only approval. Yes — do it approves this one action only.'));
  assert.ok(panel.includes("r.error === 'stale_picture'"));
  assert.ok(panel.includes("answer: 'yes'"));
  assert.ok(panel.includes("answer: 'no'"));
  assert.ok(panel.includes('silence is not a yes'));
  assert.ok(panel.includes('const approval = promptKind === \'approval\';'));
  assert.ok(panel.includes('promptKind = p.kind ||'));
});

test('approval: the chat client shows our approval card for agent_browser_request_approval', () => {
  assert.ok(client.includes("key: 'mcp__arya_browser__agent_browser_request_approval', locale: NS }, HelpToolRow)"));
  assert.ok(client.includes("args.prompt || args.title || args.action"));
  assert.ok(client.includes("if (/^Approved:/i.test(s)) return 'Approved — Yes, do it';"));
  assert.ok(client.includes("if (/^Declined:/i.test(s)) return 'Declined — nothing was approved';"));
  // rework #2b: the approval copy lives in the panel card (the outer duplicate header is gone)
  assert.ok(panel.includes('What will change: '));
  assert.ok(panel.includes('Yes — do it') && panel.includes('No — cancel'));
});
