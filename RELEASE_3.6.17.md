# 3.6.17 — Use the user-confirmed main application

The main bot is still the **unnumbered** bot, not optional bot 11. The user has
now identified its actual application as **1545625902585487370**.

## Established mismatch, not another secret-reset guess

The reported final login failure was `credentials`. The user confirmed that
they reset/replaced the secret and deployed the web service, then identified
the secret's application as **1545625902585487370**. A fresh public diagnostics
response still reported explicit web `DISCORD_CLIENT_ID=1577035417419517972`.
That is a concrete application-ID mismatch relative to the user's confirmation.
No secret value, real authorization code or session was requested or inspected.

The 3.6.16 default assumed the wrong main application. This release corrects
that default; it does **not** claim that replacing repository defaults can
rewrite an explicit live environment setting or verify the user's secret.

## Changes

- Shared `discord-primary.js` fallback is **1545625902585487370**, used by main
  `BOT_TOKEN` runtime, website OAuth, catalog and main/dashboard/footer invites.
  There is still only one main resolver; explicit unnumbered
  `DISCORD_CLIENT_ID` takes precedence for runner and website alike.
- Regenerate the three static public pages. Each changes only its single main
  footer invite's client ID; public content, layout and assets are unchanged.
- Main bot mismatch guidance now names **`DISCORD_CLIENT_ID`**, not the retired
  `DISCORD_CLIENT_ID_1`. Preserve the already-merged behavior that registers a
  bot's commands against the application authenticated by its actual token.
- Optional bots 2–11 keep their own configuration. There is no automatic move
  of the old default to bot 11 and no application guessed for an absent `_11`.
- Preserve existing unnumbered OAuth credentials/redirect settings, the recently
  merged legacy secret compatibility alias, session/state/security handlers,
  short visitor feedback, safe diagnostics, bot flags and all unrelated work.
  The secret-alias comment no longer suggests that retired `_1` bot IDs work.

## Required deployment correction

On the **web service**, set the existing variable:

```text
DISCORD_CLIENT_ID=1545625902585487370
```

Keep `DISCORD_CLIENT_SECRET` from **that same application**, and the existing
callback `https://kingmor.up.railway.app/auth/discord/callback` registered on that
application. Do not reset the secret again just for this ID correction. On
separate bot services, the unnumbered ID and `BOT_TOKEN` must refer to the same
confirmed main application. Optional numbered credentials remain separate.

Deploy/restart every affected replica, start a fresh login from `/login`, and
check that `/auth/discord/config` actually returns client ID
**1545625902585487370**, not just a new package version. This endpoint does not
verify secret pairing or Portal registration. An explicit live ID of
1577035417419517972 will continue to win until the deployment setting changes.
This agent has not changed any production variable or verified a real login.

No account/profile reset, schema change, secret rotation, Discord application
creation or panel migration is needed. Existing panels remain owned by their
posting application. Main internal slot `1`, independent bot-11 choices,
permissions, sender attribution, palette, avatars, Team/admin behavior,
compiler/runtime/platform/protection and the unresolved Windows/FPS report are
outside this small identity-default correction.

## Validation

- Fresh-base focused baseline: **59/59** pass before this correction. New
  confirmed-main requirements: **1 pass / 5 fail before → 6/6 pass after**.
  The already-passing case specifically reproduces a mismatched explicit ID's
  credential rejection and fixes it by changing only the ID, not the fake
  secret; this does not claim that production credentials were tested.
- Full suite **780/780**, focused suite **133/133**, all final exit codes 0.
  Includes OAuth/session/state persistence, independent numbered bots, main
  metadata/invites/registration guidance, Team/admin and unchanged UI behavior.
- Browser smoke **80 page/viewport + 12 login-error checks**, at
  1440/768/390/320px, 23 interaction groups; zero horizontal overflow or
  uncaught JavaScript errors, exit 0.
- Syntax/whitespace/static generation checks pass. **26 code/test/tool files**
  are frozen by SHA-256. The OAuth secret/callback/diagnostics region and actual
  OAuth/session handlers are byte-identical to base 944ff8a; each of the three
  generated public pages changes only one main invite application ID.

Local ignored evidence: `.ui-preview/confirmed-main3617/`. All providers,
accounts, codes, secrets and databases in tests are fictional/injected. No
production environment changes, actual login or all-replica rollout is claimed.
