# Arya Computer Use — Handoff Notes (2026-11-29 release 1.0.17)

## 3.4.0 — yield to the built-in Computer Use (2026-12-31, released as `v3.4.0`)

Released 2026-12-31 as `v3.4.0`: worktree branch `dsh-2427ea15-308e` on top of `4ddae08`,
ff-merged to `main`; the release tree adds the version bump and the regenerated `index.json`.

- Conflict: DSH 0.4+ ships `@deepseek-ai/dsh-cua` (profile row `ui-cua`, GUI "Computer use" →
  switch "Enable computer use"; installed here 0.4.0-rc.2). It drives desktop apps only — **no
  browser control** (its exports carry no browser capability; verified, not assumed). Overlap =
  desktop control only: our 75 `desktop_*` tools vs the built-in `cua` / `cua_run_code` tools.
- Back-off: `index.js` injects the `cuaEnabled` service (dsh-cua provides it as a value-constant-
  true whose availability check is `() => config.enabled.get()`); while the probe is available,
  `syncDesktopLane` withdraws the `arya_desktop` registration from the MCP manager and the
  mount-pass filter skips it; the pure decision is `mcp/lane-backoff.mjs`
  (`desktopLaneSuppressed(builtInEnabled)`). Browser lane, vault, settings, takeover and the live
  hub are never gated. Detection is by injection only — `reflect.get('cuaEnabled')` returns the
  value regardless of the check; it feeds only the status route's `builtInCua.present`.
- Live, both directions, no restart: enabling the built-in withdraws the desktop lane; disabling
  re-registers it.
- Status route: new `builtInCua {present, enabled}` + `mcp.desktopSuppressed`. Settings client:
  header chip "Desktop apps — withdrawn", desktop stats card `idle` + reason, Desktop tab shows
  the withdrawal notice, restart-desktop disabled while suppressed (en + zh).
- Tests: `test/built-in-cua.test.mjs` (14 cases) — decision matrix, withdrawal/restoration, status
  fields, client rendering; `npm test` 325 tests (324 pass, 1 env-guard skip); `npm run check`
  22 files; `verify:package` ok (56 files). Three existing test pins repaired for this change
  (client.js statCard string; two files with machine-specific paths / CRLF panel pins — see
  CHANGELOG).
- Evidence (2026-12-31, Dev AryaCode desktop profile, host http://127.0.0.1:54003): the worktree
  tarball was deployed over the installed copy (backup
  `%TEMP%\arya-cu-installed-backup-20261231-012128`) and the row remounted through the plugin
  manager (`include:arya-computer-use` off/on). Baseline `builtInCua {present:true, enabled:false}`,
  `desktopSuppressed false`, servers `[arya_desktop, arya_browser]`. Enabling the built-in via the
  GUI switch: `builtInCua {present:true, enabled:true}`, `desktopSuppressed true`, servers
  `[arya_browser]`, `arya_desktop` gone from the agent's MCP server list while the built-in's
  `computer-use` skill + `cua_run_code` appeared; browser lane unaffected — `vault_list` returned
  7 entries during suppression; settings page showed "Desktop apps — withdrawn" / "Browser —
  Ready · 82 browser + 4 vault = 86 tools" / desktop card "built-in Computer Use on — Withdrawn".
  Disabling again: `desktopSuppressed false`, servers `[arya_desktop, arya_browser]`, `arya_desktop`
  back in the MCP list, `computer-use` skill gone. No app restart at any point.
- Installed-copy caveat: the profile `package.json` still pins
  `github:KonnectSuite/dsh-arya-computer-use#2d840903…`; the installed copy now holds the worktree
  bytes, so any `pnpm install` / market update reverts the back-off until v3.4.0 is tagged and the
  pin / market updated.
- Release: `npm run release -- 3.4.0` from `main` — version bump, tag `v3.4.0`, `index.json`
  listing commit, GitHub release with tarball + sha256. The installed-copy pin goes through the
  market card once the tag lands (the running copy already holds these bytes).
- Release record (2026-12-31): tag `v3.4.0` → listing commit `afbd629` (code commit `16257e3`);
  GitHub release https://github.com/KonnectSuite/dsh-arya-computer-use/releases/tag/v3.4.0 with
  tarball `aryacode-dsh-plugin-arya-computer-use-3.4.0.tgz` (1,375,197 B), sha256
  `0c500a237f0ffd1f1990e2e450b990cc7d165609df4536dd68ac2ac3e07573d7` — the uploaded asset is
  byte-identical to the local pack. jsDelivr `@v3.4.0/index.json` serves 3.4.0 (git `16257e3`);
  `@latest` still cached at 3.3.0. The release script crashed after the pushes, at the
  `npm pack --json` parse (npm prints an array, the slice assumed an object); the GitHub release
  itself came from the `release.yml` CI run on the tag push, and its auto-generated notes were
  replaced with the CHANGELOG section (`gh release edit --notes-file`). The script's parse is
  fixed in a follow-up commit.

## 2.2.0 — vault entries that introduce themselves (2026-12-17, staged on branch `update/2.2.0-vault-metadata`)

Not released: a local commit on `update/2.2.0-vault-metadata` (from `origin/main` 1471fff); nothing
pushed, tagged, published or installed; `package.json` stays 2.1.0 until the release step.

- Vault entry metadata: `whenToUse` (one line, ≤300) + `instructions` (multiline, ≤4,000 chars /
  40 lines), stored plaintext beside the DPAPI secret, format 1 kept. Legacy `notes` is read as
  `whenToUse` and removed on the next save; `notes` is still accepted as the alias on route/store.
- `publicEntry` = `{id, label, site, username, whenToUse, instructions, createdAt, updatedAt}`.
- Limits enforced in `mcp/vault.mjs`; instructions containing the entry's own password are refused
  (a new password compared directly; the stored one decrypted in memory only when instructions change).
- `mcp/vault-relay.mjs`: `vault_list {query?, session?}`, new `vault_get {id}`, descriptions
  rewritten (proactive rule), `vaultCatalogue()` / `vaultToolsFor(file)` (700-char cap, "+N more"),
  `ownerGuide` in `vault_fill` success results (password step and username-only step).
- `mcp/policy-relay.mjs`: serves `vaultToolsFor()` on the final tools/list page;
  `createListChangedWatcher` (exported) raises `notifications/tools/list_changed` on a vault edit or
  a pixel-tools change (main() timer, 1 s).
- `client.js`: vault block rewritten — 720 px two-column dialog (Label, Site, Username, Password |
  "For your agent": When to use, How to sign in textarea), counters + held Save, inline dialog
  error, card keyword line (`.v-card-when`) and Agent guide chip opening `.v-guide`, search over
  metadata, en + zh strings. `.v-form-grid` is no longer used (kept in the stylesheet harmlessly).
- `skills/arya-desktop/SKILL.md`: frontmatter quoted (valid YAML for yaml@2.9.0), vault-first rule,
  `vault_get` / `ownerGuide`, headed-mode "do not retry" note.
- `index.js`: BUG FIX — `readSkill` awaited the callback-style `node:fs` `readFile`, threw into its
  own catch and the provider returned zero candidates (the skill was never offered on any build);
  now `node:fs/promises` `readFile`. `createSkillProvider` exported for tests.
- Tests: 41 (30 existing + `test/vault-metadata.test.mjs` 11). Three existing assertions updated for
  the new public shape (see CHANGELOG); one pin followed the first dialog field (Label).
- Evidence: `C:\Tools\_arya\cu-2.2.0-shots\` (before = 2.1.0 captures, after = this build),
  `C:\Tools\_arya\cu220\shots.txt` (UI walk), `C:\Tools\_arya\cu220\relay-e2e.txt` (real lane).
- Not done: `README.zh.md` not updated for 2.2.0; no in-app desktop render; no live `vault_fill` page
  run this pass.


## 2.0.0 — thin bridge around the Vercel MCP servers (2026-12-16, staged on branch `update/1.1.0-vault`)

Not released: a local commit on `update/1.1.0-vault` on top of the three 1.1.0 commits (vault,
index, pixelTools). Nothing pushed, tagged or published; the desktop profile is untouched.

- Desktop lane = `agent-desktop mcp` (native `agent-desktop-win32-x64.exe mcp [--headed]`,
  75 `desktop_*` tools), browser lane = `agent-browser mcp` (native, 36 `agent_browser_*` tools
  in `core`), both spawned by the new `mcp/policy-relay.mjs <lane>`. Registered through
  `ctx.mcpManager.register` when the host exposes the MCP manager, else the old
  `ctx.plugin(dsh-mcp-client, …)` rows. `toolLoading`: on-demand (desktop) / eager (browser).
- Policy relay: pixelTools deny-list (`desktop_screenshot`, `agent_browser_screenshot`; off by
  default, refused with `TOOL_DISABLED`, `tools/list_changed` on toggle), vault tools on the
  browser lane, overlay target observation from desktop results, facts files.
- Deleted: `mcp/adapter-server.mjs`, `mcp/quiet-input.mjs`, `scripts/quiet-input.ps1`,
  `scripts/ocr.ps1` (OCR dropped), `mcp/browser-launcher.mjs`; `bin` entry removed.
- Settings: dropped `toolPreset`, `browserToolFlags`, `screenshotDir`, `engineCallTimeoutMs`,
  `leaseRetryBaseMs` (repaired away if a saved config still has them); kept `pixelTools`
  ("Pixel tools (screenshots)"), `headedDefault` = `--headed` at desktop-server start (restart
  the lane through the manager on change), `overlayDefault`, `driverLockEnabled`, browser flags.
- Docs: SKILL.md rewritten short; README/CHANGELOG updated; `package.json` 2.0.0, files list
  gains `mcp/policy-relay.mjs` and the previously missing `mcp/vault-http.mjs`; `index.json`
  drops 1.1.0 and lists 2.0.0 (git, the code commit).
- Chat rows follow the wire names: `client.js` `actionKeys` names all 75 Vercel `desktop_*`
  tools and `browserActionKeys` all 36 `agent_browser_*` tools (incl. `dialog_status` /
  `dialog_accept` / `dialog_dismiss`), so the toolview keys are `mcp__arya_desktop__desktop_*`
  and `mcp__arya_browser__agent_browser_*`; `mcp/activity.mjs` `LABELS` cover all 75 desktop
  tools; `ocrAction` and the dead label keys went. `README.zh.md` and `AGENTS.md` rewritten for
  2.0.0; stale comments in `index.js`, `cordis.patch.yml`, `mcp/vault-relay.mjs` corrected;
  `package-lock.json` root bumped to 2.0.0 with the `bin` entry removed; `docs/PLAN.md` marked
  historical.
- Not verified here: real UIA drive (needs the elevated app session), Chrome auto-launch from the
  bot shell, the settings page render.

## 1.1.0 — password vault + dependency pins (2026-12-16, staged on branch `update/1.1.0-vault`)

Not released: prepared locally on branch `update/1.1.0-vault` from `40cb92d` (main at 1.0.21).
Nothing pushed, tagged or published; the desktop profile is untouched.

- Dependencies: `agent-browser` 0.45.1, `agent-desktop` 1.4.1 (exact pins; `package-lock.json`
  refreshed by `npm install`). Upstream 0.45.1 adds dialog tools and `--observe`, keeps every
  tool name used here; no adapter change. 1.4.1 is a patch release.
- Password vault: `mcp/vault.mjs` (store + DPAPI through `scripts/dpapi.ps1`, CurrentUser;
  file `%LOCALAPPDATA%\dsh-plugin-arya-desktop\vault\vault.json`; no key on disk),
  `mcp/vault-http.mjs` (route `/plugins/arya/vault`: loopback only, same-origin Origin check,
  JSON only, 16 KiB body cap), `mcp/vault-relay.mjs` (tools `vault_list`, `vault_fill`;
  `mcp/browser-launcher.mjs` is now the relay in front of `agent-browser mcp`), `client.js`
  Password vault tab, login paragraph in `skills/arya-desktop/SKILL.md`.
- Host rule for `vault_fill`: current page URL read first; refuse `host_mismatch` unless the
  page host equals the entry site host (or is a subdomain for `*.domain`), with stored scheme,
  port and path prefix honoured; nothing is decrypted or filled on a mismatch.
- Checks: `npm test` 22 pass (22 total, Windows for DPAPI cases); `npm run check` 16 files;
  `npm run verify:package`; `npm run verify:index` (23 versions after the index.json entry).
- Not verified: a live `vault_fill` against a real page. Chrome could not auto-launch from the
  bot shell (`driver_failed_to_start`, exits early even headed / `--no-sandbox`), so the fill is
  covered by the relay tests with a fake agent-browser MCP child, and results are shaped on the
  real agent-browser 0.45.1 MCP `tools/list` (36 core tools) and its result envelope.
- Known gaps: `LegacyCard` (hosts without the primitives catalog) has no vault tab; there is no
  master password (anything running as the Windows user can decrypt the vault); vault tools are
  in the web lane only; no vault activity rows in the chat activity feed.
- Desktop lane UIA-only by default (later commit on the branch): `screenshot` and `ocr` are opt-in
  pixel tools behind the new `pixelTools` setting (default false; Settings -> Plugins -> Computer
  Use -> Pixel tools). While off: not in tools/list under lite or lazy, `tools load` cannot reveal
  them, a direct call answers `TOOL_DISABLED`, `batch` rejects them before anything runs, the
  Screenshot folder row shows off. Toggling sends `notifications/tools/list_changed` both ways;
  facts file gains `pixelTools` and `toolsHidden`.
- Wording fixed (README, SKILL.md, adapter INSTRUCTIONS, click tool description): every click
  names a UIA ref; the `physical: true` fallback clicks that ref's live UIA bounding-rectangle
  centre at raw screen coordinates; no pixel-coordinate click and no tool takes x/y from a
  screenshot; OCR is no longer described as always available.
- `index.json` is unchanged by this pass: the 1.1.0 entry still pins `f8d9b81` (the first 1.1.0
  commit). At release point it at the final code commit, or let sync-market-index regenerate it
  from the tag.

## 1.0.20 — packaging-gate fix-forward (2026-12-02)

1.0.19 shipped with a `verify:package` parser that only understood the object shape npm 12 prints
for `npm pack --json`; npm 10/11 on Node 22/24 print an array, so CI failed at "Packaging
completeness" with `Cannot read properties of undefined (reading 'map')`. 1.0.20 parses both
shapes (verified against an npm 10.9.2 shim). No runtime change; the engine pins are unchanged.
`docs/preview.png` was re-captured from an installed 1.0.20 and now shows v1.0.20.

Released as tag `v1.0.20`: code commit `ca5a2134e6f7bbc994e5856a9458961e877d7515`, listing commit
`e59bd6cae1ccb0e6f692d85f6f535ad60b3d3700`, tarball 339,271 B, sha256
`37d76952dcecc72007331ec0de5dc9160035dcf769a0ed353f87294e0023e534`. CI run `46919922494`
(Node 22 + 24) is green; the tag-time release workflow also passed. jsDelivr `@v1.0.20` serves
1.0.20, and `@latest` was purged so it serves the 1.0.20 listing. The in-app manual pass remains
the one open release-gate item, as for 1.0.19.

## 1.0.19 — distribution moved to GitHub release tags (2026-12-02)

1.0.18 is the last npm release. The artifact is now the repository at tag `v1.0.19`: code commit
`156648ff12efe180f1c48b8621a5706f112d4a6a`, listing commit `0ccf17b2709ce7fe839758d8b9df52e608919144`
(the tag points here so jsDelivr `@latest` serves the new `index.json`; the market entry pins the
code commit). Tarball `aryacode-dsh-plugin-arya-computer-use-1.0.19.tgz` (339,582 B), sha256
`7938d23d19af4ef627fd68170abadb41683412440c7cd30763aa77b35e81596e`, attached to the GitHub release.

Verified: `npm run check` (13 files), `npm run verify:package` (24 files, 18 runtime paths),
`npm run verify:index` (20 versions, newest git), the 59-case mock-engine suite, the toolview
replay, and the 0.45.0 / 1.4.0 live desktop + browser drives listed in the 1.0.19 changelog.
A scratch `pnpm add github:KonnectSuite/dsh-arya-computer-use#v1.0.19` resolved 1.0.19 with
`docs/preview.png` and the adapter present. jsDelivr serves 1.0.19 from both `@v1.0.19` and
`@latest`. Dev AryaCode showed the installed 1.0.19 settings page; `docs/preview.png` was
re-captured from it and again from 1.0.20 (the old shot still said 1.0.10).

Still to record for the release gate: the in-app manual pass (drive one window through a ref, load
one page through the browser lane, Esc stops the takeover) on Dev AryaCode installed from the tag.
The 1.0.19 UI and the engine lanes were verified; the in-app agent loop was not re-run.

Scope: the delivery-honesty work 1.0.16 started, carried to the point where the adapter can
say "the app did nothing" on the apps this user actually drives. Prompted by the 1.0.16 report
(`docs/ftview-tree-activation-report.md`): a posted double-click on a FactoryTalk display item
returned `delivered_unverified / retry:unsafe` while the display never opened, and `select`
returned success while the item stayed unselected.

## What changed (mcp/adapter-server.mjs)

**Activation-role judge.** `ACTIVATION_ROLES = treeitem | listitem | option | documentitem |
tabitem | dataitem`; `CONTAINER_ROLES = window | tab | document | pane`. `elementProbe` reads
the item's `states`, its `selected`, the window title, and `namedContainers` (containers whose
name contains the item's name) — captured before and after the post, and after a consented
physical delivery. `judgeActivation` classifies verified / provable no-op / unobservable;
`finishPosted`, `finishSelection` and `finishKey` are the three setters, and `probeDetail`
records which probe was readable in `data.judge`. Non-activation controls keep the engine's own
answer.

**Verdicts, all `not_delivered` / `retry: safe`** because nothing landed and retrying is
correct: `posted_no_effect`, `selection_no_effect`, `posted_ignored` (the control that received
a posted key has no `WS_TABSTOP` and is not a dialog box — `details.target_class`),
`posted_input_unavailable` (the helper could not start at all — the measured case is `Add-Type`
failing when the profile lives under a path this PowerShell cannot compile from; previously
this surfaced as the misleading "needs physical input").

**Consent escalation.** With `physical: true`, a provable no-op continues in the same call into
the engine's own headed command (`right-click` / `double-click` / `press` / `type`), and the
result is re-judged so a real delivery the app shows is `delivered_verified`. Without consent
nothing physical happens and the refusal names `physical:true`.

**Waits.** `waitPreflight` answers an already-settled wait at once (`data.already`): a
`window-closed` for a window that is gone, a `window-opened` for one that is open. Anything
else goes to the engine unchanged.

**Sheet reads.** `sheetFallbackRead` retries a refused `surface: "sheet"` read against the
dialog window `list_surfaces` named (`data.sheet_fallback`), and says so when no modal is up.

**Smaller.** `surface` no longer offers `menubar` (the engine refuses it on Windows); an
`AMBIGUOUS_TARGET` / `identity_not_unique` refusal suggests narrowing the read; `press` judges
only when the last touched ref lives in the window the key is aimed at, and skips the judgement
for keys that can act elsewhere.

## Live evidence (real engine, real apps, elevated host)

Harness: `.tmp-e2e-harness/desktop-bridge.mjs` (HTTP on :3999 → the workspace adapter in one
session, `LOCALAPPDATA=%TEMP%\dsh-arya-e2e\localappdata`), `.tmp-e2e-harness/matrix.mjs`
(identical case IDs per app).

| Case | FactoryTalk View Studio | Explorer (XAML) | Studio 5000 Logix Designer |
|---|---|---|---|
| double-click, headless | `posted_no_effect` (11.1 s) | `delivered_verified` — title changed (6.7 s) | `delivered_verified` — state changed (7.2 s) |
| select | `selection_no_effect` (12.7 s) | `not_delivered` | `not_delivered` |
| press Enter | `posted_no_effect` (11.7 s) | `posted_no_effect` (4.2 s) | `posted_no_effect` (6.2 s) |
| press Down | `posted_no_effect` (10.9 s) | `posted_no_effect` (5.8 s) | `posted_no_effect` (5.8 s) |
| right-click, headless | `posted_no_effect` (10.2 s) | `posted_no_effect` (2.4 s) | `posted_no_effect` (5.8 s) |
| right-click, `physical:true` | `physical_synthetic` (4.4 s) | — | `physical_synthetic` (5.3 s) |
| double-click, `physical:true` | `delivered_verified` — display opens (13.9 s) | stale ref → honest `not_delivered` | — |
| tree expand / collapse | — | `posted_no_effect` (15.5 s / 8.8 s) | — |

Before the fix the same FactoryTalk case answered `delivered_unverified` with no effect, and
`press` answered `delivered_unverified` for a key that changed nothing. Waits: an already-gone
window answered `already:true` immediately, an already-open one the same, while a genuine
`window-closed` still timed out at 1504 ms of a 1500 ms budget — the pre-flight does not
swallow real waits. FactoryTalk's sheet read with no modal answered `WINDOW_NOT_FOUND` plus the
new "no modal sheet is up" hint.

Mock harness: `.tmp-e2e-harness/run-tests.mjs` — **59 cases, 0 failed** (47 before this
release; the added cases cover settled waits both ways, a wait that must still block, and the
sheet fallback reading the dialog window directly).

## Judgement calls and limits

- Only the activation roles are judged. A `button`'s effect is too varied to prove absent
  cheaply, so it keeps `delivered_unverified` rather than risk a false `not_delivered`.
- The judge costs four engine reads before and four after: 10–15 s on a large MFC tree such as
  FactoryTalk View Studio, 2–7 s on Explorer and Studio 5000. This is the price of an honest
  answer on the roles where silence is the failure mode; it applies to those roles only.
- A name-correlated container check can be fooled by an item whose same-named tab was already
  open before the action; capturing the before set removes that, and the adapter does so. The
  matrix therefore drives displays/items that are not already open.
- Closing an MDI display tab is still unsolved: `press ctrl+f4` `physical:true` delivered but did
  not close it, and the toolbar `Close Display` item clicked semantically did not either.

## Not touched

User's real project (FactoryTalk `AryaMachine`) — read-only drive, nothing saved; the Studio
5000 project driven was a copy (`.tmp-e2e-harness/app3-scratch/LadderReliability.ACD`), never
saved; the user's Explorer windows, Chrome and the AryaCode window were never driven. The
user's earlier `DisplaysImport.txt` Notepad window was never touched.
# Arya Computer Use — Handoff Notes (2026-11-27 desktop-lane review + delivery-honesty fix)

Scope: full review of the desktop lane requested by the user ("desktop use is still not
good … full review … verify everything e2e … right click, left click, double clicks,
keyboard strokes, typing … hard to believe it's the pinned vercel repo"). Engine confirmed
GENUINE pinned `agent-desktop@1.3.1` (node_modules/agent-desktop/bin/agent-desktop-win32-x64.exe,
envelope 2.6; embedded `skills get desktop/platform` match vercel-labs/agent-desktop). The
defect was NOT a swapped engine — it was the adapter's custom posted-WM_* ladder deviating
from Vercel's delivery contract.

## Root cause (what disrupted the Vercel design)
Vercel's interaction reference: "The app is observed to judge delivery, not the accessibility
return code" + fail-closed when no semantic path exists. The adapter instead:
1. Judged posted delivery by `PostMessage`'s queue-accept return â†’ reported `ok:true /
   delivered_unverified / retry:unsafe` even when the app IGNORED the message (WinUI/XAML/
   Electron swallow WM_*). This masked failure as success and trapped the model (may not
   repeat an unsafe delivery, yet nothing happened).
2. `press` had NO `--headed` physical rung and ignored per-call `physical:true` â†’ modifier
   chords to a background window always died (audited FactoryTalk session: STALE_REF "exact
   focus could not be confirmed", hint "Retry with --headed", but the adapter never did).
3. `type` returned `ok:true` even when the WM_CHAR value read-back was EMPTY.
4. Action-name casing mismatch: the engine emits `available_actions` in PascalCase UIA names
   ("SetValue","Select","Toggle","Expand","Collapse","ScrollTo") but every adapter gate compared
   kebab lowercase ('set-value', …). On real apps the headless value-pattern typing rung and the
   click semantic-alternative rung NEVER matched â†’ typing silently fell through to WM_CHAR
   (mangled "Typed E2E"â†’"Typed EEE" on Win11 Notepad) and pattern fallbacks were dead.
5. `right_click`/`double_click` physical rung used `mouse-click --xy` at adapter-computed bounds;
   WinUI textfields expose no live adapter-readable rectangle â†’ `no_live_element_bounds` failure.

## Fixes (mcp/adapter-server.mjs unless noted; all `node --check` OK)
- normalizeAction() before indexNode (~:567); indexNode actions `.map(normalizeAction)`
  (PascalCaseâ†’kebab; already-kebab passes through). Restores headless value-pattern typing +
  semantic alternatives on real apps.
- Posted delivery verification helpers (~:1051-1130): appOfWindow, menuSurfaceIds (matches surface
  type OR title `/menu|popup|context/i` so WinUI "PopupHost" window counts), surfaceIds, newKeys,
  markPostedVerified (â†’delivered_verified), postedNoEffect (ok:false ACTION_FAILED kind
  posted_no_effect, not_delivered/retry:safe, names physical:true remedy).
- enginePointer(name,args,headed) + physicalClick(name,args) (~:1092): physical rung now uses the
  engine's OWN headed `right-click`/`double-click` (resolves clickable point internally â†’ works on
  WinUI with no adapter bounds), falls back to coordinate click; uncertain delivery stops the ladder.
- press dispatch (~:2318): headless engineAction first â†’ ok confirmKeyOnDialog / uncertain stop /
  disabled stop â†’ consent engineAction {headed:true} (physical_synthetic) â†’ postedKey plain keys â†’
  combo+no-consent honest hint naming physical:true. physical:true now honored.
- type dispatch (~:2190): rung1 set-value (value_pattern); rung2 WM_CHAR + value read-back:
  landedâ†’delivered_verified; !landedâ†’no-consent postedNoEffect / consent fall-through to headed type.
- double_click/right_click dispatch (~:2090-2206): posted-first + effect verification (right: new
  menu surface; double: new window/surface) â†’ markPostedVerified; no-effect+consentâ†’physicalClick;
  no-consentâ†’postedNoEffect; three physicalPointer call sites replaced with physicalClick + guards.
- SURFACE_VALUES (~:1629): removed 'menubar' (engine refuses it on Windows INVALID_ARGS).
- annotateRefusal (~:1145): AMBIGUOUS_TARGET/identity_not_unique hint â†’ narrow the read
  (root/find exact:true/longer timeout_ms), not a blind re-snapshot.
- TOOLS descriptions (press gained physical:bool schema; double/right/type/click name the
  observe-to-judge + same-call headed escalation) and INSTRUCTIONS updated to match.
- skills/arya-desktop/SKILL.md: type/verify steps, click-ladder table, "Delivery honesty"
  paragraph, double/right native-headed rung + PopupHost note, physical-last-rung rule.

## Verification
- MOCK-engine e2e harness `.tmp-e2e-harness/run-tests.mjs` (fake agent-desktop + mock
  quiet-input.ps1, JSON-RPC drive of the edited adapter): **47 passed / 0 failed**. Covers
  press headless-fail+consentâ†’headed, combo+no-consentâ†’honest refusal, plain Enterâ†’post_message;
  type value_pattern / WM_CHAR-landed verified / ignored+consentâ†’headed / ignored+no-consentâ†’
  posted_no_effect; right_click posted+menuâ†’verified, no-menu+consentâ†’headed right-click,
  no-menu+no-consentâ†’posted_no_effect, NO-bounds+consentâ†’native headed; double_click posted+windowâ†’
  verified, nothing-observableâ†’honest unverified, NO-bounds+consentâ†’native headed; click regression.
- LIVE e2e on REAL Win11 Notepad (elevated; pwsh now High IL under danger-full-access so the real
  engine lease validates directly). `.tmp-e2e-harness/live-driver.mjs`â†’live-result.json and
  live-driver2.mjsâ†’live-result2.json: set_valueâ†’"Hello E2E 123" delivered_verified; clear verified;
  typeâ†’value_pattern delivered_verified post_state.value="ABC 123 xyz" (ValuePattern.SetValue
  semantic_api verified:true); press enter posted + ctrl+a consent headed ok; click File menuitem
  semantic ok; **right_click consentâ†’physical_synthetic AND opened "PopupHost" context-menu window**;
  **double_click consentâ†’physical_synthetic delivered** (no more no_live_element_bounds).
- `.tmp-e2e-harness/probe-rightclick.mjs`â†’probe-rightclick.json (real engine, authoritative):
  right-click HEADLESS semantic on WinUI textfield = POLICY_DENIED supported_action (no semantic
  context-menu action) â†’ posted-first correct; double-click --headed = ok physical_synthetic
  SendInput.click; right-click --headed = ok physical_synthetic + PopupHost menu. Confirms the
  native-headed redesign is the faithful Vercel delivery path.
- Disposable target was a NEW "Untitled/ABC 123 xyz - Notepad" window (w-10618122). Win11 Notepad is
  multi-window SINGLE process: it shares pid 12708 with the user's "DisplaysImport.txt" window
  (w-8391006). Drivers scoped to the new window only; cleanup SKIPPED (shared pid) — user data never
  touched. That disposable window is still open; do NOT kill pid 12708.

## Secondary lanes reviewed — SOUND (no change needed)
client.js rule-9 toolview keying intact (per-lane prefixes, no bare keys); mcp/browser-launcher.mjs
nativeBin engine-anchored createRequire resolves @agent-browser/cli-win32-x64-msvc (rule 4);
index.js host wiring clean (mountMcpServers, ensureEngines, toolCallTimeoutMs 315000). The defect
was concentrated in the adapter posted-input ladder + press, not host/client/browser.

## Release 1.0.16 — Gate 2 verified on Dev AryaCode (2026-11-27)
Version bumped 1.0.15 â†’ **1.0.16**; CHANGELOG.md entry added; `npm pack --ignore-scripts` â†’
`.tmp-e2e-harness/aryacode-dsh-plugin-arya-computer-use-1.0.16.tgz` (187203 bytes, 23 files,
**sha256 788f7998c0d730cae8f362f9c1074aa8861ba94774d8a80ae80be80633b6288a**).
Dev build: C:\Users\KNPhu\AryaCode\KonnectSuite\AryaCode (start:desktop, --skip-build); dev home
%LOCALAPPDATA%\AryaCode-dev\home (signed in). Installed via pnpm remove + add file:<tarball> into
profiles\desktop (natives reused from store: agent-desktop-win32-x64.exe + @agent-browser/cli-win32-x64-msvc).
Gate 2 evidence (all five):
1. GET http://127.0.0.1:3081/dsh-market/installed â†’ activation.state **live**, diagnostics.findings **[]**,
   brokenPlugins {}. /plugins/arya/status â†’ version 1.0.16, mcp.mounted true, desktop toolsExposed 30,
   engineVersion 1.3.1, browser nativeMode platform-package.
2. Surface rendered + screenshot: drove dev window to Plugins â†’ Computer Use â†’ settings page showing
   **Arya Computer Use v1.0.16** (Desktop lane / Takeover / Progress overlay / Web lane / Status tabs;
   tool preset "lite Â· all 30"). Screenshots shot-1795834792246 / -828495 / -858758.png.
3. Feature e2e on the INSTALLED bytes (`.tmp-e2e-harness/live-driver3.mjs` â†’ gate2-result.json):
   desktop set_value "Release 1.0.16 OK" â†’ delivered_verified (read-back matches); right_click(physical)
   â†’ physical_synthetic AND opened "PopupHost" context-menu window; press ctrl+a(physical) headed ok.
   Browser lane agent_browser_open https://example.com â†’ browserLaunched, get_title "Example Domain".
   Esc-stop takeover code UNCHANGED this release (prior run-21 Esc-stop evidence stands).
4. Dev stderr free of 'did not activate' / 'import failed' / 'duplicate factory' / 'failed to load'
   (only the benign boot-time 'dsh-desktop:mandatory-status' IPC timing notice).
5. Restart clean: stopped dev electron (checkout electron.exe only), relaunched same profile â†’
   activation.state live, diagnostics.findings [], status version 1.0.16 / 30 tools again.
Published via `node ../dsh-arya-market/scripts/release-plugin.mjs --dir ../dsh-arya-computer-use`
(npm publish â†’ index.json regen â†’ v1.0.16 tag â†’ GitHub release â†’ catalogue reconcile + parity).
The earlier hot-copy into the main profile is superseded by the published 1.0.16; the main AryaCode
still needs a restart to load it (adapter is in-process).

### Live drive of FactoryTalk View Studio on the RELEASED 1.0.16 bytes (2026-11-27, user request)
Ran the released `mcp/adapter-server.mjs` (= 1.0.16) against the real pinned engine, elevated, via a
persistent stdioâ†’HTTP bridge (`.tmp-e2e-harness/ftview-bridge.mjs`, one session so refs stay valid).
Launched `C:\Program Files (x86)\Rockwell Software\RSView Enterprise\VStudio.exe` (pid 39044) and drove
the real industrial WPF/Win32 app — the audited session's actual target. **No project opened or
modified** (New/Open dialog cancelled; only the startup dialog + display-editor toolbox driven; settings
restored afterwards). Results, all on real FTView:
- `select` "View Machine Edition" â†’ SelectionItemPattern.Select, semantic_api, **verified:true**.
- `click` Continue â†’ semantic click opened the New/Open Machine Edition Application dialog.
- `expand`/`collapse` the application combobox â†’ ExpandCollapsePattern, **verified:true** — the audited
  AMBIGUOUS_TARGET tree/combobox problem area, clean here.
- `set_value` toolbox search field = "Button" â†’ `get value` read-back "Button" (headless value_pattern
  typing works on FTView; the PascalCaseâ†’kebab normalizeAction fix in action).
- `right_click`(physical:true) â†’ posted could not deliver â†’ **native headed escalation opened a real
  "Context" menu (w-5246560, type=menu, 11 items: Undo/Cut/Copy/Paste/Delete/Select All/…)**. The fix
  works on real industrial software, not just the WinForms fixture.
- `press ctrl+a`(physical:true) â†’ **headed escalation delivered** (modifier chord — the audited failure
  area where headless press to a background window died).
- `double_click`(physical:true) â†’ posted could not deliver â†’ **native headed SendInput.click succeeded**.
- `toggle` "Highlighting on" checkbox â†’ TogglePattern.Toggle, **verified:true**; toggled back; `clear`
  search field â†’ delivered_verified, value "".
Screenshot: `.tmp-e2e-harness/ftview-localappdata/dsh-plugin-arya-desktop/screenshots/shot-1795837938635.png`
(main shell, toolbox restored, status "Ready"). Snapshot dumps ftview-snap1/2/3.json. This re-confirms
the audited modifier-combo + tree-expand + right-click cases against the fixed, released adapter.

---

# Arya Computer Use — Handoff Notes (2026-11-07 ~01:10)

Repo: C:\Users\KNPhu\AryaCode\KonnectSuite\dsh-arya-computer-use (git main, pushed; latest commit 16b940a).
Bundle: @aryacode/dsh-plugin-arya-computer-use 0.1.0, installed via plugin_manager install_bundle (link: source — keep checkout in place). Restart required to apply row changes.

## Goal (evolution)
Replace dsh-computer-use-win (wincu) fully (user decision m00113): agent-desktop UIA engine behind a Lite-16 MCP adapter + agent-browser web lane + wincu-parity takeover UI, published as KonnectSuite package. Headless default â†’ flipped to headedDefault:true per user Phase-0 acceptance. NO subagents ever (user m01014: "No subagents. you are a local LLM and we dont have the resources").

## Hard constraints
- Host MUST run elevated (Administrator) — interaction lease C:\ProgramData\agent-desktop\<SID>\interaction.lock needs protected DACL; non-elevated â†’ INTERNAL 'lock directory is not trustworthy: Access is denied. (os error 5)' kind=lease_directory_untrusted.
- No AGENT_DESKTOP_HOME override to %LOCALAPPDATA% (AppContainer ACEs fail engine private-DACL check 'private file DACL grants an untrusted principal'); use engine default ~/.agent-desktop. Adapter's own dir %LOCALAPPDATA%\dsh-plugin-arya-desktop\screenshots is fine.
- MCP stdio rows must NOT use npx (.cmd shim â†’ Connection closed). Use node + absolute bin path (agent-browser.js) — fixed commit 8fc93ab.
- Windows foreground lock: SetForegroundWindow/AppActivate from background CLI fails; headed mouse-click at window center promotes the window (ensureForeground in adapter). Headed type needs frontmost.
- Snapshots are session-scoped: runCli sets env AGENT_DESKTOP_SESSION after `session start --cursor` (id run-<ts>-<rand>).
- MCP tool results MUST be {content:[{type:'text',text:JSON.stringify(envelope)}]} — raw envelopes render as '(tool returned no model-visible content)' — fixed commit 16b940a (.then out.content check in dispatch).
- screenshot CLI: PATH is POSITIONAL. wait flag --timeout. find --role uses snapshot role names (textfield/button/tabitem/listitem). WinRT OCR via scripts/ocr.ps1 needs FullLanguage powershell.exe + canonical Await MakeGenericMethod pattern.
- wincu row mcp-dsh-computer-use-win stays enabled until Phase 3 retirement (user decisions in b8/b48).

## File status (all node --check verified unless noted)
- mcp/adapter-server.mjs ~485L âœ… — Lite-16 MCP stdio adapter; serial enqueue; polls %LOCALAPPDATA%\dsh-plugin-arya-desktop\control\settings.json 1s (headedDefault/overlayDefault); effectiveHeaded()=override??default; tools {operation:'headed'|'overlay'} toggles per-conversation; ensureForeground promote; ocr; session_end = session end + gc.
- mcp/settings.mjs ~85L âœ… trimmed wincu settings (progressOverlay*+indicator*+shortcuts+tokens + headedDefault/overlayDefault/driverLockEnabled:true).
- mcp/takeover.mjs âœ… renamed: env ARYA_CONFIG_FILE/ARYA_STATE_FILE/ARYA_ACTIVITY_FILE/ARYA_LAYOUT_FILE, eventName Local\DSH-ARYA-<uuid>; spawns powershell scripts/windows-takeover.ps1 (copied wincu .ps1+.cs 86562B unmodified — edge glow/banner/progress/Esc kill).
- mcp/activity.mjs âœ… NEW ~250L: host-side publisher; hooks tools/execute+session/event+assistant-stream; DRIVER LOCK (driverLockEnabled â†’ throw COMPUTER_USE_BUSY for non-driver session); writes activity.json {active,sessionId,turn,indicator,expiresAt:now+5000,progress,lingerUntil}; readableAbort â†’ COMPUTER_USE_STOPPED_IN_DSH.
- index.js ~430L âœ… rewritten: skill provider (rank 350) + Config volatile schema (~standard repair wrapper) + settings.register('arya-computer-use',{applies:'live'}) modern+legacy paths + control dir files + TakeoverControl wiring + installActivity + applySettingsâ†’atomicJson(settings.json) (NO connection.update needed — adapter polls) + 250ms overlay-layout poll + entry-options drift sync + webServer GET /plugins/arya/status loopback-only.
- client.js REWRITTEN fresh slim (~430L, arya- prefix, NS 'aryaComputerUse.settings', kind 'arya-series', prefixes mcp__arya_desktop__, Lite-16 actionKeys, sections: indicator/progress/behavior(headedDefault/overlayDefault/driverLockEnabled)/stop; slots settings.section 'computer-use' order 16 + plugins.item/settings.plugin.item id 'arya-computer-use'; configForms.get('arya-computer-use') + settingsScope.bind namespace 'arya-computer-use'; mount() 4-path savePatch). Ã¢Å¡ Ã¯Â¸Â node --check FAILS at client.js:369 (MouseToolRow return) 'SyntaxError: missing ) after argument list' — caret at `inspect && h('button'`. FIX PENDING: paren balance in MouseToolRow return; intended tree = details>[style,summary(mouseIcon,label,state),activityBody, inspect?button]. Restructure into multi-line, re-check.
- package.json âœ… dsh.client{platform:'web',inject:['@deepseek-ai/dsh-client-locale','@deepseek-ai/dsh-client-ui-settings']} + ./client export + files list updated; takeover.ps1 stub deleted.
- cordis.patch.yml: row1 arya-computer-use plugin, row2 mcp-arya-desktop (node adapter abs path), row3 mcp-arya-browser (node agent-browser.js mcp) — DEV rows, replace with npx after publish.

## Done & verified earlier
Phase 0 eval battery accepted (m00220 'proceed'), spike removed. Phase 1 in-host drive test PASSED both lanes: Notepad type delivered_verified, ocr word rects, save-dialog Don't Save click; example.com open/snapshot/screenshot; batch 3-step; Lite-16 registered. Skill provider works in NEW sessions (this session predates install — 'skill arya-desktop unknown' expected). Overlay rendered:true needs unconfined host parent (sandbox pwsh named-pipe EPERM â†’ rendered:false is boundary, not bug) — verify Phase 2.
Housekeeping: user's Chrome behind stable (213 CVEs) — recommend `agent-browser install`.

## Remaining (Phase 2 close-out)
1. Fix client.js:369 syntax, node --check all clean.
2. git commit + push.
3. plugin_manager remove_bundle @aryacode/dsh-plugin-arya-computer-use then install_bundle (reinstall required to re-read new files/manifest; 'already-installed' blocks plain reinstall).
4. Ask user restart AryaCode (elevated). Verify: settings page renders card; edge glow + banner during drive; Esc kill â†’ STOPPED message, resume flow; chat series rows (arya-series); skill in new session catalog; overlay rendered:true; GET /plugins/arya/status loopback JSON; driver lock BUSY across two conversations.
5. Phase 2 acceptance question to user. Then Phase 3: retire wincu row + publish npm package (KonnectSuite) + README polish.

Context mgmt: compress aggressively (context limit hit 2026-11-07 01:10); blocks b47-b54 hold history; plans in docs/PLAN.md inside repo.
</content>

## 2026-11-07 (late) — background-first default, English takeover UI

- **Default input lane is now headless/background** (`headedDefault: false`). `type`/`press` do not
  move the user's pointer unless the conversation opts in with
  `tools {operation:"headed",on:true}` (Settings -> Computer Use -> "Real mouse and keyboard").
- Headless `type` is denied by the engine on targets that only accept keystrokes
  (`POLICY_DENIED ... focus fallback is denied`); the adapter appends a hint. Use `set_value`
  (ValuePattern, no pointer) or enable headed input for that conversation.
- `set-value` CLI takes the value as a **positional** argument (`set-value <REF> [VALUE]`);
  there is no `--value` flag. Same class of bug as `wait [MS]` and `screenshot <PATH>`.
- **Takeover UI is English**: scripts/windows-takeover.cs has no CJK left
  ("DSH is controlling your computer", "Stop", "DSH Â· Step N Â· acting", "DSH Â· Done Â· N steps",
  "AI summary Â· …", tool labels from the Lite-16 set). Default `indicatorText` is English too.
- Settings now persist through the client settings page (verified: toggling "Real mouse and keyboard"
  off wrote `headedDefault: false` into control/settings.json and the profile entry config).
- Esc/resume still need a real hardware keypress to verify: injected keys are ignored on purpose
  (windows-takeover.cs `if (injected) return false;`).
## 2026-11-07 (later) — window-scoped highlight + ghost cursor

Ask (m01996): highlight only the app window being driven, and give the harness its own cursor
instead of decorating the user's pointer.

- **The rim frames one window.** `Frame` now takes the window rect plus a surface rect that grows a
  pill band above (or below, when the window touches the monitor top). The band carries the banner
  and "Esc / Stop"; the glow follows the window rect, not the monitor edges. The per-display edge
  glow survives only as the fallback used while no target window is known.
- **The overlay never reads the real pointer.** `PointerFrame` draws a synthetic arrow plus the
  "DSH" tag at a point the harness supplies, easing toward it; `GetCursorPos` is no longer called by
  the indicator at all, so the user's cursor is neither followed nor highlighted.
- **New `hint` command** (takeover -> overlay): `{target:{left,top,width,height}|null, pointer:{x,y}|null}`.
  `mcp/takeover.mjs` reads `control/target.json` and sends a hint whenever it changes; the overlay
  re-frames on a target change and re-aims the ghost on a pointer change.
- **`control/target.json` is written by the adapter** (`noteTarget`): it caches window rects from
  `launch` / `list_windows` / `snapshot`, resolves an acted control's centre with
  `get <ref> --property bounds`, and falls back to the window centre. `list-windows` returns a bare
  array in `data` (not `{windows: […]}`) — remember that when reading engine output.
- Verified live: rim on the Notepad window only, English banner above it, ghost arrow at the driven
  control's centre, and every action reporting `mechanism: semantic_api` (no pointer input).

## 2026-11-07 (Phase 3 + 4 start) — web lane, lazy preset

- **Phase 3 is complete.** The web lane is configurable instead of hand-edited: `mcp/browser-launcher.mjs` reads `control/settings.json` and spawns `agent-browser mcp` with `--tools`, `--profile`, `--session`, `--state`, `--cdp`, `--headed`. Settings page has a **Web lane** section. Web calls get the same chat step rows as desktop (`browserActionKeys`, prefixes include `mcp__arya_browser__agent_browser_`).
- **wincu retirement was already done** — no `mcp-dsh-computer-use-win` row in the profile patch, no `dsh-computer-use-win` dependency, no bundle entry. Nothing left to uninstall.
- **Lazy preset shipped.** Adapter advertises `capabilities.tools.listChanged: true`; with `toolPreset: 'lazy'` it lists `tools`/`snapshot`/`click` only, and `tools {operation:"load", names:[...]}` reveals the rest and emits `notifications/tools/list_changed`. DSH re-syncs on that notification (`listChanged.onChanged â†’ refreshTools` in `app.asar/dsh/node_modules/@deepseek-ai/dsh-mcp-client/lib/index.js`). Verified: 3 â†’ 5 tools with notification, preset switch notifies, `lite` = 16, unknown names rejected.
- **Publish blocker recorded**: MCP rows use absolute dev paths, so the bundle only installs from a checkout. Options in `docs/PLAN.md` Â§9 (in-process bridge mount, or an installer that rewrites rows). `npx` is ruled out on Windows.
- GUI lesson: the DSH web UI cannot be navigated with synthetic pointer events (no `<a href>`, `[role=treeitem]` rows ignore dispatched events). Inspect a chat through a desktop screenshot of the AryaCode window (`w-656488`), or reload the renderer so a fresh client bundle applies.

## 2026-11-07 (later still) — Arya name, configurable

- The overlay calls the agent **Arya** by default: ghost-cursor tag `Arya`, banner `Arya is controlling your computer`.
- New setting `pointerLabel` (1–16 characters, default `Arya`) is validated in `mcp/settings.mjs`, declared in the Host schema (`index.js`), carried in the takeover presentation tuple (`mcp/takeover.mjs`), and rendered as `Ghost cursor name` on the settings page (`client.js`). The overlay applies it through the new `ApplyPointerLabel` helper in `scripts/windows-takeover.cs`, redrawing the sprite on change.
- Verified live: tag reads `Arya`; setting it to `Arya Prime` in the UI and saving changed the on-screen tag without a restart; reset back to `Arya`.
- The same name drives the progress panel header (`Arya Â· Step 13 Â· acting`, `Arya Â· Done Â· N steps`): `ProgressFrame.Agent` in `scripts/windows-takeover.cs` is assigned from `ApplyPointerLabel`, and the settings row is labelled **Agent name** (used for both the tag and the header). Verified live on 2026-11-07 01:51.
- Doc repair: earlier PowerShell rewrites had left mojibake in README/HANDOFF (the UTF-8 bytes of en/em dash, section sign, check mark and arrow were double-encoded); all repaired with a node UTF-8 pass. Never edit these files with Get-Content/Set-Content on PowerShell 5.1.

## 2026-11-08 — releasing is two steps: npm, then the market catalog

- **`npm publish` does not update the Arya Plugin Market.** The market lists whatever the generated catalog says, and the catalog is a file on the `catalog` branch of `KonnectSuite/dsh-arya-market` (`data/arya-plugins.json`). Until the release is recorded there, every user's card keeps the old version and reads "Up to date" — publishing to npm only produces a `catalogue-drift` warning in `~/.aryacode/profiles/<profile>/.dsh-market/log.ndjson` when the update check compares npm against the catalog.
- After publishing, run from the market checkout `C:\Users\KNPhu\AryaCode\KonnectSuite\dsh-arya-market`:

  ```
  node scripts/publish-arya-release.mjs --npm <version> --source KonnectSuite/dsh-arya-computer-use --push
  ```

  It downloads the tarball from the registry, records version + sha256, verifies the branch serves it after the push, and needs `gh` auth with `repo` scope. The repo's `package.json` must keep `dsh.bundle.patch` (`./cordis.patch.yml`), otherwise the script's `inspect()` gate refuses the entry.
- CDNs keep serving the previous catalog for a few minutes after the push (raw.githubusercontent and jsDelivr); the branch is authoritative, clients catch up on their own. The plugin's own index (`MARKET_INDEX_URL`, jsDelivr `@main`) is edge-cached with `s-maxage=43200` (12 h) — purge it after a release with `https://purge.jsdelivr.net/gh/KonnectSuite/dsh-arya-computer-use@main/index.json`.
- 1.0.3 (console-window fix) was recorded this way on 2026-11-08: catalog `version: 1.0.3`, `releases: [1.0.3, 1.0.2]`, sha256 `5d67c77f9f6b2d8a458ac25b88891f09d1197c9dad1eb1e13c11653936a4670d`.

## 2026-11-11 — end-to-end audit + six fixes (released as 1.0.6)

Ask (m00001): verify the plugin end to end, explain why it does not feel faster/more accurate, and check whether too much of the community plugin was carried over. Audit pass first (live drive in-host), then the user said "do all 1-6" (m00247).

### What the audit found
- **The engine is not slow; the number of calls is.** Measured on this devbox from an elevated shell: every CLI call costs ~85 ms regardless of work (snapshot 90 ms, `get bounds` 85 ms, `is focused` 84 ms, `list-windows` 56 ms, `version` alone 16 ms). Per-call spawn (the adapter's model) is only ~7 ms/call slower than a persistent `agent-desktop mcp` process (86 ms vs 79 ms mean) — so the adapter architecture is NOT the reason it feels slow. What costs is the loop: snapshot â†’ action â†’ `get bounds` for the overlay â†’ verify snapshot â‰ˆ 350 ms of engine time per step, before model latency.
- **Esc did not stop the driver.** The takeover lane blocks the series (mcp/takeover.mjs:111,164,184) and the banner says "Esc Stop", but the adapter never consulted `blockedSeries` — it only dropped the headed latch (:129-139) and index.js onStop only logs. So after Esc the agent kept driving. This is the one genuine safety defect found.
- **The progress panel painted the model's raw text on the desktop.** `progressOverlayMode` defaulted to `'source'`; windows-takeover.cs:808 prints the assistant's stream verbatim (my own planning sentences were legible on the user's screen during the audit).
- **`batch` dropped payloads and paid N spawns.** summarizeEnvelope reported only refs/window/pid/delivery, so a batch `find` returned bare "ok" with no ref; and the adapter looped its own steps instead of using the engine's native `batch`.
- **Provenance answer for the user:** no git merges (24 linear commits). By file headers, `scripts/windows-takeover.cs` (1179 L) + `mcp/activity.mjs` (292 L) + `mcp/settings.mjs` vocabulary are wincu-derived (~1.5k lines) vs 686 L of our own adapter. The wanted parts (window-scoped edge highlight, ghost cursor, Settings UI) are ours/kept; the progress panel is the wincu part that buys nothing.
- **Surface gap:** Lite-16 exposed 13 of the engine's 56 operational commands. `click` on an edit refuses headless (POLICY_DENIED, needs focus) and `focus` was not exposed, so the agent burned extra turns.

### The six fixes (all in mcp/adapter-server.mjs unless noted)
1. **Esc gates the driver.** New `ACTIVITY_FILE` (:68), `STOPPED_BY_USER`, `INPUT_TOOLS`, `stoppedSeriesMessage()` (recomputes the takeover series key `JSON.stringify([activity.sessionId, activity.turn])` from the live lease, then reads `blockedSeries` / `stoppedSeriesKey` in state.json), `stoppedResult()`. `callTool` refuses every input tool for a blocked series; reads stay open (the user asked to stop being driven, not to be observed). A new turn is a new key, so it self-releases like the host lane. INSTRUCTIONS gained the matching line.
2. **`progressOverlayMode` default â†’ `'summary'`** (mcp/settings.mjs:6). `'source'` stays available.
3. **Native batch.** `NATIVE_BATCH_COMMANDS` map, `BATCH_ARG_KEYS` whitelist (engine rejects unknown keys; `wait` uses `timeout`), `batchEntryArgs`, `trimBatchData` (drops a batch snapshot's tree, keeps payloads). `batch` runs one `agent-desktop batch <JSON>` with `--stop-on-error` when no step needs physical input; `type/screenshot/ocr/focus/double_click/right_click` fall back to the step loop (the engine's `--headed` is global, so a physical step cannot share a batch with semantic steps). summarizeEnvelope now reports `match.ref_id`, `matches[]`, `snapshot_id`, `value`, `result`.
4. **Overlay-off cost.** noteTarget returns early when `!effectiveOverlay()` (:316) — no `get bounds`, no window list, for presentation nobody sees.
5. **Surface 16 â†’ 22:** `focus, double_click, right_click, expand, collapse, toggle`. Engine fact (mirror skill + crates/windows/src/actions/focus.rs:98): focus/double-click/right-click have NO headless path on Windows (SetFocus takes the foreground; evidence A3-4, A19-5), so those three run `--headed` scoped to that one call, exactly like `type`; expand/collapse/toggle are semantic and stay headless. DECISION to revisit if the user dislikes it: this drives the real pointer without the "Real mouse and keyboard" opt-in; refusing until headed is on is a one-line change.
6. **`toolPreset` back to `lite`** in the live control file (it had drifted to `lazy`, which costs a wasted round trip when a hidden tool is called).

### Measured after the fixes (isolated adapter instance, LOCALAPPDATA override)
- tools/list = 22. Native batch 6 entries: 6/6 completed, engine 451 ms, wall 507 ms (vs ~510 ms step by step) and every entry kept its payload — the `get` entries returned values, the final value read back `2:27 PM 11/11/2026native batch through adapter` (press f5 + set_value both landed in one call).
- Stop gate: `set_value` and `click` refused with `POLICY_DENIED kind=stopped_by_user`, `snapshot` still ok, and after the lease cleared `set_value` ok — `get value` proved the refused write never landed.
- Overlay off: `state.overlay=false`, `target.json` NOT written, set_value mean 247 ms; overlay on: written, mean 402 ms â†’ ~155 ms/action saved.
- `toggle` on a textfield â†’ `ACTION_NOT_SUPPORTED` (correct refusal). `focus` â†’ delivered_verified `UIElement.SetFocus`. `right_click` â†’ delivered_unverified `SendInput.click`.

### Traps hit while testing (record so the next pass does not repeat them)
- The adapter's control dir is `join(process.env.LOCALAPPDATA,'dsh-plugin-arya-desktop')` — an isolated instance needs `LOCALAPPDATA=<tmp>`, and the control files go in `<tmp>\dsh-plugin-arya-desktop\control\`, not `<tmp>\control\`.
- `close-app notepad` does NOT close a window with unsaved changes (a save dialog blocks it) â†’ the next run gets `AMBIGUOUS_TARGET` from two Notepad windows. Force-kill (`Stop-Process -Name notepad -Force`) between runs, or pass `window_id`.
- `noteTarget` needs `state.windowId`; a `launch` alone may not set it in the shape expected, so an overlay-off test that skips a snapshot proves nothing. Snapshot first, then delete target.json, then assert.
- The running adapter in the host is still 1.0.5 code: the fixes land on the next MCP restart / AryaCode restart. index.js keeps `desired` in memory, so a Settings-UI save can rewrite `toolPreset`/`progressOverlayMode` back to the old values until the host restarts.

### Not done
- Real-hardware Esc has still never been pressed to verify the takeover lane's own kill path (injected keys are ignored by design, windows-takeover.cs `if (injected) return false;`). Fix 1 is verified by publishing the same lease state the lane writes, not by a keypress.
- The engine mirror's `focus` headless refusal is upstream policy; if we want headless focus we need an engine change, not an adapter change.

## 2026-11-11 — 1.0.6 published

- Commits `8dccaf2` (the six fixes + docs), `88ba88d` (version bump), `9d582d4` (index.json), all pushed to `main`.
- `package-lock.json` had drifted to **1.0.4** while package.json was 1.0.5 — synced both fields to 1.0.6.
- `npm publish` â†’ `+ @aryacode/dsh-plugin-arya-computer-use@1.0.6`, `latest: 1.0.6`, shasum `60741ef2fc4b335cbbb0dd4e4fe85244f9855108`. npm's staged publishing made the version 404 for ~90 s after the publish succeeded — poll `npm view <name>@<version>` instead of re-publishing (a 409 there means it IS published).
- `node scripts/release-plugin.mjs --dir ../dsh-arya-computer-use` (from `dsh-arya-market`) exited 0: it detected the version already on the registry with matching bytes, reconciled the catalogue, and verified. Catalogue `sha256 6a8a047f562b…`; the `catalog` branch serves `version: 1.0.6`, `releases: [1.0.6, 1.0.5, 1.0.4, 1.0.3, 1.0.2]`. `check-catalogue-parity.mjs`: 0 errors, our row `1.0.6 / 1.0.6 / ok`.
- **Gap found and fixed:** the plugin-hosted `index.json` (the `MARKET_INDEX_URL` jsDelivr serves) had stopped at **1.0.4** — 1.0.5 was never recorded there, so a host reading that index was told 1.0.4 was newest. Added 1.0.5 (`publishTimestamp 1794252476`) and 1.0.6 (`1794426570`) from the npm packument, pushed, and purged `https://purge.jsdelivr.net/gh/KonnectSuite/dsh-arya-computer-use@main/index.json`; jsDelivr then served all five versions. Check this file in every release, not just the market catalog.
- Pre-existing market warning, not ours: `@aryacode/dsh-client-ui-release-notes@0.2.1-rc.3` is on npm but unlistable (its published manifest carries a `workspace:`/`link:`/`file:` dependency).

## 2026-11-14 — 1.0.7: clicks that do not take over the mouse and keyboard

User report (m00001): "mouse clicks dont work unless it takes over the users mouse and
keyboard", against the upstream promise (vercel-labs/agent-desktop) that computer use runs in
parallel with the user's own pointer. Verified end to end on this machine, then fixed.

### Three causes, each measured (not inferred)
1. **The adapter forced physical input.** `focus`, `double_click` and `right_click` ran
   `{headed:true}` on every call (old adapter-server.mjs:543-553) and `type` first ran
   `ensureForeground` — a real `mouse-click --xy` at the element centre (:396-407) — because
   the engine refuses physical delivery unless the target is already foreground:
   `ACTION_FAILED "Target window did not become foreground before headed delivery",
   details.physical_delivery_started:false` (measured on the fixture's double-target).
   Raising the window was therefore the only way to type, and that is the takeover the user felt.
2. **`click` had no background fallback.** The engine's click tries exactly two rungs —
   `InvokePattern.Invoke`, then `LegacyIAccessible.DoDefaultAction`
   (`dsh-arya-agent-desktop/crates/windows/src/actions/dispatch.rs:192-213`,
   `chain.rs:123` "All chain steps exhausted"). Controls that expose neither (WinForms tree
   rows, radios, list rows) therefore fail headless in every mode, and the agent's only
   working path was physical input.
3. **The desktop interaction lease is exclusive and `launch` holds it.** `crates/core/src/
   commands/launch.rs:44` acquires the lease for the whole launch; `crates/windows/src/
   system/launch.rs:39-41` polls for the window until `options.timeout_ms` (default 30000).
   Measured: `launch Probe3.exe` returned after **30064 ms**; a click issued inside that
   window returned `TIMEOUT details.kind:"lock_timeout" path ...\interaction.lock
   purpose:"desktop interaction lease" contention_count:470` in a second adapter process,
   while the live adapter's own click (no launch in flight) reported
   `lease_contention_count:0, lease_hold_ms:267`. A lock_timeout used to end as "the click
   did not work", and the next move was physical.

### The fix (checkout is 1.0.7)
- **`click` is a ladder, and it reports the rung** in `data.mechanism`:
  engine semantic click â†’ the control's own advertised action (`select` with the element's
  own name / `toggle` / `expand` / `collapse`, chosen from the last snapshot's
  `available_actions` + role) â†’ a background `WM_*` posted click
  (`mcp/quiet-input.mjs` â†’ `scripts/quiet-input.ps1`, elevated: `ChildWindowFromPointEx`
  descent from the snapshot's own hwnd, then `WM_MOUSEMOVE`/`WM_LBUTTONDOWN`/`WM_LBUTTONUP`,
  `WM_RBUTTON*`, or `WM_LBUTTONDBLCLK`+up for a double). Nothing on that ladder moves the
  cursor or the foreground; a lock_timeout refusal skips the engine rungs and posts.
- **Physical input needs consent.** `physicalAllowed(args)` = `physical:true` on the call or
  the conversation-wide `tools {operation:"headed",on:true}` latch; otherwise `physicalRefusal`
  returns `POLICY_DENIED` with `details.kind:"physical_input_requires_consent"`. `runCli`
  defaults to `headed:false`, so no call site can silently go physical. `promoteForPhysical`
  (the old ensureForeground) now runs only on that consented path.
- **Surface 22 â†’ 28:** `select, check, uncheck, clear, scroll_to, focus_window` — the semantic
  actions an agent needs instead of clicking, plus the approved way to raise a window.
- **`launch` argv fixed** (`--arg` repeatable + `--timeout`; `--args`/`--timeout-ms` were
  rejected by the engine: `INVALID_ARGS unexpected argument '--args' found`).
- **`runCli` has a 150 s hard ceiling** and kills the engine, so a wedged engine cannot stall
  the queue for the rest of the conversation.

### Verification on this machine (2026-11-14)
- Test target: `tests/fixture-app-windows` plus a purpose-built instrumented WinForms probe
  (`.tmp-desktop-e2e/AryaDesktopProbe.exe`) whose log records cursor/foreground at the moment
  of every UI event — an outside sampler cannot tell the user's own mouse from the agent's.
- **21/21 steps passed** through the patched adapter (`e2e-report.json`): semantic clicks on
  the primary button, a list row, a tab (legacy default action), a tree parent and the menu
  button; posted clicks on a radio, two tree rows, a double-click and a right-click; then
  `set_value`, `clear`, `select`, `check`, `uncheck`, `expand`, `collapse`, `scroll`; and
  `type`/`focus`/`focus_window` refused with the new consent error. Every posted click
  reported `pointer.cursor_moved:false, foreground_changed:false`, and the probe's own event
  lines show the cursor never leaving the user's position.
- **Installed copy verified** (spawned straight from
  `%USERPROFILE%\.aryacode\profiles\desktop\node_modules\@aryacode\dsh-plugin-arya-computer-use`):
  28 tools, `click` â†’ `mechanism:"semantic"`, `type` â†’ `POLICY_DENIED
  kind:physical_input_requires_consent`.
- Repeated UIA foreground noise on WinForms is the toolkit's own behaviour, not the adapter:
  the probe logs `act:Deactivate`/`act:Activated` around a semantic scroll while its cursor
  sample stays put.

- **Contention is retried, not reported first.** `runEngineAction`-style retry
  (`engineAction` in `mcp/adapter-server.mjs`) retries a `lock_timeout` refusal twice with
  backoff (800/1600/3200 ms) before the click ladder answers it, so one `launch` in flight
  no longer turns the next action into `TIMEOUT`. The posted-click notes now say the
  adapter left the pointer alone while the app may take focus itself — read
  `data.pointer.foreground_changed` instead of assuming.

- **The retry is measured, not asserted.** `retrytest.mjs` held the exclusive desktop
  lease for 8 s from a second process, then called `set_value` on the probe's `text-input`
  through the adapter: the call returned `ok:true`, `delivery:"delivered_verified"`,
  `auto_wait.lease_contention_count:176`, took 8036 ms (three refused engine attempts plus
  backoff), and the following `get` read back `retry-ok`. Without `engineAction` that same
  call is `TIMEOUT / details.kind:"lock_timeout"`.

### Deployment state
- **Released 2026-11-14 (1.0.9).** The market `catalog` branch records 1.0.9, the tarball
  npm serves is the committed tree, and the release script verified all four gates
  (`released @aryacode/dsh-plugin-arya-computer-use@1.0.9 Â· npm ok Â· catalogue ok Â·
  sha256 71b44064fce0`). Parity row `@aryacode/dsh-plugin-arya-computer-use  1.0.9  1.0.9  ok`:
  - 1.0.9 — `engineAction` retries a `lock_timeout` refusal twice with backoff for
    `set_value`, `select`, `check`, `uncheck`, `clear`, `toggle`, `expand`, `collapse`,
    `scroll_to`, `scroll`, `press` and the click alternatives; posted-click notes now say
    the adapter left the pointer alone while the app may take focus itself; sha256
    `71b44064fce0…`.
- **Released 2026-11-14.** The market `catalog` branch records 1.0.8, the tarball npm
  serves is the committed tree, and `node scripts/check-catalogue-parity.mjs` exits 0 with
  "parity: 0 error(s)" and the row `@aryacode/dsh-plugin-arya-computer-use  1.0.8  1.0.8  ok`: The market `catalog` branch records 1.0.8, the tarball npm
  serves is the committed tree, and `node scripts/check-catalogue-parity.mjs` exits 0 with
  "parity: 0 error(s)" and the row `@aryacode/dsh-plugin-arya-computer-use  1.0.8  1.0.8  ok`:
  - 1.0.7 — the click ladder, consent-gated physical input, `launch` argv fix, 150 s engine
    ceiling, lock_timeout retry; sha256 `61dd3181e842ec5499834dd9defe2dc0f300d1a826ff132bc7a53c4347004732`.
  - 1.0.8 — settings copy (en + zh) and the schema description now say what the adapter
    does: clicks never reach for the pointer, `type` needs `physical: true`; sha256
    `58a2a53253c562031277b3c1268476724e2c27acc3f2a51dafd54511632d7dae`.
- The live MCP tools keep the old adapter until AryaCode restarts (the lanes are mounted
  in-process by `index.js`), so a user who is already running AryaCode needs one restart.
  The installed profile was also hot-copied for this verification, byte-identical to the
  published payload.

## Issue #1 — the startup duplicate-registration error was ours (1.0.10)

Reported 2026-11-14 by shuning0128 on DSH Desktop 2.0.23-next with plugin 1.0.6: every
renderer startup logs two lines, `[next-ui-error]` and `Uncaught Error: keyed slot
"tool.call.toolview" already has an entry for key "read" at priority 0 (registered by
read-toolview) — register at a different priority to shadow it (lowest renders)`. Their A/B
(disable â†’ error gone, re-enable â†’ error returns) isolated it to this plugin, but their own
full-text search of our bundle found no `key: "read"`, so they suspected the official
conversation client was being applied twice.

- **Mechanism.** `registerActivity` in `client.js:448` registered each tool name under three
  prefixes, the third being `''`. `browserActionKeys` contains `read` (the web lane's
  `agent_browser_read`), so the empty prefix produced the bare key `read` — the key the
  shipped `read-toolview` owns (`@deepseek-ai/dsh-client-ui-tool`, `key:"read"`, no priority).
  A keyed collision throws only on same key **and** same priority; our client half loads
  through `window.__ModuleLoader__.load`, not the runner's `dyn/<id>`, so it is not behind
  `guardedSlots` priority allocation and our priority stayed `undefined` â†’ 0. Hence
  "at priority 0". The search missed it because the key is computed as `prefix + name`.
- **The part the reporter could not see.** The injection is a generator, so the throw at bare
  `read` aborted the sequence: only 53 of the 135 registrations landed, and only **8 of the 29
  web-lane rows** were ever registered (`open`, `read`, and the six names the two action tables
  share — `snapshot`, `click`, `type`, `press`, `screenshot`, `scroll` — reached through the
  accidental cross-prefix product). The other 21 silently fell back to the generic card. Every
  desktop-lane key landed before the throw, which is why the UI looked unaffected.
- **The registration was a cross-product, and that is a second bug.** `for (const name of names)
  for (const prefix of …)` applied *every* prefix to *every* name, so `mcp__arya_desktop__read`
  and `mcp__arya_browser__agent_browser_find` were registered as keys no wire call can ever have,
  and the names present in both action tables registered the same key twice. Removing only the
  `''` prefix therefore does **not** fix it: the harness shows that variant throwing at
  `mcp__arya_desktop__snapshot` and losing 9 of 29 web-lane rows the same way.
- **Fix (1.0.10).** Keys are built per lane — desktop names take `mcp__arya_desktop__`, browser
  names take `mcp__arya_browser__agent_browser_` — giving 45 unique wire-name keys, no bare key,
  no duplicate, no junk key. The error message's own advice, "register at a different priority",
  is the wrong remedy: it would let our row shadow the shipped `read` card and render the
  built-in file-read tool as an Arya activity row. Present in every release since f1690a2
  (2026-11-07, Phase 3 web lane), so 1.0.6 through 1.0.9 all carry it.
- **Verified locally** (no build/test suite): `node --check client.js` clean, plus
  `.tmp-verify/toolview-keys.mjs` — a harness that replays the client half against the keyed-slot
  rule read verbatim from the shipped bundle, with the 24 first-party keys pre-registered. It runs
  three variants and passes: published code throws at `key "read"` (the reported error, verbatim);
  the prefix-only variant still throws, at `mcp__arya_desktop__snapshot`; lane-matched code
  registers 16 + 29 keys with zero errors. Worth keeping as a guard if a test suite is ever added.
- **Verified on Dev AryaCode (2026-11-16), A/B in one profile.** 1.0.10 was installed as a
  `file:` tarball in `%LOCALAPPDATA%\AryaCode-dev\home\profiles\desktop` (pnpm remove + pnpm add,
  never a hot copy), and the same instance was relaunched three times on that profile.
  - With the published **1.0.9** the renderer logs the reporter's line verbatim: `Uncaught Error:
    keyed slot "tool.call.toolview" already has an entry for key "read" at priority 0 (registered
    by read-toolview) — register at a different priority to shadow it (lowest renders)`
    (`%LOCALAPPDATA%\AryaCode-dev\dev-issue1c.err.log`). That is the reproduction the reporter
    asked for, produced in the real host rather than in a harness.
  - With **1.0.10** the same launch logs **zero** `keyed slot` lines and zero `did not activate` /
    `import failed` / `duplicate factory` / `failed to load` (`dev-issue1d.out.log`,
    `dev-issue1d.err.log`); the renderer's client load list contains
    `@aryacode/dsh-plugin-arya-computer-use/client.js`; `GET /plugins/arya/status` answers
    `version "1.0.10"` with `mcp.mounted:true`, `servers ["arya_desktop","arya_browser"]`,
    `resolveErrors:[]`; `GET /dsh-market/installed` reports `activation.state "live"` with no
    diagnostics findings and `brokenPlugins {}`. The Plugins panel shows **Arya Computer Use
    v1.0.10**, its enable switch on, Components 1 total Â· 1 running
    (`.tmp-verify/dev-1010-plugin-detail.png`, `.tmp-verify/dev-1010-final.png`).
  - **What that does and does not prove.** The only way that injection generator aborts is a
    collision throw, and the 1.0.9 run shows the throw surfacing as exactly one renderer line, so
    zero lines on 1.0.10 means all 45 keys registered. A web-lane row (`agent_browser_snapshot`,
    …) rendering in Arya style was **not** eyeballed in a live dev-host chat; that inference is
    the remaining soft spot in this pass.
- **Launch note for the next verification pass:** from an agent shell the dev desktop must be
  started with `ELECTRON_DISABLE_SANDBOX=1`. Measured: a bare Electron 44.7.0 probe fails with
  `Renderer process launch-failed` and `GPU process launch failed: error_code=18` plus
  `persistent_cache_sandboxed_file_factory.cc:153 … GPUPersistentCache\DawnGraphiteCache\…`
  **in any userData directory, including a fresh temp one**, and starts clean with that switch —
  so it is the confined shell blocking Chromium's sandboxed children, not a locked or badly
  ACL'd directory. Verification-environment switch only; it touches nothing in the plugin.
- **Published 2026-11-16: 1.0.10** from commit `a5d18f8`. `node ../dsh-arya-market/scripts/release-plugin.mjs --dir ../dsh-arya-computer-use` exits 0 — npm ok (tag `latest`), the `catalog` branch records 1.0.10, `check-catalogue-parity.mjs` exit 0. Published tarball **sha256 `e644c53b3bbb10d4dac8f4c8fb4e34af550b067123b424596dcc44464a23b5a6`** (22 files, 111.6 kB packed / 368.2 kB unpacked, npm shasum `a590fd91d69c909fb9cb2aa96271261335b8c20f`). Live catalogue: https://raw.githubusercontent.com/KonnectSuite/dsh-arya-market/catalog/data/arya-plugins.json
  - First run published but timed out its 180 s registry wait during npm propagation and exited 1 before the catalogue gates; the re-run reported "already on the registry with these exact bytes — nothing to publish" and finished. That is the script's intended resume, not a double publish.
- **Lesson for any future client half:** never register `tool.call.toolview` under a bare
  name. `dsh-client-ui-tool` keys that slot by wire Tool name and first-party owns the bare
  ones (`read`, `edit`, `write`, `apply_patch`, `grep`, `present`, `skill`, `schedule_*`,
  `*_goal`, …). A third-party plugin's keys must carry its own `mcp__…` prefix.
## Publishing front: the stale listing, tags, releases, README (2026-11-17)

Issue #1's fix shipped as 1.0.10, and the reporter's screenshots showed the market card
stuck at 1.0.8 while the installed page read 1.0.10. Measured cause, three listings, three
cadences: the authoritative catalog branch and npm were correct at 1.0.10; the community
crawler entry lagged at 1.0.9; the plugin's own index.json - the listing the README tells
users to add and index.js self-registers - had stopped at 1.0.6, hand-kept, timestamps
drifting (1.0.5 recorded a full day early). Nothing in the release process touched it.

What changed:
- CHANGELOG.md: one entry per published version, 1.0.10 to 1.0.0 (gate-1), npm publish
  times as dates.
- scripts/sync-market-index.mjs: rebuilds index.json from npm's publish times; the release
  command runs it, commits it, and cuts the v<version> tag AFTER that commit - a tag-pinned
  jsDelivr URL serves the tag's tree forever, so the tag must carry the fresh listing.
- release-plugin.mjs (dsh-arya-market 71a3115): tag + push + gh release create with the
  CHANGELOG entry as notes, non-fatal (a missing gh never undoes a published npm version);
  --no-github skips. AGENTS-PLUGINS.md gates 1 and 4 updated to match.
- Tags v1.0.2..v1.0.10 and nine GitHub releases created (notes-only; the catalog keeps
  pointing at npm tarballs - validateAryaRegistry accepts both, every entry uses npm).
- index.js MARKET_INDEX_URL: @main -> @latest. @main is a branch URL behind a 12-hour edge
  cache that serves the old listing after every push; @latest resolves to the newest tag.
  Installed 1.0.10 keeps @main in its own index.js; 1.0.11+ ships @latest.
- Tag v1.0.10 moved to the final HEAD of this work so @latest/index.json serves 11 versions.
- README rewritten (Vercel positioning per user request m00786, gate-1 section order,
  badges, preview screenshot, all phases shipped, 28-tool counts fixed) + README.zh.md
  mirror + docs/preview.png (the market card previews README images - the card had none).
  locale/en.json and the GitHub About carry the same framing; wincu history stays in
  docs/PLAN.md, HANDOFF.md and the MIT attribution headers (NOTICE.md, source headers).
- AGENTS.md: version no longer pinned in prose (it drifted at 1.0.4), layout table current,
  rule 9 (tool.call.toolview keys are lane-prefixed wire names - issue #1's mechanism, keep
  .tmp-verify/toolview-keys.mjs passing), rule 10 (public surfaces state what it is, not
  what it replaced), releasing section matches the new command + Dev AryaCode launch facts.

## 1.0.11 — the browser executable path (issue #1 follow-up)

The reporter's re-verification of 1.0.10 passed both halves (startup lines gone;
the web-lane row renders in plugin style — his probe was agent_browser_get_title,
one of the 21 names that had never registered). Issue #1 closed with his result.

His new observation is real and unrelated to the key fix: agent-browser's
auto-launch checks its own download cache and system Chrome only. A machine with
Edge and no Chrome gets `Auto-launch failed: Chrome not found`. The engine has
no Edge detection (grep msedge: 0 hits in agent-browser 0.41.2).

Fix: a **Browser executable path** setting (`browserExecutablePath`, absolute
path, default empty) threaded host schema (index.js) -> settings store
(mcp/settings.mjs) -> web-lane launcher (mcp/browser-launcher.mjs) -> settings
page row with en+zh copy. Empty keeps the old behaviour.

Measured mechanism (agent-browser 0.41.2, 2026-11-17, tests gate2c-*.mjs in
KonnectSuite/.tmp-verify): the engine reads the browser in two different ways
depending on mode. In CLI mode (`agent-browser open …`) the
`--executable-path` flag works in either argument position (msedge 5 -> 19,
12 -> 26). In `mcp` server mode the daemon IGNORES the flag in both positions
(both opened its own Chrome) and honors the `AGENT_BROWSER_EXECUTABLE_PATH`
env var instead (msedge 5 -> 21, clean open, fresh profile dir). So
browser-launcher main() sets that env var on the daemon spawn; the flag stays
in browserArgs for CLI-mode runs, but **a daemon command line carrying the
flag is not proof the path took effect** — proof is behavioral (msedge count
rises, open text has no "warning: Chrome").

Trap found the hard way: a test launcher joined the OLD dev daemon (same
package path, default namespace, spawned before the fix) and the env var never
reached the daemon handling the open; the open failed with `Chrome exited
early (exit code: 0) without writing DevToolsActivePort` — the handoff
signature. Daemons in the default namespace coexist when their package paths
differ (production 2108 vs dev 18960), so a join is keyed by path, not just
namespace. Re-test against a daemon spawned WITH the env, not one that was
already up.

Headed gap (measured, NOT shipped): `--headed` is also ignored in mcp mode
(both positions); `AGENT_BROWSER_HEADED=1` IS honored (launch behavior
changes) but the headed launch fails on this machine for both Edge and
agent-browser's own Chrome (`exited early (exit code: 0)`, hint
`--args "--no-sandbox"`), likely single-instance handoff with 29 chrome + 5
msedge processes already running. Shipping AGENT_BROWSER_HEADED for the
browserHeaded setting would turn today's silent-headless into a hard error,
so it stays a follow-up; callers can still pass headed per call to
agent_browser_open. browserCdp/browserSession/browserProfile/browserStateFile
flags after `mcp`: respect unknown, left flag-only (settings are empty).

Gate-2 pass (2026-11-17, dev AryaCode, launch 8b): the settings page row saved the Edge
path and it persisted (status route shows it after a restart); the MCP mount spawned the
dev daemon through the fixed launcher; the end-to-end test (gate2c-e2e-installed.mjs,
speaking MCP to the INSTALLED launcher) opened https://example.com with msedge 5 -> 19
during the open, a fresh agent-browser profile dir, and
`HeadlessChrome/157.0.0.0 Safari/537.36 Edg/157.0.0.0` in navigator.userAgent — the page
rendered in Edge, not Chrome. Startup logs: zero keyed-slot or activation errors.
- **Published 2026-11-17: 1.0.11** (user-approved gate 3). npm `latest` + catalog recorded +
  tag v1.0.11 -> 7b719c6 + GitHub release with the CHANGELOG entry as notes; sha256
  1cc6e0789e9c…, 23 files, 120.6 kB packed / 390.6 kB unpacked, npm shasum f9893c36….
  The release script pushed the index-sync commit and the tag itself this time.
  npmmirror: 1.0.10 auto-synced (mirror time 2026-11-17T03:27:56Z); a manual sync for 1.0.11
  was queued via `PUT https://registry.npmmirror.com/-/package/<pkg>/syncs` (201, state waiting)
  — that endpoint form is the working one; the bare `/<pkg>/syncs` returns 422.
  Issue #1 closed with the bilingual thank-you + 1.0.11 notice + mirror guidance
  (comment 6964632290).

## Issue #2 — the browser lane never found its native (2026-11-19, candidate 1.0.12)

shuning0128 reported (issue #2) that every AryaCode start popped a black
`agent-browser-win32-x64.exe` console window on the Windows desktop, hidden a few
seconds later by this plugin's own `scripts/hide-consoles.ps1`. His diagnosis:
`nativeBin()` looked for the native at the **package root** while agent-browser
ships it beside `bin/agent-browser.js`, so the lookup always failed and the lane
fell back to the npm shim — whose `spawn(binaryPath, argv, { stdio:'inherit',
windowsHide:false })` (agent-browser 0.41.2 `bin/agent-browser.js:115-118`) is
what allocates the visible console.

He is right, and the watchdog is why it survived: `git blame`
`mcp/browser-launcher.mjs:27-41` is all `91e0e31` ("1.0.3: keep the engine console
windows off the desktop"), and `git tag --contains 91e0e31` covers **v1.0.3 through
v1.0.11**. The rule in the header was written correctly — skip the shim, spawn the
native — and resolved wrongly on every single run. `hide-consoles.ps1` hid the
symptom, so nothing looked broken. Lesson recorded in `docs/PLAN.md`: a watchdog
that hides a symptom is not evidence the symptom is gone.

Fix (1.0.12): `nativeBin()` anchors on `dirname(SHIM)` instead of the package root,
so it resolves beside the shim whatever layout the engine ships; `linux-musl` is
chosen the way the shim decides it, `x86_64`/`aarch64` aliases are accepted, the
win32-arm64 â†’ x64 fallback checks the directory it will actually spawn from (that
native is not shipped in 0.41.2), the shim's exec-bit repair (`chmod 0o755`) is
carried over, and a fallback to the shim now prints one stderr line instead of
failing silently. `nativeBin()` is exported for testing. The desktop lane already
had this right (`mcp/adapter-server.mjs:41` `join(pkgDir, 'bin', entry.binaryName)`),
which is why only the browser window ever appeared.

Measured A/B on this machine (harnesses in `KonnectSuite/.tmp-verify`, kept out of
the repo so the release script sees a clean tree):
- `issue2-nativebin.mjs` — imports the real exported `nativeBin()`, recomputes the
  shim's own expected name, and carries a regression guard that the package-root
  anchor does NOT hold the file. PASS: `…\agent-browser\bin\agent-browser-win32-x64.exe`.
- `issue2-launch-chain.mjs` — spawns the launcher, speaks MCP, opens a page, walks the
  process tree. 1.0.11 production chain (pid 7256 launcher â†’ **28548 `agent-browser.js`
  shim** â†’ 12988 native) vs 1.0.12 (launcher â†’ `agent-browser-win32-x64.exe` directly,
  no shim rung, subtree is daemon + `conhost.exe` only, zero console windows).
- `issue2-console-windows.ps1` enumerates every `ConsoleWindowClass` window with
  pid/exe/visible. The 1.0.11 daemon's window is there with `visible=False` (the
  watchdog hid it); the fixed daemon owns none; no engine window visible on the desktop.
  Note the mechanism: the shim's `stdio:'inherit'` + `windowsHide:false` spawn still
  gets a console allocated because its parent has none; our `windowsHide:true` is
  `CREATE_NO_WINDOW`, so conhost exists with no window.
  Harness trap worth remembering: `powershell -Command "& '<path>'"` is refused
  ("not digitally signed") and returns empty stdout, which reads as a false "0
  windows". Use `powershell -NoProfile -ExecutionPolicy Bypass -File <path>`, and
  assert a positive control before trusting any zero.

Gate-2 pass (2026-11-19, dev AryaCode, candidate tarball installed with `pnpm remove`
+ `pnpm add file:` into `%LOCALAPPDATA%\AryaCode-dev\home\profiles\desktop`, launched
through `AryaCode-dev.bat desktop` with `ARYACODE_REPO` pointed at the KonnectSuite
checkout and `ELECTRON_DISABLE_SANDBOX=1`): `/plugins/arya/status` answers version
**1.0.12** with `mcp.mounted:true`, both servers, `resolveErrors:[]`; `/dsh-market/installed`
reports `activation.state "live"` and empty `diagnostics.findings`; the dev daemon is
spawned as `agent-browser-win32-x64.exe mcp --tools core --executable-path "…msedge.exe"`
with no shim rung and no console window; `gate2c-e2e-installed.mjs` opened
https://example.com through the INSTALLED launcher (msedge 5 â†’ 19 â†’ 5, fresh profile
dir, `HeadlessChrome/157.0.0.0 … Edg/157.0.0.0`); the desktop lane drove a ref end to
end (`set_value` then `get` readback `issue2 gate2 ref drive 1.0.12`); startup stderr
carries no activation/import/factory/keyed-slot error; a cold start reproduces the fix.
Notepad on Win11 is single-instance, so `launch notepad.exe` attaches to the user's
window — the harness opened its own scratch file and targeted only that window, then
closed both tabs it created through the window's own Close Tab affordance.

- **Published 2026-11-19: 1.0.12** (user-approved gate 3). npm `latest` + catalog recorded +
  tag v1.0.12 -> 5d05911 (`index.json: 1.0.12`) + GitHub release v1.0.12 with the CHANGELOG
  entry as notes; sha256 0ebad5e646ee…, 23 files, 121.9 kB packed / 393.6 kB unpacked, npm
  shasum 28d5b4d3…. `check-catalogue-parity.mjs` exits 0: catalog 1.0.12, npm 1.0.12,
  sha256 ok, 0 errors / 0 warnings. `origin/main` == `v1.0.12` == 5d05911, so the tag-pinned
  jsDelivr listing URL serves the tree that carries the new `index.json`.
  Recovery worth remembering: the **first** release run published the package and then exited
  1 — npm accepted it ("may take a few minutes to become available") while the script's 180 s
  poll of the tarball URL was still seeing 404, so the index sync, tag, push, GitHub release
  and catalogue steps never ran. The correct recovery is to re-run the same command: its
  already-published guard (`release-plugin.mjs:297-312`) reported "already on the registry
  with these exact bytes — nothing to publish" and completed the rest. Never hand-edit
  `index.json`, never hand-cut the tag, never re-publish a version.
  npmmirror: manual sync queued for 1.0.12 with the working form
  `PUT https://registry.npmmirror.com/-/package/@aryacode%2Fdsh-plugin-arya-computer-use/syncs`
  (201, id 6aff7fface56bbdeae4c239b, state waiting).
  Issue #2: bilingual thank-you + confirmation of his diagnosis + the 1.0.3-1.0.11 blast
  radius + the measured A/B posted (comment 7024658122). The issue is left **OPEN** by the
  maintainer's instruction — close only with explicit approval or after 5 days (2026-11-24).

## Executed — 1.0.13 engine update + settings UI (2026-11-20/21) — WITHDRAWN before release

**Withdrawal (2026-11-21).** The maintainer rejected the settings UI — user said (m01474):
"dont release 1.0.13 yet. i dont approve the Settings UI. what you added as an 'Overhaul' was
trash. you match the strategy or theme. manual typing on things that can use file exployer,
etc. this is a entry level design." Part A (the engine update) and the functional Part B fixes
stand verbatim; the page itself is rebuilt on the host's own kit as **1.0.14** (next section).
The tarball had already reached npm mid-script, so: `latest` moved back to 1.0.12, 1.0.13 is
deprecated ("withdrawn by the maintainer before release — settings UI rejected; install
1.0.12"), and `npm unpublish` is refused for granular tokens (E403, two-factor bypass) — the
full withdrawal needs the account owner. 1.0.13 is burned; never re-use that version.

The plan below the old heading was drafted, reviewed and HELD; the maintainer then chose to
**un-hold it now** — issue #2 stays open until 2026-11-24 (comment 7024658122) on purpose:
1.0.13 removes the mechanism from our lane regardless of what that issue concludes. Executed
end to end: Part A (A1–A8), Part B (B1–B11), Part C, verification V1–V9. V10 is the release
gate sequence and runs after this commit. The plan text itself lives in git (`c622286`) and in
`KonnectSuite/.tmp-verify/PLAN-1.0.13-approved.md`; every harness used below lives in
`KonnectSuite/.tmp-verify/` (never in the repo).

### Part A — engine update (A1–A8)

- `package.json`: version 1.0.13, `engines.node` `">=22"`, `agent-browser@0.43.0`,
  `agent-desktop@1.3.1` (the rustix security bump — RUSTSEC-2026-0486, agent-desktop#670).
  `package-lock.json` regenerated; it was stale at 1.0.6 and now carries all seven
  `@agent-browser/cli-*` optional packages. Decision: npm stays the tracked lock — no
  `pnpm-lock.yaml` was introduced.
- `mcp/browser-launcher.mjs` rewritten (~359 L): lazy `shimPath()`/`packageRoot()` (importing
  the module without agent-browser installed must not throw — `index.js` imports it);
  `hostLibc()` subprocess-free; `legacyNativeBin()` keeps the 1.0.12 beside-the-shim rule as a
  scan branch; `anchoredPlatformBin()` is the engine-anchored `createRequire` fallback;
  `nativeBin()` returns `{bin, mode}` with mode `package-bin` | `platform-package` — never a
  silent shim. Measured: the repo checkout resolves into
  `node_modules\.pnpm\@agent-browser+cli-win32-x64-msvc@0.43.0\…\bin\agent-browser.exe`
  (`platform-package`); the dev profile install hoists the platform package to the profile
  root — the same anchored resolve handles both layouts.
- `browserArgs()` appends `--tools <profile>`, `--idle-timeout`, `--namespace`, `--ca-cert`,
  `--use-system-ca`, one `--confirm-actions` per entry, then `--headed` only under physical
  consent; `browserEnv()` sets `AGENT_BROWSER_EXECUTABLE_PATH`, `AGENT_BROWSER_DEFAULT_TIMEOUT`,
  `AGENT_BROWSER_ALLOWED_DOMAINS`. **Decisive measurement: the `--allowed-domains` FLAG IS A
  NO-OP on 0.43.0** (that daemon opened wikipedia); the **env var enforces** — `Domain
  'www.wikipedia.org' is not in the allowed domains list`. Domains ship through the env only.
- Facts publishers (B9): `publishFacts()` â†’ `…\dsh-plugin-arya-desktop\control\info-browser.json`
  (lane, native, nativeMode, toolsProfile, stripMode, strippedKeys, flags, env names,
  executablePath, at); `publishDesktopFacts()` in `mcp/adapter-server.mjs` â†’ `info-desktop.json`
  (called at startup and on change from the 1000 ms settings poll).
- `index.js`: `engineBinaryFor()` + async `ensureEngine()` — a healthy 0.43.0 install now
  reports `binary:'platform-package'` where 1.0.12 called it "missing".
  `scripts/hide-consoles.ps1` PathPattern widened to
  `'\\node_modules\\(@agent-browser\\[^\\]+|agent-(browser|desktop))\\bin\\'` — the watcher is a
  watchdog only: our launcher spawns the native with piped stdio + `windowsHide:true`, so there
  is no console window to hide.
- A8: `flow_list/flow_run/flow_save/flow_steps` are core in 0.43.0 and pass the strip
  untouched; the `browserConfirmActions` setting exposes `--confirm-actions` only — never
  `--allow-write`; `skills/arya-desktop/SKILL.md` gained the flows bullet.
- Host ceiling: `index.js` `mountMcpServers` `toolCallTimeoutMs` 120000 â†’ **315000** — the host
  ceiling must sit above every lane's own timeout (`engineCallTimeoutMs` max 300000) or the host
  kills the call before the adapter's explanatory envelope reaches the model.
- New settings (`mcp/settings.mjs` `DEFAULT_SETTINGS` + `normalizeSettings` validators, every
  value range-checked, never trusted): `browserAllowedDomains`, `browserIdleTimeout` (duration
  regex), `browserNamespace`, `browserCaCert`, `browserUseSystemCa`, `browserDefaultTimeoutMs`
  (0 or 1000–600000), `browserConfirmActions`, `engineCallTimeoutMs` (10000–300000, default
  150000), `leaseRetryBaseMs` (0 or 100–10000, default 800 â†’ `leaseRetryLadder()` replaces the
  const 800/1600/3200), `screenshotDir` (absolute, or empty = the plugin folder).
- **Real bug found by V4 and fixed: a UTF-8 BOM control file silently reset every setting.**
  PowerShell/Notepad write a BOM; `JSON.parse` threw; every control-file reader then returned
  defaults, so user edits did nothing. `readJsonFile()` in `mcp/settings.mjs` strips `0xFEFF`
  and is now the ONLY control-file reader (`mcp/browser-launcher.mjs`,
  `mcp/adapter-server.mjs` Ã—4, `mcp/takeover.mjs`, `index.js`).

### Part B — settings UI (B1–B11)

- `client.js` rewritten (~640 L): five labelled lanes (Desktop / Indicator / Progress /
  Takeover & stop / Web — "Which tools", "Which browser", "Network and trust") plus a Status
  `<details>`; `arts.browser()`; the preset row reads "lite Â· all 28"; the progress-mode segment
  (source|summary) — the schema bug `z.const('source')` had made `summary` unreachable, fixed to
  a union defaulting to `summary`; a Resume button in the Stop section head
  (`run({resumeToken:Date.now()},'resumed')`); per-field validation that names the field, marks
  `[data-arya-invalid]` and focuses it; honest measured copy; zh + en strings for everything new.
- B10 deviation from the plan (61 â†’ **62 keys**): 28 desktop + 34 web — 0.43.0 core adds
  `flow_list/flow_run/flow_save/flow_steps` and `tools_profiles`; `dblclick` is kept (it is a
  real engine tool under a non-core profile). The defect this closes: 17 tools (12 desktop +
  5 web) had no chat step row. The rule-9 replay
  (`KonnectSuite/.tmp-verify/toolview-keys.mjs`) is the evidence: 62 unique keys, no bare key,
  no first-party collision, coverage complete in both lanes, verdict **PASS**.
- B9 Status panel: `GET /plugins/arya/status` (same-origin, no token) answers version, settings,
  `mcp {mounted, servers, resolveErrors, engines[]}`, `lanes{browser,desktop}` read from the two
  facts files, `engines{versions, elevated, lease{root, present}}` — the lease is a read-only
  `existsSync` probe of `C:\ProgramData\agent-desktop`, never a touch of `interaction.lock`
  (rule 1) — and the takeover state.
- V8 found and fixed a real defect: `mountMcpServers` **replaced** `mcpStatus` wholesale,
  dropping the per-engine readiness `apply()` had merged, so the Status panel's "Engine
  self-check" rows could never render — both assignments now spread (`{...mcpStatus, …}`).
  Plus lane heads (Browser lane / Desktop lane / This session).

### Verification (V1–V9 measured; V10 = the release gates)

- V2 surfaces: web core = **33 tools / 24,594 B schema / 60 unique arg keys**; the strip removes
  52 key occurrences â†’ **17,793 B** (â‰ˆ1.7k tokens); **all = 160 tools** (the old "all 64" was an
  unpaginated first page). Profiles: core 33, network 9, state 27, debug 40, tabs 13, react 8,
  mobile 15, webmcp 4. `ad-flag-check`: every flag the adapter passes still exists in
  agent-desktop 1.3.1 (29 commands, 0 missing); `--cursor` belongs to `session start`, not
  `snapshot` (unchanged in 1.3.1).
- V4/V6 through our own launcher: `info-browser.json` published the new flags/env, and domain
  enforcement reached the daemon (refusal quoted above). Cleanup: namespace closed, control file
  restored byte-for-byte.
- V5: the OLD PathPattern does NOT match the resolved 0.43.0 native path, the NEW one does; the
  live 1.0.13 chain left `hide-consoles.ps1 -Once -Report` with ZERO candidates. Limitation
  recorded: the watcher's TITLE branch could not be exercised on this machine — Windows 11's
  default terminal is Windows Terminal, and no classic `ConsoleWindowClass` window can be
  produced from an agent shell here.
- V7a settings round-trip: **42/42** (the 10 new defaults present; valid forms preserved;
  invalid forms rejected with a message that names the field). Note `normalizeSettings` splits
  domains and confirm-actions on `/[,\s]+/` by design.
- **V7b + V8 + V9 on Dev AryaCode — the gate-2 manual pass.** Profile
  `%LOCALAPPDATA%\AryaCode-dev\home\profiles\desktop`; `pnpm remove` + `pnpm add
  file:.tmp-verify\aryacode-dsh-plugin-arya-computer-use-1.0.13.tgz` — **sha256
  c4980693509406a3aca88bf2d7dce8f1864be9724ec85c9efb2021430fbbdc56**, 23 files (the first pack
  `419bec66…` is superseded). `[ERR_PNPM_IGNORED_BUILDS]` for both engines is harmless:
  agent-desktop 1.3.1 ships its natives in `bin/` (with `.sha256` sidecars) and agent-browser's
  native is a plain optional package. Launch: `AryaCode-dev.bat desktop` with `ARYACODE_REPO`,
  `ELECTRON_DISABLE_SANDBOX=1`, `DSH_DESKTOP_RENDERER_DEBUG_PORT=9333`, stdin from NUL — the
  `< NUL` redirect must run inside `cmd /c` (it is a PowerShell parse error); run-gates 8 passed
  0 failed; the web port changes every launch (57890 this pass).
- Status route + panel on that host: `mcp.engines` = agent-desktop ok `package-bin`,
  agent-browser ok `platform-package` + path; the panel renders the lane heads, both engine
  self-check rows, "28 / 28 Â· lite", "150000 ms", "Lease root present"
  (screenshot `.tmp-verify\v8-status-final.png`). The B7 live round-trip: typing `30 minutes` â†’
  named error + the exact input marked and focused; `15m` â†’ Saved + the control file reads 15m;
  restoring `""` â†’ Saved and verified by direct read.
- V9 desktop drive (raw MCP stdio against the INSTALLED adapter): **13/13** — launch â†’ poll
  `list_windows` (w-11469720 "Untitled - Notepad" pid 28824) â†’ snapshot 21 refs â†’ find Text
  Editor â†’ `set_value` â†’ re-read the exact string â†’ `is focused` â†’ `clear` â†’ re-read empty â†’
  Close click (semantic, `lease_hold_ms 163`, contention 0) â†’ window gone. Engine finding:
  `launch` returns `{app, pid, process_instance}` with NO window field in BOTH 1.2.0 and 1.3.1 —
  the adapter's `data.window` branch is inert in both, not a 1.3.1 regression. Win11 packaged
  Notepad hands the System32 stub off to the packaged process, so `launch` waits its full
  timeout on the stub pid and windows can be reaped: drive in ONE session and poll
  `list_windows` by title.
- V9 browser lane (INSTALLED launcher): open example.com â†’ eval UA
  `…HeadlessChrome/157.0.0.0 … Edg/157.0.0.0` (the executable-path env reached the engine) â†’
  snapshot link "Learn more" â†’ close. Note: example.com now has NO `h1` (a multi-language
  paragraph page) — a harness step was wrong, the engine was right.
- Stop-gate, the plan's Esc test, run WITH the user. Finding first: the overlay hook IGNORES
  injected input (`scripts/windows-takeover.cs:477-478` `if (injected) return false;`) — the
  stop is reserved for the human's physical keyboard, so an "Esc via SendInput" test cannot pass
  by design. The user pressed physical Esc during a held series: `state.json` â†’ `paused:true` +
  `stoppedSeriesKey` + `blockedSeries`; the next input call was refused `POLICY_DENIED`
  `kind:"stopped_by_user"` (repeatable), while READ calls kept passing. Resume: bumping
  `resumeToken` — exactly what the Resume button's `savePatch` does — un-paused within 500 ms
  (`reason:"resumed-by-user"`); after that the same press call passes the gate and fails only at
  the engine's own focus confirmation (`STALE_REF exact_window_focus_unconfirmed`) — that is the
  un-block evidence. Nuance recorded honestly: the Resume BUTTON click itself is verified only
  through that host contract — the physical Esc also closed the dev settings modal (the app's own
  Esc-closes-top-modal handler), and re-opening it over CDP failed because the app's keybinding
  resolver is focus-gated (`Input.dispatchKeyEvent` opens the shell only while the renderer holds
  OS focus).
- Artifacts to know about (pre-existing, NOT 1.0.13 defects): the control dir
  `%LOCALAPPDATA%\dsh-plugin-arya-desktop\control` is SHARED by every host on the machine, so the
  dev host mirrors the production host's takeover/activity state (V7b's stale `blockedSeries`
  keys, V8's "Takeover driving now"); and a RUNNING launcher never re-reads its args — only a
  fresh spawn picks up new flags.

### Out of scope (open threads 1.0.13 does not close)

- The deferred **issue #2** close — explicit approval or on/after 2026-11-24. 1.0.13 removes the
  mechanism from our lane either way: the native is resolved through `nativeBin()`.
- The production AryaCode profile stays on the previous version until the catalogue reaches it.
- The headed-mode gap (`client.js:413-422` note) and live engine diagnostics beyond B8's spike.
- The shared-control-dir mirror (two hosts, one machine) — a design question for a later release.

## Executed — 1.0.14: the settings page rebuilt on the host kit (2026-11-21)

Part A and the functional fixes carry over from the 1.0.13 record unchanged; this section is
the settings UI rebuilt to the maintainer's rejection above. The design contract lives in
`KonnectSuite/.tmp-verify/DESIGN-1.0.14-settings.md` (approved before building); every harness
stays out of the repo.

### Why the 1.0.13 page looked foreign, and the seam that fixes it

- The host rule is explicit (`AryaCode/docs/web-styling.md:16`): "the ui-primitives component
  catalog is the only channel". House rows = title+description left, control right; plugin
  settings cards (ShellCard/WebSearchCard/…) all render through the kit's settings-form layer.
- `require('@deepseek-ai/dsh-client-ui-primitives')` works for our build-less bundle: the
  loader's seed table (`packages/client/web/src/seed.ts`, keys from `PLATFORM_MODULES`) is
  checked FIRST for every fetched bundle (`system.ts makeRequire`). No vendoring needed.
- Our settings were already a host config namespace (`index.js` `settings.register
  ('arya-computer-use', SettingsConfig, …)`); the `configForms.get('arya-computer-use')`
  ConfigForm `{getSnapshot, subscribe, mutate(ops, expectedRevision)}` satisfies
  `SettingsFormScope` as-is. Staged drafts, per-field validation gating Save, Overridden tag +
  Reset (presence in the user layer), revision-fenced writes and the saveFailed footer all come
  from `SettingsFormModel` for free — one spec per field mirroring the `mcp/settings.mjs`
  validators, so client and host can never disagree.
- Pickers: `ctx.remote.directoryPicker.pick()` is the ONLY native dialog (there is no file
  chooser in the host). Folders (screenshotDir, browserProfile) get native Browse; file fields
  (browserCaCert, browserStateFile, browserExecutablePath) are an honest two-step — pick the
  containing folder, then a filename Menu from `list()` filtered by extension.
  browserExecutablePath also offers a **Detected browsers** Menu fed by a new status-route
  probe (`index.js` `detectedBrowsers()` — existsSync over Edge/Chrome/Brave/Chromium; measured
  here: Edge + Chrome).

### What was built (client.js ~955 L, three builds)

- First cut (9fb55d0) used the kit flat — Switch Ã—10, SegmentedControl Ã—4, Menu for
  browserTools/progressOverlayPosition, SettingsValueField + custom parse per field,
  ShortcutKeys record/clear — and the maintainer rejected it on VISUALS ("I do not approve,
  this looks less visually appealing than the original"). The page was house-correct but
  flat: one long column of identical rows. So a visual pass followed, patterned on screens
  the app itself ships (General, Agent presets, Remote & Mobile, Arya Plugin Market, bili,
  Hooks — screenshots in `.tmp-verify/cmp-*.png`): header = title + version Tag + mono
  package chip right; **pill tab strip** (Desktop lane Â· Takeover indicator Â· Progress
  overlay Â· Web lane Â· Status, one screenful per tab); bordered **cards** with bold internal
  headings and hairline-separated rows (Engine session / Call limits / Stop and resume;
  Indicator; Overlay / Position & size; Launch / Network & policy / Tool surface); **glyph
  cards** for Banner position (â†‘ â†“) and Overlay position (â†– â†— â†™ â†˜ âŒ–) the way General picks
  Appearance; **compact right-aligned number inputs** the way General's font-size row does;
  **Status as three stat cards** with monospace fact lines the way bili's Overview does.
  Card/tab/number styling is inline flex on host tokens only (`0.5px solid
  var(--dsw-alias-border-l2)`, `var(--dsw-radius-lg)`, `var(--dsw-alias-bg-layer-1/-3)`,
  `var(--ds-font-family-code)`) — still zero feature-owned CSS.
- THIRD build, after "better but still not up to par with the old. the old had icons and tools
  tips": the 1.0.12 presentation revived ON the kit skeleton — the arts factory verbatim
  (monitor-with-rim, ghost-cursor pill, Esc keycap, overlay card, padlock, shield, keyboard —
  each mirroring its toggle's state: indicatorEnabled=arts.indicator(on, position==='bottom'),
  cursorIndicatorEnabled/overlayDefault/browserHeaded=arts.cursor,
  progressOverlayEnabled=arts.progress, progressOverlayLocked=arts.lock,
  headedDefault=arts.keyboard, driverLockEnabled=arts.shield, esc row=arts.esc); â“˜ on every
  labelled field via the KIT `P.Tooltip` (`portal:true` — cards clip; `openOnClick:true` pins;
  the old hand-rolled Info popover stays dead); hints MOVED from under-label paragraphs into
  those tooltips; rows sit on the revived two-column `.arya-grid` (wide rows carry
  `.arya-span`); all nine card headers carry a kit icon (Settings/Gauge/Stop/Personalization/
  Fullscreen/Sliders/Globe/Shield/Checklist) and the two art-less switches get kit glyphs
  (IconShareOutlineRegular, IconShieldOutlineRegular). The feature stylesheet is back but
  BOUNDED: scoped to `[data-arya-settings]`, defining only the `--arya-*` token map (onto
  `--dsw-alias-*`), the `a-*` art strokes and the grid — zero generic element rules, so kit
  Button/Switch/Menu keep their own styling. `row/card/valueProps` were replaced by
  `row(opts)/card(…, Icon)/fieldRow`; `P.SettingsValueField` is no longer used (custom stacked
  field with the model's Overridden/Reset/invalid affordances inline).
- Third real bug, caught in the screenshots before it shipped: every â“˜ painted a FILLED BLACK
  DOT — the scoped CSS styled `.arya-art svg *` `fill:none` but never `.arya-info svg`, and the
  SVG default fill is black, so the 16px circle rendered as a disc. Fix:
  `.arya-info svg{width:13px;height:13px}` + `.arya-info svg *{fill:none;stroke:currentColor;…}`.
  DOM-verified after redeploy: the â“˜ circle/path compute `fill:none`, stroke label-tertiary.
  Lesson: a screenshot review catches what a DOM battery cannot — the v16 battery counted the
  â“˜ and passed while every one of them was a black dot.
- Kit controls: Switch Ã—10, SegmentedControl Ã—3 (toolPreset, progressOverlayMode,
  browserToolFlags), Menu for browserTools (labels carry the MEASURED counts — core Â· 33 …
  all Â· 160), SettingsValueField + custom parse for the text fields, ShortcutKeys
  record/clear for the two shortcuts, Resume Button (only while paused) inside the session
  stat card, DisclosureRow â†’ JsonBlock + copy. The 62 keyed chat rows (rule 9) and the host
  half are untouched.
- Two real bugs found and fixed on Dev AryaCode:
  1. **`ctx.inject(['remote.directoryPicker'])` never fires.** The cordis proxy throws
     `cannot get property "directoryPicker" without inject` for subpath-only injects — the
     SERVICE name is what resolves. Fix: dual-path `ctx.inject(['remote',
     'remote.directoryPicker'], …)` (the host's own convention, ui-workspace index.ts:104).
     Evidence: Browse buttons went 0 â†’ 2 in the DOM battery.
  2. **`model.edit is not a function`.** The kit exposes edit/resetField/discard ONLY through
     `actions()` (`form-model.ts:274`); `save` IS an instance method (:300). Our controls called
     them on the model object — every switch, menu and value edit threw, and the SettingsForm
     unmount cleanup (`onDiscard â†’ model.discard`) threw THROUGH the host slot that renders the
     modal, so `sidebar.settings` ABDICATED and the Account menu vanished for the rest of the
     page session — initially misread as a first-party crash; the err.log line
     `slot entry crashed in 'sidebar.settings': TypeError: model.discard is not a function`
     names our member access. Fix: bind the three from `actions()` onto the instance after
     construction; `save` stays the async instance method so `runAction` can await it.
- Dev-host lessons (all cost a cycle): hot-swapping the package while the host runs POISONS the
  dev server's bundle cache (`web boot: 3 entries did not activate`) — always do a FULL electron
  restart after `pnpm remove`+`add`; CSS-module hashes change per build, so probes must be
  hash-free (labels, `data-slot`, `role`); the app's global Esc handler closes the top modal —
  probes close menus with a body `pointerdown` instead; `??` cannot mix with `||` unparenthesized
  in the page JS; `focus_window physical:true` refuses on the dev main window
  (`did not become foreground`), so CDP DOM paths, not OS keystrokes, drive the probes.

### Verification (V7/V8 re-run on the fixed bundle, the visual-pass build AND the icons build; V1–V6/V9 stand from the 1.0.13 record)

- V7 status route (both builds): version 1.0.14, `engines.browsers` = Edge, Chrome, lease present,
  desktop `package-bin` / browser `platform-package`, 28/28 tools, mcp mounted.
- V8 battery (CDP DOM, Dev AryaCode, tarball installed in the dev profile) — first cut: five
  sections, 10 switches, 9 segmented tabs, Browse Ã—2, Choose-file Ã—3, Detected browsers Ã—1,
  Record Ã—2, Save/Discard, kbd Ã—2, Overridden tags Ã—2 + Reset Ã—2 (dev carry-overs), no invalid
  marks, status lines "agent-browser 0.43.0 Â· core Â· strip Â· platform package" / "agent-desktop
  1.3.1 Â· 28 / 28 Â· lite Â· 150000 ms" + elevation/lease chips. Screenshots:
  `.tmp-verify/v8-1014-page.png`, `.tmp-verify/v8-1014e-status.png`.
- V15 battery, RE-RUN on the visual-pass build (tab-gated, so the harness clicks
  `[data-arya-tab]` per panel): header title + version chip + package chip; tabs
  desktop/indicator/progress/browser/status; per-tab counts all as designed — switches 3+3+2+2,
  segmented 2+2+3 (glyph cards replaced the other two), nums (150000/800 Â· 800 Â·
  60/360/240/80/80 Â· 0), iconCardRows indicatorPosition 2 (â†‘ Top pressed) +
  progressOverlayPosition 5 (â†— Top right pressed), Browse 1+1, Choose-file 3, Detected 1,
  Record 1+1, Overridden 2 (dev carry-overs), status stat cards read
  "agent-browser 0.43.0 / core Â· strip / platform package" and "agent-desktop 1.3.1 / 28 / 28 Â·
  lite / 150000 ms / 800 ms" + unknown/present chips + session idle. Anomaly noted, not chased:
  the battery saw `saveEnabled: true` at fresh open (the kit's `save()` no-ops on an empty
  plan, so a stray click is harmless; every later probe showed correct gating and the Status
  screenshot shows the button grey). Screenshots of all five tabs:
  `.tmp-verify/v15-{desktop,indicator,progress,browser,status}.png` — reviewed by eye, the page
  reads house-native (cards, hairlines, pill tabs, glyph cards, mono facts).
 - V16 battery, RE-RUN on the icons build (same tab-gated harness): per-tab arts 4/3/2/2 with the
   accent states matching the ON toggles, infos 9/5/4/15, every grid 2 columns, all nine card
   headers carry an icon (`expr-cards16.js`), tooltip probe PASS (click â“˜ â†’ `[role=tooltip]` with
   the hint text, second click unpins, outside `pointerdown` dismisses). Screenshots reviewed by
   eye at `.tmp-verify/v16b-{desktop,indicator,progress,browser,status}.png` — arts render with
   their accent states, the â“˜ reads as an outlined glyph (after the black-dot fix), the Overridden
   tag + Reset to default and Detected browsers sit inline on the executable-path row, the status
   tab keeps its three stat cards. Interaction probes re-run on THIS build: toggle â†’ Save â†’
   persisted â†’ restored PASS; invalid value â†’ inline range message + `aria-invalid` + Save blocked
   + nothing written PASS.
- Interaction probes, all PASS on BOTH builds: toggle â†’ staged draft flips the switch â†’ Save
  enabled â†’ persisted false through the write ladder â†’ toggled back and restored true; invalid
  value ("5" in Per-call ceiling) â†’ inline "must be between 10000 and 300000", `aria-invalid`,
  Save stays disabled, persisted value untouched; browserTools menu with all nine measured
  counts; Detected browsers menu (Edge + Chrome with paths); Browse â†’ the native
  "Select Workspace Directory" dialog opened â†’ cancelled semantically through the desktop lane
  (InvokePattern on Cancel) â†’ draft unchanged, modal intact.
- Regression check for bug 2: after all of that, closing the modal left `sidebar.settings`
  rendering the normal Account launcher (no crash face) and the err.log had ZERO new
  `model.*`/`slot entry crashed` lines.
- V10 DONE 2026-11-21, maintainer approval ("I approve this"): `release-plugin.mjs --dry-run` clean
  (23 files, 140 KiB, sha256 3ba878acd094…), then the real run. The first real run PUBLISHED
  (`+ @aryacode/dsh-plugin-arya-computer-use@1.0.14`, shasum 7237c2a04181341795e77a635082e46b1db762d6)
  but died in the script's 180 s registry-propagation poll — npm's own "being processed" window left
  the tarball URL 404 for ~4 more minutes. Resume is safe by design: the script's registry step
  skips publish once `npm view` lists the version and the served bytes match. After a HEAD-poll
  saw HTTP 200, re-running completed every gate: index.json regenerated by
  `scripts/sync-market-index.mjs` (15 versions, newest 1.0.14) and committed as dd882ac, tag
  v1.0.14 cut AFTER that commit and pushed (origin/main == v1.0.14 == dd882ac), GitHub release
  https://github.com/KonnectSuite/dsh-arya-computer-use/releases/tag/v1.0.14, catalogue reconciled
  ("recorded @aryacode/dsh-plugin-arya-computer-use@1.0.14"), receipt `npm ok Â· catalogue ok Â·
  sha256 3ba878acd094`. Verified independently: catalogue branch top release 1.0.14 with the sha256
  npm serves, `check-catalogue-parity.mjs` exits 0 (0 error(s), 0 warning(s), 11 planned),
  npmmirror sync queued (201, id 6b01dcafe02b3d0cb391d2e9). 1.0.13 stays on npm DEPRECATED —
  unpublish still needs the account owner (E403).

## V11 2026-11-23 — QA completion and 1.0.15 (this session)

Maintainer decision that opened V11: after reviewing the 8-hour V10-followup handoff, the
maintainer chose "Finish & release 1.0.15" — fix the scratch rig, one clean confirmation run,
the live drive, commit, and release. The engines stay pinned (agent-desktop 1.3.1,
agent-browser 0.43.0); 1.0.15 is adapter + skill + copy only.

Rig forensics (the part that ate the hours, now closed):
- The bench death that poisoned runs 15–18 was the harness's own cleanup: `press right` +
  `press enter` on the QA Guard close-veto. A posted arrow does NOT move a Win32 MessageBox
  selection, so Enter fired the DEFAULT Yes â†’ `close-confirmed` â†’ the rig exited mid-run.
  Bench-side forensics (FormClosing logs `FORMCLOSING reason=… guardChecked=…` /
  `VETO-OPEN` / `VETO-ANSWERED <button>` into qa-bench-errors.log) named it in run 17.
- Both "key recipes" for a non-default dialog button are MEASURED DEAD ENDS: posted arrow +
  Enter (run 17 forensics) and the button mnemonic letter (run 18 on a MessageBox: `press n`
  landed 406 ms, box survived; run 19 on a WinForms veto: 2264 ms, box survived). What DOES
  answer a veto whose owner is mid-close is a posted Escape on the dialog's own window_id —
  the bench veto form now sets `CancelButton = No`, so Escape answers the veto as No and the
  rig survives (runs 20–21: `VETO-ANSWERED No`). A veto mid-close has NO readable tree by
  window_id or surface sheet (its owner is blocked), which is why the ref path cannot be the
  answer there; the CHANGELOG recipe sentence says exactly this now.
- The "respawn gives no refs" mystery was two things: `find` on a just-respawned window
  answers no-match until the tree is walked (respawnBench now seeds with a skeleton snapshot
  and HARVESTS IncrementBtn/HitButton from `data.refs`), and the "respawning bench" pids in
  the logs were SELF-MATCHES — the pwsh executor runs each command as
  `powershell.exe -Command '<full command line>'`, so a scanner whose own command line
  contains the literal scan pattern matches itself. kill-bench.ps1 assembles its pattern at
  runtime and excludes `$PID`; hand-check commands must do the same.
- Stale log tails actively misdiagnosed run 16 (bench-stderr.log / qa-bench-errors.log
  printed entries from a dead bench revision). Both logs are now unlinked before every
  bench spawn.

Confirmation run (RUN 21, full battery, working-tree adapter): **205 records, 4 failures**,
cursor audit 8292 samples — 22 jumps >250 px, 19 foreground changes, ZERO attributable to an
unconsented call. The four failures, triaged:
- `find:CtxItemA(surface menu)` — engine menu flake ("No menu this surface can root was
  found"); the scenario's multi-path assert PASSED via the surface-window (w-3935488) and the
  item click landed semantic. Known variance, run after run.
- `assert:posted-click-moves-nothing` — one double_click envelope reported `cursor_moved:true`
  because its before/after GetCursorPos bracket caught a 277 px jump at x âˆ’1532â†’âˆ’1273 on the
  LEFT monitor (the bench window is on the primary at [120,120,836,599]), 193 ms before the
  call's completion stamp. Posted `WM_*` messages never call SetCursorPos/mouse_event; every
  other post_message envelope reported `cursor_moved:false`. The movement was the maintainer's
  own hand inside the telemetry bracket; the conservative attribution rule claims it. Adapter
  telemetry is honest; not a defect.
- `assert:modal-opened-again` — bench variance (the second QA Modal open behaves differently
  run to run: survived Escape in 18, TIMEOUT+none in 19, ok+none in 21). All adapter
  contracts (no-redelivery, opened-exactly-once) PASSED.
- `assert:no-unconsented-cursor-movement` — the one attributed jump is the same left-monitor
  hand event as above; 0/19 foreground changes attributable.

RUN 21 measurements (the honest numbers behind 1.0.15): semantic click 282–477 ms; posted
double/right clicks land at the exact element centre (client(60,17), `dpi_aware:4`,
`cursor_moved:false`); modal opener TIMEOUT 29572 ms with NO re-fire (`fallback_from:null`,
dialog opened exactly once); blocked-parent repeat answers in 0 ms from the memo
(`owner_blocked`, `memo_age_ms:2`) after the first attempt pays the engine budget (16401 ms);
the #32770 Save dialog answers `refs=1 complete=false truncated=true` + the drive-blind hint,
posted Escape closes it (`status=save-cancelled` observed via the bench label);
`wait:text` resolves in 1446 ms vs 20 s sleeps; 3 snapshots 557 ms; 6 parallel clicks finish
in a 2639 ms wall — the 21546/42185 ms lease tails are GONE; restore 205 ms â†’ click 313 ms;
`press escape` on the QA Cancel answers `key_target=dialog_root dialog_window_gone=true`;
the stopped-series gate refuses input with POLICY_DENIED while reads stay alive; `focus`
refusal names the headless path; scoped reads 154–333 ms vs 2424 ms desktop-wide; launch
hands off at 30066 ms and the window is adopted by title poll, then driven by ref.

Live drive (host-mounted lane against a real Store Notepad, all semantic, pointer untouched):
MenuBar expand â†’ flyout arrives as a PopupHost surface â†’ `Save as` menuitem found in the
popup window and clicked semantic in 524 ms (NO timeout — the battery's 27.6 s was the
bench's own WinForms modal) â†’ the `Save as` dialog is FULLY readable (refs=15 complete=true;
Save/Cancel/Encoding refs) â†’ File name set verified â†’ Save clicked â†’ the classic Confirm Save
As prompt appeared and a posted Enter closed it. The final file-on-disk assert is blocked by
Store Notepad's own confirmation loop/storage virtualization (app-side, not adapter-side);
the battery covers the #32770 path. Side discovery: classic Notepad no longer exists on this
machine — SysWOW64/System32 notepad.exe is the 24H2 baton stub (SHA 2D0B3948… identical to
the WinSxS copy; it exits when run out of its servicing folder and the window lands on a
foreign pid). The e2e therefore drives the Store Notepad through the launch handoff.

Installed-bytes gate (rule 2 evidence): `pnpm add file:<1.0.15 tarball>` in the Dev AryaCode
desktop profile â†’ package.json reads 1.0.15 and the installed adapter hashes
19082496E8739EA2… — identical to the working tree that the battery ran. `pnpm rebuild
agent-desktop agent-browser` landed the natives (agent-desktop bin carries
agent-desktop-win32-x64.exe 4,037,120 B; agent-browser resolves its
@agent-browser/cli-win32-x64-msvc platform package). Raw-stdio probe against the installed
bytes (13 checks): initialize ok; tools/list exposes 30 tools incl. list_surfaces +
restore_window; launch handoff 34052 ms â†’ window adopted by title poll; snapshot 21 refs
complete=true; find Text Editor; set_value `installed-bytes-drive-42` verified by re-read;
clear ok; the MSIX caption exposes no Close ref, so the scratch window is left open
(battery precedent — the shared Store-Notepad host pid must never be killed). Browser lane against the
installed launcher: initialize ok, tools/list ok, open example.com 923 ms, title
`Example Domain`, eval UA `HeadlessChrome/158.0.0.0 Edg/158.0.0.0` — nativeBin() resolves the
platform package through the pnpm-installed layout. Final rerun verdict: 13 checks, 12 pass —
the only failure is the scratch-window cleanup (no Close ref in the MSIX caption), not a lane
call. Dev AryaCode app pass: build gates 8/8 in 55.8 s; the status route answers version
1.0.15, mcp.mounted true (arya_desktop + arya_browser, zero resolveErrors), engines ok
(agent-desktop package-bin 1.3.1; agent-browser platform-package resolved to
@agent-browser\cli-win32-x64-msvc\bin\agent-browser.exe), takeover.running true, desktop lane
toolsExposed 30/30, lease root present.
Esc gate: the battery's stopped-series gate PASSED (POLICY_DENIED blocks the next input,
reads alive, clears on resume); the physical Esc itself is maintainer-side by design — the
overlay hook ignores injected input (`scripts/windows-takeover.cs:477-478 "if (injected)
return false;"`), so no automated test can press it. Press Esc once while Dev AryaCode drives
a window and watch the series stop.


## 2.1.0 (2026-12-16) — local branch update/2.1.0-vault-ui, not pushed

- **Vault UI** (client.js VaultSection, rewritten): header + count + search + Add sign-in; card grid; empty/loading/error/no-match states; add/edit dialog (eye toggle, write-only password); notice; scoped CSS under [data-arya-vault]; data-arya-vault* hooks kept; Card + VaultSection exported for the harness page.
- **Overlay lifecycle**: mcp/takeover.mjs overlayState() — indicator + progress only while a desktop call is in flight (activity.pending); activity.mjs releases the lease on session/disposed + agent/disposed; policy-relay clears target.json on desktop_session_end/desktop_close_app, when the framed window leaves desktop_list_windows or is minimised, and when the lane exits. TakeoverControl gained the commandImpl test seam.
- **Multi-monitor**: scripts/windows-takeover.cs ProgressFrame.RefreshAnchor/AnchorArea places the panel on the work area of the monitor that holds the framed window (primary fallback); test seam anchorProbe + test_displays; frames/pointer already per-monitor (ActiveDisplays, DisplayFromPoint, GetDpiForMonitor, PMv2).
- **Vault tools**: session argument (vault_list/vault_fill; passed to every agent_browser_* call; refusals name the session); username-only two-step sign-in; relay mapRefArgs (agent_browser_click ref->selector) and annotateHeaded (Settings pointer on "headed mode" errors).
- **Tests**: 30 cases (`npm test`). Verification harnesses live outside the repo: C:\Tools\_arya\cu233-shots.mjs (UI harness page over the real client.js + real vault route; screenshots in C:\Tools\_arya\cu-2.1.0-shots, dialog opaque #ffffff light / #2c2c2e dark over a 56% scrim), cu190-overlay-e2e.mjs (real takeover helper, TestMode, two simulated displays), cu261-fn-e2e.mjs (function E2E: real policy relay + real agent-browser 0.45.1 mcp + headless Edge attached over CDP via the browserCdp setting; local login page; SIGNED IN; host-mismatch refusal names the session; secret occurrences 0).
- **Dialog & CDP**: the add/edit dialog is an opaque card in both themes (#ffffff light / #2c2c2e dark, no opacity fade, 56% scrim, hairline border, shadow; fields stay distinct); `browserCdp` reaches `agent-browser mcp` as `AGENT_BROWSER_CDP` (the MCP server takes only `--tools`/`--config`).
- README.zh.md is still the 2.0.0 text for the vault tab.
