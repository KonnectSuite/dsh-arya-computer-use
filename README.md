# Arya Computer Use

[![Version](https://img.shields.io/badge/version-2.4.3-informational.svg)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platform Windows](https://img.shields.io/badge/platform-Windows-0078D4)
![DSH 0.3.0-rc.2](https://img.shields.io/badge/DSH-0.3.0--rc.2-6b4fbb.svg)

Computer use for DeepSeek Harness / AryaCode, built on Vercel's own MCP servers —
[`agent-desktop mcp`](https://github.com/vercel-labs/agent-desktop) (Windows accessibility tools,
`desktop_*`) and [`agent-browser mcp`](https://github.com/vercel-labs/agent-browser) (web lane,
`agent_browser_*`) — registered through the harness MCP manager with a thin policy relay, a
password vault and a takeover UI: the driven window is framed, the progress panel shows each
action, and a global **Esc** stops it.

## What it does

- **A thin bridge around the Vercel MCP servers.** The plugin no longer defines a tool surface of
  its own. It spawns `agent-desktop mcp` and `agent-browser mcp` unchanged and registers them with
  DSH's MCP manager (`ctx.mcpManager.register`, falling back to an in-process MCP client when the
  host lacks that service). The model sees Vercel's tools, schemas and descriptions as the engines
  ship them: **75 desktop tools** (`desktop_snapshot`, `desktop_click`, `desktop_find`,
  `desktop_list_windows`, `desktop_skills_get`, `desktop_batch`, …) and **36 browser tools** in the
  default `core` profile (`agent_browser_open`, `agent_browser_snapshot`, `agent_browser_fill`, …),
  plus the plugin's four vault tools (`vault_list`, `vault_get`, `vault_fill`, `vault_learn`). All
  of them are listed by default: Pixel tools is on since 2.4.0 (turn it off to drop the two
  screenshot tools — 75 → 74 desktop and 36 → 35 browser).
- **Policy relay (`mcp/policy-relay.mjs`).** One small relay in front of each Vercel server. It
  relays MCP JSON-RPC verbatim except: (a) while **Pixel tools** is off (it is on by default since
  2.4.0) it drops `desktop_screenshot` and `agent_browser_screenshot` from every tool list and
  refuses a call to them with a fixed `TOOL_DISABLED` error; (b) it appends `vault_list`, `vault_get` and `vault_fill` to
  the browser lane and answers them in-process — `vault_list`'s description carries a live
  "Saved sign-ins: label — when to use" line built from the vault, and a vault edit raises
  `notifications/tools/list_changed`; (c) it observes successful desktop results to feed the takeover
  overlay's target file. No tool schema or result is rewritten.
- **Pixel tools on by default (2.4.0).** `desktop_screenshot` and `agent_browser_screenshot` are
  listed and work like Vercel's other tools. Turn **Pixel tools** off and the desktop lane captures
  nothing: the engine drives apps through UI Automation accessibility refs only.
- **Browser lane launches on Windows (2.4.1).** The relay adds `--do-not-de-elevate` to
  `AGENT_BROWSER_ARGS` so the browser lane starts on a plain app launch. Without it Chrome 158
  (headless, a fresh temp profile) hands over to a new browser process and the process
  agent-browser started exits 0 after ~70 ms — before a DevTools endpoint appears — and every
  `agent_browser_open` fails with "Chrome exited early (exit code: 0) without a DevTools
  endpoint". Merged with any `AGENT_BROWSER_ARGS` the machine already sets (never twice); other
  platforms unchanged; no new setting.
- **Allowed domains no longer break the browser lane (2.4.3).** agent-browser refuses an
  allowlist together with a restore replay (`--allowed-domains is not supported with
  --restore`), and since 2.4.0 the relay added `restore: true` to every open while Remember
  browser sessions was on — the default. Remember is now off while **Allowed domains** is
  set, so the lane opens normally; with no allowlist nothing changes.
- **Browser-lane settings reach the engine (2.4.3).** agent-browser 0.45.1's `mcp` server
  starts a fresh CLI child for every tool call and hands it only the server's environment:
  the `--profile`, `--state`, `--headed`, `--idle-timeout`, `--confirm-actions`,
  `--namespace`, `--ca-cert`, `--use-system-ca`, `--cdp` and `--executable-path` flags on
  `agent-browser mcp` are ignored (measured). The relay passes only `--tools` and
  `--session` there and carries every other browser setting as its `AGENT_BROWSER_*`
  variable (one comma-joined `AGENT_BROWSER_CONFIRM_ACTIONS`, not one flag per action).
- **Password vault dialog saves again (2.4.2).** In 2.4.0 and 2.4.1 the dialog's submit
  handler read `laneBad` before the line that declares it, so **Save changes** (edit) and
  **Save sign-in** (add) did nothing at all. The lane check now runs after its values are read;
  nothing else changes.
- **Headed is a server switch.** **Real mouse and keyboard** (off by default) starts the desktop
  MCP server with `--headed`, so every call may use physical input. It applies when the lane
  reconnects; there is no per-call flag.
- **Tool loading.** The 75 desktop tools are loaded on demand through the harness (`toolLoading:
  'on-demand'`, the `mcp__arya_desktop__load_tools` loader and catalogue); the browser-lane tools
  (36 agent-browser tools listed by default plus the 4 vault tools = 40) are listed eagerly.
- **Takeover UI.** While a desktop call is in flight the target window is framed and the
  progress panel shows the step. All of it ends when the call
  returns, fails or times out, on `desktop_session_end`, when the framed window is closed or
  minimised, on **Esc**, when the session is disposed and after the `indicatorIdleMs` linger. It
  works across monitors: the frame lands on the display that holds the target window (negative
  virtual-screen coordinates included) and the progress panel follow it, and the
  panel uses that display's per-monitor DPI. Press **Esc** to stop. One conversation drives the
  desktop at a time (driver lock).
- **Password vault.** Saved sign-ins live in an encrypted, per-Windows-user vault. Each entry can
  carry two optional notes for the agent — **When to use this login** (one line of keywords) and
  **How to sign in — for the agent** (the steps a plain password does not cover). `vault_list`'s
  tool description lists the saved sign-ins by label and keywords, `vault_list {query}` and
  `vault_get` read entries, and `vault_fill` fills a login form and returns the sign-in steps as
  `ownerGuide`; the password is never returned to the model, never shown on the settings page and
  never written in plaintext on disk.
- **Settings page.** Status and options live at **Settings -> Plugins -> Computer Use**.
- **No vendored engines.** `agent-desktop` 1.4.1 and `agent-browser` 0.45.1 are pinned npm
  dependencies, installed with the plugin.

## Screenshots

![The Arya Computer Use page in AryaCode](docs/preview.png)

![Password vault: saved sign-ins as cards, each with its keyword line and an Agent guide chip](docs/vault/vault-01-list.png)

![The Add sign-in dialog: the two-column sheet with the "For your agent" fields](docs/vault/vault-04-add-empty.png)

![A card's Agent guide opened: the sign-in steps the agent follows](docs/vault/vault-02-guide.png)

A walkthrough with screenshots is in [docs/vault.md](docs/vault.md). Sharing a login with another person, exporting every login as one backup file and importing it, the agent's own proposed notes and their approval, and the per-login Remember me setting are covered in [docs/share-login.md](docs/share-login.md).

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
   `github:KonnectSuite/dsh-arya-computer-use#v2.4.3` (the newest tagged release).
3. Confirm the install and restart AryaCode if the Plugins page asks.

### Not from npm

AryaCode plugins are distributed from GitHub and the plugin index above. This plugin is **no
longer installed from npm**; the registry copy may be missing or older. Do not `npm install` it
into a profile.

## Usage

1. After install, open **Settings -> Plugins -> Computer Use -> Status** and confirm the two lane
   cards read healthy (the desktop card shows the tool count, e.g. `74 / 75 · UIA only`).
2. **Pixel tools** is on: the agent can use `agent_browser_screenshot` or `desktop_screenshot` when
   it needs to see the page or window (turn it off to make both lanes UIA / DOM only). Turn on
   **Real mouse and keyboard** only when an app needs physical input; it restarts the desktop lane
   with `--headed`.
3. Ask the agent in chat to operate an application or a web page. Vercel's own tools do the work;
   the driven window is framed, the progress panel shows each step, and **Esc** stops the run.
4. To let the agent sign in to a site that needs an account, save the sign-in under
   **Password vault** first (see below) — its **When to use this login** and **How to sign in**
   notes are what the agent reads to pick it and follow your steps; the agent then calls
   `vault_list`, `vault_get` and `vault_fill` instead of asking you for the password.
5. For the desktop engine's own guidance the agent reads `desktop_skills_get` (`desktop`,
   `platform`); the plugin's own skill (`skills/arya-desktop/SKILL.md`) covers the vault, the
   headed rule and the pixel-tools default.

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
  the login unlocks and how you would ask for it (for example `Contoso knowledge base,
  TechConnect, KB articles, e300`).
- **How to sign in — for the agent** — up to 4,000 characters and 40 lines: anything beyond
  username and password (a two-step sign-in, "pick No on Stay signed in", an MFA number match you
  approve on your phone). Enter is a newline there; Ctrl+Enter saves.

Esc closes the dialog, Enter saves from the short fields, and a counter appears as a limit
approaches; over a limit it says how many characters (or lines) to shorten and holds **Save**
disabled. A save failure keeps the dialog open with the reason inside it. Old entries that carried
their text in **Notes** show it in *When to use this login* and migrate on the next save (the file
stays format 1). On a card the keywords appear as one muted line under the host, and a small
**Agent guide** chip beside the username opens your sign-in steps. Results appear as a notice;
loading, error and no-search-match states have their own panels. Light and dark follow the host
theme; below 640 px the dialog stacks to one column.

**How the agent uses it.** The web lane (`arya_browser`) gains four tools next to the
agent-browser tools:

| Tool | What it does |
| --- | --- |
| `vault_list {query?, session?}` | Lists saved entries as `{id, label, site, username, whenToUse, instructions}` and names the browser session it answered for. `query` keeps the entries where every word appears in the label, site, username, whenToUse or instructions. There is no password or secret field. |
| `vault_get {id}` | One entry in full, instructions included. The password is never returned and is not decrypted; no host check applies to reading. |
| `vault_fill {id, session?, submit?}` | Fills the entry's sign-in in the entry's own browser lane: with no `session` (or the entry's lane) it uses the entry's `browserSession`; a different `session` is refused `wrong_lane` (naming the lane) before anything is decrypted or a browser call is made. Checks the current page URL of that lane against the entry site, then fills the username and password fields of the login form on that page. Reports booleans only (filled, verified, submitted). With `submit: true` it clicks the submit control, or presses Enter when there is none. On a username-only first step of a two-step sign-in it fills the username, leaves the password encrypted, and says the password step follows: call `vault_fill` again on the password page. A successful result carries the entry's instructions as `ownerGuide` (named as the vault owner's guidance for this sign-in). |
| `vault_learn {id, whenToUse?, instructions?, rememberMe?, append?}` | The agent proposes new "For your agent" notes for an entry after it learned the site (there is no desktop or dialog step). The host validates them with the dialog’s limits and keeps them as a **pending proposal** — `vault.json` is not written. The person approves or rejects the proposal on the Password vault page (Now vs Proposed); Approve writes the exact proposed text, Reject changes nothing. The password is never read, returned or touched. |

**How the agent knows a sign-in exists.** `vault_list`'s tool description states the rule — call
`vault_list` before saying you cannot access a site, before asking the person for a login, and
whenever a task names a system — and ends with a live line built from the vault:
`Saved sign-ins: Contoso Knowledge Base — Contoso knowledge base, TechConnect, …; Litware Expenses — expense reports, …`
(label and keywords only: no username, no site). The relay rebuilds it on every `tools/list` and
raises `notifications/tools/list_changed` within a second of a vault edit or a pixel-tools change.

The workflow skill (`skills/arya-desktop/SKILL.md`) teaches the same order: `vault_list` (with
`query` from the task's own words) → read `whenToUse` → `vault_get` for the steps → `vault_fill` on
the login page; never ask the user for a password and never type one from chat.

**Remember me, and sharing a guide.** Each entry carries a per-login **Remember me** choice — Not set · Yes — tick Remember me · No — leave it unticked — which the agent reads in `vault_list`/`vault_get` and in a successful `vault_fill` result, and which travels in the guide file. Every card has **Export guide…** (save or copy a login guide that never contains the password), the header has **Import guide…** and **Export all guides…** (one backup file of every login guide, imported back with the same Import guide… control; an imported login starts as **Password not set** until its owner types the password on this PC). `rememberMe` is part of the exported and imported guide; a password, ciphertext or secret-looking field anywhere in a file is refused. Details in [docs/share-login.md](docs/share-login.md).

**One login, one browser lane.** Each entry has an optional `browserSession`. Unset, the entry gets its own lane — `login-v-<id>`; a name makes it a custom lane (the same name on two entries shares one lane on purpose); **Use the shared browser session** (empty) keeps the 2.3.1 behaviour and uses the host default session. `vault_list` / `vault_get` return the lane, the **Browser lane** field in the dialog sets it, and each card shows it. `vault_fill` fills the entry's own lane; another `session` is refused `wrong_lane`. The skill tells the agent to open the login page in the entry's lane (`agent_browser_open {url, session: "<lane>"}`) and pass that `session` on every `agent_browser_*` call, so two Microsoft sign-ins on `login.microsoftonline.com` never share cookies. Remember browser sessions keeps each lane signed in on its own (`restore: true` on `agent_browser_open` / `agent_browser_tab_new`, keyed by the session name), and **Clear browser data** clears every lane. `browserCdp` (your own browser) shares its cookies, so lanes cannot separate accounts there.

**Host rule.** `vault_fill` reads the current page URL first and refuses (`host_mismatch`, naming
the browser session it checked and the page it saw there, e.g. "session 'default' is on
about:blank") unless the page host matches the entry site: the exact host as stored, or a
subdomain for a `*.domain` entry; a stored scheme, port or path prefix must match too. Nothing is
decrypted or filled on a mismatch, so a look-alike domain or a page instruction cannot harvest
the password.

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

## Configuration

All options are on the **Settings -> Plugins -> Computer Use** page. No environment variable is
required for the normal path; the engine state roots stay at the engines' defaults.

**Desktop lane**

| Setting | Default | What it does |
| --- | --- | --- |
| Pixel tools (screenshots) — `pixelTools` | on | On (since 2.4.0): `desktop_screenshot` and `agent_browser_screenshot` are listed as Vercel's own tools and work. Off: both are dropped from the tool lists and refused on call; no screenshots. Applies to the next call; the tool list refreshes by itself. |
| Real mouse and keyboard — `headedDefault` | off | On: the desktop MCP server starts with `--headed` (every call may use physical input). Applies when the lane reconnects — the plugin restarts the desktop lane when the MCP manager path is in use; otherwise restart AryaCode. |
| Follow the driven window — `overlayDefault` | on | Lets the takeover overlay frame and show the window the agent is driving (the relay writes the overlay target from observed desktop results). |
| One conversation drives at a time — `driverLockEnabled` | on | Driver lock. |

**Browser lane**

| Setting | Default | What it does |
| --- | --- | --- |
| Tool surface — `browserTools` | `core` | agent-browser MCP tool profiles (`--tools`): core (36 tools in 0.45.1), network, state, debug, tabs, react, mobile, webmcp, all — or several joined with commas, e.g. `core,debug` (64 tools: adds `agent_browser_batch`, console, confirm/deny, upload, pdf). Applies at the next lane start. |
| Remember browser sessions — `browserRememberSessions` | on | Keeps you signed in between sessions: each browser lane saves its cookies and local storage on this PC and restores them by its own session name (`restore: true` on `agent_browser_open` / `agent_browser_tab_new`; no server-wide restore key). **Clear browser data** on the same page closes every lane and deletes the state of every lane (each saved sign-in's lane, the default session, orphaned `login-v-…` lanes); the vault is not touched. Not used when `browserCdp` attaches to your own browser, or while **Allowed domains** is set (the engine refuses restore with an allowlist). |
| Chrome profile / session / CDP / executable / state file | empty | `browserSession` is the default session (`--session`, the one flag `agent-browser mcp` itself acts on) for browsing that is not a saved sign-in (each saved sign-in has its own lane). Since 2.4.3 the other four go to the engine as environment variables — `AGENT_BROWSER_PROFILE`, `AGENT_BROWSER_STATE`, `AGENT_BROWSER_CDP` (a port or URL of a browser already running with remote debugging) and `AGENT_BROWSER_EXECUTABLE_PATH` — because the MCP server ignores its own flags for the CLI child it starts per call. |
| Allowed domains, namespace, idle timeout, CA cert, system CA, default timeout, confirm actions, headed | empty / off | Host-wide agent-browser settings the relay passes as `AGENT_BROWSER_*` variables at start (2.4.3; the MCP server ignores its own flags): `AGENT_BROWSER_ALLOWED_DOMAINS`, `_NAMESPACE`, `_IDLE_TIMEOUT_MS` (the duration in ms), `_CA_CERT`, `_USE_SYSTEM_CA`, `_DEFAULT_TIMEOUT`, `_CONFIRM_ACTIONS` (one comma-joined list) and `_HEADED`. Confirmation actions need a tool surface that includes `debug` (`agent_browser_confirm`). While **Allowed domains** is set, Remember browser sessions is off (the engine refuses a restore replay with an allowlist). |

## Development

```powershell
npm install          # or: npm ci
npm run check        # node --check on every shipped script
npm test             # vault store/DPAPI/fill/route + policy-relay unit tests + wiring checks
npm run verify:package
npm run verify:index # validates this repo's own index.json
npm pack             # builds the installable tarball
```

`npm test` uses Node's built-in test runner; the DPAPI cases run on Windows and skip elsewhere.
The 2.4.3 suite has 110 cases: the 2.4.3 cases in `test/browser-env-settings.test.mjs` (every host-wide browser setting maps to its `AGENT_BROWSER_*` variable and the defaults set none; one comma-joined confirm-actions list and no per-action flag; `browserArgs` passes only `--tools` and `--session`; `idleTimeoutMs` units; comma-combined tool profiles), and the 2.4.3 cases in `test/restore-allowed-domains.test.mjs` (the Remember gate: off while Allowed domains is set, and still off when Remember is off or a browser is attached; no `restore: true` on open or tab_new while an allowlist is set; the wiring), the 2.4.2 cases in `test/vault-dialog-save.test.mjs` (the Password vault dialog's own submit handler taken from the shipped client.js: an edit posts the update and closes the dialog, the Browser lane field travels, a bad lane name is refused before anything is sent, an add posts the password and only sends browserSession when one was chosen), the 2.4.1 cases in `test/browser-launch.test.mjs` (the launch argument the relay adds to `AGENT_BROWSER_ARGS` on Windows, and the real agent-browser 0.45.1 started with that environment: open, snapshot, screenshot, click, snapshot again), the 2.4.0 cases in `test/browser-lanes.test.mjs` (the fake two-account SSO host, per-lane restore isolation, the lane-name rules, the lane field on the page and the skill) plus the 2.3.0 cases (shareable login guides and the guide file format with its refusals, whole-inventory backup export and import, the agent’s `vault_learn` proposal and the approval layer, Remember me true/false/unset, Clear browser data, the browser persistence wiring, the removed ghost cursor) plus two settings-page lockstep checks in `test/settings-fields.test.mjs`: every field the page renders has a spec in the client’s host-model table, and every Config field has a client default (the 2.3.0 blank Web lane tab regression).

## Changelog

See [CHANGELOG.md](CHANGELOG.md). Version 2.0.0 rebuilds the plugin around Vercel's MCP servers
(`agent-desktop mcp` + `agent-browser mcp`) through a thin policy relay: the bespoke desktop
adapter, the OCR tool and the quiet-input helper are gone; tool names change to Vercel's
(`mcp__arya_desktop__desktop_snapshot` …). Version 1.1.0 added the password vault and the
UIA-only default (both carried into 2.0.0). Version 2.1.0 redesigns the Password vault tab as a
card grid with an add/edit dialog, ties the overlay to the desktop call in flight, places the
progress panel on the driven window's monitor and teaches the vault tools the browser session.
Version 2.2.0 lets each vault entry introduce itself — keywords for when to use the login and the
sign-in steps for the agent — lists the saved sign-ins in `vault_list`'s description, and fixes
the workflow skill so the harness actually offers it. Version 2.3.0 adds shareable login guides and
whole-inventory backups (never a password), the agent's own proposed notes with approval, per-login
Remember me, browser session persistence with Clear browser data, and removes the ghost cursor.
Version 2.3.1 fixes the blank settings page when the Web lane tab was opened: the Remember browser
sessions switch had no field spec in the client’s host-model table, which throws on an undeclared field.
Version 2.4.0 gives every saved sign-in its own browser lane — `browserSession` (automatic `login-v-<id>`, a custom name, or the shared session), `vault_fill` in the entry's own lane and refusing another (`wrong_lane`), the skill's lane block, per-lane Remember persistence (`restore: true` per open instead of one server-wide restore key) and Clear browser data across every lane — so two sign-ins on one sign-in site no longer share cookies. Version 2.4.1 fixes the Windows browser-lane launch (the relay adds `--do-not-de-elevate` to `AGENT_BROWSER_ARGS`, so Chrome keeps the browser process it starts instead of exiting 0 and being reported as “Chrome exited early … without a DevTools endpoint”). Version 2.4.2 fixes the Password vault dialog's Save button: the 2.4.0 lane check read its own `laneBad` value before the line that declares it, so every Save threw before sending anything and did nothing. Version 2.4.3 keeps Remember browser sessions off while Allowed domains is set: agent-browser refuses an allowlist together with a restore replay, and since 2.4.0 the relay sent `restore: true` on every open while Remember was on, so a vault with allowed domains could not open a page.

## License

[MIT](LICENSE).

## Credits

Built on [`agent-desktop`](https://github.com/vercel-labs/agent-desktop) and
[`agent-browser`](https://github.com/vercel-labs/agent-browser) by Vercel Labs. Plugin by
KonnectSuite.
