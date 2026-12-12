# 3.5.3 — heterogeneous-library native admission

Historical release. The subsequent user report is **50 FPS protected versus
about 100 FPS raw**, still not fixed; [3.5.4](RELEASE_3.5.4.md) continues with
capture/iterator allocation and generated-size reductions. Measurements below
remain the original 3.5.3-versus-3.5.2 evidence, not new FPS/device results.

**Guard policy 22 · KMR2 · actual supplied-source investigation, not a measured Roblox FPS recovery.**

After 3.5.2 the user still reports about **100 FPS raw / 30 FPS through Dashboard
Kingmor on Windows**. The affected original, **699,876 bytes**, has now been
provided and investigated. The executor/version and an in-game frame profile
remain unavailable. Do not describe the reported FPS drop as resolved.

## Demonstrated defect

The complete source needs **1,228 distinct native factory shapes**, not merely
many label variants sharing one factory. The old planner admitted only **1,024**,
then silently assigned **204 otherwise eligible functions** to register dispatch.
These include a recurring render callback and input/UI handlers instantiated
multiple times. Rejected-compiler warnings do not identify this situation: the
executor's compiler was never asked to compile those budget-excluded functions.

The remaining **two large one-shot initializers** independently exceed the
native instruction/register limits. They remain interpreted intentionally; this
patch does not remove the verified fallback or pretend all functions are native.
Counts below include the Dashboard script-bound authorization gate.

Static inspection also found that the script's FPS-cap feature requests **120**
and its cleanup can restore the previously saved cap. No new 30-FPS cap is added
by Kingmor. This does not establish the user's previous executor cap or settings.

## Change and limits

- Increase the secondary **shape-count bound to 4,096**, while retaining the
  primary **2 MiB aggregate native-template byte budget**. Do not raise the
  source/output limits, build-worker heap or compiler deadline for this fix.
- Emit only the core primitive bindings actually used by a native body, plus
  the environment setter. Emit the pack/select helper only for an open list
  construction that needs it. This removes repeated factory boilerplate and
  initialization work, not protection. These bindings remain outside warm calls.
- Retain lazy per-template compilation, numeric specialization, factory sharing,
  randomized KMR2 layout, encrypted source string constants and the exact
  register fallback. No original-source fallback, per-frame wrapper or runtime
  re-optimization monitor is introduced.
- Report `nativeCandidateTemplates`, `nativeBudgetFallbackPrototypes`,
  `nativeIneligiblePrototypes`, `nativeTemplateLimit` and
  `nativeTemplateByteLimit` alongside existing statistics. Ineligible includes
  intentionally skipped tiny/cold roots and explicit `native:false`; these
  counters alone do not establish executor compilation success.

For the complete upload, fixed seed `25` repeated 32 times, baseline main merge
`24e7721045264d1569ebe76c6fe03ffa0d73b5e7`:

| Metric | 3.5.2 | 3.5.3 |
| --- | ---: | ---: |
| Admitted templates | 1,024 | 1,228 |
| Template bytes | 1,761,646 | 1,933,111 |
| Native prototypes | 1,330 | 1,534 |
| Eligible prototypes excluded by budget | 204 | 0 |
| Other interpreted prototypes | 2 | 2 |
| Protected output bytes | 1,554,957 | 1,591,111 |

The output is **2.33% larger** because more functions now have native templates.
All 1,024 baseline and 1,228 current template texts were separately accepted by
the real Luau compiler. The supplied source, IR, generated factories, output and
Roblox mock remain ignored/private, not public regression fixtures.

## Whole-source offline execution

The **entire supplied source** initializes in deterministic, inert Roblox API
stubs, not just extracted arithmetic. File/download/executor I/O is disabled;
no URL in the upload was fetched. The default/empty mock game creates **2,811
instances** and **1,474 active event connections** in both raw and protected runs.
No real game world, player character, saved user configuration or enabled-feature
matrix is represented. A mock cannot reproduce Roblox/GPU/scheduler/executor
cost, and must not be converted into an FPS claim.

Runtime: official **Luau 0.748** source tag, locally built native CPU CLI, `-O1`,
without `--codegen`. The original source and each complete protected artifact run
in separate fresh processes. Three rounds rotate candidate order; each performs
1,200 warm-up frames, then seven timed samples of 6,000 simulated frames. The
input scenario additionally fires eight mouse-movement events per frame.

| Scenario / 6,000 frames | Raw ms | 3.5.2 ms | 3.5.3 ms | Paired CPU reduction |
| --- | ---: | ---: | ---: | ---: |
| Default frame callbacks | 119.98 | 185.64 | 158.33 | 17.22% |
| Frame + input dispatch stress | 1,167.03 | 1,979.43 | 1,238.53 | 37.43% |

Times are medians of the three seven-sample medians. Reduction is the median of
per-round paired reductions, not the ratio of the displayed aggregate medians.
Timings include the mock's own API/scheduler cost. They are not Roblox frames,
Windows measurements or a recreation of the user's active feature/settings mix.

Every raw/baseline/current group matches its mock UI/property digest, instance
count, callback count, remaining task count and FPS-cap value. There are **zero
uncaught mock errors, zero native factory failures through the end of warm
execution, and zero attempted network fetches**. Both native and interpreted
paths execute; auditing does not wrap returned warm callbacks.

Startup remains costly: idle-run median parsing/decode/initialization is
**52.66 ms raw / 678.84 ms baseline / 665.61 ms current** in this harness. There is
no meaningful demonstrated startup recovery. The two large initializers, native
factory construction/compilation, decoding and real executor/game behavior still
need attention if startup or FPS remains poor on the user's device.

## Regression and rollout

Final complete suite: **475/475 tests passed**, 385 top-level, **95.355 s**,
zero failures/cancellations/skips. All **13 modified/new JavaScript files** pass
syntax checks; landing generation and `git diff --check` pass. The existing
key/HWID, Free Mode disable/cache, revocation/deletion, No Obfuscate, glyph/font
and UI source regressions are included. No new browser matrix was run: this
patch does not change layout, assets or fonts.

The actual upload also builds through the real isolated server worker in both
standalone and Dashboard modes under the existing **256 MiB old-space / 2 MiB
semispace / 45 s** settings. Sampled builds take **6.839 / 5.877 s**, with
**178.48 / 156.47 MiB** peak sampled RSS, respectively; both have zero native
budget exclusions and the same two oversized initializers. This is one local
capacity sample, not a worst-case memory/container or device guarantee.

All 13 existing warm fixtures remain semantically equivalent with zero initial
native audit failures. A short first pass had arithmetic/nested CPU outliers;
three longer seven-sample reruns give median paired changes of **1.19% slower**
for arithmetic and **0.68% slower** for nested polling, not a general speedup.
All 30 native warm bodies across those fixtures have identical pre-layout source
hashes before/after; the changed bindings are outside them. The outlier logs are
retained. The 1,992,396-byte / 25,500-callback capacity fixture also passes both
flows (287 / 285 MiB sampled RSS, **not** a 256 MiB total-RSS promise). Public
auth bootstrap generation remains mixed: 516.708 → 520.087 ms cold and
16.302 → 15.936 ms warm in one seven-sample run. A deferred 122-template library
shrinks 61,230 → 44,810 bytes and initializes in 57.734 → 36.187 ms locally;
this does not contradict the supplied upload's remaining startup cost.

New independent regressions build **over 1,024 genuinely different factories**
followed by a frame callback, execute real native factory audits and repeated
warm calls, exercise both count and byte admission boundaries, retain correct
register results at an exhausted budget, verify diagnostics/explicit VM mode,
and verify compact helpers, environments, floor division and open-list nil holes.
The private upload is not copied into these tests.

1. Deploy all web/compiler replicas and bot processes on **3.5.3**. Verify
   `/health` version and `/ready`; successful deployment automation alone does
   not identify every replica or prove compatibility with the user's executor.
2. Policy **22** rebuilds stored compiled policy-21 (and older) payloads once
   from their authenticated saved original. Source revision/metadata publishing
   stays atomic and fail-closed. Tests replace stored policy-20/21 error sentinels
   before execution without restoring or re-uploading a script.
3. Paid key/HWID checks, committed Free Mode access revisions, source/deletion
   checks, online leases, owner access choices and authorized No Obfuscate remain
   unchanged. Policy-21 permits cannot authorize a current compiled payload.
   Keep `API_SECRET` unchanged; do not restore a deleted script as a test.
4. Regenerate saved standalone files. Test the current Dashboard loader once in
   a fresh/rejoined game session, separately from raw code. Re-execution can
   stack the script's own callbacks; cancelling a lease cannot safely remove them.
5. Obtain the Windows executor name/version, any compatibility warning and a
   same-game raw/protected frame profile before declaring the FPS issue fixed.

Public reproductions:

```sh
node --test tests/kingmor-native-budget.test.js
npm test
npm run benchmark:kingmor -- --baseline 24e7721 --scale 10 --json .ui-preview/warm.json
npm run benchmark:startup -- --baseline 24e7721 --json .ui-preview/startup.json
node tools/kingmor-capacity.js --json .ui-preview/capacity.json
```

Private whole-upload evidence is in `.ui-preview/liquid/`: `profile-plans-before.json`,
`profile-plans.json`, `template-audit-before.json`, `template-audit-current.json`,
`build-{before,current}.json`, `whole-source-benchmark.{json,log}` and per-process
logs. General validation evidence is under `.ui-preview/evidence/kingmor-353-*`.
