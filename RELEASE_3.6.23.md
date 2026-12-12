# 3.6.23 — Kingmor Studio, private backups and easier delivery

**2026-11-23 · guard policy 25 · KMR2**

Kingmor gets a new white-and-accent Studio workspace, easier mobile delivery,
owner-verified Discord discovery, deliberate script transfers and a PIN-locked
archive for original source. The complete 33-command panel bot is restored;
upstream compiler/runtime changes are preserved.

## What changed

- **New Studio:** a desktop side rail, contextual pages, script cards and a
  five-section mobile dock. Backup sits directly after Account. Profile offers
  eight white/accent themes, independent of the existing Discord embed palette.
- **English by default:** a language selector beside the Discord profile offers
  Arabic (RTL), Indonesian, Spanish, Malay, Brazilian Portuguese, Polish,
  French, German, Japanese, Korean and Turkish. Curated interface phrases use
  local dictionaries with English fallback; private names, keys and sources
  are not translated. Self-hosted multilingual fonts work without a font CDN or
  a suitable installed platform font. English bot/release copy remains default.
- **📱 Mobile View:** Get Script includes a button returning the same authorized
  loader as private plain text, without backticks/code fences. Access is checked
  afresh; an old button cannot retain expired/revoked/blacklisted access.
- **`/keydrop`:** choose an actually owned script with a live panel in the current
  server. The bot posts 1–10 as individual public messages, then one saved,
  redeemable key for that panel. Channel reservations work across server
  replicas, key creation is idempotent, and an uncertain final Discord response
  cannot revoke a key that may already be public. First successful redeem wins.
- **No bind prerequisite:** genuinely unassigned uploads appear directly for
  their verified Discord owner. Selecting one for panel setup commits its first
  server association. Existing associations never silently move; guild owners,
  unrelated administrators and delegates cannot claim another person's upload.
  Established current-guild delegation still works. The older manual link path
  remains compatibility/support tooling, not required onboarding.
- **Consistent notices:** user and role whitelist announcements have the same
  wording and layout, with only the target changed to a role mention. Equivalent
  panel access/redeem flows use consistent, Luarmor-inspired English messages;
  this is not a claim of full Luarmor compatibility.
- **Permanent Transfer:** each script has a Transfer action accepting a unique,
  registered Kingmor login username. The warning explains loss of ownership;
  both UI and PostgreSQL enforce a five-second wait. Confirmation rechecks the
  owner, recipient, revision and quota. Customer keys survive; old guild/panel,
  Team/project and private webhook capabilities detach, and Free Mode is turned
  off with a fresh access revision. Source/version ownership moves only after
  COMMIT. Former-owner source/key reads and key mutations recheck committed
  authority, including across replicas.
- **Backup vault:** manually save an owned script's original or upload a source
  file, then download that original later. A 6–12 digit PIN is required before
  creation/access; entering the tab starts locked. The vault uses async bounded
  scrypt, PIN-wrapped random keys and AES-256-GCM source copies. PIN change keeps
  copies and revokes old tickets; deliberate reset requires the current PIN and
  deletes only that personal vault. Forgotten-PIN help directs users to the
  Kingmor owner in the official Discord, without a PIN-reveal back door.
- **Shared quotas:** Free/Trial **3 scripts / 5 panels / 5 total OBF uses**;
  Premium **10 / 15 / 15**; Ultra **20 / 30 / 30**; Super Premium has no commercial
  count caps and includes all paid-plan commands. Unknown plans fail closed to
  Free; admin entitlements and read-only bot fallbacks retain Super Premium.
  Owner-only/admin-only commands do not become available to everyone. Technical
  request/compiler/file/batch/retention limits remain; over-cap data is retained.
- **Polish:** readable light composer/settings surfaces, robust transfer retry
  controls, memory-only vault tickets/file state, stale-list response guards,
  Arabic/CJK heading and label
  glyph coverage, RTL ratio order, and a non-moving retry button on mobile.

## Measured performance fix — not a blanket FPS promise

The native planner's arbitrary 150-register prefilter sent a valid large hot
callback to instruction-by-instruction VM dispatch even though the existing
lowerer could fit it safely. Admission now allows up to 200 registers, still
subject to the unchanged lowerer's actual locals/operand/call-scratch budget.

Paired `luau-web@1.5.1` results against base
`0020bab9152efd653803f9d60618c25b5f7709e4`, seven warm-sample medians:

| Workload | Raw Lua | Base | 3.6.23 | Interpretation |
| --- | ---: | ---: | ---: | --- |
| Valid 160-live-local callback, 5,000 calls | 11.43 ms | 1,199.09 ms | 14.01 ms | 98.83% less CPU for this workload; interpreted prototypes 1 → 0 |
| Branched numeric scan | — | 83.40 ms | 84.56 ms | Small regression, not a win |
| Nested polling loops | — | 63.48 ms | 63.73 ms | Essentially unchanged/slightly slower |

All fourteen paired workloads returned matching values, with no current native
compiler failures. KMR2 layout/opcode diversification, pooled encrypted strings,
verified register fallback, online Dashboard key/HWID/revocation checks and
worker/input/template ceilings are retained. There is no original-source
fallback, monitoring removal, forced GC or new per-frame wrapper.

Startup was mixed: cold bootstrap 398.819 → 360.422 ms, process-warm bootstrap
14.772 → 15.931 ms, and 122-template library initialization 39.664 → 34.191 ms.
Six official-Luau GC/closure workloads ranged from a 1.616% regression to a 4.333%
paired CPU improvement. Ten thousand retained closures remained 1,250 KiB
protected versus 625 KiB raw. No general memory/GC improvement is claimed.

These are synthetic CPU/retained-memory measurements, not Roblox/device FPS,
network or database measurements. The private Windows LiquidHub FPS/line-38
issue remains unverified; this release does not claim that it is fixed. Saved
policy-24 Kingmor payloads rebuild to policy 25 from their authenticated original
so they can receive the admission fix. Busy/missing/corrupt/oversized originals
or compilation failures never trigger a retired/weaker source fallback.

Reproduce with Node 22 and the existing development dependencies:

```sh
npm test
node tools/kingmor-benchmark.js --baseline 0020bab --scale 5 --json .ui-preview/performance-3.6.23.json
node tools/kingmor-startup-benchmark.js --baseline 0020bab --json .ui-preview/startup-3.6.23.json
# Supply an official Luau CLI binary; do not execute private source unrestricted.
node tools/kingmor-gc-benchmark.js --baseline 0020bab --luau /path/to/luau --json .ui-preview/gc-3.6.23.json
```

## Verification and rollout boundary

- Full local regression suite: **881 passed**, no failures/skips.
- Real PostgreSQL 16.2, independent replica sessions: **24 passed**, including
  transfer last-slot races/rollback, create/reset/revoke ownership races, vault
  lockout, keydrop reservation and single-winner redeem.
- Read-only fictional browser preview: **92 page/viewport checks** at 1440,
  768, 390 and 320 px; two complete desktop/mobile Studio flows, four bot-handoff
  flows and four Changelog flows. Theme/language persistence/rollback, actual
  rendered Arabic/Japanese/Korean glyphs, transfer delay/retry, vault wrong-PIN,
  exact original download, PIN change/reset and lock-on-entry are covered.
- Static landing build and JavaScript syntax checks pass. Existing Client Secret
  OAuth (`keep_secret`), confirmed main identity, actual Discord profiles,
  installed-bot handoff, compact Admin-published Changelog, panel sender/avatar,
  encrypted ten-backup features and default-OFF Platform Script are retained.
- Browser and Discord tests use mocked transport; they are **not** a live
  Discord/Railway/OAuth deployment verification. Production login's earlier
  credential issue is not declared fixed. Maintenance remains disabled by the
  existing upstream policy, not newly enforced by this release.

Deploy the server/schema to every replica first, then restart the full bot and
stop old bot/server writers. Startup migrations are idempotent; no data reset,
secret rotation, manual quota patch or panel recreation is needed. Existing
Changelog publication stays an explicit Admin action, not a side effect of
merging or deployment. See `SECURITY.md`, `KINGMOR_ENGINE.md`, `ANTI_DUMP.md` and
`APPLY_SERVER_LIMITS.md` for limits and security details.

## Safe next improvements

- Opt-in, source-free runtime timing diagnostics to distinguish startup, hot
  callbacks and executor/device costs before making broader FPS claims.
- Broader human-reviewed translations and contrast/keyboard accessibility checks.
- A user-visible transfer receipt/history and clearer archive storage reporting,
  without weakening owner checks or adding a forgotten-PIN decryption bypass.
