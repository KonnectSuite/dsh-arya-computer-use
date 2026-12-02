#!/usr/bin/env node
// Validate index.json against the subset of the market schema this plugin uses.
//
// The host's parser (dsh-plugin-market-index) is not a dependency here, so the
// rules are restated: git entries need an https URL and a full 40-hex commit,
// the newest listed version must match package.json, and — when the commit is
// available locally — it must actually contain that version's package.json.
// (The tag's own tree is one commit later: it carries this listing pointing at
// the code commit, which is what installs.)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const index = JSON.parse(readFileSync(join(root, 'index.json'), 'utf8'));
const problems = [];
const note = (message) => problems.push(message);

if (index.format !== 1) note(`format must be 1, got ${index.format}`);
if (!Array.isArray(index.plugins)) note('plugins must be an array');
const plugin = index.plugins?.find((entry) => entry.name === pkg.name);
if (!plugin) note(`no plugin entry for ${pkg.name}`);

if (plugin) {
  if (!Array.isArray(plugin.versions) || plugin.versions.length === 0) {
    note('versions must be a non-empty array');
  } else {
    const versions = plugin.versions;
    let last = -Infinity;
    for (const entry of versions) {
      if (!/^\d+\.\d+\.\d+$/.test(entry.version ?? '')) note(`bad version: ${JSON.stringify(entry.version)}`);
      if (!Number.isFinite(entry.publishTimestamp)) note(`${entry.version}: publishTimestamp must be a number`);
      if (entry.publishTimestamp < last) note(`${entry.version}: versions are not ascending by publishTimestamp`);
      last = entry.publishTimestamp;
      if (entry.engines?.dsh !== pkg.engines.dsh) note(`${entry.version}: engines.dsh must be ${pkg.engines.dsh}`);
      const source = entry.source;
      if (source?.type === 'git') {
        if (!/^https:\/\/.+/.test(source.url ?? '')) note(`${entry.version}: git url must be https`);
        if (!/^[0-9a-f]{40}$/.test(source.commit ?? '')) note(`${entry.version}: git commit must be 40 lowercase hex chars`);
        if (source.path !== undefined && (typeof source.path !== 'string' || source.path.startsWith('/'))) {
          note(`${entry.version}: git path must be a relative directory`);
        }
      } else if (source?.type !== 'npm') {
        note(`${entry.version}: source.type must be "npm" or "git"`);
      }
    }
    const newest = versions.at(-1);
    if (newest.version !== pkg.version) {
      note(`newest listed version ${newest.version} != package.json ${pkg.version} (run sync-market-index)`);
    }
    if (newest.source?.type !== 'git') {
      note('the newest version must be git-sourced (npm publishing has stopped)');
    } else {
      try {
        const atCommit = JSON.parse(
          execFileSync('git', ['show', `${newest.source.commit}:package.json`], {
            cwd: root,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
          })
        );
        if (atCommit.version !== newest.version) {
          note(`newest entry commit ${newest.source.commit} contains ${atCommit.version}, not ${newest.version}`);
        }
      } catch {
        // A shallow CI checkout may not contain the commit; the shape check still applies.
      }
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`index.json ok: ${plugin.versions.length} versions, newest ${pkg.version} (${plugin.versions.at(-1).source.type})`);