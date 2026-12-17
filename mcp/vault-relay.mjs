// Arya Computer Use - password vault tools for the web lane.
//
// mcp/policy-relay.mjs is a transparent MCP relay in front of `agent-browser mcp`.
// This module adds two tools to that lane's tools/list and answers them inside the
// relay process, driving the SAME agent-browser session the model already uses:
//
//   vault_list  -> the saved entries as {id, label, site, username, notes}
//   vault_fill  -> fill one entry's username and password into the login form of
//                  the CURRENT page, after proving the page host matches the
//                  entry's site, then optionally submit
//
// Secrets rule: a password exists only in this process's memory between the DPAPI
// decrypt (mcp/vault.mjs) and the `agent_browser_fill` call sent to the child over
// the stdio pipe. It is never returned to the model, never included in an error,
// never written to a log or file, and scrubbed from every child message that is
// passed back. The child's own answer to a fill is consumed and discarded: only
// this module's boolean summary leaves the relay.

import { listEntries, findEntry, checkSiteMatch, unprotectSecret } from './vault.mjs';

export const VAULT_TOOLS = [
  {
    name: 'vault_list',
    title: 'List saved sign-ins',
    description: 'List the saved sign-in entries in the Arya password vault as {id, label, site, username, notes}. Passwords are never returned. Use it on a login page: find the entry whose site matches the page host, then call vault_fill with its id. Never ask the user for a password and never type one from chat.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'vault_fill',
    title: 'Fill a saved sign-in',
    description: 'Fill the username and password of a saved vault entry into the login form of the current page. Refuses unless the page host matches the entry site (exact host as stored, or a *.domain pattern; a stored scheme or path prefix must match too). The password is never returned, logged or echoed. With submit:true it also clicks the form submit control, or presses Enter when there is none. Default submit:false leaves the form filled so you can check it or handle a multi-step login. Call vault_list first to get the id.',
    annotations: { readOnlyHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Entry id from vault_list.' },
        submit: { type: 'boolean', description: 'Also submit the form after filling (clicks a visible submit control, or presses Enter in the password field). Default false.' },
      },
      required: ['id'],
    },
  },
];

export const VAULT_TOOL_NAMES = VAULT_TOOLS.map((tool) => tool.name);
export const isVaultTool = (name) => VAULT_TOOL_NAMES.includes(name);

/* ------------------------------------------------------------------ results */

function okResult(payload) {
  return { content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload };
}
function errResult(payload) {
  return { content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload, isError: true };
}

function safeError(error) {
  return String(error?.message ?? error ?? 'unknown error').slice(0, 300);
}

// The agent-browser MCP server wraps each CLI run as
//   structuredContent = { exitCode, response: { success, data, error, code? }, stderr }
// (0.45.1 may also answer routine actions with a one-line text confirmation while
// keeping structuredContent.response). Normalise that to { ok, data, error }.
export function childResponse(result) {
  if (!result || typeof result !== 'object') return { ok: false, error: 'the browser lane returned no result' };
  const sc = result.structuredContent;
  let response = sc && typeof sc === 'object' && sc.response && typeof sc.response === 'object' ? sc.response : null;
  const text = (Array.isArray(result.content) ? result.content : [])
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text).join('\n').trim();
  if (!response && text.startsWith('{')) {
    try { response = JSON.parse(text); } catch { /* plain confirmation text */ }
  }
  if (result.isError === true || (response && response.success === false)) {
    const detail = (response && (response.error || response.code)) || text || 'the browser tool failed';
    return { ok: false, error: String(detail).slice(0, 600) };
  }
  if (!response) return { ok: true, data: null, error: null, text };
  return { ok: response.success !== false, data: response.data ?? null, error: response.error ? String(response.error).slice(0, 600) : null, text };
}

function urlFromData(data) {
  if (typeof data === 'string') return data;
  if (!data || typeof data !== 'object') return null;
  for (const key of ['url', 'value', 'href', 'pageUrl', 'current']) {
    if (typeof data[key] === 'string' && data[key]) return data[key];
  }
  if (data.url && typeof data.url === 'object' && typeof data.url.href === 'string') return data.url.href;
  return null;
}

function evalValue(data) {
  if (data && typeof data === 'object' && !Array.isArray(data) && 'result' in data) return data.result;
  return data;
}

function originOf(url) {
  try { return new URL(String(url)).origin; } catch { return null; }
}

function scrub(value, secret) {
  if (!secret) return value;
  if (typeof value === 'string') return value.split(secret).join('***');
  if (Array.isArray(value)) return value.map((item) => scrub(item, secret));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = scrub(item, secret);
    return out;
  }
  return value;
}

/* ---------------------------------------------------------- page-side scripts */

// Tag the login fields with a private attribute so the follow-up fill calls can
// address them by CSS selector without depending on a snapshot format. Returns
// only metadata (never any value).
export const LOCATE_SCRIPT = `(() => {
  const visible = (el) => {
    if (!el || el.disabled || el.readOnly) return false;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const tag = (el, role) => { try { el.setAttribute('data-arya-vault-fill', role); return true; } catch { return false; } };
  document.querySelectorAll('[data-arya-vault-fill]').forEach((el) => el.removeAttribute('data-arya-vault-fill'));
  const pwds = Array.from(document.querySelectorAll('input[type="password"]')).filter(visible);
  if (pwds.length !== 1) return { ok: false, reason: pwds.length === 0 ? 'no_password_field' : 'ambiguous_password_field', count: pwds.length };
  const pwd = pwds[0];
  const scope = pwd.form || document;
  const skip = ['hidden', 'checkbox', 'radio', 'submit', 'button', 'file', 'image', 'reset', 'range', 'color', 'date', 'datetime-local', 'month', 'week', 'time'];
  const cands = Array.from(scope.querySelectorAll('input')).filter((el) => el !== pwd && visible(el) && !skip.includes(String(el.type || 'text').toLowerCase()));
  const hint = /user|email|login|account/i;
  const score = (el) => {
    let s = 0;
    const ac = String(el.autocomplete || '').toLowerCase();
    if (ac.includes('username') || ac.includes('email')) s += 4;
    if (String(el.type || '') === 'email') s += 3;
    if (hint.test(el.name || '') || hint.test(el.id || '')) s += 2;
    return s;
  };
  const before = cands.filter((el) => Boolean(el.compareDocumentPosition(pwd) & Node.DOCUMENT_POSITION_FOLLOWING));
  const pool = before.length ? before : cands;
  pool.sort((a, b) => score(b) - score(a));
  const user = pool[0] || null;
  const form = pwd.form || pwd.closest('form');
  let submitEl = null;
  if (form) submitEl = Array.from(form.querySelectorAll('button[type="submit"], input[type="submit"], button:not([type])')).find(visible) || null;
  if (!submitEl) submitEl = Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"]')).find((el) => visible(el) && /sign\\s*in|log\\s*in|logon|continue|next|submit/i.test(el.textContent || el.value || el.getAttribute('aria-label') || '')) || null;
  if (user) tag(user, 'username');
  tag(pwd, 'password');
  if (submitEl) tag(submitEl, 'submit');
  return { ok: true, username_found: Boolean(user), password_found: true, submit_found: Boolean(submitEl), form_found: Boolean(form) };
})()`;

// Returns booleans only: never the values.
export const VERIFY_SCRIPT = `(() => {
  const u = document.querySelector('[data-arya-vault-fill="username"]');
  const p = document.querySelector('[data-arya-vault-fill="password"]');
  return { username_filled: u ? String(u.value || '').length > 0 : null, password_filled: p ? String(p.value || '').length > 0 : null };
})()`;

export const SELECTOR_USERNAME = '[data-arya-vault-fill="username"]';
export const SELECTOR_PASSWORD = '[data-arya-vault-fill="password"]';
export const SELECTOR_SUBMIT = '[data-arya-vault-fill="submit"]';

/* ------------------------------------------------------------------- the fill */

const entrySummary = (entry) => ({ id: entry.id, label: entry.label ?? '', site: entry.site, username: entry.username });

// Fill one vault entry into the current page. `call(toolName, args)` invokes an
// agent-browser MCP tool through the lane's own child process and resolves with
// the raw MCP CallToolResult. `decrypt` is injectable for tests only.
export async function fillWithVault({ entry, call, submit = false, decrypt = unprotectSecret }) {
  if (!entry || typeof entry !== 'object') return { ok: false, error: 'entry_not_found', message: 'No vault entry to fill.' };

  // 1. Where is the lane right now?
  let got;
  try { got = childResponse(await call('agent_browser_get_url', {})); } catch (error) { got = { ok: false, error: safeError(error) }; }
  if (!got.ok) {
    return { ok: false, error: 'page_unavailable', message: 'Could not read the current page URL from the web lane (open a page first).', detail: got.error };
  }
  const pageUrl = urlFromData(got.data);
  if (!pageUrl) return { ok: false, error: 'page_unavailable', message: 'The web lane did not report a current page URL. Open the login page in the web lane first.' };

  // 2. Host gate: nothing is decrypted until the page provably belongs to the entry.
  const match = checkSiteMatch(entry.site, pageUrl);
  if (!match.ok) {
    return {
      ok: false, error: 'host_mismatch', reason: match.reason,
      message: `Refused: the current page (${originOf(pageUrl) ?? 'unparseable URL'}) does not match this entry's site (${entry.site}). Nothing was filled.`,
      entry: entrySummary(entry), page: { origin: originOf(pageUrl) },
    };
  }

  // 3. Locate the login fields on the page (metadata only). The password is
  //    still encrypted at this point: nothing is decrypted until a form is found.
  const fail = (error, step, detail) => ({ ok: false, error, step, message: detail, entry: entrySummary(entry) });
  let located;
  try { located = childResponse(await call('agent_browser_eval', { script: LOCATE_SCRIPT })); } catch (error) { located = { ok: false, error: safeError(error) }; }
  if (!located.ok) return fail('browser_lane_error', 'locate', located.error || 'page script failed');
  const info = evalValue(located.data);
  const fields = (info && typeof info === 'object') ? info : (typeof info === 'string' ? (() => { try { return JSON.parse(info); } catch { return null; } })() : null);
  if (!fields || fields.ok !== true) {
    const reason = fields && fields.reason ? fields.reason : 'password_field_unknown';
    const message = reason === 'no_password_field'
      ? 'No visible password field on this page. Go to the site login page, then call vault_fill again.'
      : reason === 'ambiguous_password_field'
        ? 'More than one visible password field is on this page (' + String(fields?.count ?? '?') + '). Fill it by hand or open the plain login page.'
        : 'Could not inspect the login form on this page.';
    return fail(reason === 'no_password_field' ? 'no_password_field' : reason === 'ambiguous_password_field' ? 'password_field_ambiguous' : 'locate_failed', 'locate', message);
  }

  // 4. Decrypt in memory only.
  let password;
  try { password = String(decrypt(entry.secret)); } catch (error) { return { ok: false, error: 'vault_decrypt_failed', message: 'The saved password could not be decrypted for this Windows account.', detail: safeError(error) }; }
  if (!password) return { ok: false, error: 'vault_decrypt_failed', message: 'The saved password decrypted to an empty value.' };
  const fail2 = (error, step, detail) => fail(error, step, scrub(detail, password));

  // 5. Username (if the form has one before/around the password field).
  let usernameFilled = false;
  if (fields.username_found) {
    let r;
    try { r = childResponse(await call('agent_browser_fill', { selector: SELECTOR_USERNAME, text: entry.username })); } catch (error) { r = { ok: false, error: safeError(error) }; }
    if (!r.ok) return fail2('fill_failed', 'username', r.error || 'the lane refused to fill the username field');
    usernameFilled = true;
  }

  // 6. Password. The secret rides only the stdio pipe to the child; the child's
  // answer is inspected for ok/isError and then discarded (never forwarded).
  let pr;
  try { pr = childResponse(await call('agent_browser_fill', { selector: SELECTOR_PASSWORD, text: password })); } catch (error) { pr = { ok: false, error: safeError(error) }; }
  if (!pr.ok) return fail2('fill_failed', 'password', pr.error || 'the lane refused to fill the password field');

  // 7. Verify with booleans only.
  let verified = { username_filled: null, password_filled: null };
  try {
    const v = childResponse(await call('agent_browser_eval', { script: VERIFY_SCRIPT }));
    if (v.ok) {
      const parsed = typeof evalValue(v.data) === 'string' ? JSON.parse(evalValue(v.data)) : evalValue(v.data);
      if (parsed && typeof parsed === 'object') verified = { username_filled: parsed.username_filled === true, password_filled: parsed.password_filled === true };
    }
  } catch { /* verification is best-effort; the fill result above already succeeded */ }
  if (verified.password_filled !== true) {
    return fail2('fill_unverified', 'verify', 'The password field did not read back as filled. Nothing was submitted.');
  }

  // 8. Optional submit.
  let submitted = false;
  let how = null;
  if (submit === true) {
    let sr;
    try {
      if (fields.submit_found) {
        sr = childResponse(await call('agent_browser_click', { selector: SELECTOR_SUBMIT }));
        how = 'submit_button';
      } else {
        sr = childResponse(await call('agent_browser_press', { key: 'Enter' }));
        how = 'enter_key';
      }
    } catch (error) { sr = { ok: false, error: safeError(error) }; }
    if (!sr.ok) return { ...fail2('submit_failed', 'submit', sr.error || 'the lane refused to submit the form'), filled: { username: usernameFilled, password: true }, verified };
    submitted = true;
  }

  const page = originOf(pageUrl);
  return scrub({
    ok: true,
    entry: entrySummary(entry),
    page: { origin: page },
    filled: { username: usernameFilled, password: true },
    verified: { username: verified.username_filled === true, password: verified.password_filled === true },
    submitted,
    ...(how ? { submitted_with: how } : {}),
    ...(usernameFilled ? {} : { note: 'No username field was found; only the password was filled.' }),
    ...(submitted ? {} : { next: fields.submit_found ? 'The form is filled but not submitted. Click the submit control or call vault_fill again with submit:true.' : 'The form is filled but not submitted. Press Enter in the form or call vault_fill again with submit:true.' }),
  }, password);
}

/* -------------------------------------------------------------- tool entry */

export async function callVaultTool(name, args = {}, { call, file, decrypt } = {}) {
  if (name === 'vault_list') {
    try {
      const entries = listEntries(file);
      return okResult({ ok: true, entries, note: 'Passwords are never returned. Call vault_fill with an entry id to fill a login form on that entry\'s site.' });
    } catch (error) {
      return errResult({ ok: false, error: 'vault_unavailable', message: 'The password vault could not be read: ' + safeError(error) });
    }
  }
  if (name === 'vault_fill') {
    const id = typeof args?.id === 'string' ? args.id.trim() : '';
    if (!id) return errResult({ ok: false, error: 'invalid_args', message: 'vault_fill needs an entry id (call vault_list first).' });
    let entry;
    try { entry = findEntry(id, file); } catch (error) { return errResult({ ok: false, error: 'vault_unavailable', message: 'The password vault could not be read: ' + safeError(error) }); }
    if (!entry) return errResult({ ok: false, error: 'entry_not_found', message: 'No vault entry has that id. Call vault_list to see the saved entries.' });
    let payload;
    try { payload = await fillWithVault({ entry, call, submit: args?.submit === true, decrypt }); }
    catch (error) { payload = { ok: false, error: 'vault_fill_failed', message: 'vault_fill stopped: ' + safeError(error) }; }
    return payload.ok ? okResult(payload) : errResult(payload);
  }
  return errResult({ ok: false, error: 'unknown_tool', message: 'Unknown vault tool: ' + String(name) });
}
