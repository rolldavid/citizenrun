// MAP-layers: the names of the map's data layers and the order they are drawn in. Pure, with no
// import of its own, so the journeys read the same list the map is built from (MAP-parity).

export type MapLevel = 'local' | 'county' | 'state' | 'federal';
/** Layer order, bottom to top. */
export const MAP_LEVELS: readonly MapLevel[] = ['federal', 'state', 'local', 'county'];
/** The order sources are handed to the surface (PC7B-49). */
export const SOURCE_ORDER = [
  'cr-districts-federal',
  'cr-districts-state',
  'cr-districts-local',
  'cr-districts-county',
  'cr-mask',
  'cr-offices',
  'cr-overlay',
] as const;
/** How many cohorts the pins and bubbles are split into for the staggered entrance (MAP-pins). */
export const COHORTS = 6;
/** The cohorts, 0 to COHORTS - 1. */
export const COHORT_LIST: readonly number[] = Array.from(
  { length: COHORTS },
  (_, cohort) => cohort,
);
/** The three pin sizes a deadline ring is drawn for, small to large. */
export const RING_SIZES = ['small', 'medium', 'large'] as const;

/** Ids of one level's layers in the anchor-line group, county's outer line included. */
export function levelLineIds(level: MapLevel, hover: boolean): string[] {
  return [
    `cr-${level}-line`,
    `cr-${level}-nodata`,
    ...(level === 'county' ? ['cr-outer-county'] : []),
    ...(hover ? [`cr-${level}-hover-casing`, `cr-${level}-hover-line`] : []),
    `cr-${level}-you-casing`,
    `cr-${level}-you-line`,
    `cr-${level}-sel-casing`,
    `cr-${level}-sel-line`,
  ];
}

/** Ids of every layer buildLayers returns, in order; with or without the hover layers. */
export function dataLayerIds(hover: boolean): string[] {
  return [
    ...MAP_LEVELS.flatMap((level) => [
      `cr-${level}-fill-a`,
      `cr-${level}-fill-b`,
      `cr-${level}-sel-fill`,
    ]),
    ...MAP_LEVELS.flatMap((level) => levelLineIds(level, hover)),
    'cr-overlay-outline-casing',
    'cr-overlay-outline-line',
    'cr-mask',
    'cr-mask-edge',
    ...RING_SIZES.flatMap((ring) => [`cr-ring-${ring}-casing`, `cr-ring-${ring}-line`]),
    'cr-bubbles-hit',
    ...COHORT_LIST.flatMap((cohort) => [
      `cr-bubbles-${String(cohort)}-disc`,
      `cr-bubbles-${String(cohort)}-count`,
    ]),
    'cr-pins-hit',
    ...COHORT_LIST.flatMap((cohort) => [
      `cr-pins-${String(cohort)}-disc`,
      `cr-pins-${String(cohort)}-glyph`,
    ]),
    'cr-sel-label',
    'cr-you-tag',
  ];
}

/** Ids of the layers a press or a hover is resolved on, topmost first (PM-map rule 7). */
export function interactiveLayerIds(level: MapLevel): string[] {
  return ['cr-pins-hit', 'cr-bubbles-hit', `cr-${level}-fill-a`, `cr-${level}-fill-b`];
}
