// 3.1.0 rework #5 — no console window may flash while the plugin drives its
// helpers. Regression guard for the runAgentBrowser flash:
// mcp/browser-data.mjs used to start the agent-browser JavaScript launcher
// through process.execPath; the launcher spawns the native binary with
// windowsHide:false, and inside the desktop host (a GUI-subsystem process with
// no console) that allocates a fresh visible console window for every CLI call
// (live-view stream enable/disable, CLI snapshots, browser-data routes).
// runAgentBrowser now starts the native executable directly with
// windowsHide:true; the static scan below fails if any runtime launch drops
// that guarantee.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentBrowserCommand, runAgentBrowser } from '../mcp/browser-data.mjs';
import { browserNativeBinSync } from '../mcp/policy-relay.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const LAUNCHERS = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork'];

// Same length as the input, with comments and quoted literals turned into
// spaces (newlines kept), so only real code is scanned.
function codeOnly(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') { out += ' '; i++; }
      continue;
    }
    if (c === '/' && d === '*') {
      out += '  '; i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i++; }
      out += '  '; i += 2;
      continue;
    }
    // A regex literal such as /'/g may hold a quote: skip it as a unit.
    if (c === '/' && d !== '/' && d !== '*' ) {
      let j = i - 1;
      while (j >= 0 && /\s/.test(src[j])) j--;
      const prev = j >= 0 ? src[j] : '';
      if (!prev || '=(,:[!&|?{};'.includes(prev)) {
        out += c; i++;
        let inClass = false;
        while (i < n) {
          const ch = src[i];
          if (ch === '\\') { out += '  '; i += 2; continue; }
          if (ch === '[') inClass = true; else if (ch === ']') inClass = false;
          if (ch === '/' && !inClass) { out += '/'; i++; break; }
          out += ch === '\n' ? '\n' : ' ';
          i++;
        }
        continue;
      }
    }
    if (c === "'" || c === '"' || c === '`') {
      const q = c;
      out += q; i++;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') { out += '  '; i += 2; continue; }
        out += src[i] === '\n' ? '\n' : ' '; i++;
      }
      if (i < n) { out += q; i++; }
      continue;
    }
    out += c; i++;
  }
  return out;
}

function launchesIn(code) {
  const found = [];
  const re = new RegExp('\\b(' + LAUNCHERS.join('|') + ')\\s*\\(', 'g');
  let m;
  while ((m = re.exec(code))) {
    // A method call such as regex.exec(name) is not a process launch; the
    // runtime files destructure the child_process functions they call.
    if (m.index > 0 && code[m.index - 1] === '.') continue;
    let depth = 0;
    let i = m.index + m[0].length - 1;
    for (; i < code.length; i++) {
      if (code[i] === '(') depth++;
      else if (code[i] === ')') { depth--; if (depth === 0) break; }
    }
    const line = code.slice(0, m.index).split('\n').length;
    found.push({ name: m[1], line, args: code.slice(m.index, i + 1) });
  }
  return found;
}

test('rework5 spawn guard: every child-process launch in the runtime files is hidden (windowsHide:true), never detached, never shell', () => {
  const runtime = ['index.js', ...readdirSync(join(root, 'mcp')).filter((f) => f.endsWith('.mjs')).map((f) => 'mcp/' + f)];
  const problems = [];
  let total = 0;
  for (const rel of runtime) {
    const code = codeOnly(readFileSync(join(root, rel), 'utf8'));
    for (const call of launchesIn(code)) {
      total++;
      if (!/windowsHide\s*:\s*true/.test(call.args)) problems.push(`${rel}:${call.line} ${call.name}() has no windowsHide:true`);
      if (/windowsHide\s*:\s*false/.test(call.args)) problems.push(`${rel}:${call.line} ${call.name}() sets windowsHide:false`);
      if (/detached\s*:\s*true/.test(call.args)) problems.push(`${rel}:${call.line} ${call.name}() is detached (a detached console child gets its own visible window)`);
      if (/shell\s*:\s*true/.test(call.args)) problems.push(`${rel}:${call.line} ${call.name}() uses shell:true (runs through cmd.exe)`);
    }
    if (/detached\s*:\s*true/.test(code)) problems.push(`${rel}: detached:true appears in runtime code`);
    if (/windowsHide\s*:\s*false/.test(code)) problems.push(`${rel}: windowsHide:false appears in runtime code`);
  }
  assert.deepEqual(problems, [], problems.join('\n'));
  assert.ok(total >= 9, `the scanner found the runtime launches (found ${total})`);
});

test('rework5 spawn guard: the shipped helper scripts do not start processes of their own', () => {
  for (const rel of ['scripts/dpapi.ps1', 'scripts/hide-consoles.ps1', 'scripts/windows-takeover.ps1', 'scripts/windows-takeover.cs']) {
    const text = readFileSync(join(root, rel), 'utf8');
    assert.doesNotMatch(text, /Start-Process|Process\.Start|taskkill|cmd\.exe\s*\/c/i, rel + ' must not launch another process');
  }
});

test('rework5 runAgentBrowser: the native agent-browser executable is started directly with windowsHide:true, not through the JS launcher', () => {
  const cmd = agentBrowserCommand(['stream', 'enable', '--json']);
  assert.ok(cmd, 'a command is resolved');
  assert.deepEqual(cmd.args, ['stream', 'enable', '--json'], 'the arguments reach the CLI unchanged, with no launcher script in front');
  const native = browserNativeBinSync();
  if (native) {
    assert.equal(cmd.via, 'native');
    assert.equal(cmd.command, native);
    assert.notEqual(cmd.command, process.execPath, 'never process.execPath: Electron/node would run the launcher that spawns with windowsHide:false');
    assert.ok(existsSync(cmd.command), 'the native executable exists: ' + cmd.command);
    assert.match(basename(cmd.command), /^agent-browser/);
    if (process.platform === 'win32') assert.match(cmd.command, /\.exe$/i, 'on Windows the native executable is started directly');
  } else {
    assert.equal(cmd.via, 'shim', 'the JS launcher is only the fallback when no native binary is installed');
    assert.ok(existsSync(join(root, 'node_modules', 'agent-browser')) === false, 'this checkout has agent-browser installed, so a native path must resolve');
  }
  const source = codeOnly(readFileSync(join(root, 'mcp', 'browser-data.mjs'), 'utf8'));
  const launch = launchesIn(source).find((c) => c.name === 'spawnSync');
  assert.ok(launch && /windowsHide\s*:\s*true/.test(launch.args), 'runAgentBrowser spawnSync is hidden');
});

test('rework5 runAgentBrowser: the native CLI answers a JSON command', () => {
  const r = runAgentBrowser(['state', 'list', '--json'], { timeoutMs: 15000 });
  if (r.unavailable) return; // engine not installed in this checkout
  assert.equal(r.ok, true, 'state list --json succeeds through the native CLI');
  assert.ok(r.json && typeof r.json === 'object');
});
