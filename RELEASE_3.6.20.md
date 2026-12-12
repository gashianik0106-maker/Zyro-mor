# 3.6.20 — A small hello for every new update

Adds the **2 December 2026** changelog and an admin-managed announcement
system. The initial message covers the three-bot lineup and this new changelog;
a later deployment never overwrites messages the admin has already published.

## What readers see

- A compact floating update card, **not full screen**, with the original
  first-party **Kingmor Spark** SVG emoji. No backdrop, page scroll lock,
  autofocus or focus trap. Close (X), **Got it** and Escape dismiss it.
- **One display per published revision**: refresh, navigation and ordinary
  guest-to-login handoff do not repeat the same card. Signed-in status is
  durable per account; guests use browser/site storage, with fallbacks.
- A permanent **Changelog** tab (`/changelog`) in the public navigation and
  Account section/menu. The latest 50 updates remain readable after closing
  the popup, with versions and dates. Viewing history does not open a popup.
- Active source modals defer the announcement. Login/onboarding and Admin
  surfaces stay focused; the Admin preview does not consume the reader marker.

## Admin → Changelog

Open `/admin/changelog` or use the new Changelog tab / **Write an update** link
in Admin. Edit the prefilled title, version/label and message, check the live
card preview, then press **Publish update**.

Only publishing creates a new revision and announces it; typing does not send
half-written messages. Open visible tabs check within 30 seconds, and new visits
check immediately. Messages, line breaks and ordinary Unicode are plain text;
HTML/script/Lua is never executed. The emoji is fixed artwork, not a remote asset.

Drafts survive failed saves and revision conflicts. Reload asks before discarding
unsaved work. A successful save is confirmed only after PostgreSQL commits;
stale publishers and repeated retry submissions cannot overwrite a newer post.

## Persistence and safety

- Isolated targeted `app_store` records for public history and per-account
  displayed revision. No new schema/table, bot snapshot authority, account reset,
  script/profile/panel/binding migration, or source/backup changes.
- Existing admin-session + same-origin JSON/custom-header controls protect
  publishing. An internal API secret or delegated Discord role is not enough.
- A shared state-row lock and conditional seen upsert make an account claim
  one-use, including stale-tab and newer-revision handling. The committed claim
  is recorded immediately before rendering: a crash/navigation at that exact
  moment can suppress the card, but history is always available.
- Guest local/session storage is origin/browser-specific. Clearing or blocking
  it, private browsing, another site/browser or unavailable tab coordination
  can show the guest card again. Durable account status works without storage.
- Titles: 80 characters; labels: 32; messages: 6,000 characters / 12 KB UTF-8;
  history: 50 updates. Public polling requests only the latest entry, uses
  bounded HTTP, pauses while hidden and does not interrupt the app on failure.
- Privacy copy discloses read-status storage. The static landing uses the same
  component and a credential-omitting request to the official public feed;
  no credentialed CORS or cross-origin mutation permission is added.

Only main, bot 2 and bot 3 remain. Existing Client Secret OAuth, callback/state,
session/cookie protections and short visitor retry message are unchanged.
The earlier production login failure is not claimed repaired by this feature.
Compiler/runtime/protection, Discord attribution/colors/avatars, Team/manager/
admin encrypted backups and the independent Platform Script remain intact.

## Validation

- Changelog requirements **19/19**: validation/escaping, actual admin authority,
  committed history, conflict/retry/rollback behavior, one-use account claims,
  stale tabs, browser once-per-update/handoff, storage failure, text-only preview,
  draft recovery and modal deferral.
- Full suite **826/826**; focused changelog/bot/OAuth/session/Team/profile/UI suite
  **231/231**, no skips or failures. Only injected fictional providers/local
  PGlite; no production publishing, credential probe or Discord login test.
- Browser **88 page/viewport + 12 login-error checks** at 1440/768/390/320px,
  plus four complete changelog flows: first visit, close/reload/navigation,
  login handoff, a new revision, history, Admin preview, failure/draft recovery,
  publish and once-only reader display. No horizontal overflow/uncaught errors;
  all four widths retain exactly three bot rows/invites.
- Syntax, whitespace and deterministic static generation pass. Core bot,
  shared main identity, actual OAuth handlers and compiler/runtime/protection
  modules remain unchanged. Ignored local evidence: `.ui-preview/changelog3620/`.

The live preview is still read-only. Browser tests intercept only fictional
changelog endpoints for the publishing flow; they do not mutate production.
