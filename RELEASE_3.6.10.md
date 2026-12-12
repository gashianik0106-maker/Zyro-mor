# 3.6.10 — Add the tenth bot

Add optional bot slot **10** in both `bot.js` and `server.js`, following the
existing numbered configuration. Bots 1–9 keep their IDs and settings.

## Configuration

Set these in the deployment secret manager, not in source control or chat:

```text
BOT_TOKEN_10=<bot 10's token>
DISCORD_CLIENT_ID_10=<bot 10's application ID>
```

- The bot service needs both variables; the web service needs the same
  `DISCORD_CLIENT_ID_10` for its catalog, generated invite and identity checks.
  If both run together, configure the shared service environment once.
- Optional web metadata: `BOT_10_NAME`, `BOT_10_TAG`, `BOT_10_AVATAR` and
  `BOT_INVITE_10`. Defaults follow the other numbered bots. These labels do
  not replace actual Discord sender attribution in panel embeds.
- Do not change the website's `DISCORD_CLIENT_ID`/`DISCORD_CLIENT_SECRET` OAuth
  credentials or reuse a different bot's application ID. Slot 10 has no
  fallback to another bot's ID. No token means no slot-10 runtime client.
- Without its application ID, the website lists slot 10 as **Not configured**
  and refuses selection, even if a custom invite or token exists. With an ID,
  the regular heartbeat/actual identity/command-ready/store-ready checks still
  determine connection status; configuration is not proof of being online.
- The existing optional Team-name lookup can also use a configured server-side
  bot-10 token. Its fallback follows catalog slots instead of a hardcoded
  range ending at 9, preserving primary-token precedence and authorization.
  A web token is not required for the catalog/invite or normal bot operation.

## Behavior and scope

- The same runtime loop handles login, intents, interaction handlers, command
  registration and heartbeat reporting for slot 10. It can be the only bot
  token configured, or run alongside the previous nine.
- Existing catalog-driven routes accept the text ID `10` for presence,
  selection persistence and restoration on login, while still rejecting an
  unknown slot or an unconfigured selection. Guild scan responses still
  expose only servers in the logged-in user's snapshot.
- Preserve sender footers, owner-derived panel colors, guild avatar scope and
  permissions, script ownership/delegation, quota, Team access and all
  compiler/runtime/protection behavior. No schema migration or data reset;
  existing Discord panels are not moved to another bot. The rejected Dashboard
  platform banner remains absent and product copy stays English.

## Validation

- Eight new requirement cases fail against 3.6.9 and pass after the change:
  tenth-only/all-ten configuration, isolated application identity, unconfigured
  selection refusal, metadata/invites, command registration, heartbeat and
  saved selection restoration, and the optional Team-name token fallback.
- Focused multi-bot/profile/palette/guild/Team-identity suites: **80 passed**.
- Final frozen-code `npm test`: **723 passed, 0 failed** (561 top-level tests).
- An injected Discord REST records bot 10's own command-registration token and
  application route. Real bot handlers and authenticated server routes persist
  its heartbeat, filter foreign guilds, save/restore selection through PGlite,
  preserve bot 9's record, and retain pending/mismatched/offline health states.
- Chromium: **80 page/viewport checks** at 1440/768/390/320 px and 21 groups of
  desktop/mobile interactions; zero horizontal overflow or uncaught JavaScript
  errors. The picker checks all ten rows and bot 10's unconfigured state, with
  desktop/mobile screenshots. Preview status fixtures now follow the catalog
  instead of returning an empty status map; no live bot status is fabricated.
- Repeated static builds, syntax/whitespace checks and all **20 frozen
  code/test/tool hashes** pass after the final browser and full-suite runs.

Tests use fictional configuration, injected Discord transport and PGlite, not
live bot credentials or a production database.

## Rollout

Deploy the server on all replicas first, then restart updated bot processes
with the matching application ID, token, `API_BASE` and unchanged `API_SECRET`.
Use exactly one active process per bot token. Enable Server Members Intent for
bot 10 in its Discord application, invite it through the picker, and wait for
its heartbeat and slash-command registration. Refresh Discord if commands
have not appeared yet. Recreate a panel with `/setuppanel` under bot 10 if you
want that bot to own the Discord message; a website selection does not transfer
old messages.

This change adds code/configuration support. It does not create a Discord
application, set production secrets, invite or log in a live bot, restart
production services, or verify live Discord command availability.
