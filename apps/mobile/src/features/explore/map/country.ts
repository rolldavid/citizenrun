// MAP-country: the whole country on a map too small for the numbers of the states. The states are drawn
// from the shapes the app holds, and a press on one means what a press on its number means. Pure:
// shapes and points in, features and choices out.
import { REGIONS, lngLatToMercator, mercatorToLngLat } from '@citizenrun/shared';
import type { MapArea } from '@citizenrun/shared';

import type {
  LngLat,
  LngLatBounds,
  MapFeatureCollection,
  MapGeoJsonFeature,
  MapPadding,
} from '@/platform/map';
import { mapStyle, space } from '@/ui/tokens';

import { clampZoom, fittedZoom, metresPerPoint, pointsBetween, unionBounds } from './camera';
import { COUNTRY_STATES, SMALL_STATES } from './country-states';
import { LETTERS_FROM } from './layer-order';
import { MAX_ZOOM, MIN_ZOOM } from './map-constants';
import { NAMES_ALONE_FROM } from './state-names';

/** The shape of each state, as `state-paths.ts` writes it, and the box it lies in, in Web Mercator metres. */
export type StatePaths = Readonly<Record<string, string>>;
export type StateBoxes = Readonly<
  Record<string, { bbox: readonly [number, number, number, number] }>
>;

type Metres = readonly [x: number, y: number];

export type CountryState = {
  code: string;
  /** districts.id of the state. */
  districtId: string;
  /** What stands for the state under a pointer: its number in the Census Bureau's files. */
  id: number;
  rings: readonly (readonly Metres[])[];
  bounds: LngLatBounds;
  /** Where its number would stand: its letters, or for one without any the middle of its box. */
  point: LngLat;
};

/** The longer side of a state's shape, in its own units. */
const UNITS = 1000;
/** A point of a shape on the map, to a ten-thousandth of a degree: finer than the shapes are. */
const drawnAt = (point: Metres): LngLat => {
  const [lng, lat] = mercatorToLngLat(point);
  return [Math.round(lng * 1e4) / 1e4, Math.round(lat * 1e4) / 1e4];
};
/** Under this many points from a shore, or from its letters, the press was meant for the state. */
const BESIDE = space.x3;
/** A state drawn smaller than this is met by a finger that comes as near to it, whatever lies around it. */
const SPECK = space.x2;

function ringsOf(path: string, [minX, minY, maxX, maxY]: StateBoxes[string]['bbox']): Metres[][] {
  const unit = Math.max(maxX - minX, maxY - minY) / UNITS;
  return path
    .split('M')
    .slice(1)
    .map((part) => {
      const steps = [...part.matchAll(/-?\d+/g)].map(Number);
      let [x, y] = [0, 0];
      const ring = Array.from({ length: Math.floor(steps.length / 2) }, (_, i): Metres => {
        x += steps[i * 2] ?? 0;
        y += steps[i * 2 + 1] ?? 0;
        return [minX + x * unit, maxY - y * unit];
      });
      const [first] = ring;
      return first === undefined ? [] : [...ring, first];
    })
    .filter((ring) => ring.length > 0);
}

/** The 48 states and the District of Columbia, as their shapes and their districts have them. */
export function countryStates(paths: StatePaths, boxes: StateBoxes): readonly CountryState[] {
  return Object.entries(COUNTRY_STATES).flatMap(([code, { fips, districtId, letters }]) => {
    const path = paths[code];
    const box = boxes[code]?.bbox;
    if (path === undefined || box === undefined) return [];
    const [west, south] = mercatorToLngLat([box[0], box[1]]);
    const [east, north] = mercatorToLngLat([box[2], box[3]]);
    return [
      {
        code,
        districtId,
        id: Number(fips),
        rings: ringsOf(path, box),
        bounds: [west, south, east, north] as const,
        point: letters?.at ?? mercatorToLngLat([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]),
      },
    ];
  });
}

/** What the map draws of them: each shape, and the letters where they fit. */
export function countryFeatures(states: readonly CountryState[]): MapFeatureCollection {
  const features = states.flatMap(({ code, id, rings }): MapGeoJsonFeature[] => {
    const letters = COUNTRY_STATES[code]?.letters ?? null;
    return [
      ...rings.map((ring): MapGeoJsonFeature => ({
        type: 'Feature',
        id,
        geometry: { type: 'Polygon', coordinates: [ring.map(drawnAt)] },
        properties: { kind: 'state', st: code },
      })),
      ...(letters === null
        ? []
        : [
            {
              type: 'Feature' as const,
              id: null,
              geometry: { type: 'Point' as const, coordinates: letters.at },
              properties: { kind: 'letters', st: code, from: letters.from },
            },
          ]),
    ];
  });
  return { type: 'FeatureCollection', features };
}

/** How far a point lies from a state's shape, in metres of the projection; 0 inside it. */
function metresTo(rings: CountryState['rings'], [px, py]: Metres): number {
  let within = false;
  let nearest = Infinity;
  for (const ring of rings) {
    let from: Metres | null = null;
    for (const to of ring) {
      if (from !== null) {
        const [ax, ay] = [from[0] - px, from[1] - py];
        const [bx, by] = [to[0] - px, to[1] - py];
        if (ay > 0 !== by > 0 && ax + (ay / (ay - by)) * (bx - ax) > 0) within = !within;
        const length = (bx - ax) ** 2 + (by - ay) ** 2;
        const share =
          length === 0 ? 0 : Math.min(1, Math.max(0, -(ax * (bx - ax) + ay * (by - ay)) / length));
        nearest = Math.min(nearest, Math.hypot(ax + share * (bx - ax), ay + share * (by - ay)));
      }
      from = to;
    }
  }
  return within ? 0 : nearest;
}

/** What a press on the whole country means: one state, or the region of the small states under the finger. */
export type CountryPress =
  | { kind: 'state'; state: CountryState }
  | { kind: 'region'; states: readonly CountryState[]; bounds: LngLatBounds };

/**
 * How far a press is from a state, in points: from its shape or from the letters drawn for it, 0 on
 * the shape itself and never on letters that only reach over another one. Under 0 on a state too small
 * to be met: it comes before what lies around it.
 */
function pointsTo({ code, rings, bounds }: CountryState, at: LngLat, zoom: number): number {
  const [west, south, east, north] = bounds;
  const drawn = pointsBetween([west, north], [east, south], zoom);
  const shape = metresTo(rings, lngLatToMercator(at)) / metresPerPoint(zoom);
  if (shape < SPECK && Math.max(drawn.x, drawn.y) < SPECK) return shape - SPECK;
  const letters = COUNTRY_STATES[code]?.letters ?? null;
  if (letters === null || zoom < letters.from || zoom >= LETTERS_END.to) return shape;
  const { x, y } = pointsBetween(letters.at, at, zoom);
  // Two capitals: each as wide as they are high, and half of that above and below their middle.
  const across = Math.max(Math.abs(x) - mapStyle.stateLettersSize, 0);
  const down = Math.max(Math.abs(y) - mapStyle.stateLettersSize / 2, 0);
  return Math.min(shape, Math.max(Math.hypot(across, down), 1));
}

/**
 * The state under a press, or the one whose shore or letters it just missed. The small ones lie too
 * close to be told apart: a press on one of them means their region. Null away from the country.
 */
export function countryPress(
  states: readonly CountryState[],
  at: LngLat,
  zoom: number,
): CountryPress | null {
  let found: { state: CountryState; distance: number } | null = null;
  for (const state of states) {
    const distance = pointsTo(state, at, zoom);
    if (found === null || distance < found.distance) found = { state, distance };
  }
  if (found === null) return null;
  const { state, distance } = found;
  if (distance > BESIDE) return null;
  const small = SMALL_STATES.find((codes) => codes.includes(state.code));
  if (small === undefined) return { kind: 'state', state };
  const region = states.filter(({ code }) => small.includes(code));
  const bounds = unionBounds(region.map((each) => each.bounds));
  return bounds === null ? null : { kind: 'region', states: region, bounds };
}

/**
 * The middle of a state shown at `zoom` in what a map leaves free of it: of its box along a side that
 * fits, else of its people, with no more than a little beside the state in view.
 */
export function peopleCentre(
  bounds: LngLatBounds,
  people: LngLat,
  zoom: number,
  free: { width: number; height: number },
): LngLat {
  const unit = metresPerPoint(zoom);
  const [west, south] = lngLatToMercator([bounds[0], bounds[1]]);
  const [east, north] = lngLatToMercator([bounds[2], bounds[3]]);
  const [x, y] = lngLatToMercator(people);
  const along = (at: number, from: number, to: number, points: number): number => {
    const reach = (points / 2 - mapStyle.edgeRoom) * unit;
    const [least, most] = [from + reach, to - reach];
    return least > most ? (from + to) / 2 : Math.min(Math.max(at, least), most);
  };
  return mercatorToLngLat([along(x, west, east, free.width), along(y, south, north, free.height)]);
}

/** How close a region of small states is shown: each has its number there, and no county has one yet. */
export const REGION_ZOOM = NAMES_ALONE_FROM - 0.01;

/** A map this little too small for the whole country at the first numbers keeps them, and cuts its edge. */
const NEARLY_FITS = 0.1;

/**
 * How far out the map goes: to the zoom at which the numbers of the states begin, and on a map where
 * the whole country does not fit there, to where it does. Not so far that no letters are drawn: a map
 * too low for them begins at the numbers. `free` is what the controls take.
 */
export function leastZoomFor(
  area: MapArea,
  size: { width: number; height: number } | null,
  free: MapPadding,
): number {
  if (area !== 'lower48' || size === null) return MIN_ZOOM;
  const fitted = fittedZoom(REGIONS[area].fit, size, free, MAX_ZOOM);
  if (fitted === null || fitted > MIN_ZOOM - NEARLY_FITS || fitted < LETTERS_FROM[0])
    return MIN_ZOOM;
  return fitted;
}

/** Between these zooms the letters go and then the numbers come, one after the other. */
export const LETTERS_END = { from: MIN_ZOOM, to: MIN_ZOOM + 0.08 } as const;
export const NUMBERS_START = { from: LETTERS_END.to, to: MIN_ZOOM + 0.2 } as const;

/**
 * The zoom one step closer or further, within the map's limits. On a map that goes out to the whole
 * country a step under the numbers shows all of it, a step from there shows the numbers, and none ends
 * where the two change places.
 */
export function steppedZoom(from: number, step: 1 | -1, least: number): number {
  const next = clampZoom(from + step, least);
  if (least >= MIN_ZOOM || next >= NUMBERS_START.to) return next;
  return step === -1 && next < MIN_ZOOM ? least : NUMBERS_START.to;
}

/** How far under the numbers a gesture that went out over the change ends: the letters stand there whole. */
const UNDER_CHANGE = 0.05;
/** What two reports of one zoom may differ by. */
const SAME_ZOOM = 0.01;

/**
 * Where a gesture that ended between the letters and the numbers goes on to, or null where it ended
 * clear of the change: the way it was going, so that small turns of a wheel get over it too.
 */
export function zoomPastChange(zoom: number, before: number | null, least: number): number | null {
  if (least >= MIN_ZOOM || zoom <= LETTERS_END.from || zoom > NUMBERS_START.to - SAME_ZOOM) {
    return null;
  }
  return before !== null && before > zoom
    ? Math.max(least, MIN_ZOOM - UNDER_CHANGE)
    : NUMBERS_START.to;
}
