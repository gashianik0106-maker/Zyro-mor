# 3.5.4 — lower-allocation captures and shorter native factories

**Guard policy 23 · KMR2 · not a verified Roblox FPS recovery.**

Historical validated release. Later main changes introduced a universal parse
failure and additional semantic regressions; [3.5.5](RELEASE_3.5.5.md) repairs
those and advances stored-build policy to 24. The results below describe the
original 3.5.4 tree, not those later changes.

The user reports **50 FPS protected versus about 100 FPS raw on Windows after
3.5.3**, and requests further VM/GC and generated-size reductions. The supplied
699,876-byte source is already available; the executor/version and a real game
frame/GC profile remain unavailable. GC is not established as the sole cause.
This release does not claim 50 → 100 FPS or remove any source/character feature.

## Changes

- Analyze **lexical binding identities**, not a union of names or reused slots.
  Immutable parameters, initialized declarations and iteration bindings can be
  captured by value. Rebinding, stores from any descendant, recursive/forward
  initialization and possibly bypassed initialization retain reference cells.
  A table capture keeps the same table, not a copy: field mutations stay visible.
  Branch analysis is bounded to 1,000,000 checks per prototype and fails
  conservative. Compiler-only metadata is discarded before packing.
- Native parents pass the first capture and a scalar tail to the closure maker,
  instead of constructing a temporary capture-vector table. Factories bind them
  outside warm callbacks. Interpreted parents retain a packed path; a real
  native-to-VM fallback materializes its vector only when needed. Explicit
  prototype capture counts preserve leading/trailing nils and false values.
  Zero-capture interpreted closures need no empty vector. Larger scalar call
  windows retain native resource checks and the exact fallback.
- Register `VALUEUP` reads immutable captures directly; mutable `UP`/`SETUP` and
  fresh per-declaration/per-iteration cells remain. Both KMR2 and no-layout KMR1
  tooling execute the same semantics. Do not mix old decoder/factory fragments
  with new images, despite the unchanged self-contained wire tag.
- VM generic iteration requesting **one to four values** keeps results in
  invocation-local scalars, including nil holes and false control values. It
  does not overwrite adjacent registers. Wider results retain explicit packing;
  mutable captured iteration variables still get fresh cells. No shared frame,
  result or cell pool is introduced: yielding/reentrant calls remain separate.
- Reuse **short lexical identifier namespaces per native template**, rather
  than making every name longer as a build-global counter grows. Each template's
  mapping is independently shuffled, shared fields stay reserved, and the
  varied ABI, encrypted source-string pool, lanes and native fallback remain.
  Shorter names reduce bytes/decode/parse work, not inherently per-frame GC.

The optimizer/runtime adds no GC controls, forced collections, FPS-cap changes,
source-feature removal, warm callback wrappers or key/HWID bypasses. The source's
own behavior, including its FPS-cap feature, remains. The 4,096-template / 2 MiB
template-byte bounds, compiler deadline, worker heap
and source/output limits are unchanged. More compact code is not a new security
boundary or a deobfuscation-proof claim.

## Complete supplied-source size and static allocation sites

Compared with merged 3.5.3, commit
`c71e982befbefae36b0405f3017747fa1efd0fb0`, fixed seed `25` repeated 32 times:

| Metric | 3.5.3 | 3.5.4 |
| --- | ---: | ---: |
| Protected Dashboard-gated output B | 1,591,111 | 1,426,313 |
| Uncompressed image B | 2,572,139 | 2,057,681 |
| Stored image B | 1,177,090 | 1,052,650 |
| Native template bytes | 1,933,111 | 1,420,481 |
| Distinct admitted templates | 1,228 | 1,240 |
| Native / interpreted prototypes | 1,534 / 2 | 1,534 / 2 |
| Eligible prototypes excluded by budget | 0 | 0 |
| Original-source static `NEWCELL` sites | 1,251 | 299 |
| Original-source static `BOXARG` sites | 120 | 4 |

Output is **10.36% smaller**; templates are **26.52% smaller**. Capture kind can
split previously shared shapes, explaining the extra 12 templates. The same two
oversized one-shot initializers intentionally remain interpreted. Of 3,686
original-source upvalue references, 2,679 now use values and 1,007 retain cells.
These are **static IR sites/references**, not allocations per frame, unique
variables, measured GC pauses or a percentage FPS improvement. Native/planning
counts in the table include the separate script-bound gate.

All **1,240 emitted factory texts** independently compile in official Luau 0.748
with zero failures. Actual isolated server workers also build the upload under
**256 MiB old-space / 2 MiB semispace / 45 s**: standalone **5.120 s / 142.53 MiB**
peak sampled RSS; Dashboard **5.096 s / 162.13 MiB**. Both have zero budget
exclusions. The real Dashboard worker output also initializes/runs in the inert
mock with the same state and zero native failures, not only a test builder.
Randomized worker sizes differ slightly from the fixed-seed table.

## Whole-source offline execution

The complete upload runs in the same controlled, inert Roblox stubs as the
previous investigation. No embedded URL is fetched; file/download/executor I/O
is disabled. Three rounds rotate raw/baseline/current order in fresh processes:
1,200 warm-up frames, then seven samples of 6,000 simulated frames, default GC,
official **Luau 0.748 CLI, -O1, no codegen**. Full collections happen only in the
harness before boot, after warm-up and after timing, never inside the product.
Native factory audits do not wrap the returned warm callbacks.

| Scenario / 6,000 frames | Raw ms | 3.5.3 ms | 3.5.4 ms | Paired reduction |
| --- | ---: | ---: | ---: | ---: |
| Default frame callbacks | 126.575 | 169.703 | 156.693 | 8.21% |
| Frames + eight mouse events/frame | 1,155.603 | 1,322.006 | 1,246.476 | 5.71% |

Times are medians of three seven-sample medians; reduction is the median of
per-round paired reductions, not their aggregate ratio. One input-stress round
is **1.80% slower**, so this is not a universal speedup. Every group matches
2,811 instances, 1,474 active connections, eight queued tasks, the mock UI/property
digest, callback counts and source-selected FPS cap. Both protected versions
create 3,150 initial/warm-up and 1,440 subsequent native closures. There are
zero uncaught mock errors, native failures or attempted network fetches.

Default-run startup medians are **75.496 / 661.527 / 589.457 ms** raw/before/after;
input-run medians **49.895 / 654.656 / 545.396 ms**. Startup remains far slower
than raw. Initialized memory delta after full collection is **26,354 → 25,591
KiB**, including all initialized source/VM/mock state and excluding already-parsed
harness/input constants; this is not total allocated bytes or GC pause time.

The mock has **no real player character, enabled-feature matrix, game world,
GPU, real scheduler or Windows executor**. Timings include mock APIs and factory
auditing. Neither this comparison nor a smaller output establishes the user's
actual FPS, input responsiveness or enabled-feature performance as fixed.

## Independent GC and general regression measurements

`benchmark:gc` uses independent public fixtures, not copied upload fragments.
Each candidate runs in a fresh native Luau process; three rounds rotate order,
seven samples each, **10,000 calls/sample**. GC stays enabled/default during
calls. Auditing is a separate untimed initialization; measured factories and
callbacks are unwrapped, with zero fallback warnings and matching raw results.

| Synthetic workload | 3.5.3 ms | 3.5.4 ms | Paired reduction |
| --- | ---: | ---: | ---: |
| Immutable local + pcall closure churn | 199.534 | 168.316 | 15.56% |
| Immutable parameter closure churn | 175.324 | 122.269 | 31.83% |
| Mutable parameter closure churn | 158.539 | 147.270 | 3.72% |
| Nested value closure churn | 292.812 | 229.398 | 21.33% |
| Explicit VM generic scan | 235.813 | 175.767 | 25.46% |
| Retained-capture factory churn | 6.524 | 3.845 | 41.07% |

Keeping **10,000 immutable-capture closures alive** uses **4,532 → 1,406 KiB**
additional heap after full collection (**68.98% less**, raw 625 KiB). This excludes
preallocated result-vector capacity and measures retained Luau heap, not total
process RSS, bytes allocated over time, collector pause duration or the real
upload's memory reduction. Product code never performs those collections.
Mutable cells are deliberately retained. The VM scan fixture grows **559 B**
for the scalar-result handler: smaller full-source output is not an every-input
size guarantee, and VM fallback remains much slower than raw native Luau.

All 13 existing warm fixtures remain equivalent with zero native audit failures.
The short first WASM run has an arithmetic outlier of 41.50% slower; longer
three-run checks give arithmetic changes **+0.45 / -0.87 / +0.07%** and nested-loop
changes **+0.27 / +3.62 / -0.41%** (positive means lower CPU). Keep the initial
outliers; do not claim a general arithmetic/loop speedup.

Public bootstrap generation samples are **558.065 → 540.911 ms cold** and
**14.349 → 14.010 ms warm**. A deferred 122-template library is **44,539 → 38,212 B**
and **36.970 → 31.419 ms** to initialize. These local CPU samples omit live
HTTP/DB/auth latency. The 1,992,396-byte / 25,500-callback capacity fixture passes
both worker flows in **4.701 / 4.609 s**, with **307 / 291 MiB** peak sampled RSS
and **1.460 / 1.737 s** fresh execute time. A 256 MiB V8 old-space limit is **not**
a 256 MiB RSS/container guarantee or a claim of lower server memory in every case.

## Validation and rollout

- Complete suite: **510/510 passed**, 419 top-level, **93.018 s**, no failures,
  skips or cancellations. Landing generation, all 19 modified/new JS syntax
  checks and `git diff --check` pass. This includes paid key/HWID, Free Mode
  disable/cached grants, live leases, deletion, No Obfuscate, fonts and UI source
  regressions. No new browser/font matrix is claimed: those assets are unchanged.
- New tests cover nil/false/table captures, descendant writes, recursion,
  shadowing/slot reuse, loop generations, bounded conservative analysis,
  yielding/reentrancy, scalar/packed and late native failure paths, KMR1/KMR2,
  80/120/140-capture windows, iterator widths 1–5 and short varied namespaces.
- Deploy all web/compiler replicas and bot processes on **3.5.4**. Policy **23**
  rebuilds stored compiled policy-22 and older payloads once from their saved
  authenticated original, with the existing atomic revision checks and fail-closed
  failures. A policy-22 permit cannot run a current compiled payload. New tests
  replace a stored policy-22 sentinel before execution without restoring scripts.
- Keep `API_SECRET` and owner access choices unchanged. Authorized readable
  delivery stays readable; paid modes still need a valid key/device. Do not
  restore any deleted production script as a rollout test.
- Regenerate standalone files. Test the current Dashboard loader **once in a
  fresh/rejoined session**, separately from raw code; re-executing can stack the
  source's own tasks/connections. Verify `/health`, `/ready` and actual replicas;
  green deployment checks alone are not production/device validation. Obtain
  the Windows executor/version and a same-game raw/protected frame/GC profile
  before declaring the reported 50/100 FPS gap resolved.

Reproduce public evidence (run benchmarks alone, with an official Luau CLI):

```sh
node --test tests/kingmor-captures.test.js tests/kingmor-hardening.test.js
npm test
npm run benchmark:gc -- --luau /path/to/luau --baseline c71e982 \
  --calls 10000 --rounds 3 --retained 10000 --json .ui-preview/gc.json
npm run benchmark:kingmor -- --baseline c71e982 --scale 10 --json .ui-preview/warm.json
npm run benchmark:startup -- --baseline c71e982 --json .ui-preview/startup.json
node tools/kingmor-capacity.js --json .ui-preview/capacity.json
```

Private supplied-source evidence remains ignored in `.ui-preview/gc354/`:
`build.json`, `template-audit.json`, `whole-source-benchmark.{json,log}` and
`worker-build.{json,log}` / `worker-execute.log`. General evidence is under
`.ui-preview/evidence/kingmor-354-*`. No upload, generated source, IR, native binary,
mock or private data is committed.
