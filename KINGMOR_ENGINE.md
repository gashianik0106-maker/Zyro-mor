# Kingmor Protection — compiler, hardening and measured cost

Kingmor-VM is the display name for the existing VM. The build mode identifier remains `kingmor`; the names do not change the runtime or build format.

**3.6.25 · guard policy 25 · canonical engine `kingmor` · image `KMR2`**

3.6.25 adds server-stored authenticated OBF artifacts with signed delivery,
runtime leases and owner revocation. The random loader URL authorizes its
holder; use Dashboard keys/HWID policies for individual customer licensing.
Signing secrets stay server-side. Old offline files need regeneration; delivered
code is not guaranteed deobfuscation-proof. Active stored Ultra stays Ultra,
including for admins. Backup work avoids unrelated global-cache snapshots and
clears stale browser requests on exit. The reported production navigation 500
has not been causally diagnosed. No compiler/Lua-GC/FPS improvement is claimed.
See [RELEASE_3.6.25.md](RELEASE_3.6.25.md) for evidence and limits.

3.6.24 restores **Admin → Maintenance**, including persisted explicit on/off,
public status, committed loader/HWID/runtime-lease checks and fresh bot checks.
Legacy ignored flags do not activate on deployment. The compiler/guard policy
and measured 3.6.23 engine behavior below are unchanged; standalone downloaded
OBF files do not acquire remote revocation. See [RELEASE_3.6.24.md](RELEASE_3.6.24.md)
for controls, tests and coordinated rollout.

3.6.23 completes Studio, Mobile View, owner-only key drops, automatic owned-upload
discovery, five-second permanent transfers and the PIN source vault, with shared
Ultra/Super Premium quotas. It preserves the complete panel bot and upstream
compiler/runtime work. The engine change fixes an actual performance cliff:
`nativePrograms` admitted at most 150 registers even when the existing verified
native lowerer could safely fit a larger frame. Admission is now at most 200;
the lowerer still checks actual locals + operand stack + contiguous call scratch,
as well as template-count/byte/single-factory limits. Unsafe/unsupported shapes
still execute verified register code; strings stay pooled/encrypted and the
original source is never a fallback. No new per-frame probes, callback wrappers,
forced GC, weaker auth checks or source-feature removals are used.

A valid sequential-accumulator workload with 160 live locals reproduced the
cliff in real Luau. Seven warm medians over 5,000 calls were raw **11.43 ms**,
base `0020bab` **1,199.09 ms**, and current **14.01 ms**: **98.83% less CPU** for
that workload, with interpreted prototypes 1 → 0 and no native compile failures.
Fourteen paired workloads returned matching values; other timings include small
regressions (branched numeric scan 83.40 → 84.56 ms, nested polling 63.48 →
63.73 ms). Startup was mixed: process-warm bootstrap 14.772 → 15.931 ms while
122-template library initialization was 39.664 → 34.191 ms. Official Luau GC/
closure tests showed no general allocation win; 10,000 retained closures stayed
1,250 KiB protected versus 625 KiB raw. These are CPU/memory microbenchmarks,
**not** Roblox FPS, a private Windows LiquidHub repair, or universal speed claims.
Reproduction and rollout boundaries are in [RELEASE_3.6.23.md](RELEASE_3.6.23.md).

Saved Dashboard Kingmor policy-24 builds are automatically rebuilt to policy 25
from their authenticated original, so saved scripts can receive the admission
fix. Missing/corrupt/oversized originals, busy workers and compile errors deny
rather than deliver a retired payload or weaken protection. No deleted script
is recreated. Historical release summaries below retain their original policy
numbers; those are not the current-policy requirement.

3.6.21 makes the bot picker and Dashboard reflect the matching Discord bot's
real name/avatar, including its own server nickname/avatar when selected.
Installed bots no longer ask for another invite: verified detection saves the
session and goes straight to the workspace. Deliberate switching remains
available, and readiness is reported separately from installation. Only main,
2 and 3 remain; no OAuth, compiler/runtime, panel sender/profile or ownership
policy changes. See [RELEASE_3.6.21.md](RELEASE_3.6.21.md).

3.6.20 adds an admin-published website changelog: a compact, closable custom-emoji
card once per published revision, a public history tab and an Admin editor with
preview. Signed-in status is durable per account; guests use browser storage.
Polling is visibility-aware and bounded, messages are plain text and admin
publishes use the existing session/origin protections. Only main/2/3 remain;
OAuth, compiler/runtime/protection and existing account/script/panel data stay
unchanged. See [RELEASE_3.6.20.md](RELEASE_3.6.20.md).

3.6.19 limits the runner, invite picker, selection and live presence to exactly
**three bots: the unnumbered main plus bots 2 and 3**. Old bot 4–11 settings are
ignored, not aliases or credential fallbacks. Retired saved/session choices
return visitors to the picker without bulk account rewrites; historical stats,
accounts, panels/profiles, bindings and backups are retained. The main still
uses `BOT_TOKEN` / `DISCORD_CLIENT_ID`; OAuth Client Secret authentication and
its unresolved live login issue are unchanged. No compiler/runtime or protection
policy changes; see [RELEASE_3.6.19.md](RELEASE_3.6.19.md).

Earlier release summaries below are historical. Their additional bot slots are
superseded by the three-bot limit in 3.6.19.

3.6.18 adds a private, offline-by-default operator credential checker after the
user chose to keep Client Secret authentication. An explicit optional probe
checks that deployment's configured pair without exposing credentials/tokens;
it is **diagnosis, not a login fix**. Web/bot handlers, state/session security,
main identity, numbered bots, UI, compiler/runtime and protection stay unchanged.
Production login remains unresolved; see [RELEASE_3.6.18.md](RELEASE_3.6.18.md).

3.6.17 corrects the shared main default to the user-confirmed application
**1545625902585487370** in runner, website OAuth/catalog/invites and generated
public pages. Main uses the existing unnumbered variables; optional bots 2–11
stay independent. An observed stale explicit web ID still needs a deployment
setting correction: changing defaults or resetting the other app's secret
cannot override it. No OAuth validation, session, data/schema, panel/profile,
compiler/runtime or protection change; see [RELEASE_3.6.17.md](RELEASE_3.6.17.md).

3.6.16 restores the **unnumbered main bot**: `BOT_TOKEN` and
`DISCORD_CLIENT_ID`, shared with website OAuth, main invites/catalog/defaults
and membership/primary Team lookups. `discord-primary.js` supplies one canonical
identity; optional bot 11 uses its own `_11` settings, not a main-token alias.
Saved choices are preserved, with compatibility for the mistaken primary-as-11
selection when no independent 11 exists. No compiler/runtime, protection,
panel/profile/avatar or schema changes; see [RELEASE_3.6.16.md](RELEASE_3.6.16.md).

3.6.15 removes operator setup instructions, technical support codes and the
configuration-diagnostics link from visitor login. An actual failure still gets
one short retry message; fixed callback log categories and the safe diagnostics
endpoint remain for operators. OAuth credentials, IDs, redirects, verification,
session persistence/security, bot 11 and all compiler/runtime policies are
unchanged. This presentation correction does not claim a live credential fix;
see [RELEASE_3.6.15.md](RELEASE_3.6.15.md).

3.6.14 historically renumbered the primary slot to **11** (that interpretation
is superseded by 3.6.16). It used `DISCORD_CLIENT_ID_11` and `BOT_TOKEN_11` in
the runner/catalog, invites, metadata, heartbeat and selection. At that version,
saved slot-1 choices restored as 11; slots 2–10 retained their configuration.
Website OAuth stayed on unnumbered settings, with the 3.6.13 session fix intact.
No compiler/runtime, protection, panel/profile/avatar or schema changes;
see [RELEASE_3.6.14.md](RELEASE_3.6.14.md).

3.6.13 commits the rotated authenticated session before sending an OAuth success
redirect, fixing a reproduced post-confirmation session-write race. Failed
commits discard the new authenticated session; callback failures now show fixed,
non-secret support categories instead of a silent login loop. Identity/token
requests are bounded and malformed provider responses cannot authenticate.
OAuth app IDs, cookie/state protections, bots, schema and compiler/runtime/
protection remain unchanged; see [RELEASE_3.6.13.md](RELEASE_3.6.13.md).

3.6.12 adds public, session-free website OAuth configuration diagnostics so a
persistent redirect error can be traced to the effective deployed application,
callback, setting source and package version. Only public identifiers are
reported; secrets, OAuth state/codes and sessions are never included. This does
not change OAuth identity/redirect resolution or verify Discord Portal settings;
compiler/runtime/protection and bot configuration remain unchanged;
see [RELEASE_3.6.12.md](RELEASE_3.6.12.md).

3.6.11 restores the stable website OAuth application fallback after the Bot 1
application change also moved login, while keeping Bot 1's new application ID
and all ten slots. Explicit website OAuth settings still take precedence;
client ID/redirect settings ignore surrounding whitespace. No compiler,
runtime, protection, panel or avatar behavior changes;
see [RELEASE_3.6.11.md](RELEASE_3.6.11.md).

3.6.10 adds optional bot slot 10 to both the Discord runner and the website
catalog, with its own application ID/token, invite/metadata, heartbeat and
persisted bot selection. Existing bot slots, panel sender attribution, guild
permissions, brighter palette and compiler/runtime/protection remain unchanged;
see [RELEASE_3.6.10.md](RELEASE_3.6.10.md).

3.6.9 replaces public panel branding and saved-name authors with
`Sent by <Discord username/tag>`, the actual sender's avatar and timestamp.
The private profile preview also stops rendering saved names; English help
makes their metadata-only scope explicit without deleting existing data.
The script owner's color, brighter palette, guild avatars, permissions,
compiler/runtime and protection policy are unchanged;
see [RELEASE_3.6.9.md](RELEASE_3.6.9.md).

3.6.8 replaces near-black Discord accents with a more visible, balanced rainbow
palette and a brighter purple default. English-only labels remain; legacy saved
colors/names retain their hue through same-hue normalization, without bulk
rewrites or profile resets. Guild avatars, permissions, compiler/runtime and
protection policy are unchanged; see [RELEASE_3.6.8.md](RELEASE_3.6.8.md).

3.6.7 corrected `/profile embedcolor` to **English-only** labels, search aliases,
help, validation and preview text. That language correction remains; its dark
palette appearance is superseded by 3.6.8. Server-only avatars and all
permission/protection behavior remain unchanged;
see [RELEASE_3.6.7.md](RELEASE_3.6.7.md).

3.6.6 made `/profile avatar` **server-specific**, available to that server's
owner/admin/Manage Server members without changing the global avatar. Personal
panel colors gained searchable dark-rainbow names, persistence through name-only
edits and saved-color application to previews/new panels. Its bilingual color
labels/search are superseded by 3.6.7. Compiler, runtime, script-guild
authorization and protection policy are unchanged;
see [RELEASE_3.6.6.md](RELEASE_3.6.6.md).

3.6.5 added Discord slash-command attachment CDN paths and the inclusive 2 MB
avatar maximum, with no 1 MB minimum. Its operator-only global-avatar behavior
is superseded by 3.6.6; size/type/signature/download protections are retained.
See [RELEASE_3.6.5.md](RELEASE_3.6.5.md) for that release's historical behavior.

3.6.4 adds explicit missing-script linking and refresh/pagination in `/setuppanel`,
Dashboard guild-link status, and a 1 MB `/profile` avatar limit. Guild/owner
isolation and source/protection behavior are unchanged;
see [RELEASE_3.6.4.md](RELEASE_3.6.4.md).

3.6.3 adds owner-only Team deletion, Discord-name labels and personal `/profile`
access without a manager role. The compiler, runtime, protection policy and
Platform Script execution are unchanged; see [RELEASE_3.6.3.md](RELEASE_3.6.3.md).

3.6.2 fixed Team workspace loading and limited Discord managers to the delegating
owner's scripts in each script's own server. Those boundaries are preserved;
see [RELEASE_3.6.2.md](RELEASE_3.6.2.md).

Kingmor is an in-repository Lua/Luau compiler with a native/register hybrid, not
an external obfuscation service or a renamed third-party VM. V6–V12 and retired
engines remain removed. `v13` and `obf kingmor` are compatibility input aliases,
not additional engines. Every account plan gets the same compiler.

3.6.1 removes the Dashboard platform-addition banner and its unused status
fetch script only. Admin controls, addition execution and authorization are
unchanged; see [RELEASE_3.6.1.md](RELEASE_3.6.1.md).

## 3.6.0 admin delivery additions

The admin-only Player Source editor preserves the current delivery mode, stores
an encrypted pre-edit backup and uses a committed revision to reject stale
saves. Separately configured platform Lua is a session-gated factory composed
only at delivery, before the owner's program. It is never concatenated into a
user's saved original/build/history. The original's returns, nil holes, varargs,
errors and yields retain their behavior; an addition gate refusal stops both
programs, including No Obfuscate, while an ordinary addition return does not.

Enabled additions and existing owner gates each have one single-use, two-second
permit from the same freshly validated loader start. Without an enabled addition
there is no extra permit. Repeated/stale checks still require the server; only
one existing 15-second monitor is scheduled. There is no per-frame wrapping or
new VM optimization claim. Policy 24/KMR2/compiler budgets stay unchanged.
See [RELEASE_3.6.0.md](RELEASE_3.6.0.md) for rollout, limits and validation.

## 3.5.5 recovery: generated scripts must compile and retain Lua semantics

Later main changes after the validated 3.5.4 tree introduced invalid generated
`!=` checks: even `return 42` could not parse. They also swallowed source errors,
cached environments across observable `setfenv` changes and hoisted observable
nil initialization/mutable upvalue reads out of loops. 3.5.5 fixes the syntax,
restores error/tail-return and dynamic environment behavior, and removes the
unsafe text-based LICM while retaining native/structured execution and the exact
register fallback. The single-factory cap's fallback accounting is corrected.

The readable server source is recovered without losing the latest optional
second-Discord UI. Policy **24** rebuilds saved policy-23 payloads too; a compiler
update cannot change an embedded old runtime. Paid/key/HWID/Free Mode/deletion
checks remain strict. Regenerate affected standalone downloads. See
[RELEASE_3.5.5.md](RELEASE_3.5.5.md) for reproduced failures, current validation and
rollout limits. This is **not** a claim that the reported FPS loss is solved.

## Historical 3.5.4 follow-up: fewer capture/iterator allocations and shorter factories

The user still reports **50 FPS protected versus about 100 FPS raw** after
3.5.3 on Windows. This is not accepted as fixed. The original source is already
available; the executor/version and a real in-game profile remain unavailable.

Immutable lexical captures now use values rather than unnecessary reference
cells. Mutable/recursive/forward-initialized bindings keep cells, including
writes from distant descendants. Native closure construction passes scalar
capture arguments instead of allocating a transient capture vector; the exact
register fallback still preserves nil holes. Common VM iterator widths use
invocation-local results rather than per-iteration pack tables. No GC controls,
shared register pools, character/source feature removal or callback monitors
are introduced.

Native templates reuse short lexical identifier namespaces, independently
shuffled per template, instead of lengthening names across an entire library.
The varied ABI, private schema, encrypted strings, resource limits, authorization
and fallback remain. The supplied-source fixed-seed output is **10.36% smaller**;
this does not imply the same percentage FPS gain. See
[RELEASE_3.5.4.md](RELEASE_3.5.4.md) for retained-memory, whole-source CPU/startup,
unchanged/slower cases, 510-test validation and policy-22 → 23 rebuild evidence.

## Historical 3.5.3 follow-up: heterogeneous native libraries

The affected 699,876-byte source has now been provided. Its 1,228 distinct
factory shapes exceeded the old 1,024-template ceiling, sending 204 otherwise
eligible functions (including render/input handlers) to the interpreter. Compact
live-helper factory preambles and a 4,096-shape secondary bound now admit every
eligible function within the unchanged **2 MiB byte budget**. Two oversized
one-shot initializers remain interpreted. New statistics distinguish budget
exclusions from ineligible/disabled native planning.

The complete upload initializes and runs in private offline Roblox stubs with
matching raw/protected mock state and no native failures, including after warm
execution. This is not the real Windows executor/game or proof of restored FPS;
startup remains far slower than raw. See [RELEASE_3.5.3.md](RELEASE_3.5.3.md) for
actual-source findings, measurements, limitations and policy-21 → 22 rollout.
Paid access, Free Mode revisions, No Obfuscate and the fonts/layout are unchanged.

## Historical 3.5.2 follow-up: actual native execution and frame loops

See [RELEASE_3.5.2.md](RELEASE_3.5.2.md) for the reproduced global-store native
compilation failure, structured branched/nested loops, removal of whole-callback
interpreter cliffs, actual factory audits, complete CPU/size/startup tradeoffs
and policy-20 → 21 stored-build rollout. The subsequent supplied-source
investigation is documented above. Neither release establishes measured Roblox
FPS recovery on the user's device/executor.

Native stores have explicit statement boundaries. Verified single-entry/exit
numeric, iterator, while and repeat regions use structured control flow;
non-lexical graphs retain the bounded general path. Hot native limits are
12,000 IR instructions / 512 blocks, with overflow constants in encrypted K[n]
rather than original strings in compiler input. The existing register/call-window
and template budgets remain. Large acyclic one-shot roots retain compact cold
planning, while actual top-level loops and nested callbacks get the wider limits.
A rejected native compiler/factory warns once per image; compile-time structured/
dispatch counters do not themselves prove runtime success.

3.5.1's per-script access revisions, no-inline-payload loaders, lazy native
compilation, public code-factory cache and private bundled fonts remain. There
are no new per-frame checks/wrappers. The [3.5.1 access audit and measurements](RELEASE_3.5.1.md)
are historical; owner-confirmed access is not reset again in 3.5.2.

The following KMR2 design and historical 3.5.0 measurements remain documented;
they are not measurements of the reported Roblox script or the current patch.

## What changed in KMR2

- **Prototype-local rolling opcode lanes.** Each length-delimited code record
  has a randomly selected starting lane; the lane evolves with each encoded
  opcode. One global fixed opcode substitution is no longer enough to read all
  prototype records. Operands are emitted in a per-build permutation.
- **Varied native compiler boundary.** Build-specific factory argument order,
  generated local names and shared runtime/prototype field names replace the
  fixed `P,U,E,M,H` ABI and readable prototype schema. User string literals stay
  in the encrypted constant pool, not in native compiler input. Shared factory
  deduplication and numeric specialization remain enabled.
- **Sparse native states for general CFGs.** Basic-block states vary between builds in the
  range 128–32767. Their relative ordering is intentionally preserved: an early
  prototype that also inverted native branches regressed some arithmetic runs.
  Sparse states must not change the optimized CFG, loop lowering or steady-state
  register/callback work merely for cosmetic diversification.
- **No new per-frame checks.** Lane/operand decoding happens when fallback code
  is materialized, not on every native callback. Natural numeric/iterator loops,
  scalar locals, open-result fusion, move elimination, width-aware records and
  the native fast path are retained. Failure to compile/initialize a native
  factory still restores the verified register program, not original source.

These changes raise the work required for a *fixed-layout* extractor. They do
not prove any particular deobfuscator fails, and no supplied attack sample was
available to measure. A hostile executor can intercept decoder data or generated
factories and reconstruct the algorithm. This is structural diversification,
**not deobfuscation-proof encryption, a new authentication boundary, or a promise
of native-source speed**. See [ANTI_DUMP.md](ANTI_DUMP.md).

The no-layout `kingmor-pack`/runtime API retains KMR1 for compatibility tests and
archived tooling. New Kingmor builds emit KMR2; do not mix an old decoder with a
new image. Self-contained existing standalone files are not modified remotely.

## Modules

| Module | Responsibility |
| --- | --- |
| `kingmor-parser.js` | Lua/Luau grammar, tokenization and explicit syntax errors |
| `kingmor-compiler.js` | Semantic IR, binding-identity value/reference captures, evaluation order and open/tail results |
| `kingmor-register.js` | Verified CFG/stack heights, explicit registers, peepholes and branch relocation |
| `kingmor-native.js` | Verified scalar native factories, pooled/scalar constants, resource limits and copy propagation |
| `kingmor-flow.js` | Validated lexical loop regions, reduced DAG/postdominators and structured native control flow |
| `kingmor-layout.js` | Per-build operand/ABI permutations, generated identifiers and runtime field map |
| `kingmor-pack.js` | KMR2 records/lanes, pooled constants/templates, bounded-window LZSS and compatibility KMR1 |
| `kingmor-runtime.js` | Only used handlers, balanced register dispatch, lazy fallback decode/template compilation, closures/cells/environments and direct native closures |
| `kingmor-lua.js` | Lexical compaction/renaming outside strings/comments and historical tag reading |
| `kingmor-engine.js` | Native planning, factory sharing, register image, compress-then-encrypt packaging and metadata |
| `server.js` | Isolated compiler, access policy, storage/history, delivery/guard, leases and migrations |

The semantic IR is **not** a shipped operand-stack interpreter. Runtime register
records contain only the widest operand count required by the image. Tiny
one-shot literal returns skip an unnecessary native factory; hot/nested functions
remain eligible. Compression is used only when it saves bytes. Native fallback
records are retained even after an earlier closure initializes successfully, so
a later failure can still restore the same compiled program correctly.

## Delivery and authorization are separate choices

| Flow | Delivered program | Runtime authorization |
| --- | --- | --- |
| New standalone Obfuscator | Encrypted server artifact; compiled Kingmor plus identity-bound gate via online loader | Signed delivery and online lease; any holder of its random capability URL |
| Dashboard · Kingmor Protection | Compiled Kingmor plus script-bound gate | Current server key/HWID policy and online lease |
| Dashboard · No Obfuscate | Exact readable upload through the secure loader | Same current server key/HWID policy and online lease |

New artifacts use their own SQL table and server-selected IDs, not a
caller-provided gate or an entry in the old registry. Artifact and OBF quota
commit atomically. Owner revocation applies across replicas. Authentication
controls ordinary server delivery/execution, not a hostile executor's ability
to inspect or modify bytes it already received.

Older offline registry entries remain `authRequired:false`, with no runtime
secret, a 410 legacy-session endpoint and a 409 revoke response: an offline copy
cannot be recalled. Rebuild to use current auth. Historical session-bound files
retain their previous protocol; no old file or account is rewritten.

**No Obfuscate is an intentional source-disclosure option, not an engine fallback
or Free Mode.** Create/edit accepts `obfMode:"none"` (also explicit
`obfuscate:false`); omission defaults new scripts to Kingmor and retains an
existing explicit mode on source edits. `obfuscate:true` explicitly selects
Kingmor if no mode is supplied. The committed marker is `protected:true`,
`obfuscated:false`, `obfMode:"none"`, `obfEngine:"none"`; a legacy unmarked
`obfuscated:false` row does not acquire this delivery privilege.

Both Dashboard modes retain ownership checks, committed key/HWID binding,
blacklist/deletion/source-version refusals, scoped delivery tickets,
single/part integrity checks, nonce-bound 60-second leases with 15-second
renewals and an independent deadline watchdog. Free Mode is still the owner's
separate choice to waive the key, not a synonym for readable source. There are
no new RenderStepped/Heartbeat hooks or callback wrappers.

Both source columns remain separately AES-GCM sealed at rest. Readable delivery
intentionally gives authorized clients the original text; it is not kept secret
from them by the transport envelope. Revoking a key or script controls future
server delivery and the normal running loader. It cannot recall readable code
already copied and modified by a recipient.

Paid history snapshots/restores preserve the selected delivery mode, source and
metadata atomically. Restoring a compiled/retired version recompiles its original
with current Kingmor; restoring explicit `none` does not silently obfuscate it.
Failed writes/history limits leave the current release unchanged. Older compiled
Dashboard payloads rebuild to policy 25 (including stored policies 19/20/21/22/23/24)
from their authenticated original; busy, missing/corrupt/oversized originals or
compile failure **never** serve a retired
engine as fallback. Deleted scripts remain tombstoned, including the previously
deleted production script; no release verification should recreate one.

The copied command stays exactly `loadstring(game:HttpGet("URL"))()` with a
separate preceding `script_key` line where needed. Fresh-start parameters are
inside the credential-free entry, not copied clocks/random expressions.

## Historical 3.5.0 measurement reproduction

Use Node 22 and a full Git clone containing the immediate 3.4.1 baseline
`fd9e811dfbd3d89799da5e4fa090249985616a04`:

```sh
npm install --no-package-lock --no-audit --no-fund
npm test
# Run benchmarks alone, not while tests or a browser are consuming CPU.
for run in 1 2 3; do
  node tools/kingmor-benchmark.js --baseline fd9e811 --scale 30 \
    --json /tmp/kingmor-cpu-$run.json
  node tools/kingmor-size-benchmark.js --baseline fd9e811 \
    --json /tmp/kingmor-size-$run.json
done
node tools/kingmor-capacity.js --json /tmp/kingmor-capacity.json
```

`archived-engine.js` loads the baseline server **and its recursive archived
modules**, without switching branches. The comparison is not an old server
silently using today's native backend. `benchmark:v13` remains a CLI alias, not
a second compiler. The older 3.4.0/V13 comparison remains available in Git at
`075e346:KINGMOR_ENGINE.md`; its numbers must not be presented as fresh KMR2 data.

All results below use **Node 22.22.3, `luau-web@1.5.1` (real Luau/WASM)**. They do
not measure Roblox devices/FPS, executor-specific behavior, production HTTP,
network or game scheduling. Builds are randomized; timing and byte counts vary.

### Warm callback CPU

Three isolated, independently randomized build comparisons; each takes seven
rotated paired samples after creating/warming callbacks outside the clock.
Returned results match unprotected Luau in every case. All workload prototypes
use the native path; static register instruction counts still describe fallback
work, not a dynamic native profile.

| Workload | Calls/sample | 3.4.1 ms range | KMR2 ms range | Median paired CPU change |
| --- | ---: | ---: | ---: | ---: |
| Arithmetic loop · 1,000 iterations/call | 750 | 57.10–60.63 | 57.18–60.63 | +0.09% |
| Frame helpers | 120,000 | 525.47–550.46 | 527.19–553.81 | +0.61% |
| Native API calls | 600,000 | 476.94–488.91 | 471.76–488.79 | −0.32% |
| Event callback/upvalue | 600,000 | 85.01–85.63 | 85.11–87.88 | +0.11% |
| Table iteration | 30,000 | 51.25–52.54 | 50.72–51.56 | +0.04% |
| Property updates | 600,000 | 324.59–328.08 | 323.08–330.63 | −0.17% |

Positive means slower, negative faster. The final column is the median of the
three **paired** relative changes, not the ratio of unrelated extrema. Every
workload's median is within 1% here, but individual paired results span
−3.45% to +2.73%. This supports retaining the measured native hot path; it is
not a zero-overhead/universal-speed guarantee. Unprotected native source remains
faster. The earlier reported 60→4 FPS incident still requires the actual script,
executor/device and profiler trace to diagnose.

### Actual output size and initialization cost

Three independent builds per fixture. Bytes below are medians; growth compares
those byte medians. Startup columns show the range of the three seven-sample
medians, including compile/decode/execute
(and one invocation of a returned callback), not just warm callback work.

| Fixture | Source B | 3.4.1 output B | KMR2 output B | Growth | 3.4.1 init ms range | KMR2 init ms range |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Literal return | 9 | 7,357 | 8,343 | 13.40% | 2.724–6.376 | 2.711–3.017 |
| Scalar callback | 48 | 11,490 | 11,826 | 2.92% | 4.616–12.520 | 4.804–10.088 |
| Private string | 50 | 10,609 | 10,798 | 1.78% | 3.740–9.199 | 4.492–9.473 |
| 300-callback library | 13,803 | 21,737 | 27,518 | 26.59% | 21.187–21.425 | 23.446–23.698 |

**Hardening is not free in bytes/startup.** Per-prototype lanes reduce repeated
fallback-code compressibility. These fixtures add about 0.2–1.0 KB for tiny files
and 5.8 KB for the library; no junk/padding was added. Library initialization is
about 2.3 ms slower here. Tiny timing noise is substantial; no general startup
speedup is claimed.

The library still shares one native template across 300 native prototypes,
with one interpreted root, and retains 5,408 register instructions instead of
5,710 input instructions. All six steady-state workload instruction/slot-width
counts remain unchanged from 3.4.1. This is a measured tradeoff, not a claim that
stronger diversification also makes every output smaller.

### Code-heavy capacity

A generated **1,992,396-byte** source produces 25,500 independent mutable
callbacks. The first, middle, last and repeatedly invoked callbacks all match
unprotected Luau: `[25500, 2, 12752, 25503, 6]`.

| Flow | Output B | Isolated build ms | Sampled worker peak RSS MiB | Fresh compile/decode/execute ms |
| --- | ---: | ---: | ---: | ---: |
| Obfuscator | 1,006,805 | 4,124 | 277 | 1,392 |
| Dashboard Protect payload | 1,020,588 | 4,253 | 280 | 1,683 |

One run, 256 MiB old-space heap, 2 MiB semispace, 45-second deadline. Heap is not
total RSS. Protect uses a synthetic script-bound policy-19 permit to isolate
compiler/gate behavior, not live authorization/network. Parent+bot+worker combined
memory is not measured. Successful capacity near the source cap is not a guarantee
for every script or a recommendation to run this on a 256 MiB container.

## Historical 3.5.0 regression evidence

- `npm test`: **415/415 passed** for 3.5.0, 339 top-level tests, 72.420 s; zero failed,
  cancelled or skipped cases in the final run.
- Real native/fallback semantics, independent randomized builds, varied ABI and
  code-lane decoding, malformed images, late native factory failures, unchanged
  optimized branch structure and genuine compiler-boundary instrumentation.
- PGlite + real Luau loader checks for readable create/edit/history/restore,
  exact source preservation, encrypted storage, atomic failed writes, wrong
  key/HWID, revoked/reset grants, disabled/deleted scripts, single/part delivery
  and unmarked-legacy refusal.
- Deferred Discord `/profile` interactions, API persistence/atomic merge,
  permission/attachment/operator checks, saved panel names and shared embed theme.
- Real Chromium: **64 page/viewport checks** at 1440, 768, 390 and 320 pixels;
  desktop/mobile search, menus, No Obfuscate create/edit, Lua import, error recovery,
  clipboard command, modal focus, skip links and phone navigation. No horizontal
  overflow or uncaught client errors. See [UI_PREVIEW.md](UI_PREVIEW.md).

Tests use simulated Discord surfaces and PGlite, not a live Discord server or
production PostgreSQL replica-concurrency deployment. Fengari provides secondary
Lua interoperability checks; Lua 5.3 integer formatting is not the Luau number
model. None of this establishes universal executor compatibility or resistance
to a hostile client. Deployment/secret/lease boundaries remain in
[SECURITY.md](SECURITY.md).


Current allocation/size and supplied-source/runtime evidence is in
[RELEASE_3.5.4.md](RELEASE_3.5.4.md). The earlier heterogeneous-budget investigation
remains in [RELEASE_3.5.3.md](RELEASE_3.5.3.md), and loop/factory investigation in
[RELEASE_3.5.2.md](RELEASE_3.5.2.md). The historical 3.5.1 release passed 441
tests and 64 browser route/viewport checks, font collision/glyph checks and
blocked-font fallback. No new layout/font change is made by the runtime follow-ups.
