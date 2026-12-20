// 3.1.0 rework #3 tests (Luigi UX-REVIEW-2 blocker R-1, Morgan QA-2): the live picture is
// evidence again. No fixed 118 px strip: the embedded frame is drawn width-fit from the top of
// its box, is 200 px / 236 px while a prompt is open (1280x819 / 1440x980), drops the duplicate
// inline pill/site row and the second thumbnail while a live frame is shown, scrolls an approval
// so the target ring is inside the band, and shows the whole page while the person is in control.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const client = readFileSync(join(root, 'client.js'), 'utf8');
const panel = readFileSync(join(root, 'mcp', 'live-panel.html'), 'utf8');
const docs = readFileSync(join(root, 'docs', '3.1.0.md'), 'utf8');
const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
const P = panel.replace(/\r\n/g, '\n');

// The real ringGeometry function out of the shipped panel.
function loadRingGeometry() {
  const a = P.indexOf('  function ringGeometry(');
  const b = P.indexOf('  function placeTarget(', a);
  assert.ok(a > 0 && b > a, 'ringGeometry found in the panel');
  const body = P.slice(a, b);
  return new Function(body + '\nreturn ringGeometry;')();
}

test('rework3 css: the 118 px strip and 52 px thumbnail cap are gone; responsive heights are set', () => {
  assert.equal(panel.includes('height: 118px'), false, 'no fixed 118 px picture');
  assert.equal(panel.includes('max-height: 52px'), false, 'no 52 px thumbnail cap');
  assert.ok(panel.includes('.embedded .viewport { aspect-ratio: auto; height: 148px; }'), 'no-prompt embedded picture stays 148 px');
  assert.ok(panel.includes('.embedded.has-prompt .viewport { height: 200px; }'), '200 px band while a prompt is open at 1280x819');
  assert.ok(panel.includes('.embedded.tall.has-prompt .viewport { height: 236px; }'), '236 px band at 1440x980');
  assert.ok(panel.includes('.embedded.in-control .viewport { height: 342px; }'), 'whole page while in control at 1280x819');
  assert.ok(panel.includes('.embedded.tall.in-control .viewport { height: 360px; }'), 'whole page while in control at 1440x980');
  const base = P.indexOf('.embedded .viewport { aspect-ratio: auto; height: 148px; }');
  const hp = P.indexOf('.embedded.has-prompt .viewport { height: 200px; }');
  const ic = P.indexOf('.embedded.in-control .viewport { height: 342px; }');
  const thp = P.indexOf('.embedded.tall.has-prompt .viewport { height: 236px; }');
  const tic = P.indexOf('.embedded.tall.in-control .viewport { height: 360px; }');
  assert.ok(base >= 0 && hp > base && ic > hp, 'order: base, has-prompt, in-control');
  assert.ok(thp > hp && tic > thp && tic > ic, 'tall in-control comes after tall has-prompt so it wins');
});

test('rework3 css: the picture is drawn width-fit and the embedded prompt drops the duplicate row and second thumbnail', () => {
  assert.ok(panel.includes('.viewport img { position:absolute; left:0; top:0; width:100%; height:auto;'), 'the picture is width-fit from the top (its own rect is the whole scaled page)');
  assert.equal(panel.includes('object-fit:contain; display:block; user-select:none'), false, 'the picture no longer claims contain while drawing width-fit');
  assert.ok(panel.includes('.embedded .prompt .pphead { display: none; }'), 'duplicate inline pill/site row dropped in the chat card');
  assert.ok(panel.includes('.embedded.has-frame .prompt .snap, .embedded.has-frame .prompt #psnapcap { display: none; }'), 'second thumbnail dropped only while a live picture is shown');
  assert.ok(panel.includes("document.documentElement.classList.toggle('has-frame'"), 'has-frame follows the live picture');
  assert.ok(panel.includes("document.documentElement.classList.add('has-frame')"), 'a frame arriving sets has-frame');
  assert.ok(panel.includes("document.documentElement.classList.toggle('in-control', Boolean(st))"), 'in-control class while the person holds the page');
  assert.ok(panel.includes("document.documentElement.classList.toggle('tall', Number(d.width) >= 1380 || Number(d.height) >= 900)"), 'tall from the host window size');
  assert.ok(panel.includes("if (d.type !== 'arya-live-host') return;") && panel.includes("d.type === 'arya-live-expanded'"), 'listens for the host size and expanded messages');
});

test('rework3 ring: an approval target at (640, 330) sits inside the 200 px band at 1280x819', () => {
  const ringGeometry = loadRingGeometry();
  const W = 650, pw = 1264, ph = 625;
  const r = { width: W, height: W * ph / pw }; // 650 x 321.4 whole scaled page
  const p = { target: { x: 640, y: 330 } };
  const g = ringGeometry(p, r, { width: W, height: 200 }, pw, ph, false);
  // page y 330 shows at 330/625 * 321.4 = 169.7; shift centres it: 169.7 - 100 = 69.7
  assert.ok(Math.abs(g.shift - (330 / 625 * r.height - 100)) < 0.01, 'shift ' + g.shift);
  assert.ok(g.top >= 0 && g.top + 30 <= 200, 'ring inside the band: top ' + g.top);
  assert.ok(Math.abs((g.top + 15 + g.shift) - (330 / 625 * r.height)) < 0.01, 'ring centre is on the target');
  assert.ok(Math.abs(g.left + 28 - (640 / 1264 * W)) < 0.01, 'ring centre x is the target x');
  // the ring was invisible before: contain math put it at y 136 in a 118 px viewport
  assert.ok(g.top + 15 > 0 && g.top + 15 < 200);
});

test('rework3 ring: a target near the top is not scrolled, a target near the bottom scrolls as far as the page allows', () => {
  const ringGeometry = loadRingGeometry();
  const W = 650, pw = 1264, ph = 625, r = { width: W, height: W * ph / pw };
  const top = ringGeometry({ target: { x: 100, y: 40 } }, r, { width: W, height: 200 }, pw, ph, false);
  assert.equal(top.shift, 0, 'page top stays at the top of the band');
  assert.ok(Math.abs(top.top - (40 / 625 * r.height - 15)) < 0.01);
  const low = ringGeometry({ target: { x: 100, y: 600 } }, r, { width: W, height: 200 }, pw, ph, false);
  assert.ok(Math.abs(low.shift - (r.height - 200)) < 0.01, 'scrolled to the bottom of the page only: ' + low.shift);
  assert.ok(low.top >= 0 && low.top + 30 <= 200, 'ring still inside the band: ' + low.top);
  // the ring box is clamped inside the band's bottom edge (top max = height - 30), so its centre can sit up to ~2.2 px above the target
  const diff = Math.abs((low.top + 15 + low.shift) - (600 / 625 * r.height));
  assert.ok(diff <= 2.2, 'ring centre is on the target (within the clamp): ' + diff);
});

test('rework3 ring: 1440x980 gives a 236 px band, and in control the whole page is shown with no shift', () => {
  const ringGeometry = loadRingGeometry();
  const W = 650, pw = 1264, ph = 625, r = { width: W, height: W * ph / pw };
  const g = ringGeometry({ target: { x: 640, y: 330 } }, r, { width: W, height: 236 }, pw, ph, false);
  assert.ok(Math.abs(g.shift - (330 / 625 * r.height - 118)) < 0.01, 'shift ' + g.shift);
  assert.ok(g.top >= 0 && g.top + 30 <= 236);
  const c = ringGeometry({ target: { x: 640, y: 330 } }, r, { width: W, height: 342 }, pw, ph, true);
  assert.equal(c.shift, 0, 'in control the page is shown from the top, whole');
  assert.ok(Math.abs(c.top - (330 / 625 * r.height - 15)) < 0.01);
  assert.ok(r.height <= 342, 'the 342 px control band is at least as tall as the whole scaled page (W 650)');
  assert.ok(680 * ph / pw <= 360, 'the 360 px tall control band is at least as tall as the whole scaled page (W 680)');
});

test('rework3 ring: the ring is clamped inside a small viewport', () => {
  const ringGeometry = loadRingGeometry();
  const g = ringGeometry({ target: { x: 1264, y: 625 } }, { width: 650, height: 321.4 }, { width: 650, height: 200 }, 1264, 625, false);
  assert.ok(g.left >= 0 && g.left + 56 <= 650, 'left ' + g.left);
  assert.ok(g.top >= 0 && g.top + 30 <= 200, 'top ' + g.top);
});

test('rework3 placeTarget: the shipped panel scrolls the picture to the ring and sets the ring from ringGeometry', () => {
  const a = P.indexOf('  function placeTarget(p) {');
  const b = P.indexOf('  function tickApproval()', a);
  assert.ok(a > 0 && b > a);
  const body = P.slice(a, b);
  assert.ok(body.includes('ringGeometry(p, { width: r.width, height: r.height }, vr, pw, ph, controlled)'), 'uses the width-fit geometry');
  assert.ok(body.includes('setFrameShift(g.shift);'), 'scrolls the picture by the computed shift');
  assert.ok(body.includes("el.style.left = g.left + 'px';") && body.includes("el.style.top = g.top + 'px';"), 'sets the ring from the geometry');
  assert.ok(P.includes("if (img && img.style) img.style.top = expanded ? '' : (-frameShift) + 'px';"), 'the picture is moved with style.top only when embedded (expanded uses CSS centring)');
  assert.ok(body.includes('if (!controlled) setFrameShift(0);'), 'leaving the approval puts the picture back at the top');
});

test('rework3 mapPoint: clicks map from the width-fit picture rect (no letterbox math)', () => {
  const a = P.indexOf('  function mapPoint(e) {');
  const b = P.indexOf('  function mark(e) {', a);
  const body = P.slice(a, b);
  assert.ok(body.includes('let x = ((e.clientX - r.left) / r.width) * pw;'), 'x from the picture rect');
  assert.ok(body.includes('let y = ((e.clientY - r.top) / r.height) * ph;'), 'y from the picture rect');
  assert.equal(body.includes('Math.min(r.width / nw, r.height / nh)'), false, 'no contain/letterbox scale');
  assert.equal(body.includes('/ 2, oy'), false, 'no centred letterbox origin');
});

test('rework3 client: the chat frame tells the panel its window size (tall at 1440, band at 1280)', () => {
  assert.ok(client.includes("type: 'arya-live-host'"), 'host size message');
  assert.ok(client.includes('width: window.innerWidth, height: window.innerHeight'), 'the real window size');
  assert.ok(client.includes("frame.addEventListener('load', send)"), 'sent again when the panel loads');
  assert.ok(client.includes("window.addEventListener('resize', send)"), 'sent on resize');
  assert.ok(client.includes('minHeight: 420, maxHeight: 1400'), 'the card still takes the panel measured height');
});

test('rework3 docs: the 118 px strip is no longer described as the design; the ring and heights are documented', () => {
  assert.ok(docs.includes('Rework #3'), 'docs row for rework #3');
  assert.ok(docs.includes('200 px') && docs.includes('236 px') && docs.includes('342 px') && docs.includes('360 px'), 'exact heights');
  assert.ok(docs.includes('width-fit'), 'picture geometry explained');
  assert.equal(docs.includes('118 px picture'), false, 'no stale 118 px wording in docs');
  assert.equal(docs.includes('52 px *When Arya asked*'), false, 'no stale 52 px thumbnail wording in docs');
  assert.ok(changelog.includes('Rework #3'), 'changelog entry');
  assert.equal(/Rework #2c[^\n]*118 px live picture/.test(changelog.replace('Rework #3', '')), true, 'the historical 2c entry stays as history');
});
