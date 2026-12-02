# Agent notes — dsh-arya-computer-use

`@aryacode/dsh-plugin-arya-computer-use` (version lives in `package.json` — never pin it
here): computer use for AryaCode, built on Vercel's desktop and browser-use MCP servers.
The agent drives Windows apps through UIA refs (`agent-desktop`) and web pages through CDP
(`agent-browser`), with a takeover overlay that frames the driven window, draws a
synthetic ghost cursor and stops on a global Esc.

There is **no build step and no test suite**. The published payload is the committed
tree; `files` in `package.json` is the exact set that reaches a profile, so a file that
is not listed ships nothing at all.

## Layout

| Path | What it is |
|---|---|
| `index.js` | Host half: the `cordis` row, settings, the MCP adapter wiring, the status route, the market-index self-registration |
| `client.js` | Settings page, plugin rows and chat step rows (client half, `platform: web`) |
| `cordis.patch.yml` | The row this bundle inserts |
| `mcp/adapter-server.mjs` | The MCP server the host mounts in-process (`bin: arya-computer-use-mcp`) |
| `mcp/browser-launcher.mjs` | Web-lane stdio pipe applying the settings to `agent-browser mcp` |
| `mcp/quiet-input.mjs` | Driver for the background posted click (no cursor, no foreground) |
| `mcp/settings.mjs`, `mcp/takeover.mjs`, `mcp/activity.mjs` | Settings bridge, overlay, step feed |
| `skills/arya-desktop/SKILL.md` | The skill that teaches the agent the loop |
| `locale/en.json` | Market-card metadata only (title/description) — the strings the client renders live in `client.js`'s en + zh dictionaries |
| `scripts/` | PowerShell/C# helpers the adapter calls |
| `scripts/sync-market-index.mjs` | Rebuilds `index.json` from git release tags — run at every release |
| `index.json` | The market listing this repo serves through jsDelivr (see Releasing) |
| `CHANGELOG.md` | One entry per published version, newest first — becomes the GitHub release notes |
| `README.md` / `README.zh.md` | The public front; the market card previews images from the README |
| `docs/PLAN.md` | Design history, incl. the `wincu` retirement path (§7) — history, not positioning |
| `NOTICE.md` | Third-party attribution — the engines are pinned npm dependencies, not vendored |

## Rules

1. **The host must run elevated.** The engine's interaction lease lives at
   `C:\ProgramData\agent-desktop\<user-SID>\interaction.lock` with a protected DACL
   `{SYSTEM, Administrators, token user}`; a medium-IL (non-administrator) token fails
   validation and the adapter reports `lease_directory_untrusted`. That error means
   "restart AryaCode as administrator" — never work around it by retrying another tool
   or by loosening the DACL.
2. **Do not point `AGENT_DESKTOP_HOME` at `%LOCALAPPDATA%`.** The engine's state root is
   its default `~/.agent-desktop`; under `%LOCALAPPDATA%` inherited AppContainer ACEs
   fail the engine's own private-DACL check.
3. **Refs, not pixels.** Targeting is a semantic UIA ref; coordinates are never the
   mechanism. On `STALE_REF`/`AMBIGUOUS_TARGET`, re-snapshot and act on the fresh ref —
   do not add a coordinate fallback, which is the defect this plugin exists to remove.
   Do not add a pixel path for canvas/game surfaces either; use `ocr` plus headed mouse
   input, and only where the tree genuinely does not exist.
4. **The engines stay pinned npm dependencies.** `agent-desktop@1.4.0` and
   `agent-browser@0.45.0` are Apache-2.0 third-party tools; keep them in `dependencies`
   with `NOTICE.md` attribution, and do not vendor their binaries into this package. They
   deliver their native differently: agent-desktop keeps its natives in its own `bin/`
   (postinstall download, so it is the one build script to approve), while agent-browser
   0.45.0 ships only `bin/agent-browser.js` — a shim — and brings its native in as an
   *optional platform package* (`@agent-browser/cli-*`). Never judge agent-browser
   readiness by scanning its `bin/`: resolve it through `nativeBin()` in
   `mcp/browser-launcher.mjs` (the engine-anchored `createRequire`), which is also what
   `index.js` uses for `mcp.engines`.
5. **Verify by re-reading, not by trusting the return value.** A stateful action is
   confirmed by a following snapshot; `delivered_verified` is confirmation, and
   `delivered_unverified` is not a licence to retry — the engine reports it with
   `retry: unsafe` because the effect may already have landed. A post-action
   verification failure means the action landed; read the new state instead of
   repeating it. The one delivery that may be retried is the one that provably did
   nothing: `not_delivered` with `retry: safe`, which is what the next rule's
   posted-input judge answers when it can see no effect.
6. **Never claim a capability from a mode switch alone.** The takeover overlay and the
   ghost cursor are presentation; the engine doing the work is what makes a step real.
7. **No physical input without consent — and no reasoning that needs it.** The user's
   mouse and keyboard are theirs: `runCli` defaults to headless, and `--headed` is passed
   only by call sites that checked `physicalAllowed(args)` (`physical: true` on the call,
   or `tools {operation:"headed",on:true}`). `click` therefore climbs a ladder —
   engine semantic click → the control's own advertised action (`select`/`toggle`/
   `expand`/`collapse`) → a background `WM_*` posted click (`mcp/quiet-input.mjs`,
   no cursor movement, no foreground change) — and reports which rung it used in
   `data.mechanism`. Physical stays the **last** rung even when consent is present: a
   consented call reaches it only after the posted rung provably did nothing (judged
   against the app) or could not be posted at all, because a real click is the one
   thing the user asked us to stop doing by default. `press` posts `WM_KEYDOWN`/`WM_KEYUP` to the
   control that window already has focused when the engine cannot confirm focus, and
   `expand`/`collapse`/`toggle` fall back to a posted click — as does a `select` the engine refuses for want of a SelectionItem pattern, because the intent of `select` IS to select and the posted click is the quiet rung — never a blind `check`/
   `uncheck` click, which would flip whatever state exists. Do not add a rung that
   raises the window: the Windows foreground lock means physical delivery only works on
   a window that is already foreground, so raising it is precisely the defect this
   contract removes (that is why `type` promotes with `focus-window --headed`, never a
   click at the element centre).
   Because a posted message proves only that the queue took it, the posted rung must
   never answer for itself: `finishPosted`/`finishKey`/`finishSelection` judge it by
   asking the app — the element's `states`, its `selected`, the window title, and the
   containers (window/tab/document/pane) whose name contains the item's name, captured
   on both sides so an already-open tab cannot pass for a new one. That judge runs only
   for **activation roles** (`treeitem`, `listitem`, `option`, `documentitem`,
   `tabitem`, `dataitem`), because those are the roles whose effect is "something
   opened"; any other control keeps the engine's `delivered_unverified` rather than
   being called a failure the judge cannot see. A provable no-op is
   `ok: false` / `ACTION_FAILED` / `details.kind: posted_no_effect` (or
   `selection_no_effect` for `select`, `posted_ignored` when the control that received
   a posted key has no keyboard input, `posted_input_unavailable` when the helper could
   not start) with `not_delivered` / `retry: safe` — nothing landed, so retrying is
   correct. Consent still gates the physical rung: with `physical: true` a no-op
   escalates in the same call to the engine's own headed command, which is the only
   path that reaches a WinUI/XAML control with no live bounding rectangle.
8. **One engine action drives the desktop at a time.** The interaction lease is exclusive
   for the whole of `launch` (up to its `timeout_ms`, 30 s default) and a refused call
   comes back `TIMEOUT` / `details.kind: "lock_timeout"`. That is contention, not a
   broken click: the adapter skips engine-based alternatives on it and posts the click.
   Never diagnose a click from a single lock_timeout sample. `engineAction` retries a
   refused engine call twice with backoff (800/1600/3200 ms) before the ladder answers,
   so contention that reaches a tool result has already lasted several seconds.
9. **`client.js` keys its tool rows by wire name, per lane.** A `tool.call.toolview`
   registration is keyed by the wire tool name: desktop rows use
   `mcp__arya_desktop__<name>`, web rows use `mcp__arya_browser__agent_browser_<name>`.
   Never register a bare name and never apply a prefix to the other lane's names — a
   bare key collides with a first-party card (`read` is owned by
   `dsh-client-ui-tool`'s readToolview), a keyed-slot collision throws at renderer
   startup, and because the injection is a generator the throw aborts every later
   registration (issue #1: 1.0.6–1.0.9 registered 8 of 29 web rows behind one startup
   error). The registration replay at
   `KonnectSuite/.tmp-verify/toolview-keys.mjs` proves it; keep it passing.
10. **Public surfaces state what this plugin is, not what it replaced.** README (both
    languages), `locale/en.json`, the GitHub About, and release notes lead with the
    Vercel `agent-desktop`/`agent-browser` positioning. `wincu` history stays in
    `docs/PLAN.md` and `HANDOFF.md`; `NOTICE.md` and the source provenance headers are
    licence attribution and stay.
11. **A dialog or menu is a surface, not part of the window tree.** A window snapshot of
    an app with a modal up shows the blocked parent and nothing else, and every ref
    action on that parent fails while the dialog owns the thread. The lane therefore
    exposes `list_surfaces` and the `surface` parameter on `snapshot`/`find`
    (`sheet` = the app's modal dialog, `menu` = the open menu), `wait` carries
    `event`/`menu`/`menu_closed`, and a failed ref action names the window that appeared
    in `error.details.blocking_windows`. Never let a refusal turn into screenshot or
    `list_windows` polling — that polling loop (55 `screenshot` calls, 53 `list_windows`
    calls in one audited session) is the symptom of a surface nobody read. A closed
    surface answers `WINDOW_NOT_FOUND`, which is confirmation, not an error.
12. **An observation is scoped to one app, and the queue is the only serializer.**
    `observeScope()` defaults `snapshot`/`find` to the app of the window this
    conversation last touched (an unscoped read costs ~2.4 s versus ~350 ms scoped, and
    it matches other apps' windows — in the audited session it matched the agent's own
    window and the model spent a series driving its own UI); the result carries
    `data.scoped_to` so the model can see the scope it got. Every engine call for one
    conversation also has to run inside `enqueue()` — the overlay's `list-windows` and
    `get-bounds` calls used to be spawned from the JSON-RPC loop outside the queue, so
    they lost the engine's exclusive interaction lease against the next queued action,
    which is what produced the 21 s and 42 s click tails in the audited session.
    `runCli` itself must never enqueue: nesting would deadlock the promise chain.

## Releasing

**npm publishing stopped at 1.0.18.** Do not run `npm publish` for this package. A release is
a git tag: the repo at `v<version>` is the artifact, and `index.json` — the listing this repo
serves through jsDelivr and self-registers at first run (`index.js`, `MARKET_INDEX_URL`) —
pins the tag's code commit. One command does the whole flow:

    npm run release -- 1.0.19 --message "subject"

It bumps `package.json`/`package-lock.json`, runs `npm run check`, `verify:package` and
`verify:index`, commits the release tree, tags it, regenerates `index.json` from the tags,
commits the listing, moves the tag onto that listing commit (so jsDelivr's `@latest`, the
newest tag, serves the new index), pushes `main` + tag, packs the tarball, attaches it and
its sha256 to the GitHub release, then verifies the remote tag and the listing jsDelivr
serves. Before running it: write the `CHANGELOG.md` entry with the exact `## <version>`
heading (the release notes are extracted from it) and keep the tree clean. Never hand-edit
`index.json`; `scripts/sync-market-index.mjs` derives it from tags and keeps untagged old
versions (1.0.0, 1.0.1, 1.0.13) as npm entries.

A tag must match `package.json` at that commit — both sync and `verify:index` refuse
otherwise. The listing entry's `source.commit` is the tagged code commit (the tag itself is
one commit later and carries the listing); installing that commit is the release.

Because this repository has no build and no tests, the evidence for a release is one
manual pass on Dev AryaCode: install the tagged build (or the release tarball) there, drive
one Windows window through a ref, load one page through the browser lane, press Esc and see
it stop; record it in `HANDOFF.md` with the version and digest. The launch facts:
`ARYACODE_REPO` must point at a checkout with `node_modules`; use
`DSH_DESKTOP_RENDERER_DEBUG_PORT=9333` (9222 is commonly taken); from an agent shell
Electron needs `ELECTRON_DISABLE_SANDBOX=1` (sandboxed child processes fail to launch —
see the HANDOFF launch note); swap versions with `pnpm remove` + `pnpm add <spec>` in the
dev profile; stop only `electron.exe` whose command line matches `*AryaCode-dev*`, never
`node.exe`. A hot-copy into a profile's `node_modules` is a debug aid, never a release.

The plugin-manager's generic **Update** action only understands registry installs; updates
for a git install go through the market card (or remove + reinstall). The engines remain
pinned npm dependencies (rule 4) — only this plugin's own publishing moved to git.
