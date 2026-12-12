# 3.6.0 — admin source editor and separate platform script

**Guard policy 24 · KMR2 · addition off by default.**

## Player Source: admin editing

Open **Admin → Player Source → View / edit source**. The platform admin can edit
and save a user's original, download it, reload the current saved source, or load
an admin backup into the editor. Ordinary owners retain their existing self-edit
workflow; delegated staff and internal bot credentials gain no write authority.

- Keep the current Obf Kingmor / No Obfuscate delivery mode, ownership, keys and
  enabled state. Caller-provided mode flags cannot silently downgrade a build.
- Save the old encrypted source/build in a separate ten-backup admin history,
  even for a free owner. Paid owner version history and quotas are not consumed
  or trimmed. Deleting a source also deletes its admin backups.
- Compare the loaded revision before and after compilation under database locks.
  A conflicting edit returns 409, leaving the browser draft intact. Source,
  metadata, backup and metadata-only admin audit commit or roll back together.
- Legacy uploads without an original are labelled as a stored delivery build,
  not misrepresented as recovered raw Lua. Authentication/decryption failures
  never fall back to ciphertext or guess at an original.

## Admin → Platform script

Paste the **additional Lua or loader only**, give it a name, choose its status,
and save. This applies to existing and future Dashboard loaders across owners.
Nothing is enabled automatically and no actual platform Lua ships in this release.

- Source, compiled module, on/off status and last ten revisions are separate from
  all owner source/build/history rows. Owner/admin downloads remain the owner's
  source. Loading a backup is draft-only; save explicitly to publish.
- Input is at most 64 KiB; the Obf Kingmor build is at most 1 MiB. The isolated
  worker compiles a session-gated function factory. It is not an offline OBF
  download, and an addition gate refusal must stop No Obfuscate originals too.
- Once authorized by the normal key/HWID/access/blacklist flow, the addition runs
  **before** the original. Its returns do not replace/skip the original's result;
  user varargs, nil holes, returns, yields, errors and lexical names are preserved.
  An addition error stops the run with the original error object. Existing
  monitoring stays active for any callbacks created before an error.
- The addition must return. Use `task.spawn` for long-lived background loaders if
  the original should start immediately. Review code/remote URLs before enabling;
  the platform admin is trusted to execute this code on authorized clients.
- Owners see the committed addition name/status on Dashboard, without access to
  the admin editor. Save/disable changes the delivery revision and invalidates
  old challenges, grants, parts, single-download caches and runtime leases.
  Active current sessions can be kicked on renewal; rerun the normal loader.
- **Disable now** needs no compilation or body decryption and never publishes an
  unsaved draft. Failed builds, stale revisions and failed transactions keep the
  previous state. Both editors retain drafts and offer reload/error recovery.

## Authorization and cost

Writes require the platform-admin web session, same-origin policy, JSON and the
non-simple admin header. Internal full-store sync cannot read/write the addition.
Sources/backups use authenticated KM2 encryption with the existing secret; no
credentials or Lua are added to audit metadata. Source bodies are lazy/on demand.

The fresh loader start admits its enabled addition and existing owner gate with
one single-use, two-second permit each; a disabled/unconfigured addition has no
extra permit. Repeated/late checks still contact the server, and there is only the
existing 15-second revocation monitor. No per-frame hook, VM fallback weakening,
source fallback, new embedded-runtime version, or new FPS claim is introduced.

## Rollout and validation boundary

Deploy every web/server replica before enabling an addition; old servers cannot
apply it. Startup idempotently adds `admin_source_versions` and
`platform_addon_versions`; no existing owner source is rewritten by this migration.
Keep the existing `API_SECRET` and a verified database backup. Guard policy remains
24, retaining the 3.5.5 execution recovery and current legacy-build migration.
Offline standalone downloads and historical pre-lease running code cannot acquire
remote additions/revocation retroactively. A newly generated standalone OBF file
also stays independent of the platform addition.

`npm test`: **574/574 passing**, 455 top-level tests, zero failures/skips.

Regression coverage uses the real routes, PGlite and real Luau/WASM execution:
admin/owner/staff/secret permissions, CSRF, free/paid modes, both delivery modes,
raw-source integrity, backup bounds/deletion, transactional rollback/conflicts,
multiple-replica cache reconstruction, stale ticket/lease denial, multi-part
transport, runtime revocation, error identity, returns, yields and legacy rebuilds.
Client tests exercise drafts, backups, failed saves, recovery and safe text data.
Real Chromium checks cover 18 pages at 1440/768/390/320 px, including the two admin
pages and desktop/mobile editor error recovery, using fictional read-only data.

These are not production Roblox/executor/Windows FPS measurements or live
PostgreSQL replica-concurrency verification. The earlier unreproduced compile
screenshot and reported protected/raw FPS gap are not claimed fixed here.
