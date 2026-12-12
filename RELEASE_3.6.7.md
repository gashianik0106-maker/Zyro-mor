# 3.6.7 — English-only profile colors

> Historical release: [3.6.8](RELEASE_3.6.8.md) subsequently brightens the
> palette/default while retaining this English-only interface.

Correct the bilingual `/profile embedcolor` UI introduced in 3.6.6. The product
interface is English; color names should not have translated suffixes.

- Autocomplete now shows only **Dark red, Dark orange, Dark yellow, Dark green,
  Dark blue, Dark indigo, Dark violet and Dark purple**.
- Use English-only command help, examples, validation errors and profile-preview
  color descriptions. A preview reads `Dark blue · Panel profile`, without a
  translated color label.
- Remove non-English search/input aliases from the shared palette, so both bot
  and internal API accept the same English names/aliases or canonical hex.
  English partials and aliases such as `blue`, `dark red`, `navy` and `maroon`
  still work. Bright and arbitrary custom colors remain rejected.
- **Do not change palette hex values or saved profiles.** Existing canonical
  colors, name-only field merges, profile previews and new-panel colors continue
  working. Personal display names and other user-provided content are not
  translated or rewritten.
- Guild-only avatars, owner/admin/Manage Server permissions, no global fallback,
  the inclusive 2 MB image maximum and all CDN/signature/download defenses are
  unchanged. No compiler/runtime/protection or script-guild authorization change.

## Validation

- Three English-only regressions fail against 3.6.6, covering autocomplete
  labels, command help/validation and actual profile-preview descriptions.
- Focused profile/palette tests: **41 passed, 0 failed**. Coverage also verifies
  rejection of retired aliases before database writes, unchanged canonical
  colors, actual API persistence and guild-avatar safety.
- Frozen-tree `npm test`: **701 passed, 0 failed** (541 top-level tests).
- Chromium: **80 page/viewport combinations** at 1440/768/390/320 px plus
  desktop/mobile interactions; zero document overflow or uncaught JavaScript
  errors. These are website regressions, not live Discord UI validation.
- Repeated static builds, modified-JavaScript syntax and whitespace checks pass;
  all **12 frozen code/test/tool hashes** remain unchanged after validation.

## Rollout

Deploy the updated server and **restart every updated bot process**, stop old
versions and refresh slash-command registration so the new command help and
color suggestions appear. No schema migration, source reupload, profile reset
or manual color reselection is needed. A web build does not prove a bot restart
or live Discord command rollout; validation uses local/synthetic transports.
