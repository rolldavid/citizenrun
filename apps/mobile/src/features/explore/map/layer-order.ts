// MAP-layers: the order the map's sources and layers are drawn in, and the names only the drawing reads.
// Pure, so the journeys read the same list the map is built from (MAP-parity).

import {
  COHORT_LIST,
  COVER_SOURCE,
  LABELS_SOURCE,
  LABEL_LAYERS,
  LABEL_LAYER_IDS,
  MAP_LEVELS,
  NUMBER_LAYER,
  RING_SIZES,
  STATE_NAMES_SOURCE,
  STATE_NAME_LAYERS,
  fillLayersOf,
  isPlaceLevel,
  placeLineLayerOf,
} from './layer-ids.ts';
import type { MapLevel } from './layer-ids.ts';

/** The shapes of the states, for the whole country under the first zoom of the tiles (`country.ts`). */
export const COUNTRY_SOURCE = 'cr-country';
/** The states under the numbers' first zoom: what a press there is on. */
export const COUNTRY_LAYER = 'cr-country-fill';
/** The zooms at which more of them have their postal letters. */
export const LETTERS_FROM = [1.8, 1.95, 2.1, 2.25, 2.7] as const;
/** Where their letters start, one layer for each zoom at which more of them fit. */
export function countryLettersLayerOf(from: number): string {
  return `cr-country-letters-${String(from)}`;
}

/** Where a source's tiles come from, where that is another source of the map's description. */
export function tilesOf(source: string): string {
  return source === STATE_NAMES_SOURCE ? LABELS_SOURCE : source;
}
/**
 * The order sources are handed to the surface (PC7B-49). On a phone the layers of one source are
 * drawn together, so under one anchor this is also the order the layers are drawn in, bottom to top.
 */
export const SOURCE_ORDER = [
  // Under the tiles, which take its place as they come.
  COUNTRY_SOURCE,
  'cr-precincts',
  'cr-districts-special',
  'cr-districts-local',
  'cr-districts-county',
  'cr-districts-state',
  'cr-districts-federal',
  'cr-mask',
  LABELS_SOURCE,
  'cr-offices',
  STATE_NAMES_SOURCE,
  'cr-overlay',
  COVER_SOURCE,
] as const;

/** Ids of one level's line layers in the anchor-line group. */
export function levelLineIds(level: MapLevel, hover: boolean): string[] {
  return [
    `cr-${level}-casing`,
    // Local lines are solid where their dots are too close to read.
    ...(level === 'local' ? ['cr-local-line-far'] : []),
    `cr-${level}-line`,
    ...(hover ? [`cr-${level}-hover-casing`, `cr-${level}-hover-line`] : []),
    `cr-${level}-sel-casing`,
    `cr-${level}-sel-line`,
  ];
}

/** Ids of every layer buildLayers returns, in order; with or without the hover layers. */
export function dataLayerIds(hover: boolean): string[] {
  return [
    COUNTRY_LAYER,
    'cr-country-lit-fill',
    ...MAP_LEVELS.flatMap((level) => [`cr-${level}-fill`, `cr-${level}-sel-fill`]),
    'cr-mask',
    'cr-mask-edge',
    'cr-country-line',
    'cr-country-lit-line',
    'cr-precinct-line',
    'cr-precinct-sel-casing',
    'cr-precinct-sel-line',
    ...MAP_LEVELS.flatMap((level) => [
      ...(isPlaceLevel(level) ? [placeLineLayerOf(level)] : []),
      ...levelLineIds(level, hover),
    ]),
    'cr-overlay-outline-casing',
    'cr-overlay-outline-line',
    ...LETTERS_FROM.map(countryLettersLayerOf),
    ...LABEL_LAYERS.map((name) => `cr-label-${name}`).filter(
      (id) => !STATE_NAME_LAYERS.includes(id),
    ),
    ...RING_SIZES.flatMap((ring) => [`cr-ring-${ring}-casing`, `cr-ring-${ring}-line`]),
    NUMBER_LAYER,
    'cr-pins-hit',
    ...COHORT_LIST.flatMap((cohort) => [
      `cr-pins-${String(cohort)}-disc`,
      `cr-pins-${String(cohort)}-glyph`,
    ]),
    ...STATE_NAME_LAYERS,
    'cr-sel-label',
    'cr-cover',
  ];
}

/** The name layers a press or a hover reads: a place with no government of its own opens nothing. */
const PRESSED_LABEL_IDS: readonly string[] = LABEL_LAYER_IDS.filter(
  (id) => id !== 'cr-label-place',
);

/**
 * Ids of the layers a press or a hover is resolved on, topmost first (PM-map rule 7): a pin, a
 * number, a name, then the district under the point.
 */
export function interactiveLayerIds(level: MapLevel | null): string[] {
  return ['cr-pins-hit', NUMBER_LAYER, ...PRESSED_LABEL_IDS, ...fillLayersOf(level), COUNTRY_LAYER];
}
