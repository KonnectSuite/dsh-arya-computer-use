// Arya Computer Use - pending guide proposals (2.3.0 approval layer).
//
// vault_learn never writes the vault. It records a PROPOSAL here, in its own
// file beside vault.json:
//
//   %LOCALAPPDATA%\dsh-plugin-arya-desktop\vault\pending-guides.json
//
//   { "format": 1, "proposals": [ { id, entryId, status, current, proposed,
//       changed, createdAt, expiresAt, decidedAt, decidedBy } ] }
//
// Keeping proposals out of vault.json means the vault store's format-1 shape is
// untouched and a rejected proposal leaves vault.json byte-identical. Only the
// person, through the vault page's approve-guide / reject-guide route, moves a
// proposal out of `pending`. The agent's tool surface has no approve verb.
//
// The text kept here is the same plaintext the vault already holds for that
// entry (whenToUse / instructions): never a password, never logged, never put
// in an error message by this module.

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';

export const PROPOSALS_FORMAT = 1;
export const PROPOSAL_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_DECIDED_PROPOSALS = 20;

export function proposalsFilePath(vaultFile) {
  return join(dirname(vaultFile), 'pending-guides.json');
}

function emptyStore() {
  return { format: PROPOSALS_FORMAT, proposals: [] };
}

export function readProposals(file) {
  if (!existsSync(file)) return emptyStore();
  const raw = readFileSync(file, 'utf8');
  const text = raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw;
  const parsed = JSON.parse(text);
  if (!parsed || parsed.format !== PROPOSALS_FORMAT || !Array.isArray(parsed.proposals)) throw new Error('proposals file is not a format 1 proposal store');
  return parsed;
}

function writeProposals(file, store) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(store, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, file);
  try { chmodSync(file, 0o600); } catch { /* Windows chmod does not change the inherited user-only ACL */ }
}

const isLivePending = (proposal, now) => proposal?.status === 'pending' && Date.parse(proposal.expiresAt) > now;
const tri = (value) => (value === true ? true : value === false ? false : null);

// The proposal a person can still act on for this entry (unexpired pending).
export function pendingProposalFor(entryId, file, now = Date.now()) {
  let store;
  try { store = readProposals(file); } catch { return null; }
  return store.proposals.find((proposal) => proposal.entryId === entryId && isLivePending(proposal, now)) ?? null;
}

// '' | 'pending' | 'rejected' - what the agent sees as guideProposal.
export function proposalState(entryId, file, now = Date.now()) {
  let store;
  try { store = readProposals(file); } catch { return ''; }
  const mine = store.proposals.filter((proposal) => proposal.entryId === entryId);
  if (mine.length === 0) return '';
  if (mine.some((proposal) => isLivePending(proposal, now))) return 'pending';
  // The most recent proposal decides between "rejected" and nothing: an
  // expired, superseded or approved one is not a rejection.
  const last = mine.reduce((a, b) => (Date.parse(b.createdAt) >= Date.parse(a.createdAt) ? b : a));
  return last.status === 'rejected' ? 'rejected' : '';
}

// All live pending proposals, with the entry's display fields joined in.
export function livePendingProposals(entries, file, now = Date.now()) {
  let store;
  try { store = readProposals(file); } catch { return []; }
  const byId = new Map((entries || []).map((entry) => [entry.id, entry]));
  const out = [];
  for (const proposal of store.proposals) {
    if (!isLivePending(proposal, now)) continue;
    const entry = byId.get(proposal.entryId);
    if (!entry) continue; // orphaned: its entry is gone
    out.push({
      id: proposal.id, entryId: proposal.entryId,
      label: entry.label ?? '', site: entry.site, username: entry.username,
      current: { whenToUse: proposal.current?.whenToUse ?? '', instructions: proposal.current?.instructions ?? '', rememberMe: tri(proposal.current?.rememberMe) },
      proposed: { whenToUse: proposal.proposed?.whenToUse ?? '', instructions: proposal.proposed?.instructions ?? '', rememberMe: tri(proposal.proposed?.rememberMe) },
      changed: Array.isArray(proposal.changed) ? proposal.changed.slice() : [],
      createdAt: proposal.createdAt, expiresAt: proposal.expiresAt,
    });
  }
  return out;
}

// Mark any live pending proposal for this entry as superseded (replaced by a
// newer proposal, or by the person's own edit). Returns true when something changed.
export function supersedePendingFor(entryId, file, now = Date.now()) {
  let store;
  try { store = readProposals(file); } catch { return false; }
  let changed = false;
  for (const proposal of store.proposals) {
    if (proposal.entryId === entryId && proposal.status === 'pending') {
      proposal.status = 'superseded';
      proposal.decidedAt = new Date(now).toISOString();
      changed = true;
    }
  }
  if (changed) writeProposals(file, store);
  return changed;
}

// The entry was deleted: its pending proposals can never be applied.
export function orphanPendingFor(entryId, file, now = Date.now()) {
  let store;
  try { store = readProposals(file); } catch { return false; }
  let changed = false;
  for (const proposal of store.proposals) {
    if (proposal.entryId === entryId && (proposal.status === 'pending' || proposal.status === 'expired')) {
      proposal.status = 'orphaned';
      proposal.decidedAt = new Date(now).toISOString();
      changed = true;
    }
  }
  if (changed) writeProposals(file, store);
  return changed;
}

function trimHistory(store) {
  const decided = store.proposals.filter((proposal) => proposal.status !== 'pending');
  if (decided.length <= MAX_DECIDED_PROPOSALS) return;
  const drop = new Set(decided.slice(0, decided.length - MAX_DECIDED_PROPOSALS));
  store.proposals = store.proposals.filter((proposal) => !drop.has(proposal));
}

// Record a new pending proposal (replacing any live pending one for the entry).
export function addPendingProposal(entryId, current, proposed, changed, file, now = Date.now()) {
  const store = readProposals(file);
  for (const proposal of store.proposals) {
    if (proposal.entryId === entryId && proposal.status === 'pending') {
      proposal.status = 'superseded';
      proposal.decidedAt = new Date(now).toISOString();
    }
  }
  const proposal = {
    id: `p-${randomBytes(6).toString('hex')}`,
    entryId,
    status: 'pending',
    current: { whenToUse: current.whenToUse ?? '', instructions: current.instructions ?? '', rememberMe: tri(current.rememberMe) },
    proposed: { whenToUse: proposed.whenToUse ?? '', instructions: proposed.instructions ?? '', rememberMe: tri(proposed.rememberMe) },
    changed: changed.slice(),
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + PROPOSAL_TTL_MS).toISOString(),
    decidedAt: null,
    decidedBy: null,
  };
  store.proposals.push(proposal);
  trimHistory(store);
  writeProposals(file, store);
  return proposal;
}

// Find one proposal by id and decide it. `decide(proposal, store, now)` returns
// the result to return; it may edit the proposal. Writes the file only when the
// proposal's status actually changed.
export function decideProposal(proposalId, file, decide, now = Date.now()) {
  let store;
  try { store = readProposals(file); } catch { return { ok: false, error: 'proposals_unreadable', status: 500, message: 'The pending update could not be read.' }; }
  const proposal = store.proposals.find((item) => item.id === proposalId);
  if (!proposal) return { ok: false, error: 'not_found', status: 404, message: 'That update is no longer waiting.' };
  const before = proposal.status;
  const result = decide(proposal, store, now);
  if (proposal.status !== before) {
    try { writeProposals(file, store); } catch { return { ok: false, error: 'proposals_unwritable', status: 500, message: 'The pending update could not be saved.' }; }
  }
  return result;
}
