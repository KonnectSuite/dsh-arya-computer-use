// 3.1.0 rework #6 tests (Luigi UX spec CU-3.1-UX-NOISE-FULLSCREEN.md, M1–M15):
// the quieter in-chat live browser card — one picture, one state pill, one primary action —
// and Expand to full screen: the same iframe promoted to a full-window overlay, Esc exits only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const client = readFileSync(join(root, 'client.js'), 'utf8');
// Normalize CRLF: the pinned strings below span newlines with \n, and a Windows
// checkout (core.autocrlf=true) hands the file over with \r\n.
const panel = readFileSync(join(root, 'mcp', 'live-panel.html'), 'utf8').replace(/\r\n/g, '\n');
const docs = readFileSync(join(root, 'docs', '3.1.0.md'), 'utf8');
const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
const readme = readFileSync(join(root, 'README.md'), 'utf8');
const readmeZh = readFileSync(join(root, 'README.zh.md'), 'utf8');
const skill = readFileSync(join(root, 'skills', 'arya-desktop', 'SKILL.md'), 'utf8');

/* ------------------------------------------------------------ M1–M4: the noise is gone */

test('rework6 M1–M4: one state pill, no Live chip, no eyebrow, no blocked sentence, no duplicate Take control', () => {
  for (const id of ['id="chip"', 'id="why"', 'id="pblocked"', 'id="p-take"', 'id="ppill"', 'id="psite"']) {
    assert.equal(panel.includes(id), false, 'removed: ' + id);
  }
  assert.equal(panel.includes("$('chip')"), false, 'no chip writes left in the script');
  assert.ok(panel.includes('id="pill"') && panel.includes('.pill.working') && panel.includes('.pill.needs') && panel.includes('.pill.control') && panel.includes('.pill.stopped'), 'the one pill keeps the four tones');
  // truthful pill: capability limits win, then control, reconnecting, prompt, working, stopped
  assert.ok(panel.includes("const pillTxt = shotsOff ? 'Screenshots are off' : liveOff ? 'Snapshots only' : st ? \"You're in control\" : reconnecting ? 'Reconnecting…' : hasPrompt ? (approvalOpen ? 'Needs your approval' : 'Needs you') : (connected || live.wanted) ? 'Agent working' : 'Stopped';"));
  assert.ok(panel.includes("$('pill').textContent = pillTxt;"));
  // a single Take control button exists in the whole file
  assert.equal((panel.match(/>Take control<\/button>/g) || []).length, 1, 'exactly one Take control button in the whole panel');
  assert.equal((panel.match(/id="take"/g) || []).length, 1);
  assert.ok(panel.includes("$('take').textContent = st ? 'Hand back to Arya' : 'Take control';"));
  assert.equal(panel.includes('SIGN-IN NEEDED') || panel.includes('APPROVAL NEEDED'), false);
  assert.equal(panel.includes('Arya is blocked'), false);
});

/* ------------------------------------------------------------ M5, M13: one primary, quiet meta */

test('rework6 M5/M13: approval has one filled primary (Yes) and the countdown is quiet meta', () => {
  assert.ok(panel.includes("$('take').className = 'btn ' + (st ? 'primary' : approvalOpen ? 'ghost' : 'primary');"), 'Take control is quiet in an approval');
  assert.ok(panel.includes('.btn.ghost { background:transparent; border-color:transparent; color:var(--accent); font-weight:600; }'));
  assert.ok(panel.includes('.btn.yes.soft { background:var(--bg); color:var(--ok); border-color:var(--ok); }'), 'approval while in control gets secondary Yes/No');
  assert.ok(panel.includes("$('p-yes').classList.toggle('soft', Boolean(st));"));
  assert.ok(panel.includes("' left · silence is not a yes'"), 'countdown copy');
  assert.equal(panel.includes('"Ends in "') || panel.includes("'Ends in '"), false, 'the wordy Ends in prefix is gone');
  // action order: approval puts Yes first, then No, then the quiet Take control
  assert.ok(panel.includes('.approval #p-yes { order:1; } .approval #p-no { order:2; } .approval #take { order:3; }'));
  assert.ok(panel.includes('.in-control #take { order:1; } .in-control #p-yes { order:2; } .in-control #p-no { order:3; }'));
  // one action row: buttons live in .bar, not inside .prompt
  const a = panel.indexOf('<div class="prompt hidden" id="prompt"');
  const b = panel.indexOf('<div class="bar">', a);
  const c = panel.indexOf('</div>\n  <div class="note-row', b);
  assert.ok(a > 0 && b > a && c > b);
  assert.equal(panel.slice(a, b).includes('<button'), false, 'the prompt block holds the ask only');
  assert.ok(panel.slice(b, c).includes('id="p-yes"') && panel.slice(b, c).includes('id="take"'), 'all action buttons share the one bar');
});

/* ------------------------------------------------------------ M6, M7, M14: paused once, clock only when not live */

test('rework6 M6/M14: one paused line and no timer while in control', () => {
  assert.ok(panel.includes("$('pausedline').classList.toggle('hidden', !(st && !hasPrompt));"), 'the bar paused line only when no prompt footer is open');
  assert.ok(panel.includes("<span class=\"paused hidden\" id=\"pausedline\">Arya is paused — the page is yours. Hands back after 5 min idle.</span>"));
  assert.ok(panel.includes("$('pcount').textContent = promptKind === 'approval' ? '' : ('Arya is paused — the page is yours. Hands back after ' + holdLabel() + ' idle.');"));
  assert.equal(panel.includes('press Hand back to Arya sooner'), false, 'the second paused sentence is gone');
  assert.equal(panel.includes('Arya is paused — the page is yours. Hands back to Arya after'), false, 'the old duplicate wording is gone');
});

test('rework6 M7: Updated HH:MM:SS is hidden while frames flow, shown only when not live', () => {
  assert.ok(panel.includes("$('age').textContent = connected ? '' : (lastFrameAt ? ('Updated ' + hhmmss(lastFrameAt)) : '');"));
  assert.ok(panel.includes("render(); // pill: the single state hint; #age stays hidden while frames flow (M7)"));
  assert.equal(panel.includes("$('chip')"), false);
});

/* ------------------------------------------------------------ M8–M12: tools, header, freshness, privacy */

test('rework6 M8/M9: Snapshot is a header icon; the note field is collapsed behind Add a note', () => {
  assert.ok(panel.includes('aria-label="Take a snapshot" title="Take a snapshot"'));
  const h = panel.indexOf('<header>'), snap = panel.indexOf('id="snap"'), vp = panel.indexOf('id="viewport"');
  assert.ok(h > 0 && snap > h && snap < vp, 'snapshot sits in the header, before the picture');
  assert.equal(panel.includes('>Snapshot</button>'), false, 'no word button');
  assert.ok(panel.includes('class="note-row hidden" id="pnote-row"'));
  assert.ok(panel.includes('id="p-note-toggle" type="button" aria-expanded="false">Add a note</button>'));
  assert.ok(panel.includes("noteOpen = !noteOpen;"));
  assert.ok(panel.includes("$('pnote-row').classList.toggle('hidden', !noteOpen);"));
  assert.equal(panel.includes("$('pnote').value = '';") && panel.indexOf("$('pnote').value = '';") > 0, true, 'note value cleared only after send, never on collapse');
  assert.equal(panel.includes("$('pnote').classList.toggle('hidden', approval)"), false, 'the always-open note field is gone');
});

test('rework6 M10: the header never prints the same string twice', () => {
  assert.ok(panel.includes('function hostAndTitle(live)'));
  assert.ok(panel.includes("host = u.host + (u.pathname && u.pathname !== '/' ? u.pathname : '');"), 'site = host + path only when path is not /');
  assert.ok(panel.includes("const showSecond = Boolean(ht.title) && ht.title !== ht.host && ht.title !== (ht.host || 'Browser');"));
  assert.ok(panel.includes("$('title').textContent = ht.host || 'Browser';"));
  assert.ok(panel.includes("$('site').classList.toggle('hidden', !showSecond);"));
  assert.ok(panel.includes('<div class="dot" aria-hidden="true"><svg'), 'bare outline globe instead of the emoji plate');
  assert.equal(panel.includes('🌐'), false, 'emoji glyph dropped');
});

test('rework6 M11/M12: freshness has no ticking age and no target suffix; privacy is one quiet line with a lock', () => {
  assert.ok(panel.includes("'Picture from ' + at + ' · fresh'"));
  assert.ok(panel.includes("' is stale — Yes is off. Take a fresh picture.'"));
  assert.ok(panel.includes("freshEl.title = Math.round(age / 1000) + ' s ago';"), 'the age lives in the tooltip only');
  assert.equal(panel.includes(' · Target: '), false, 'target suffix removed');
  assert.equal(panel.includes(' s old)'), false, 'no ticking seconds in the stale sentence');
  assert.ok(panel.includes('<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg><span>Arya never sees your password.</span>'), 'quiet privacy line with lock icon');
  assert.ok(panel.includes("const privateLine = !approval && (p.reason === 'login' || p.reason === 'mfa' || p.reason === 'captcha');"));
  assert.ok(panel.includes('.prompt .private { font-size:12.5px; font-weight:500; color:var(--muted);'), 'quiet, not bold green');
  assert.equal(panel.includes('— silence is not a yes') && panel.includes('Ends in'), false);
});

/* ------------------------------------------------------------ M15: Expand to full screen (panel) */

test('rework6 M15 panel: Expand icon, Exit, messages, 48 px top bar, large centred picture', () => {
  assert.ok(panel.includes('id="expand" type="button" aria-label="Expand to full screen" title="Expand to full screen" aria-expanded="false"'));
  assert.ok(panel.includes('id="exit-expand" type="button" aria-label="Exit full screen" title="Exit full screen (Esc)"'));
  assert.ok(panel.includes("window.parent.postMessage({ type: 'arya-live-expand', on: Boolean(on) }, '*')"));
  assert.ok(panel.includes("if (d.type === 'arya-live-expanded') { applyExpanded(Boolean(d.on)); return; }"));
  assert.ok(panel.includes("document.documentElement.classList.toggle('expanded', expanded);"));
  assert.ok(panel.includes('.expanded .card { max-width:none; height:100vh; display:flex; flex-direction:column; background:var(--bg); }'));
  assert.ok(panel.includes('.expanded header { height:48px; min-height:48px; padding:0 16px; flex-wrap:nowrap; gap:8px; border-bottom:1px solid var(--line); }'));
  assert.ok(panel.includes('.expanded #snap, .expanded #expand { display:none; }') && panel.includes('.expanded #exit-expand { display:grid; }'));
  assert.ok(panel.includes('.expanded .viewport { flex:1 1 auto; height:auto !important; min-height:0; aspect-ratio:auto; padding:24px;'));
  assert.ok(panel.includes('.expanded .viewport img { position:absolute; left:50%; top:50%; transform:translate(-50%,-50%);'), 'centred picture on the mat');
  assert.ok(panel.includes('.expanded .viewport.incontrol img { outline:3px solid var(--accent); outline-offset:-3px; }'));
  assert.ok(panel.includes('.expanded.has-prompt .bar { border-top:0; padding-top:4px; }'), 'one bottom control bar');
  assert.ok(panel.includes('@media (max-width: 640px)') && panel.includes('.expanded .site { display:none; }'), 'narrow: title drops, host and pill stay');
  assert.ok(panel.includes('@media (max-height: 520px)'));
  // width-fit formula: w = min(stageW, stageH * frameW / frameH)
  assert.ok(panel.includes('const ar = (nw > 0 && nh > 0) ? (nw / nh) : 1.6;'));
  assert.ok(panel.includes("img.style.width = Math.round(Math.min(stageW, stageH * ar)) + 'px';"));
  // the placeholder is not shrunk while expanded
  assert.ok(panel.includes('if (expanded) return; // the host keeps the chat slot at its pre-expand height'));
});

test('rework6 M15 Esc/focus: Esc exits the overlay only and never hands back; focus and Tab stay inside', () => {
  const a = panel.indexOf("document.addEventListener('keydown', (e) => {");
  const b = panel.indexOf('// ---- input forwarding while in control ----', a);
  const body = panel.slice(a, b);
  assert.ok(body.includes("if (e.key === 'Escape') {\n      if (isExpanded) { e.preventDefault(); e.stopPropagation(); askExpand(false); return; }"), 'Esc in the overlay posts exit only');
  assert.ok(body.indexOf('askExpand(false)') < body.indexOf('handBack()'), 'exit branch comes before handBack and returns');
  assert.equal((body.match(/handBack\(\)/g) || []).length, 1, 'handBack only on the non-expanded in-control path');
  assert.ok(body.includes("if (!isExpanded || e.key !== 'Tab') return;"), 'Tab is trapped while expanded');
  assert.ok(body.includes('items[next].focus();'));
  assert.ok(panel.includes("try { (controlled ? $('viewport') : $('exit-expand')).focus(); } catch (e) { /* ok */ }"), 'focus in: picture in control, Exit otherwise');
  assert.ok(panel.includes("try { $('expand').focus(); } catch (e) { /* ok */ }"), 'focus returns to Expand on close');
});

test('rework6 M15 pointer: clicks and the target ring use the picture rect in the expanded geometry', () => {
  const mp = panel.indexOf('  function mapPoint(e) {');
  const mb = panel.indexOf('  function mark(e) {', mp);
  const mpBody = panel.slice(mp, mb);
  assert.ok(mpBody.includes('let x = ((e.clientX - r.left) / r.width) * pw;') && mpBody.includes('let y = ((e.clientY - r.top) / r.height) * ph;'), 'mapPoint still maps from the picture own rect');
  const pt = panel.indexOf('  function placeTarget(p) {');
  const pb = panel.indexOf('  function tickApproval()', pt);
  const ptBody = panel.slice(pt, pb);
  assert.ok(ptBody.includes("if (document.documentElement.classList.contains('expanded')) {"));
  assert.ok(ptBody.includes('g.left = Math.max(0, Math.min(vr.width - 56, (r.left - vr.left) + tx - 28));'));
  assert.ok(ptBody.includes('g.top = Math.max(0, Math.min(vr.height - 30, (r.top - vr.top) + ty - 15));'));
  assert.ok(ptBody.includes('g.shift = 0;'), 'no scroll shift in the expanded view');
});

/* ------------------------------------------------------------ M15: Expand to full screen (host) */

test('rework6 M15 host: the same iframe becomes a fixed full-window overlay, never reparented or reloaded', () => {
  const a = client.indexOf('    function LiveFrame(');
  const b = client.indexOf('    function outcomeFromText(', a);
  assert.ok(a > 0 && b > a);
  const lf = client.slice(a, b);
  assert.ok(lf.includes('const [expanded, setExpanded] = React.useState(false);'));
  assert.ok(lf.includes("if (e.data.type === 'arya-live-expand') { setExp(Boolean(e.data.on)); return; }"), 'listens for the panel expand button');
  assert.ok(lf.includes("post({ type: 'arya-live-expanded', on: true });") && lf.includes("post({ type: 'arya-live-expanded', on: false });"));
  assert.ok(lf.includes("post({ type: 'arya-live-host', width: window.innerWidth, height: window.innerHeight });"), 're-fits and re-places the ring through the existing size message');
  assert.ok(lf.includes("position: 'fixed', left: '0px', top: '38px', width: '100vw', height: 'calc(100vh - 38px)'"), 'fixed full-window frame style');
  assert.ok(lf.includes('maxWidth: \'none\'') && lf.includes('zIndex: 2147483000'));
  assert.ok(lf.includes("'data-arya-live-slot': 'true', 'data-arya-expanded': expanded ? 'true' : undefined, role: expanded ? 'dialog' : undefined, 'aria-modal': expanded ? 'true' : undefined"), 'dialog semantics + test hook');
  assert.ok(lf.includes("frozenRef.current = boxRef.current || minHeight || 520;"), 'pre-expand height frozen for the placeholder');
  assert.ok(lf.includes("style: expanded ? { height: frozen + 'px', maxWidth: '680px', overflow: 'visible' }"), 'placeholder keeps the chat slot');
  assert.ok(lf.includes("const onKey = (e) => { if (e.key !== 'Escape') return; e.preventDefault(); e.stopPropagation(); setExp(false); };"));
  assert.ok(lf.includes("window.addEventListener('keydown', onKey, true);"), 'capture-phase Esc');
  assert.ok(lf.includes("sib.setAttribute('inert', '')") && lf.includes("sib.setAttribute('aria-hidden', 'true')"), 'rest of the app inert behind the overlay');
  assert.ok(lf.includes('document.documentElement.classList.add(\'arya-live-expanded-open\')'));
  assert.equal(lf.includes('createPortal'), false, 'never portalled/reparented (moving an iframe reloads it)');
  assert.equal(lf.includes('appendChild'), false, 'same iframe stays where React put it');
  assert.equal((lf.match(/<iframe|h\('iframe'/g) || []).length <= 1, true);
  assert.ok(lf.includes('h(\'iframe\', { ref, title: expanded ?'), 'one iframe, only its title and style change');
});

/* ------------------------------------------------------------ docs */

test('rework6 docs: docs, changelog, README en+zh and skill describe the quiet card and Expand', () => {
  assert.ok(docs.includes('Rework #6 changes'));
  assert.ok(docs.includes('Expand to full screen'));
  assert.ok(docs.includes('Esc exits the expanded view only and never hands control back'));
  assert.ok(docs.includes('48 px top bar'));
  assert.ok(docs.includes('one picture · one state pill · one primary action') || docs.includes('one picture, one state pill, one primary action'));
  assert.ok(changelog.includes('Rework #6'));
  assert.ok(readme.includes('Expand to full screen'));
  assert.ok(readmeZh.includes('Expand to full screen'));
  assert.ok(skill.includes('Expand to full screen'));
  assert.ok(skill.includes('never hands the browser back'));
});

test('rework6 fix: expanded picture top is not overridden by the embedded frame shift', () => {
  // Real in-app 1440x980 run found the expanded picture lifted half its height above the stage:
  // placeTarget() wrote inline top:0px while the expanded stylesheet uses top:50% + translate(-50%,-50%).
  assert.ok(panel.includes("if (img && img.style) img.style.top = expanded ? '' : (-frameShift) + 'px';"), 'setFrameShift clears the inline top in expanded mode');
  assert.ok(panel.includes('.expanded .viewport img { position:absolute; left:50%; top:50%; transform:translate(-50%,-50%);'), 'CSS centring stays');
});
test('rework6 fix: expanded mode clears any stale inline top on entry and stays below the app title bar', () => {
  assert.ok(panel.includes("if (expanded) {\n      $('frame').style.top = '';\n      fitExpanded();") || panel.includes("if (expanded) {\r\n      $('frame').style.top = '';\r\n      fitExpanded();"), 'an inline top:0px from the embedded phase cannot shift the expanded picture');
  assert.ok(panel.includes('try { placeTarget(state && state.prompt); } catch (e) { /* restore ring after exit */ }'), 'leaving full screen restores the embedded ring position');
  assert.ok(client.includes("position: 'fixed', left: '0px', top: '38px', width: '100vw', height: 'calc(100vh - 38px)'"), 'full-screen card starts below the 38 px app title bar so nothing is hidden under the window buttons');
});
