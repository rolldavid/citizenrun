# Third-party notices

This file lists third-party material in this repository that is not an npm dependency. The licences of npm dependencies are checked by `pnpm check:licenses`.

## Fonts

The font files in `packages/cards/assets/fonts/` are instanced and subset copies of one font family. It is licensed under the SIL Open Font License 1.1 with no Reserved Font Name, so the modified files keep their family name.

### Plus Jakarta Sans

- Author: Tokotype
- Source: https://github.com/tokotype/PlusJakartaSans, as distributed in https://github.com/google/fonts (`ofl/plusjakartasans`)
- Licence: SIL Open Font License 1.1, text in `packages/cards/assets/fonts/OFL-PlusJakartaSans.txt`
- Files: `PlusJakartaSans-Regular.ttf`, `PlusJakartaSans-SemiBold.ttf`, `PlusJakartaSans-Bold.ttf`, `PlusJakartaSans-ExtraBold.ttf` and their `.woff2` copies

### Noto Sans Regular

- Author: The Noto Project Authors
- Source: https://github.com/notofonts/latin-greek-cyrillic, release NotoSans-v2.015, the static unhinted `NotoSans-Regular.ttf`, unmodified
- Licence: SIL Open Font License 1.1, text in `packages/shared/src/forms/OFL-NotoSans.txt`
- Files: `packages/shared/src/forms/noto-sans.ts`, which holds the font's bytes as base64; used to fill official forms with names outside WinAnsi

## Base map

The app draws its base map from vector tiles and label glyphs that it fetches at run time from OpenFreeMap (https://openfreemap.org). It does not redistribute them: no tile, glyph or OpenStreetMap data is stored in this repository, the database or the data bundles.

- Tiles: they follow the OpenMapTiles schema (© OpenMapTiles, https://openmaptiles.org) and are built from OpenStreetMap data (© OpenStreetMap contributors, Open Database License, https://www.openstreetmap.org/copyright)
- Label glyphs: Noto Sans, under the SIL Open Font License 1.1
- Credit shown: the map's attribution control shows the line "OpenFreeMap © OpenMapTiles Data from OpenStreetMap" on phones and on the web

## Data

### Nickname data

- carltonnorthern/nicknames, names.csv, Apache License 2.0; read by the data pipeline at a pinned commit to build the given-name alias list
- Source: https://github.com/carltonnorthern/nicknames
