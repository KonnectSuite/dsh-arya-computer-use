# Sharing a sign-in, and letting the agent write its own notes

> **3.3.0 — credentials only.** The vault now stores the saved sign-in only (label, site, username, encrypted password, Remember me, browser lane). "When to use this login", "How to sign in — for the agent", the agent-notes dialog column, `vault_learn` and the guide-approval screens described below are retired. Old notes already saved are preserved read-only under **Old vault notes** on the card, and never shown to the agent. Login guides and backups are version 2 (saved sign-in only); version 1 files still import. See `docs/3.3.0.md`.


This page is for the person using the Password vault in Settings -> Plugins -> Computer Use. It covers what 2.3.0 adds:

- **Export guide… / Import guide…** — hand a login's "For your agent" notes to another person without ever handing over a password.
- **The needs-password state** of a login that came from a guide.
- **vault_learn and approval** — the agent proposes keywords and sign-in steps; nothing changes until you approve.
- **Remember me** — one optional choice per login that tells the agent whether to tick the site's "Remember me" box.
- **Export all guides… / Import a backup** — one file with every login's guide: a backup of your own, or the same set of sites for your team.

## The one rule: the password never travels

A password is encrypted for your Windows account on this PC. It cannot be read on another computer, and this plugin never puts it in a guide. A **login guide** (version 2, since 3.3.0) carries the saved sign-in only: the label, the site, the username and Remember me. (Version 1 guides also carried the two agent notes; they still import and their old notes become read-only **Old vault notes** on this PC.)

## Exporting a guide

1. Open **Settings -> Plugins -> Computer Use -> Password vault**.
2. On the login's card choose **Export guide…**.
3. The sheet **Export this login guide** says "No password is included. Your password stays on this PC." and previews exactly what will be shared:
   - Label, Site, Username
   - When to use this login
   - How to sign in — for the agent
   - Remember me (Not set / Yes — tick Remember me / No — leave it unticked)
4. Choose **Copy guide** (it puts the text on the clipboard and says "Guide copied. Paste it to the other person — the password is not included.") or **Save as file…** (suggests `<label-slug>.aryaguide.json`, for example `contoso-knowledge-base.aryaguide.json`).
5. Give the text or the file to the other person however you like — chat, email, a shared folder.

If the agent wrote the notes, the sheet says "Written by the agent — check it before sharing." If an agent update is waiting for your approval, it also says that the waiting update "is not included in this guide": export always uses the saved text only.

The file is plain JSON with these keys, in this order:

```json
{
  "kind": "aryacode-login-guide",
  "version": 1,
  "label": "Contoso Knowledge Base",
  "site": "support.contoso.example",
  "username": "jdoe@example.com",
  "whenToUse": "Contoso knowledge base, TechConnect, KB articles, literature, e300, device net",
  "instructions": "Enter username, Continue, then password.\nPick \"No\" on Stay signed in.",
  "rememberMe": true
}
```

There is no password key, no entry id and no timestamp in it.

## Importing a guide

1. Open the Password vault and choose **Import guide…** (or **Import a guide…** in an empty vault).
2. Paste the guide text, or choose **Choose file…** and pick the `.aryaguide.json` file.
3. A valid guide shows **This guide will add** with the same rows as the export sheet, and the note "The password is not included. You will set your own password on this computer after adding it."
4. Choose **Add login**. The sheet closes and the notice says "Login guide added. Set the password on this computer to use it."

What you get is a new card with a quiet **Password not set** pill and a **Set password** button. Choose **Set password**, type the password for that site on this computer, and save. The card then looks normal and the agent can fill it in. Until then the agent still finds the login by its keywords and reads its notes, and `vault_fill` refuses with "no password saved on this PC yet" — it never guesses and never decrypts anything.

If the same site and username are already in your vault, the import is refused: "This login is already in your vault; nothing was added." A guide that carries a password key, or any key that looks like a secret, is refused outright: "This file contains a password and was not imported." Nothing from such a file is used.

## Exporting every login as one backup

For a backup of your own, or to give the team the same set of sites, the vault header has **Export all guides…**.

1. Choose **Export all guides…** in the vault header.
2. The sheet **Export all login guides** says "No passwords are included. Passwords stay on this PC.", counts the logins ("4 logins — passwords are not included") and lists what will be in the file — each login's label, site and username.
3. Choose **Copy backup**, or **Save as file…** (suggests `aryacode-logins-<YYYY-MM-DD>.aryaguides.json`, for example `aryacode-logins-2026-12-17.aryaguides.json`).
4. A login that has no password yet is in the backup too: its guide never had one to lose.

The file is one bundle — the single-guide object above, repeated:

```json
{
  "kind": "aryacode-login-inventory",
  "version": 1,
  "logins": [
    { "kind": "aryacode-login-guide", "version": 1, "label": "Contoso Knowledge Base", "...": "..." }
  ]
}
```

No password, ciphertext, entry id or timestamp is in it.

## Importing a backup

**Import guide…** takes a backup the same way it takes a single guide — paste the text or choose the `.aryaguides.json` file; the plugin tells them apart by the file's `kind`.

The preview counts what the backup holds before anything is added:

- **N new — will be added. Each one will need its own password on this computer.** — listed by label and site.
- **N already in your vault — skipped.** — a login with the same site and username is never overwritten.
- **N cannot be imported:** — each bad item with its reason (for example "Bad Host Login — This guide's site is missing or invalid. It should look like example.com or www.example.com.", "Leaky Backup — This file contains a password and was not imported. Only import a guide exported from the Password vault; a guide never includes the password.", "Adventure Works Store — This login is listed twice in the backup; only the first one was used."). One bad item does not stop the rest.

Choose **Add N logins** and every new login is added as a **Password not set** entry with a fresh id and no password. Importing the same backup twice adds nothing (all are skipped) and leaves your vault file exactly as it was. The notice says what happened: "Added 3, skipped 1 already in your vault, refused 3."

Limits: one backup holds at most 500 logins and 2 MB of text. A password or any secret-looking field at the top of the file refuses the whole backup ("This file contains a password and was not imported."); the same rule as a single guide applies to each login inside it.

## The agent's proposal: vault_learn and approval — retired in 3.3.0

After the agent has signed in somewhere, it can propose what it learned — the words a task would use for that site, the steps beyond username and password, and whether to tick Remember me. It does that with the `vault_learn` tool, in the same tool call as the rest of its work; it needs no dialog and no desktop control.

**Nothing changes until you approve.** `vault_learn` records a *pending proposal* beside the vault and answers "Waiting for the person's approval — nothing has changed in the vault yet." The vault file itself is not touched.

You see it in the vault page:

- the card shows a quiet strip **Agent update waiting for your approval** with a **Review** button, and the header count adds "· N waiting for approval";
- the expanded guide shows "The agent proposed new notes. They are waiting for your approval." above the current saved text;
- **Review** opens the approval prompt: the login's label and site, then **Now** beside **Proposed by the agent** for each of When to use this login, How to sign in — for the agent and Remember me. Fields that did not change carry a **No change** chip. The starting focus is **Reject**.
- **Approve update** writes the exact proposed text, marks the guide "written by the agent" on the card and in the expanded guide, and tells the agent the next time it lists tools.
- **Reject** leaves your vault exactly as it was; the agent's next read says the last proposal was rejected. **Esc** or the close button just dismisses the prompt — the update stays waiting.

House rules: one waiting proposal per login (a second `vault_learn` replaces the first); a proposal expires after 24 hours; if you edit a guide field yourself while a proposal waits, your text wins and the waiting proposal is discarded ("Saved. The agent's waiting update was discarded."); editing only the password, label or site leaves it waiting; deleting the login removes its waiting proposal. The agent can never approve its own proposal — only this page can.

You can always rewrite or clear what the agent wrote: open **Edit**, change or clear the fields, and Save. The "written by the agent" marker disappears because the text is yours again.

## Remember me

Each login has one optional setting in the **For your agent** column of the dialog: **Remember me**, a three-way choice.

| Choice | Stored | What the agent does |
| --- | --- | --- |
| Not set | null (old and new entries) | Decides for itself; does not read it as No |
| Yes — tick Remember me | true | Ticks the site's "Remember me" / "Keep me signed in" box when it signs in |
| No — leave it unticked | false | Leaves it unticked |

The three choices are all shown; opening an old login shows **Not set** selected, and saving without touching it keeps it Not set. The card shows a quiet "Remember me: Yes" or "Remember me: No" only when you set one. The guide file carries the same value as `rememberMe`, and import reads it (a missing key means Not set; any other value than true, false or null is refused).

**Why the browser keeps you signed in:** after the agent ticked Remember me, the site itself keeps a cookie in the agent's browser session. The browser lane now tells agent-browser to save and restore that session by default (Settings -> Plugins -> Computer Use -> Browser, "Remember browser sessions"): agent-browser's `mcp` server takes the restore key in the environment (`AGENT_BROWSER_RESTORE` — the lane's session name, or `default`), and the state is written under `~/.agent-browser/sessions` when the session closes and loaded again next time. It is not used when the lane is attached to a browser of your own (the browserCdp setting) — that browser's own profile already remembers. Turn the switch off to stop remembering; **Clear browser data**, right under the switch, closes the agent's browser session and deletes only this lane's saved state, so every site the agent's browser remembered is signed out again ("Clear browser data? Every site the agent's own browser remembered is signed out. The sign-ins in the password vault are not affected."). The remembered sign-in is never written into the vault and never appears in a guide.

## What is stored, and where

| File | Holds |
| --- | --- |
| `%LOCALAPPDATA%\dsh-plugin-arya-desktop\vault\vault.json` | The logins. The password is DPAPI ciphertext; label, site, username, rememberMe and browser lane are plain text on your own PC. Old notes from ≤ 3.2.x (`whenToUse`, `instructions`) stay on disk unchanged and are shown to you read-only as **Old vault notes**. |
| `%LOCALAPPDATA%\dsh-plugin-arya-desktop\vault\pending-guides.json` | Legacy proposals from ≤ 3.2.x. 3.3.0 never writes here; an existing file is left untouched and is not read by any route. |
| ~/.agent-browser/sessions (agent-browser) | The browser's own saved session state (cookies, local storage) when Keep me signed in is on. |

Nothing in the export or import path decrypts a password, and no password is ever written into a proposal.
