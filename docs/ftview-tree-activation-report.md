# FTView Studio ME — Object Explorer tree activation: what's not working

**For:** the agent maintaining `@aryacode/dsh-plugin-arya-computer-use` (arya_desktop lane)
**Date:** 2026-11-29
**App under test:** FactoryTalk View Studio 15.0 — View Machine Edition
(`C:\Program Files (x86)\Rockwell Software\RSView Enterprise\VStudio.exe`, PID 38960,
main window `FactoryTalk View Studio - View Machine Edition`, id `w-41158772`)
**Project:** AryaMachine (DESKTOP-N9UEQO4)

## TL;DR

Every part of the desktop lane worked against this app **except activating a tree item
in the Object Explorer** (double-click to open a display). The explorer tree is a classic
`SysTreeView32` (hwnd `32113606`) that:

1. **ignores posted background `WM_*` messages** (mouse double-click, right-click, and
   keyboard) — the message reaches the queue but the app does nothing with it; and
2. **exposes no semantic "Open"/Invoke action** on a tree item, so there is no headless
   way to trigger the app's open gesture.

Net result: `expand` works, buttons work, but **opening a display cannot be done without
physical input**, which the plugin correctly refuses by default. The ladder reaches a dead
end for this control class and currently leaves the user with an unverified "success"
and no clear signal that a consented physical action is required.

## What DID work (baseline — proves the lane is healthy)

| Step | Mechanism used | Result |
|---|---|---|
| Launch `VStudio.exe` | `launch` | PID 38960, window appeared |
| Read **Application Type Selection** dialog | full UIA tree read | buttons + listbox exposed as refs |
| Click **Continue** | `InvokePattern.Invoke` (`semantic_api`) | dialog advanced to New/Open |
| Read **New/Open Machine Edition Application** | read by explicit `window_id` | full tree, project list |
| Click **Open** (AryaMachine) | `InvokePattern.Invoke` | project opened |
| Expand **Displays** node | `ExpandCollapsePattern.Expand` | `delivered_verified`, 9 children populated |

So `InvokePattern` on buttons and `ExpandCollapsePattern` on the tree work cleanly.
The failure is specifically **tree-item selection + activation (open)**.

## What did NOT work — exact evidence

### 1. Posted double-click to open MAIN display
- Target: tree item `MAIN` (`treeitem` under Explorer → Graphics → Displays),
  hwnd `32113606`, class `SysTreeView32`, rect `[3,98,500,893]`.
- Call: `double_click` → step `PostMessage.WM_LBUTTONDBLCLK`,
  mechanism `background_synthetic`, outcome `succeeded`, **`verified: false`**.
- Disposition: `delivered_unverified`, `retry: unsafe`.
- Observed effect (screenshot after): **none** — Workspace pane still empty, node not
  even visibly selected. The app ignored the message.

### 2. Posted right-click to get a context menu (fallback path)
- Call: `right_click` on the same node → posted `WM_RBUTTONDOWN`.
- Result: `ACTION_FAILED`, `details.kind: "posted_no_effect"`,
  evidence "no context-menu surface appeared after the post", `retry: safe`.
- Follow-up `snapshot surface:"menu"` → `WINDOW_NOT_FOUND`
  ("No menu this surface can root was found for this application").
- Conclusion: a posted right-click cannot open a context menu on this control, so the
  documented menu-surface fallback (`surface:"menu"`) is **unavailable** here. Actions
  that exist only in the tree's context menu (Open / Edit / Copy / Paste / Rename …)
  are not reachable headlessly.

### 3. Semantic selection, then posted Enter
- `select` (SelectionItemPattern.Select) on `MAIN` → outcome `succeeded`,
  mechanism `semantic_api`, **`verified: false`**.
- A `find` immediately after shows `MAIN` with `states: []` — **not selected, not
  focused**. So `SelectionItemPattern.Select` returned success but had no observable
  effect on this tree (a misleading success).
- `press combo:"enter"` → posted `WM_KEYDOWN+WM_KEYUP` to `key_target:"thread_focus"`,
  hwnd `32113606` (SysTreeView32) → `succeeded`, **`verified: false`**.
- Observed effect (screenshot after): **none** — Workspace still empty.

### 4. Secondary findings (worth fixing too)

- **`surface:"sheet"` read failed when a modal dialog was open but not focused.**
  After clicking Continue, `snapshot surface:"sheet"` returned `WINDOW_NOT_FOUND`
  ("the requested focused window is no longer the focused window") even though
  `New/Open Machine Edition Application` (`w-1050340`) was present and modal. The read
  only succeeded by passing the explicit `window_id`. The sheet-rooting logic should
  handle "modal present but window not focused" by rooting on the blocking dialog named
  in `error.details.blocking_windows` rather than refusing.

- **`wait event:"window-closed"` baseline race.** After clicking Open, an
  `Opening application` progress dialog (`w-1509892`) appeared and then closed on its
  own. `wait event:"window-closed"` **timed out at 60 s** because its baseline already
  counted the window as gone, so the "closed" event never fired; a follow-up snapshot of
  the now-stale `window_id` answered `WINDOW_NOT_FOUND`. The wait that should have
  succeeded instead reported a timeout. If the window is already absent at baseline,
  that should count as satisfied.

## Reproduction steps

1. Launch `VStudio.exe`; at **Application Type Selection** pick *View Machine Edition* →
   Continue (both work).
2. At **New/Open Machine Edition Application** → select *AryaMachine* → Open (works).
3. In Object Explorer, expand Graphics → Displays (works via `ExpandCollapsePattern`).
4. Try to open the `MAIN` display by any headless path:
   - `double_click` on the MAIN treeitem → posted, no effect.
   - `right_click` on it → posted, no menu appears.
   - `select` it then `press enter` → select reports success but node never shows
     selected; posted Enter has no effect.
5. Only a **physical** double-click (`physical:true`) — which moves the real pointer and
   takes foreground — can open it. The plugin correctly gates that behind consent.

## Why this matters for the plugin's own contract

Per `AGENTS.md` rule 7, the click ladder is: engine semantic click → the control's own
advertised action (`select`/`toggle`/`expand`/`collapse`) → a background posted `WM_*`
click. For a classic `SysTreeView32` that opens only on a *real* double-click:

- there is **no advertised semantic "open"** action on the tree item (its action list is
  `[Expand, Collapse, Select, ScrollTo, Click, SetFocus]` — none of which open it), and
- the **posted rung is ignored by the control**.

So the ladder legitimately runs out of quiet rungs here. The gap is not that we didn't
try — it's that the result reads as `delivered_unverified` with no signal that *the
posted input was structurally unable to work for this control class*, and the user has to
be told explicitly that a consented physical action is the only path.

## Suggested fixes / investigation (for the other agent)

1. **Detect "control ignores posted input" and prompt for consent explicitly.** When a
   posted click/key returns `delivered_unverified` *and* a re-read shows no state delta,
   that should surface as "this control does not accept posted input; physical:true is
   required" — not a generic unverified success. (See also the `posted_no_effect`
   disposition already returned for right-click; the left-double-click path should get the
   same honest signal.)
2. **`SelectionItemPattern.Select` returning success with no state change** should be
   treated as `delivered_unverified`, and a follow-up `find`/state read should be used to
   confirm before assuming the node is focused (keyboard fallbacks posted to
   `thread_focus` depend on that focus actually landing).
3. **Document that `surface:"menu"` only works when a posted right-click actually opens a
   menu** — for classic Win32 trees that ignore posted input it cannot be used as a
   fallback, so the "read the menu instead" hint is misleading in that case.
4. **Fix the `wait event` baseline race** described above (already-gone = satisfied).
5. **Consider whether the app exposes open via a menu-bar command** (File/Application)
   once a display is selected — but note selection didn't stick here, so this path needs
   working selection first.

## Evidence artifacts

- Final "nothing opened" screenshot:
  `C:\Users\KNPhu\AppData\Local\dsh-plugin-arya-desktop\screenshots\shot-1795930070569.png`
  (sha256 `550ce2d65477fa13a45b895337ac348694b7b41a65da260a4be64481cff4735f`) — Workspace
  empty, MAIN not selected.
- "Displays expanded, still not opened" screenshot:
  `C:\Users\KNPhu\AppData\Local\dsh-plugin-arya-desktop\screenshots\shot-1795930006244.png`
  (sha256 `28a256fb9d0df38ed4d02f54fd11aa0b2aa9fd808b8f31bd13f64db4523d69fd`).
- "Project loaded, IDE chrome present" screenshot:
  `C:\Users\KNPhu\AppData\Local\dsh-plugin-arya-desktop\screenshots\shot-1795929861976.png`
  (sha256 `2a9d4ec530d5f1895c4f855dea3ae311e9c4f09ead0562421c73c8168b52e7f4`).
