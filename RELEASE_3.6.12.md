# 3.6.12 — Inspect the deployed website OAuth configuration safely

The user still reports **Invalid OAuth2 redirect_uri** after 3.6.11. The supplied
callback is structurally correct, but the effective production application ID,
callback, deployed version and matching Discord Portal registration remain
unverified. Do not change the login/bot defaults again without that evidence.
This release adds diagnostics; it does **not** claim a successful live login.

## Changes

- Public `GET /auth/discord/config` returns only the package `version`, public
  `client_id`, public `redirect_uri`, setting `sources`, fixed `warnings` and
  `portal_registration: "not_checked"`. Its ID and callback come from the same
  constants/resolver as the real authorize/token flow, not request parameters.
- The route runs before database-readiness and session middleware. It needs no
  login, reads/writes no database or session, creates no OAuth state and sets no
  session cookie. Responses are `no-store`, `no-referrer`, `nosniff`, `noindex`.
  No Discord request or Portal lookup is performed.
- Nonnumeric IDs and callbacks containing credentials, query/fragment, controls
  or an unsupported raw path are redacted as `null` with fixed warnings. Raw
  dot-segment/backslash paths are checked before URL normalization can hide
  sensitive text. The diagnostic display allowlist is the standard
  `/auth/discord/callback` path, with an optional trailing slash. It does **not**
  rewrite or reject custom proxy callbacks in the actual authorization flow.
- `/login` links to **Check sign-in configuration**. The fictional local UI
  preview serves the same diagnostic handler, without production configuration
  or credentials, and browser tests exercise that link on desktop and mobile.
- Preserve the 3.6.11 website fallback `1545625902585487370`, explicit web ID
  override, Bot 1 default `1577035417419517972`, all ten bot slots, exact callback
  resolution, state expiry/replay defenses, token exchange and session rotation.
  Bot commands/configuration, saved data, panels/sender/profile/avatars,
  guild/owner authorization, compiler/runtime/protection and schema are unchanged.

## Production diagnosis

1. Deploy 3.6.12 to **all web/server replicas**, then open
   **https://kingmor.up.railway.app/auth/discord/config**. A 404 or an older version
   means the request is not reaching this deployment/route. If the web service
   cannot start, check deployment/startup status instead; diagnostics cannot run
   in a stopped app. `PUBLIC_BASE_URL` must be an origin, not the full callback.
2. Share only this public JSON, not a complete Discord authorization/callback URL.
   Compare `client_id` with the **Application ID** of the app edited in Discord
   Developer Portal. Register `redirect_uri` **exactly** in that app's
   **OAuth2 → Redirects** and save it. An empty warning list is not proof of Portal
   registration; `portal_registration` always remains `not_checked`.
3. Use `sources` to distinguish an explicit web-service setting from the built-in
   login default or request-origin fallback. A variable set only on a separate
   bot service, or a redirect registered only on another app, cannot configure
   the website's authorize request. The login client secret must belong to the
   same login application, but must never be pasted into chat or diagnostic URLs.
4. On the **web/server** service, the intended public values are:

   ```text
   PUBLIC_BASE_URL=https://kingmor.up.railway.app
   DISCORD_REDIRECT_URI=https://kingmor.up.railway.app/auth/discord/callback
   ```

   Set the intended unnumbered `DISCORD_CLIENT_ID` and matching client secret
   securely. Use plain values, without literal quotes or URL pre-encoding.
   Redeploy all web replicas after changes and start a new login from `/login`.

Do not rotate `API_SECRET`/session secrets, reset data or refresh slash commands
for this diagnostic-only change. Separate bots need no restart unless their own
configuration/deployment changes or they share the web service.

## Validation

- Original six requirement tests: **0/6 on 3.6.11 → 6/6 after implementation**.
  Two additional exact-value/non-mutation regressions bring the new diagnostic
  suite to **8 tests**; with the existing OAuth suite, **17 passed**.
- Focused OAuth, diagnostics, multi-bot, Team identity/workspace, admin and UI
  suites: **93 passed** (53 top-level tests).
- Frozen-code `npm test`: **740 passed, 0 failed** (578 top-level tests).
- Chromium: **80 page/viewport checks** at 1440/768/390/320 px, **22 interaction
  groups**, zero horizontal overflow or uncaught JavaScript errors. The new
  link/JSON check uses fictional data, not live Discord authorization.
- Repeated static builds preserve the three root HTML files exactly; syntax,
  whitespace and **18 frozen code/test/tool hashes** are checked after testing.

Tests use real handlers with inert/injected transports and storage. A real local
HTTP test verifies that diagnostics bypass unavailable DB/session middleware
while ordinary data routes still fail closed. No production variables, Portal
settings, Railway rollout or live login have been inspected or changed here.
Cloudflare build results cannot establish the Railway web service's version.
