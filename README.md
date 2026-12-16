# Arya Computer Use

[![Version](https://img.shields.io/badge/version-1.0.20-informational.svg)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platform Windows](https://img.shields.io/badge/platform-Windows-0078D4)
![DSH 0.3.0-rc.2](https://img.shields.io/badge/DSH-0.3.0--rc.2-6b4fbb.svg)

Computer use for DeepSeek Harness / AryaCode, built on Vercel's
[`agent-desktop`](https://github.com/vercel-labs/agent-desktop) (Windows accessibility refs) and
[`agent-browser`](https://github.com/vercel-labs/agent-browser) (web lane) MCP servers, with a
takeover UI: the driven window is framed, every action is marked with a ghost cursor, and a global
**Esc** stops it.

## What it does

- **Desktop control (Windows).** The model works real applications through `agent-desktop` using
  UI Automation accessibility references: inspect a window, click, type, scroll, take screenshots.
- **Web lane.** `agent-browser` drives browser tasks, so web work does not have to go through the
  desktop.
- **Takeover UI.** While the agent works, the target window is framed and each action is marked
  with a ghost cursor. Press **Esc** at any time to stop.
- **Tool presets.** Choose which computer-use tools the model is offered, so a small model is not
  asked to pick between dozens of near-identical actions.
- **Settings page.** Status and options live at **Settings -> Plugins -> Computer Use**.
- **MCP adapter.** `arya-computer-use-mcp` (the `bin` entry) exposes the same capability to other
  MCP clients.
- **No vendored engines.** `agent-desktop` 1.4.0 and `agent-browser` 0.45.0 are pinned npm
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
   `github:KonnectSuite/dsh-arya-computer-use#v1.0.20`.
3. Confirm the install and restart AryaCode if the Plugins page asks.

### Not from npm

AryaCode plugins are distributed from GitHub and the plugin index above. This plugin is **no
longer installed from npm**; the registry copy may be missing or older. Do not `npm install` it
into a profile.

## Usage

1. After install, open **Settings -> Plugins -> Computer Use** and confirm the status cards read
   healthy. Grant accessibility permission if asked.
2. Pick a **tool preset** that matches the job.
3. Ask the agent in chat to operate an application or a web page. The driven window is framed,
   every action shows a ghost cursor, and **Esc** stops the run immediately.
4. For web-only work the agent uses the agent-browser lane automatically.

## Configuration

All options are on the **Settings -> Plugins -> Computer Use** page. No environment variable is
required for the normal path; the engine state root stays at the engine default
`~/.agent-desktop`. Do not point `AGENT_DESKTOP_HOME` at `%LOCALAPPDATA%`: inherited AppContainer
ACEs fail the engine's private-DACL check.

## Development

```powershell
npm install          # or: npm ci
npm run check        # node --check on every shipped script (13 files)
npm run verify:package
npm run verify:index # validates this repo's own index.json (21 versions)
npm pack             # builds the installable tarball
```

There is no `npm test` script in this repository; the checks above are the gate.

## Changelog

See [CHANGELOG.md](CHANGELOG.md). Version 1.0.20 in this branch admits AryaCode 0.3.0-rc.2 in
`engines.dsh` and in the repository's `index.json`.

## License

[MIT](LICENSE).

## Credits

Built on [`agent-desktop`](https://github.com/vercel-labs/agent-desktop) and
[`agent-browser`](https://github.com/vercel-labs/agent-browser) by Vercel Labs. Plugin by
KonnectSuite.
