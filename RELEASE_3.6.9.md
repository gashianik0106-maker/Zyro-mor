# 3.6.9 — Attribute panels to the Discord sender

New public panels show **`Sent by <Discord username/tag>`**, the actual sender's
user avatar and the existing timestamp, instead of `Kingmor 👑 • <script>`.
The sender is the Discord account publishing the panel, including an authorized
staff member publishing on a script owner's behalf.

## Identity and appearance

- Derive the footer only from the creating interaction's Discord user. Do not
  use the bot's renamed username, a server nickname, script name, command option
  or saved `/profile displayname` as embed identity. Legacy Discord accounts
  keep their real discriminator; modern usernames have no fabricated `#0`.
- Use Discord.js's user/default avatar URL, requesting a static 64 px PNG for
  custom avatars. When resolution is unavailable, retain the sender's name without an icon;
  never substitute the bot's identity or avatar. This does not upload or change
  any avatar.
- Remove the saved profile-name author from public panels. The private
  `/profile` preview uses the neutral title **Panel profile**, the selected
  color, sender footer and timestamp, not a saved name or bot-name fallback.
- Keep `displayname` as validated, atomically saved personal metadata; do not
  erase or reset existing values. English slash-command help explicitly says
  the label is not shown in embeds. Only color is promised for new panels.
- A panel still uses its **script owner's** validated saved color, not the
  delegated sender's color. Retain 3.6.8's brighter eight-color rainbow,
  English-only labels, same-hue legacy compatibility and purple default.
- Preserve user-entered panel titles/descriptions, the 2/2/1 button layout and
  custom IDs, quota, script-guild/owner/delegation checks, panel registration and
  cleanup of a newly sent panel if registration fails. Reject missing sender
  identity or mismatched guild context before HTTP/posting.

## Validation

- Nine targeted regression cases fail against 3.6.8 and pass after the change:
  sender/avatar footer, no saved-name identity, profile-service independence,
  real Discord account/avatar variants, missing-avatar fallback, accurate
  English help, and explicit/picker publishing through real API routes.
- Focused profile/palette/panel/guild suites: **89 passed, 0 failed**. Preserve
  owner-derived color, atomic profile persistence, title/description, button
  layout/IDs, same-guild authorization, registration and orphan cleanup.
- Final frozen-code `npm test`: **715 passed, 0 failed** (553 top-level tests).
- Real Discord.js **14.28.1** tests and a separate **14.16.3** lower-bound
  probe serialize modern/legacy users, default/static/animated user avatars and
  the private profile preview correctly, without a Discord login or network.
- Chromium: **80 page/viewport checks** at 1440/768/390/320 px and 21 groups of
  desktop/mobile interactions; zero horizontal overflow or uncaught JavaScript
  errors. These check website regressions, not the live Discord client.
- Repeated static builds, syntax and whitespace checks pass. All **19 frozen
  code/test/tool hashes** and the three static HTML hashes remain unchanged
  after validation.

The suite executes real bot handlers, actual Discord.js user objects,
authenticated server routes and PGlite with injected transports. No live
Discord login or production database is used.

## Rollout and limits

Restart **every updated bot process**, stop old versions and refresh Discord
slash-command registration so the corrected English `/profile` help appears.
Keep the current compatible server deployed on all replicas; this release has
no API/schema migration or profile reset. No compiler/runtime/protection, Team,
plan, key/HWID, Platform Script or Dashboard layout changes. The rejected
Dashboard platform banner remains absent. Guild-only avatar permissions and
2 MB/CDN defenses are unchanged.

Existing posted Discord messages are **not automatically edited**. After the
updated bot is running, create/replace the panel with `/setuppanel` to get the
new sender footer. Replacing a panel follows the existing panel lifecycle; it
does not bulk-edit old message copies.

Local tests, REST probes and website browser checks do not establish live
Discord appearance, a production bot restart or command registration rollout.
No production Discord message, avatar or profile has been modified by testing.
