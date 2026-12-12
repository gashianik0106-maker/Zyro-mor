# 3.6.15 — Restore simple visitor login feedback

Removes the operator setup wall added to the visitor login page in 3.6.13.
This is a presentation correction, **not a claim that rejected production
credentials have been repaired**.

## Visitor experience

- No environment-variable instructions, replica/database advice, `LOGIN_*`
  support labels or **Check sign-in configuration** link in visitor login.
- An unsuccessful attempt still honestly reports **Sign-in didn't finish.
  Please try again.**, with an accessible alert and the existing Discord retry
  link. A normal login page has no error alert. Unknown input is never reflected.
- Operators retain the existing safe `/auth/discord/config` endpoint and fixed
  callback log categories. Diagnostics remain independent of database/session
  middleware and expose no secret, token, OAuth state/code or cookie.

## Authentication is deliberately unchanged

The website still uses its existing unnumbered ID/secret/callback configuration.
Those settings were already used by the pre-change implementation; this release
adds no new login variable or requirement. It does not guess another app ID,
try a bot token as an OAuth secret, probe alternate applications, bypass a
rejected exchange, reset accounts or rotate credentials.

The OAuth configuration/diagnostics block, authorization/token/profile handlers,
state validation and session persistence code are **byte-identical to 3.6.14**.
This preserves one-use/timing-safe state, expiry/future checks, request bounds,
nonfatal guild scanning, session rotation, the awaited final authenticated save
and fail-closed discard. Existing credentials still complete the mocked login
without numbered bot credentials; rejected credentials still cannot authenticate.

The complete bot runtime is unchanged. Bot 11, bots 2–10, saved-choice restoration,
bindings, panels/profiles/avatars, database schema, compiler/runtime and protection
policies remain intact. No production setting or Discord Portal entry is changed.

## What was checked on the live site

Before this change the public diagnostics endpoint reported version **3.6.14**,
login app **1577035417419517972** from explicit unnumbered `DISCORD_CLIENT_ID`,
and the explicit callback
`https://kingmor.up.railway.app/auth/discord/callback`, with no format warnings.
Thus changing the bot number or built-in login fallback cannot override that
running explicit login ID. This response does **not** verify the client secret,
Portal registration or a successful login. Production rejection cause remains
unconfirmed; removing technical visitor copy is not a credential fix.

## Verification

- Three targeted regressions: **1/3 before → 3/3 after**. The prepatch passing
  case confirms the existing unnumbered configuration already supports login;
  the two failures reproduce the unwanted visitor copy. Rejected exchanges
  remain unauthenticated and make only one request against the configured app.
- Full frozen-code `npm test`: **758 passed, 0 failed** (596 top-level), exit 0.
- Focused login/OAuth/session/diagnostics/bot/Team/admin/UI suites: **111 passed**,
  exit 0, including the real local HTTP/PGlite session-persistence regressions.
- Chromium: **80 normal page/viewport checks + 12 login-error states** across
  1440, 768, 390 and 320 pixels; **23 interaction groups**, no overflow or
  uncaught JavaScript errors. All error states show only the short retry copy;
  operator diagnostics still work directly but are not linked in visitor UI.
- Syntax/whitespace checks, **21 frozen code/test/tool hashes**, unchanged
  auth/bot-block hashes and repeated identical three-file static builds pass.

Deploy the web release for the simpler feedback. No variable rename, data reset,
bot restart or slash refresh is required solely for this UI correction (a combined
service redeploy may restart both processes). Local simulated Discord/PGlite and
Cloudflare builds do not establish live Discord sign-in success.
