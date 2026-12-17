---
name: arya-desktop
description: Drive Windows desktop apps and web pages through Vercel's own MCP servers — agent-desktop (desktop_* tools: desktop_snapshot, desktop_click, desktop_type, desktop_find, desktop_list_windows, desktop_skills_get ...) and agent-browser (agent_browser_* tools) — plus the password vault tools vault_list and vault_fill for login pages. The desktop server is headless (UIA accessibility refs) unless the person turned on Real mouse and keyboard (--headed). Pixel tools that capture the screen are off unless the person turned them on. Use when asked to operate a native app (Notepad, Explorer, Office, Studio 5000, RSLogix, FTView, MotionWorks, any Win32/XAML window) or a web page in the browser lane.
whenToUse: Any task that requires seeing or controlling a Windows desktop application or a web page through the browser lane.
---

# Arya Computer Use — Vercel's MCP servers, one thin bridge

The tools are Vercel's own. `mcp__arya_desktop__desktop_*` comes from
`agent-desktop mcp`; `mcp__arya_browser__agent_browser_*` comes from
`agent-browser mcp`, plus this plugin's two vault tools `vault_list` and
`vault_fill`. Their schemas, descriptions and results are the engines' — read
them instead of guessing, and read the engines' own guides first:

- Desktop: call `desktop_skills_get` with name `"desktop"` for the observe-act
  loop, and name `"platform"` for what differs on Windows. (`desktop_skills_list`
  shows what is available.)
- Desktop tools load on demand: call `mcp__arya_desktop__load_tools` for the
  tools you need, then use them.
- Browser: `agent_browser_tools_profiles` lists the tool profiles the browser
  lane serves; `agent_browser_open` starts, `agent_browser_snapshot` /
  `agent_browser_read` look, `agent_browser_fill` / `agent_browser_click` act.

## The desktop lane is headless by default

The person controls input style in **Settings -> Plugins -> Computer Use**:

- **Real mouse and keyboard (`headedDefault`) is off by default.** The desktop
  MCP server then runs without `--headed`: Vercel's engine acts through
  accessibility patterns in the background, without moving the pointer or
  taking the foreground. It cannot drive a window that needs real physical
  input.
- Turned on, the server starts with `--headed` and **every** call may use real
  keyboard and mouse input (it moves the pointer and focuses the target
  window). The setting is server-wide, not per call; it applies when the
  desktop lane reconnects.
- There is no per-call `physical: true` flag in this version — do not pass one.
- If an action is refused because physical input is needed, say so and ask the
  person to turn on **Real mouse and keyboard**; do not try to work around it.

## Pixel tools (screenshots) are off by default

With **Pixel tools** off (the default), `desktop_screenshot` and
`agent_browser_screenshot` are not listed and are refused: no screenshot is
taken. Do not look for another way to capture the screen or the page. When the
person has turned pixel tools on, both are Vercel's own tools and listed —
still prefer the accessibility tree / DOM reads first, and remember a
screenshot can contain anything visible on the desktop.

## Everyday rules

- **One action, then look.** Act on a ref from a fresh snapshot or page read;
  refs go stale when the UI changes (`STALE_REF` / `AMBIGUOUS_TARGET` means
  re-read, not retry the action). The result tells you what happened — read it.
- **Destructive actions** (delete, send, pay, submit, close unsaved work, kill
  processes) need the person's confirmation first.
- **Elevation / permissions.** `desktop_status` reports the engine's
  permissions. If a window runs as administrator and the host does not, the
  engine refuses — tell the person instead of retrying.
- **Password vault (logins).** On a login page call `vault_list`, find the
  entry whose site matches the page host, then call `vault_fill {id}` (add
  `submit: true` to also submit the form). The password is never shown to you:
  never ask the person for a password and never type one from chat. If
  `vault_fill` answers `host_mismatch`, the page is not the entry's site: stop
  and tell the person; do not try other entries or another host. Entries are
  managed by the person at **Settings -> Plugins -> Computer Use -> Password
  vault**.
- **Web pages belong to the browser lane.** Chrome/Electron page content is not
  in the UIA tree — use `mcp__arya_browser__*` tools for anything inside a web
  page.
- **Stopping.** The person can press **Esc** at any time to stop the run; the
  takeover overlay (framed window, ghost cursor, progress panel) and the
  one-conversation driver lock are this plugin's own and stay active. A
  `COMPUTER_USE_BUSY` answer means another conversation is driving the desktop:
  wait or ask the person.
- **End clean.** When finished, release the browser with `agent_browser_close`
  and end the desktop session with `desktop_session_end`.
