# 3.6.21 — Real Discord profiles, no second invite

Fixes the website bot picker showing invented names/default pictures and staying
open after a bot has already been detected in a user's Discord server.

## Discord is the profile source

- The picker and Dashboard show the matching bot's actual Discord display name,
  username/tag and avatar, reported by its authenticated Discord client.
- Selecting a server uses that bot's server nickname/avatar where available,
  falling back to its actual global Discord profile, not website branding.
- Manual `BOT_NAME`, `BOT_TAG`, `BOT_AVATAR` and the numbered equivalents no
  longer override or fabricate identities. **Main bot / Bot 2 / Bot 3** are
  slot labels only. An unknown profile stays **Discord profile pending**;
  a failed avatar load uses a neutral unavailable state, not a made-up picture.
- Validated Discord user IDs/avatar hashes construct first-party HTTPS CDN
  paths. Animated avatars and Discord's real default-avatar algorithm are
  supported; arbitrary image URLs and invented `#0` tags are not accepted.
- Self user/member profile changes and ordinary heartbeats refresh the display.
  This never renames a Discord account, changes its global avatar, fetches other
  members' profiles, or refreshes slash registration just for a profile update.

## Already installed means continue

- Default `/select-bot` automatically saves an unambiguous installed bot and
  replaces the picker with the workspace. No extra **Continue** click.
- A newly invited bot takes priority in its chosen server while that picker
  remains open (including return/focus from Discord). Otherwise an installed
  saved choice or the sole installed bot can continue—even when the account
  belongs to several Discord servers. Ambiguous choices stay manual. A full
  reload forgets the in-progress invite target; it does not invent a saved one.
- Installed rows show **Use bot**, not another **Invite** prompt. A selected
  server is pinned in its invite link. A join in a different server or an
  already-installed alternative does not finish the requested invite.
- **Switch bot / Check / change bot** uses `/select-bot?switch=1`, preserving
  deliberate switching instead of immediately redirecting an operator back.
  Intentional row/keyboard selection still completes the handoff.
- Installation and readiness are different: command registration or initial
  data sync can be pending after the bot joins. The picker can continue while
  honestly reporting that pending state; it never labels it command-ready or
  requires another invite. Stale/offline/mismatched/unavailable reports do not
  auto-complete.
- The picker checks every five seconds while visible and on return/focus.
  Dashboard profiles refresh more slowly and never select or redirect a user.

## Persistence, privacy and preserved behavior

- Automatic selection rechecks **committed** bot presence, expected application
  identity and the authenticated user's own OAuth guild snapshot on the server.
  A browser-supplied guild ID cannot extend that snapshot. Other guilds' names,
  nicknames and avatars are not sent to the account.
- A successful response waits for both the user's saved preference and explicit
  authenticated-session persistence before navigation. This prevents the next
  web replica seeing the previous choice. Failed saves remain retryable with
  no false success redirect; a preference may already be committed if the
  later session write fails, so retrying is safe. Writes are bounded to 30/min.
- Heartbeats merge only their own bot entry under the existing row lock. Profile
  fields are allowlisted; tokens, arbitrary URLs and extra payload fields are
  never included in public profiles. No per-visit Discord REST profile probe.
- Only unnumbered main, 2 and 3 remain. The actual main application ID and token
  source, invites, Client Secret OAuth flow, callback/state/cookies and official
  community verification are unchanged. No claim to repair the separate
  production login issue.
- No schema migration, account reset, bot promotion, script/guild rebinding,
  panel recreation or transfer, saved panel-profile rewrite, color/avatar-limit
  change, backup change or compiler/runtime/key/HWID protection change.
  Panel **Sent by** remains the invoking Discord user, not the bot profile.
- Existing published changelog messages and once-only read markers are not
  overwritten or re-armed by a package deployment. Future notes still use
  **Admin → Changelog → Publish update**.

## Rollout

Deploy the web server, then upgrade/restart the current bot runner so it sends
Discord user/member profile fields. Keep the existing tokens/application IDs
and one active client per token; no secret rotation or new credentials are
required. Wait for a heartbeat or return to the picker. Old bot reporters remain
compatible for presence but cannot supply a profile they never reported; during
a mixed-version rollout the UI stays neutral rather than inventing one.

Real detection needs the signed-in account's current Discord guild snapshot and
a fresh matching heartbeat. An expired/missing snapshot or unavailable bot is
not treated as verified membership; manual selection remains available. Guild
membership is point-in-time information, not a grant to manage scripts or a
proof that every Discord permission/button works.

## Validation

- **20/20** dedicated bot-profile/picker tests: real-client heartbeat fields,
  self-profile refresh, name/avatar/default-avatar validation, committed scoped
  persistence, privacy, installed-vs-ready states, server-side auto-selection
  validation, session commit ordering/failure recovery, actual client handoff,
  multiple servers, requested-bot priority, deliberate switching and safe text.
  All **11 initial backend requirements failed against the old behavior**.
- Full suite **846/846**; focused bot/profile/OAuth/session/Team/changelog/UI
  suite **251/251**, no skips or failures.
- Chromium **88 page/viewport + 12 login-error checks** at 1440/768/390/320px,
  plus four bot handoff flows and the four existing changelog flows. No
  horizontal overflow or uncaught JavaScript errors; exactly three bot/invite
  rows remain. Keyboard switching and save-failure recovery are included.
- Syntax, whitespace and deterministic static generation pass. Existing OAuth,
  shared main identity, panel/interaction handlers and compiler/protection paths
  are checked for unchanged content.

Test accounts, profiles and credentials are fictional; SQL uses local PGlite.
Browser tests intercept fictional presence/selection endpoints in the read-only
preview and block external requests, so avatar assertions check the exact
Discord CDN paths and neutral error fallback—not production photographs. No
real Discord invite/login, profile change, production preference write or live
Railway/bot-runtime verification is claimed. Ignored local evidence:
`.ui-preview/discord-picker3621/`.
