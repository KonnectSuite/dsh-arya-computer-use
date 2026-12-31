> **3.3.0 — the vault holds credentials only.** The Password vault stores the saved sign-in (label, site, username, encrypted password, optional Remember me choice and browser lane) and nothing else. The old agent-notes fields (`whenToUse`, `instructions`), their "For your agent" dialog column, the `vault_learn` tool and the guide-approval UI are **retired**: sign-in steps belong to the login skill. Notes already on disk from earlier versions are kept untouched and shown to the person read-only as **Old vault notes** (copy / export); they are never returned to the model. Login guides and inventory backups are version 2 and carry the saved sign-in only; version 1 files still import and their old notes become read-only Old vault notes. Sections below that mention `vault_learn`, "When to use this login", "How to sign in — for the agent" or `ownerGuide` describe older releases and no longer match this build — see `docs/3.3.0.md`.

# Arya Computer Use

[![Version](https://img.shields.io/badge/version-3.2.1-informational.svg)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platform Windows](https://img.shields.io/badge/platform-Windows-0078D4)
![DSH 0.3.0-rc.2](https://img.shields.io/badge/DSH-0.3.0--rc.2-6b4fbb.svg)

Computer use for DeepSeek Harness / AryaCode, built on Vercel's own MCP servers —
[`agent-desktop mcp`](https://github.com/vercel-labs/agent-desktop) (Windows accessibility tools,
`desktop_*`) and [`agent-browser mcp`](https://github.com/vercel-labs/agent-browser) (web lane,
`agent_browser_*`) — registered through the harness MCP manager with a thin policy relay, a
password vault and a takeover UI: the driven window is framed, the progress panel shows each
action, and a global **Esc** stops it.

**3.0.0 unlocks both lanes:** the browser lane serves the everyday tool surface by default (80 browser tools + 2 host-answered request tools plus the 4 vault tools = 86,
with all 161 one preset away), downloads are plugin-owned and verified on disk, browser calls are
visible and stoppable like desktop calls, a saved lane setting restarts its lane by itself, every
limit is below the harness ceiling, and the settings page is rebuilt around the knobs. Every
setting and rule is listed in [docs/3.0.0.md](docs/3.0.0.md).

**3.0.1 gates the overlay on visible work:** the on-screen indicator, framed window and progress
panel now appear only for work you can see — every desktop call, and browser calls while the
browser window is shown (or attached to your own browser). A headless browser call takes the
quiet lease: the driver lock and the Esc stop still apply, nothing is drawn on screen.

**3.1.0 adds watch, take control, approve with a picture (browser lane; local, not yet released):**
while the browser lane works the chat carries a live picture of the page with a state pill
(Agent working / Needs you / You're in control / Stopped), a Snapshot button and **Take control**;
the agent asks through `agent_browser_request_user_help` (sign in, code, human check, choice) and
`agent_browser_request_approval` (one action, target ring, what will change, **Yes — do it** then
**No — cancel**, a 90 s freshness rule, a timeout that is never a yes); the person's clicks, keys
and wheel go to the real page while they hold it, and **Hand back to Arya** ends it with the agent
continuing from a fresh snapshot. Every live route is loopback-only with a Host/Origin guard and
a per-app-session capability token; the hold gate refuses only browser-lane calls while a person
holds the browser. Tools listed in the default profile: **82 browser + 4 vault = 86** (80 engine
browser tools + the 2 host-answered request tools + 4 vault). Details and limits:
Snapshot pictures are change-gated (identical picture skipped, at most one every 2 s, newest 12 step pictures per session kept, newest 48 overall, 24-hour life); with **Snapshots** off the live view keeps running, and with **Live view** off no live card is mounted on working browser rows (3.0.1 DOM). Every no-picture case says why: screenshots off, live view off, stream lost with Retry, or a capture that failed. Details and limits:
The live card is quiet (3.1.0 rework #6): one picture, one state pill, one primary action — no Live chip, no duplicate buttons, no ticking clock while frames flow — and its **Expand to full screen** icon opens the same live view as a full-window overlay with a 48 px top bar and the same controls; Esc leaves the expanded view only and **never hands control back**.

[docs/3.1.0.md](docs/3.1.0.md).

**3.2.1 hardens the vault and the browser lane (same release, after an independent threat-model review):** every vault and secure-card request now passes the loopback peer + loopback Host + same-Origin + per-launch capability-token guard, with the token only in a custom header (`x-aryavault-token` / `x-aryasecure-token`, never a query string); the capability bootstrap answers only the AryaCode renderer's own same-origin `fetch()` (`x-arya-client: aryacode` + Sec-Fetch cors), so a top-level navigation or a foreign page gets nothing. While a just-filled password sits in the page (`vault_fill` without submit), the lane relay replaces that exact live secret — raw or JSON/HTML/URL-encoded — with `[redacted]` in every child→host tool result (`eval`, `get_html`, `read`, `snapshot`) until a successful submit, a navigation or lane exit; ordinary page text is untouched. `vault_learn` and guide approval refuse proposed notes that contain the entry's current password. Add-vs-update is re-resolved on the server at save time from the confirmed canonical site + normalized username (a model `entryId` only preselects the card); a password-only update changes only the secret and `updatedAt`. The card shows the stored site in canonical form with wildcard / punycode / `http://` warnings, the model's reason quoted as untrusted text, the consequence on the button, a standing-authorization sentence, and a warning when the browser lane is on a different site. Details: [docs/3.2.1.md](docs/3.2.1.md).

**3.2.0 hardens sign-in — the person types every password in a secure card inside AryaCode, never in chat.** New browser-lane tool **`vault_request_login`** takes metadata only (`site`/`url`, optional `username`, `label`, `reason`, optional `entryId`, `timeoutSeconds`) and opens the Computer Use plugin's own modal card on the person's screen (an iframe served from the plugin's loopback route, not a web page and not chat). The card shows the exact site/origin, label and username, whether it CREATES a new vault login or UPDATES an existing one, and why Arya is asking; the person can correct the site, username or label before saving. A matching saved login (same site and username, normalized) is updated in place by default and keeps every other field (`whenToUse`, `instructions`, `rememberMe`, browser lane, created dates); several matches make the person choose; otherwise a new login is created. The password is masked, posted straight from the card to the trusted local host vault store (existing DPAPI vault), and never enters a tool argument, a tool result, the chat, a session log, an audit line or a screenshot — the tool returns only metadata (`status` saved/updated/cancelled/timeout, entry id, label, site, username, browser lane). No tool accepts or returns a plaintext password — `vault_get` never decrypts it; `vault_fill` fills without revealing it. A request id is unguessable and bound to the session; one card is open at a time; cancel, timeout and replay change nothing; with the UI unavailable the call fails closed. The skill and tool descriptions now say: for a missing login call `vault_request_login` to create, and for a rejected or expired saved login request an update for that entry, then `vault_fill`. One-time codes and CAPTCHAs stay with the existing `agent_browser_request_user_help` live panel (the person types them there, never in chat). Listed tool count is now **82 browser + 5 vault = 87** (3.1.x said 4 vault = 86). Docs: [docs/3.2.0.md](docs/3.2.0.md).

**3.1.2 is guidance only — skill and docs, no engine change, no new tool.** The `arya-desktop` skill's Everyday rules now say: wait on something observable (`wait_for_text` / `wait_for_selector` / `wait_for_load`) instead of `wait_ms` (kept to 1–2 s, only when nothing observable exists); pass `observe: true` on page-changing calls as the norm for act-and-look instead of click → `wait_ms` → `snapshot`; write rich-text / contenteditable fields with real keystrokes (click the editor ref, Ctrl+A, type/press Enter, Save, reload, wait_for_text, re-read); fill date and time inputs with ISO then verify a value that depends on them, or use the page's own picker with real clicks; treat `eval` as an escape hatch for values the read tools do not expose (no eval clicks, no DOM tagging); and recover from a `covered by …` click by dismissing or scrolling the target to mid-view, taking a fresh snapshot and retrying once. From two exported sessions reviewed 2026-12-20.

## What it does

- **A thin bridge around the Vercel MCP servers.** The plugin spawns `agent-desktop mcp` and
  `agent-browser mcp` unchanged and registers them with DSH's MCP manager (`ctx.mcpManager.register`,
  falling back to an in-process MCP client when the host lacks that service). The model sees
  Vercel's tools, schemas and descriptions as the engines ship them: **75 desktop tools**
  (`desktop_snapshot`, `desktop_click`, `desktop_find`, `desktop_list_windows`, `desktop_skills_get`,
  `desktop_batch`, …) and **80 browser tools in the default `core,debug,tabs` profile**
  (`agent_browser_open`, `agent_browser_snapshot`, `agent_browser_fill`, `agent_browser_download`,
  `agent_browser_batch`, `agent_browser_console`, `agent_browser_tabs_*`, …), plus the plugin's
  four vault tools (`vault_list`, `vault_get`, `vault_fill`, `vault_request_login`), and since 3.1.0 the two host-answered request tools (`agent_browser_request_user_help`, `agent_browser_request_approval`) — **82 browser + 4 vault = 86 tools** listed to Arya in the default profile.
- **The tool surface is unlocked (3.0.0).** Up to 2.4.3 the browser lane listed `core` only (36
  tools), which left upload, download, wait_for_download, pdf, console, errors, clipboard, batch,
  diff, confirm/deny, frame switching, hover, drag, find and get_html unreachable without hunting
  through settings. The default is now **`core,debug,tabs` — 80 tools** (measured: core 36, debug
  40, tabs 14; `core,debug` is 76). **`all` is 161 tools** and stays one preset away, as does every
  single profile (network 9, state 27, debug 40, tabs 14, react 8, mobile 15, webmcp 4) and any
  combination. The settings menu lists each with its measured count and a token note (Everyday
  about 16k tokens of tool descriptions per request, Everything about 27k). The desktop lane keeps
  its on-demand loading.
- **Managed downloads (3.0.0).** The browser lane saves every download into a folder of its own —
  **Download folder** `browserDownloadPath`, default `<home>\Downloads\Arya Computer Use`, given to
  the engine as `AGENT_BROWSER_DOWNLOAD_PATH` with a native Windows path. Around
  `agent_browser_download` and `agent_browser_wait_for_download` the relay (`mcp/downloads.mjs`)
  waits for the new file to stop growing and for its `.crdownload` companion to disappear, moves it
  into `<folder>\<session>\<name>` (never overwriting: a second copy lands as `name (2).ext`),
  repairs a missing extension from the file's own bytes, verifies it on disk, and returns the real
  path to the agent as `arya.path` in the tool result — because on this PC the engine's JSON
  envelope can say `"Download was canceled"` while the file is byte-correct on disk (measured). The
  vendor's own verdict is kept under `vendor` and a `note` explains any disagreement. The skill
  teaches the agent to use these tools and the returned path, never a hand-rolled curl or
  `Invoke-WebRequest`. Empty the setting to turn managed downloads off; it is not used while
  attached to your own browser over CDP. Verified live 2026-12-19 through the real relay with agent-browser 0.45.1 (Chrome 158): click + wait filed `quarterly-report.pdf` (148 bytes) in the session folder, an extensionless link became `statement.pdf`, and a repeat landed as `quarterly-report (2).pdf`, each with `arya.verified: true` while the engine's own verdict was kept under `vendor`.
- **Policy relay (`mcp/policy-relay.mjs`).** One small relay in front of each Vercel server. It
  relays MCP JSON-RPC verbatim except: (a) while **Pixel tools** is off it drops every capture
  surface from the tool lists and refuses calls to them with a fixed `TOOL_DISABLED` error —
  desktop `desktop_screenshot`; browser `agent_browser_screenshot`, `agent_browser_record_start`,
  `agent_browser_diff_screenshot`, `agent_browser_pdf`, `agent_browser_inspect`; (b) it appends
  `vault_list`, `vault_get`, `vault_fill` and `vault_request_login` to the browser lane and answers them
  in-process — `vault_list`'s description carries a live "Saved sign-ins: label"
  line built from the vault, and a vault edit raises `notifications/tools/list_changed`; (c) it
  observes successful results to feed the takeover overlay's target file; (d) since 3.0.0 it wraps
  the two download tools, clamps per-call waits to what the harness can hold, and injects
  `restore: true` on `agent_browser_open` / `agent_browser_tab_new` while Remember browser sessions
  is in force. No tool schema or result is rewritten.
- **Browser calls are visible and stoppable (3.0.0; overlay gated in 3.0.1).** `agent_browser_*` and
  `vault_fill` take the browser lane's takeover lease: the activity file names `lane: "browser"`, the
  one-driver lock covers both lanes
  (`COMPUTER_USE_BUSY: Another conversation is driving the computer (desktop or browser)…`),
  and **Esc** (or the custom stop shortcut) ends a running browser call at once with a result that
  names the stop. The on-screen indicator, framed window and progress panel appear **only for
  visible work**: every desktop call, and a browser call only while the browser lane shows a
  window (**Show the browser window** on, `browserCdp` attached to your own browser, or
  `AGENT_BROWSER_HEADED` set for the host). A headless browser call — the default — takes the
  quiet lease: same driver lock and Esc stop, nothing drawn. `vault_list` and `vault_get` are local and take no lease.
- **Lane settings apply when saved (3.0.0).** Saving a setting a lane reads at start restarts that
  lane automatically (`ctx.mcpManager.restart`): 25 browser keys and 4 desktop keys are classified
  by `laneSettingsChanged`. The settings page has **Restart browser lane** / **Restart desktop
  lane** buttons and the same action on Status; the facts come from the loopback route
  `/plugins/arya/lanes` (GET, and POST `{action:"restart", lane}`). Where the host cannot restart a
  lane in place the page says "Restart AryaCode to apply lane settings…" instead of pretending.
  `pixelTools` applies to the next call with no restart at all.
- **Limits that tell the truth (3.0.0).** The host kills an MCP tool call at **315 000 ms**
  (`toolCallTimeoutMs`), so a per-call `waitTimeoutMs` / `timeoutMs` is clamped to **300 000 ms**
  and the old 600 s promise is gone. The default browser call timeout is capped at **30 000 ms**
  (0 = the engine's 25 000); a longer single wait goes on the call. The relay's table of calls in
  flight is capped at 1 024 entries. Confirmation actions can no longer dead-end the agent: when
  **Actions needing confirmation** is set, the `debug` profile is added to the tool list
  automatically so `agent_browser_confirm` and `agent_browser_deny` exist to release or refuse a
  held action (an unanswered hold is auto-denied by the engine after 60 s).
- **Pixel tools on by default (2.4.0, now complete in 3.0.0).** `desktop_screenshot` and the
  browser capture tools are listed and work like Vercel's other tools. Turning **Pixel tools** off
  means nothing is captured: no screen, page or video capture at all.
- **Browser lane launches on Windows (2.4.1).** The relay adds `--do-not-de-elevate` to
  `AGENT_BROWSER_ARGS` (merged, never twice) so Chrome keeps the browser process it starts instead
  of handing over and being reported as "Chrome exited early (exit code: 0) without a DevTools
  endpoint".
- **Allowed domains no longer break the browser lane (2.4.3).** agent-browser refuses an allowlist
  together with a restore replay. Remember browser sessions is off while **Allowed websites** is
  set, so the lane opens normally; the page shows it as paused with the reason.
- **Browser-lane settings reach the engine (2.4.3).** `agent-browser mcp` starts a fresh CLI child
  per tool call and hands it only the server's environment, ignoring its own `--profile`, `--state`,
  `--headed`, `--idle-timeout`, `--confirm-actions`, `--namespace`, `--ca-cert`, `--use-system-ca`,
  `--cdp` and `--executable-path` flags (measured). The relay passes only `--tools` and `--session`
  on the command line and carries every other browser setting as its `AGENT_BROWSER_*` variable
  (one comma-joined `AGENT_BROWSER_CONFIRM_ACTIONS`, not one flag per action).
- **Headed is a server switch.** **Real mouse and keyboard** (off by default) starts the desktop
  MCP server with `--headed`, so every call may use physical input; saving that change restarts the
  desktop lane.
- **Takeover UI.** While a call is in flight the target window is framed and the progress panel
  shows the step. All of it ends when the call returns, fails or is stopped, on
  `desktop_session_end`, when the framed window is closed or minimised, on **Esc**, when the
  session is disposed and after the `indicatorIdleMs` linger. It works across monitors: the frame
  lands on the display that holds the target window (negative virtual-screen coordinates included)
  and the progress panel follows it, using that display's per-monitor DPI.
- **Password vault (3.3.0: credentials only).** Saved sign-ins live in an encrypted, per-Windows-user
  vault. Each entry holds the saved sign-in only — label, site, username, encrypted password, optional
  **Remember me** choice and its own browser lane. `vault_list`, `vault_get`, `vault_fill` and
  `vault_request_login` let the agent use a saved sign-in without ever seeing the password; sign-in
  steps live in the login skill, never in the vault.
- **Settings page.** Status and options live at **Settings -> Plugins -> Computer Use**.
- **No vendored engines.** `agent-desktop` 1.4.1 and `agent-browser` 0.45.1 are pinned npm
  dependencies, installed with the plugin.
- **Yields to the built-in Computer Use (3.4.0).** DSH 0.4+'s built-in Computer Use (the `cua`
  tool) covers desktop apps only. When it is enabled, this plugin withdraws its desktop lane so
  the two never drive the desktop at the same time — and brings it back when the built-in is
  turned off, live, without a restart. The browser lane, password vault and takeover never back
  off: the built-in has no browser control.

## Screenshots

![The Arya Computer Use page in AryaCode](docs/preview.png)

![Password vault: saved sign-ins as cards, each with its keyword line and an Agent guide chip](docs/vault/vault-01-list.png)

![The Add sign-in dialog: the two-column sheet with the "For your agent" fields](docs/vault/vault-04-add-empty.png)

![A card's Agent guide opened: the sign-in steps the agent follows](docs/vault/vault-02-guide.png)

A walkthrough with screenshots is in [docs/vault.md](docs/vault.md). Sharing a login with another person, exporting every login as one backup file and importing it, the agent's own proposed notes and their approval, and the per-login Remember me setting are covered in [docs/share-login.md](docs/share-login.md). Every setting, tool profile and limit of 3.0.0 is in [docs/3.0.0.md](docs/3.0.0.md).

## Requirements

| Component | Requirement |
| --- | --- |
| Host | DSH / AryaCode `>=0.2.1-rc.3 <0.4.0 \|\| ^0.3.0-rc.2` (verified on AryaCode 0.3.0-rc.2) |
| Node.js | `>=22` |
| OS | Windows; the desktop lane uses Windows UI Automation |
| Permission | Accessibility permission must be granted (`desktop_status` reports `accessibility: granted`) |
| Elevated windows | To drive a window running as administrator, run AryaCode as administrator too |

## Install into DSH / AryaCode

### From the Arya plugin index (Discover)

1. Open **Plugins -> Discover**.
2. Choose **Add index source** (or the index menu -> **Manage index sources...**) and add the
   shared Arya plugin index:

   ```text
   https://cdn.jsdelivr.net/gh/KonnectSuite/arya-plugin-index@main/index.json
   ```

3. Find **Arya Computer Use**, open its page and press **Install**.

### From Plugin Manager (Git)

1. Open **Plugins -> Installed** and install a plugin from a Git spec.
2. Enter `github:KonnectSuite/dsh-arya-computer-use` (default branch), or pin a release tag with
   `github:KonnectSuite/dsh-arya-computer-use#v3.4.0` (the newest tagged release).
3. Confirm the install and restart AryaCode if the Plugins page asks.

### Not from npm

AryaCode plugins are distributed from GitHub and the plugin index above. This plugin is **no
longer installed from npm**; the registry copy may be missing or older. Do not `npm install` it
into a profile.

## Usage

1. After install, open **Settings -> Plugins -> Computer Use**. The header chips show both lanes at
   a glance — **Desktop apps — Ready · 75 tools** (or **Desktop apps — Ready (not elevated) · 75 tools** when AryaCode is not running as administrator) and **Browser — Ready · 82 browser + 4 vault = 86 tools** on a healthy install — and
   **Status** has the full facts (engine versions, tool counts, applied environment).
2. **Pixel tools** is on: the agent can use `agent_browser_screenshot` or `desktop_screenshot` when
   it needs to see the page or window. Turn on **Real mouse and keyboard** only when an app needs
   physical input; saving restarts the desktop lane with `--headed`. Leave **Tools Arya can use** on
   **Everyday (recommended) — 80 tools · core,debug,tabs** (plus the 4 vault tools); switch to **Everything — 161 tools · all** when a
   task needs hover, drag, find, get_html or the network/state/mobile profiles. Both are listed in
   the menu with their measured tool counts and token cost.
3. Ask the agent in chat to operate an application or a web page. Vercel's own tools do the work;
   the driven window is framed, the progress panel shows each step, and **Esc** stops the run —
   desktop or browser.
4. Downloads go to **Download folder** (default `Downloads\Arya Computer Use`, one subfolder per
   browser session). The tool result carries the verified path; nothing else is needed.
5. To let the agent sign in to a site that needs an account, save the sign-in under **Password
   vault** first (see below) — its **When to use this login** and **How to sign in** notes are what
   the agent reads to pick it and follow your steps; the agent then calls `vault_list`, `vault_get`
   and `vault_fill` instead of asking you for the password.
6. For the desktop engine's own guidance the agent reads `desktop_skills_get` (`desktop`,
   `platform`); the plugin's own skill (`skills/arya-desktop/SKILL.md`) covers both lanes in full:
   the vault, lanes, downloads, the whole browser tool set, desktop pixel/UIA/window/clipboard tools
   and the limits.

## What the settings page shows

- **Header:** the plugin title, version, package name; a live status chip per lane (Ready / Not
  connected, tool count); a **Stopped — resume to let Arya act again** chip with **Resume control**
  while a stop is in force; a notice when the host could not restart a lane.
- **Safety at a glance:** screenshots on/off, real mouse & keyboard on/off, one driver on/off,
  websites listed or any, action holds some/none, tool profile with its count.
- **Desktop apps:** Use the real mouse and keyboard · Outline the app Arya is working in · One conversation drives
  at a time (with a one-line consequence caption each); Screen capture (Let Arya take screenshots); Stop and
  resume (Esc — always works — and the custom stop shortcut); Advanced desktop options (Desktop
  session name, Desktop agent id, Write a desktop trace file, Restart desktop lane).
- **Browser:** Safety and limits first (Allowed websites, Remember browser sessions — shown paused
  with the reason while an allowlist or CDP is in place, Engine holds for confirmation); Browser
  behaviour (Show the browser window, Download folder with Browse, Clear browser data); Tools Arya
  can use — its one row is **Tool set** — a preset menu with plain names, measured counts and the
  token note; Advanced browser options (Browser executable path, Chrome profile, default session,
  Connect to my browser, Saved sign-in state, namespace, idle timeout, custom CA certificate, trust
  the system store, default call timeout, max output per call, Mark page content as untrusted,
  Allow local file addresses, screenshot folder/format/Screenshot JPEG quality, proxy and bypass,
  User-Agent override, action policy file, Restart browser lane).
- **On-screen indicator & panel:** indicator banner, remote visibility, position, linger, text,
  agent name, preview; progress panel on/off, lock, mode, lock shortcut, geometry, open panel.
- **Password vault** and **Status** as described in [docs/vault.md](docs/vault.md).
- A **sticky Save bar** at the bottom shows `Unsaved changes` or `Save after making changes`, with
  **Discard changes** and **Save changes** always one click away.

## Password vault

A per-Windows-user store of website sign-ins the agent may use, so it can log in to a site that
needs an account instead of asking you for the password or stopping at the login page.

A walkthrough with screenshots is in [docs/vault.md](docs/vault.md). Sharing a login with another person, exporting every login as one backup file and importing it, the agent's own proposed notes and their approval, and the per-login Remember me setting are covered in [docs/share-login.md](docs/share-login.md).

**Managing entries.** Open **Settings -> Plugins -> Computer Use -> Password vault**. The tab is a
card grid: a header with a lock icon, the count ("N saved sign-ins"), a search box (name, site or
keyword) and a primary **Add sign-in** button; one card per entry with a coloured site monogram,
the label, the site host, the username, the password shown only as dots and the last-updated date,
with **Edit** and **Delete** (two-step confirm) on each card. With nothing saved it shows an empty
state with an **Add your first sign-in** button. Add and Edit open a two-column dialog (720 px):
Label, Site (`example.com`, `www.example.com` or `*.example.com`, optionally with a scheme and
path such as `https://example.com/login`), Username and Password (a show/hide eye; never pre-filled
when editing — leave it blank to keep the saved one) on the left, and on the right a column headed
**For your agent** with two optional fields:

- **When to use this login** — one line, up to 300 characters: the words a task would mention, what
  the login unlocks and how you would ask for it.
- **How to sign in — for the agent** — up to 4,000 characters and 40 lines: anything beyond
  username and password (a two-step sign-in, "pick No on Stay signed in", an MFA number match you
  approve on your phone). Enter is a newline there; Ctrl+Enter saves.

Esc closes the dialog, Enter saves from the short fields, and a counter appears as a limit
approaches; over a limit it says how many characters (or lines) to shorten and holds **Save**
disabled. A save failure keeps the dialog open with the reason inside it. Old entries that carried
their text in **Notes** show it in *When to use this login* and migrate on the next save (the file
stays format 1).

**How the agent uses it.** The web lane (`arya_browser`) gains four tools next to the
agent-browser tools:

| Tool | What it does |
| --- | --- |
| `vault_list {query?, session?}` | Lists saved entries as `{id, label, site, username, rememberMe, browserSession, hasPassword}` and names the browser session it answered for, with each entry's lane. `query` keeps the entries where every word appears in the label, site or username. There is no password or secret field and no agent notes. |
| `vault_get {id}` | One entry's saved sign-in fields. The password is never returned and is not decrypted; no host check applies to reading. |
| `vault_fill {id, session?, submit?}` | Fills the entry's sign-in in the entry's own browser lane: with no `session` (or the entry's lane) it uses the entry's `browserSession`; a different `session` is refused `wrong_lane` (naming the lane) before anything is decrypted or a browser call is made. Checks the current page URL of that lane against the entry site, then fills the username and password fields of the login form on that page. Reports booleans only (filled, verified, submitted). With `submit: true` it clicks the submit control, or presses Enter when there is none. On a username-only first step of a two-step sign-in it fills the username, leaves the password encrypted, and says the password step follows: call `vault_fill` again on the password page. A successful result carries `signInHints`: the entry's browser lane and, when the person set it, whether to tick the site's Remember me box. |
| `vault_request_login {site, reason, url?, username?, label?, entryId?, timeoutSeconds?}` | **3.2.0.** Opens the plugin's secure password card on the person's screen inside AryaCode for a login that is missing, has no saved password, or was rejected. Metadata in, metadata out — never a password: the person types it in the card and it goes straight to the DPAPI vault. A matching saved login is updated by default (other fields kept); `entryId` pins one; none creates a new login. Result: `status` saved / updated / cancelled / timeout, entry id, label, site, username, browser lane. |

**How the agent knows a sign-in exists.** `vault_list`'s tool description states the rule — call
`vault_list` before saying you cannot access a site, before asking the person for a login, and
whenever a task names a system — and ends with a live line built from the vault:
`Saved sign-ins: Contoso Knowledge Base — Contoso knowledge base, TechConnect, …; Litware Expenses — expense reports, …`
(label only: no username, no site). The relay rebuilds it on every `tools/list` and
raises `notifications/tools/list_changed` within a second of a vault edit or a pixel-tools change.

**One login, one browser lane.** Each entry has an optional `browserSession`. Unset, the entry gets
its own lane — `login-v-<id>`; a name makes it a custom lane (the same name on two entries shares
one lane on purpose); **Use the shared browser session** (empty) uses the host default session.
`vault_list` / `vault_get` return the lane, the **Browser lane** field in the dialog sets it, and
`vault_fill` fills the entry's own lane; another `session` is refused `wrong_lane`. Remember browser
sessions keeps each lane signed in on its own (`restore: true` on `agent_browser_open` /
`agent_browser_tab_new`, keyed by the session name), and **Clear browser data** clears every lane.
`browserCdp` (your own browser) shares its cookies, so lanes cannot separate accounts there.

**Host rule.** `vault_fill` reads the current page URL first and refuses (`host_mismatch`, naming
the browser session it checked and the page it saw there) unless the page host matches the entry
site: the exact host as stored, or a subdomain for a `*.domain` entry; a stored scheme, port or path
prefix must match too. Nothing is decrypted or filled on a mismatch.

**Where the secret travels.** Passwords are encrypted with Windows DPAPI (CurrentUser scope,
helper `scripts/dpapi.ps1`) and decrypted only in the browser-lane relay process, after the host
check and the form lookup succeed. The password reaches agent-browser over that child process
stdin pipe (never a command line or a file); the child reply to the fill is consumed and
discarded, and every message leaving the relay is scrubbed. The settings page uses a
loopback-only, same-origin, JSON-only route, `/plugins/arya/vault` (GET list, POST
add/update/delete).

**Limits.** Anything running as your Windows user can decrypt the vault, the same trust your
browser own password store has; there is no master password in this version. The vault file is
`%LOCALAPPDATA%\dsh-plugin-arya-desktop\vault\vault.json` and holds no key. Vault tools are on
the web lane only; the desktop lane has none.

**Secure password card (3.2.0).** `vault_request_login` never opens a form in chat: it opens the plugin's own modal card over the AryaCode window. The card shows the exact site/origin, the label, the username and why Arya is asking, says whether it creates a new vault login or updates an existing one, and lets the person correct the site, username or label first. The password field is masked; submitting posts it straight from the card to the plugin's loopback vault route and the DPAPI store — it is never in a tool argument, a tool result, the chat, the session log, the audit log or a screenshot. The tool returns metadata only: `status` (`saved` | `updated` | `cancelled` | `timeout`), entry id, label, site, username and browser lane. Updating replaces only the secret, site, username and label; `whenToUse`, `instructions`, `rememberMe`, `browserSession`, `createdAt` and guides stay. Several matching logins make the person choose. Cancel, timeout and replays change nothing; one card at a time; available only while AryaCode's UI is running (the relay answers `host_required` otherwise). See [docs/3.2.0.md](docs/3.2.0.md).

**3.2.1 routing in one line.** The vault route (`/plugins/arya/vault`, every GET and POST) and the card routes require the app-session capability token in a custom header on top of the loopback/Host/Origin guard; the capability bootstrap answers only the renderer's own same-origin fetch (`x-arya-client: aryacode` + Sec-Fetch cors); a filled password is redacted from `eval` / `get_html` / `read` / `snapshot` results until submit or navigation; `vault_learn` refuses notes containing the current password; add-vs-update is re-resolved host-side at save time; a password-only update changes only the secret and `updatedAt`.

## Configuration

All options are on the **Settings -> Plugins -> Computer Use** page. No environment variable is
required for the normal path; the engine state roots stay at the engines' defaults. The variable
column names what the relay sets for the lane when the setting has a value — you never set these by
hand. [docs/3.0.0.md](docs/3.0.0.md) has the full one-row-per-knob reference.

**Desktop lane**

| Setting | Default | What it does | Variable / argument |
| --- | --- | --- | --- |
| Let Arya take screenshots — `pixelTools` | on | On: `desktop_screenshot` and the browser capture tools are listed and work. Off: every capture surface is dropped and refused (`TOOL_DISABLED`) — desktop `desktop_screenshot`; browser `agent_browser_screenshot`, `agent_browser_record_start`, `agent_browser_diff_screenshot`, `agent_browser_pdf`, `agent_browser_inspect`. Applies to the next call. | relay-side |
| Use the real mouse and keyboard — `headedDefault` | off | On: the desktop MCP server starts with `--headed` (every call may use physical input). Saving a change restarts the desktop lane. | `--headed` |
| Outline the app Arya is working in — `overlayDefault` | on | Lets the takeover overlay frame and show the window the agent is driving. | relay-side |
| One conversation drives at a time — `driverLockEnabled` | on | Driver lock over both lanes — desktop and browser. | relay-side |
| Custom stop shortcut — `stopShortcut` | empty | A second shortcut that stops a run like Esc. Esc is always shown as Esc. | takeover helper |
| Desktop session name — `desktopSession` | empty | Names the desktop session passed to agent-desktop. | `AGENT_DESKTOP_SESSION` |
| Desktop agent id — `desktopAgentId` | empty | Agent id passed to agent-desktop. | `AGENT_DESKTOP_AGENT_ID` |
| Write a desktop trace file — `desktopTrace` | off | Writes an agent-desktop `--trace` file into the plugin control folder. | `--trace <control>\desktop-trace.jsonl` |

**Browser lane**

| Setting | Default | What it does | Variable |
| --- | --- | --- | --- |
| Tool set — `browserTools` (card title: Tools Arya can use) | `core,debug,tabs` (82 browser + 4 vault = 86) | agent-browser profiles (`--tools`), plain name first: Everyday (recommended) 80 · core,debug,tabs, Everything 161 · all, Core only 36 · core, Core + debugging 76 · core,debug, Debugging only 40, Tabs only 14, Network only 9, Saved state only 27, React inspection only 8, Mobile and devices only 15, WebMCP only 4, or any combination. `debug` is added automatically when Engine holds for confirmation is set. Saving a change restarts the browser lane. | `--tools` |
| Allowed websites — `browserAllowedDomains` | empty | Domain patterns the lane may open, comma-separated. Pauses Remember browser sessions while set. Saving restarts the browser lane. | `AGENT_BROWSER_ALLOWED_DOMAINS` |
| Remember browser sessions — `browserRememberSessions` | on | Keeps each lane signed in: saves and restores its cookies and local storage by session name (`restore: true` on open / tab_new). Shown paused while an allowlist or CDP attach is in place. | relay-side |
| Engine holds for confirmation (advanced) — `browserConfirmActions` | empty | Engine policy actions held for confirmation; released with `agent_browser_confirm` or refused with `agent_browser_deny`; auto-denied after 60 s. `debug` is added automatically. | `AGENT_BROWSER_CONFIRM_ACTIONS` |
| Show the browser window — `browserHeaded` | off | Visible browser instead of headless. Also gates the on-screen indicator and progress panel for browser calls (3.0.1): with it off, headless browser work takes the quiet lease and shows no overlay. | `AGENT_BROWSER_HEADED=1` |
| Download folder — `browserDownloadPath` | `<home>\Downloads\Arya Computer Use` | Managed downloads: each finished file is moved into `<folder>\<session>\<name>`, verified on disk and its real path returned as `arya.path`. Empty = off; ignored over CDP. | `AGENT_BROWSER_DOWNLOAD_PATH` |
| Browser executable, Chrome profile, default session, saved sign-in state, Connect to my browser | empty | The browser to launch, the profile to reuse, the default session (`--session`), a state file, a CDP endpoint to attach to. | `AGENT_BROWSER_EXECUTABLE_PATH`, `_PROFILE`, `_STATE`, `_CDP` |
| Namespace, idle timeout, CA cert, trust the system store | empty / off | Isolation, daemon idle shutdown (`45s`, `30m`, `1h`), a PEM CA certificate, the Windows certificate store. | `AGENT_BROWSER_NAMESPACE`, `_IDLE_TIMEOUT_MS`, `_CA_CERT`, `_USE_SYSTEM_CA=1` |
| Default call timeout (ms) — `browserDefaultTimeoutMs` | 0 (engine 25 000) | 1 000–30 000; a longer single wait goes on the call as `waitTimeoutMs`, clamped to 300 000. | `AGENT_BROWSER_DEFAULT_TIMEOUT` |
| Max output (characters) — `browserMaxOutput` | 0 | Caps the characters a browser tool returns; 0 = engine default. | `AGENT_BROWSER_MAX_OUTPUT` |
| Untrusted-content boundaries — `browserContentBoundaries` | on | Wraps page content in boundary markers. | `AGENT_BROWSER_CONTENT_BOUNDARIES=1` |
| Allow local file access — `browserAllowFileAccess` | off | Lets pages load `file://` addresses (Chromium only). | `AGENT_BROWSER_ALLOW_FILE_ACCESS=1` |
| Screenshot folder / format / JPEG quality — `browserScreenshotDir`, `browserScreenshotFormat`, `browserScreenshotQuality` | empty / default / 0 | Where screenshots go, png or jpeg, and JPEG quality 1–100 (0 = engine default). | `AGENT_BROWSER_SCREENSHOT_DIR`, `_FORMAT`, `_QUALITY` |
| Proxy server, hosts that skip the proxy, user agent — `browserProxy`, `browserProxyBypass`, `browserUserAgent` | empty | Proxy and bypass list, and the User-Agent the lane sends. | `AGENT_BROWSER_PROXY`, `_PROXY_BYPASS`, `_USER_AGENT` |
| Action policy file — `browserActionPolicy` | empty | Absolute path to an agent-browser JSON action policy file. | `AGENT_BROWSER_ACTION_POLICY` |

On Windows the relay always merges `--do-not-de-elevate` into `AGENT_BROWSER_ARGS` and never sets `AGENT_BROWSER_RESTORE`; `agent-browser mcp` receives only `--tools` and `--session` on its command line.

## Development

```powershell
npm install          # or: npm ci
npm run check        # node --check on every shipped script
npm test             # vault store/DPAPI/fill/route + relay + activity + takeover + settings + wiring tests
npm run verify:package
npm run verify:index # validates this repo's own index.json
npm pack             # builds the installable tarball
```

`npm test` uses Node's built-in test runner; the DPAPI cases run on Windows and skip elsewhere.
The 3.0.1 suite had **160 cases** (153 in 3.0.0 + 7 added by the overlay gating in `test/browser-lane-control.test.mjs`); **3.1.0 has 247** (the 160 plus 87 in `test/live-hub.test.mjs` (31), `test/approval-prompt-310.test.mjs` (8), `test/rework-310.test.mjs` (11) and `test/rework2-310.test.mjs` (13) and `test/rework3-310.test.mjs` (10) and `test/rework4-310.test.mjs` (14)): `test/downloads.test.mjs` (13: the managed tools, extension
sniffing, safe names and collision suffixes, envelope reading, the three measured download cases,
same-name and outside-folder files, nothing-new passthrough, the relay end to end, wait clamping,
native download path), `test/browser-lane-control.test.mjs` (15: classification, overlay wording for
every browser short name, the headed visible lease and `lane: "browser"`, the headless default
(pending 0, indicator false, quiet lease), desktop calls always visible, toggling `browserHeaded`
between calls, `browserCdp` / `AGENT_BROWSER_HEADED` visible, the real `TakeoverControl` quiet
lease and its silent arm, `overlayState`, the page copy in both languages, Esc ending a browser
call, the driver lock across lanes, lock-off takeover, a refused lease, the real
`TakeoverControl.onStopped` wiring), `test/settings-3.0.test.mjs` (7: defaults, save-time validation, timeout ceilings, the
confirm → debug rule, `laneSettingsChanged`, the env mapping, host schema + both dictionaries with
no leftover jargon), `test/tool-profiles.test.mjs` (2: measured counts and selectable profiles, the
preset menu), on top of the 2.4.x, 2.3.x, 2.2.x, 2.1.0 and 2.0.0 cases (environment settings,
restore gate, real browser launch, SSO lanes, vault dialog save, vault guides/backup/learn,
settings-page lockstep). `test/downloads-live-shapes.test.mjs` adds 6 cases shaped from a live run of the real engine (agent-browser 0.45.1, Chrome 158, throwaway harness through the real relay): the wrapped vendor envelope and its rewrite, the engine's own CRX download ignored, a click that saves a file reporting it on its own result and being claimed at once by a later wait, the relay naming a destination when `path` is missing, an MCP argument error returning at once, and an extensionless file repaired to `.pdf`.

## Changelog

See [CHANGELOG.md](CHANGELOG.md). **3.0.0** unlocks the browser and desktop lanes: managed
downloads verified on disk with the real path returned; the default browser surface is
`core,debug,tabs` (82 browser tools + 4 vault = 86 listed) with `all` (161) and every profile selectable and listed with its
measured count; browser calls take the takeover lease, the driver lock and the Esc stop path; a
saved lane setting restarts its lane automatically with Restart buttons and a truthful fallback
notice; timeouts are clamped below the harness ceiling (300 000 ms wait inside a 315 000 ms
harness kill, 30 000 ms default), the pending-call table is capped, the desktop lane gains
session/agent-id/trace, pixel-tools-off now drops every capture surface, and confirmation actions
always have confirm/deny; fourteen new knobs; the settings page is rebuilt (five tabs, live lane
chips, Safety at a glance, grouped cards, sticky Save bar, en + zh wording).

Version 2.0.0 rebuilt the plugin around Vercel's MCP servers through a thin policy relay. 2.1.0
redesigned the Password vault tab and tied the overlay to the desktop call in flight. 2.2.0 let
each vault entry introduce itself and listed saved sign-ins in `vault_list`'s description. 2.3.0
added shareable login guides and backups, the agent's proposed notes with approval, per-login
Remember me, session persistence with Clear browser data, and removed the ghost cursor. 2.3.1
fixed the blank settings page. 2.4.0 gave every saved sign-in its own browser lane and made Pixel
tools on by default. 2.4.1 fixed the Windows browser-lane launch. 2.4.2 fixed the vault dialog's
Save button. 2.4.3 kept Remember off while Allowed domains is set and moved every browser-lane
setting into the engine's environment.

## License

[MIT](LICENSE).

## Credits

Built on [`agent-desktop`](https://github.com/vercel-labs/agent-desktop) and
[`agent-browser`](https://github.com/vercel-labs/agent-browser) by Vercel Labs. Plugin by
KonnectSuite.
