# Full bot restored in 3.6.23

`bot.js` is now the complete, directly readable 33-command panel bot, including
Mobile View and the scoped, persisted `/keydrop` flow. It is not the 3.6.22
recovery stub and does not need reconstruction from chunks or chat artifacts.

Use the existing `npm start` / `index.js` runner. Deploy the new server/schema
first, then restart the configured full bots and stop old writers. Shared plan
quotas are already implemented; no manual server-limit snippet, `package.json`
start-script replacement, panel recreation or data/secret reset is needed.

Do **not** overwrite the current bot using historical `bot.part*`, base64/chunk
recovery files or the obsolete 3.6.22 manual instructions. Those files/release
notes are retained as history, not a current deployment procedure.

See `RELEASE_3.6.23.md` for verified local tests, rollout boundaries and unresolved
live Discord/Railway/OAuth checks. A successful local test does not prove a live
Discord command registration or production deployment.

## Maintenance controls (3.6.24)

The full bot now honors the restored Admin → Maintenance switch. Deploy 3.6.24
on **all server replicas first**, then restart the configured full bots. Keep
maintenance OFF until rollout is complete; an old server still ignores it.
Legacy ignored flags do not reactivate on deployment. `/panelcheck` remains
available for diagnostics; access actions pause safely if status is unavailable.
No slash-command definitions, bot identities, panels or secrets are changed by
this maintenance-only update. See `RELEASE_3.6.24.md`.
