// MAP-regions: the eight Jump areas with their camera boxes and time zones (PC7B-28), and the
// state-to-area rules the coverage route and the mask read (PB-41).
import type { Coverage } from '../schemas/civic.ts';
import { mercatorToLngLat } from './tile-math.ts';

export type MapArea = Coverage['areas'][number];
export type LngLat = readonly [lng: number, lat: number];
export type LngLatBounds = readonly [west: number, south: number, east: number, north: number];

/** The Jump list's order. */
export const REGION_ORDER: readonly MapArea[] = [
  'lower48',
  'alaska',
  'hawaii',
  'puerto_rico',
  'us_virgin_islands',
  'guam',
  'northern_mariana_islands',
  'american_samoa',
];

/** Each area's framing box, the box the camera cannot leave, and its zone that reaches midnight first (PC7B-15). */
export const REGIONS: Readonly<
  Record<MapArea, { fit: LngLatBounds; max: LngLatBounds; timeZone: string }>
> = {
  lower48: {
    fit: [-124.9, 24.4, -66.9, 49.4],
    max: [-131.0, 20.5, -60.5, 52.5],
    timeZone: 'America/New_York',
  },
  // The west edge of the max box is 172 degrees east written as -188, so the box crosses the antimeridian (D-208).
  alaska: {
    fit: [-169.0, 53.5, -129.5, 71.5],
    max: [-188.0, 50.5, -128.0, 72.5],
    timeZone: 'America/Anchorage',
  },
  hawaii: {
    fit: [-160.4, 18.8, -154.7, 22.4],
    max: [-162.5, 17.5, -152.5, 23.8],
    timeZone: 'Pacific/Honolulu',
  },
  puerto_rico: {
    fit: [-67.4, 17.85, -65.2, 18.55],
    max: [-68.3, 17.4, -64.9, 18.9],
    timeZone: 'America/Puerto_Rico',
  },
  us_virgin_islands: {
    fit: [-65.1, 17.65, -64.55, 18.42],
    max: [-65.5, 17.3, -64.2, 18.8],
    timeZone: 'America/Puerto_Rico',
  },
  guam: {
    fit: [144.6, 13.2, 145.0, 13.7],
    max: [144.2, 12.9, 145.4, 14.0],
    timeZone: 'Pacific/Guam',
  },
  northern_mariana_islands: {
    fit: [145.1, 14.05, 145.9, 15.35],
    max: [144.5, 13.8, 146.5, 20.7],
    timeZone: 'Pacific/Guam',
  },
  american_samoa: {
    fit: [-170.9, -14.42, -169.38, -14.12],
    max: [-171.3, -14.8, -168.0, -10.9],
    timeZone: 'Pacific/Pago_Pago',
  },
};

/** Alaska's max box cut at 180 degrees west, for a map library that cannot hold the crossing box (PC7B-29). */
export const ALASKA_MAX_CLAMPED: LngLatBounds = [-180.0, 50.5, -128.0, 72.5];

function boxHolds(box: LngLatBounds, lng: number, lat: number): boolean {
  const [west, south, east, north] = box;
  return lng >= west && lng <= east && lat >= south && lat <= north;
}

// Alaska's boxes are written west of -180, so an eastern longitude is tested one turn west.
function holds(area: MapArea, box: LngLatBounds, point: LngLat): boolean {
  const [lng, lat] = point;
  return boxHolds(box, area === 'alaska' && lng > 0 ? lng - 360 : lng, lat);
}

/** The area a point in degrees belongs to: the first whose fit box holds it, else the first whose max box holds it, else null; edges are inside. */
export function regionOf(point: LngLat): MapArea | null {
  for (const area of REGION_ORDER) {
    if (holds(area, REGIONS[area].fit, point)) return area;
  }
  for (const area of REGION_ORDER) {
    if (holds(area, REGIONS[area].max, point)) return area;
  }
  return null;
}

/** The given areas in the Jump list's order, each once; [] for none. */
export function coveredRegions(areas: readonly MapArea[]): MapArea[] {
  return REGION_ORDER.filter((area) => areas.includes(area));
}

/** An EPSG:3857 box [minX, minY, maxX, maxY] in metres as [west, south, east, north] in degrees. */
export function mercatorBoundsToLngLat(
  bbox: readonly [number, number, number, number],
): LngLatBounds {
  const [minX, minY, maxX, maxY] = bbox;
  const [west, south] = mercatorToLngLat([minX, minY]);
  const [east, north] = mercatorToLngLat([maxX, maxY]);
  return [west, south, east, north];
}

/** The 48 contiguous states and DC, sorted: the states of the area lower48. */
export const LOWER48_STATES: readonly string[] = [
  'AL',
  'AR',
  'AZ',
  'CA',
  'CO',
  'CT',
  'DC',
  'DE',
  'FL',
  'GA',
  'IA',
  'ID',
  'IL',
  'IN',
  'KS',
  'KY',
  'LA',
  'MA',
  'MD',
  'ME',
  'MI',
  'MN',
  'MO',
  'MS',
  'MT',
  'NC',
  'ND',
  'NE',
  'NH',
  'NJ',
  'NM',
  'NV',
  'NY',
  'OH',
  'OK',
  'OR',
  'PA',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VA',
  'VT',
  'WA',
  'WI',
  'WV',
  'WY',
];

// The areas that are one state-level unit each, with its code.
const SINGLE_STATE_AREAS: Readonly<Record<Exclude<MapArea, 'lower48'>, string>> = {
  alaska: 'AK',
  hawaii: 'HI',
  puerto_rico: 'PR',
  us_virgin_islands: 'VI',
  guam: 'GU',
  northern_mariana_islands: 'MP',
  american_samoa: 'AS',
};

const AREA_OF_STATE: ReadonlyMap<string, MapArea> = new Map<string, MapArea>(
  REGION_ORDER.flatMap((area): [string, MapArea][] =>
    area === 'lower48'
      ? LOWER48_STATES.map((state): [string, MapArea] => [state, area])
      : [[SINGLE_STATE_AREAS[area], area]],
  ),
);

/** The Jump area of a two-letter state code; null for a code that is not one of the 56. */
export function areaOfState(state: string): MapArea | null {
  return AREA_OF_STATE.get(state) ?? null;
}

/** The distinct areas of a list of covered state codes, in the Jump list's order; codes with no area are left out. */
export function coverageAreas(states: readonly string[]): MapArea[] {
  const areas = new Set<MapArea>();
  for (const state of states) {
    const area = areaOfState(state);
    if (area !== null) areas.add(area);
  }
  return REGION_ORDER.filter((area) => areas.has(area));
}

/** The state codes whose land is cut out of the mask: all of LOWER48_STATES when lower48 is covered, plus each other area's code; sorted. */
export function maskStatesFor(areas: readonly MapArea[]): string[] {
  const states = new Set<string>();
  for (const area of areas) {
    if (area === 'lower48') {
      for (const state of LOWER48_STATES) states.add(state);
    } else {
      states.add(SINGLE_STATE_AREAS[area]);
    }
  }
  return [...states].sort();
}

/** A box whose west edge is below -180 as its two parts east and west of the antimeridian; any other box unchanged in a list of one. */
export function splitAtAntimeridian(box: LngLatBounds): LngLatBounds[] {
  const [west, south, east, north] = box;
  if (west >= -180) return [box];
  return [
    [west + 360, south, 180, north],
    [-180, south, east, north],
  ];
}
