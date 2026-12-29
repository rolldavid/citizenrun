// MAP-layers: the names of the map's data layers. Pure, with no import of its own, and in the first load
// of every page with a map: what only the drawing reads is in `layer-order.ts`, which comes with it.

export type MapLevel = 'federal' | 'state' | 'county' | 'local' | 'special';
/** The order of the level control and every list: largest area first, then special. */
export const LEVEL_ORDER: readonly MapLevel[] = ['federal', 'state', 'county', 'local', 'special'];
/** Layer order, bottom to top: where two levels' lines run together the larger level's is on top. */
export const MAP_LEVELS: readonly MapLevel[] = ['special', 'local', 'county', 'state', 'federal'];
/** What the map draws: one level's districts, or with All (D-1142) the borders of places. */
export type MapPicture = MapLevel | 'all';
/**
 * The levels whose places All draws, smallest first: cities, towns and townships, counties, states.
 * Each appears at the first zoom of its own tiles, so the smallest under a point is the first found.
 */
export const PLACE_LEVELS = ['local', 'county', 'state'] as const satisfies readonly MapLevel[];

export function isPlaceLevel(level: MapLevel): level is (typeof PLACE_LEVELS)[number] {
  return PLACE_LEVELS.some((each) => each === level);
}

export function placeLineLayerOf(level: (typeof PLACE_LEVELS)[number]): string {
  return `cr-places-${level}-line`;
}

/** The picture of the chosen level; a null level is All. */
export function pictureOf(level: MapLevel | null): MapPicture {
  return level ?? 'all';
}
/** The boxes the numbers and the names keep clear of (`cover.ts`). */
export const COVER_SOURCE = 'cr-cover';
/** The tiles the names are drawn from. */
export const LABELS_SOURCE = 'cr-labels';
/**
 * The same tiles once more, for the names of states: over the offices, so that a state is named before
 * the numbers of its counties take the room. Nothing is loaded for it while states have the numbers.
 */
export const STATE_NAMES_SOURCE = 'cr-state-names';
/** How many cohorts the pins and bubbles are split into for the staggered entrance (MAP-pins). */
export const COHORTS = 6;
/** The cohorts, 0 to COHORTS - 1. */
export const COHORT_LIST: readonly number[] = Array.from(
  { length: COHORTS },
  (_, cohort) => cohort,
);
/** The two pin sizes a deadline ring is drawn for, small to large. */
export const RING_SIZES = ['medium', 'large'] as const;
/**
 * The name layers of `cr-labels`, bottom to top; the map library places the topmost first. First the
 * names that are context: a state's wins a place over a city's, a city's over a county's, and
 * `place`, a place with no government of its own, gives way to a township's. Over them stand the
 * names of the chosen level. A phone never moves a layer, so a kind that is drawn both ways has a
 * layer for each.
 */
export const LABEL_LAYERS = [
  'precinct',
  'place',
  'township',
  'county',
  'city',
  'state',
  'special',
  'local',
  'chosen-township',
  'chosen-city',
  'chosen-county',
  'chamber',
  'chosen-state',
  'congress',
] as const;
export type LabelLayer = (typeof LABEL_LAYERS)[number];

/** The name of a state of small islands, over the sea beside them. */
export const SEA_NAME_LAYER = 'cr-label-state-sea';
/** The layers of the states' names, bottom to top. */
export const STATE_NAME_LAYERS: readonly string[] = [
  'cr-label-state',
  'cr-label-chosen-state',
  SEA_NAME_LAYER,
];

/** The numbers under the pins' first zoom: one layer, so that where two would touch the smaller waits. */
export const NUMBER_LAYER = 'cr-numbers';

/** Ids of the name layers, topmost first. */
export const LABEL_LAYER_IDS: readonly string[] = [
  SEA_NAME_LAYER,
  ...[...LABEL_LAYERS].reverse().map((name) => `cr-label-${name}`),
];

/** Whether a layer is one of the name layers. */
export function isLabelLayer(layerId: string): boolean {
  return LABEL_LAYER_IDS.includes(layerId);
}

export function fillLayerOf(level: MapLevel): string {
  return `cr-${level}-fill`;
}

/** The fill layers a press or a hover reads: the chosen level's, or with All the places', smallest first. */
export function fillLayersOf(level: MapLevel | null): readonly string[] {
  return level === null ? PLACE_LEVELS.map(fillLayerOf) : [fillLayerOf(level)];
}

/** The layers a district of this level is drawn in, whatever level is chosen: its fill, or a line that frames another level. */
export function shapeLayersOf(level: MapLevel): readonly string[] {
  return [fillLayerOf(level), `cr-${level}-line`];
}

/** The level whose districts a fill layer draws; null for any other layer. */
export function fillLevelOf(layerId: string): MapLevel | null {
  return LEVEL_ORDER.find((level) => fillLayerOf(level) === layerId) ?? null;
}
