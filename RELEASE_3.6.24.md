# 3.6.24 — Maintenance controls restored

**2026-11-23 · guard policy 25 unchanged · KMR2**

The missing **Maintenance** tab is back under **Account → Admin → Maintenance**
(`/admin/maintenance`), with an **Open Maintenance** shortcut on Admin Overview.
This restores real persisted on/off behavior, not only a navigation link.

## Using the control

1. Sign in with an actual Kingmor admin account and open **Admin → Maintenance**.
2. Edit the public message and **Enable maintenance** switch. Typing is a draft,
   not a service change. The ON/OFF badge shows the last confirmed saved state.
3. Press **Save maintenance**. Activation asks for confirmation and is confirmed
   only after the database commits. To restore access, turn the switch off and
   save. Admin sign-in and this control stay available while maintenance is on.
4. If another Admin tab changed the settings, **Reload saved** before retrying;
   a failed, timed-out or stale save keeps the draft instead of claiming success.
   The saved-page preview does not activate maintenance.

The earlier upstream release disabled maintenance completely, including its
settings, page, delivery checks and bot check. Because that release ignored old
stored true flags, **deploying this restoration does not reactivate them**.
Existing legacy settings remain effectively OFF until an explicit admin save
opts into the restored control. No production setting was changed during tests.

## Behavior and boundaries

- Fresh committed PostgreSQL settings are authoritative across replicas. The
  admin save locks the settings row, validates the loaded revision and preserves
  unrelated settings. It does not optimistically publish uncommitted changes.
- The save API requires an actual admin session, same-origin JSON and the
  explicit custom admin header. A requester ID, delegated role or internal bot
  secret alone cannot enable or disable maintenance.
- Normal dynamic website pages/APIs pause with HTTP 503, `no-store` and a retry
  hint. Public messages are text-only/escaped. Public status exposes only the
  effective boolean and the currently public message, not settings or revisions.
- New loader delivery, cached payload parts/grants, HWID authorization and
  running Dashboard leases enforce the same committed state for paid and Free
  Mode. Lua/protocol denials remain HTTP 200 so HttpGet executes the safe refusal.
  Running sessions stop at the **next lease check**, not instantaneously.
- Discord redemption checks locked committed maintenance before consuming a
  key. Bot access commands, selections, Mobile View, keydrop, linking and cookie
  rewards check status after acknowledgement. Modal opening is still immediate
  without HTTP/defer. Notices escape Markdown, suppress mentions and do not echo
  transport/provider errors. Unknown/failed status is not treated as OFF.
- Admin sessions, sign-in/sign-out, legal pages, health/readiness and known
  static assets remain reachable. `/panelcheck` remains diagnostic tooling.
  Authenticated bot reads, pending internal store flushes and guild heartbeats
  continue for safe hydration/recovery. This is an access pause, **not a database
  freeze or a security boundary against a compromised trusted bot credential**.
- No scripts, keys, panels, account data, personal vault backups or saved source
  are deleted. Already-admitted work can finish. Already-downloaded standalone
  OBF files, pre-lease clients and a separately hosted static landing page do not
  acquire remote revocation retroactively. The compiler/guard policy is unchanged.
- Existing Studio themes/languages, actual Discord identities, full 33-command
  bot, Changelog, key/HWID/revocation checks and default-OFF platform addition are
  retained. No automatic maintenance activation or Changelog publication occurs.

## Verification

| Check | Result |
| --- | --- |
| `npm test` | **915/915 passed**, no skips/cancellations |
| Disposable PostgreSQL 16: Maintenance + Studio suites | **48/48 passed**, including independent settings-writer and activation-vs-redemption commit/rollback races |
| Full browser smoke | **100 page/viewport checks** at 1440 / 768 / 390 / 320 px; no horizontal overflow or uncaught client exceptions |
| Maintenance browser flows | **4/4**: safe draft, activation cancel, failed-save retention, stale revision/reload, confirmed ON/OFF, reload persistence and public page |
| Existing browser flows | **2 Studio**, **4 installed-bot handoff**, **4 Changelog** flows retained |
| Real Express/SQL tests | Signed admin/user sessions, same-origin rejection, actual middleware ordering, recovery/static access and executable Lua denial |
| `npm run build:landing`, JavaScript syntax, `git diff --check` | Passed |

An earlier browser run alongside the full regression suite reached a screenshot
step deadline. The final complete serial browser run passed without changing or
skipping the assertions. Private logs, screenshots and the final JSON report stay
ignored under `.ui-preview/maintenance3624/` and `.ui-preview/screenshots/`.

To repeat the independent SQL suite against a disposable local Unix-socket
PostgreSQL 16 server on port 5434:

```sh
KINGMOR_TEST_PG_SOCKET=/absolute/socket/directory \
  node --test tests/maintenance.test.js tests/workspace-studio.test.js
```

The browser preview remains fictional and read-only. Successful save/failure
browser fixtures intercept local browser requests; they do not enable preview
mutations or change production. The standalone public maintenance preview is a
separate HTTP-503 fixture, not evidence that production is down.

## Rollout

Deploy **3.6.24 to every server replica first**, then restart the configured full
bots and stop old writers. Keep maintenance OFF until all old server replicas
are gone; those versions deliberately ignored it. No account/panel recreation,
secret rotation, manual quota patch, startup-script replacement, command change
or database reset is required. Existing legacy flags remain OFF until an admin
explicitly saves the restored switch.

Local tests are not proof of a production activation, live Discord interaction,
OAuth credential repair, Roblox/device FPS result or an independently verified
public deployment. Those unrelated issues are not declared fixed here.
