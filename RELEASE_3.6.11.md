# 3.6.11 — Keep website OAuth independent of Bot 1's new application

A Bot 1 application-ID change also changed the fallback `client_id` of the
website's Discord authorization flow. A previously registered callback can then
be rejected if it exists only on the original login application. This is a
reproduced repository regression, not confirmation of the production variables
or the user's Discord Developer Portal settings.

## Fix

- Restore website OAuth's original fallback application `1545625902585487370`.
  Keep Bot 1's current runtime/catalog default `1577035417419517972` and all ten
  bot slots; do not undo its token/application setup or invite links.
- Explicit **web-service** `DISCORD_CLIENT_ID` still wins. A deployment that
  intentionally moved login to another application can retain that setting,
  its matching client secret and its registered callback. Never substitute a
  numbered bot ID, request parameter or chosen bot for the login identity.
- Trim surrounding whitespace from the website's configured client ID and
  explicit `DISCORD_REDIRECT_URI`, for both authorization and token exchange.
  Preserve the exact registered callback path/trailing slash and existing
  public-origin fallback; do not guess or rewrite a different application's
  registered URI. Secrets are not logged or copied into responses.
- Document unnumbered OAuth variables on the server service versus numbered
  bot configuration. A login client secret pairs with its login application;
  a separate bot token pairs with its own bot application, not necessarily the
  login application. Set `DISCORD_CLIENT_ID_1` explicitly on bot and web services
  when Bot 1 and login are separate; retain the legacy unnumbered bot fallback.
- No state/session, authorization, database schema, panel/footer, profile,
  palette/avatar, compiler/runtime or protection policy changes. Existing
  saved selections, including bot 10, and data remain intact.

## Configuration checklist

On the **web/server service**, set these through the secret manager:

```text
PUBLIC_BASE_URL=https://kingmor.up.railway.app
DISCORD_REDIRECT_URI=https://kingmor.up.railway.app/auth/discord/callback
DISCORD_CLIENT_ID=<website login application's ID>
DISCORD_CLIENT_SECRET=<client secret from that same login application>
```

In Discord Developer Portal, open **that exact login application's**
**OAuth2 → Redirects**, add
`https://kingmor.up.railway.app/auth/discord/callback`, and save. Setting a
variable only on a separate bot service, or registering the callback only on a
different bot application, cannot change the website's authorize request.
Scheme, host, path and trailing slash must match. Enter plain values without
literal quotes or URL pre-encoding.

Redeploy every web replica, then initiate a new login from `/login`. No bot
command refresh is needed solely for this OAuth fix; restart bots if their own
settings/deployment change, or if the services are combined. Do not change
`API_SECRET`, reset data, or share secrets or full OAuth URLs to debug this.
If still failing, compare only the public `client_id` and decoded `redirect_uri`
from the failing authorize URL with the intended application's saved settings.

## Validation

- Two requirement regressions fail on the PR #101 baseline and pass after the
  fix: stable website OAuth identity despite the Bot 1 change, and whitespace
  around configured client ID/callback values.
- Nine new OAuth tests cover explicit overrides, numbered-bot isolation,
  exact callback/public-origin behavior, authorization/token-exchange parity,
  one-use/expired/mismatched state, session rotation, saved bot-10 selection,
  sanitized transport failures and failed session acknowledgement.
- Focused OAuth/multi-bot/Team-identity/admin suites: **33 passed**.
- Final frozen-code `npm test`: **732 passed, 0 failed** (570 top-level tests).
- Chromium: **80 page/viewport checks** at 1440/768/390/320 px and 21 groups of
  desktop/mobile interactions; zero horizontal overflow or uncaught JavaScript
  errors. These check website regressions, not live Discord authorization.
- Repeated static builds remain identical to the PR #101 base, preserving its
  new Bot 1 invite links. Syntax/whitespace checks and all **17 frozen
  code/test/tool hashes** remain valid after the final test/browser runs.

Tests execute real auth handlers using fictional sessions, injected Discord
HTTP and PGlite, without live credentials or a production database.

## Limits

No production environment variables, Developer Portal settings or live Discord
login have been inspected or changed. Passing local tests or website builds
does not establish that a particular deployed `client_id` and registered
callback match. The callback URL supplied by the user is structurally valid;
its registration must be checked on the application actually used by login.
