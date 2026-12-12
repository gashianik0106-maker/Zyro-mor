# Loader security

## Authenticated OBF and Backup navigation hardening (3.6.25)

- New `/api/obf` downloads are **online loaders**, not self-contained offline
  payloads. The server selects a 256-bit random artifact handle and compiles a
  gate bound to that identity, ignoring caller-provided IDs/gates. Compiled
  payloads are KM2-encrypted in `obf_artifacts`, separate from Dashboard scripts
  and legacy history. The artifact and one total-usage charge commit in the
  same locked SQL transaction; no download is returned on failure.
- Delivery reuses the signed challenge/parts and live runtime-lease protocol.
  Committed artifact, revision, revocation and Maintenance state are checked
  across replicas. A missing build or unavailable policy cannot authorize new
  execution. Running ordinary loaders stop on the existing monitor's next
  refusal; its bounded transient-outage policy is unchanged. There is no new
  per-frame check, extra renewal loop or client copy of a server signing secret.
- **This is capability authorization, not individual customer licensing:**
  anyone possessing the random loader URL can request execution while enabled.
  Use Dashboard Protect keys/HWID policies for customer-level restrictions.
  Nonces and signed grants authenticate server delivery; they do not turn a
  client-supplied device ID into hardware attestation. A modified executor can
  observe/alter delivered code. Auth is not a deobfuscation-proof guarantee and
  cannot recall bytes already obtained by an authorized recipient.
- Build history and revocation are owner/session scoped. Revocation additionally
  requires same-origin JSON and `X-Kingmor-Workspace: 1`. The new artifact table
  is authoritative, never a local history cache. Existing offline downloads
  stay offline and must be regenerated; historical legacy sessions retain
  their prior protocol. No old entitlement, quota, script or source is reset.
- Active stored Ultra (including the human `Ultra Premium` aliases) stays
  Ultra even for admins; genuine Super stays Super. An admin without an active
  paid row retains the default Super tier. Authorization roles are not plan
  labels. Resolution is read-only; there is no bulk account migration.
- Vault-only SQL transactions no longer stringify/copy global scripts, keys
  and bot configuration or occupy the shared-store write queue. Existing SQL
  ownership/vault locks still protect transfer, PIN changes and source reads;
  shared-store mutations snapshot only the stores they actually change.
- The advertised 2 MiB vault-file limit now has its own bounded JSON parser,
  accounting for escaping without raising the generic 1 MiB API limit. One
  backup upload is admitted per process; concurrent uploads get retryable 429,
  and abort/finish releases admission. This fixes a separately reproduced 413
  for a valid 2 MiB file, not the reported navigation 500.
- The browser aborts vault requests on lock/page exit (including body reads),
  revokes object URLs, clears selected source/PIN/ticket references and ignores
  stale responses. Browser-history restoration relocks before rechecking setup.
  Nothing secret is stored in local/session storage. A cancelled client request
  does not guarantee rollback of already-admitted server work.
- Session read failures return a safe non-cached retryable **503**, without
  clearing the cookie or treating a storage outage as an anonymous account.
  Unexpected render errors retain **500** for operator observability but show
  safe recovery, not provider details. This error boundary logs a fixed route
  class and source location only, never bodies, source, cookies or raw errors.
  **The reported production Backup→navigation 500 has not been reproduced or
  causally diagnosed.** These fixes and passing local navigation tests are not
  proof that its original cause is removed.
- A synthetic real-wrapper benchmark removes 879,013 serialized snapshot bytes
  per private vault transaction in a 1,000-script/5,000-key fixture. This is not
  a measurement of total allocation, GC pauses, Roblox FPS or a Lua GC repair.
  Compiler/runtime/guard policy 25 are unchanged; no production GC controls are
  added. See [RELEASE_3.6.25.md](RELEASE_3.6.25.md) for tests and rollout.

## Restored Admin Maintenance (3.6.24)

- **Admin → Maintenance** (`/admin/maintenance`) is restored in the shared Admin
  tabs and Overview shortcut. GET/POST `/api/admin/settings` require a real admin
  session. Saves additionally require same-origin JSON and `X-Kingmor-Admin: 1`;
  a bot secret, requester ID, delegated role or body field cannot grant authority.
- Settings reads come from committed PostgreSQL on every replica. A save locks
  the settings row, checks the loaded content revision, merges only maintenance
  fields and acknowledges only after COMMIT. Stale tabs get 409; persistence or
  status errors are not silently treated as OFF. The editor retains unconfirmed
  drafts, displays the last confirmed state and warns before activation.
- The earlier release deliberately ignored `maintenance: true`. Restoring the
  feature must not accidentally reactivate those abandoned flags. Only an
  explicit save using the restored control adds `maintenanceControlVersion: 1`;
  legacy true values without this marker stay effectively OFF. Reads never
  silently migrate or enable them. No production setting is changed on deploy.
- Active maintenance gives normal dynamic website requests HTTP 503 with
  `no-store` and `Retry-After`. The public message is escaped HTML/plain text;
  status exposes only the effective boolean and public message. Off-mode status
  does not publish the saved draft. Auth/sign-out, legal pages, health/readiness,
  known static assets and actual admin sessions remain reachable. Merely adding
  a `.js`/`.css` suffix does not bypass the gate. The off-mode public page redirects
  home; only a real admin can request its non-activating saved-page preview.
- Loader/HWID/runtime protocols retain HTTP 200 with an explicit denial, so
  HttpGet executes the safe refusal instead of throwing an opaque HTTP error.
  Paid and Free Mode, cached grants/parts and running Dashboard sessions all
  consult committed maintenance; running sessions stop at the next lease check,
  not instantaneously. Redemption locks the settings row through key-claim
  commit; maintenance cannot consume an unclaimed key. Existing key/HWID,
  blacklist, revocation, quota, source and access-revision controls are retained.
- Bot access commands, relevant selections, Mobile View, keydrop, linking,
  redemption and cookie rewards check fresh status after acknowledgement.
  Modal openers still respond immediately without HTTP/defer. A failed or
  malformed status check pauses access actions with a generic safe notice rather
  than claiming OFF. Notices escape Markdown and disable mentions. Diagnostics
  such as `/panelcheck` remain available. No Discord deadline is spent waiting
  for the maintenance API before an initial response.
- Maintenance is an access pause, **not a database freeze or data deletion**.
  Authenticated bot reads, pending internal store flushes and guild heartbeats
  continue so bots can hydrate, preserve queued work and recover. These machine
  credentials remain trusted and must stay private; the mode is not a security
  boundary against a compromised internal bot. Normal internal mutation APIs do
  not get a blanket secret bypass. Already-admitted in-flight work may finish.
- A separately hosted static landing page, offline standalone OBF files,
  pre-lease clients and bytes already delivered cannot acquire remote revocation
  retroactively. Upgrade all server replicas, then full bots, before activating;
  old server versions do not enforce the restored flag. No account/panel reset,
  secret rotation, manual quota patch or automatic changelog publication is needed.
- Tests cover signed-session real HTTP middleware, SQL and browser failure
  handling, active synthetic Luau sessions, and independent PostgreSQL replica
  writer/claim races. Local passing tests do not prove a production activation,
  Discord interaction or real Roblox/device result.

## Studio, permanent transfer, private source vault and key drops (3.6.23)

- **Ownership without manual binding:** the bot lists the invoking Discord
  account's genuinely unassigned uploads directly from committed ownership.
  Selecting an owned upload for panel setup establishes its first guild
  association transactionally. Existing explicit or owner-matched legacy
  associations do not move. Conflicting/malformed old associations do not become
  unassigned. A guild owner/admin, bot staff member or panel viewer cannot claim
  another account's source. Delegates remain restricted to their owner's
  committed current-guild scripts. The older manual-bind requirements in the
  historical 3.6.2/3.6.4 sections below are superseded, not a prerequisite.
- **Transfer:** an authenticated same-origin JSON request names a unique,
  case-insensitive, already-registered login username. The server stores only
  the digest of a random actor-bound intent with a 15-minute life. PostgreSQL
  enforces the five-second warning interval, current source metadata revision,
  ownership, recipient identity and current quota again at confirmation. The
  scripts row is locked before configuration/keys. Success is published only
  after COMMIT; rollback cannot move ownership or invalidate local caches.
  Transfer clears Team/project membership, guild association, panels, buyer
  roles, private webhooks and Free Mode; its access revision changes. Customer
  keys survive and version ownership moves. Existing personal vault copies stay
  with the person who saved them. No transfer recalls bytes already disclosed.
- **Former-owner reads and writes:** source/CSV/customer-key reads hold a shared
  committed scripts lock. Owner key mutations acquire that authority again
  before the keys lock; stale replicas cannot restore former ownership or omit
  a committed script using a full snapshot. Rename/toggle use committed owner
  locks too. Internal secrets remain trusted process credentials, never browser
  or delegated-user credentials. Real PostgreSQL tests cover independent
  replicas, last-slot transfers, failed COMMIT and create/reset/revoke races.
- **Backup vault:** setup and unlock require a 6–12 digit PIN. Asynchronous
  scrypt (N=16,384, r=8, p=1), a per-vault salt and server-side pepper wrap a random
  256-bit master key; source copies use context-bound AES-256-GCM. At most four
  derivations run per process. Five failed unlocks persist a 15-minute lockout
  across replicas. Ten-minute encrypted, account/revision-bound tickets live
  only in page memory, never localStorage, sessionStorage or cookies. Entering
  the tab starts locked; leaving clears the ticket. Changing PIN preserves
  backups and invalidates old tickets. Reset needs the current PIN and typed
  `DELETE ALL BACKUPS`, deletes only that vault, and is not account recovery.
  Forgotten PIN help points to the Kingmor owner in the official Discord;
  there is no PIN-reveal or unauthenticated recovery endpoint.
- Vault copies are manually saved, at most 2 MiB each and listed 50 at
  a time. Owned-script saving uses the authenticated stored **original**, never
  silently substitutes an obfuscated output. Legacy scripts without originals
  need a user-uploaded file. Filenames are sanitized on download. This is not
  zero-knowledge/end-to-end encryption: the server processes the PIN and source,
  and application compromise, a stolen live ticket/session or both application
  secrets and database access changes the threat model. Keep independent safe
  copies and protect deployment secrets; no secret rotation is part of rollout.
- **Key drops:** actual script owner plus a live same-guild panel, not a staff
  delegate, is required. A committed 90-second per-channel reservation spans
  replicas. The bot sends 1–10 as separate public messages, creates one 160-bit
  random key only after the countdown, and marks publication **before** the final
  send. Completion/redeem retries are idempotent. Definite pre-publication
  failures may cancel only their own unannounced key; an uncertain Discord send
  or an already redeemed key must not be revoked by cleanup. The ordinary
  single-winner redeem, expiry, blacklist, HWID and revocation rules still apply.
- **Mobile View** acknowledges before HTTP and rechecks the panel, current key
  and access policy. It returns the same loader as private plain text with no
  Markdown fences; pressing an old button never grants new access.
- Themes and locale preferences are account-scoped display data, separate from
  Discord embed colors. Translation dictionaries are local; private source,
  names and keys are not sent to a translation service. Dynamic content remains
  escaped/text-only. Self-hosted multilingual fonts avoid installed-font aliases
  and missing interface glyphs; see `fonts/README.md`.
- **Policy 25** rebuilds saved Kingmor policy-24 payloads to fix a demonstrated
  high-register native-admission performance cliff. The verified lowerer still
  budgets locals/operands/call scratch, and all KMR2 diversification, constant
  encryption, verified register fallback, auth/HWID/revocation and compiler
  resource limits stay in place. There is no original-source fallback or
  universal Roblox FPS claim. Maintenance was disabled in 3.6.23; the restored
  3.6.24 control and its explicit opt-in rule are documented above. OAuth stays
  Client Secret (`keep_secret`), not PKCE; no live login fix or
  Railway/Discord deployment verification is claimed by local tests.

## Production configuration

- Set `PUBLIC_BASE_URL` to the official HTTPS origin, `https://kingmor.up.railway.app` for the Railway deployment, so the loader does not follow the request `Host`. Without it the origin still follows the host/proxy for compatibility.
- Use a random, strong `API_SECRET` that is identical on every replica. Do not change it without a migration: the same secret is required to open stored sources.
- Use a random, strong `SESSION_SECRET` that is identical on every replica. When it is not set, the session secret is derived from `API_SECRET`; changing it can sign out existing login sessions.
- The PostgreSQL role needs `CREATE`/`ALTER` rights for the application tables and indexes at startup, including `delivery_revoked_keys`, `script_versions`, `workspace_projects`, `workspace_project_scripts`, `developer_tokens`, `workspace_metrics`, `workspace_audit`, `admin_source_versions`, `platform_addon_versions`, `workspace_preferences`,
  `script_transfer_intents`, `source_vaults`, `source_vault_backups` and
  `keydrop_operations`. `delivery_revoked_keys` stores references to revoked keys, not raw keys. Schema migrations run automatically and do not delete data.
- Enable HTTPS and redact query strings and sensitive bodies in proxy/APM logs, including OAuth callbacks, the loader, the HWID endpoint and guard reports. The new loader uses an HMAC proof over a challenge and the HWID instead of sending a raw key; POST is preferred, but the GET fallback still carries the HWID, challenge and proof. Older loaders or old URLs with `?key=` can still expose a key. Tokens and proofs are short-lived bearer values and must not be logged.
- Make sure the reverse proxy is trusted, and that it strips or overrides forwarded headers coming from clients. The new bot sends explicit key changes (add/revoke/reset) instead of overwriting the whole list; the server merges them against locked PostgreSQL rows. Old key snapshots that drop keys or attempt a reset are rejected with 409. Revoked keys cannot be added back; issue a new key instead. Legacy panel configuration and blacklist sync endpoints still use snapshots, so concurrent writes from an old writer can overwrite newer ones; use a single writer or coordinate those changes.
- Delta rollout: the new server must be available on every replica before the new bot starts sending changes. Stop or upgrade old bots right after the new server is ready: some old bot operations are rejected with 409, and mixing old server replicas with the new bot is unsupported. Update and test every bot process with the correct `API_BASE` and `API_SECRET`. Redeem checks the stored blacklist and locks the key in PostgreSQL; 3.6.24 also locks and enforces explicitly enabled maintenance (see above). Get Script, Get Role, key statistics and self-service reset read or change committed data, but some other bot commands still use a periodic cache.

## Admin-published website changelog (3.6.20)

- Public `/changelog` and `GET /api/changelog` expose only bounded public release
  text, title, label, revision ID and publication time. No author IDs, source,
  credentials or another account's seen record are returned. `?latest=1` keeps
  popup polling to one entry, not the whole archive. Reads are committed and
  `no-store`; static landing pages use an anonymous, credential-omitting request
  to the official web origin. Only this public feed permits wildcard read CORS;
  credentialed CORS and mutation preflights are not enabled.
- Admin → Changelog (`/admin/changelog`) uses an actual admin session, the
  existing same-origin JSON/custom-admin-header mutation checks, and a loaded
  revision. An internal bot secret/delegated role is not publishing authority.
  Each explicit **Publish update** appends one new immutable revision; typing
  or previewing never publishes. A row-locked compare-and-swap rejects stale
  editors and duplicate retry submissions. Commit failures roll back and keep
  the browser draft; explicit reload asks before discarding unsaved edits.
- Messages are **public plain text**, not HTML, Markdown, script or Lua. All
  server rendering is escaped and browser text uses `textContent`. Title is
  limited to 80 characters, version/label to 32, message to 6,000 characters /
  12 KB UTF-8, history to 50. The fixed original SVG emoji cannot be replaced
  with arbitrary SVG/URLs by a message. Do not publish secrets or customer data.
- Only targeted `app_store` keys `site_changelog` and
  `site_changelog_seen:<account>` are written. These are not part of the bot
  snapshot allowlist. There is no new schema/table or bulk account migration.
  The stable initial 2 December 2026 entry is a fallback only when no state
  exists; deployment or reload cannot overwrite an admin's saved history.
- Signed-in display claims are one-use per account/revision. A shared state-row
  lock plus conditional seen upsert prevents a stale tab from marking a new
  release read or regressing a newer marker. The claim is committed immediately
  before display; a crash/navigation after that commit can suppress the card,
  but the message remains in history. PGlite/synthetic browser tests do not
  establish real PostgreSQL replica concurrency or every browser's behavior.
- Guests use first-party local storage, falling back to session/in-memory
  storage; Web Locks coordinate supported browsers' tabs. Clearing/denying
  browser storage, private browsing, another origin/browser or unsupported
  coordination can show the guest message again. Account deduplication survives
  local storage being blocked. Normal guest-to-login handoff on one origin
  avoids repeating a message, without hiding it from a different account.
- The card has no fullscreen overlay, focus trap/autofocus or scroll lock and
  supports Close, Got it and Escape. Login/onboarding and Admin do not show it;
  active source modals defer it. Visible tabs check at most every 30 seconds
  (focus may refresh after a two-second throttle), with 8-second HTTP bounds.
  Optional-feed/claim failure stays quiet and never blocks the main application.
  Privacy copy discloses the read-status preference and browser storage.
- No OAuth/Client Secret protocol, three-bot support, source/panel/profile,
  encrypted backup, Platform Script or compiler/runtime/protection changes.
  The earlier production login rejection is not claimed repaired by this UI.

## Website Discord login and redirect configuration (3.6.11–3.6.19)

- The **unnumbered main bot** and website login use the same
  `DISCORD_CLIENT_ID`. The main bot authenticates with `BOT_TOKEN`; website
  OAuth uses `DISCORD_CLIENT_SECRET` and `DISCORD_REDIRECT_URI` from the
  **web/server service**. These are existing settings, not new variables.
  The main token and OAuth secret must both belong to that main application.
  Only optional bots 2 and 3 use their own numbered ID/token pairs and never override
  the main identity. Put the main ID on both bot and web services when separate;
  configure credentials securely in the appropriate service, never in chat.
- On the Railway web service, use the public origin and full callback:

  ```text
  PUBLIC_BASE_URL=https://kingmor.up.railway.app
  DISCORD_REDIRECT_URI=https://kingmor.up.railway.app/auth/discord/callback
  DISCORD_CLIENT_ID=1545625902585487370
  DISCORD_CLIENT_SECRET=<the same login application's client secret>
  ```

  In Discord Developer Portal, open the application whose **Application ID
  equals the website's `DISCORD_CLIENT_ID`**, then add the exact callback under
  **OAuth2 → Redirects** and save it. Registering the URL on a different bot's
  application does not authorize it for this login app. Match the scheme, host,
  path and trailing slash exactly; enter the value without literal quotes or
  pre-encoding. Only surrounding whitespace in client ID/redirect settings is
  trimmed. No extra callback path or trailing slash is silently added to an
  explicit redirect. If omitted, the callback is derived from `PUBLIC_BASE_URL`
  (otherwise the trusted request protocol/host for compatibility).
- `discord-primary.js` is the shared source of the main bot's and OAuth
  application's ID. Since 3.6.17 its default is the **user-confirmed main
  application `1545625902585487370`**, correcting the mistaken 3.6.16 default
  `1577035417419517972`. Explicit unnumbered `DISCORD_CLIENT_ID` still wins
  in both runner and website; this is not a website-only fallback. Neither
  retired `_1` nor `_4`–`_11` settings override the main ID/token. Only bots
  2 and 3 remain supported in 3.6.19, with their existing numbered settings;
  no app is inferred from a secret or tried as an OAuth fallback.
- For the reported `credentials` failure the user confirmed resetting a secret
  for app **1545625902585487370**, while a fresh public diagnostic still read
  explicit **1577035417419517972** from web `DISCORD_CLIENT_ID`. Those IDs do
  not match; a new secret cannot retarget the ID sent to Discord. Set the
  existing unnumbered web ID to **1545625902585487370**, keep that application's
  OAuth secret, and deploy. The bot service must use the same main ID and its
  matching `BOT_TOKEN`. A code/default update alone **cannot override the stale
  explicit production ID**. No further secret reset is requested.
- The already-supported legacy OAuth secret alias is kept for compatibility;
  the unnumbered secret has priority. This does not revive retired `_1` bot
  ID/token variables or make optional `_11` credentials website credentials.
  Public diagnostics cannot verify a secret's value/application pairing.
- After changing settings, redeploy/restart every web replica and start a fresh
  login from `/login`, not an old Discord authorization URL. Do not rotate
  `API_SECRET`, clear profiles or reset the database to diagnose a redirect
  mismatch. For the 3.6.16 primary-identity correction, deploy all web replicas
  first and restart the bot processes with the unnumbered main settings; stop
  old slot-11-as-primary processes. Normal startup re-registers each bot's own
  commands. No extra slash refresh is needed merely to diagnose website OAuth.
- If Discord still reports **Invalid OAuth2 redirect_uri**, open
  `https://kingmor.up.railway.app/auth/discord/config` directly as an operator.
  Since 3.6.15 it is not linked from visitor login. The endpoint still returns
  the running package `version`, effective public `client_id`, decoded `redirect_uri`,
  `sources` and fixed `warnings`. It uses the same ID/callback resolver as the
  authorize request, not supplied query parameters or numbered bot settings.
  It runs before database/session middleware, issues no session cookie, does
  not contact Discord, and is `no-store`, `no-referrer` and `noindex`.
- Compare the returned `client_id` with the **Application ID** in Discord Portal,
  and the exact `redirect_uri` with that application's saved Redirects. A
  `built-in default` ID source means no nonblank unnumbered web ID was read;
  `request origin` means no explicit callback/public origin was set. A 404 or
  old `version` means the new deployment is not serving that request; check
  every web replica. If the app does not start, diagnostics cannot run; check
  the deployment/startup status (in particular, `PUBLIC_BASE_URL` must be an
  origin, not the full callback). None of this verifies Portal registration:
  `portal_registration` always says `not_checked`, even with no warnings.
- Diagnostics redact nonnumeric IDs and callback values with credentials,
  query/fragment, control characters or a nonstandard raw path as `null` plus
  fixed warnings, rather than echo a possibly pasted secret. Only the standard
  `/auth/discord/callback` path (optionally with a trailing slash) is displayed;
  this support allowlist does **not** alter the actual OAuth configuration or
  reject a custom proxy callback in the authorization flow. Safe public callback
  spelling/case/trailing slash is preserved, not silently corrected.
- Share only those public diagnostic fields, never a full authorize/callback
  URL, `state`, authorization code, client secret, bot token or session cookie.
  If investigating a failing authorize request directly, extract only its
  public `client_id` and decoded `redirect_uri`. The repository cannot inspect
  the production environment or Discord Portal; an exact live configuration
  mismatch or successful live login is not established by local tests.
- OAuth still uses a saved, one-use, expiring state; authorization and token
  exchange use the same configured ID/redirect. Session rotation, guild-list
  filtering, saved bot choices and sanitized transport failures remain intact.
- Since 3.6.13 the callback explicitly **awaits saving the regenerated,
  authenticated session before sending any success redirect headers**.
  express-session's implicit `res.end()` save can otherwise flush a 302/cookie
  before PostgreSQL commits, letting the next request/replica see an unknown SID
  and return to login. A failed explicit commit destroys/discards that new
  session so the implicit hook cannot retry saving authenticated data or publish
  a success cookie. The anonymous SID is still replaced, never promoted.
- Since 3.6.15 `/login` gives visitors only the brief, accessible retry message
  **Sign-in didn't finish. Please try again.** It does not render operator setup
  instructions, variable names, support codes or the configuration link. A real
  failure is still reported rather than suppressed, and arbitrary query/provider
  text is never reflected. This presentation change does not fix, accept or
  conceal rejected credentials; no new login variables are required.
- Operators retain the fixed callback log categories: `credentials` for a 401 /
  `invalid_client` exchange, `code` for `invalid_grant`, `exchange` / `profile`
  for exchange/identity failures, and `account` / `session` for persistence
  failures. Consent succeeding does **not** verify the token-exchange secret.
  Use existing web-service settings and safe diagnostics; never expose raw
  provider errors or credentials while investigating. IDs, secrets, redirects,
  bot configuration and authentication rules are unchanged by 3.6.15.
- State validation still fails closed: allow browser cookies, initiate login on
  the callback's website origin, and keep the same `SESSION_SECRET` (or original
  `API_SECRET`-derived fallback) and database on every web replica. Do not bypass
  state checks or weaken `HttpOnly`, `SameSite=Lax`, `secure: "auto"` or trusted
  proxy handling to hide a loop. Share only a fixed log category and running
  version, never cookies, state, full callback URLs, tokens or secrets. Do not rotate
  secrets or reset stored accounts/data to apply this fix.
- Token, identity and optional guild requests use an 8-second timeout and do not
  follow redirects. A missing/malformed access token or Discord ID/username is
  rejected before authentication/account writes. A guild-list failure is still
  nonfatal. The 3.6.15 visitor feedback and 3.6.13 authenticated-session commit
  fix are preserved in 3.6.17. Deploy the current release to every web replica,
  confirm the public diagnostic `version` and initiate a fresh login. These
  web protections alone need no bot/slash refresh; the 3.6.16 main-identity
  correction does require the coordinated bot rollout documented below.
  Local HTTP/PGlite regressions do not establish a live Railway or Discord
  login outcome.

## Exactly three bots: unnumbered main, 2 and 3 (3.6.19)

- **The main bot has no environment suffix.** `BOT_TOKEN` and
  `DISCORD_CLIENT_ID` configure it; website OAuth, the main catalog/invite,
  membership verification and primary Team lookup follow that application.
  `DISCORD_CLIENT_SECRET` is its existing website OAuth secret, not a bot token.
  The main runtime label is `Bot-Main`; persisted slot `1` is an internal ID,
  not a requirement to define `BOT_TOKEN_1` / `DISCORD_CLIENT_ID_1`.
- The only optional clients are **bot 2 and bot 3**, using `BOT_TOKEN_2` /
  `DISCORD_CLIENT_ID_2` and `BOT_TOKEN_3` / `DISCORD_CLIENT_ID_3`. The runner,
  invite picker, selection API, user scans and admin bot presence only support
  IDs `1`, `2`, `3`. Retired `_1` and `_4`–`_11` bot credentials cannot start
  clients, add invite rows, accept selections/heartbeats or provide a Team-name
  credential fallback, even if old environment variables are still present.
- Since 3.6.21, displayed names/tags/avatars come only from the matching
  bot's Discord user heartbeat, including its own per-server nickname/avatar
  when a server is selected. Manual `BOT_NAME/TAG/AVATAR` and numbered metadata
  are ignored; they cannot fabricate or override an identity. Unknown profiles
  use a neutral pending state, not a made-up name or branded avatar. `Main bot`,
  `Bot 2`, `Bot 3` are slot labels only. `BOT_INVITE`, `BOT_INVITE_2/3` remain
  supported. Bot 3 has no guessed application ID: without its own
  `DISCORD_CLIENT_ID_3` the row remains **Not configured** and cannot be selected.
- Main `BOT_TOKEN` takes priority for membership/Team operations. Membership
  does not substitute another bot when that token is absent. Authorized Team
  name lookups may fall back only to bot 2, then bot 3; retired tokens are never
  used. Website OAuth stays on its existing unnumbered Client Secret settings.
- Saved/session choices `1`, `2`, `3` remain valid. A retired or unknown saved
  choice is ignored at login; stale session selections are removed at read time
  and normal visitors return to **Choose your bot**. Admins retain the main
  default. There is no promotion of old slot 11 into main and no bulk rewriting
  of account preferences. Explicit selection of a supported bot saves normally.
- Historical retired-bot statistics are retained in storage, not treated as
  active presence or shown as bots. The next supported heartbeat rebuilds the
  aggregate guild list from only the three supported entries. Accounts,
  script ownership/bindings, panels, profiles and encrypted backups are not
  deleted, reassigned or reset.
- Deploy web replicas first, stop/upgrade all old bot processes, then restart
  the current runner. Remove retired bot variables from deployment settings
  when convenient; this release ignores them even before that cleanup. Run
  only one active connection per supported token. No schema migration or
  `API_SECRET` / session-secret rotation is needed. This code change does not
  delete Discord Developer Portal applications or kick bots from servers.
  Existing Discord panels remain owned by the application that posted them;
  website selection does not migrate panel messages or permissions.

## Private operator login check (3.6.18)

The user confirmed a new attempt still ends with `credentials` after updating
unnumbered `DISCORD_CLIENT_SECRET`, and chose to **keep Client Secret**, not
migrate to PKCE. The public app ID now matches the confirmed main; that does not
prove the running secret or a user login works. Do not guess another fix or ask
for another reset based only on that public response.

Run this **inside the same deployed web-service environment** as the failed
login, not an unrelated local checkout/bot service. Do not change the app's start
command just to run a diagnostic, and never paste secret values as arguments.

```sh
# Offline format/source checks only; no Discord or database request.
node tools/check-discord-login.js

# Explicit opt-in: one provider credential check, not a user login.
node tools/check-discord-login.js --probe
```

- Default output is allowlisted JSON: public numeric ID, variable-source names,
  booleans for blank/placeholder/quotes/whitespace/oversize/alias presence, and
  fixed probe results. It includes no secret/token value, length, hash,
  fingerprint, cookie, authorization code/state, full OAuth URL, raw provider
  body or Axios error. Invalid nonnumeric IDs are redacted. The environment is
  not modified and no database/session is opened.
- `--probe` makes **one** bounded `client_credentials` / `client_secret_post`
  request to Discord, requesting **only `identify`**. It can issue an access
  token: the token stays only in process memory, is never printed/stored/used,
  and is not automatically revoked (avoid affecting another authorization).
  There is no profile fetch, account/settings write, slash refresh, secret/app
  fallback, retry, or automatic invocation during startup/visitor login.
- `client_auth_accepted` means only that pair was accepted for this grant from
  this process. It **does not verify a website login**, consent, callback
  registration, another replica or the authorization-code exchange.
  `client_auth_rejected` requires the provider's allowlisted `invalid_client`.
  An HTML/proxy 401, unsupported grant/scope, malformed success or transport
  error is **inconclusive**, not proof the secret itself is wrong.
- Exit 0 means offline checks are ready **or** a probe was accepted: inspect
  `probe.result`. Exit 2 means configuration is missing/invalid, 3 means
  `invalid_client`, 4 inconclusive/diagnostic failure, 64 invalid arguments.
  Share only the checker JSON, never an environment dump or raw HTTP trace.
- The checker mirrors existing secret priority/normalization without modifying
  the web callback. Tests compare its private request values with the actual
  callback using fictional credentials. No production probe or successful
  real login was performed by the agent; access to that environment is required.

## Sensitive storage and rollout

- New sources are written as `KM2` (AES-256-GCM with a random nonce and the script ID as authenticated data). Newly written PostgreSQL `keys`, `premium_keys` and `botconfig` stores are also sealed with AES-256-GCM using keys derived separately from `API_SECRET`. This protects the contents of backups/databases **if the application secret does not leak too**, not against a compromised server/bot process. Other stores, metadata, sessions, old data on disk and old backups are not automatically encrypted by this change.
- **Coordinate the deploy:** old servers cannot read `KM2` or sealed stores. New servers write that format immediately, so use a coordinated replacement or a maintenance window; do not let old replicas serve data that a new server has already written. Deploy the new web/server and bot, stop every old server replica, then verify `/ready`, login, the dashboard and the paid loader. This does not change `API_SECRET`.
- Legacy `KM1`/plaintext source rows and old JSON stores can still be read, but they do **not migrate automatically**. After old replicas are stopped, take and verify a database/volume backup, make sure the original `API_SECRET` is correct (including by opening a known old source), then run once in the same server environment:

  ```sh
  node server.js --migrate-sensitive-storage --confirm-backup-and-secret --confirm-old-replicas-stopped
  ```

  The command is repeatable and does not open an HTTP listener. Stores are locked per row; sources use compare-and-swap so concurrent uploads are not overwritten, and the source `updated_at` is preserved. If `raced` is non-zero, run it again. Old `KM1` has no authentication: a wrong secret **cannot be detected reliably** and can corrupt the migration; do not continue without a backup and a verified secret. Older backups, `data/*.json` files and previous logs can still contain sensitive text; secure them and set their retention separately.
- Session cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` when HTTPS is detected through a trusted proxy. OAuth uses a single-use random state valid for 10 minutes and rotates the session ID at login; Discord tokens are not stored. A different new `SESSION_SECRET` can sign out old sessions. The My Keys page hides keys in the initial HTML and only reveals them explicitly to the owning account; authorized APIs/bots still have to receive keys when needed.
- Keys created by the bot use a 160-bit CSPRNG; new keys from the dashboard, Developer API and projects use a 128-bit CSPRNG. Old keys are unchanged. Revoke and reissue keys that are suspected to have leaked. Limit access to internal APIs; do not share `API_SECRET`, webhooks, cookies, CSV exports or backups.

## Plans and workspace features

| Feature | Free | Premium | Ultra | Super Premium |
| --- | --- | --- | --- | --- |
| Scripts / panels / standalone OBF | 3 / 5 / 5 | 10 / 15 / 15 | 20 / 30 / 30 | Unlimited |
| Obf Kingmor (same compiler on every plan) | Yes | Yes | Yes | Yes |
| Dashboard No Obfuscate (authorized readable source) | Yes | Yes | Yes | Yes |
| Projects / scripts per project | 1 / 3 | 10 / 15 | 30 / 30 | No commercial cap |
| Project keys | No | Up to 50 per request | Up to 50 per request | Up to 50 per request |
| Stored versions per script | No new versions | 10 | 50 | No commercial cap |
| Active Developer API tokens | No | 1, up to 90 days | 5, up to 365 days | No count cap, up to 365 days |
| Teams owned / members per team | No | 3 / 20 | 10 / 20 | No count cap / 20 |
| Analytics / audit | Today only, no audit | 30 days, audit | 90 days, audit | 90 days, audit |
| Personal PIN source vault / transfer | Yes | Yes | Yes | Yes |

- Trial unlocks paid features but uses Free script/panel/OBF counters; unknown
  plan names are Free, never an implicit Premium upgrade. Active stored paid
  tiers take precedence over the admin-only default Super tier; Ultra stays
  Ultra with its original expiry. The OBF quota is **total usage**, not monthly.
- Super Premium removes commercial count caps, not authorization, rate limits,
  source/compiler/worker bounds, batch sizes, token lifetime, retention, or the
  ten-entry rotation of existing Team/manager/admin encrypted backup features.
  Existing lower-plan over-cap content is retained; no bulk cleanup is implied.
- Script creation/source editing, rename/toggle and new panel operations check
  committed ownership/plan state under PostgreSQL locks. Legacy general config
  and blacklist snapshot writers still need coordination; do not run old server
  or bot replicas alongside the new handlers.
- Free accounts that already own more than three scripts do not lose scripts or existing project membership, and can still edit them; creating or adding new ones is blocked until the count is back under the limit. Panels and standalone OBF stay at five.
- **Project Hub:** adding or removing scripts in a project does not change keys that were already issued. A project key is created as one entry per script at that moment; HWID binding and revocation apply per script. Redeem checks the blacklist for every script and claims all entries in one transaction. Deleting a project does not revoke keys; revoke them if needed. Deleting a script permanently removes its source, versions, project membership and that script's keys; key entries for other scripts remain valid. Old per-script keys are not changed by creating a project.
- **Versions:** editing the source on an active paid plan stores the previous version in a KM2 envelope; rollback stores the current state first. Delete versions explicitly when the limit is full. Downgrading does not delete versions; listing and deleting still work, but rollback and storing new versions require a paid plan. History has no automatic age limit; deleting a script removes that history from the active database, not from backups.
- **Developer API:** tokens are different from the internal `API_SECRET`, carry the scopes `scripts:read`, `keys:read` and `keys:write`, and are shown only once when created. The database stores an HMAC digest, not the raw token. Keep it on a trusted server, never in a loader, browser app, public repository or log. Downgrading suspends token use, but upgrading can re-enable it until it expires; revoke the token if access must stop permanently. Developer rate limits are per process, not a global limit across replicas.
- **Analytics/audit:** counts are an indication of authorization/action requests, not proof that a script ran successfully. Recording is best-effort and can miss events when it fails or is overloaded. The recorder only accepts actions and limited metadata, never raw keys, HWIDs, tokens, sources, IP addresses or request bodies. The table is pruned for data older than 90 days when a new event arrives (at most about once a day), so timely deletion is not guaranteed in an inactive workspace. Proxy/APM logs, sessions, backups and other stores have separate retention and risk.

## Premium key sharing and the Profile tab

- A premium key can be reserved for exactly one Discord account from the Profile tab. The record lives in the `key_shares` store, which is sealed in PostgreSQL like `keys` and `premium_keys`; only the owner's view ever renders the full key string, and a receiver sees a masked form (`KINGMOR-…-XXXXXX`).
- Activation needs three steps: the receiver requests the key, the owner verifies the request, and only then does the receiver see an **Activate** button. Redeeming the raw string from `/redeem` follows the same rule: while a reservation is open, any other account gets `403` and the owner receives a notification.
- Every blocked attempt is appended to the share record (bounded to the newest 25) and reported to the owner, at most one alert per minute per share. Unredeemed reservations do not expire by themselves; withdraw them from Profile or by the admin override, which can only cancel, never approve.
- Notifications are stored per account, capped at 40 entries per account and 5,000 tracked accounts. They carry titles and short bodies only — never a raw key, HWID, token or source.
- Staff roles shown in Profile come from roles the bot actually handed to the server while acting in a guild; the web app never guesses guild membership. Nothing is shown for a guild where no staff action has been seen.

## Whitelist and the Discord bot

- Examples: `/whitelist user:@User duration:1s`, `1min`, `1h`, `1d`, `1w`, `1m`, `1y`, or `lifetime`. For the whitelist command, `min` means minutes, `m` means a fixed 30-day month and `y` means a fixed 365-day year; not calendar months/years. A number without a unit means days. Without a duration the whitelist is lifetime. The `days` option on `/whitelist` has been removed; use `duration:1d` or `duration:lifetime`. If Discord still shows the old command during rollout, requests that include `days` are rejected so they cannot silently become lifetime. `/premiumwhitelist add` uses the same durations. For `/cooldownhwid`, `m` still means minutes for compatibility.
- `/whitelist role:@Role` and `/premiumwhitelist add role:@Role` take a snapshot of the human members at that moment, not an automatic sync when role membership changes. Paging through Discord requires Server Members Intent, and script whitelist batches are limited to 250 members per transaction. If a batch fails or times out, the response reports how many were confirmed; a timed-out batch may already be committed and can be retried. The buyer role is only granted after access is confirmed, and role assignment failures are reported. The target role in **premiumwhitelist** is not granted to users.
- `/whitelist user:@User` posts one user notice. `/whitelist role:@Role` posts **at most one role notice**, never one message per member. It names only the selected role and reports confirmed access as a count out of the human-member snapshot, including existing active access, without implying that blocked/unconfirmed members were granted access. The manager receives the detailed private added/existing/blocked/partial result. Members are omitted from the public count when the panel is missing, the key has expired, access metadata is incomplete, or a role blacklist cannot be verified. Expiry is rechecked immediately before the aggregate notice; no notice is posted if none remain, the interaction window elapsed, or confirmed batches point to different panels. Buyer-role assignment can still take time/fail and is reported privately. Role, key and panel state can change after the check, so an announcement is not a guarantee of permanent access. The new server must be available before the new bot: old server responses do not provide all the metadata needed for safe announcements.
- The Get Script, Get Role, Reset HWID and Get Stats buttons show a private embed when there is no active key. The Redeem button still opens the modal without a whitelist; Free Mode still returns a loader through Get Script. Blacklist and backend failures are reported separately; explicitly enabled maintenance pauses access actions (3.6.24). Self-service reset checks the active key inside the transaction; a manager reset still works on an expired key.
- Each action now has exactly one command: `/setuppanel` creates or replaces a panel and `/resethwid` resets a user's HWID. The duplicate aliases `/setpanel` and `/force-hwidreset` were removed, so Discord may keep showing them until the bot re-registers its commands on the next start. `/unwhitelist` revokes a user's keys for one panel (and removes the buyer role); `/revoke` accepts a key or a user. `/script`, `/getrole` and `/reset-hwid` use the same panel button flow; self-service reset still respects the cooldown. Commands that offer a `script` option, including `/compensate`, `/genkey`, `/whitelist` and the access management commands, read the script list from the website and offer choices by name (with paging, or search when there are more than 25). No IDs need to be typed: pick a name in the `script` option, or leave it empty to open the menu, including when there is only one choice. Some older commands with their own menu still show at most 25 options. Owners can manage their own scripts before a panel exists; other managers can only manage panels connected to their server. User commands such as `/script` only show panels on this server. `/blacklist` revokes the user's key for that script in the same transaction. Old global blacklist entries are not removed by per-panel `/unblacklist`.
- `/unwhitelist` revokes every key a user has for the selected script and, after revocation is confirmed, tries to remove the configured buyer role. The role is kept if another active key for a different script uses the same role, if a new key is detected, or if no key was revoked. Discord failures are reported and may require removing the role manually; key changes and Discord role changes are not an atomic transaction, so a concurrent whitelist can change the outcome. Free Mode still grants access without a key and is reported; scripts that are already running are not stopped. Deploy the new server before the bot so role metadata and Free Mode are available.
- `/compensate days:1 confirm:true` is available on every plan. It adds days to every timed key of the selected script, including expired keys; lifetime keys are unchanged. The change and an idempotency record are stored in a transaction. If the result is unconfirmed, check the expiry before running another command.
- `/setlogs webhook:...` records **attempts** to run commands/buttons through an official Discord webhook, without options, keys, HWIDs or source; `disable:true` turns it off. Logging is best-effort and can be lost when the network fails or the queue limit is reached. The webhook URL is a secret and is stored in the sealed bot configuration.
- A **role** blacklist prevents redeeming and panel button access when the role can be verified, but the loader does not receive direct Discord role proof. Keys that were already issued and loaders that were already copied can therefore keep running; revoke the user's keys explicitly to stop them. Free mode also does not identify a Discord account in the loader, so a Discord blacklist cannot reliably block it. This feature is inspired by the Luarmor flow, not an implementation of, or a guarantee of full compatibility with, it.
- The new server must be active on every replica before the new bot uses the whitelist endpoints; stop old bots and avoid old configuration snapshot writers. Internal endpoints are only for trusted processes holding `API_SECRET`; the bot performs Discord permission checks, and the server re-checks the panel/script against the database. Testing covers simulated Discord and an in-WASM PostgreSQL, not a production Discord/Railway server.

## Discord panel sender, profile, server avatar and embed palette (3.6.9)

- **System/error/plan/webhook embeds use purple `#a855f7`.** The shared rainbow
  palette now uses more visible, balanced mid-tones instead of near-black
  accents: Red, Orange, Yellow, Green, Blue, Indigo, Violet and Purple. This
  replaces the earlier dark-only appearance, not the guild/script permissions.
  Profile previews and new panels use the owner's selected hue; other system
  embeds use the purple default, not another user's custom profile color.
- `/profile embedcolor` labels, search aliases, examples, validation and preview
  color descriptions remain **English-only** (for example `blue` or `red`).
  Both bot and internal API resolve the same allowlisted palette. Former English
  `Dark …` names and the eight previous palette hex values resolve to the
  **same hue's current tone**, so a saved blue profile does not reset to purple.
  Reads normalize presentation without rewriting rows or timestamps; name-only
  saves preserve the stored hue identifier, and explicit color selections store
  the current canonical hex. No bulk migration or profile reset is required.
  Retired non-English aliases and arbitrary unlisted custom hex remain rejected;
  invalid legacy values render as the default. Previously posted Discord embeds
  are not retroactively recolored. A panel's **color** belongs to its script
  **owner**, even when a delegated actor publishes it.
- Newly published panels attribute the **actual publishing Discord account**
  with `Sent by <username/tag>`, its user/default avatar and the existing
  timestamp. Use the invoking interaction's user, not a saved profile label,
  bot name, server nickname, script name or an option-supplied identity. Modern
  usernames are not given a fabricated discriminator; legacy tags retain their
  real discriminator. If avatar resolution fails, omit the icon and retain the
  sender name, never substitute the bot's avatar. No saved-name author or
  hardcoded Kingmor footer is added. User-entered panel title/description,
  button IDs/layout, guild/owner/delegation checks, registration and orphan
  cleanup are unchanged. Missing sender/current-guild context fails before
  posting. Existing messages are not automatically edited; recreate the panel
  with `/setuppanel` after deploying/restarting the bot.
- `/profile` name/color is **personal**, not guild/manager-scoped. Ordinary and
  DM users can read/save only their own panel profile through the bot, which
  derives `userId` from the invoking Discord account, never a command option.
  It acknowledges once **before HTTP, including activity logging**, and finishes
  with `editReply`. Script management still requires the original
  guild/owner/delegation checks. Its private `Panel profile` preview shows the
  saved color and actual Discord sender, not a saved name or renamed bot.
  `displayname` is trimmed, 1–32 characters and rejects control characters;
  it remains saved metadata only, not an embed title, author or footer. Existing
  values are not deleted or rewritten, and the English command help no longer
  promises that names appear on panels. The internal-secret-only API validates
  IDs/colors/names, atomically merges only
  explicitly changed JSONB fields, and reports failed/unconfirmed saves as
  failure. A name-only edit does **not** reset the saved color. The bot checks
  the returned name/color before claiming a requested save succeeded. These
  profile fields are ordinary metadata, not encrypted source or identity proof.
- `avatar` is **guild-only**, superseding the operator-only global mutation in
  3.6.5. Only the **current server's owner, Administrator or Manage Server
  (`ManageGuild`)** may change it. A script-owner/delegated/legacy whitelist
  role or a bot-operator ID alone does not grant appearance authority. Reject
  DMs or inconsistent guild context before any profile save/download. Target
  only `PATCH /guilds/{invoking guild}/members/@me` through the **invoking
  client's own REST authentication**, with an image data URI and audit reason;
  never accept target guild/bot IDs from options, use the first configured bot,
  or fall back to the global `/users/@me` endpoint. Await Discord's result
  before success; on failure the global avatar is still untouched. This uses
  the existing REST/Routes API, verified with the minimum discord.js 14.16.3
  as well as the installed version; newer `editMe({avatar})` support is not
  required. Guild appearance authority does not grant script authority.
- The avatar's inclusive maximum remains **2 MB (2,097,152 bytes)** in metadata,
  bounded HTTP response/body and actual-byte checks. It is a maximum, not a
  minimum; 400 KB/smaller images are allowed. Support JPG/PNG/GIF only. Downloads
  use HTTPS, exact allowlisted Discord CDN hosts, `/attachments/` or
  `/ephemeral-attachments/`, no redirects, and an 8-second timeout. Preserve
  signed queries; reject credentials, nonstandard ports, fragments and
  lookalike hosts/paths. Normalize MIME case/parameters and the JPG alias;
  missing MIME still requires a supported image signature, and a declared
  supported type must match the bytes. Distinguish size, format/URL,
  expired/download, Discord rejection and rate-limit errors without exposing
  signed URLs, tokens or raw errors. Any confirmed display-name/color save is
  kept if a later server-avatar update fails.
- Deploy the updated server on all replicas **before** restarting/upgrading all
  bot processes and refreshing slash commands. An old running bot can still
  use the superseded global-avatar behavior. No schema migration, source
  reupload or data reset is required. Local injected Discord/CDN transports,
  real local REST/Axios HTTP and PGlite tests do **not** verify live Discord
  decoder acceptance, guild-avatar availability, rate limits, command rollout
  or multi-process PostgreSQL behavior.

## Admin source editing and platform additions (3.6.0)

- **Two distinct operations:** Player Source can deliberately replace one user's
  source; Platform script adds a separately stored module at delivery and never
  changes any owner's `raw_source`, saved `protected_source`, downloads, paid
  history, quota, keys, ownership or enabled state. Normal self-editing stays
  owner-only. The addition is off until the platform admin explicitly enables it.
- Only the configured `ADMIN_USER_ID`'s web session can write either feature.
  A delegated Discord role, guild administrator, Developer token, supplied
  requester ID or internal bot secret cannot write. Existing internal admin
  source **read/download** compatibility remains, with requester ID plus secret.
  Mutations require JSON, `X-Kingmor-Admin: 1`, and the same-origin session policy;
  responses are no-store. Source is loaded lazily into textareas as data, never
  executable HTML or initial page source.
- Admin edits compare a loaded revision again under scripts/source row locks,
  retain the current mode (including explicit No Obfuscate), encrypt the old
  source/build into a dedicated ten-backup history and commit source, metadata,
  backup and metadata-only admin audit together. They do not consume or trim paid
  owner history. Admin backups are removed by the source FK cascade on deletion;
  tombstoned scripts cannot be edited/restored. Loading a backup only changes a
  browser draft. It must be saved explicitly to publish in the current mode.
- The addition has a 64 KiB input / 1 MiB compiled cap, isolated compilation,
  ten encrypted revisions and optimistic revision checks under a shared row
  lock, including the first save. Its source/build use a separate KM2 encryption
  domain derived from the existing `API_SECRET`. Normal internal store snapshots
  cannot read/write its policy or bodies. Failed compilation or persistence
  changes neither the current module nor owner files. Disable does not compile
  or decrypt the body, so a damaged/unsupported module can be turned off.
- The small committed addition revision is part of every affected source ticket,
  payload cache key and runtime lease. Stale challenges, paid/free grants, parts,
  single downloads and runtime renewals are denied after an addition save or
  disable. Other replicas read the committed summary on each authorization;
  decrypted addition caches are bounded and revision-scoped. Corrupt/missing
  required code fails closed rather than silently running an unmodified original.
- Execution is **after normal key/HWID/blacklist/Free Mode checks**, synchronously
  before the original. The compiled addition factory must pass a session gate;
  only a successful factory returns the function to execute. Its ordinary return
  value is ignored, but a gate refusal stops the original too. Source errors
  propagate as the same object and stop that run without removing monitoring of
  callbacks already created. A long-running addition must use `task.spawn` if the
  original should start immediately. A checked start supplies one single-use
  permit per addition/owner gate for at most two seconds; repeated/stale checks
  contact the server. No extra renewal monitor, per-frame hook or second initial
  HTTP request is added. The authenticated status API remains available, but
  Dashboard does not display a platform-addition status banner (3.6.1).
- Deploy **all web/server replicas before enabling** the addition: older servers
  do not implement it. Keep the existing secret and verified backups. Startup
  creates the two new tables/indexes idempotently and otherwise keeps existing
  sources untouched. Already-running current lease sessions can be kicked on
  their next renewal after a save/disable; rerun the normal loader. Offline
  standalone files and historical pre-lease sessions cannot be changed remotely.
  These controls cannot make arbitrary administrator Lua safe: trust the platform
  admin and review any remote loader it invokes. Never put server secrets in it.

## Private loader-run webhooks (3.5.0)

- `/setwebhook url:...` attaches an official Discord HTTPS webhook to **one owned script**, with a script menu if necessary. The compact purple-accented embed has no explanatory description: `Loader start · Key` or `Loader start · Free`, the script name/ID, user, actual key/HWID, reported Roblox/place/executor and a timestamp. `—` means unavailable; `* reported` marks client claims. These fields are confidential: use a private webhook channel, restrict its readers and never publish its URL. The short confirmation, `Private run logs: <script>.`, does not echo URL or key/device values.
- Logging occurs when an authorized paid/free delivery ticket first starts its runtime lease, **before user-code completion can be known**. The title says `Loader start`, not that the source finished successfully. A plain loader HTTP fetch or successful HWID validation alone does not emit a run. Denials do not claim a successful run. Fifteen-second runtime-only renewals do not log again; optional client details are collected/sent once, not every tick. This does not add any per-frame work or alter the copied loader command.
- In paid mode, the actual key, owner and matching HWID come from the same committed key snapshot that authorized the lease, not from arbitrary client `key`/`userId`/`hwid` claims. The Discord identity is the **key owner**, not independent proof of who controls the Roblox player. In Free Mode there is no key or linked Discord account to infer: embeds say so, while showing the client-reported HWID/player where available. Roblox/executor details and free HWIDs are client claims, not identity or anti-spoofing proofs, and never grant access.
- `/setlogs` remains the separate command/panel **activity-attempt** logger and never receives keys, HWIDs, webhook URLs or command options. Execution webhook sends suppress all mentions, allow only official Discord URLs and do not follow redirects; error logs contain a sanitized HTTP/network status, not URL credentials, proof/session tokens, keys or HWIDs. Delivery is bounded/best-effort: network failures, Discord limits, process exit and local capacity can lose events. A bounded three-minute, per-process run-ID cache suppresses identical transport retries; it is not a global exactly-once guarantee across replicas or restarts. Different starts/players sharing a cached Free Mode ticket use different nonces and are not collapsed into one event.
- Setting a destination requires `x-api-secret` plus `{scriptId, userId, url}`; the trusted bot checks Discord permission and the server rechecks the committed script owner/existence. A row-locked merge saves the sealed configuration before confirming success. General bot/guild config snapshots preserve the current execution-webhook map, so `/setlogs` or another bot's stale snapshot cannot erase/revert a confirmed destination or resurrect an explicitly deleted one. Other guild settings still require coordination with snapshot writers. The existing internal-secret-only delete endpoint can remove orphaned destinations; it is an operator endpoint, not a delegated user permission.
- Deploy **the server before the bot**, on every replica. Existing saved execution webhooks remain usable; owners do not need to re-upload/re-obfuscate scripts or change the normal copied command. Run that command afresh to fetch the current bootstrap; already cached pre-lease loader code cannot acquire the new reporting behavior retroactively. Tests use simulated Discord, real Luau execution and PGlite, not a live Discord webhook or real PostgreSQL replica-concurrency deployment.

## Global Free Mode policy (introduced in 3.5.1; retained in 3.5.5)

- Free Mode is global to a script, not ORed across Discord guilds. The only
  writer is the awaited, internal-secret-protected `/api/freemode/update`
  transaction, with committed ownership, active-plan-on-enable, ID and strict
  boolean checks. Closing access remains available after a plan expires.
- A row-locked targeted change clears all guild flags for that script and writes
  a policy/revision. General botconfig snapshots preserve committed access and
  webhook fields; a stale replica cannot undo a separately confirmed change.
  GET status reads committed effective policy, never a guild-local cache.
- Delivery/runtime grants include the access revision as well as script/source
  scope. Mode transitions rotate it. Every single/part route and lease rejects
  a stale revision or wrong effective mode. Free Mode off requires current paid
  key/HWID authorization; off/on cannot resurrect a prior free grant.
- No current bootstrap, including small free builds, includes user payload bytes.
  Disabling access between validation and payload retrieval is rechecked by the
  delivery route. The bot awaits persistence and never falls back to a cached
  keyless decision after status failure. Public auth/guard *code* is cached, not
  authorization decisions, user state or tickets.
- **Migration is fail-closed:** old guild-only flags do not authorize free access.
  After updating all web replicas and bots, an owner must explicitly enable
  Free Mode again for intentionally free scripts. Older direct cached bootstraps
  may require the current normal loader. Keep `API_SECRET` unchanged.
- Already-disclosed source/payloads and modified hostile-client copies cannot be
  recalled. This includes old inline free payloads carrying decryption material;
  client-side markers/obfuscation cannot turn those back into server-held data.

See [RELEASE_3.5.1.md](RELEASE_3.5.1.md) for regressions, performance costs and
rollout checks. Do not infer production concurrency or FPS from local tests.

## One compiler, explicit delivery choices (3.6.25 / policy 25)

- **Obf Kingmor** is the only obfuscating compiler in Obfuscator and Dashboard.
  Canonical mode/engine/macro is `kingmor`; `v13` and `obf kingmor` are input
  aliases, not separate engines. V6–V12 and other retired build modes are rejected
  before compilation/quota mutation. Historical macro fields cannot select a
  weaker engine. **No Obfuscate** is an explicit Dashboard delivery mode, never
  a silent compiler failure fallback or another standalone engine.
- **Standalone Obfuscator:** building/downloading requires an authenticated
  account and quota. New files are online entry loaders for encrypted, gated
  server artifacts, with signed delivery and runtime leases. The random handle
  authorizes any holder, not a specific customer; use Dashboard keys for that.
  Signing secrets stay server-side. The owner can revoke future delivery and
  normal monitored execution. Previously issued offline `authRequired:false`
  files retain their 410 legacy-session / 409 revoke behavior and need a new
  build to gain auth. Historical session downloads keep their existing protocol.
- **Dashboard Protect:** the same compiler prepends a required, script-bound
  gate. Before user code runs it verifies the current loader policy, identity
  and live execution permit. Maintenance, denied/revoked/expired keys, HWID
  mismatch, blacklist and deleted scripts stop execution and attempt an actual
  Roblox `Kick`, rather than merely logging a warning. Server authorization,
  source-version checks, challenges, delivery grants and revocation leases
  remain mandatory, including free-mode/cached bootstraps. The gate is client
  code, not a secret or a way to defeat a hostile executor.
- **Dashboard No Obfuscate:** explicitly choosing `obfMode:"none"` (or
  `obfuscate:false`) stores the exact readable source, separately KM2-sealed in
  both source columns. A new script otherwise defaults to Kingmor; a source edit
  without a mode retains an existing explicit mode. `obfuscate:true` explicitly
  selects Kingmor when no mode is supplied. The committed marker must be
  `protected:true`, `obfuscated:false`, `obfMode:"none"`, `obfEngine:"none"`;
  unmarked legacy plaintext does not acquire readable-delivery privileges.
  Bootstrap, single/part delivery and leases still enforce current key/HWID,
  source revision, blacklist, disabled/deleted state and the separate owner-set
  Free Mode policy. Authorized recipients intentionally receive readable source.
  Revocation blocks future server delivery and the ordinary running loader; it
  cannot recall source already copied and modified by a recipient. This option
  is not anti-copy protection and does not consume standalone OBF quota.
- New compiled builds use **KMR2**: prototype-local rolling opcode lanes,
  permuted operand order, a per-build native factory ABI/private field map and
  sparse native block IDs, plus pooled constants/templates and bounded-window
  compression. Lane decoding is outside warm native callbacks; sparse IDs retain
  optimized branch order. The no-layout pack/runtime tooling API retains KMR1
  compatibility. Eligible hot functions use generated scalar native closures;
  unsupported/oversized native prototypes use the verified register program.
  Rejected native compilation never loads the owner's original source. Native
  factory compiler input contains no original user string literals; numeric
  specialization remains. Diversification raises fixed-layout extraction cost,
  not a cryptographic boundary against a hostile executor.
- In Kingmor mode unsupported syntax fails with a sanitized 422 (and an
  approximate source line when available), without storing a weaker build or
  charging OBF quota. No Obfuscate intentionally skips this compiler and leaves
  syntax/runtime compatibility to the receiving executor. The compiler is not
  the entire Luau implementation. Compatibility is tested in real Luau,
  including closures, loop capture cells, open results/nil holes, yields,
  environments and iterators; this does not establish every executor, debug API
  or future syntax extension as compatible. Lua 5.3's integer/double string
  formatting is not the Roblox/Luau number model.

## Runtime performance and retained loader format

- The engine emits only used register handlers with balanced dispatch. Native
  callbacks use scalar frames instead of per-call operand-stack/register tables
  and opcode dispatch. Shared factories avoid compiling one template for every
  label/index variant. One-shot literal returns omit the unnecessary native
  compiler bootstrap. Compiler, decoder and template/resource limits still
  apply; output is measured in bytes, not just lines.
- The copied command remains exactly `loadstring(game:HttpGet("URL"))()` with
  the separate preceding `script_key` line when required. No copied query,
  clock/random expression or second HTTP argument is added. The credential-free
  fetched entry makes its fresh bootstrap request internally; grants and leases
  still validate against committed state. Denial Lua remains an HTTP 200/no-store
  body so HttpGet does not throw before the kick can run.
- A loader of 2–32 parts tries a single response first under the same grant and
  current checks. Larger responses use bounded parts with checksums/retries.
  Reusing encoded data never skips authorization or source-version validation.
- One delayed monitor per running script renews a nonce-bound, 60-second lease
  every 15 seconds. Terminal refusals kick; three transient failures or the
  deadline fail closed, with a separate deadline watchdog. Runtime tokens do not
  authorize payload fetches. There is no RenderStepped/Heartbeat or user callback
  wrapping added by the lease client.
- The 3.5.2 native emitter delimits global stores explicitly and structures
  verified single-entry/exit branched loops. Hot callbacks have bounded 12,000-IR /
  512-block planning with overflow constants in the encrypted pool; cold acyclic
  roots retain compact limits. General graph, register/window and template-budget
  fallbacks remain. A compiler/factory rejection warns once per image without
  exposing source or adding per-frame work. See [RELEASE_3.5.2.md](RELEASE_3.5.2.md)
  for actual native factory audits, unchanged/slower cases and remaining cost
  versus raw source. Local CPU gains do not establish the reported Roblox FPS.
- 3.5.3 removes a demonstrated 1,024-shape native-admission cliff in the supplied
  source. Compact live-helper factory bindings fit its 1,228 templates within
  the unchanged 2 MiB byte budget; the secondary shape bound is 4,096. Budget
  exclusion and other native-ineligibility counts are separate metadata, not
  runtime compatibility guarantees. Private full-source offline execution and
  actual factory audits are described in [RELEASE_3.5.3.md](RELEASE_3.5.3.md).
  No source-string fallback, new runtime callback wrapper or authorization
  exception is introduced; startup and actual Windows/Roblox FPS remain open.
- 3.5.4 removes unnecessary immutable capture cells and native capture-vector
  tables; common VM iterator results use invocation-local scalars. Mutable,
  recursive, forward-initialized and descendant-written bindings retain cells;
  packed/scalar fallback preserves nil holes. Shorter per-template identifier
  namespaces retain independently shuffled mappings, varied ABI and encryption.
  No GC tuning or shared mutable frame pool is introduced; no source feature or
  key/HWID check is removed. The supplied source gets smaller output and modest
  offline CPU gains; the user's 50/100 FPS report is **not** established as fixed. See
  [RELEASE_3.5.4.md](RELEASE_3.5.4.md) for exact results and limitations.
- See [KINGMOR_ENGINE.md](KINGMOR_ENGINE.md) for reproducible byte, initialization,
  warm-CPU and large-source measurements. In historical 3.4.1-to-KMR2 paired
  comparisons, each of six warm native workloads has a median CPU change within
  1%; individual samples still vary. **Hardening adds bytes/startup cost**:
  median output growth is 13.40% for a tiny literal and 26.59% for a 300-callback
  library, with about 2.3 ms more library initialization in this local fixture.
  These are Luau/WASM benchmarks, **not Roblox/mobile FPS**, zero-overhead or
  universal speedup promises. Native unprotected Luau remains faster. The
  reported 60-to-4 FPS incident has no proven device/script profiler diagnosis.

### 3.5.5 execution recovery

Post-3.5.4 main changes emitted invalid Lua syntax, swallowed startup errors and
introduced unsafe environment/loop hoists. Fixing syntax alone does not recover
Lua semantics. 3.5.5 restores direct error/return propagation and dynamic
function environments, removes text-based LICM and preserves the existing
revocation monitor when a partly initialized script raises an error (it may
already have created callbacks). Pre-execution compile failures still cancel
the unused monitor. No checks, source features or product GC controls are
removed to make scripts run. The seven temporary compressed server-recovery
chunks are replaced with their exact readable source, preserving the latest
optional second-Discord UI. See [RELEASE_3.5.5.md](RELEASE_3.5.5.md).

## Stored-build migration and version restore

- A current loader request rebuilds retired/policy-old compiled Protect payloads
  from the authenticated server-only original into KMR2/Kingmor/current policy 25
  (including stored policy-19/20/21/22/23 builds).
  Explicit, committed No Obfuscate rows use their readable delivery contract,
  not an automatic compiler migration. The source limit is the configured
  upload limit, not the historical 256 KiB automatic-rebuild cap.
  One isolated compiler runs per process. Source revision, policy, mode and raw
  envelope are checked under row locks before an atomic source/metadata publish;
  a concurrent edit/delete cannot be overwritten by that rebuild.
- Busy, missing/empty/corrupt/oversized originals and compiler/resource failures
  retain stored bytes, **but do not deliver a retired engine**. Bootstrap,
  single-response and part paths fail closed, even if old encoded/source data is
  cached. Retry the loader or have the owner re-upload the original. No plaintext
  or older-engine fallback is used to keep a retired script executing.
- Restore authenticates a saved version, recompiles compiled/retired originals
  with current Kingmor outside database locks, or retains the explicit readable
  mode on a No Obfuscate version. It rechecks ownership, paid plan and the selected
  history row before publishing and snapshots the current source/mode together
  transactionally. Missing originals return 409, unsupported compiled syntax 422;
  neither overwrites the current source or history. Restoring never reinstalls a
  retired VM. A full history or failed database write also leaves the current
  source and delivery mode unchanged.
- Publishing edits, restores or migrations changes the source revision and
  invalidates previous delivery/runtime tickets; run the current loader again.
  Saved standalone downloads must be regenerated manually. The legacy batch
  `/api/obf/migrate-v13` endpoint returns 410 instead of writing a stale snapshot.
- Deletion removes source/history/project membership and that script's keys in
  one transaction, records a permanent tombstone and invalidates local caches.
  Committed-state authorization still refuses a deleted ID if a stale legacy
  writer restores its old metadata. No deleted script is revived by migration.
- Deploy all server replicas together, then update the bot processes. Old
  replicas may embed older compiler/permit behavior; do not mix an earlier
  runtime with the current capture ABI/opcodes. Policy-18/19/20/21/22/23 permits cannot
  authorize current policy-24 compiled builds. Refresh
  slash registration for the new `/profile` choices. Keep `API_SECRET` unchanged,
  retain/verify backups and do not restore deleted IDs as a rollout test. Verify
  `/health` version, `/ready`, login, new/existing scripts in both modes, current
  key/HWID refusal, `/profile` and a private initial-run webhook after deployment;
  local tests do not establish a production rollout.

## PostgreSQL operations and recovery

- `GET /health` is **liveness**: it returns HTTP 200 while the HTTP process runs, including when `databaseReady` is `false`. It does not open a database session. The response includes the running `version` (so a deploy can be confirmed) and the memory numbers described below. To find out whether storage is ready, use `GET /ready`: HTTP 200 means database initialization succeeded; HTTP 503 means it is not ready yet. Use `/health` for the Railway healthcheck that restarts the process; using `/ready` for restarts can cause a restart loop while PostgreSQL is having problems.
- While the database is not ready, pages and ordinary APIs respond with 503 instead of serving or syncing default data. Loader URLs return HTTP 200/no-store denial Lua that kicks and stops, so HttpGet does not throw before the refusal executes. Runtime leases retain their nonce-bound, retryable HTTP 200 JSON protocol and bounded outage/deadline policy; they never authorize from a stale cache. The server retries the connection with a backoff of up to 30 seconds by default and reloads PostgreSQL state once it succeeds. No tables, volumes or data are dropped. Failed writes also reload potentially changed caches.
- Retries cannot fix a dead database, a full disk, a wrong URL/credential, or missing SQL permissions. Check the status, metrics, disk capacity and logs of the PostgreSQL service and the Railway web service; make sure `DATABASE_URL` points at the right database and that the role may create and alter the required tables and indexes. Do not delete the volume, reset the database, or change `API_SECRET` as a diagnostic step. Redact passwords, tokens, full database URLs and other secrets before sharing logs.
- Sources are not all loaded at startup: payloads are read on demand. Automatic rebuild handles only one script per process within the configured source cap. An unrebuildable old build remains stored but is not delivered as a fallback; the executed denial asks the owner to rebuild. No script or key is deleted by memory optimizations.

## Memory usage

- Protect create/edit/restore, standalone OBF and automatic rebuild run in a temporary compiler process, at most one build per web process. When it finishes the child process exits, so the compiler heap does not stay in the web process. Additional build requests are rejected with 429 and `Retry-After`; try again later. If a build runs out of resources, times out or its process fails, existing data stays and no weaker engine is substituted. The temporary child adds overhead and **the total peak RAM during a build can be higher** than building in the web process; the V8 heap limit is not a total RSS limit.
- Default limits for **new uploads/edits/OBF**: 2 MiB of UTF-8 source, 32 MiB output, a 256 MiB old-space heap for the compiler process with a 2 MiB young generation, and a 45 second timeout. Old scripts are not deleted; retired payloads outside the migration cap cannot be delivered until the owner recompiles them with suitable limits. Deployments with enough RAM can set `PANELMOR_MAX_SOURCE_MB` (1–25), `PANELMOR_BUILD_OUTPUT_MB` (4–128), `PANELMOR_BUILD_HEAP_MB` (48–2048), `PANELMOR_BUILD_SEMISPACE_MB` (1–16) and `PANELMOR_BUILD_TIMEOUT_SECONDS` (5–180); invalid values fall back to the defaults. JSON uploads are still capped at 30 MiB, including overhead/escaping. Raising limits can increase peak RAM; do not raise them without measuring capacity. There is no guarantee that a source within the limits will succeed if it is too complex.
- The compiler process does not load the web stack. Because it only compiles Lua, `express`, `express-session`, `axios` and `pg` are replaced by inert stand-ins there (`protection-stubs.js`); loading the real modules cost about 24 MB of resident memory per build, which is now available to the compiler instead. Measured on a Linux container with a small script: build process baseline dropped from ~74 MB to ~50 MB and the peak from ~80–90 MB to ~65–70 MB; a 0.5 MB source peaked at ~75–100 MB depending on engine. The web process still loads the real modules.
- `npm start` / `npm run start:server` / `npm run start:bot` cap the V8 heap (224 MiB for the web process, 192 MiB for the bot) so a container cannot grow until it is killed. On a 500 MB plan, run the bot on a separate service if possible: the two processes plus a build child share one limit. `GET /health` reports `memory.rssMb`, `heapUsedMb`, `heapTotalMb` and `heapLimitMb`; it stays reachable while the database is down. `PANELMOR_MEMORY_BUDGET_MB` (default 512, 0 disables) logs a warning every five minutes once RSS reaches 80% of the budget.
- The per-process delivery cache is bounded to about 4 MiB of source, 8 MiB of encoded output and an estimated 4 MiB key subset, with at most 32 entries each. Bootstrapping without a URL key, the initial HWID check and Free Mode delivery do not load every key. For every part the server still reads committed configuration, the source version and the key revision; the key cache is only used when the PostgreSQL revision matches. Revisions use `xmin`, a timestamp and the sealed store nonce, with a 30 second TTL; cross-replica changes, revocation and resets must change the revision, and database failures still close access. The cache is flushed when the database connection drops or recovers. Concurrent key reads can share one committed snapshot, with at most 128 waiters per process; excess requests can receive 503 and must be retried. If the revision changes between queries the server re-reads and fails closed when it keeps changing. A key store that is still a fully encrypted JSON blob must be decrypted on cache misses and mutations; this is not a per-key store that scales without bound.
- The bot no longer downloads or keeps every key at startup/refresh. Local key migration is only attempted when the committed status shows an empty key store. If the store changes during migration and the response is unconfirmed, the bot warns: keep the local file and reconcile safely, do not overwrite the database. `/listkeys` asks for a committed summary (at most 25 keys are shown and the total is still counted). The bot's key cache is bounded to 1,000 entries/an estimated 1 MiB and is not authoritative. The new server must already be active on all replicas before the new bot is used. The per-client Discord cache bounds members to 10 per guild and users to 1,000, while messages are not cached; the Guild Messages intent and partial messages are used so single and bulk panel deletions are still detected. Role whitelist snapshots still use REST, not the member cache. Guilds, channels, roles and other stores can still grow with usage.
- The guard cache holds at most 16 configurations; the bot script-list cache holds at most 128 owners/an estimated 4 MiB. Dropdown choices are valid for five minutes and are limited to 1,000 sessions per kind. Rate limit buckets expire and are capped at 20,000 per process; when full, new clients are rejected until space is available instead of resetting active limits. Execution webhooks and security alerts are limited to 20 and 10 in-flight requests; execution retry deduplication retains at most 2,000 hashed run IDs for up to three minutes (also bounded by ticket expiry). Extra events can be missed because both are best-effort. These limits are not global across replicas.
- Reproduce current code-heavy compiler capacity with `node tools/kingmor-capacity.js --json /tmp/kingmor-capacity.json`, and see `KINGMOR_ENGINE.md` for measured limits. The sampled worker RSS is not parent-plus-child combined RAM or a Railway metric. RAM can still fill up because of very large stores, legacy scripts, traffic, Discord caches or replicas. Check deployment metrics/logs; without production evidence an OOM's root cause remains unverified. The PGlite tests do not establish real PostgreSQL replica concurrency safety, and this checkout does not include a real-PostgreSQL concurrency harness. Never point development probes at a production database.


## Discord bots and server scanning

- Only **the unnumbered main bot, bot 2 and bot 3** are supported. Configure
  the matching settings through the service's secret manager; never send tokens
  through chat:

  ```text
  BOT_TOKEN=<main bot's token>
  DISCORD_CLIENT_ID=1545625902585487370
  BOT_TOKEN_2=<bot 2's token>
  DISCORD_CLIENT_ID_2=<bot 2's application ID>
  BOT_TOKEN_3=<bot 3's token>
  DISCORD_CLIENT_ID_3=<bot 3's application ID>
  ```

  Each optional client starts only when its own token is set. The web catalog
  needs the same application IDs for invites and heartbeat identity checks.
  If bot/web services are separate, put the corresponding IDs on both and
  tokens on the bot service. A web-service bot token is optional for authorized
  Team-name lookup; the fallback is main, then 2, then 3, never a retired slot.
  No token is included in public catalog, HTML or scan responses.
- Bot 2 keeps its existing default application ID `1555752792113811506`; set
  `DISCORD_CLIENT_ID_2` explicitly if that bot uses a different application.
  Bot 3 never borrows another bot's ID: without `DISCORD_CLIENT_ID_3` the
  website shows **Not configured** and rejects selection. A custom invite alone
  cannot configure it. An application ID in the catalog is not proof that the
  bot is online; heartbeat freshness, matching identity, accepted command
  registration and initial data sync checks still apply.
- Do not replace the unnumbered `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET`
  used by website OAuth when configuring bots 2/3. Optional invites use
  `BOT_INVITE_2` and `BOT_INVITE_3`; names and avatars are read from Discord,
  never the old `BOT_*_NAME/TAG/AVATAR` settings. Catalog identities never
  replace the invoking sender in panel embeds. Bots 4–11 have no active
  runtime/catalog/invite entries; historical data is retained, not migrated.
- Deploy the new server first, then the new bot processes with `API_BASE` pointing at that server and the same `API_SECRET`. Run exactly one active process per bot token so connections and heartbeats do not interfere. Enable **Server Members Intent** in the Discord Developer Portal for every bot: the process requests that intent at login, and the role whitelist features need it. Discord may have additional requirements for large bots.
- Open **Choose your bot**. An already-installed bot continues to the workspace automatically; multiple matches require a choice rather than a random bot. **Switch bot** opens the deliberate `/select-bot?switch=1` mode. Pick a server and press **Invite** only if the desired bot is missing. Installed rows show **Use bot** instead; invites for a selected server pin that server in Discord. The inviter needs Manage Server. The default link uses the `bot` and `applications.commands` scopes and requests View Channel, Send Messages, Embed Links, Attach Files, Manage Channels, Manage Roles, Use Application Commands, and Send Messages in Threads. Review the permissions for the features you use; for role assignment, the bot's role must be above the role being granted. If you use a custom invite link, make sure its scopes and permissions match.
- Login now requests the `identify` and `guilds` OAuth scopes. Only the user's server IDs and names are stored in the PostgreSQL session; the Discord access token is not stored. The snapshot is used for scanning for at most 24 hours but is not deleted exactly then: the session ends after seven days, can be deleted by logging out, or is replaced on the next login, and expired session rows are cleaned at server startup. Existing sessions need **Reconnect Discord to refresh server list**. Repeat it after joining, leaving or creating a server, or when the snapshot expires; until it is refreshed, membership changes are not visible. If Discord cannot provide the server list, login and manual selection still work, but the server status is not treated as verified. Bot servers outside the user's snapshot are not sent to that user.
- The bot reports join/leave changes and a heartbeat every 30 seconds, plus changes to its own Discord user/member profile. The visible picker checks every five seconds and on return/focus; heartbeats older than 120 seconds are stale. Automatic handoff requires a fresh connected, matching application identity and available membership in the signed-in user's OAuth guild snapshot. The server rechecks committed presence before saving; a user-supplied guild ID cannot extend that snapshot. An invited bot takes priority; otherwise an installed saved choice or a sole matching bot can continue. Command registration/data hydration remain separate health states: pending setup is not another invite and is never described as ready. Offline/stale/mismatched/unavailable reports do not auto-complete.
- Successful selection explicitly saves the authenticated session before returning success and navigating with `location.replace('/dashboard')`; session/database failure keeps the picker retryable. Per-account selection writes are bounded to 30/minute. Selection changes only that user's bot preference, never script bindings, guild permissions, panel ownership or the official-community verification gate.
- Profile data is read-only and field-allowlisted. Avatar URLs are constructed only from validated Discord IDs/hashes on `https://cdn.discordapp.com`, including Discord's actual default-avatar algorithm; arbitrary URLs, invented `#0` tags and branded image-error substitutes are not used. Per-guild appearances are returned only for guilds in the user's snapshot. Unknown/failed profiles stay neutral; there are no per-visit Discord REST identity probes and no token is sent to the browser.
- That status is not a guarantee that every command/button works: Discord can take time to deploy commands, permissions/channels/roles can be missing, and connections or data can change. Test the commands in a server after deploying. Panels/buttons remain owned by their original Discord application. This profile/picker correction does not recreate, move or reset panels. A website selection is not a transfer of Discord messages or script bindings.

## Premium whitelist through roles

- `/premiumwhitelist add` is owner-only. Choose **exactly one**: `user` for one person or `role` for every human member who has that role at the time. The `role` option does not add or change any Discord role. `@everyone` is not accepted.
- This is a snapshot, not an automatic sync: members who gain the role after the command runs are not whitelisted automatically, and Premium that was already granted is not revoked automatically when the role is removed. Run the command again to add new members; use `/premiumwhitelist remove` to revoke access per person.
- Active Premium/Ultra is not overwritten or shortened when a role is selected; expired accounts can be granted again. Storage happens in batches of at most 250 people and every batch must be confirmed by PostgreSQL. If some batches fail or time out, the command reports the confirmed batches; run it again to process the rest.
- To read every member, including offline ones, enable **Server Members Intent** in the Discord Developer Portal for every bot in use. The member list is paged from Discord without relying on the cache; if the list is incomplete, no user is changed. The bot does not need Manage Roles permission to whitelist Premium through roles. Deploy the web/server and bot versions that support batching together (server first), then wait for Discord to update the slash commands.

## Owner-scoped staff roles

- `/manager role role:@Role` lets a script owner delegate a Discord role in that server. Every member holding the role can run the management commands for **that owner's** scripts only: `/genkey`, `/whitelist`, `/revoke`, `/unwhitelist`, `/blacklist`, `/unblacklist`, `/resethwid`, `/resethwiduser`, `/compensate`, `/setuppanel` and `/deletepanel`. No key is generated or redeemed for them; the role itself is the credential. Guild-wide settings stay with the owner and server administrators: `/freemode`, `/cooldownhwid`, `/setwebhook`, `/setlogs`, `/setbuyerrole`, `/deletescript` and `/premiumwhitelist` are not delegated.
- `/manager role role:@Role action:remove` removes it and `/manager role action:list` shows the current delegation. Only the delegating owner can change their own delegation; changing another owner's staff needs a server administrator, who runs the same command with `owner:@User`.
- Plans follow the **owner's** plan, not the staff member's: a Free owner cannot delegate at all, and role whitelists/blacklists require an active paid owner plan, including Super Premium. Limits: at most 10 roles per owner and 200 owners per server.
- The bot sends the actor's role ids with each script list and access request, and the server re-checks the delegation in the same transaction that loads the script, so an edit made in Discord takes effect on the next command. The site never trusts a browser-supplied role list. Bot role IDs are trusted Discord observations, not browser credentials.
- Delegation is stored inside `botconfig[guildId].staffRoles` in the sealed store and is written in a PostgreSQL transaction; a failed write leaves the previous delegation unchanged. Old servers ignore the extra `actorRoles` field, so deploy the new server before the new bot.
- Delegated staff can manage access data (including keys and HWIDs) for those scripts in that guild. This is not source-edit, platform-admin, webhook-setting or guild-wide configuration authority. Only delegate to roles you already trust with that data. Removing a role does not revoke keys that were already issued.

## Guild isolation and Team workspace (3.6.2)

Historical discovery requirements below are superseded by owner-only automatic
discovery in 3.6.23. Guild isolation and delegation restrictions still apply.

- **Guild AND owner:** a management picker, autocomplete or access write requires the script’s associated guild to equal the invoking guild **and** the actor to be the owner or hold a role delegated by that owner in that guild. Being a guild administrator, holding a legacy generic manager role, owning a script in a different guild, or seeing a panel is not a cross-owner/cross-guild grant.
- `/manager role role:@Staff` replaces `/whitelistrole`; use `action:remove` or `action:list` for revocation/listing. Existing saved delegations are retained. The public command is `manager` with subcommand `role`, not `managerrole`.
- A new/unassigned upload is hidden from all guild pickers. Its actual owner explicitly runs `/manager bind script:ID` in the intended server, using the ID shown on Dashboard, or uses the **Link missing script** form in `/setuppanel` (3.6.4). Viewing a picker, selecting/inviting a bot or selecting a script never implicitly binds it. Staff and guild administrators cannot bind someone else’s script. Repeating a bind to the same guild is safe; rebinding a linked script to another guild is refused. This metadata-only operation does not change source timestamps, source versions, keys, HWIDs, protection, loader URLs or platform additions.
- For old null/absent `guildId` records, exactly one owner-matched legacy panel establishes the guild. No matching panel, conflicting panels across guilds, or a panel without a provable owner does **not** create global visibility. The real owner must explicitly bind unassigned/conflicting records. Targeted panel changes and exact-message cleanup persist a single-guild legacy association before removing its final panel.
- Website-owned script lists and key summaries requested by the bot carry the guild. All picker selections re-read committed state. Key generation, grants/revokes/resets, blacklist operations and compensation recheck scope under the scripts/config row locks; targeted panel, buyer-role, cooldown, Free Mode, webhook and bot-deletion writes do likewise. Old panel buttons verify their guild with the website before reading a key, offering a loader, assigning a role or resetting a device. Self-service panel scope is distinct from owner-management scope.
- General/stale config snapshots cannot change staff delegation, panels or buyer-role mappings; a script snapshot cannot move/undo a committed guild binding or Team sharing. Bot config refreshes read committed state even on another replica. Panel quotas read the committed plan/count (including Free counters for Trial); stale plan caches cannot bypass or incorrectly deny creation. Message-deletion events only remove exact committed message IDs in the reported guild. Script deletion clears its panel slots and buyer-role mappings in the same transaction, with the existing delivery/key tombstones intact. The bot’s delayed cookie-game grants use the creator’s freshly fetched roles, not the winner as management actor. Cookie-prize autocomplete uses manager scope, not public panel scope. The unused external extras handler fails closed for old whitelist requests. Legacy internal HWID management resets also require the current actor/guild scope; Discord self-resets recheck the committed panel as well as the key holder and cooldown. Website key-holder self-resets remain separate.
- Team’s Premium page no longer calls an undefined HTML escaper when it renders its first team. Dynamic content uses DOM text nodes, forms have duplicate-submit protection, and network/HTTP/non-JSON/session/timeout errors stop loading and allow retry. Team writes await COMMIT and use committed row locks for quotas/invites/sharing. Premium/Ultra limits, owner-only rename/invite, invite-only membership, member-only reads and script-owner sharing checks remain enforced. Sharing does not change script guild/source freshness.
- Deploy the server and bot together (server first), stop old bot versions and let Discord refresh its registered commands. Tests use real handlers with simulated Discord, JSDOM/browser fixtures and PGlite. They do not prove live Discord behavior or multi-process PostgreSQL concurrency. `API_SECRET` still identifies trusted operator processes; it is never a delegated user credential.

## Team deletion and Discord identity labels (3.6.3)

- `DELETE /api/teams/:id` requires the **committed team owner**, including when the caller is otherwise a platform admin. It locks scripts before teams, removes the team and only its `teamId` links in one PostgreSQL transaction, and publishes success/caches after COMMIT. Failure of either write or COMMIT rolls back both. Script source, encrypted backups, guild bindings, source versions, keys and loader access policy are not deleted or modified. Premium+ Team access rules are unchanged.
- Delete is owner-only in the UI as well, with an explicit destructive-action confirmation. Cancellation sends no request; failures keep the card/drafts and restore controls, including after a refresh during an in-flight delete. The Team asset is versioned so the seven-day static cache cannot keep serving an old controller after deployment.
- Legacy full `teams` snapshots are read-only (internal POST returns 409 before changing caches). Team API reads and internal team refreshes use committed state. Script snapshots preserve the committed sharing field, including its absence after deletion; a new snapshot record cannot invent a team association. Only targeted Team routes may change membership/sharing. All old replicas must still be stopped before rollout; a process that directly overwrites PostgreSQL outside these APIs is a trusted operator, not an untrusted client.
- Team owner/member labels and shared-script bylines use Discord `global_name`/`username`, not personal numeric IDs or custom panel names. OAuth retains both name fields, with an idempotent nullable-column migration; existing usernames remain usable without logging out. Never-logged-in invitees can be resolved through the configured bot's fixed Discord user endpoint, after Team authorization, with bounded concurrency/batch/timeout/cache and rate-limit backoff. No user-directory endpoint or new account is created. If names cannot be resolved, the UI says **Discord member · name unavailable**, never silently substitutes the ID. Membership/ownership IDs stay internal, and the distinct Team ID remains available for invites.
- Names are presentation metadata and are rendered with DOM text nodes, never HTML. They are not unique identity proof or permission grants. Names can be stale until the next login or short lookup-cache expiry; live Discord lookup availability is not guaranteed by simulated tests.

## Discoverable panel linking (3.6.4)

Historical manual-link UI description: 3.6.23 now offers genuinely unassigned
owned uploads directly. No manual bind is required. Existing associations still
cannot be moved or claimed by an unrelated guild administrator.

- The Dashboard's account-wide library is not the Discord guild-scoped catalog. Each card shows its guild-link status with text-only, expandable copy instructions; neither rendering nor copying can change that status. Bot selection/invitation also does not associate scripts.
- `/setuppanel` shows a picker even at zero/one results, with **Link missing script**, **Refresh scripts**, 25-item paging and optional name autocomplete. Unassigned script names are never advertised across guilds. A missing upload is linked only by an explicit owner-submitted Dashboard ID in the intended server, through the existing owner-only API; a picker selection is not an implicit bind. No script source, source revision, keys, HWIDs or loader policy changes during linking.
- Link forms open as the initial Discord response without HTTP/defer; submissions acknowledge before HTTP. Sessions expire after five minutes, are capped and bind actor/guild/channel/application. Concurrent duplicate submits are rejected. Link/COMMIT failures keep a retry path; committed links with failed refreshes are reported distinctly. Selection consumes the token and rechecks the current catalog; final panel persistence rechecks committed scope and the selected owner's quota. Old-version menus expire rather than bypass the new checks.
- These flows do not inspect or automatically repair production script records. A script already bound to another guild remains excluded and cannot be moved by this UI. Stop old bots and refresh Discord command registration on deployment; automated Discord/CDN behavior is simulated.

## Limitations

- Access to paid payloads is checked on the server before delivery and re-checked for every part. A new paid challenge is valid for at most five minutes; the proof is bound to the challenge and HWID, but a proof, a challenge for an old URL that already contains a key, and a delivery grant can all be replayed while valid if they are stolen. Weak legacy keys can also be guessed offline from a captured proof. The HWID comes from the client and can be spoofed; it is not strong proof of device identity.
- Client programs and their decrypted data cannot be hidden perfectly. Native factory
  code is observable at the executor compiler boundary. The image checksum detects
  damage but is not a cryptographic signature. There is no absolute anti-dump,
  devirtualizer-proof, Luraph-equivalence or 100%-compatibility guarantee. See
  [ANTI_DUMP.md](ANTI_DUMP.md) for the actual boundary, not a security-strength label.
- Already-downloaded offline copies and pre-lease running sessions cannot gain
  server revocation retroactively. New Dashboard sessions enforce current leases;
  regenerate standalone output and re-run the current loader in a fresh session.
- The runtime supports normal generalized iteration and visible/raw `__iter`
  metatables where the executor provides the APIs. Locked/decoy metatables without
  raw access, deep `setfenv` caller levels, stack/debug introspection, exact error
  line numbers, very deep tail recursion and overwritten/absent built-ins may
  differ from native Luau. Integer literals require the executor's `integer`
  support; exported module finalization may need `table.freeze`. New syntax can be
  rejected without a source fallback. Guard traps intentionally reject later
  debug/upvalue/registry tampering and may conflict with code that uses those APIs.
- `npm test` covers simulated executors/HTTP, real Luau/WASM and an in-WASM
  PostgreSQL. Those are not production Roblox/Railway or real PostgreSQL replica
  concurrency tests. Verify on the actual executor/device and production rollout;
  do not infer mobile FPS or universal script capacity from microbenchmarks.
