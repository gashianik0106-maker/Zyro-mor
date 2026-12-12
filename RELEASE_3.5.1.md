# 3.5.1 — access, runtime/startup and text-rendering fixes

**Guard policy 20 · KMR2 · code/test results, not production deployment confirmation.**

Historical release. See [3.5.2](RELEASE_3.5.2.md) for the follow-up ~32 FPS report,
actual native-fallback audit and branched-loop fixes; these tables are not current
Roblox FPS measurements.

This is a targeted bug-fix release, not another UI redesign. The report of
100 → 40 Roblox FPS and the Windows screenshot motivated this work; the user's
original script, executor and game session were not available to reproduce that
FPS result. The measurements below are CPU tests, not a promise of 100 FPS.

## Authorization findings and changes

The previous effective Free Mode check ORed every guild's flags. Disabling it in
one guild left keyless access open if a second guild still had `true`. General
full-config writes could also overwrite a newer disable with a stale snapshot.
The API accepted truthy non-booleans and acknowledged an unawaited write. The
new regression first reproduced the cross-guild/stale-write failures against the
old routes; this establishes concrete bugs, not the exact history of a particular
production execution.

- `access-policy.js` defines **one committed policy per script**, independent of
  guild. Only the targeted `/api/freemode/update` transaction changes it. The API
  requires the internal secret, the committed script's actual owner, valid IDs
  and an actual boolean. Enabling requires an active paid plan; disabling remains
  available after a plan expires. Success is returned **after commit** only.
- Both targeted changes and general config snapshots lock the committed config
  row. Snapshots preserve access policy/revisions and legacy flags, as they
  already preserve private webhook destinations. A stale bot/replica cannot
  re-enable access or replace a separately confirmed revision.
- A real mode transition rotates a 128-bit revision carried by challenge,
  delivery and runtime grants. Every single/part request and lease checks the
  effective mode/revision against committed state. Disable → enable cannot
  resurrect an older free grant. Source/key/HWID/reset/blacklist/deletion checks
  remain intact; runtime-only tokens still cannot fetch payloads.
- Neither paid **nor free** bootstraps contain user payload bytes. Free payloads
  now also require the separate online delivery request, closing the permanent
  cached-free-bootstrap path. This deliberately adds a payload request compared
  with the former small free inline delivery.
- The bot awaits the targeted API and validates its acknowledgement. It never
  saves a full access snapshot or offers keyless execution from a guild cache
  after an API failure. The normal copied command stays exactly
  `loadstring(game:HttpGet("URL"))()`; key users retain their preceding key line.

**Migration is intentionally fail-closed:** legacy guild-only Free Mode flags
no longer authorize keyless execution. An owner who still wants a genuinely free
script must explicitly enable `/freemode` again after all servers and bots have
been updated. Do not infer that one old `true` proves current owner consent.

Already-delivered/readable/copied code cannot be recalled from a hostile client.
This patch controls new server delivery and the supported running loader, not a
modified offline copy or every possible executor-side bypass.

## Runtime and startup changes

- Eligible acyclic callbacks use native conditionals with postdominator joins,
  rather than a repeated basic-block dispatch loop. Expansion is bounded; complex
  graphs retain the verified general path and sorted sparse states.
- Verified straight numeric loops use a native `for`, retaining explicit bound
  conversion and fresh capture cells. No API/RenderStepped/Heartbeat wrappers,
  per-frame authentication, or weakened key checks were introduced.
- Native templates compile **once when their first closure is created**, not
  eagerly while loading every unused nested function. Warm callbacks are still
  direct native closures, with no new lazy-call wrapper. Failed factories retain
  the same register fallback, never original source.
- Guard/public authorization **code factories**, not state or authorization
  decisions, are process-cached. Every run receives fresh config, a guard seed,
  signed ticket and committed checks. Three bounded auth variants cover free,
  global-key and legacy URL-key loading. Cross-script/base/token isolation is
  exercised by real Luau tests.
- Repeated specialization passes are skipped once a shared native shape requires
  pooled numeric constants; one-block functions skip an unnecessary CFG pass.
- Stored policy-19 obfuscated builds must rebuild once from their authenticated
  originals to receive the new embedded runtime. Merely changing the outer
  loader cannot improve already-stored native code. Busy/missing/corrupt/oversized
  originals and compilation failure remain fail-closed; `No Obfuscate` stays readable and
  deleted scripts remain tombstoned.

### Paired warm CPU evidence

Node 22.22.3, real `luau-web@1.5.1`, baseline
`e753a87f88034105dffcd3153fcb6977c0416095` (3.5.0), scale 30, seven alternating
paired samples per build, three independent randomized builds. All native/source
results match; all workload prototypes actually use the native path. The last
two cases model 20 listeners and a branched 32-object frame scan, not Roblox APIs.

| Workload / calls per sample | Run 1 before → after ms | Run 2 ms | Run 3 ms | Median paired CPU reduction |
| --- | ---: | ---: | ---: | ---: |
| Arithmetic / 750 | 58.29 → 31.11 | 58.53 → 30.23 | 60.38 → 31.16 | 48.34% |
| Frame helpers / 120,000 | 542.03 → 524.42 | 517.34 → 499.76 | 527.56 → 497.61 | 3.40% |
| API-like calls / 600,000 | 477.00 → 477.13 | 474.61 → 473.46 | 481.73 → 482.32 | −0.03% |
| Event callback / 600,000 | 85.43 → 66.64 | 85.39 → 66.54 | 85.50 → 67.11 | 21.99% |
| Table iteration / 30,000 | 51.53 → 51.06 | 51.27 → 51.41 | 51.15 → 51.00 | 0.29% |
| Property updates / 600,000 | 333.86 → 289.44 | 327.92 → 284.43 | 335.49 → 286.62 | 13.30% |
| Signal fanout / 60,000 | 426.94 → 341.15 | 458.17 → 368.25 | 483.89 → 381.50 | 20.09% |
| Branched frame scan / 60,000 | 766.98 → 769.99 | 824.67 → 798.18 | 786.90 → 788.33 | −0.18% |

The unchanged cases are deliberately included. Branch-heavy loops still have
real overhead; protected callbacks remain slower than unprotected native source.
These improvements do **not** establish that the reported Roblox FPS drop has
been completely eliminated on that user's script/device.

### Startup, bytes and capacity evidence

Three runs, seven paired samples per run, same baseline:

- Warm-process **paid bootstrap generation**: medians
  **201.077 → 13.977**, **195.396 → 13.788**, **206.143 → 14.569 ms** (~93% less
  server generation CPU). All samples use a fresh script ID and ticket. This
  excludes database/network time. Cold generation is **not** consistently faster:
  414.189 → 458.031, 453.349 → 456.254, 430.343 → 425.923 ms.
- A 10,389-byte deferred library with 122 native templates compiles **122 → 2**
  templates at initialization: **75.406 → 48.371**, **73.400 → 52.177**,
  **79.199 → 49.608 ms** (29–37% less). All 120 deferred callback results are
  checked later. The remaining compilation cost moves to closure creation; it
  is not eliminated or added to every callback invocation.
- Eager 300-callback library output: 3.5.0 **27,317–27,793 B**, current
  **27,616–27,948 B**. Paired initialization remains slightly slower:
  25.629 → 26.245, 24.289 → 24.589, 25.398 → 26.283 ms. Other fixtures vary by
  approximately 0–2.1% in output size; tiny initialization timings are noisy.
  No universal startup speedup, output shrinkage or zero-overhead claim.
- Current isolated capacity run: **1,992,396-byte source / 25,500 callbacks**.
  Obfuscator: 1,007,994 B output, 3,972 ms build, 294 MiB sampled worker RSS,
  1,347 ms execution. Protect: 1,019,962 B, 4,053 ms, 293 MiB RSS, 1,663 ms.
  Both results `[25500,2,12752,25503,6]` match source. This is one synthetic run
  with a 256 MiB old-space heap (not an RSS cap); Protect uses a synthetic policy-20
  permit, not production auth/network. It is not a 256 MiB container guarantee.

Reproduce (keep the baseline commit available):

```sh
npm test
npm run benchmark:kingmor -- --baseline e753a87 --scale 30 --json .ui-preview/warm.json
npm run benchmark:startup -- --baseline e753a87 --json .ui-preview/startup.json
node tools/kingmor-size-benchmark.js --baseline e753a87 --json .ui-preview/size.json
node tools/kingmor-capacity.js --json .ui-preview/capacity.json
npm run preview:ui
# In another shell; optional browser setup is in UI_PREVIEW.md:
npm run test:ui
```

## Windows text and validation

Self-hosted, pinned Inter/JetBrains Mono binaries use private `Kingmor UI` /
`Kingmor Code` CSS aliases and **URL-only** font sources, never a locally installed
`Inter`. The screenshot shows symbol-font glyphs; an installed-font collision is
consistent with that symptom but was not inspected on the user's machine.
Licenses/checksums are in `fonts/README.md`. Blocked downloads fall back to normal
text fonts; static Pages subpaths and nested application routes are covered.

Validation: **441/441 tests**, including PostgreSQL-compatible PGlite persistence,
real Luau free/paid loaders, bot picker/acknowledgement paths, stale replica
snapshots, cached and in-flight free deliveries, revocation/revision rotation,
key/HWID/deletion and compiler/native/fallback regressions. Chromium passed
**64 route/viewport combinations**, desktop/mobile interactions, downloaded glyph
inspection despite a simulated colliding `Inter` face, and blocked-font fallback.
No horizontal overflow or uncaught client exceptions. These are local tests,
**not** actual Windows-installed-font, live Discord, real Roblox FPS, or production
multi-replica deployment validation. Ignored evidence lives in
`.ui-preview/evidence/kingmor-351-reviewed-*`, the final test logs and
`.ui-preview/smoke-report.json`.

## Rollout

Deploy **all web replicas together**, then update/restart every bot process.
Keep `API_SECRET` and existing database/source envelopes unchanged. Confirm
`/health` reports 3.5.1, `/ready` is healthy, a current paid loader refuses missing
and wrong keys/HWIDs, and `/freemode disable` denies across guilds and cached
bootstraps. Explicitly reconfirm intentionally free scripts with the updated bot.
Existing obfuscated scripts rebuild once on demand; use a disposable owned test
script for rollout checks, **never restore a deleted production ID**.

Do not describe a Git commit, passing local tests, a PR merge, or the previous
release's successful build checks as proof this patch is running in production.
