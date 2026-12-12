# 3.6.4 — Missing panel scripts and 1 MB profile avatars

## Dashboard scripts versus `/setuppanel`

The Dashboard lists all scripts owned by an account. Discord management choices
must instead satisfy **the associated guild AND owner/current-guild owner
delegation**. Ordinary Dashboard publishing does not supply a guild; selecting
or inviting a bot on the website is not a script-guild association. Consequently
a fourth, unassigned upload can be present on Dashboard but absent from the three
already linked Discord choices. A disabled script can still be selected: its
status is not the explanation for the reported four-versus-three screenshot.

A regression fixture reproduces that exact count/name pattern through the real
bot router and real API handlers backed by PGlite. This demonstrates the code
path, **not an inspection or diagnosis of the production NAVY_SNIPER record**.

- `/setuppanel` always offers its scoped picker when no `script` option is
  supplied, including zero/one eligible scripts. It no longer silently posts the
  single older script while another upload is missing.
- **Link missing script** opens a form immediately, with no network wait or
  binding on opening/cancellation. The user explicitly pastes the script ID from
  Dashboard to link it to **this server**. The actual-owner-only, committed API
  rechecks ownership and rejects a script already linked to another guild.
  Delegated staff and generic administrators cannot link someone else's upload.
- After a confirmed link, refresh the list and let the user select the script;
  linking itself never posts a panel. A failed/unconfirmed link is not success;
  a committed link followed by a failed refresh is reported separately, with a
  working retry. `/manager bind script:ID` remains available and uses the same
  confirmation/error handling.
- Add **Refresh scripts**, Previous/Next pages of 25 and an optional `script`
  name-autocomplete option. The picker explains why unassigned or other-guild
  scripts are absent, without listing their names in unrelated servers.
- Sessions are bounded, expire after five minutes and are bound to the actor,
  guild, channel and application. Duplicate submissions are blocked; selected
  IDs must be on the current page. Selection and final writes recheck committed
  scope, permissions and the **selected script owner's** panel quota. Replaced
  panels still work at quota; failed persistence removes the orphan message.
  Old `setuppanel_select` menus expire instead of acquiring new authority.
- Each Dashboard card shows **Discord: server linked / link required** with
  expandable instructions and **Copy script ID**; an unassigned upload also has
  **Copy link command**. Views/copy buttons do not bind or move anything. Update
  the publish hint, setup page and guide to explain the explicit linking step.

Guild linking is metadata-only. No source timestamps, original/build/history,
keys, HWIDs, loader URLs, protections, source backups, Team sharing or platform
additions are changed by this flow. No bulk/implicit association or cross-guild
visibility is introduced. Existing unique owner-matched legacy-panel recovery
and the ban on moving a committed binding are preserved.

## `/profile` photos

- Raise the inclusive limit from 256 KB to **1 MB (1,048,576 bytes)** everywhere:
  command description, attachment metadata, Axios response/body bounds and the
  actual downloaded-byte check. Files above 256 KB and at exactly 1 MB are
  accepted when all other existing checks pass; files over 1 MB are refused.
- Keep JPG/PNG/GIF MIME/signature validation, allowlisted HTTPS Discord attachment
  paths, no redirects, no URL credentials/nonstandard ports/fragments and an
  eight-second timeout. Spoofed metadata cannot bypass the real-byte limit.
- Preserve operator-only **global bot-avatar** updates on the invoking bot, not
  another configured bot. Personal name/profile access still works for ordinary
  members and DMs. Discord can independently reject/rate-limit an avatar; the
  bot awaits the result and reports failure rather than claiming success.

## Deployment and use

1. Deploy the updated web server, then stop old bot processes and start the new
   bot. Let its slash-command registration refresh (`/setuppanel script` and
   `/profile avatar` descriptions changed). No schema migration or source
   reupload is required.
2. Refresh Dashboard. For an unassigned NAVY_SNIPER upload, expand **Discord:
   link required** and copy its **script ID**, not its loader URL.
3. In its intended server run `/setuppanel`, choose **Link missing script**,
   paste the ID and submit. Select NAVY_SNIPER in the refreshed picker. Or run
   `/manager bind script:ID`, then **Refresh scripts**. A script already linked
   elsewhere is deliberately not moved or exposed.
4. For an operator avatar, attach a JPG/PNG/GIF of at most 1 MB to `/profile`.
   Changing `displayname` affects new panel labels, not Discord identities.

The compiler/runtime remains `kingmor` / `KMR2` / guard policy 24. Team deletion,
Discord identity labels, source/admin authorization and the removal of the
unwanted Dashboard platform-addition banner are retained.

## Validation

- Frozen-tree `npm test`: **675 passed, 0 failed** (515 top-level tests).
- Focused picker/profile/guild/UI regressions: **73 passed, 0 failed**.
- Chromium: **80 page/viewport combinations** at 1440, 768, 390 and 320 px,
  plus desktop/mobile interactions, expanded guild-link instructions and exact
  ID/command copying without mutation. Zero uncaught JavaScript or horizontal
  document overflow. Existing Team/admin editor checks remain green.
- Static landing builds are repeatable; syntax and `git diff --check` pass.
  All twelve code/test/tool hashes stayed unchanged during final validation.
- The first full run exposed an existing flaky format assertion: encrypted,
  randomized output can coincidentally contain the text `KM13` while its actual
  image header is `KMR2`. A fixed-seed counterexample confirms this. Replace the
  whole-output substring ban with inspection of the actual encoded image header;
  no compiler, runtime, image format or protection implementation was changed.

Tests exercise the actual bot/API routes, explicit link and selection, source
neutrality, zero/one/many choices, pagination/search, cross-owner/guild denial,
revoked/stale/expired sessions, duplicate submits, acknowledgement failures,
COMMIT rollback and refresh recovery. Avatar tests cover sizes over 256 KB,
exactly 1 MB, 1 MB + 1, forged actual sizes, invalid types/signatures/URLs and
failed downloads/Discord updates.

The browser preview uses fictional, read-only data; successful Team mutations
are injected only in its tests. Database tests use PGlite and Discord/CDN calls
are simulated. They do **not** prove production binding state, live Discord
command rollout/avatar decoding/rate limits or real multi-process PostgreSQL
concurrency. Deploy and test the updated bot in Discord to verify those.
