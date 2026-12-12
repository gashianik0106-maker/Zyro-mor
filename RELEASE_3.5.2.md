# 3.5.2 — native fallback and branched frame-loop fixes

**Guard policy 21 · KMR2 · not a measured Roblox FPS recovery.**

Historical release. The original source was supplied after this release; see
[3.5.3](RELEASE_3.5.3.md) for the demonstrated heterogeneous-template count cliff,
whole-source offline investigation and subsequent policy-22 rollout.

The follow-up screenshot still shows about 32 FPS after 3.5.1. GitHub's Workers
and Pages checks for the 3.5.1 main merge completed successfully. That establishes
those deployment automations succeeded, not which script/executor/session the
screenshot used. At release the affected original source and executor had not
been provided; no claim of resolving its 100 → 32 FPS drop was justified.

## Reproduced problems

1. **A planned native callback could actually execute in the interpreter.**
   A global store started with `(G and G(1) or E)[key]=value`. Without an explicit
   statement boundary, Luau could parse it as a continuation call of the previous
   assignment and reject the template. The runtime silently restored register
   code, despite positive `nativePrototypes` metadata. The global-frame fixture
   reproduces one compiler failure in all three archived 3.5.1 builds and none
   after this fix. Global stores are now explicitly delimited with `do … end`.
2. **Branches inside loops still repeatedly dispatched on a state variable.**
   3.5.1 optimized acyclic branches and straight loops, not nested/branched loops.
   The new `kingmor-flow.js` reconstructs single-entry/exit lexical regions from
   verified IR, removes backedges for postdominator analysis and emits structured
   native numeric/iterator/while/repeat loops and conditionals. It handles
   break/continue, early returns, yields, fresh captures and iterator nil holes.
   Extra entries, overlapping regions or an expansion-budget failure retain the
   general verified path; no user effects or authorization checks are discarded.
3. **Whole-function native cliffs.** More than 3,000 IR instructions, 96 blocks
   or 140 scalar constants could send an entire otherwise eligible callback to
   register dispatch. Hot planning is now bounded at 12,000 instructions / 512
   blocks. Frequently used constants fit the existing scalar budget; the rest
   use the encrypted `K[n]` pool rather than exposing strings or rejecting the
   callback. Register/call-window limits, template sharing and the 1,024-template /
   2 MiB template budget remain. Large acyclic, one-shot library roots retain the
   old compact plan; their nested callbacks receive the wider limits. A top-level
   loop is not incorrectly classified as a cold initializer.

The established straight-loop lowering is preserved where there is no inner
control flow to restructure. This avoids adding new machinery to an already
optimized numeric loop. No RenderStepped/Heartbeat hooks, per-frame checks,
callback wrappers, background scans or extra recurring tasks are introduced.

## Detect actual native fallback

- Runtime compiler/factory rejection emits at most one concise console notice
  **per image**, not per callback invocation:
  `[Kingmor] Slow compatibility fallback: native compiler unavailable or rejected`
- The notice does not expose source, keys, script IDs or compiler input. A missing
  or throwing `warn` cannot break execution. Compatibility still executes only
  verified register code, never the original upload as a fallback.
- Metadata adds `nativeStructuredPrototypes` and `nativeBlockDispatchPrototypes`.
  These are compile-time counts for the entire image, including initializers;
  they are not proof that an executor accepted every factory or that a specific
  function runs each frame. A cold initializer can legitimately use dispatch.
- Loader tests now audit real template compilation and factory creation, including
  public guards/auth and global-writing payloads. Positive metadata alone no
  longer passes that regression. The benchmark audits initialization only and
  returns native closures directly, without wrapping timed callback invocations.
- In the Luau/WASM test environment, assigning `nil` reveals its inherited JS
  compiler again. Missing-compiler fixtures now use a non-callable shadow so they
  actually exercise unavailable native compilation rather than a hidden success.

## Paired warm CPU evidence

Baseline **`7235ffefe41c9c06a92e7136343217a140a5f32c` (3.5.1)**, Node 22.22.3,
real `luau-web@1.5.1`, scale 30, three randomized builds, seven alternating paired
samples each. Candidates share the VM/API implementations but have separate
writable environments so global state cannot leak between them. All results
match raw Luau. Current templates actually create native closures and show zero
compiler/factory failures in every workload.

| Workload / calls per sample | Run 1 before → after ms | Run 2 ms | Run 3 ms | Median paired CPU reduction |
| --- | ---: | ---: | ---: | ---: |
| Arithmetic / 750 | 31.07 → 37.55 | 32.00 → 32.63 | 29.39 → 29.38 | −1.95% |
| Frame helpers / 120,000 | 518.94 → 516.56 | 559.94 → 555.22 | 507.50 → 502.32 | 0.84% |
| API-like calls / 600,000 | 520.88 → 526.42 | 525.69 → 540.64 | 523.22 → 525.15 | −1.06% |
| Event callback / 600,000 | 71.01 → 70.44 | 69.12 → 69.32 | 67.32 → 66.66 | 0.80% |
| Global frame state / 150,000 | 475.05 → 108.65 | 474.41 → 105.28 | 468.92 → 108.11 | 77.13% |
| Table iteration / 30,000 | 51.48 → 51.45 | 50.72 → 51.09 | 53.84 → 54.52 | −0.74% |
| Property updates / 600,000 | 303.67 → 307.34 | 284.52 → 284.41 | 290.61 → 292.63 | −0.70% |
| Signal fanout / 60,000 | 341.66 → 341.02 | 352.38 → 355.26 | 341.00 → 344.60 | −0.82% |
| Historical branched scan / 60,000 | 823.08 → 584.86 | 796.26 → 559.07 | 805.35 → 558.91 | 29.79% |
| Sustained branched scan / 60,000 | 1,111.42 → 761.17 | 1,025.78 → 743.88 | 981.57 → 714.43 | 27.48% |
| Branched numeric scan / 60,000 | 1,449.07 → 675.81 | 1,427.25 → 648.00 | 1,350.64 → 626.48 | 53.62% |
| Nested polling loops / 60,000 | 1,712.62 → 426.70 | 1,588.83 → 433.00 | 1,575.69 → 422.11 | 73.21% |
| Large branch callback / 750 | 263.16 → 6.13 | 268.81 → 6.07 | 262.09 → 6.08 | 97.68% |

The historical scan eventually stops updating visible objects; it remains only
for continuity. The sustained scan resets positions and still returns **21**
visible entities after every timed sample. The large callback rotates the
selected branch, contains 3,478 callback IR instructions / 154 constants, and
reproduces the old planned interpreter fallback (one initial native closure)
versus two actual native closures now. Its extreme gain is **not a general 98%
speedup**. The global case instead reproduces an unplanned compilation failure.

**Substantial cost remains versus unprotected Lua.** Current/source CPU ratios
are 1.74–1.76× for the sustained scan, 2.33–2.64× for the numeric scan, 1.32–1.48×
for nested polling, 2.16–2.19× for the large callback and 9.47–10.03× for global
frame state (dynamic environment semantics remain intact). Other fixtures have
no reliable new gain; the first arithmetic run regressed despite retaining the
same straight-loop path. These are CPU microbenchmarks, not game frame time,
network latency, executor profiling or a guaranteed user-visible FPS increase.

Final cold-root planning was checked with fixed-seed image hashes: **all 13 warm
workload images/template byte counts remain identical** to the reviewed builds.
Only the extra, cold-only library initializer template was removed. Final size,
startup, capacity and complete tests were rerun after that planning adjustment.

## Startup, size and capacity tradeoffs

Three final runs, seven paired samples each, same 3.5.1 baseline:

- Warm paid-bootstrap server generation: **13.456 → 13.751**, **12.661 → 12.634**,
  **18.288 → 15.770 ms**. The process cache remains; there is no claimed new
  93% reduction over 3.5.1. Cold generation varies **433.529 → 491.116**,
  **444.652 → 494.315**, **508.407 → 475.940 ms**, not a consistent improvement.
- Deferred-library initialization: **43.775 → 46.609**, **44.195 → 43.925**,
  **47.924 → 45.696 ms**. Both versions compile two initial templates out of 122;
  all 120 deferred results are checked later. No consistent new startup gain.
- Eager 300-callback library: **27,583–28,102 → 27,914–28,157 bytes**;
  paired startup **26.396 → 25.103**, **24.891 → 24.660**, **24.390 → 24.499 ms**.
  The cold-root restriction avoids an experimentally rejected extra ~5–6 KiB
  initializer template and ~6 ms startup penalty, without slowing its callbacks.
- Sustained scan: **19,526–19,551 → 19,698–19,705 bytes**, startup about 6–7 ms.
- Large callback: **22,834–22,981 → 29,238–29,347 bytes** and paired startup
  **14.884 → 22.909**, **14.489 → 21.490**, **15.185 → 22.446 ms**. Its build
  costs **219–244 ms** versus **33–45 ms**. More compile/initialization work and
  bytes are deliberately traded for far less recurring callback work. No
  universal size, cold-start or compile-time improvement is claimed.
- One final 1,992,396-byte / 25,500-callback capacity run: Obfuscator
  **1,009,327 B / 4,328 ms build / 292 MiB sampled worker RSS / 1,482 ms execute**;
  Protect **1,020,630 B / 4,531 ms / 292 MiB / 1,724 ms**. Both return
  `[25500,2,12752,25503,6]`. The worker has a 256 MiB old-space limit, not an RSS
  cap; Protect uses a synthetic policy-21 permit, not live authorization. This
  does not establish a 256 MiB container or real Roblox capacity guarantee.

## Validation and rollout

Final complete rerun: **469/469 tests passed**, 380 top-level, **86.664 s**,
zero failures/cancellations/skips. Syntax checks and landing generation passed.
Coverage adds nested loops, signed/string bounds, changed induction variables, fresh cells,
wide/captured iterators, early/unreachable exits, yields/reentrancy, extra-entry
fallback, varied layouts, a deterministic 24-program mixed-loop corpus, large
callback cliffs, overflow-constant privacy, cold-root planning and real loader
native audits. Existing access, HWID/key, cached-free-disable, stale snapshots,
No Obfuscate, deletion, font and UI regressions remain mandatory.

1. Deploy **all web/compiler replicas** on 3.5.2 together. Check `/health`
   version and `/ready`; successful CI/build automation alone does not prove
   every user-facing replica or a separate bot service is current.
2. Policy **21** forces stored policy-20 compiled Protect payloads to rebuild
   once from their authenticated original at delivery. A regression stores an
   old-payload error sentinel and proves it is replaced before execution. The
   revision changes atomically; failed/missing/busy rebuilds remain fail-closed.
   Explicit No Obfuscate source is not automatically re-obfuscated.
3. Keep `API_SECRET`, keys, source envelopes, owner-confirmed access revisions,
   loader commands and bot commands unchanged. No additional Free Mode
   reconfirmation is needed for a valid canonical 3.5.1 policy. The 3.5.0 legacy
   guild-only migration still intentionally requires owner confirmation.
4. Saved standalone files must be regenerated. Fetch the current loader and
   test **once in a fresh/rejoined game session**, separately from the raw
   source. Re-executing an arbitrary script can stack its own connections/tasks;
   cancelling a Kingmor lease does not safely discover/remove user callbacks.
5. Capture original-vs-protected FPS/frame CPU on the same game/device/settings,
   executor/version, source/build and session conditions. Share original source
   without credentials and any compatibility notice before diagnosing the
   user's remaining FPS problem. Never restore a deleted script as a test.

Evidence is ignored under `.ui-preview/evidence/kingmor-352-*`: `reviewed-warm-*`,
`cold-planning-invariance.log`, `final-{size,startup}-*`, `final-capacity.*`,
native/loader audits and the complete test log. Reproduce with:

```sh
npm test
npm run benchmark:kingmor -- --baseline 7235ffe --scale 30 --json .ui-preview/warm.json
# A single diagnostic workload is also supported: --filter global-frame-state
npm run benchmark:startup -- --baseline 7235ffe --json .ui-preview/startup.json
node tools/kingmor-size-benchmark.js --baseline 7235ffe --json .ui-preview/size.json
node tools/kingmor-capacity.js --json .ui-preview/capacity.json
```
