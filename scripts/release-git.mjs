#!/usr/bin/env node
// Release this plugin from a git tag — no npm publish.
//
// 1. bump package.json/package-lock.json to <version>
// 2. run the static + pack checks
// 3. commit the release tree and tag it
// 4. regenerate index.json from the tag, commit the listing, and move the tag
//    onto the listing commit so jsDelivr's @latest (newest tag) serves it
// 5. push main + tag, create the GitHub release with the packed tarball
// 6. verify the remote tag and the listing jsDelivr serves
//
// The listing points at the *code* commit (the tag's parent), which is what an
// install fetches; the tag itself carries the updated index.json.
//
// Usage: node scripts/release-git.mjs 1.0.19 [--message "subject"] [--dry-run]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const version = args.find((arg) => /^\d+\.\d+\.\d+$/.test(arg));
const dryRun = args.includes('--dry-run');
const messageIndex = args.indexOf('--message');
const subject = messageIndex >= 0 ? args[messageIndex + 1] : 'GitHub-tag distribution';
const tag = version ? `v${version}` : '';
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');

function run(command, commandArgs, options = {}) {
  const output = execFileSync(command, commandArgs, {
    cwd: root,
    encoding: 'utf8',
    stdio: options.stdio ?? 'pipe',
    shell: options.shell ?? false,
    maxBuffer: 64 * 1024 * 1024,
  });
  // stdio: 'inherit' returns null; only piped output is a string to trim.
  return typeof output === 'string' ? output.trim() : '';
}
function npmRun(npmArgs) {
  return run('npm', npmArgs, { stdio: 'inherit', shell: process.platform === 'win32' });
}
function git(...gitArgs) {
  return run('git', gitArgs);
}
function fail(message) {
  console.error(`release: ${message}`);
  process.exit(1);
}
function notesFor(v) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^##\\s+\\[?${v.replaceAll('.', '\\.')}\\]?\\b`).test(line));
  if (start < 0) return null;
  const end = lines.findIndex((line, index) => index > start && /^##\s/.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim();
}

if (!version) fail('usage: node scripts/release-git.mjs <x.y.z> [--message "..."] [--dry-run]');
if (git('status', '--porcelain') !== '') fail('working tree is not clean');
if (git('branch', '--show-current') !== 'main') fail('release from main');
if (git('tag', '--list', tag) !== '') fail(`${tag} already exists locally`);
if (git('ls-remote', '--tags', 'origin', tag).split(/\r?\n/).some((line) => line.endsWith(`refs/tags/${tag}`))) fail(`${tag} already exists on origin`);
if (pkg.version !== version && !/^\d+\.\d+\.\d+$/.test(pkg.version)) fail('package.json has no usable version');
if (version.localeCompare(pkg.version, undefined, { numeric: true }) < 0) fail(`new version ${version} must not be older than ${pkg.version}`);
const notes = notesFor(version);
if (!notes) fail(`CHANGELOG.md has no "## ${version}" section`);
try {
  run('gh', ['release', 'view', tag]);
  fail(`GitHub release ${tag} already exists`);
} catch (error) {
  // Exit 1 from `gh release view` means "not found", which is what we want.
  if (error.status !== 1) fail(`could not check GitHub releases: ${error.stderr ?? error.message}`);
}

console.log(`release ${tag} from ${pkg.version}`);
console.log(`  commit subject: ${version}: ${subject}`);
if (dryRun) {
  console.log('dry run: preflight passed; nothing changed');
  process.exit(0);
}

let tarball = '';
let checksum = '';
let notesFile = '';
try {
  if (pkg.version !== version) npmRun(['version', version, '--no-git-tag-version', '--ignore-scripts']);
  npmRun(['run', 'check']);
  npmRun(['run', 'verify:package']);

  git('add', '-A');
  // When package.json already carries <version>, the release tree is the tree
  // that was committed before the run (preflight requires it clean); tag that.
  if (git('diff', '--cached', '--name-only') !== '') {
    git('commit', '-m', `${version}: ${subject}`);
  }
  const codeCommit = git('rev-parse', 'HEAD');
  git('tag', '-a', tag, '-m', `v${version}`, codeCommit);
  console.log(`  code commit ${codeCommit}, tagged ${tag}`);

  run('node', ['scripts/sync-market-index.mjs'], { stdio: 'inherit' });
  npmRun(['run', 'verify:index']);
  git('add', 'index.json');
  git('commit', '-m', `index.json: ${version}`);
  const listingCommit = git('rev-parse', 'HEAD');
  git('tag', '-f', '-a', tag, '-m', `v${version}`, listingCommit);
  console.log(`  listing commit ${listingCommit}, tag moved`);

  // Tag first: CI on the main push runs verify:index, which needs the tag to exist.
  git('push', 'origin', tag);
  git('push', 'origin', 'main');

  notesFile = join(root, `.tmp-release-${version}.md`);
  writeFileSync(notesFile, `${notes}\n`);
  const packOutput = run('npm', ['pack', '--json', '--ignore-scripts'], { shell: process.platform === 'win32' });
  // `npm pack --json` prints an array; slice from the first bracket so both shapes parse,
  // and fail loudly instead of packing `undefined`.
  const packText = packOutput.trim();
  const packStart = packText.search(/[[{]/);
  const packEnd = Math.max(packText.lastIndexOf(']'), packText.lastIndexOf('}'));
  const packJson = JSON.parse(packText.slice(packStart, packEnd + 1));
  const packEntry = Array.isArray(packJson) ? packJson[0] : packJson;
  tarball = packEntry?.filename;
  if (!tarball) fail('npm pack --json did not report a tarball filename');
  const bytes = readFileSync(join(root, tarball));
  checksum = `${createHash('sha256').update(bytes).digest('hex')}  ${tarball}`;
  writeFileSync(join(root, `${tarball}.sha256`), `${checksum}\n`);
  run('gh', ['release', 'create', tag, join(root, tarball), join(root, `${tarball}.sha256`), '--title', tag, '--notes-file', notesFile, '--verify-tag'], { stdio: 'inherit' });
  console.log(`  release ${tag}: ${tarball} ${statSync(join(root, tarball)).size} B, sha256 ${checksum.split(' ')[0]}`);

  const remoteTag = git('ls-remote', '--tags', 'origin', tag).split(/\r?\n/).find((line) => line.endsWith(`refs/tags/${tag}`));
  if (!remoteTag) fail(`origin does not list ${tag}`);
  console.log(`  origin ${remoteTag.split(/\s+/)[0]}`);

  const urlFor = (ref) => `https://cdn.jsdelivr.net/gh/KonnectSuite/dsh-arya-computer-use@${ref}/index.json?x=${Date.now()}`;
  let served = null;
  for (let attempt = 1; attempt <= 8; attempt += 1) {
    try {
      const response = await fetch(urlFor(tag));
      if (response.ok) {
        served = await response.json();
        break;
      }
    } catch {
      // jsDelivr can 404 for a moment after a new tag; retry below.
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  if (!served) fail(`jsDelivr did not serve @${tag}/index.json`);
  const newest = served.plugins?.[0]?.versions?.at(-1);
  if (newest?.version !== version) fail(`tag listing serves ${newest?.version}, expected ${version}`);
  console.log(`  jsDelivr @${tag} serves ${newest.version} (${newest.source.type} ${newest.source.commit})`);

  const latest = await fetch(urlFor('latest')).then((response) => (response.ok ? response.json() : null)).catch(() => null);
  const latestVersion = latest?.plugins?.[0]?.versions?.at(-1)?.version;
  console.log(`  jsDelivr @latest serves ${latestVersion ?? '(not readable yet — cache)'}`);
  if (latestVersion !== version) console.log('  note: @latest is cached by jsDelivr; the tag URL above is authoritative');
} finally {
  for (const file of [tarball, tarball && `${tarball}.sha256`, notesFile].filter(Boolean)) {
    if (file && existsSync(join(root, file))) rmSync(join(root, file));
  }
}
console.log(`release ${tag} complete — run the mandatory Dev AryaCode pass (install, ref action, browser page, Esc)`);