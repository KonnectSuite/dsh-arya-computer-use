# Agent notes — dsh-arya-computer-use

`@aryacode/dsh-plugin-arya-computer-use` (version lives in `package.json` — never pin it here):
computer use for DSH / AryaCode built on Vercel's own MCP servers. The desktop lane is
`agent-desktop mcp` (`desktop_*` tools, UIA accessibility refs); the browser lane is
`agent-browser mcp` (`agent_browser_*` tools). This plugin adds only a thin policy relay, a password
vault, the takeover overlay / Esc stop and the settings page.

There is no build step. `files` in `package.json` is the exact set that reaches a profile, so a file
that is not listed ships nothing at all.

## Layout (2.0.0)

| Path | What it is |
|---|---|
| `index.js` | Host half: the `cordis` row, settings, MCP lane registration, status + vault routes, market-index self-registration |
| `client.js` | Settings page, plugin rows and chat step rows (client half, `platform: web`) |
| `cordis.patch.yml` | The row this bundle inserts |
| `mcp/policy-relay.mjs` | The only MCP process of ours: `node mcp/policy-relay.mjs desktop\|browser` spawns the Vercel MCP server unchanged and relays JSON-RPC |
| `mcp/vault.mjs`, `mcp/vault-http.mjs`, `mcp/vault-relay.mjs` | Password vault: DPAPI store, `/plugins/arya/vault` route, `vault_list` / `vault_fill` tools |
| `mcp/settings.mjs`, `mcp/takeover.mjs`, `mcp/activity.mjs` | Settings bridge + legacy repair, overlay control, activity feed + driver lock |
| `mcp/lane-backoff.mjs` | The built-in Computer Use back-off decision (pure, no host imports): when DSH's `cuaEnabled` is enabled, the desktop lane withdraws |
| `skills/arya-desktop/SKILL.md` | The skill: Vercel's own guides, the vault rule, headed and pixel-tools notes |
| `scripts/` | PowerShell/C# helpers (`dpapi.ps1`, takeover, hide-consoles) + check / verify / market-index / release scripts |
| `test/vault.test.mjs` | `npm test` — vault, relay, settings and wiring checks (Node test runner) |
| `index.json` | The market listing this repo serves through jsDelivr (derived from git tags) |
| `CHANGELOG.md`, `HANDOFF.md`, `docs/PLAN.md` | Release history, engineering record, historical 1.0.x plan — history, not positioning |

Removed in 2.0.0 and not to be brought back: `mcp/adapter-server.mjs` (the bespoke 30-tool adapter),
`mcp/quiet-input.mjs` + `scripts/quiet-input.ps1`, `mcp/browser-launcher.mjs`, the `ocr` tool +
`scripts/ocr.ps1`, the `bin` entry, and the `toolPreset` / `browserToolFlags` settings.

## Rules

1. **Vercel's MCP servers are the source of truth for tools.** Their names, schemas, descriptions and
   results reach the model unchanged. Do not re-implement a Vercel tool in this repo, do not rewrite a
   tool schema, and keep the relay's own logic to: the pixel-tools deny-list, the two vault tools on
   the browser lane, the overlay target observation, and the facts files for the status page.
2. **Pixel tools are on by default (2.4.0).** `pixelTools` lists `desktop_screenshot` and
   `agent_browser_screenshot` as Vercel's own tools. With `pixelTools: false` the relay drops
   `desktop_screenshot` and `agent_browser_screenshot` from every `tools/list` page and refuses a
   `tools/call` for either with a fixed `TOOL_DISABLED` isError without reaching the engine. Never
   add another screen-capture path while the setting is off. A change is announced with
   `notifications/tools/list_changed`.
3. **Headed is a server switch, not a per-call flag.** `headedDefault` (default `false`) starts the
   desktop MCP server with `--headed`, so every call shares it; the plugin restarts the desktop lane
   through the MCP manager when the setting changes. There is no `physical: true` argument.
4. **The engines stay pinned npm dependencies.** `agent-desktop@1.4.1` and `agent-browser@0.45.1`
   (exact pins, Apache-2.0, `NOTICE.md` attribution; never vendored). agent-desktop ships its natives
   in its own `bin/`; agent-browser brings its native in an *optional platform package*
   (`@agent-browser/cli-*`) — never judge its readiness by scanning `bin/`. Resolve them through
   `desktopNativeBin()` and `nativeBin()` in `mcp/policy-relay.mjs` (also what `index.js` uses).
5. **Registration goes through the harness MCP manager when it exists.** `ctx.mcpManager.register(name,
   entry)` (`via: 'mcpManager'`) with `serverName` `arya_desktop` / `arya_browser`; only when no
   manager is reachable does `index.js` mount the lanes in-process through `@deepseek-ai/dsh-mcp-client`
   (`via: 'mcp-client-fallback'`). Desktop: `toolLoading: 'on-demand'` (75 tools via the harness
   loader `mcp__arya_desktop__load_tools`); browser: `toolLoading: 'eager'` (36 + 2 vault tools);
   `toolCallTimeoutMs: 315000`, `failOnStartupError: false`. The status route reports which path won.
6. **A password exists only in the browser-lane relay process memory**, between the DPAPI decrypt and
   the fill message sent to the agent-browser child over its stdio pipe. No tool result, error, log,
   activity row or file may carry it; outgoing child messages are scrubbed and the child's reply to a
   fill is consumed and discarded. `vault_list` returns `{id, label, site, username, notes}` only.
   `vault_fill {id, submit?}` reads the page URL first and refuses `host_mismatch` unless the page host
   matches the entry site (exact host, or a subdomain for `*.domain`; stored scheme/port/path prefix
   honoured) — before any decrypt or fill. No tool accepts a password argument.
7. **Wire tool names.** The harness names a server's tools `mcp__<serverName>__<rawName>`:
   `mcp__arya_desktop__desktop_*` (75; on-demand loader `mcp__arya_desktop__load_tools`) and
   `mcp__arya_browser__agent_browser_*` (36 in `core`, incl. `dialog_status`/`accept`/`dismiss`) plus
   `mcp__arya_browser__vault_list` / `vault_fill`. `client.js` registers `tool.call.toolview` rows by
   those wire names: desktop keys are `'mcp__arya_desktop__' + <desktop_* name>`, browser keys are
   `'mcp__arya_browser__agent_browser_' + <short name>`. Never register a bare key and never apply a
   prefix to the other lane's names — a bare key collides with a first-party card (`read` belongs to the
   shipped read toolview) and a keyed-slot collision throws at renderer startup (issue #1).
   `mcp/activity.mjs` labels every `desktop_*` tool name.
8. **Old saved settings must not break loading.** Configs saved by 1.1.0 or earlier may carry
   `toolPreset`, `browserToolFlags`, `screenshotDir`, `engineCallTimeoutMs`, `leaseRetryBaseMs`;
   `repairStaleSettings()` drops and reports them. Do not add those fields back.
9. **Tests are the gate.** `npm run check` (syntax), `npm test` (vault, DPAPI, relay unit tests with a
   fake child, settings repair, wiring checks; DPAPI cases run on Windows), `npm run verify:package`
   (every `exports` / runtime path is in `files`), `npm run verify:index`. Keep them green.
10. **Public surfaces state what this plugin is, not what it replaced.** README (both languages) and
    `locale/en.json` lead with the Vercel MCP positioning; history stays in `CHANGELOG.md`,
    `HANDOFF.md` and `docs/PLAN.md`.
11. **The built-in Computer Use owns the desktop when it is on (3.4.0).** DSH 0.4+ ships
    `@deepseek-ai/dsh-cua` (the `cua` tool, profile row `ui-cua`) — desktop apps only, **no browser
    control**. The plugin detects it by injecting `cuaEnabled` (a value-constant-true service whose
    availability check tracks its enabled setting): while the probe is active the desktop lane
    withdraws (`syncDesktopLane` + the mount-pass filter; the pure decision lives in
    `mcp/lane-backoff.mjs`) and returns when the built-in is turned off — live, no restart. Never
    gate the browser lane, vault, settings, takeover or live hub on it. Never use
    `reflect.get('cuaEnabled')` for detection — it returns the value regardless of the check; it
    feeds only the status route's `builtInCua.present` field.

## Releasing

**npm publishing stopped at 1.0.18.** Do not run `npm publish` for this package. A release is a git
tag: the repo at `v<version>` is the artifact, and `index.json` pins the tag's code commit. One
command does the whole flow:

    npm run release -- <version> --message "subject"

It bumps `package.json` / `package-lock.json`, runs `check`, `verify:package` and `verify:index`,
commits, tags, regenerates `index.json` from the tags, commits the listing, moves the tag onto it,
pushes, attaches the tarball + sha256 to the GitHub release, then verifies the remote. Before running
it: write the `CHANGELOG.md` entry with the exact `## <version>` heading and keep the tree clean.
`scripts/sync-market-index.mjs` derives `index.json` from tags (untagged old versions stay as npm
entries); a tag must match `package.json` at that commit. The plugin-manager's generic **Update**
action only understands registry installs; updates for a git install go through the market card (or
remove + reinstall).

Evidence for a release is a pass on Dev AryaCode: install the tagged build, confirm both lanes mount
(status route: `via`, tool counts), drive one window through a ref, load one page through the browser
lane, press Esc and see it stop; record it in `HANDOFF.md` with the version and digest.
