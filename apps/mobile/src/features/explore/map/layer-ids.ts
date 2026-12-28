// MAP-layers: the names of the map's data layers and the order they are drawn in. Pure, with no
// import of its own, so the journeys read the same list the map is built from (MAP-parity).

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
/** The tiles the names are drawn from. */
export const LABELS_SOURCE = 'cr-labels';
/**
 * The same tiles once more, for the names of states: over the offices, so that a state is named before
 * the numbers of its counties take the room. Nothing is loaded for it while states have the numbers.
 */
export const STATE_NAMES_SOURCE = 'cr-state-names';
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

/** Ids of the name layers, topmost first. */
export const LABEL_LAYER_IDS: readonly string[] = [
  SEA_NAME_LAYER,
  ...[...LABEL_LAYERS].reverse().map((name) => `cr-label-${name}`),
];

/** The name layers a press or a hover reads: a place with no government of its own opens nothing. */
const PRESSED_LABEL_IDS: readonly string[] = LABEL_LAYER_IDS.filter(
  (id) => id !== 'cr-label-place',
);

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

/**
 * Ids of the layers a press or a hover is resolved on, topmost first (PM-map rule 7): a pin, a
 * number, a name, then the district under the point.
 */
export function interactiveLayerIds(level: MapLevel | null): string[] {
  return ['cr-pins-hit', NUMBER_LAYER, ...PRESSED_LABEL_IDS, ...fillLayersOf(level), COUNTRY_LAYER];
}
