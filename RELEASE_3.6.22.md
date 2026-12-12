# 3.6.22 — Super Premium, Mobile View, Keydrop, Transfer, Backup

## Live now (https://kingmor.up.railway.app)

- **Web**: UP (200). Temporary “Application failed to respond” during deploys is expected; homepage and login respond.
- **Bot (recovery on main)**:
  - Connects all configured Discord bots
  - Registers **`/keydrop`** and **`/keypremium`** (includes Super Premium)
  - Handles **Mobile View** 📱 button
  - Auto-owner helper + transfer/backup route modules on repo
- **Plans** (`plan-lifecycle.js`):
  - Super Premium → unlimited scripts / panels / obfuscations
  - Ultra → 20 / 30 / 30

## Modules on main
| File | Role |
| --- | --- |
| `keydrop.js` | Public 1–10 countdown + redeem key |
| `mobile-view.js` | 📱 Mobile View + strip fences |
| `script-transfer.js` | 5s confirm transfer |
| `source-backup.js` | PIN + AES-GCM backup |
| `kingmor-extras.js` | `/keydrop` + Super Premium |
| `routes-transfer-backup.js` | API routes for transfer + backup |
| `auto-owner.js` | Guild owner without bind |
| `bot.js` | Loader: tries `bot_parts8` → `bot_b64s` → recovery |

## Full panel bot restore
Agent API cannot push the ~237 KB `bot.js` in one shot.

**To restore full panel commands (Get Script, setuppanel, etc.):**
1. Download agent artifact `bot.3.6.22.patched.js` (or reconstruct from local `bot_parts8`).
2. In GitHub web UI → replace `bot.js` with that file (or `git push` from your machine).
3. Redeploy on Railway.

Until then, recovery mode keeps `/keydrop`, `/keypremium`, Mobile View, and the web app healthy.

## Open (dashboard / polish)
- Wire `server.js` quota paths to `PLAN_LIMITS` (see `APPLY_SERVER_LIMITS.md`)
- Dashboard Transfer + Backup tab UI
- Theme color picker / i18n / FPS pass on obfuscator
