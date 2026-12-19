// 3.1.0 rework tests: the pieces that make the live view usable and the
// approval-with-picture real. Source-level contracts for the chat client and the
// live panel iframe, plus the panel's pointer-coordinate math run for real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const client = readFileSync(join(root, 'client.js'), 'utf8');
const panel = readFileSync(join(root, 'mcp', 'live-panel.html'), 'utf8');

test('rework: the chat client registers the approval-detail picture slot', () => {
  assert.ok(client.includes("ctx.slots.inject('conversation.approval.detail'"));
  assert.ok(client.includes("name: 'conversation.approval.detail'"));
  // the slot already has a default registration at priority 0; a single slot must be shadowed by priority
  assert.ok(client.includes("name: 'conversation.approval.detail', priority: -1 }, ApprovalPicture"));
  // the shadowing detail keeps the built-in command text and adds the snapshot summary
  assert.ok(client.includes("data-arya-approval-command"));
  assert.ok(client.includes("data-arya-snap-what"));
  assert.ok(client.includes("What this is about: "));
  assert.ok(client.includes("root.name === 'terminal_send'"));
  assert.ok(client.includes("'data-arya-approval-picture'"));
  assert.ok(client.includes('function ApprovalPicture(props)'));
  assert.ok(client.includes('typeof useChat === \'function\''));
  assert.ok(client.includes("'/snap-of?callId='"));
  assert.ok(client.includes("· fresh ('"));
  assert.ok(client.includes('not live'));
});

test('rework: the chat client builds the confirm-actions card and hands the call id to the approval card', () => {
  assert.ok(client.includes('function selectConfirmActions(pending)'));
  assert.ok(client.includes("CONFIRM_HEADERS = new Set(['approve this change'"));
  assert.ok(client.includes("priority: -2"));
  assert.ok(client.includes('pending.callId === undefined ? {} : { callId: pending.callId }'));
  assert.ok(client.includes("renderFactorySlot('conversation.approval.card'"));
  assert.ok(client.includes('pending.answer({ answers: [{ id: item.id, selected: [label] }] })'));
});

test('rework: the stock ask_user_question toolview is left to the harness (no key collision)', () => {
  assert.ok(!client.includes("key: 'ask_user_question'"));
  assert.ok(!client.includes('key:`ask_user_question`'));
});

test('rework: desktop rows show a snapshot-only card (no takeover controls)', () => {
  assert.ok(client.includes('function DesktopSnapshot('));
  assert.ok(client.includes("'data-arya-desktop-snapshot'"));
  assert.ok(client.includes("useSnapForCall(callId || '', 'desktop'"));
  assert.ok(client.includes('snapshot only, no takeover'));
  assert.ok(client.includes("const desktop = /^mcp__arya_desktop__/.test(String(toolName || ''));"));
});

test('rework: the settled help row shows who had control instead of "Request ended"', () => {
  assert.ok(client.includes("'data-arya-help-outcome'"));
  assert.ok(client.includes("'You had control · ' + m[1] + ' min · then Arya continued'"));
  assert.ok(client.includes("'Timed out — nothing was approved'"));
  assert.ok(client.includes("'Skipped — nothing was approved'"));
  assert.ok(!client.includes("'Request ended'"));
  assert.ok(client.includes("liveAuthed(LIVE + '/state', tok)"));
});

test('rework: the live panel iframe is auto-sized from the panel (no clipped chrome)', () => {
  assert.ok(client.includes("e.data.type !== 'arya-live-height'"));
  assert.ok(client.includes('function LiveFrame('));
  // the frame height lives in state and is also measured from the same-origin card: a direct style write was
  // reset to the initial 560px on every chat re-render, leaving an inner scrollbar that clipped the header
  assert.ok(client.includes('React.useState(null)'), 'LiveFrame keeps its measured height in state');
  assert.ok(client.includes('contentDocument'), 'LiveFrame measures the same-origin panel card directly');
  assert.ok(client.includes('maxHeight: 1400'), 'the help card may grow tall enough for the approval prompt (no inner scroll)');
  assert.ok(panel.includes('function reportHeight()'));
  assert.ok(panel.includes("type: 'arya-live-height'"));
  assert.ok(panel.includes('flex-wrap:wrap; gap:6px 10px'));
  assert.ok(panel.includes('@media (max-width: 560px)'));
  assert.ok(panel.includes('overflow-x:hidden'));
});

test('rework: the panel queues press before release and sends a move with each press', () => {
  assert.ok(panel.includes('let chain = Promise.resolve();'));
  assert.ok(panel.includes('function enqueue(evt)'));
  const down = panel.indexOf("viewport.addEventListener('pointerdown'");
  const up = panel.indexOf("viewport.addEventListener('pointerup'");
  assert.ok(down > 0 && up > down);
  const block = panel.slice(down, up);
  assert.ok(block.includes("eventType: 'mouseMoved'"));
  assert.ok(block.includes("eventType: 'mousePressed'"));
  assert.ok(block.indexOf("'mouseMoved'") < block.indexOf("'mousePressed'"));
  assert.ok(block.includes('setPointerCapture'));
  assert.ok(panel.includes("viewport.addEventListener('wheel'"));
  assert.ok(panel.includes("viewport.addEventListener('keydown'"));
  assert.ok(panel.includes('viewport.focus()'));
});

// The old mapPoint trusted a viewport from the stream status (1264x625 frame vs a
// 1280x720 status viewport put every click ~48 px low). Run the real function.
function loadMapPoint(frameW, frameH, naturalW, naturalH, rect) {
  const a = panel.indexOf('  function mapPoint(e) {');
  const b = panel.indexOf('  function mark(e) {', a);
  assert.ok(a > 0 && b > a, 'mapPoint found in the panel');
  const body = panel.slice(a, b);
  const fakeImg = { naturalWidth: naturalW, naturalHeight: naturalH, getBoundingClientRect: () => rect };
  const factory = new Function('frameW', 'frameH', '$', body + '\nreturn mapPoint;');
  return factory(frameW, frameH, () => fakeImg);
}

test('rework: a click maps from the frame picture to page coordinates despite letterboxing', () => {
  const rect = { left: 0, top: 0, width: 640, height: 400 };
  // frame 1264x625 shown in a 640x400 box: scale 0.506329, drawn 640 x 316.46, oy = 41.77
  const mapPoint = loadMapPoint(1264, 625, 1264, 625, rect);
  const scale = 640 / 1264;
  const oy = (400 - 625 * scale) / 2;
  const p = mapPoint({ clientX: 200 * scale, clientY: oy + 100 * scale });
  assert.ok(Math.abs(p.x - 200) < 0.02, 'x ' + p.x);
  assert.ok(Math.abs(p.y - 100) < 0.02, 'y ' + p.y);
  // the same page point in the letterboxed top bar clamps to the page edge, not negative
  const top = mapPoint({ clientX: 10, clientY: 2 });
  assert.ok(top.y >= 0 && top.y < 1);
  // a status viewport of 1280x720 must not be used: a click at page (632, 312) is at the picture's middle
  const mid = mapPoint({ clientX: 640 / 2, clientY: oy + (625 / 2) * scale });
  assert.ok(Math.abs(mid.x - 632) < 0.5 && Math.abs(mid.y - 312.5) < 0.5, JSON.stringify(mid));
});

test('rework: a frame whose pixels were capped below the page size still maps to page coordinates', () => {
  // page 1264x625 streamed at 632x312.5 natural pixels (half size), drawn in 640x400
  const rect = { left: 20, top: 10, width: 640, height: 400 };
  const nw = 632, nh = 312.5;
  const mapPoint = loadMapPoint(1264, 625, nw, nh, rect);
  const scale = Math.min(640 / nw, 400 / nh);
  const ox = rect.left + (640 - nw * scale) / 2;
  const oy = rect.top + (400 - nh * scale) / 2;
  const p = mapPoint({ clientX: ox + 300 * scale, clientY: oy + 200 * scale });
  assert.ok(Math.abs(p.x - 600) < 0.05, 'x ' + p.x);
  assert.ok(Math.abs(p.y - 400) < 0.05, 'y ' + p.y);
});

test('rework: the process group cap is lifted for a body that holds the live view', () => {
  assert.ok(client.includes('const LIVE_FIT_CSS'));
  assert.ok(client.includes(':has(iframe[data-arya-live-view])'));
  assert.ok(client.includes('max-height:none!important'));
  assert.ok(client.includes('cursor:pointer}` + LIVE_FIT_CSS;'));
  assert.ok(client.includes("background:#0e0f11}' + LIVE_FIT_CSS),"));
});

test('rework: the panel focuses its viewport without scrolling the header away', () => {
  assert.ok(panel.includes('viewport.focus({ preventScroll: true }); window.scrollTo(0, 0);'));
  assert.ok(!/\n  viewport\.focus\(\);\n/.test(panel));
});
