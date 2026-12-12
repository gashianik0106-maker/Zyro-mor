# 3.6.6 — Server-only bot avatars and searchable dark rainbow colors

> Historical release: the bilingual color labels and search aliases below
> were corrected to **English-only** in [3.6.7](RELEASE_3.6.7.md).

## Bot avatar: only the invoking server

`/profile avatar` now changes **this bot's server profile**, not its global
account avatar. People other than the application operator can use it when
they are the **current server owner, Administrator or have Manage Server**.
Ordinary members, script-manager/delegated/legacy whitelist roles and operator
IDs alone do not authorize a server-wide appearance change. This is separate
from, and does not relax, script ownership/guild authorization.

- Use Discord's [Modify Current Member](https://github.com/discord/discord-api-docs/blob/main/developers/resources/guild.mdx#modify-current-member)
  endpoint: `PATCH /guilds/{current guild}/members/@me`, with a validated image
  data URI and audit reason. The invoking client's own REST authentication
  selects the bot; no first-bot token or caller-supplied guild/bot ID is used.
- **Never call the global avatar endpoint or fall back to it**, even when
  Discord rejects the server update. Other guild avatars remain untouched.
- Reject avatar changes in DMs, missing/inconsistent guild contexts and
  unauthorized requests before any download or personal-profile save. Name
  and color options remain personal and usable by ordinary users/in DMs.
- Await the guild update before reporting success. Keep sanitized Discord
  rejection/rate-limit errors and any already confirmed personal name/color
  save. The success reply explicitly says the avatar changed only in this
  server.
- Use existing REST/Routes APIs, not a newly introduced GuildMember convenience
  option. Compatibility was exercised against **discord.js 14.16.3**, the
  declared dependency lower bound, using the real bot router and real REST HTTP
  to a local synthetic Discord endpoint. No dependency upgrade is required.

The inclusive **2 MB (2,097,152-byte)** maximum remains a maximum, not a minimum:
400 KB and smaller valid images are supported. Retain exact HTTPS Discord CDN
host/path allowlists, signed queries, no redirects/credentials/nonstandard
ports/fragments, an 8-second download timeout, metadata/response/actual-byte
bounds, and supported JPG/PNG/GIF MIME/signature agreement. Missing nullable
MIME never bypasses signature validation.

## Searchable dark rainbow, not only dark purple

Type an English or Indonesian color name in `/profile embedcolor` and choose
the suggestion. Partial searches such as `biru`, `merah`, `oranye` or `dark blue`
work without any website/script-list lookup. Recognized names may also be
submitted directly; the bot and API store the canonical palette hex.

| Color | Indonesian search | Canonical hex |
| --- | --- | --- |
| Dark red | Merah tua | `#7f1d1d` |
| Dark orange | Jingga tua / Oranye tua | `#7c2d12` |
| Dark yellow | Kuning tua | `#713f12` |
| Dark green | Hijau tua | `#14532d` |
| Dark blue | Biru tua | `#1e3a8a` |
| Dark indigo | Nila tua | `#312e81` |
| Dark violet | Violet tua | `#4c1d95` |
| Dark purple (default) | Ungu tua | `#2e1065` |

- All variants are dark; bright or arbitrary unlisted colors are rejected by
  **both** the bot and API. Invalid legacy colors fall back to dark purple on
  display. Default system/error/plan/webhook colors do not change.
- Persist color and name per Discord account using the existing internal-only
  profile API and atomic JSONB merge. Update only explicitly supplied fields:
  changing just the name no longer resets the chosen color.
- Show the actual saved color/name in the `/profile` preview and use the
  **panel owner's** saved appearance on **new panels**, even when a delegated
  manager publishes them. Existing posted panels are not retroactively edited.
  An unavailable optional profile lookup still permits panel creation using the
  brand default.
- Acknowledge before all HTTP, including configured activity logging; complete
  the original ephemeral reply once. Verify returned requested fields before
  claiming a save succeeded or performing a subsequent avatar update.

## Validation

- Five new requirement regressions failed against 3.6.5: non-operator guild
  avatar, color autocomplete, selected panel color, name-only color preservation
  in the API, and named-color persistence through the actual bot/API router.
- Focused profile/palette tests: **38 passed, 0 failed**.
- Frozen-tree `npm test`: **698 passed, 0 failed** (538 top-level tests).
- Chromium: **80 page/viewport combinations** at 1440, 768, 390 and 320 px,
  plus existing desktop/mobile interactions; zero document horizontal overflow
  or uncaught JavaScript errors. No Dashboard UI changes were needed.
- Repeatable static public-page builds, JavaScript syntax and whitespace checks
  pass. All 12 frozen code/test/tool hashes stayed unchanged during validation.
- Lower-bound discord.js 14.16.3 compatibility probe: passed. A 400 KB image
  produced exactly one authenticated self-member PATCH to the invoking guild,
  zero global-avatar calls, and a saved/previewed dark-red profile.

Coverage includes owner/admin/Manage Server permission formats, rejected
operator/delegation-only requests, DM/guild mismatch denial before mutation,
caller-ID spoof refusal, awaiting REST completion, no global fallback, real
Discord.js REST over local HTTP, real Axios body-size enforcement, 400 KB/2 MB
acceptance and 2 MB+1 refusal, CDN/MIME/signature/SSRF defenses, sanitized partial
failures, every dark palette choice, English/Indonesian autocomplete, immutable
dark palette checks, PGlite atomic field merges, name-only updates, fresh DM
reads and actual saved-color application to new panels.

## Rollout and scope

Deploy the updated website/server on all replicas first, then **restart all
updated bot processes**, stop old versions and allow slash-command registration
to refresh. A previously running bot still has its old code, including the
superseded global-avatar behavior; a successful website build is not a bot
restart. Use the avatar option **inside the intended server**, with a fresh
JPG/PNG/GIF attachment. Discord may independently reject/rate-limit changes.

No schema migration, data reset, script/source reupload, compiler/runtime,
protection, guild-linking, Team, plan, key/HWID or Platform Script changes.
The unwanted Dashboard platform banner stays removed. Existing source and
script-guild authorization boundaries remain intact.

Tests use synthetic/injected Discord/CDN endpoints and PGlite, including real
HTTP transports and the minimum supported library. They do **not** establish
live Discord guild-avatar availability, decoder acceptance, production command
registration, bot rollout, rate-limit behavior or multi-process PostgreSQL
concurrency. No production bot/avatar was changed during this work.
