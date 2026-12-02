#!/usr/bin/env node
// Static syntax gate for every shipped source file. There is no build step:
// this is the cheapest check that catches a typo before a tag ships.
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const files = [
  'index.js',
  'client.js',
  ...readdirSync(join(root, 'mcp')).filter((name) => name.endsWith('.mjs')).map((name) => join('mcp', name)),
  ...readdirSync(join(root, 'scripts')).filter((name) => name.endsWith('.mjs')).map((name) => join('scripts', name)),
];

let failed = 0;
for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', join(root, file)], { stdio: 'pipe' });
    console.log(`ok   ${relative(root, join(root, file))}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${file}\n${error.stderr?.toString() ?? error.message}`);
  }
}
if (failed > 0) {
  console.error(`${failed} file(s) failed the syntax check`);
  process.exit(1);
}
console.log(`${files.length} files passed node --check`);