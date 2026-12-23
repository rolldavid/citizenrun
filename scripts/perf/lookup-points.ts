// The per-state points of the load test's lookups (D-210). The internal points are INTPTLAT and
// INTPTLON of the Census TIGER/Line 2026 state file, public geographic points.
import { roundHalfAwayFromZero } from '@citizenrun/shared';

/** A two-letter state code, or `outside` for the "United States only" answer. */
export type LookupExpect = string;

export type LookupPoint = {
  readonly id: string;
  readonly lat: number;
  readonly lng: number;
  readonly expect: LookupExpect;
};

/** The internal point of each of the 50 states and DC, by code. */
const INTERNAL_POINTS: readonly {
  readonly state: string;
  readonly lat: number;
  readonly lng: number;
}[] = [
  { state: 'AK', lat: 63.3469818, lng: -152.8385657 },
  { state: 'AL', lat: 32.7395785, lng: -86.8434469 },
  { state: 'AR', lat: 34.8955256, lng: -92.4446262 },
  { state: 'AZ', lat: 34.2039362, lng: -111.6063449 },
  { state: 'CA', lat: 37.1626642, lng: -119.5713456 },
  { state: 'CO', lat: 38.9937536, lng: -105.5087407 },
  { state: 'CT', lat: 41.5798095, lng: -72.7466313 },
  { state: 'DC', lat: 38.9042429, lng: -77.0165243 },
  { state: 'DE', lat: 38.9988742, lng: -75.4422351 },
  { state: 'FL', lat: 28.3942569, lng: -82.5173706 },
  { state: 'GA', lat: 32.6295789, lng: -83.4235109 },
  { state: 'HI', lat: 19.8280768, lng: -155.495055 },
  { state: 'IA', lat: 42.0700227, lng: -93.4933492 },
  { state: 'ID', lat: 44.3520074, lng: -114.5978748 },
  { state: 'IL', lat: 40.1028754, lng: -89.1526108 },
  { state: 'IN', lat: 39.9013136, lng: -86.2919129 },
  { state: 'KS', lat: 38.4985464, lng: -98.3834298 },
  { state: 'KY', lat: 37.5336844, lng: -85.2929801 },
  { state: 'LA', lat: 30.708319, lng: -91.6046207 },
  { state: 'MA', lat: 42.1565196, lng: -71.4895915 },
  { state: 'MD', lat: 38.9466584, lng: -76.6744939 },
  { state: 'ME', lat: 45.4109866, lng: -68.6676348 },
  { state: 'MI', lat: 44.8441783, lng: -85.6604877 },
  { state: 'MN', lat: 46.3159573, lng: -94.1996043 },
  { state: 'MO', lat: 38.3507508, lng: -92.456782 },
  { state: 'MS', lat: 32.6864714, lng: -89.6561377 },
  { state: 'MT', lat: 47.051177, lng: -109.6348174 },
  { state: 'NC', lat: 35.53971, lng: -79.1308636 },
  { state: 'ND', lat: 47.4421609, lng: -100.4608178 },
  { state: 'NE', lat: 41.543305, lng: -99.8118641 },
  { state: 'NH', lat: 43.672431, lng: -71.5835011 },
  { state: 'NJ', lat: 40.1072744, lng: -74.6652012 },
  { state: 'NM', lat: 34.4346844, lng: -106.131618 },
  { state: 'NV', lat: 39.3310928, lng: -116.6151469 },
  { state: 'NY', lat: 42.9133974, lng: -75.5962723 },
  { state: 'OH', lat: 40.4149297, lng: -82.7119975 },
  { state: 'OK', lat: 35.5900815, lng: -97.4867789 },
  { state: 'OR', lat: 43.9717125, lng: -120.6229578 },
  { state: 'PA', lat: 40.9046042, lng: -77.8275233 },
  { state: 'RI', lat: 41.596485, lng: -71.5264901 },
  { state: 'SC', lat: 33.8741776, lng: -80.8542639 },
  { state: 'SD', lat: 44.4467957, lng: -100.2381762 },
  { state: 'TN', lat: 35.8584393, lng: -86.3496332 },
  { state: 'TX', lat: 31.4347032, lng: -99.2818238 },
  { state: 'UT', lat: 39.3349925, lng: -111.6563326 },
  { state: 'VA', lat: 37.5204693, lng: -78.6670562 },
  { state: 'VT', lat: 44.0589536, lng: -72.6710173 },
  { state: 'WA', lat: 47.4073801, lng: -120.5760468 },
  { state: 'WI', lat: 44.6309071, lng: -89.7093916 },
  { state: 'WV', lat: 38.6472843, lng: -80.6182259 },
  { state: 'WY', lat: 42.9738766, lng: -107.5290542 },
];

/** The 51 codes, sorted. */
export const LOOKUP_STATES: readonly string[] = INTERNAL_POINTS.map((point) => point.state);

/** How far each border point lies from its line, in degrees of latitude. */
export const BORDER_OFFSET_DEG = 0.02;

/** One place on each of ten state borders that follow a parallel. */
export const BORDER_LINES: readonly {
  readonly north: string;
  readonly south: string;
  readonly lat: number;
  readonly lng: number;
}[] = [
  { north: 'CO', south: 'NM', lat: 37, lng: -105 },
  { north: 'WY', south: 'CO', lat: 41, lng: -106 },
  { north: 'UT', south: 'AZ', lat: 37, lng: -111.5 },
  { north: 'NE', south: 'KS', lat: 40, lng: -98 },
  { north: 'KS', south: 'OK', lat: 37, lng: -97.5 },
  { north: 'MT', south: 'WY', lat: 45, lng: -107 },
  { north: 'ID', south: 'NV', lat: 42, lng: -116 },
  { north: 'OR', south: 'CA', lat: 42, lng: -122 },
  { north: 'OR', south: 'NV', lat: 42, lng: -118 },
  { north: 'ID', south: 'UT', lat: 42, lng: -112.5 },
];

const internalPoints: readonly LookupPoint[] = INTERNAL_POINTS.map(({ state, lat, lng }) => ({
  id: `intpt-${state.toLowerCase()}`,
  lat,
  lng,
  expect: state,
}));

const borderPoints: readonly LookupPoint[] = BORDER_LINES.flatMap(({ north, south, lat, lng }) => {
  const id = `border-${north.toLowerCase()}-${south.toLowerCase()}`;
  // Rounded to 4 decimals so no binary tail reaches a request.
  return [
    { id: `${id}-n`, lat: roundHalfAwayFromZero(lat + BORDER_OFFSET_DEG, 4), lng, expect: north },
    { id: `${id}-s`, lat: roundHalfAwayFromZero(lat - BORDER_OFFSET_DEG, 4), lng, expect: south },
  ];
});

const offshorePoints: readonly LookupPoint[] = [
  { id: 'offshore-atlantic', lat: 36, lng: -70, expect: 'outside' },
  { id: 'offshore-pacific', lat: 30, lng: -125, expect: 'outside' },
  { id: 'offshore-gulf', lat: 25, lng: -90, expect: 'outside' },
];

/** The 74 points: internal, then border, then offshore. */
export const LOOKUP_POINTS: readonly LookupPoint[] = [
  ...internalPoints,
  ...borderPoints,
  ...offshorePoints,
];

/** The home location of load account `index` (1-based): the states' internal points in turn. */
export function homePointFor(index: number): LookupPoint {
  const point = internalPoints[(index - 1) % internalPoints.length];
  if (point === undefined) {
    throw new RangeError(`a load account's index is a whole number from 1, not ${String(index)}`);
  }
  return point;
}
