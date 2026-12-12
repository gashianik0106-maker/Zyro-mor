# 3.6.19 — Only three bots: main, 2 and 3

The supported bots are now exactly **the unnumbered main bot, bot 2 and bot 3**.
Bots 4–11 are removed from the runner and the website's invite/selection catalog,
not merely hidden with CSS. Old deployment settings cannot bring them back.

## Remaining settings

| Bot | Token | Application ID |
| --- | --- | --- |
| Main (internal ID `1`) | `BOT_TOKEN` | `DISCORD_CLIENT_ID` |
| Bot 2 | `BOT_TOKEN_2` | `DISCORD_CLIENT_ID_2` |
| Bot 3 | `BOT_TOKEN_3` | `DISCORD_CLIENT_ID_3` |

Main remains the real unnumbered application, with the confirmed default
**1545625902585487370**; it is not bot 11 renamed or a revived numbered `_1`.
Bot 2 keeps its existing default **1555752792113811506**. Bot 3 has no invented
application fallback: its own ID must be configured for an enabled invite and
selection. Each client starts only if its own token is present. Main metadata
stays unnumbered; bots 2/3 retain their existing numbered metadata/invite settings.

## Removal and safe compatibility

- Invite/selection pages contain only IDs `1`, `2`, `3`. Retired application IDs,
  tokens, names, tags, avatars and custom invites cannot add any rows.
- Selection and heartbeat APIs reject IDs 4–11 before database work. Presence
  scans and admin bot presence exclude retired entries. Authorized Team-name
  lookups may fall back only to bot 2, then 3, after unnumbered main.
- Saved choices `1`, `2`, `3` restore normally. A retired saved choice is ignored
  at login. Old session choices are cleared when read and normal visitors go to
  **Choose your bot**; admins retain the main default. Nothing aliases retired
  bot 11 to main, and there is no bulk rewriting of stored account preferences.
- Historical bot statistics are retained, but not displayed/scanned as active
  bots. Each supported heartbeat rebuilds the aggregate guild list from the
  three supported entries only. Account ownership, scripts, bindings, panels,
  profiles and encrypted backups are not deleted, reset or reassigned.
- Independent client behavior remains covered for all three bots, including
  registration against the token-owned application, committed scoped heartbeat,
  identity/readiness/privacy checks and saved selection. Former bot 10/11
  positive tests now exercise supported bots 2/3; retired slots have explicit
  ignore/rejection coverage instead.

## Deployment and limits

Deploy all web replicas, stop/upgrade old bot processes, then restart the current
runner. It ignores retired variables even if they remain configured; remove
those unused settings through the deployment's secret manager when convenient.
Keep one active connection per supported token. No database migration or
unrelated signing/API-secret rotation is required.

This changes repository/runtime support, **not** Discord Developer Portal apps
or server membership: it does not delete applications or kick bots from guilds.
Existing messages remain owned by their original Discord application; website
selection does not transfer panel messages or permissions to another bot.

Website OAuth remains on the existing unnumbered Client Secret configuration,
including the legacy secret alias priority, exact callback, one-use state,
rotation/durable session commit, bounded HTTP and short visitor retry message.
The previously reported production login failure is **not claimed fixed**;
no production credential probe or authentication-method change is included.
Compiler/runtime/protection, panel attribution, palette/avatar safeguards,
Team/manager/admin backups and the independent Platform Script are unchanged.

## Validation

- New three-bot requirements: **7/7** (all seven failed against the old behavior).
- Full suite **807/807**; focused bot/OAuth/session/Team/profile/UI suite
  **212/212**, no skips or failures. All credentials/transports are fictional;
  PGlite integration uses local test databases, not production.
- Browser **80 page/viewport + 12 login-error checks** at 1440/768/390/320px,
  with exactly three bot rows/invites at every width, 24 interaction groups,
  zero horizontal overflow and no uncaught JavaScript errors.
- Syntax, whitespace and deterministic static-page build pass. The three static
  public HTML pages, shared main identity, actual OAuth handlers, Discord command
  handlers and compiler/runtime/protection modules remain unchanged.

Ignored local evidence: `.ui-preview/three-bots3619/`. No runtime/private data,
credentials, generated browser captures or diagnostic reports are committed.
