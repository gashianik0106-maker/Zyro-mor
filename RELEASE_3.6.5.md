# 3.6.5 — 2 MB avatars and small slash-attachment uploads

## No minimum of 1 MB

The limit is a **maximum**, not a required size. `/profile avatar` accepts a
supported image below 1 MB, including 400 KB. Raise the inclusive maximum to
**2 MB (2,097,152 bytes)** in attachment metadata validation, actual HTTP
response/body limits and the final downloaded-byte check. Derive the command
label/error limit from the same constant; 2 MB + 1 is rejected even if metadata
claims a smaller file.

## Why a 400 KB image could fail

The previous code accepted only the `/attachments/` CDN path. Discord slash
uploads also use `/ephemeral-attachments/`; a valid 400 KB PNG on that path was
rejected **before HTTP** with the misleading generic "up to 1MB" message. The
new regression reproduces this through the real interaction router on the old
code and passes after the fix. A public Discord API issue also includes this
slash-attachment shape: [discord/discord-api-docs#6459](https://github.com/discord/discord-api-docs/issues/6459).

This is a confirmed code-path bug, **not proof of the user's exact upload URL
or live Discord failure**, since no original file/error or production bot was
available in this task.

- Accept both attachment directories on the **same two allowlisted HTTPS
  Discord CDN hosts**. No arbitrary URL, redirect, URL credentials, nonstandard
  port, fragment, lookalike host/path or extension-only trust is introduced.
  Preserve signed query parameters, including their trailing separators.
- Normalize case/parameters in MIME metadata and the JPG alias. Discord's
  nullable/missing `content_type` may be detected from the actual image bytes;
  this never skips the JPG/PNG/GIF signature check. An explicit supported MIME
  type must agree with the signature. Other declared types are still rejected.
- Separate wrong URL/type/size, expired/unavailable download, CDN rate limit,
  Discord rejection and avatar-update rate-limit messages. Do not expose raw
  transport errors, signed attachment URLs or credentials. A downstream rate
  limit is not reported as a file-size limit.
- Keep operator-only **global bot-avatar** changes, awaiting `setAvatar` on the
  invoking bot. A saved display name is kept if the later avatar update fails.
  Ordinary members/DMs retain access to their own personal panel name/profile;
  they do not gain authority over the shared bot account.

## Validation

- Focused `/profile` regressions: **20 passed, 0 failed**.
- Frozen-tree `npm test`: **680 passed, 0 failed** (520 top-level tests).
- Chromium: **80 page/viewport combinations** at 1440, 768, 390 and 320 px,
  plus all existing desktop/mobile interactions; zero uncaught JavaScript or
  document horizontal overflow. No Dashboard UI changes were necessary.
- Repeatable static public-page builds, syntax and whitespace checks pass.
  All eight frozen code/test/tool hashes stayed unchanged during validation.

Coverage includes a valid exact-size synthetic 400 KB PNG on both ephemeral CDN
hosts, small/1 MB+1/1.5 MB/exactly 2 MB images, metadata and actual-response
2 MB+1 refusal, nullable/mismatched/unsupported MIME, signed-query preservation,
SSRF/redirect defenses, sanitized failure messages, and independent Discord rate
limits. A local injected CDN fixture uses **real Axios HTTP transport** to accept
400 KB/exactly 2 MB and reject a forged-metadata response above 2 MB. The actual
profile API/authorization/PGlite persistence and saved-name recovery tests remain
covered. PNG fixtures are generated in memory; no user images or binaries are
committed.

## Deployment

Deploy this version and **restart the updated bot processes**, allowing Discord
to refresh the `/profile avatar` command description. An old running bot still
uses its old URL/size validation even if the website has already updated. Attach
a JPG/PNG/GIF directly to the command; expired attachments must be reattached.
Discord may independently rate-limit global avatar changes.

No schema migration, source reupload, data reset, compiler/runtime/protection,
guild-linking, Team or Dashboard UI changes. The unwanted platform banner stays
removed. Tests use injected Discord/CDN transports and PGlite; even the local
HTTP fixture does not prove Discord's production decoder, rate limits, live
command registration or multi-process PostgreSQL behavior.
