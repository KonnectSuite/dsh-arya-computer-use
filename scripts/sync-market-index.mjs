#!/usr/bin/env node
// Regenerate index.json — the market listing this plugin self-registers.
//
// index.js points MARKET_INDEX_URL at this file (jsDelivr serves it from the
// repo), and the README tells users to add it as an install source, so it is a
// public listing of every released version. It is NOT in package.json "files":
// it is a repo artifact, never packed, which is why it is generated here.
//
// Versions come from annotated/lightweight git tags, not npm: a tag v1.2.3 is a
// release, and its commit is what the market pins and installs. Entries whose
// version has no tag (1.0.0, 1.0.1, 1.0.13 predate tagging) stay as npm
// entries so history and downgrades remain truthful.
//
// publishTimestamp is the tag's commit time in unix seconds, matching the
// field's original meaning closely enough for market ordering.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const indexFile = join(root, 'index.json');
const index = JSON.parse(readFileSync(indexFile, 'utf8'));
const dryRun = process.argv.includes('--dry-run');
const check = process.argv.includes('--check');
const REPO_URL = 'https://github.com/KonnectSuite/dsh-arya-computer-use.git';

function git(...args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === 'win32',
  }).trim();
}

const plugin = index.plugins.find((p) => p.name === pkg.name);
if (!plugin) {
  console.error(`index.json has no entry for ${pkg.name}`);
  process.exit(1);
}
const engines = { dsh: pkg.engines.dsh };
const previous = new Map(plugin.versions.map((entry) => [entry.version, entry]));
const tagged = new Map();

for (const tag of git('tag', '--list', 'v*', '--sort=v:refname').split(/\r?\n/).filter(Boolean)) {
  const version = tag.slice(1);
  if (version.includes('-')) continue; // prereleases never reach the listing
  let atTag;
  try {
    atTag = JSON.parse(git('show', `${tag}:package.json`));
  } catch {
    console.error(`${tag} does not resolve to a package.json — refusing to guess`);
    process.exit(1);
  }
  if (atTag.version !== version) {
    console.error(`${tag} contains version ${atTag.version} in package.json — tag/version mismatch`);
    process.exit(1);
  }
  const commit = git('rev-list', '-n', '1', tag);
  if (!/^[0-9a-f]{40}$/.test(commit)) {
    console.error(`${tag} does not resolve to a 40-hex commit (${commit})`);
    process.exit(1);
  }
  tagged.set(version, {
    version,
    publishTimestamp: Number(git('log', '-1', '--format=%ct', tag)),
    source: { type: 'git', url: REPO_URL, commit },
    engines,
  });
}

if (!tagged.has(pkg.version)) {
  console.error(`package.json is ${pkg.version} but no v${pkg.version} tag exists — tag before regenerating the listing`);
  process.exit(1);
}

const versions = [...tagged.values()];
for (const [version, entry] of previous) {
  if (!tagged.has(version)) versions.push(entry);
}
versions.sort((a, b) => a.publishTimestamp - b.publishTimestamp || a.version.localeCompare(b.version, undefined, { numeric: true }));
plugin.versions = versions;

const output = JSON.stringify(index, null, 2) + '\n';
const current = readFileSync(indexFile, 'utf8');

if (check) {
  if (current !== output) {
    console.error('index.json is stale — run node scripts/sync-market-index.mjs');
    process.exit(1);
  }
  console.log(`index.json is current: ${plugin.versions.length} versions, newest ${plugin.versions.at(-1).version}`);
  process.exit(0);
}
if (dryRun) {
  console.log(JSON.stringify(plugin.versions.slice(-3), null, 2));
  console.log(`(${plugin.versions.length} versions total; newest ${plugin.versions.at(-1).version})`);
  process.exit(0);
}

writeFileSync(indexFile, output);
console.log(
  `${pkg.name}: ${plugin.versions.length} versions, newest ${plugin.versions.at(-1).version} (${plugin.versions.at(-1).publishTimestamp})`
);