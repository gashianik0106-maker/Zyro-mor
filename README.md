# Self-hosted text fonts

## Latin text and source code

Unmodified Latin WOFF2 files from pinned npm distributions:

| Local file / private CSS alias | Package | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| `kingmor-sans-latin.woff2` / `Kingmor UI` | `@fontsource-variable/inter@5.3.0`, `files/inter-latin-wght-normal.woff2` | 48,256 | `3100e775e8616cd2611beecfa23a4263d7037586789b43f035236a2e6fbd4c62` |
| `kingmor-mono-latin.woff2` / `Kingmor Code` | `@fontsource-variable/jetbrains-mono@5.3.0`, `files/jetbrains-mono-latin-wght-normal.woff2` | 40,404 | `18be452724bfdc236c074ca94a249a7f41a86752c7d04ab258ce9ed5651f6a7e` |

Copyright belongs to the Inter and JetBrains Mono project authors; complete
SIL Open Font Licenses and attribution are in `OFL-Inter.txt` and
`OFL-JetBrains-Mono.txt`. These binaries' internal names are unmodified; CSS
uses private aliases, not a claim of new authorship.

## Arabic, Japanese and Korean UI glyphs

The Studio translations include self-hosted, normal-weight Noto derivatives,
subsetted from `google/fonts` Git blobs. Arabic keeps the source font's Arabic
repertoire and shaping features; Japanese and Korean keep the glyphs used in
`workspace-i18n.js` and the language labels, plus required layout dependencies.
These CJK files cover the interface, not every possible customer-supplied name.
Other characters and emoji use normal platform fallbacks; icons are SVG.

| Source under `google/fonts/ofl/` | Pinned TTF Git blob | Local derivative / private family | Bytes | SHA-256 |
| --- | --- | --- | ---: | --- |
| `notosansarabic/NotoSansArabic[wdth,wght].ttf` | `f1d01edce4ebaedcbe9a06fc75fec07b304ec3df` | `kingmor-arabic.woff2` / `Kingmor Arabic` | 41,508 | `a2d03078b20e58e1482e5f425019805c108b8b576169cdb01bc66262c2ed04a9` |
| `notosansjp/NotoSansJP[wght].ttf` | `cdd8f083c1f5928ff3361f8cda4d3fc9462cbe89` | `kingmor-japanese.woff2` / `Kingmor Japanese` | 49,132 | `d7818e22c700f6de2a797d28752a858bd1cd4648af021771dfaaf771bdff0bb4` |
| `notosanskr/NotoSansKR[wght].ttf` | `b386890ba945e1f39448a6b59f20c5d194f58808` | `kingmor-korean.woff2` / `Kingmor Korean` | 14,260 | `0a119b64b1eeb538f131ef52f32d2da8446ca7b9c95f3ec6a29f6e7a9d6080a7` |

The original authors' copyright and SIL OFL 1.1 licenses are preserved in
`OFL-notosansarabic.txt`, `OFL-notosansjp.txt` and `OFL-notosanskr.txt` and inside
the font metadata. Derivatives use private internal names as well as CSS
aliases; no reserved upstream font name is used for a derivative.

To rebuild, obtain those pinned original TTF blobs from
`https://github.com/google/fonts` into an ignored source directory as
`notosansarabic.ttf`, `notosansjp.ttf` and `notosanskr.ttf`. With Python
fonttools 4.69.1, brotli 1.2.0 and zopfli 0.4.3 installed, run from the repo:

```sh
python3 tools/subset-ui-fonts.py path/to/ignored/font-sources
```

Rebuild the CJK subsets when adding translations. The script is local-only and
never sends translations, names or source code to a service.

## Serving and fallback safety

`web-theme.css` uses URL-only `@font-face` sources, never `local('Inter')` or an
unbundled `Inter` family. This avoids an installed Windows font alias selecting
pictograms for ordinary text. `font-display:swap` and platform fallbacks keep
text available if font downloads are blocked. Browser smoke checks inspect
actual rendered custom Arabic/Japanese/Korean glyphs, not only `lang` or `dir`.

The app explicitly allowlists all five assets before database-readiness
middleware. Inline app CSS uses root-relative URLs (including nested key pages);
the static stylesheet and generated landing preload use relative URLs for Pages
subpaths. No runtime CDN/font request or extra production dependency is needed.
