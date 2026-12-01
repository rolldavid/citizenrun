# The end-to-end base map

The seeded end-to-end stack draws its map over this folder instead of a base map from an outside
host, so no journey or phone flow depends on a third party. `scripts/e2e-stack.ts` serves the
folder on `http://localhost:8090` (through `scripts/e2e-map-server.ts`) and starts the API with
`MAP_TILES_URL` and `MAP_GLYPHS_URL` pointing there. Set `E2E_BASEMAP=real` to keep the real base
map instead (design-review captures and device checks); the stand-in for staging never serves this
folder.

## What is here

- `tiles.json`: a TileJSON whose tiles all answer empty (204, no body), so the base map draws land
  only. Its `vector_layers` name the source layers the map style draws from, with no fields, so
  the map library finds each layer the style asks for and raises no error over the empty tiles.
  The district, office and mask tiles still come from the API.
- `fonts/<stack>/0-255.pbf`: the `0-255` glyph range of the three label fonts the map style names,
  `Noto Sans Regular`, `Noto Sans Bold` and `Noto Sans Italic`. The server answers any other range
  with an empty glyph set.
- `SHA256SUMS`: the checksums of the three glyph files.

## Source and licence

The glyph files are the ranges the production map style's glyph host serves, downloaded unchanged
from `https://tiles.openfreemap.org/fonts/<stack, spaces as %20>/0-255.pbf`. They are built from
the Noto Sans fonts (with the other Noto families each stack falls back on), which are licensed
under the SIL Open Font License, Version 1.1 (https://openfontlicense.org). Noto Sans: Copyright
2012 Google Inc. All Rights Reserved.

## Refreshing the glyphs

From the repository root:

```sh
curl -fsS -o 'apps/mobile/e2e/fixtures/map/fonts/Noto Sans Regular/0-255.pbf' 'https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/0-255.pbf'
curl -fsS -o 'apps/mobile/e2e/fixtures/map/fonts/Noto Sans Bold/0-255.pbf' 'https://tiles.openfreemap.org/fonts/Noto%20Sans%20Bold/0-255.pbf'
curl -fsS -o 'apps/mobile/e2e/fixtures/map/fonts/Noto Sans Italic/0-255.pbf' 'https://tiles.openfreemap.org/fonts/Noto%20Sans%20Italic/0-255.pbf'
```

Then write the checksums again and check them, from this folder:

```sh
shasum -a 256 'fonts/Noto Sans Regular/0-255.pbf' 'fonts/Noto Sans Bold/0-255.pbf' 'fonts/Noto Sans Italic/0-255.pbf' > SHA256SUMS
shasum -a 256 -c SHA256SUMS
```
