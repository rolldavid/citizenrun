// MAP-camera, MAP-clusters, MAP-pins, MAP-pulse: the numbers the map's behaviour names. They are
// behaviour, not visual values; every color, width and duration comes from the token module.

export const MIN_ZOOM = 3; // D-201
export const MAX_ZOOM = 16; // D-201
export const AUTO_MAX_ZOOM = 12; // MAP-privacy: automatic cameras stop here
export const SELECT_MAX_ZOOM = 14; // MAP-selection
export const NEAR_ME_ZOOM = 11; // MAP-camera
export const PLACE_ZOOM = 10; // PC7B-34
export const NEIGHBOR_LIMIT = 20; // MAP-selection
export const PULSE_WITHIN_DAYS = 14; // MAP-pulse
export { COHORTS } from './layer-ids'; // MAP-pins
export const MAP_SPRITE_UNIT = 24; // MAP-sprite
export const NO_DAY = 99_999_999; // MAP-issue-metric
export const FAR = 50_000_000; // MAP-issue-metric
export const PIN_MEDIUM_FROM_BUCKET = 2; // PC7B-19
export const PIN_LARGE_FROM_BUCKET = 4; // PC7B-19
export const BUBBLE_THREE_DIGITS = 100; // PC7B-02
export const BUBBLE_FOUR_DIGITS = 1_000; // PC7B-02; also the "K" divisor
export const ATTRIBUTION_FULL_FROM = 600; // MAP-attribution: the full credit line from this map width
/** MAP-attribution (D-936): where each credit of the base map leads. */
export const ATTRIBUTION_LINKS = {
  openFreeMap: 'https://openfreemap.org/',
  openMapTiles: 'https://openmaptiles.org/',
  openStreetMap: 'https://www.openstreetmap.org/copyright',
} as const;
