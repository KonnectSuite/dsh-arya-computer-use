# Arya Computer Use

[![Version](https://img.shields.io/badge/version-1.1.0-informational.svg)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platform Windows](https://img.shields.io/badge/platform-Windows-0078D4)
![DSH 0.3.0-rc.2](https://img.shields.io/badge/DSH-0.3.0--rc.2-6b4fbb.svg)

Computer use for DeepSeek Harness / AryaCode, built on Vercel's
[`agent-desktop`](https://github.com/vercel-labs/agent-desktop) (Windows accessibility refs) and
[`agent-browser`](https://github.com/vercel-labs/agent-browser) (web lane) MCP servers, with a
takeover UI: the driven window is framed, every action is marked with a ghost cursor, and a global
**Esc** stops it.

## What it does

- **Desktop control (Windows), UIA-only by default.** The model works real applications through
  `agent-desktop` using UI Automation accessibility references: inspect a window, click, type,
  scroll. The lane reads and acts through accessibility trees and refs — no screenshots and no
  pixel matching. Every click names a UIA ref: it is delivered through the control's UIA patterns
  or a posted window message, and with `physical: true` the fallback clicks that ref's live UIA
  bounding-box centre at raw screen coordinates — there is no pixel-coordinate click and no tool
  accepts x/y from a screenshot.
- **Pixel tools (opt-in, off by default).** `screenshot` (saves a window or screen PNG) and `ocr`
  (reads text from that image with screen coordinates) are the only tools that turn the screen
  into pixels. They are not listed, cannot be loaded and are refused in `batch` until **Pixel
  tools** is turned on under **Settings -> Plugins -> Computer Use**.
- **Web lane.** `agent-browser` drives browser tasks, so web work does not have to go through the
  desktop.
- **Takeover UI.** While the agent works, the target window is framed and each action is marked
  with a ghost cursor. Press **Esc** at any time to stop.
- **Tool presets.** Choose which computer-use tools the model is offered, so a small model is not
  asked to pick between dozens of near-identical actions: `lite` lists every enabled tool (28 with
  pixel tools off, 30 with them on) and `lazy` starts with `tools` / `snapshot` / `find` /
  `list_surfaces` / `click` and loads the rest on demand.
- **Settings page.** Status and options live at **Settings -> Plugins -> Computer Use**.
- **MCP adapter.** `arya-computer-use-mcp` (the `bin` entry) exposes the same capability to other
  MCP clients.
- **Password vault.** Saved sign-ins for the sites you name live in an encrypted, per-Windows-user
  vault. The agent lists them with `vault_list` and fills a login form with `vault_fill`; the
  password is never returned to the model, never shown on the settings page and never written in
  plaintext on disk.
- **No vendored engines.** `agent-desktop` 1.4.1 and `agent-browser` 0.45.1 are pinned npm
  dependencies, installed with the plugin.

## Screenshots

![The Arya Computer Use page in AryaCode](docs/preview.png)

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
   `github:KonnectSuite/dsh-arya-computer-use#v1.0.21`.
3. Confirm the install and restart AryaCode if the Plugins page asks.

### Not from npm

AryaCode plugins are distributed from GitHub and the plugin index above. This plugin is **no
longer installed from npm**; the registry copy may be missing or older. Do not `npm install` it
into a profile.

## Usage

1. After install, open **Settings -> Plugins -> Computer Use** and confirm the status cards read
   healthy. Grant accessibility permission if asked.
2. Pick a **tool preset** that matches the job. Leave **Pixel tools** off unless the job needs a
   screenshot or OCR; the lane is UIA-only by default.
3. Ask the agent in chat to operate an application or a web page. The driven window is framed,
   every action shows a ghost cursor, and **Esc** stops the run immediately.
4. For web-only work the agent uses the agent-browser lane automatically.
5. To let the agent sign in to a site that needs an account, save the sign-in under
   **Password vault** first (see below); the agent then calls `vault_list` and `vault_fill`
   instead of asking you for the password.

## Password vault

A per-Windows-user store of website sign-ins the agent may use, so it can log in to a site that
needs an account instead of asking you for the password or stopping at the login page.

**Managing entries.** Open **Settings -> Plugins -> Computer Use -> Password vault**. The page
lists each entry by label, site and username only. Add one with its site (`example.com`,
`www.example.com` or `*.example.com`, optionally with a scheme and path such as
`https://example.com/login`), username and password; edit any field (leave the password blank
to keep the saved one); delete with Delete then Confirm delete. The password field is
write-only: after saving, the page never receives the password again.

**How the agent uses it.** The web lane (`arya_browser`) gains two tools next to the
agent-browser tools:

| Tool | What it does |
| --- | --- |
| `vault_list` | Lists saved entries as `{id, label, site, username, notes}`. There is no password or secret field. |
| `vault_fill {id, submit?}` | Checks the current page URL against the entry site, then fills the username and password fields of the login form on that page. Reports only booleans (filled, verified, submitted). With `submit: true` it clicks the submit control, or presses Enter when there is none. |

The workflow skill tells the agent: on a login page call `vault_list`, then `vault_fill` with the
matching entry id; never ask the user for a password and never type one from chat.

**Host rule.** `vault_fill` reads the current page URL first and refuses (`host_mismatch`, naming
the origin it saw) unless the page host matches the entry site: the exact host as stored, or a
subdomain for a `*.domain` entry; a stored scheme, port or path prefix must match too. Nothing is
decrypted or filled on a mismatch, so a look-alike domain or a page instruction cannot harvest
the password.

**Where the secret travels.** Passwords are encrypted with Windows DPAPI (CurrentUser scope,
helper `scripts/dpapi.ps1`) and decrypted only in the web lane relay process, after the host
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
required for the normal path; the engine state root stays at the engine default
`~/.agent-desktop`. Do not point `AGENT_DESKTOP_HOME` at `%LOCALAPPDATA%`: inherited AppContainer
ACEs fail the engine's private-DACL check.

**Pixel tools.** Off by default (`pixelTools: false`). While off, the desktop lane is UIA-only:
`screenshot` and `ocr` are not in the tool list under either preset, cannot be loaded through
`tools {operation:"load"}`, a direct call answers `TOOL_DISABLED` with a UIA-only hint, and
`batch` rejects both before anything runs. Turning **Pixel tools** on adds both tools back (and
the **Screenshot folder** field) without a restart; turning it off hides them again.

## Development

```powershell
npm install          # or: npm ci
npm run check        # node --check on every shipped script (16 files)
npm test             # 22 cases: DPAPI store, site matching, vault_fill, relay, vault route, pixel tools
npm run verify:package
npm run verify:index # validates this repo's own index.json (23 versions)
npm pack             # builds the installable tarball
```

`npm test` uses Node's built-in test runner; the DPAPI cases run on Windows and skip elsewhere.

## Changelog

See [CHANGELOG.md](CHANGELOG.md). Version 1.1.0 adds the password vault (`vault_list`,
`vault_fill`), pins `agent-desktop` 1.4.1 and `agent-browser` 0.45.1, and makes the desktop lane
UIA-only by default: `screenshot` and `ocr` are opt-in pixel tools behind the new `pixelTools`
setting. Version 1.0.21 admitted AryaCode 0.3.0-rc.2 in `engines.dsh` and in the repository's
`index.json`.

## License

[MIT](LICENSE).

## Credits

Built on [`agent-desktop`](https://github.com/vercel-labs/agent-desktop) and
[`agent-browser`](https://github.com/vercel-labs/agent-browser) by Vercel Labs. Plugin by
KonnectSuite.
