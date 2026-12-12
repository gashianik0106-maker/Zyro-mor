# 3.6.8 — Clearer, balanced embed colors

The previous accents were too dark. Replace near-black shades with more visible
rainbow mid-tones, without switching to pure neon values or changing the product's
English-only interface.

| Color | Previous tone | Updated tone |
| --- | --- | --- |
| Red | `#7f1d1d` | `#ef4444` |
| Orange | `#7c2d12` | `#f97316` |
| Yellow | `#713f12` | `#eab308` |
| Green | `#14532d` | `#22c55e` |
| Blue | `#1e3a8a` | `#3b82f6` |
| Indigo | `#312e81` | `#6366f1` |
| Violet | `#4c1d95` | `#8b5cf6` |
| Purple / default | `#2e1065` | `#a855f7` |

- Autocomplete and profile previews use simple English labels such as **Blue**
  and **Red**, not the now-inaccurate `Dark …` labels. Update command help and
  validation examples accordingly; do not reintroduce translated names.
- Lighten the shared purple default for newly generated system/error/plan and
  execution-webhook embeds as well as profile previews/new panels. A user's
  custom color still does not recolor unrelated system embeds or other users.
- Preserve saved **hue choices**: the eight previous hex values and former
  English `Dark …` names normalize to the matching current color. A saved blue
  profile stays blue, rather than falling back to the purple default.
- Read-time normalization does not rewrite stored rows or timestamps. Name-only
  updates preserve the existing hue identifier using the same atomic JSONB
  merge; explicit color selection saves the current canonical hex. No reset,
  migration or manual color reselection is required.
- Retain the palette allowlist, case/length/control-character validation,
  English-only search, immutable theme objects and safe fallback for unknown
  legacy values. Arbitrary custom hex values remain rejected.

## Validation

- Four requirement regressions fail against 3.6.7: the old default/tone range,
  old hue normalization, legacy profile API reads and legacy preview/new-panel
  rendering.
- Focused profile/palette tests: **44 passed, 0 failed**. Cover every previous
  hex/name mapping, canonical API persistence, unchanged rows/timestamps on
  reads, name-only preservation and actual rendered profile/panel color.
- Palette luminance checks ensure each new tone is at least three times its
  previous relative luminance and stays within the chosen mid-tone range.
  These measure colors only, not full Discord UI accessibility or subjective
  aesthetic quality.
- Frozen-tree `npm test`: **704 passed, 0 failed** (544 top-level tests),
  including the shared-default execution-webhook regression.
- Chromium: **80 page/viewport combinations** at 1440/768/390/320 px plus
  desktop/mobile interactions; zero document overflow or uncaught JavaScript
  errors. A separate synthetic before/after palette review at 1000 and 390 px
  also has no horizontal overflow; it is not a live Discord screenshot.
- Repeated static builds, modified-JavaScript syntax and whitespace checks pass;
  all **15 frozen code/test/tool hashes** remain unchanged after validation.

## Rollout and scope

Deploy the updated server on every replica, **restart all updated bot
processes**, stop old versions and refresh slash-command registration. Mixing
old and new palette validators is unsupported. Existing posted Discord embeds
are **not** edited retroactively; the new tones apply to profile previews and
newly generated embeds/panels.

Guild-only avatar scope and owner/admin/Manage Server authorization remain
unchanged, including no global-avatar fallback and the inclusive 2 MB image
limit/CDN defenses. No schema, source reupload, compiler/runtime/protection,
script-guild authorization, Team, plan, key/HWID, Platform Script or Dashboard
layout changes. The rejected platform banner stays removed.

Local synthetic transports, PGlite, screenshots and website browser checks do
not establish live Discord appearance/command rollout or a production bot
restart. No production Discord bot/avatar or existing panel was modified.
