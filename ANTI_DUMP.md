# Obf Kingmor: anti-dump boundary

**3.6.25 · KMR2 · loader policy 25 (unchanged)**

3.6.25 adds authenticated OBF delivery and live leases using encrypted
server artifacts. Its random loader URL authorizes its holder, not an individual
customer; signing secrets stay on the server. Delivered code can still be
observed/modified by a hostile executor. Regenerate old offline files for auth.
No compiler, native-callback, forced-GC or FPS change is claimed. See
[RELEASE_3.6.25.md](RELEASE_3.6.25.md).

3.6.24 restores explicitly enabled Maintenance for Dashboard delivery and
runtime leases without changing the compiler, anti-dump guard or policy number.
Legacy ignored flags stay OFF until an explicit admin save. This does not revoke
already-downloaded standalone OBF files. See [RELEASE_3.6.24.md](RELEASE_3.6.24.md).

The engine is maintained in this repository. It is not a POLSEC runtime, a
third-party obfuscation service or a renamed copy of another VM.

## What compiled Kingmor actually does

- Compile Lua/Luau into semantic IR, then an explicit-register **KMR2** image.
  Original source is not decrypted and handed to `loadstring` as a fallback.
- Pool constants/native templates, compress before encryption and vary the
  opcode/private-name map. KMR2 adds prototype-local rolling opcode lanes,
  permuted operands and a per-build native factory ABI/private field layout.
  Sparse states vary for general native CFGs. Acyclic callbacks instead use
  native conditionals with shared postdominator joins, avoiding pc dispatch.
  This makes fixed-layout extraction less reusable, not impossible.
- Check the encoded image before use. The rolling checksum detects corruption;
  it is **not a cryptographic signature**. Runtime lanes/layouts are observable
  to an executor, not a server-held secret or a new authorization boundary.
- Lower eligible functions into generated scalar-register Lua factories. User
  string literals stay in the encrypted constant pool, not in factory text sent
  to an executor's compiler. Numeric specialization, shared factories and natural
  hot loops remain enabled; no lane decode is added to every native callback.
- Compact factory preambles bind only live core primitives (plus the function
  environment setter). Native admission is bounded by 4,096 distinct templates
  and the unchanged 2 MiB template-byte budget, plus a 96,000-character single-
  factory bound. Statistics distinguish eligible
  functions excluded by that budget from other native-ineligible functions.
- Immutable lexical captures use values; mutable/recursive/forward-initialized
  captures retain reference cells. Native parents pass scalar capture arguments;
  compatibility fallbacks preserve the exact values/cells and nil holes. Common
  VM iterator results use invocation-local scalars. No shared mutable frame pool,
  disabled GC, forced collection or source-feature removal is used.
- Template locals use short, independently shuffled lexical namespaces rather
  than a build-global name-length counter. This removes bytes, not encryption,
  ABI/schema diversification, the gate or a separate security layer.
- Compile native templates once on first closure creation, not eagerly for
  unused nested functions; warm calls have no new lazy wrapper. Public guard/auth
  factories cache code only, never a live guard, authorization result or ticket.
- If native compilation/factory initialization is unavailable or fails, execute
  the same verified register program, never an original-source fallback. This
  can be slower than the native path.
- Compiled Dashboard Protect retains its guarded compiler, debug/registry/upvalue
  traps, temporary interception watchers, script-bound gate and online leases.
  Temporary watchers restore replaced functions; there are no new per-frame
  probes or wrappers around every user callback.
- New standalone Obfuscator output is an **online entry loader**. Encrypted
  compiled payloads have a server-selected identity gate and use signed parts
  plus the existing lease monitor. Revocation and Maintenance are checked from
  committed state. Anyone possessing its random URL can request execution;
  individual customer keys/HWID restrictions remain the Dashboard product.
  Previously downloaded offline files do not acquire auth retroactively.

3.6.23 removes an unnecessary 150-register native-admission prefilter, allowing
up to 200 before the unchanged lowerer checks its real local/operand/call-scratch
budget. A valid 160-live-local callback no longer pays instruction-by-instruction
VM dispatch when a safe native factory is available. Template, compiler, worker,
input and authorization limits are unchanged; saved policy-24 compiled builds
rebuild to policy 25 from the authenticated original. This is a measured CPU
cliff fix, not weaker image hardening or proof of universal Roblox FPS gains.
See `RELEASE_3.6.23.md` for measurements, regressions and unresolved limits.

## No Obfuscate is deliberately different

Dashboard **No Obfuscate** preserves the uploaded source exactly, KM2-sealed at
rest, and gives that readable text to an authorized loader. Server-side key/HWID,
current source revision, disabled/deleted state, scoped tickets and normal
runtime leases still apply. It is neither a failed-compiler fallback nor an
obfuscation/anti-copy claim. Free Mode remains a separate access setting.

An authorized recipient can save readable source and remove/replace client-side
checks. Revocation stops future server delivery and the normal running loader,
not a modified copy that has already left the server. No amount of transport
encoding makes this mode keep the text secret from its intended recipient.

## What neither mode can guarantee

A client/executor controlled by an attacker can observe decrypted data, retain
references before hooks are installed, inspect factories/closures, patch checks
or reconstruct the algorithm. Native factory code is derived from the program
and is observable at the compiler boundary even without original string literals.
No supplied deobfuscator attack sample was available to validate a specific
resistance claim. There is no deobfuscation-proof, Luraph-equivalence or universal
executor-compatibility guarantee.

Neither paid nor free current bootstraps carry inline user payload bytes.
Committed per-script access revisions prevent stale free grants from authorizing
new delivery after disable, including across old guild flags and stale snapshot
writers. This cannot recall the bytes disclosed by historical inline free builds.

Hardening and native lowering still have real cost. 3.5.2 fixes an actual native
compilation failure on global writes, widens bounded hot-callback planning and
structures branched/nested loops. Excess constants remain in the encrypted pool;
no original-string/source fallback is introduced. General/oversized cases still
use verified register code, and rejected native compilation warns once per image.
Warm callback invocations gain no monitoring or wrapper. Cold-start/compile-time
and output-size tradeoffs remain, especially for a newly native large callback.
3.5.3 additionally fixes a demonstrated template-count cliff in the supplied
source: 204 eligible functions were excluded by the old 1,024-shape ceiling.
The complete source runs in private offline mocks with real native factory
audits; it is not a real Roblox/Windows/executor profile. Startup remains costly.
3.5.4 reduces capture/iterator allocations and shortens generated factory names.
3.5.5 repairs later invalid generated syntax, error swallowing, stale function
environments and unsafe loop hoisting. It retains the same protection boundary,
not a source fallback or native-disable workaround. Policy 24 rebuilds affected
saved policy-23 payloads; see [RELEASE_3.5.5.md](RELEASE_3.5.5.md).
The user still reports 50 FPS protected / about 100 FPS raw after 3.5.3; neither
smaller output nor a retained-memory fixture establishes recovery on that device.
These are local Luau CPU/WASM tests, **not Roblox FPS**, deobfuscator resistance
or zero-overhead promises. Recovery findings are in the 3.5.5 release notes;
allocation/CPU measurements remain in [RELEASE_3.5.4.md](RELEASE_3.5.4.md), with earlier tables in
[RELEASE_3.5.3.md](RELEASE_3.5.3.md), [RELEASE_3.5.2.md](RELEASE_3.5.2.md) and
[RELEASE_3.5.1.md](RELEASE_3.5.1.md).

Server authorization is a separate boundary: keep keys, application secrets and
original source on the server. Never embed a long-term credential in client code
and assume obfuscation makes it secret. See [SECURITY.md](SECURITY.md) for rollout
and revocation limits and [KINGMOR_ENGINE.md](KINGMOR_ENGINE.md) for reproducible
measurements, KMR1 tooling compatibility and regression coverage.
