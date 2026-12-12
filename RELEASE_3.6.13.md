# 3.6.13 — Persist the authenticated session before leaving the OAuth callback

The user can now approve Discord OAuth, but reports returning to the website
unsigned-in and being asked to log in again. This release fixes a reproduced
callback persistence race and makes other callback failures visible. It does
not assume that every possible production login failure has the same cause.

## Reproduced failure

After consuming state, exchanging the code and rotating the session, the callback
assigned the user/guild snapshot/bot choice and immediately called `res.redirect`.
It relied on express-session's implicit `res.end()` save. That middleware can
flush the **302 headers and new cookie while its PostgreSQL write is pending**.
A browser following the Location immediately can reach another replica before
the new SID exists and be treated as anonymous.

A real local Express/express-session/PostgreSQLSessionStore test, backed by
PGlite and two independent web instances, holds the authenticated session write.
On 3.6.12 it observes the early redirect and the next instance reports
`loggedIn: false`. If the write fails, the old handler has already advertised
success. Previously `/login?error=1` and `/login?error=state` also rendered no
failure message, hiding token, account, state and storage failures.

## Fix

- Explicitly await `saveSession(req)` **after** regeneration and assigning all
  authenticated fields, **before** either `/select-bot` or `/dashboard` redirect.
  First logins, returning users, scan refreshes, admins and saved bot 10 retain
  their intended destinations/choices.
- If the new authenticated session fails to commit, destroy/discard it before
  returning to login. Do not let the implicit end hook retry an authenticated
  object or send a success location/new cookie after an explicit failure.
- Show fixed, accessible support messages on `/login`, including
  `LOGIN_CREDENTIALS`, `LOGIN_CODE`, `LOGIN_EXCHANGE`, `LOGIN_PROFILE`,
  `LOGIN_ACCOUNT`, `LOGIN_SESSION` and `LOGIN_STATE`; unknown errors show only
  `LOGIN_UNAVAILABLE`. Never echo arbitrary query/provider text, error codes,
  descriptions, full URLs, state, cookies, credentials or raw database details.
  Logs contain only our fixed failure category; login pages are no-store.
- Bound token and identity requests to 8 seconds and disable redirects for all
  three OAuth API calls. Reject malformed/missing tokens or account ID/username
  before authentication/account writes. A failed optional guild scan still does
  not block a valid login.

## Preserved

No application/default ID changes, callback rewriting, secret rotation, data
reset, schema change, bot restart requirement or command refresh. All ten bot
slots, saved choices, profiles, sender attribution, palette, guild avatars and
permissions remain intact. The compiler/runtime, platform addition, keys/HWIDs
and protection policies are unchanged. State remains random, browser-bound,
one-use and expiring; anonymous session IDs are replaced, not promoted. Keep
`HttpOnly`, `SameSite=Lax`, `secure: "auto"` and the existing proxy trust policy.

## Rollout and safe troubleshooting

Deploy 3.6.13 to **every web replica**, confirm `version` at
`https://kingmor.up.railway.app/auth/discord/config`, then start a **fresh** login
from `https://kingmor.up.railway.app/login`, not an old confirmation/callback URL.
Keep the same session-signing secret and database across web replicas. Separate
bots need no restart unless they share the web deployment or their settings change.

If it still fails, share only the displayed `LOGIN_…` support code and version.
`LOGIN_CREDENTIALS` requires the web service's login ID/client secret from the
same Discord application; successful consent does not validate that secret.
`LOGIN_SESSION`/`LOGIN_ACCOUNT` identify storage stages. `LOGIN_STATE` requires
cookies, a matching website/callback origin and consistent existing replica
secrets. Do not weaken state/cookie checks, rotate `API_SECRET` or reset data.

## Validation

- Seven original requirement regressions: **0/7 on 3.6.12**; all pass after the
  fix. An additional scan/admin/nonfatal-guild regression brings the new suite
  to **8 tests**. OAuth, diagnostics and session suites: **25 passed**.
- Focused auth/diagnostics/session, multi-bot, Team, admin and UI: **101 passed**.
- Full frozen-code `npm test`: **748 passed, 0 failed** (586 top-level tests).
- Real HTTP verifies secure proxy cookie flags, no early redirect headers,
  committed login on a second app instance, anonymous-SID invalidation, no
  credentials in persisted sessions, and fail-closed rejected session writes.
- Chromium: **80 normal page/viewport checks**, **6 additional login-error
  states** on desktop/mobile, **23 interaction groups**, zero overflow or
  uncaught JavaScript errors. Error notices retain a working fresh-login link.
- Repeated static builds preserve the three root HTML files exactly; syntax,
  whitespace and **19 frozen code/test/tool hashes** verify after testing.

All Discord transports/identities and storage are local/injected/fictional.
These regressions reproduce and fix the repository race; they do not inspect
Railway variables, Discord Portal secrets or establish a successful live login.
Cloudflare builds alone cannot verify the Railway web rollout.
