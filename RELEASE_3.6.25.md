# 3.6.25 — Preserve Ultra, authenticated OBF and Backup hardening

**2026-11-23 · guard policy 25 unchanged · KMR2**

## Ultra stays Ultra

Active stored paid entitlements take precedence over the platform-admin default
Super Premium tier. An existing Ultra account stays Ultra, with its stored
expiry and **20 scripts / 30 panels / 30 total OBF uses**. The human aliases
`Ultra Premium`, `ultra-premium` and `ultrapremium` resolve to Ultra too.

The website, committed SQL quota checks and bot fallbacks share this resolution.
Reads do not rewrite accounts, upgrade Ultra, downgrade genuine Super, renew
expiry or reset counters. Admin authority remains independent of the plan;
admins without an active stored paid entitlement retain their default permanent
Super Premium. Existing lower-tier over-cap content is retained.

## New OBF files use client/server authorization

- The server selects a random 256-bit artifact identity and compiles a gate bound
  to it. Client-provided script IDs and legacy gate objects are not authority.
- The compiled payload is KM2-encrypted in the new `obf_artifacts` SQL table,
  separate from Dashboard scripts, their source/history and the legacy build
  registry. An OBF build consumes no Dashboard script slot.
- The encrypted artifact and one normal total-usage charge commit atomically
  under the existing quota lock. A failed compile/transaction delivers no file;
  a rolled-back transaction leaves no artifact or usage charge.
- The downloaded `.lua` is a credential-free online entry loader. Executions use
  existing signed challenge/parts delivery and live runtime leases. Signing
  secrets remain on the server. Missing records, revocation, Maintenance and
  unavailable policy cannot authorize a new execution, including on a replica
  with an old payload cache.
- Owner-scoped build history identifies **Authenticated** and **Older offline**
  files. Owner revocation requires a signed session and same-origin JSON with
  the workspace header. It stops future delivery and normal running clients at
  their next lease check; the existing bounded transient-outage policy remains.
  The UI retains unconfirmed state after a failed revoke and keeps names text-only.
- OBF source, engine and history surfaces use readable Studio canvas colors,
  verified for text contrast and mobile overflow.

**Authorization scope matters:** anyone possessing the random loader URL can
request execution while the artifact is enabled. This is not individual
customer licensing. Use **Dashboard Protect keys/HWID policies** for that.
Authorization controls normal server delivery/execution; it cannot guarantee
resistance to deobfuscation, a modified executor, copied output or inspection of
bytes already delivered to an authorized recipient.

Old offline downloads cannot acquire authentication or revocation retroactively:
**regenerate them after every server replica is upgraded**. Historical legacy
session downloads keep their previous protocol. No original source, build,
account or quota is migrated/reset automatically. Normal OBF quota still applies
to a replacement build.

## Backup navigation and memory work

- Private vault SQL no longer stringifies/copies every customer's scripts, keys
  and bot configuration or occupies the shared-store write queue. Transactions
  retain the SQL ownership/vault locks; cache-mutating operations snapshot only
  the stores they actually change. A pending private download no longer blocks
  the same process's Dashboard navigation behind that queue.
- Leaving/locking the vault aborts pending requests **through response-body
  parsing**, revokes object URLs and clears PIN/ticket/selected-source references.
  Generation checks ignore stale list/save/unlock responses. Browser Back
  relocks before rechecking setup; no secrets enter browser storage. Cancellation
  does not promise rollback of already-admitted server work.
- A separate, reproduced upload bug is fixed: a valid **2 MiB** source previously
  hit the generic **1 MiB** JSON parser and returned **413**. Backup now has a
  bounded parser accounting for JSON escaping, without raising unrelated API
  limits. One backup upload is admitted per process; another receives retryable
  429. Aborting or finishing releases admission. Oversized source is refused
  without saving; exact-limit source downloads round-trip byte for byte.
- Malformed legacy session shapes no longer crash hydration. A session-read
  outage returns a safe, non-cached, retryable **503** without erasing its cookie
  or treating it as a successful anonymous request. Unexpected render failures
  remain **500** for monitoring, but show recovery links rather than a raw
  provider error. The error boundary logs a fixed route class and source
  location, not bodies, source, cookies, OAuth parameters or raw provider details.

**The screenshot's production Backup → navigation 500 has not been reproduced
or causally diagnosed.** Local HTTP/browser navigation succeeds, and the
allocation/upload defects above are independently demonstrated. Those results
do not establish that the original production cause is fixed. No production
log access, account mutation, session purge, secret rotation or data reset was
used to make these tests pass.

### Measured scope, not a GC/FPS promise

The actual transaction-wrapper benchmark uses fictional **1,000 scripts / 5,000
keys / 1,000 guilds**, five samples of 50 vault transactions, against `106ef02`:

| Metric | Baseline | Current |
| --- | ---: | ---: |
| Serialized global-cache snapshot bytes per vault transaction | 879,013 | **0** |
| Median wrapper time per 50 transactions | 162.379 ms | 0.239 ms |

SQL/network, PIN derivation and source encryption are excluded from that timing.
Serialized bytes are not total allocation, RSS or GC pause time. No GC controls
are added to production.

The six-workload official-Luau benchmark also passes its semantic/native-fallback
checks. Unbound compiler statistics/output sizes are unchanged; timings vary and
are not evidence of an engine speedup. At 2,500 retained synthetic closures the
protected retained delta stays **313 KiB** (baseline/current), versus **156 KiB**
raw. There is **no claimed Lua GC repair or private Roblox FPS improvement**.

## Verification

| Check | Result |
| --- | --- |
| `npm test` | **936/936 passed**, no skips/cancellations |
| Disposable PostgreSQL 16: Maintenance + Studio + authenticated OBF + Backup HTTP | **70/70 passed**, including independent final-quota, transfer/backup and commit/rollback races |
| Real Express + signed sessions + executable Luau | Creator auth, owner-only history/revoke, same-origin refusal, anonymous capability delivery, actual HTTP challenge/parts/lease execution, revocation and safe session failure |
| Full browser smoke | **100 page/viewport checks** at 1440 / 768 / 390 / 320 px, zero overflow or uncaught client exceptions |
| New OBF browser flows | **4/4**: capability/legacy disclosures, history failure recovery, failed/confirmed revoke, text-only names, loader download and contrast |
| Studio browser flows | **2/2**, including Backup → Dashboard → browser Back relocking, PIN changes, stale lists, exact download, themes/languages/RTL and permanent transfer |
| Existing browser flows | **4 installed-bot handoff**, **4 Changelog**, **4 Maintenance** retained |
| Static landing build, JavaScript syntax and `git diff --check` | Passed |
| Synthetic wrapper / Luau checks | Snapshot-copy elimination measured; no compiler, Lua-GC or FPS improvement claimed |

The SQL race fixture now accepts either legitimate replica winning its channel
lock and verifies the winner before continuing. The browser waits for the PIN
change's asynchronous list response rather than reading it prematurely. Earlier
fixture failures were corrected without skipping security or data assertions.
Local logs/reports/screenshots remain ignored under `.ui-preview/fix3625/` and
`.ui-preview/screenshots/`; no generated benchmark datasets are committed.

Repeat the independent SQL suite with an explicitly supplied disposable local
Unix-socket PostgreSQL 16 instance on port 5434:

```sh
KINGMOR_TEST_PG_SOCKET=/absolute/socket/directory \
  node --test tests/maintenance.test.js tests/workspace-studio.test.js \
  tests/obf-online.test.js tests/backup-navigation.test.js

node --expose-gc tools/vault-memory-benchmark.js --baseline 106ef02 --iterations 50
node tools/kingmor-gc-benchmark.js --luau /path/to/luau --baseline 106ef02 \
  --calls 1000 --rounds 3 --retained 2500
```

## Rollout and safe follow-up

1. Deploy **3.6.25 to every web/server replica** before generating/distributing
   authenticated OBF files. The new table/index migration is additive and
   idempotent; no data reset or new secret/environment variable is required.
   Older replicas cannot supply this artifact protocol and can still issue old
   offline downloads, so mixed versions are not a completed auth rollout.
2. Restart the configured full bots for consistent stored-tier labels/fallbacks.
   Preserve current identities, the full 33-command bot, Client Secret OAuth,
   customer key/HWID/revocation, personal/admin/Team backups, Changelog and the
   default-OFF Platform Script. Maintenance stays at its saved state; this
   release neither activates it nor automatically publishes a Changelog entry.
3. Regenerate affected OBF files and verify **Authenticated** in Your builds.
   Keep the original source privately. Do not distribute an old offline file
   expecting the new server to revoke it.
4. Retry Backup → Dashboard on the updated deployment. If the error recurs,
   correlate its time with the safe route/source-location server log and service
   health; do not share cookies, PINs, source, SQL credentials or OAuth URLs.
   A database outage must be repaired at the service, not by deleting accounts.

Passing local tests and provider deployment status are not independent proof of
production navigation recovery, live Discord/OAuth repair, hostile-executor
resistance or a Roblox device/FPS result.
