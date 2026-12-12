# 3.6.16 — Unnumbered main bot; independent optional bot 11

Corrects the interpretation of 3.6.14: **the main bot is the one configured
without a number**, and website/default behavior follows that bot. `_11` is a
separate optional bot, not a replacement or higher-priority alias for main.

## One main identity

- Main runtime: **`BOT_TOKEN` + `DISCORD_CLIENT_ID`**, internal persisted ID
  `1`, runtime label `Bot-Main`. The internal ID does not mean `_1` variables.
- Website OAuth uses that **same** unnumbered `DISCORD_CLIENT_ID`, with the
  existing `DISCORD_CLIENT_SECRET` / `DISCORD_REDIRECT_URI`. No new login
  variable or credential type is introduced.
- `discord-primary.js` supplies the runner and website from one source. An
  explicit, trimmed unnumbered ID wins. If omitted, both use the existing main
  fallback **1577035417419517972**, also retaining the static primary invite.
  The previous website-only fallback is superseded by this shared-main policy;
  an explicitly configured live ID is not rewritten.
- Primary catalog/invites, dashboard/admin defaults, default heartbeat identity
  and membership follow main. Authorized Team lookups prefer **`BOT_TOKEN`**;
  only their existing optional directory-name fallback may use numbered 2–11
  tokens when main is absent. Membership never substitutes a numbered token.
- Optional main web metadata is unnumbered `BOT_NAME`, `BOT_TAG`, `BOT_AVATAR`,
  `BOT_INVITE`; default label **Kingmor**, not the optional bot's numbered tag.
  These do not change a Discord account's name, avatar or panel sender identity.

## Independent numbered bots

- Bot 11 uses only **`BOT_TOKEN_11` + `DISCORD_CLIENT_ID_11`** and its existing
  `BOT_11_NAME/TAG/AVATAR` / `BOT_INVITE_11` overrides. It does not borrow main's
  token/ID or silently become main when unnumbered credentials are missing.
  An absent numbered ID leaves the picker entry unconfigured.
- Main plus optional bots **2–11** are cataloged in that order (11 entries).
  Only token-configured clients start. Bots 2–10 keep their existing settings.
  Numbered `_1` variables stay retired; only those move to `_11`, not the
  unnumbered main variables. Team fallback explicitly excludes retired `_1`.
- A duplicate `_11` token/application is skipped rather than opening another
  connection for main/an earlier client. A duplicate main identity cannot be
  selected as an independent configured 11. Warnings contain no token values.

## Saved choices and rollout

Saved/session `1` remains main. Valid independent choices 2–11 stay intact. An
accidental primary-as-11 choice from 3.6.14–15 restores as main only if no
independent bot 11 exists (missing numbered ID, duplicate explicit main app, or
duplicate main token). There is no bulk account rewrite, schema/data/profile
reset or change to Discord panel ownership, bindings, permissions or messages.

Keep main's existing values in the **unnumbered** variables. On separate bot/web
services, the main ID must agree, the bot service needs main `BOT_TOKEN`, and
web uses it for membership/primary Team lookup. OAuth's existing secret must
belong to that same main application. Keep `_11` credentials separate if using
an additional application. Do not copy the main token into both runtime slots.

Deploy web replicas first; stop old primary-as-11 processes, then restart bots.
Verify main's matching-ID/data-ready/command-ready heartbeat under internal `1`;
a separate bot 11 reports `11`. Normal startup registers each client's own
commands. No API/session-secret rotation or account reset is needed.

## Preserved security and scope

The secret/callback resolver, safe public diagnostics and actual OAuth/session
handlers remain byte-identical to 3.6.15; they now read the shared main identity.
One-use state, expiry/future checks, session rotation, awaited final persistence,
failed-save discard, bounded provider requests and nonfatal guild scan stay.
The brief visitor error from 3.6.15 stays; operator setup walls do not return.

Sender attribution, personal profiles, palette, guild avatars, quotas, Team/admin
permissions, compiler/runtime/platform/protection and database schema are not
changed. No production secret, token or Portal setting was read or modified.
A shared public ID does not verify its secret, Portal registration or live login.

## Validation

- New primary-bot requirements: **0/6 before → 6/6 after**, covering independent
  credentials, coherent OAuth/catalog/footer/main metadata, membership/Team token
  priority, preserved choices and duplicate suppression, plus real-handler
  command registration/heartbeat persisted through fictional HTTP and PGlite.
- **764/764** full tests; **117/117** focused primary/numbered-bot, OAuth/state/
  session, Team/admin and UI tests. Every final command exited 0.
- Browser smoke: **80 page/viewport checks + 12 login-error checks**, at
  1440/768/390/320 px, with 23 interaction groups; zero horizontal overflow or
  uncaught JavaScript errors. Main is configured; optional 11 without its own ID
  is not selectable. The short retry feedback and safe diagnostics remain.
- Syntax/whitespace checks pass. Static landing generation leaves the three
  root HTML files byte-identical. Frozen hashes for 23 implementation/test/tool
  files and unchanged OAuth-handler/secret/callback regions were verified.

Evidence is local in ignored `.ui-preview/primary-bot3616/`, not a production
probe or public dump. No real Discord login, secret pairing, all-replica rollout,
real PostgreSQL concurrency, Discord panel migration or reported Windows/FPS
outcome is established by these tests.
