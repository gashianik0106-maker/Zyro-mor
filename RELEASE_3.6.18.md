# 3.6.18 — Private credential diagnosis; login is not claimed fixed

The user reports that a new login still returns `credentials`, confirms they
updated **unnumbered `DISCORD_CLIENT_SECRET`**, and explicitly chooses to
**keep Client Secret authentication**, not migrate to PKCE. The observed public
ID is now the confirmed main **1545625902585487370**; the remaining rejection
cannot be diagnosed from that public ID or guessed away with another reset.

## Operator-only checker

`tools/check-discord-login.js` reads the existing settings in the deployment
where it is run. It is **offline by default**, accepts no secret/token CLI
arguments, opens no database/session and changes no environment or account.
`npm run check:discord-login` is an offline convenience command.

Run inside the **same deployed web-service environment** as the failed login:

```sh
node tools/check-discord-login.js
node tools/check-discord-login.js --probe
```

Do not change the normal start command to run this. An unrelated local/bot
service environment cannot establish what the active web process received.

The explicit `--probe` opt-in makes **one** `client_credentials` request with
the existing `client_secret_post` credentials and **only `identify` scope**.
This may issue an access token; it stays in memory, is not printed/persisted/used
and is not automatically revoked. No user profile fetch, user sign-in,
configuration mutation, slash refresh, alternate app/secret, retry or automatic
startup/visitor-login probe is added.

Output is allowlisted JSON: public numeric app ID, setting-source names, format
booleans and fixed statuses. **No secret/token value, length, fingerprint/hash,
OAuth code/state/cookie, full OAuth URL, provider body or raw Axios error** is
printed. Invalid nonnumeric IDs are hidden. Only literal provider
`invalid_client` means a credential rejection; an HTML 401, unsupported scope/
grant, malformed success or network issue stays inconclusive.

- Exit **0**: offline configuration ready or probe accepted; read `probe.result`.
- Exit **2**: configuration missing/invalid, no provider request.
- Exit **3**: provider `invalid_client`.
- Exit **4**: inconclusive/diagnostic failure.
- Exit **64**: invalid arguments, never echoing those arguments.

`client_auth_accepted` proves only that grant's acceptance from that environment.
It is **not** a real user login, registered-callback check or all-replica proof.
The tool follows the callback's current unnumbered/legacy secret priority and
normalization, with parity tests against the actual handler. It never changes
or repairs either setting silently.

## Unchanged application

No server or bot authentication handler, protocol, state check, session commit,
identity/default, numbered bot, UI/error copy, data/schema, panel/profile,
compiler/runtime/platform/protection or existing application dependency changes.
No PKCE migration, secret reset, public diagnostic/probe endpoint or login bypass.
Existing application sources and three static public pages remain byte-identical
to the merged 3.6.17 tree, apart from the package version/convenience command.

The agent has **not run this against production** and has no live secret/runtime
access. Login remains unresolved pending actual runtime evidence; this release
must not be described as a verified login repair.

## Validation

- **20/20** checker/parity/privacy tests, including the unchanged callback's
  exact ID/secret priority, no network by default, no unrelated secret reads,
  one bounded explicit probe, token/error redaction and CLI process behavior.
- Full **800/800**, focused **153/153**, final exit codes 0. Every provider
  request in these tests is injected; no production credential probe occurred.
- Browser **80 page/viewport + 12 login-error checks**, four widths, 23
  interaction groups, zero horizontal overflow or uncaught JavaScript errors.
- Syntax/whitespace checks pass. Frozen **28 code/test/tool** hashes and
  **28 unchanged application/static** hashes verify that existing auth/bot/UI
  sources and all three public HTML pages were not modified.

Evidence is local in ignored `.ui-preview/login-check3618/`, never a public
credential report. A real operator must still run the command in the failing
web deployment before the credential rejection's cause can be established.
