# 3.6.14 — Renumber the primary bot from 1 to 11

The existing primary bot now uses **slot 11**, `DISCORD_CLIENT_ID_11` and
`BOT_TOKEN_11`, in both runner and website. This is a renumbering, not an extra
copy of the same Discord client. The ten active catalog slots are **11, 2–10**;
slots 2–10 and their configuration are unchanged.

## Changes

- Runtime client/log label, catalog/picker, primary invite/metadata, heartbeat
  identity, admin/default selection, membership verification and Team token
  precedence now agree on slot **11**. Retired `_1` bot variables are not read.
- `BOT_TOKEN_11` wins over the legacy unnumbered `BOT_TOKEN` alias. That alias is
  retained at lower priority for compatibility. Neither `DISCORD_CLIENT_ID_1`
  nor website OAuth's unnumbered `DISCORD_CLIENT_ID` can select Bot 11's app.
  Its built-in app fallback remains `1577035417419517972`, not a newly invented
  application. The primary default name/avatar remain; its display tag becomes
  `Kingmor#0011` and runtime label becomes `Bot-11`.
- Old database `selected_bot = '1'` values restore as `'11'` on login without
  bulk user rewrites. Old authenticated session choices normalize on protected
  pages/the picker, including the nested saved user choice. Other bot choices
  remain unchanged. Fresh selection/presence requests for retired `1` are
  rejected; new heartbeats use `11` and preserve other bots' committed stats.
- Website OAuth stays on unnumbered `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`
  and `DISCORD_REDIRECT_URI`, retaining fallback `1545625902585487370`, exact
  callback handling, one-use state, cookie policy, final session commit before
  redirect, and safe diagnostics/error categories from 3.6.11–3.6.13.

## Deployment settings

Copy the **same existing values** securely in the deployment secret manager:

| Old variable | New variable |
| --- | --- |
| `DISCORD_CLIENT_ID_1` | `DISCORD_CLIENT_ID_11` |
| `BOT_TOKEN_1` (or legacy primary `BOT_TOKEN`) | `BOT_TOKEN_11` |
| Optional `BOT_INVITE_1` | `BOT_INVITE_11` |
| Optional `BOT_1_NAME` / `BOT_1_TAG` / `BOT_1_AVATAR` | `BOT_11_NAME` / `BOT_11_TAG` / `BOT_11_AVATAR` |

Put the application ID on **both bot and web services**. The bot service needs
its token; the web service also needs that token for membership/Team lookups
when using the primary bot. The token and numbered ID must belong to the same
existing bot application. Do not replace the unnumbered OAuth ID/secret.

Deploy all web replicas first, then stop old bot processes and restart with the
new variable names. Normal command registration and a matching-ID/data-ready/
command-ready **11** heartbeat should follow startup. Avoid duplicate processes
for the same token. No account/data reset, schema migration or secret rotation
is required. A slot rename alone does not change the Discord application that
owns existing panel messages, so it does not require recreating those panels.

## Preserved

Bot 2–10 IDs/tokens, saved choices for those slots, scopes, guild/owner/delegation
checks, panel sender attribution, personal profiles, palette, avatars, quotas,
Team/admin behavior and all compiler/runtime/platform/protection policies are
unchanged. No production variables, credentials or Discord Portal settings
were inspected/modified. The running Railway version and live Discord bot/login
are not verified by this repository change.

## Validation

- Seven requirement regressions **0/7 on 3.6.13 → 7/7**, covering slot 11 only,
  token precedence/retired-variable and OAuth isolation, metadata/invites/UI,
  saved-choice compatibility, membership/Team auth and real command/presence/
  selection handlers using fictional transports and PGlite.
- Focused bot/OAuth/session/diagnostics/Team/admin/UI suites: **108 passed**.
- Full frozen-code `npm test`: **755 passed, 0 failed** (593 top-level tests),
  exit 0. Existing bot-10 and post-confirmation session regressions remain green.
- Chromium: **80 normal page/viewport checks**, **six login-error states**,
  **23 interaction groups**, zero overflow or uncaught JavaScript errors.
  At all four viewport sizes the picker has exactly the ten active IDs, row 11
  displays `Kingmor#0011`, retired row 1 is absent and bot 10 stays intact.
- Repeated static builds preserve the three root HTML hashes exactly, keeping
  the same primary application invite. Syntax/whitespace and **20 frozen
  code/test/tool hashes** verify after testing.

Local tests do not verify live Discord registration/login, Railway variables or
multi-process production PostgreSQL behavior. Confirm the 3.6.14 deployed version
and Bot 11 heartbeat after moving settings; never share credentials to debug it.
