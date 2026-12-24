import { isValidTile } from '@citizenrun/shared';

// L-tile-serve steps 3 and 4: the tile layers, their zoom gates and the bucket keys of their bytes.

/** The tile layers, as they appear in a bucket key. */
export const TILE_LAYERS = [
  'offices',
  'districts-federal',
  'districts-state',
  'districts-county',
  'districts-local',
  'mask',
  'districts-special',
  'precincts',
  'labels',
] as const;
export type TileLayer = (typeof TILE_LAYERS)[number];

/** The district levels read from district_display; special districts have a table of their own. */
export type DistrictLevel = 'federal' | 'state' | 'county' | 'local';
export const DISTRICT_LEVELS: readonly DistrictLevel[] = ['federal', 'state', 'county', 'local'];

/** Zoom range per layer, both ends included (L-tile-serve step 3, D-204 rule 2; `districts-state` holds the states alone below STATE_CHAMBERS_MIN_ZOOM, D-1095; the last three D-1087). */
export const TILE_LAYER_ZOOMS: Readonly<Record<TileLayer, { minzoom: number; maxzoom: number }>> = {
  offices: { minzoom: 3, maxzoom: 14 },
  'districts-federal': { minzoom: 3, maxzoom: 12 },
  'districts-state': { minzoom: 3, maxzoom: 12 },
  'districts-county': { minzoom: 5, maxzoom: 12 },
  'districts-local': { minzoom: 8, maxzoom: 12 },
  mask: { minzoom: 3, maxzoom: 10 },
  'districts-special': { minzoom: 9, maxzoom: 12 },
  precincts: { minzoom: 12, maxzoom: 12 },
  labels: { minzoom: 3, maxzoom: 13 },
};

/** The state legislative districts join the states in `districts-state` from this zoom (D-929). */
export const STATE_CHAMBERS_MIN_ZOOM = 7;

/** A district whose source key begins with this is never in a tile: the nation's (L-tile-districts, D-943). */
export const UNDRAWN_DISTRICT_KEY_PREFIX = 'nation:';
/** An office of this state is never in a tile: the President's and the Vice President's (L-tile-offices, D-943). */
export const UNDRAWN_OFFICE_STATE = 'US';

/** True when a district or office is never drawn on the map: the nation's district and offices (D-943). */
export function neverInTile(row: { sourceKey: string; state: string }): boolean {
  return (
    row.sourceKey.startsWith(UNDRAWN_DISTRICT_KEY_PREFIX) || row.state === UNDRAWN_OFFICE_STATE
  );
}

/** D-051: one feature per place from this zoom; clusters below it. */
export const TILE_PLACE_MIN_ZOOM = 13;
/** The zooms the pre-warm builds (D-055, D-204 rule 7). */
export const PREWARM_ZOOMS: readonly number[] = [3, 4, 5, 6, 7, 8];
/** A tile version (T-tile_versions). */
export const TILE_VERSION_PATTERN = /^[a-z0-9]{6,24}$/;

const VERSION_FROM_ID_LENGTH = 12;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The tile layer of a district level: `districts-<level>`. */
export function districtLayer(level: DistrictLevel | 'special'): TileLayer {
  return `districts-${level}`;
}

/** True when the layer is served at zoom z (an integer inside its range). */
export function layerShowsZoom(layer: TileLayer, z: number): boolean {
  const { minzoom, maxzoom } = TILE_LAYER_ZOOMS[layer];
  return Number.isInteger(z) && z >= minzoom && z <= maxzoom;
}

/** The district_display band of zoom z: 0 for 3-4 (1 for the states, which have no band 0), 1 for 5-7, 2 for 8-10, 3 for 11-12, else null. */
export function districtBandForZoom(z: number, level?: DistrictLevel): 0 | 1 | 2 | 3 | null {
  if (!Number.isInteger(z) || z < 3 || z > 12) {
    return null;
  }
  if (z <= 4) {
    return level === 'state' ? 1 : 0;
  }
  if (z <= 7) {
    return 1;
  }
  return z <= 10 ? 2 : 3;
}

/** The mask's band of zoom z: 0 for 3-4, 1 for 5-7, 2 for 8-10, else null (L-tile-mask). */
export function maskBandForZoom(z: number): 0 | 1 | 2 | null {
  if (!Number.isInteger(z) || z < 3 || z > 10) {
    return null;
  }
  if (z <= 4) {
    return 0;
  }
  return z <= 7 ? 1 : 2;
}

function assertVersion(version: string): void {
  if (!TILE_VERSION_PATTERN.test(version)) {
    throw new RangeError('A tile version must match the version pattern.');
  }
}

/** `tiles/<version>/<layer>/<z>/<x>/<y>` in the media bucket; throws RangeError for a bad version or tile. */
export function tileObjectKey(
  version: string,
  layer: TileLayer,
  z: number,
  x: number,
  y: number,
): string {
  assertVersion(version);
  if (!isValidTile(z, x, y)) {
    throw new RangeError('A tile key needs a valid zoom, column and row.');
  }
  return `tiles/${version}/${layer}/${String(z)}/${String(x)}/${String(y)}`;
}

/** `tiles/<version>/`, the bucket prefix of one version; throws RangeError for a bad version. */
export function tileVersionPrefix(version: string): string {
  assertVersion(version);
  return `tiles/${version}/`;
}

/** The first 12 hex characters of a uuid with its dashes removed (T-tile_versions); throws RangeError for a non-uuid. */
export function tileVersionFromId(id: string): string {
  if (!UUID_PATTERN.test(id)) {
    throw new RangeError('A tile version is made from a lowercase uuid.');
  }
  return id.replaceAll('-', '').slice(0, VERSION_FROM_ID_LENGTH);
}
