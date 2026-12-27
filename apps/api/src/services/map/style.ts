import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TILE_LAYER_ZOOMS } from '@citizenrun/db';
import type { TileLayer } from '@citizenrun/db';
import { BASE_OWN_TILE_IDS, MAP_STYLE_PLACEHOLDERS } from '@citizenrun/shared';
import type { MapMeta } from '@citizenrun/shared';
import { z } from 'zod';
import { stableJson } from './stable-json.ts';

// L-map-style: the generated style files filled with the hosts, the sprite URL and the six tile
// sources of the current version (PB-28, PB-29, D-054, D-201, D-445).

/** E-TILE-03: the two style file names. */
export const STYLE_FILE = /^style-(light|dark)\.json$/;
/** The base map without its own place names and borders, which our tiles draw instead (D-1087). */
export const BASE_STYLE_FILE = /^base-(light|dark)\.json$/;
/** E-TILE-04: a content-hashed sprite file name. */
export const SPRITE_FILE = /^sprite-([0-9a-f]{12})(@2x)?\.(json|png)$/;

type SpriteFileName = 'sprite.json' | 'sprite.png' | 'sprite@2x.json' | 'sprite@2x.png';
type SpriteFile = { bytes: Uint8Array; contentType: 'application/json' | 'image/png' };

export type MapAssets = {
  styleText: Readonly<Record<'light' | 'dark', string>>;
  /** PB-28: the first 12 hex characters of sprite.inputs.sha256. */
  spriteHash: string;
  spriteFiles: ReadonlyMap<SpriteFileName, SpriteFile>;
  /** The sprite before this one: a style of the last release names it, also while both releases run. */
  previousSprite: { hash: string; files: ReadonlyMap<SpriteFileName, SpriteFile> };
};

const STYLE_FILES = { light: 'style-light.json', dark: 'style-dark.json' } as const;
const HASH_FILE = 'sprite.inputs.sha256';
const SPRITE_FILES: readonly SpriteFileName[] = [
  'sprite.json',
  'sprite.png',
  'sprite@2x.json',
  'sprite@2x.png',
];
const PREVIOUS_DIR = 'previous';
const ASSET_FILES: readonly string[] = [
  STYLE_FILES.light,
  STYLE_FILES.dark,
  HASH_FILE,
  ...SPRITE_FILES,
  `${PREVIOUS_DIR}/${HASH_FILE}`,
  ...SPRITE_FILES.map((file) => `${PREVIOUS_DIR}/${file}`),
];
const SPRITE_HASH_LENGTH = 12; // PB-28
const ETAG_HEX_LENGTH = 16; // L-map-style
const INPUTS_HASH_PATTERN = /^[0-9a-f]{64}$/;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

// The parts of a style file this module reads or writes; every other key is kept as it is.
const StyleFileSchema = z.looseObject({
  glyphs: z.string(),
  sprite: z.string(),
  sources: z.looseObject({ openmaptiles: z.looseObject({ url: z.string() }) }),
  layers: z.array(z.looseObject({ id: z.string() })),
});
type StyleFile = z.infer<typeof StyleFileSchema>;

/** A generated map file that is missing or malformed; the message names the file. */
export class MapAssetError extends Error {
  override readonly name = 'MapAssetError';
  readonly file: string;

  constructor(file: string, problem: string) {
    super(`map asset ${file}: ${problem}`);
    this.file = file;
  }
}

function occurrences(text: string, token: string): number {
  return text.split(token).length - 1;
}

function parseStyle(file: string, text: string): StyleFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new MapAssetError(file, 'not JSON');
  }
  const parsed = StyleFileSchema.safeParse(raw);
  if (!parsed.success) {
    throw new MapAssetError(file, 'not a style file');
  }
  const style = parsed.data;
  if (
    style.glyphs !== MAP_STYLE_PLACEHOLDERS.glyphsUrl ||
    style.sprite !== MAP_STYLE_PLACEHOLDERS.spriteUrl ||
    style.sources.openmaptiles.url !== MAP_STYLE_PLACEHOLDERS.tilesUrl
  ) {
    throw new MapAssetError(file, 'a placeholder is not where it belongs');
  }
  if (Object.values(MAP_STYLE_PLACEHOLDERS).some((token) => occurrences(text, token) !== 1)) {
    throw new MapAssetError(file, 'a placeholder appears more than once');
  }
  return style;
}

function isPng(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

function checkSpriteFile(file: string, bytes: Uint8Array): SpriteFile {
  if (file.endsWith('.png')) {
    if (!isPng(bytes)) {
      throw new MapAssetError(file, 'not a PNG image');
    }
    return { bytes, contentType: 'image/png' };
  }
  try {
    JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new MapAssetError(file, 'not JSON');
  }
  return { bytes, contentType: 'application/json' };
}

/** Reads the generated files once, synchronously, at start; throws naming the first missing or malformed one. */
export function loadMapAssets(dir: string): MapAssets {
  const bytes = new Map<string, Uint8Array>();
  for (const file of ASSET_FILES) {
    try {
      bytes.set(file, new Uint8Array(readFileSync(join(dir, file))));
    } catch {
      throw new MapAssetError(file, 'missing');
    }
  }
  const read = (file: string): Uint8Array => bytes.get(file) ?? new Uint8Array();
  const text = (file: string): string => new TextDecoder().decode(read(file));

  const light = text(STYLE_FILES.light);
  const dark = text(STYLE_FILES.dark);
  parseStyle(STYLE_FILES.light, light);
  parseStyle(STYLE_FILES.dark, dark);

  const spriteIn = (folder: string): MapAssets['previousSprite'] => {
    const inputsHash = text(`${folder}${HASH_FILE}`).trim();
    if (!INPUTS_HASH_PATTERN.test(inputsHash)) {
      throw new MapAssetError(`${folder}${HASH_FILE}`, 'not 64 lower-case hex characters');
    }
    const files = new Map<SpriteFileName, SpriteFile>();
    for (const file of SPRITE_FILES) {
      files.set(file, checkSpriteFile(`${folder}${file}`, read(`${folder}${file}`)));
    }
    return { hash: inputsHash.slice(0, SPRITE_HASH_LENGTH), files };
  };
  const sprite = spriteIn('');
  return {
    styleText: Object.freeze({ light, dark }),
    spriteHash: sprite.hash,
    spriteFiles: sprite.files,
    previousSprite: spriteIn(`${PREVIOUS_DIR}/`),
  };
}

// apps/api/assets/map from src/services/map/style.ts under tsx, and from dist/server.js in the
// bundled server and the image (which copies apps/api/assets).
const ASSET_DIR_CANDIDATES = ['../../../assets/map/', '../assets/map/'] as const;

/** The folder of the generated map files, found from this module in the source tree and in the bundled server alike. */
export function mapAssetsDir(): string {
  const dirs = ASSET_DIR_CANDIDATES.map((relative) =>
    fileURLToPath(new URL(relative, import.meta.url)),
  );
  return dirs.find((dir) => existsSync(join(dir, HASH_FILE))) ?? dirs[0] ?? '';
}

/** The origin the map URLs use: the request's own origin when `mapUrlsFromRequestOrigin` (local development), `PUBLIC_URL` otherwise. */
export function mapOrigin(
  env: { PUBLIC_URL: string; mapUrlsFromRequestOrigin: boolean },
  requestUrl: string,
): string {
  return env.mapUrlsFromRequestOrigin ? new URL(requestUrl).origin : env.PUBLIC_URL;
}

type SourceRow = {
  id: string;
  layer: MapMeta['sources'][number]['layer'];
  level: MapMeta['sources'][number]['level'];
  tileLayer: TileLayer;
  path: string;
};

// The six sources of L-map-style, in its order, then the three of D-1087.
const SOURCE_ROWS: readonly SourceRow[] = [
  { id: 'cr-offices', layer: 'offices', level: null, tileLayer: 'offices', path: 'offices' },
  {
    id: 'cr-districts-federal',
    layer: 'districts',
    level: 'federal',
    tileLayer: 'districts-federal',
    path: 'districts/federal',
  },
  {
    id: 'cr-districts-state',
    layer: 'districts',
    level: 'state',
    tileLayer: 'districts-state',
    path: 'districts/state',
  },
  {
    id: 'cr-districts-county',
    layer: 'districts',
    level: 'county',
    tileLayer: 'districts-county',
    path: 'districts/county',
  },
  {
    id: 'cr-districts-local',
    layer: 'districts',
    level: 'local',
    tileLayer: 'districts-local',
    path: 'districts/local',
  },
  { id: 'cr-mask', layer: 'mask', level: null, tileLayer: 'mask', path: 'mask' },
  {
    id: 'cr-districts-special',
    layer: 'districts',
    level: 'special',
    tileLayer: 'districts-special',
    path: 'districts/special',
  },
  {
    id: 'cr-precincts',
    layer: 'precincts',
    level: 'special',
    tileLayer: 'precincts',
    path: 'precincts',
  },
  { id: 'cr-labels', layer: 'labels', level: null, tileLayer: 'labels', path: 'labels' },
];

// The sources every tile version has; the later ones only a version with filter keys (D-1087).
const FIRST_SOURCES = 6;

/** The tile sources of the map at `version`, their zooms from TILE_LAYER_ZOOMS; the first six unless `all`. */
export function mapSources(origin: string, version: string, all = false): MapMeta['sources'] {
  return SOURCE_ROWS.slice(0, all ? SOURCE_ROWS.length : FIRST_SOURCES).map((row) => ({
    id: row.id,
    layer: row.layer,
    level: row.level,
    minzoom: TILE_LAYER_ZOOMS[row.tileLayer].minzoom,
    maxzoom: TILE_LAYER_ZOOMS[row.tileLayer].maxzoom,
    tiles: `${origin}/tiles/${version}/${row.path}/{z}/{x}/{y}.mvt`,
  }));
}

/** L-map-style's ETag: the quoted first 16 hex characters of the body's SHA-256. */
export function etagOf(body: string): string {
  const hex = createHash('sha256').update(body, 'utf8').digest('hex');
  return `"${hex.slice(0, ETAG_HEX_LENGTH)}"`;
}

/** Whether an `If-None-Match` header matches `etag`: a listed value (weak or strong) or `*`. */
export function ifNoneMatchHits(header: string | undefined, etag: string): boolean {
  if (header === undefined) {
    return false;
  }
  return header
    .split(',')
    .map((part) => part.trim().replace(/^W\//, ''))
    .some((part) => part === etag || part === '*');
}

/** The served style of `theme`: placeholders filled, the tile sources set, serialised with sorted keys; without what our own tiles draw (the base map's place names and borders) when `placeNames` is false. */
export function servedStyle(
  assets: MapAssets,
  theme: 'light' | 'dark',
  origin: string,
  hosts: { tilesUrl: string; glyphsUrl: string },
  version: string,
  placeNames = true,
): { body: string; etag: string } {
  const style = parseStyle(STYLE_FILES[theme], assets.styleText[theme]);
  const layers = placeNames
    ? style.layers
    : style.layers.filter((layer) => !BASE_OWN_TILE_IDS.includes(layer.id));
  const sources: Record<string, unknown> = {
    ...style.sources,
    openmaptiles: { ...style.sources.openmaptiles, url: hosts.tilesUrl },
  };
  for (const source of mapSources(origin, version, !placeNames)) {
    // No promoteId (D-201); PB-29 replaces a source of the same id.
    sources[source.id] = {
      type: 'vector',
      tiles: [source.tiles],
      minzoom: source.minzoom,
      maxzoom: source.maxzoom,
      attribution: '',
    };
  }
  const body = stableJson({
    ...style,
    layers,
    glyphs: hosts.glyphsUrl,
    sprite: `${origin}/map/sprite-${assets.spriteHash}`,
    sources,
  });
  return { body, etag: etagOf(body) };
}
