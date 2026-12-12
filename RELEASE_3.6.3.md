# 3.6.3 — Delete owned teams, Discord names and personal `/profile`

## Team

- The owner can choose **Delete team** and confirm the warning. Cancel sends no
  request. The API checks committed ownership, not a browser flag, cached team,
  membership or platform-admin status.
- Remove the team and detach its shared scripts in one transaction. All original
  scripts stay with their owners, including scripts shared by other members;
  guild associations, source versions, originals, backups, keys and loader
  policies remain unchanged. Other teams and their sharing are unaffected.
- Report success only after COMMIT. Either-store/COMMIT failure rolls back both
  stores and leaves both caches unchanged. The UI preserves the failed card and
  invitation draft, prevents duplicate deletion, and restores controls even if
  the list was refreshed while deletion was pending.
- Legacy full-store Team writes now return 409 without changing data or caches.
  Internal Team refreshes read committed state. Old script snapshots cannot
  restore removed sharing, and cannot assign a new script to a team. Team
  quotas, Premium+ requirements and other owner/member rules are unchanged.
- Show Discord display names and usernames for owners, members and shared-script
  authors. Keep personal IDs internally for permissions/invitations, not as
  visible labels. The distinct **Team ID** remains available for invites.
- OAuth now saves `global_name` alongside `username`. Existing users keep their
  username; the next Discord login refreshes both. Resolve never-logged-in
  invitees through the configured bot, in a bounded, cached, best-effort lookup
  after Team authorization. There is no public user-directory endpoint.
- If a name is unavailable, use an explicit neutral label, not a numeric ID.
  All names remain plain text. Version `/team.js` to bypass old static caches.

## `/profile`: reproduced failure and fix

The real interaction router previously treated `/profile` as a script-management
command. An ordinary account received **“No permission in this server”** before
any profile API request; DMs were also blocked. Earlier tests explicitly expected
that denial, so their passing result did not demonstrate personal-profile access.

- Split personal-profile acknowledgement from the guild/manager gate. Ordinary
  Discord users can view/save their **own** panel profile, including in DMs.
- Always derive the account ID from the interaction user; no option can target
  someone else's profile. Script management still requires the existing
  owner/delegation AND script-guild checks.
- Acknowledge once before HTTP and edit that original reply. Failed
  acknowledgement prevents writes; API errors/unconfirmed saves remain errors.
- Keep brand dark purple, validated 1–32-character names and operator-only global
  bot-avatar changes. `displayname` labels **new panels**, not Discord nicknames,
  the bot's global username or existing messages. It is not a Discord identity
  and is not used for Team member labels.
- Regression tests exercise the actual bot router, actual profile API handlers
  and PostgreSQL persistence, then read the saved profile through a fresh bot
  instance without a manager/guild member object.

## Deployment

1. Deploy this server first. Startup adds nullable `users.global_name`
   idempotently; no manual migration, source reupload or data reset is needed.
2. Stop old server/bot versions and run the updated bot. Let it refresh global
   slash-command registration so the updated `/profile` definition is active.
3. Refresh `/team`; its controller URL is versioned. Discord user lookups use an
   already configured bot token; name lookup failure never authorizes anything
   or prevents deleting a team.

No compiler/runtime, protection, source-editor, Platform Script execution or
Dashboard-banner changes. Existing `/manager role` and `/manager bind` behavior
and all owner/guild boundaries are preserved.

## Validation

- Frozen-tree `npm test`: **662 passed, 0 failed** (504 top-level tests).
- Chromium: **80 page/viewport combinations** at 1440, 768, 390 and 320 px;
  desktop/mobile create, names, delete confirmation/cancel, failed-delete
  draft/control recovery and confirmed deletion/list reload all pass. No uncaught
  JavaScript or document horizontal overflow; existing admin editors and the
  absence of the unwanted Dashboard banner remain covered.
- Static landing regeneration is repeatable; JavaScript syntax and
  `git diff --check` pass. All eleven tested code/test/tool hashes remained
  unchanged during full validation.

### Validation boundary

Automated coverage includes owner/non-owner/unauthenticated deletion, atomic
rollback, COMMIT gating, stale replicas/snapshots, source/backup preservation,
authorized name resolution, unsafe-name rendering, duplicate/failed UI actions,
profile access without manager permissions and real API persistence. Database
tests use PGlite; Discord and successful preview mutations use injected
transports. They do not establish live Discord/authenticated production behavior
or real multi-process PostgreSQL concurrency.
