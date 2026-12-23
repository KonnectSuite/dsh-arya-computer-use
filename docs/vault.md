# Password vault

> **3.3.0 — credentials only.** The vault now stores the saved sign-in only (label, site, username, encrypted password, Remember me, browser lane). "When to use this login", "How to sign in — for the agent", the agent-notes dialog column, `vault_learn` and the guide-approval screens described below are retired. Old notes already saved are preserved read-only under **Old vault notes** on the card, and never shown to the agent. Login guides and backups are version 2 (saved sign-in only); version 1 files still import. See `docs/3.3.0.md`.


The Password vault holds the website sign-ins your agent is allowed to use. When a task
needs a site that asks for a login, the agent reads the sign-in from here, fills the login
form in its own browser session and carries on working — instead of stopping at the login
page or asking you for a password.

Since **3.3.0** a saved sign-in holds the credentials only: label, site, username,
encrypted password, optional **Remember me** choice and browser lane. The notes for the agent
("When to use this login", "How to sign in — for the agent") are no longer created, edited or
read by the agent; the sign-in steps belong to the login skill. Old notes from earlier versions
stay on disk and open read-only from the card's **Old notes** button.

The password itself is never shown on this page, never returned to the model and never
written in plain text on disk: it is encrypted with your Windows account (DPAPI).

You manage the vault in AryaCode at **Settings → Plugins → Computer Use → Password vault**.

## When the agent needs a password: the secure card (3.2.0)

The agent never asks you to type or paste a password (or a one-time code) into chat.
When a task needs a sign-in the vault does not have — no login for that site yet, an
entry shared as a guide with no password on this PC (`hasPassword: false`), or a saved
password the site rejected — the agent calls `vault_request_login` with metadata only:
the site (and optionally the login page URL it is on), the username if known, a label,
a short reason, and optionally the id of the entry to update.

AryaCode then opens a **secure password card** on top of the app, owned by the Computer
Use plugin (not a web page the browser lane is on, and not the chat):

- It shows the exact site and origin, the label, the username and **why** Arya is asking.
- It says plainly whether it will **create a new vault login** or **update an existing one**.
- You can correct the site, username or label on the card before saving, so a mistyped
  site is never stored.
- If a login matching the same site and username already exists it defaults to
  **update in place** (every other detail you saved is kept: when to use it, the sign-in
  steps, remember me, its browser lane, dates); if several match, you choose which one
  (or create a new one); otherwise a new login is created.
- The password field is masked. Its value goes straight from the card to the plugin's
  own loopback vault route and into the Windows-encrypted vault. The agent, the chat,
  logs and screenshots never see it; the agent's tool result carries only the status
  (`saved`, `updated`, `cancelled` or `timeout`), the entry id, label, site, username and
  browser lane.

**Cancel** (or Esc) and letting the card time out change nothing. A finished or expired
request cannot be submitted again. One card is open at a time. If the card cannot be
shown, the request fails closed with a clear status — the agent is told never to fall
back to asking for a password in chat.

One-time codes, CAPTCHA and consent prompts are not passwords: they keep using the
existing `agent_browser_request_user_help` live panel, where you type them yourself.

### 3.2.1 hardening notes

- Every request from the Settings page carries the app-session capability token in the
  `x-aryavault-token` header; the card sends `x-aryasecure-token` plus the per-request
  `x-arya-secure-id` / `x-arya-secure-card` headers. No token is ever placed in a URL.
- The vault route and the card routes require a loopback peer, a loopback `Host`, a same
  `Origin` when present, and that token. The token bootstrap answers only the AryaCode
  renderer's own same-origin `fetch()` (`x-arya-client: aryacode` + `Sec-Fetch-Mode: cors`):
  a top-level navigation, an image or a foreign page gets `403 renderer_only`.
- The card is handed its request by `postMessage` after it announces itself; its URL is
  `/plugins/arya/secure/card` with no query string.
- The card shows the stored site in its canonical form with warnings for a wildcard, a
  punycode (`xn--`) host and `http://`; the agent's reason is shown quoted and labelled as
  the model's own untrusted text; the save button spells the consequence ("Save password for
  host" / "Replace saved password for host"); and when the browser lane is on another site
  the card shows a warning (best effort, from `agent-browser get url`).
- Add-vs-update is decided on the server at the moment of saving from the confirmed canonical
  site and normalized username. If the person edits the username or site so it no longer
  matches the login the card started with, a new login is created (or the newly matching one
  is updated) — another account is never overwritten. A password-only update changes only
  the encrypted secret and `updatedAt`.
- While a password filled by `vault_fill` (without submit) is still in the page, the browser
  relay replaces that exact string — raw or as JSON/HTML/URL-encoded — with `[redacted]` in
  every tool result the model reads back (`eval`, `get_html`, `read`, `snapshot`). The guard
  clears on a successful submit, a navigation, another fill or when the lane ends.
- `vault_learn` and guide approval refuse text that contains the entry's current password.
## The list at a glance

![Password vault: four saved sign-ins as cards, each with its keyword line and, where sign-in steps are saved, an Agent guide chip](vault/vault-01-list.png)
*The Password vault tab. The header shows how many sign-ins are saved; each card shows the
label, the site host, the words you wrote under "When to use this login" and the password
as dots. A card whose entry has sign-in instructions carries a small **Agent guide** chip
beside the username.*

Card by card, the vault shows:

- a coloured circle with the first letter of the label;
- the **label** — the name you gave the sign-in;
- the **site host**;
- one muted line of **keywords** (your "When to use this login" text), if you wrote any;
- the **username**, with the **Agent guide** chip beside it when sign-in steps exist;
- the **password as dots** — the secret is never sent back to this page;
- the date the entry was last updated;
- **Edit** and **Delete** on the card itself.

## Reading the sign-in steps of a card — retired in 3.3.0

Press the **Agent guide** chip on a card.

![The Agent guide opened on a card: the "How to sign in — for the agent" steps the agent follows](vault/vault-02-guide.png)
*The Agent guide opened. The agent gets these same steps when it uses this sign-in; they are
what tells it to press Continue first, choose "No" on Stay signed in, or expect a number
match on your phone.*

## Finding a sign-in

Type in the search box. It matches everything you typed on an entry: the label, the site,
the username, the keywords and the sign-in instructions. The placeholder reads
"Search by name, site, or keyword".

![Search for "knowledge base" leaves only the knowledge-base sign-in](vault/vault-03-search.png)
*Typing `knowledge base` finds the sign-in whose label does not contain those words at all —
they are in its keywords. That is what "When to use this login" is for: you describe the
task in your words, and the agent finds the sign-in.*

## Adding a sign-in

Press **Add sign-in** at the top of the list. (With nothing saved yet the page shows an
empty state with an **Add your first sign-in** button.)

![The Add sign-in dialog: Label, Site, Username and Password on the left; the "For your agent" column with When to use this login and How to sign in on the right](vault/vault-04-add-empty.png)
*The Add sign-in dialog is a two-column sheet. On the left: **Label**, **Site**, **Username**
and **Password**. On the right, a column headed **For your agent** holds the two optional
fields: **When to use this login** and **How to sign in — for the agent**.*

What to type:

| Field | What it is |
| --- | --- |
| **Label** | The name you will recognise in the list. |
| **Site** | The site's host pattern: `example.com`, `www.example.com` or `*.example.com`; a scheme and path work too, such as `https://example.com/login`. |
| **Username** | The account name the site asks for. |
| **Password** | The password to save. It is encrypted when saved and never shown again; in the dialog it is a password box with a show/hide eye. |
| **When to use this login** | Optional. One line, up to 300 characters: what the login unlocks and the words you would use to ask for it. |
| **How to sign in — for the agent** | Optional. Up to 4,000 characters and 40 lines: anything beyond username and password. |

A filled-in example:

![The same dialog filled in: a label, a site, a username and a password on the left; a keyword line and three lines of sign-in instructions on the right](vault/vault-05-add-filled.png)
*A filled-in dialog against a demo vault. "When to use this login" holds the words a task
would mention; "How to sign in — for the agent" holds the steps that come after the password
box (here: approve a number match on your phone, choose "No" on Stay signed in).*

Both agent fields are optional — leave them blank for a plain login, which needs nothing
more than the username and password. They are saved in plain text beside the encrypted
password (they are notes, not secrets) and are never part of what gets decrypted when the
agent signs in.

### Limits

- **When to use this login** is one line: up to 300 characters.
- **How to sign in — for the agent** is multiline: up to 4,000 characters and 40 lines.
- A counter appears only as a limit nears. Over a limit the dialog says how much to shorten
  and holds **Save** disabled.

![Over the instruction limit: the counter reads "Shorten by 79 characters (4,000 max)" and Save is disabled](vault/vault-06-over-limit.png)
*Over the limit. The counter under the box reads "Shorten by 79 characters (4,000 max)" and
the save button stays disabled until the text is back under 4,000 characters.*

- In the instructions box, **Enter** starts a new line and **Ctrl+Enter** saves.
- **Esc** closes the dialog; **Enter** saves from the short fields.
- The instructions may not contain the sign-in's own password; a save that would put it
  there is refused with a message inside the dialog.

After saving, the dialog closes, the new card appears at the end of the list and a short
notice confirms it.

![The list after saving: five sign-ins, the new card at the end, and the "Saved." notice](vault/vault-10-saved.png)
*After saving — the new card is in the list with its keyword line and its Agent guide chip,
the count goes up, and the notice reads "Saved.".*

## Editing a sign-in

Press **Edit** on a card. The same dialog opens with the entry's values filled in. The
password is never pre-filled: leave it blank to keep the saved one, or type a new password
to replace it.

Entries saved before the agent fields existed kept their text in a **Notes** box. That text
now appears in **When to use this login**, and it is carried over to the new field the next
time you save the entry — nothing is lost.

![Editing a sign-in saved before the agent fields existed: its old notes appear in "When to use this login" and the instructions box is empty](vault/vault-07-edit-migrated.png)
*Editing an entry saved by the previous version. Its old Notes text appears under "When to
use this login"; "How to sign in — for the agent" is empty until you add steps; the password
box is blank and keeps the saved password.*

## Deleting a sign-in

Press **Delete** on a card. The button asks you to confirm (**Confirm delete**) before
anything is removed; once you confirm, the sign-in is gone.

## What the agent does with it

The agent does not see this page. It has three vault tools in its browser lane:

| Tool | What it does |
| --- | --- |
| `vault_list` | Lists the saved sign-ins: label, site, username, keywords and instructions. Its tool description ends with a live line such as `Saved sign-ins: Contoso Knowledge Base — Contoso knowledge base, TechConnect, …; Litware Expenses — expense reports, …` — labels and keywords only. |
| `vault_get {id}` | Reads one entry in full, instructions included. The password is never returned. |
| `vault_fill {id, session?, submit?}` | Checks that the page open in the agent's browser session is the entry's own site, then fills the username and password into the login form. A successful fill also hands the agent your sign-in instructions. |

So the agent learns about the vault before it needs it: `vault_list`'s description tells it
to call the tool before saying it cannot reach a site, before asking you for a login, and
whenever a task names a system. Searching works the same as on the page:
`vault_list {query: "knowledge base"}` returns the entries whose label, site, username,
keywords or instructions contain those words.

`vault_fill` never fills a page that is not the entry's site. If the agent is on a
look-alike domain, or a page tells it to type a password somewhere else, the fill is
refused before anything is decrypted.

The instructions travel back with a successful fill as guidance from you — for example
"approve the number match on my phone" — so the agent knows what happens next.

## What is stored, and how safe it is

- **Where.** One file for your Windows user:
  `%LOCALAPPDATA%\dsh-plugin-arya-desktop\vault\vault.json`.
- **The password** is encrypted with Windows DPAPI (your Windows account) and decrypted only
  in the plugin's browser-lane relay, after the site check passes. It is never shown on the
  settings page, never returned by a tool, never written to a log and never stored in plain
  text.
- **The notes** you write for the agent (label, site, username, keywords, instructions) are
  plain text in that file, like the old Notes were. Do not put a password in the notes.
- **Trust boundary.** Anything running as your Windows user can decrypt the vault — the
  same trust your browser's own password store has. There is no master password in this
  version.
- The vault belongs to the browser lane only; the desktop lane has no vault tools.

## Light and dark, and small windows

The page follows AryaCode's theme.

![The Password vault in the dark theme](vault/vault-08-dark.png)
*The same list in the dark theme.*

![The Add sign-in dialog in the dark theme](vault/vault-11-dark-dialog.png)
*The Add sign-in dialog in the dark theme.*

On a narrow window (below 640 px) the dialog stacks to one column, fields in the same order.

![The Add sign-in dialog in a narrow 640-pixel window, stacked to one column](vault/vault-09-narrow.png)
*The dialog on a window narrower than 640 px: one column, the agent fields after the password.*

With nothing saved the page shows an empty state.

![The empty Password vault: "No saved sign-ins yet" with an "Add your first sign-in" button](vault/vault-12-empty.png)
*The empty state: "No saved sign-ins yet" and an **Add your first sign-in** button.*

## Two sign-ins on one sign-in site: one login, one browser lane

Two saved sign-ins can share a sign-in site — Microsoft Outlook and Infor CSD both sign in on
`login.microsoftonline.com`. A browser keeps one cookie jar, so in earlier versions signing in to the
second account met the first account's session: an account picker, "You're signed in as …", or a
silent sign-in to the wrong account.

Each saved sign-in now has its own **browser lane** — its own agent-browser session with its own
cookies. The dialog's "For your agent" column has a **Browser lane** field:

- **Empty** (the default): the sign-in gets its own lane, named `login-v-<id>` (the placeholder shows it).
- **A name**: a custom lane. Type the same name on two entries to share one lane on purpose.
- **Use the shared browser session**: no lane of its own; it uses the host default session, as before.

Each card shows its lane (a shared-session entry reads "Shared session (…)"); the **Default browser
session** setting on the Web lane tab is only for browsing that is not a saved sign-in. The agent reads
the lane from `vault_list` / `vault_get` as `browserSession` and opens the login page in it
(`agent_browser_open {url, session: "<lane>"}`); `vault_fill {id}` fills in the entry's own lane and
refuses a different one (`wrong_lane`). With **Remember browser sessions** on, each lane keeps its own
sign-in between sessions; **Clear browser data** closes every lane and deletes every lane's saved state
(the vault itself is not touched).

After updating, sign each account in once in its own lane: the cookies of the old shared lane are not
carried over. If your browser lane is attached to your own browser (`browserCdp`), its sessions share
that browser's cookies and lanes cannot separate accounts there. `docs/vault/` screenshots are from
the demo vault (`*.example` hosts, example.com people) only.

## Related

- [README](../README.md) — the whole plugin, installation and settings.
- [CHANGELOG](../CHANGELOG.md) — what changed in 2.2.0.
