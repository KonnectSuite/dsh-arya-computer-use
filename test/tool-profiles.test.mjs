// 3.0 — the tool surface is no longer core-only.
//
// Counts measured on this PC against agent-browser 0.45.1 (MCP tools/list for
// each --tools value): core 36, network 9, state 27, debug 40, tabs 14, react 8,
// mobile 15, webmcp 4, all 161; core,debug 76; core,debug,tabs 80.
// The everyday default is core,debug,tabs: it adds upload, download,
// wait_for_download, pdf, console, errors, clipboard_*, batch, diff_*,
// confirm/deny, record, trace, profiler, inspect, a11y, tab_keep, window_new and
// frame switching to the 36 core tools. Everything else stays one setting away
// (all = 161 adds hover, focus, drag, dblclick, find, get_html/value/attr/count/
// box/styles, is_*, scroll_into_view, wait_for_url/function ...).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_SETTINGS, DEFAULT_BROWSER_TOOLS, BROWSER_TOOL_PROFILES, BROWSER_TOOL_PROFILE_COUNTS, BROWSER_COMBINED_COUNTS,
  normalizeToolProfile, normalizeSettings,
} from '../mcp/settings.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const read = (file) => readFileSync(join(ROOT, file), 'utf8');

test('3.0 tool profiles: the measured counts match the shipped tables, and every profile stays selectable', () => {
  assert.deepEqual([...BROWSER_TOOL_PROFILES], ['core', 'network', 'state', 'debug', 'tabs', 'react', 'mobile', 'webmcp', 'all']);
  assert.deepEqual({ ...BROWSER_TOOL_PROFILE_COUNTS }, { core: 36, network: 9, state: 27, debug: 40, tabs: 14, react: 8, mobile: 15, webmcp: 4, all: 161 });
  assert.deepEqual({ ...BROWSER_COMBINED_COUNTS }, { 'core,debug': 76, 'core,debug,tabs': 80 });
  assert.equal(BROWSER_TOOL_PROFILE_COUNTS['core,debug'], undefined, 'a comma combination is not a single profile name');
  assert.equal(DEFAULT_BROWSER_TOOLS, 'core,debug,tabs');
  assert.equal(DEFAULT_SETTINGS.browserTools, 'core,debug,tabs');
  for (const profile of BROWSER_TOOL_PROFILES) {
    assert.equal(normalizeToolProfile(profile), profile, profile + ' is accepted on its own');
    const saved = normalizeSettings({ browserTools: profile });
    assert.equal(saved.browserTools, profile, profile + ' survives normalization: a profile is never silently widened or narrowed');
  }
  // the defaults alone are what changed; an explicit core is still exactly core
  assert.equal(normalizeSettings({ browserTools: 'core' }).browserTools, 'core');
  assert.equal(normalizeSettings({ browserTools: 'all' }).browserTools, 'all');
  assert.equal(normalizeSettings({ browserTools: 'core,debug' }).browserTools, 'core,debug');
  assert.equal(normalizeSettings({ browserTools: 'all' }).browserTools, 'all');
  // the engine pins are untouched by 3.0
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.dependencies['agent-browser'], '0.45.1');
  assert.equal(pkg.dependencies['agent-desktop'], '1.4.1');
  assert.equal(pkg.version, '3.2.3');
});

test('3.0 tool profiles: the settings page shows every profile with its measured tool count and the token cost note', () => {
  const client = read('client.js');
  assert.ok(client.includes('const PROFILE_COUNTS = { core: 36, network: 9, state: 27, debug: 40, tabs: 14, react: 8, mobile: 15, webmcp: 4, all: 161 };'), 'the page carries the measured single-profile counts');
  assert.ok(client.includes("const COMBO_COUNTS = { 'core,debug': 76, 'core,debug,tabs': 80 };"), 'the page carries the measured combined counts');
  const presets = [
    "id: 'core,debug,tabs', short: 'core,debug,tabs · 80'",
    "id: 'all', short: 'all · 161'",
    "id: 'core', short: 'core · 36'",
    "id: 'core,debug', short: 'core,debug · 76'",
    "id: 'debug', short: 'debug · 40'",
    "id: 'tabs', short: 'tabs · 14'",
    "id: 'network', short: 'network · 9'",
    "id: 'state', short: 'state · 27'",
    "id: 'react', short: 'react · 8'",
    "id: 'mobile', short: 'mobile · 15'",
    "id: 'webmcp', short: 'webmcp · 4'",
  ];
  for (const preset of presets) assert.ok(client.includes(preset), 'preset missing: ' + preset);
  assert.match(client, /toolsPresetEveryday: '[^']+'/, 'en: the everyday preset has a plain-language label');
  assert.match(client, /toolsPresetAll: '[^']+'/, 'en: the everything preset has a plain-language label');
  assert.ok(client.includes('browserToolsSummary'), 'a one-line summary of what the everyday set covers');
  assert.match(client, /Everyday about 16k tokens, Everything about 27k/, 'the token cost is stated in the page');
  assert.match(client, /browsersToolsSummary|browserToolsSummary: '[^']*(80|161)/, 'the summary states the tool counts');
  // the schema description on the host tells the model the same default and totals
  const index = read('index.js');
  assert.ok(index.includes("z.string().default(DEFAULT_BROWSER_TOOLS).description('agent-browser MCP tool profiles"), 'host schema default follows DEFAULT_BROWSER_TOOLS');
  assert.ok(index.includes('Default core,debug,tabs (80 tools in 0.45.1'), 'host schema names the default surface');
  assert.ok(index.includes('all = 161 tools'), 'host schema names the full surface');
});
