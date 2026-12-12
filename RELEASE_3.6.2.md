# 3.6.2 — Team loading fix and owner/guild-scoped Discord managers

## Team

- Fix the first/existing-team rendering crash (`escapeHtml` was not defined in
  the browser), which left **Your teams** on Loading after Create.
- Use a separate DOM-based client: team/script/member names are text, not inline
  HTML or JavaScript. Create, rename, invite, join and share finish with usable
  success/failure states; failed requests preserve drafts and restore controls.
- Handle network, HTTP, invalid JSON, expired login and 15-second timeouts, with
  list retry/refresh and duplicate-submit protection.
- Await PostgreSQL COMMIT before reporting a successful change. Row-locked,
  committed operations preserve Premium/Ultra quotas, invite-only membership,
  owner-only rename/invite and script-owner sharing. Sharing changes neither
  the script's source version nor its Discord guild association.

## Discord

- Replace `/whitelistrole` with **`/manager role`**. For example:

  ```text
  /manager role role:@Staff
  /manager role role:@Staff action:remove
  /manager role action:list
  ```

  Existing stored delegations and plan/role limits are retained.
- Management requires **the script's guild AND the delegating owner**. A panel,
  guild-admin permission or generic manager role alone no longer exposes or
  authorizes someone else's scripts. Even an owner cannot see/manage their
  script from another guild.
- Apply this to autocomplete, paged/legacy menus, fresh selection checks,
  owner-only settings/lists and committed backend mutations. Key generation
  now uses the same scoped transaction as grants/revokes/resets. Old panel
  buttons revalidate their guild before retrieving keys/loaders or changing
  roles/devices. Delayed cookie rewards use the creator's current permissions.
- Targeted panel/buyer-role operations and exact-message cleanup replace their
  full-store writes. Stale snapshots cannot restore revoked manager roles,
  removed panels or buyer mappings, or move a committed script guild or Team
  share. Deleting a script also clears its panel slots and buyer-role mappings
  atomically. Bot config refreshes read committed state across replicas.
- Panel quotas use the committed plan/count, not a cached Premium/Ultra flag;
  trials retain Free counters and existing panels remain replaceable after a
  downgrade. Cookie-prize autocomplete requires management scope. Legacy
  internal HWID management resets require the actor/guild; Discord self-resets
  recheck the committed panel, key holder and cooldown. The obsolete external
  whitelist handler fails closed instead of using a global key snapshot.
- Delegation grants check the owner's committed plan, and role cache publication
  waits for COMMIT. Owners can still remove delegated roles after plan expiry.

### New uploads and legacy records

For an upload that has no guild yet, its **actual owner** runs this once in the
intended server, using the script ID displayed on Dashboard:

```text
/manager bind script:YOUR_SCRIPT_ID
/setuppanel title:... description:...
```

Unassigned scripts are never advertised globally. A repeat link to the same
server is safe; an already-linked script cannot be rebound to a different
server. Staff and server admins cannot link someone else's script.

A legacy null/absent `guildId` script with exactly one owner-matched panel still
works in that panel's guild. Conflicting/missing/unproven legacy associations
stay hidden until the owner explicitly links them. Removing the last valid
legacy panel preserves its guild association.

## Deployment and boundaries

Deploy the server first, then this bot version; stop old bots and let Discord
refresh slash commands. No schema migration, source rewrite or reupload is
required for valid single-guild legacy panels. There are no obfuscator/runtime,
key/HWID protection or Platform Script execution changes, and the removed
Dashboard Platform addition banner remains absent.

Regression coverage includes real rendered Team UI, real API/DB transactions,
owner/delegation/guild matrices, explicit foreign IDs, stale selections and
snapshots, legacy onboarding, failure rollback and browser viewport/interaction
checks. Discord is simulated and database tests use PGlite; live Discord,
authenticated production usage and multi-replica PostgreSQL concurrency are not
claimed as verified.

## Validation

- `npm test`: **641 passed, 0 failed** (490 top-level tests), including Team,
  guild/owner isolation, stale replicas, commit failure and delegation expiry.
- Chromium UI smoke: **80 page/viewport combinations**, plus desktop/mobile
  Team and admin-editor interactions; no uncaught JavaScript or horizontal
  document overflow. The preview is fictional/read-only, not production.
- Static landing build, JavaScript syntax checks and `git diff --check` pass.
- Existing PR90/91 changes are retained. Compiler/runtime, admin source editing,
  Platform Script controls and all delivery protections are preserved.
