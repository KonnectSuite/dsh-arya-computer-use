#!/usr/bin/env node
// Prove the published payload is complete before a tag ships.
//
// `files` in package.json is the exact set that reaches a profile, so a file
// that is not listed ships nothing at all — the README/install page then works
// until the first action that needs it. This check packs the tree (dry run),
// then compares the pack against every path the runtime can reach: exports,
// bin, the bundle patch, and the path literals in index.js and mcp/*.mjs.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

function npmPack() {
  const stdout = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    shell: process.platform === 'win32',
  });
  // npm 10/11 print an array; npm 12 prints an object keyed by package name.
  // Try both slices — a truncated array slice is still valid JSON (one object),
  // so require the report to actually carry a `files` array.
  const reports = [];
  const arrayStart = stdout.indexOf('[');
  const arrayEnd = stdout.lastIndexOf(']');
  if (arrayStart >= 0 && arrayEnd > arrayStart) {
    try {
      const parsed = JSON.parse(stdout.slice(arrayStart, arrayEnd + 1));
      if (Array.isArray(parsed)) reports.push(...parsed);
    } catch {
      // not the JSON array (a warning may contain brackets)
    }
  }
  const objectStart = stdout.indexOf('{');
  const objectEnd = stdout.lastIndexOf('}');
  if (objectStart >= 0 && objectEnd > objectStart) {
    try {
      const parsed = JSON.parse(stdout.slice(objectStart, objectEnd + 1));
      reports.push(...(Array.isArray(parsed) ? parsed : Object.values(parsed)));
    } catch {
      // not the JSON object either
    }
  }
  const report = reports.find((entry) => entry && Array.isArray(entry.files));
  if (!report) throw new Error(`npm pack --json printed no file list:\n${stdout}`);
  return report;
}

const packed = new Set(npmPack().files.map((entry) => entry.path.replaceAll('\\', '/')));
const required = new Set();

for (const target of Object.values(pkg.exports ?? {})) {
  const clean = target.replace(/^\.\//, '');
  const star = clean.indexOf('*');
  if (star >= 0) {
    // "./locale/*.json" (and "./locale/*"): every file in the directory ships.
    const dir = clean.slice(0, star).replace(/\/$/, '');
    for (const name of readdirSync(join(root, dir))) required.add(`${dir}/${name}`);
  } else {
    required.add(clean);
  }
}
for (const target of Object.values(pkg.bin ?? {})) required.add(target.replace(/^\.\//, ''));
if (pkg.dsh?.bundle?.patch) required.add(pkg.dsh.bundle.patch.replace(/^\.\//, ''));

// Runtime assets reached through join(HERE, ...) or new URL(..., import.meta.url).
const scanners = ['index.js', ...readdirSync(join(root, 'mcp')).filter((n) => n.endsWith('.mjs')).map((n) => join('mcp', n))];
for (const file of scanners) {
  const source = readFileSync(join(root, file), 'utf8');
  for (const match of source.matchAll(/join\(\s*HERE\s*,\s*((?:'[^']*'\s*,?\s*)+)\)/g)) {
    const parts = [...match[1].matchAll(/'([^']*)'/g)].map((part) => part[1]);
    // HERE is the module's own directory: root for index.js, mcp/ for mcp/*.mjs.
    required.add(relative(root, resolve(join(root, dirname(file)), ...parts)).replaceAll('\\', '/'));
  }
  for (const match of source.matchAll(/new URL\(\s*'([^']+)'\s*,\s*import\.meta\.url\s*\)/g)) {
    required.add(relative(root, resolve(join(root, dirname(file)), match[1])).replaceAll('\\', '/'));
  }
}

// Images embedded in the README must ship with the package, or the market card
// (which previews README images) shows a broken picture.
for (const readme of ['README.md', 'README.zh.md']) {
  const source = readFileSync(join(root, readme), 'utf8');
  for (const match of source.matchAll(/!\[[^\]]*\]\(([^)\s]+)|<img[^>]+src="([^"]+)"/g)) {
    const target = match[1] ?? match[2];
    if (!target || /^[a-z]+:/i.test(target)) continue;
    required.add(target.replace(/^\.\//, ''));
  }
}

const problems = [];
for (const path of [...required].sort()) {
  const full = join(root, path);
  if (!existsSync(full)) problems.push(`missing on disk: ${path}`);
  else if (statSync(full).isDirectory()) {
    // A directory literal ships when at least one packed file lives under it.
    if (![...packed].some((entry) => entry.startsWith(`${path}/`))) problems.push(`directory not in the pack: ${path}`);
  } else if (!packed.has(path)) problems.push(`not in the pack: ${path} (add it to "files")`);
}
for (const path of packed) {
  if (/^(\.tmp|test\/|\.github\/)/.test(path) || path.endsWith('.tgz')) {
    problems.push(`unexpected file in the pack: ${path}`);
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`pack ok: ${packed.size} files, ${required.size} runtime paths all present`);