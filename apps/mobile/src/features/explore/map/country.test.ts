import { STATE_BOXES } from '@citizenrun/cards';
import {
  LOWER48_STATES,
  REGIONS,
  createI18n,
  lngLatToMercator,
  mapThemeTokens,
  mercatorToLngLat,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import type { LngLat, LngLatBounds, MapPadding } from '@/platform/map';

import { CAPITAL_ADVANCES } from './__fixtures__/state-points.fixtures';
import {
  controlsRoom,
  drawnCentre,
  fittedZoom,
  isWholeIn,
  paddingOn,
  pointsBetween,
  regionMaxBounds,
  viewAround,
} from './camera';
import {
  LETTERS_END,
  NUMBERS_START,
  countryFeatures,
  countryPress,
  countryStates,
  leastZoomFor,
  peopleCentre,
  steppedZoom,
  zoomPastChange,
} from './country';
import type { CountryState } from './country';
import { COUNTRY_STATES, LETTERS_BESIDE, LETTERS_CLEAR, SMALL_STATES } from './country-states';
import { LETTERS_FROM } from './layer-order';
import { MAX_ZOOM, MIN_ZOOM } from './map-constants';

// The shapes as the app loads them, and the rule every id of the civic data is made by: neither is in
// what the packages hand to the app at once.
const [PATHS = ''] = Object.values(
  import.meta.glob('../../../../../../packages/cards/src/art/state-paths.ts', {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
);
const [CIVIC_ID = ''] = Object.values(
  import.meta.glob('../../../../../../packages/shared/src/bundle/civic-id.ts', {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
);
const STATES = countryStates(
  Object.fromEntries(
    [...PATHS.matchAll(/^ {2}([A-Z]{2}): '([^']+)'/gm)].map(([, code = '', path = '']) => [
      code,
      path,
    ]),
  ),
  STATE_BOXES,
);

/** A version 5 id of a name in the namespace of the civic data. */
async function civicIdOf(name: string): Promise<string> {
  const space = /CIVIC_ID_NAMESPACE = '([^']+)'/.exec(CIVIC_ID)?.[1] ?? '';
  const bytes = (space.replaceAll('-', '').match(/../g) ?? []).map((pair) => parseInt(pair, 16));
  const text = new Uint8Array([...bytes, ...new TextEncoder().encode(name)]);
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-1', text))].slice(0, 16);
  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x50;
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80;
  const hex = hash.map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

const stateOf = (code: string): CountryState => {
  const found = STATES.find((state) => state.code === code);
  if (found === undefined) throw new Error(`no state ${code}`);
  return found;
};

/** What a phone's rows of controls take, and a tablet's or a desktop's bars. */
const PHONE: MapPadding = { top: 236, right: 12, bottom: 48, left: 12 };
const WIDE: MapPadding = { top: 66, right: 12, bottom: 98, left: 12 };

describe('how far out the map goes', () => {
  it.each([
    ['a small phone', { width: 360, height: 640 }, PHONE, 1.99],
    ['a phone', { width: 390, height: 740 }, PHONE, 2.12],
    ['a large phone', { width: 430, height: 836 }, PHONE, 2.28],
    ['a narrow window', { width: 520, height: 780 }, WIDE, 2.58],
    ['a phone on its side', { width: 844, height: 300 }, paddingOn(300, PHONE), 2.56],
    ['the narrowest phone', { width: 320, height: 568 }, PHONE, 1.8],
  ])('%s shows the whole country, with air at the sides', (_, size, padding, zoom) => {
    const least = leastZoomFor('lower48', size, padding);
    expect(least).toBeCloseTo(zoom, 1);
    const { fit } = REGIONS.lower48;
    const view = viewAround(drawnCentre(fit), least, size, padding);
    expect(isWholeIn(view, fit)).toBe(true);
    for (const { code, bounds } of STATES) expect(isWholeIn(view, bounds), code).toBe(true);
    // The box the camera is held in has all of that view in it: nothing pushes the map closer.
    expect(isWholeIn(regionMaxBounds('lower48', size, controlsRoom(padding), least), view)).toBe(
      true,
    );
  });

  it.each([
    ['a tablet', { width: 820, height: 1000 }, WIDE],
    ['a desktop', { width: 1100, height: 780 }, WIDE],
  ])('%s has room for all of it with the numbers and goes no further', (_, size, padding) => {
    expect(fittedZoom(REGIONS.lower48.fit, size, padding, MAX_ZOOM)).toBeGreaterThan(MIN_ZOOM);
    expect(leastZoomFor('lower48', size, padding)).toBe(MIN_ZOOM);
    expect(regionMaxBounds('lower48', size, controlsRoom(padding), MIN_ZOOM)).toEqual(
      regionMaxBounds('lower48', size, controlsRoom(padding)),
    );
  });

  it.each([
    [
      'a common laptop, which has room for nearly all of it',
      { width: 906, height: 512 },
      WIDE,
      2.9,
      3,
    ],
    [
      'a low window, where neither letters nor numbers would stand',
      { width: 740, height: 250 },
      WIDE,
      0,
      1.8,
    ],
  ])('%s opens where the numbers are', (_, size, padding, from, to) => {
    const fitted = fittedZoom(REGIONS.lower48.fit, size, padding, MAX_ZOOM);
    expect(fitted).toBeGreaterThan(from);
    expect(fitted).toBeLessThan(to);
    expect(leastZoomFor('lower48', size, padding)).toBe(MIN_ZOOM);
  });

  it('no other region goes further out, nor a map with no size', () => {
    const size = { width: 360, height: 640 };
    expect(leastZoomFor('alaska', size, PHONE)).toBe(MIN_ZOOM);
    expect(leastZoomFor('hawaii', size, PHONE)).toBe(MIN_ZOOM);
    expect(leastZoomFor('lower48', null, PHONE)).toBe(MIN_ZOOM);
    expect(leastZoomFor('lower48', { width: 20, height: 640 }, PHONE)).toBe(MIN_ZOOM);
  });
});

describe('a step of the zoom', () => {
  it('goes from the letters to the numbers and back, and never ends between them', () => {
    expect(steppedZoom(1.99, 1, 1.99)).toBe(NUMBERS_START.to);
    expect(steppedZoom(2.28, 1, 2.28)).toBeCloseTo(3.28);
    expect(steppedZoom(1.84, 1, 1.84)).toBe(NUMBERS_START.to);
    // Out to all of the country, however little is left of the step or is over it.
    expect(steppedZoom(3.28, -1, 2.28)).toBe(2.28);
    expect(steppedZoom(3.2, -1, 2.15)).toBe(2.15);
    expect(steppedZoom(3.9, -1, 2.28)).toBe(2.28);
    expect(steppedZoom(4.1, -1, 2.28)).toBe(NUMBERS_START.to);
    expect(steppedZoom(NUMBERS_START.to, -1, 2.28)).toBe(2.28);
    for (let from = 2; from < 5; from += 0.05) {
      for (const step of [1, -1] as const) {
        const next = steppedZoom(from, step, 2);
        expect(next > LETTERS_END.from && next < NUMBERS_START.to, String(from)).toBe(false);
      }
    }
  });

  it('is a whole step on a map that never leaves the numbers', () => {
    expect(steppedZoom(3, 1, MIN_ZOOM)).toBe(4);
    expect(steppedZoom(4.1, -1, MIN_ZOOM)).toBeCloseTo(3.1);
    expect(steppedZoom(3.4, -1, MIN_ZOOM)).toBe(MIN_ZOOM);
    expect(steppedZoom(15.6, 1, 2)).toBe(MAX_ZOOM);
  });
});

describe('a gesture that ends between the letters and the numbers', () => {
  it('goes on the way it was going', () => {
    expect(zoomPastChange(3.04, 2.6, 2.28)).toBe(NUMBERS_START.to);
    expect(zoomPastChange(3.15, null, 2.28)).toBe(NUMBERS_START.to);
    expect(zoomPastChange(3.15, 4, 2.28)).toBeLessThan(LETTERS_END.from);
    // A map that all but holds the country at zoom 3 goes no further out than it can.
    expect(zoomPastChange(3.1, 3.4, 2.98)).toBe(2.98);
  });

  it('leaves alone what ended clear of the change, and what it ends on itself', () => {
    for (const before of [null, 2.4, 5]) {
      expect(zoomPastChange(2.99, before, 2.28)).toBeNull();
      // The letters are whole there.
      expect(zoomPastChange(LETTERS_END.from, before, 2.28)).toBeNull();
      expect(zoomPastChange(NUMBERS_START.to, before, 2.28)).toBeNull();
      expect(zoomPastChange(NUMBERS_START.to - 1e-6, before, 2.28)).toBeNull();
      const ended = zoomPastChange(3.1, before, 2.28) ?? 0;
      expect(zoomPastChange(ended, 3.1, 2.28)).toBeNull();
      // A map that never goes under the numbers has no change to get over.
      expect(zoomPastChange(3.1, before, MIN_ZOOM)).toBeNull();
    }
  });

  it('gets over the change with the smallest turns of a wheel, both ways', () => {
    const turn = (by: number, from: number, until: (zoom: number) => boolean): number => {
      let zoom = from;
      for (let i = 0; i < 40 && !until(zoom); i += 1) {
        const next = zoom + by;
        zoom = zoomPastChange(next, zoom, 2.28) ?? next;
      }
      return zoom;
    };
    expect(turn(0.03, 2.9, (zoom) => zoom > 3.25)).toBeGreaterThan(3.25);
    expect(turn(-0.03, 3.3, (zoom) => zoom < 2.9)).toBeLessThan(2.9);
  });
});

describe('the states of the country', () => {
  it('are the 48 and the District of Columbia, each with its shape and the id of its district', async () => {
    expect(STATES.map(({ code }) => code)).toEqual([...LOWER48_STATES].sort());
    expect(new Set(STATES.map(({ id }) => id)).size).toBe(49);
    for (const { code, districtId, rings, bounds } of STATES) {
      const { fips } = COUNTRY_STATES[code] ?? { fips: '' };
      expect(districtId, code).toBe(await civicIdOf(`districts:tiger:state:${fips}`));
      expect(rings.length, code).toBeGreaterThan(0);
      for (const ring of rings) expect(ring.at(-1), code).toEqual(ring[0]);
      expect(isWholeIn(REGIONS.lower48.fit, bounds), code).toBe(true);
    }
  });

  it('are drawn as closed shapes, with letters only where they fit', () => {
    const { features } = countryFeatures(STATES);
    const letters = features.filter(({ properties }) => properties.kind === 'letters');
    expect(letters.map(({ properties }) => properties.st).sort()).toEqual(
      STATES.map(({ code }) => code).filter((code) => !SMALL_STATES.flat().includes(code)),
    );
    const shapes = features.filter(({ properties }) => properties.kind === 'state');
    expect(new Set(shapes.map(({ properties }) => properties.st)).size).toBe(49);
    for (const { geometry } of shapes) expect(geometry.type).toBe('Polygon');
  });

  it('each has a name in the app’s words', () => {
    const i18n = createI18n();
    for (const { code } of STATES) {
      expect(i18n.exists(`common:state.${code.toLowerCase()}`), code).toBe(true);
    }
  });
});

describe('the letters', () => {
  const { dims } = mapThemeTokens('light');
  const CAPITAL_HEIGHT = 0.714;
  const LETTER = 24;
  const scaleAt = (zoom: number): number => {
    const [east] = lngLatToMercator([180, 0]);
    return (512 * 2 ** zoom) / (2 * east);
  };
  const boxOf = (code: string, at: LngLat, zoom: number): LngLatBounds => {
    const [x, y] = lngLatToMercator(at);
    const wide =
      Array.from(code).reduce((sum, letter) => sum + (CAPITAL_ADVANCES[letter] ?? LETTER), 0) *
      (dims.stateLettersSize / LETTER);
    const [halfX, halfY] = [wide / 2, (dims.stateLettersSize * CAPITAL_HEIGHT) / 2];
    const scale = scaleAt(zoom);
    return [x * scale - halfX, y * scale - halfY, x * scale + halfX, y * scale + halfY];
  };
  /** The least distance of a box to any border, in points: 0 where one runs through it. */
  const clearOf = ([left, bottom, right, top]: LngLatBounds, zoom: number): number => {
    const scale = scaleAt(zoom);
    let nearest = Infinity;
    for (const { rings } of STATES) {
      for (const ring of rings) {
        let from: readonly [number, number] | null = null;
        for (const [mx, my] of ring) {
          const to = [mx * scale, my * scale] as const;
          if (from !== null) {
            const steps = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) * 4));
            for (let step = 0; step <= steps; step += 1) {
              const x = from[0] + ((to[0] - from[0]) * step) / steps;
              const y = from[1] + ((to[1] - from[1]) * step) / steps;
              const away = Math.hypot(
                Math.max(left - x, x - right, 0),
                Math.max(bottom - y, y - top, 0),
              );
              nearest = Math.min(nearest, away);
            }
          }
          from = to;
        }
      }
    }
    return nearest;
  };

  it('were measured with this size: with another one they have to be measured again', () => {
    expect(dims.stateLettersSize).toBe(11);
  });

  it('touch no border at the zoom they are drawn from, and stand in their own state or beside it', () => {
    for (const [code, { letters }] of Object.entries(COUNTRY_STATES)) {
      if (letters === null) continue;
      expect(LETTERS_FROM, code).toContain(letters.from);
      expect(clearOf(boxOf(code, letters.at, letters.from), letters.from), code).toBeGreaterThan(
        LETTERS_CLEAR,
      );
      const under = countryPress(STATES, letters.at, 9);
      if (LETTERS_BESIDE.includes(code)) expect(under, code).toBeNull();
      else expect(under, code).toEqual({ kind: 'state', state: stateOf(code) });
    }
  });

  it('never touch each other', () => {
    for (const zoom of LETTERS_FROM) {
      const boxes = Object.entries(COUNTRY_STATES).flatMap(([code, { letters }]) =>
        letters === null || letters.from > zoom
          ? []
          : [{ code, box: boxOf(code, letters.at, zoom) }],
      );
      for (const [index, one] of boxes.entries()) {
        for (const other of boxes.slice(0, index)) {
          const apart =
            one.box[0] > other.box[2] ||
            other.box[0] > one.box[2] ||
            one.box[1] > other.box[3] ||
            other.box[1] > one.box[3];
          expect(apart, `${one.code} and ${other.code} at ${String(zoom)}`).toBe(true);
        }
      }
    }
  });
});

describe('what a press means', () => {
  const at = (lng: number, lat: number, zoom = 2.28) => countryPress(STATES, [lng, lat], zoom);
  const codeAt = (lng: number, lat: number, zoom?: number): string | readonly string[] | null => {
    const pressed = at(lng, lat, zoom);
    if (pressed === null) return null;
    return pressed.kind === 'state' ? pressed.state.code : pressed.states.map(({ code }) => code);
  };
  const NEW_ENGLAND = ['CT', 'MA', 'NH', 'RI', 'VT'];
  const MID_ATLANTIC = ['DC', 'DE', 'MD', 'NJ'];

  it('the state under it', () => {
    expect(codeAt(-119.7, 36.7)).toBe('CA');
    expect(codeAt(-99.4, 31.5)).toBe('TX');
    expect(codeAt(-75.5, 42.9)).toBe('NY');
    expect(codeAt(-69.2, 45.2)).toBe('ME');
    expect(codeAt(-81.0, 38.5)).toBe('WV');
    // A state of two parts.
    expect(codeAt(-88.0, 46.4)).toBe('MI');
  });

  it('the state whose shore it just missed, and nothing far from every one', () => {
    expect(codeAt(-79.4, 27.0)).toBe('FL');
    expect(codeAt(-122.9, 36.0)).toBe('CA');
    expect(codeAt(-90.0, 25.0)).toBeNull();
    expect(codeAt(-105.0, 54.0)).toBeNull();
    // The same finger is a smaller piece of a closer map.
    expect(codeAt(-79.4, 27.0, 5)).toBeNull();
  });

  it('the letters of a state are the state, as long as they are drawn', () => {
    // Florida’s stand in the Gulf, out of reach of its shore.
    for (const zoom of [2.03, 2.28, 2.99]) expect(codeAt(-84.6, 27.7, zoom)).toBe('FL');
    expect(codeAt(-84.6, 27.7, 5)).toBeNull();
    for (const [code, { letters }] of Object.entries(COUNTRY_STATES)) {
      if (letters === null) continue;
      expect(codeAt(...letters.at, letters.from), code).toBe(code);
    }
    // What lies under the finger comes before letters that only reach there: Illinois, not Indiana.
    expect(codeAt(-87.9, 39.9)).toBe('IL');
  });

  it('a finger near the District of Columbia means it, and not the state it stands in', () => {
    const mercator = lngLatToMercator([-77.02, 38.9]);
    const scale = (512 * 2 ** 2.28) / 40_075_016.68557849;
    for (const [x, y] of [
      [-5, 0],
      [0, -5],
      [3, 3],
      [-3, -3],
    ] as const) {
      const [lng, lat] = mercatorToLngLat([mercator[0] + x / scale, mercator[1] + y / scale]);
      expect(codeAt(lng, lat), `${String(x)}, ${String(y)}`).toEqual(MID_ATLANTIC);
    }
    expect(codeAt(-78.6, 37.4)).toBe('VA');
    // Where it can be told from its neighbours, a press beside it is one on them.
    expect(codeAt(-77.3, 38.85, 7)).toBe('VA');
  });

  it.each([
    ['Rhode Island', -71.5, 41.6, NEW_ENGLAND],
    ['Vermont', -72.7, 44.0, NEW_ENGLAND],
    ['the sea off Cape Cod', -69.6, 41.9, NEW_ENGLAND],
    ['New Jersey', -74.5, 40.0, MID_ATLANTIC],
    ['Delaware', -75.5, 39.0, MID_ATLANTIC],
    ['Maryland', -76.8, 39.4, MID_ATLANTIC],
    ['the District of Columbia', -77.0, 38.9, MID_ATLANTIC],
  ])('small states lie under one finger: %s opens its region', (_, lng, lat, codes) => {
    const pressed = at(lng, lat);
    expect(pressed?.kind).toBe('region');
    expect(codeAt(lng, lat)).toEqual(codes);
    if (pressed?.kind !== 'region') return;
    for (const code of codes) expect(isWholeIn(pressed.bounds, stateOf(code).bounds)).toBe(true);
    // On the smallest phone the region is close enough for every number of it.
    const zoom = fittedZoom(pressed.bounds, { width: 360, height: 640 }, PHONE, MAX_ZOOM);
    expect(zoom).toBeGreaterThan(4);
  });
});

describe('peopleCentre', () => {
  const SIZE = { width: 336, height: 266 };
  const CALIFORNIA: LngLatBounds = [-124.41, 32.53, -114.13, 42.01];
  /** The view of a map of `SIZE` round a point at zoom 5. */
  const viewOf = (center: LngLat): LngLatBounds =>
    viewAround(center, 5, SIZE, { top: 0, right: 0, bottom: 0, left: 0 });

  it('is where the people are, along a side that does not fit', () => {
    const [lng, lat] = peopleCentre(CALIFORNIA, [-119.36, 35.49], 5, SIZE);
    expect(lng).toBeCloseTo(-119.36, 6);
    expect(lat).toBeCloseTo(35.49, 6);
  });

  it('shows no more beside the state than a little, and the middle of what fits', () => {
    // All its people in one corner.
    const view = viewOf(peopleCentre(CALIFORNIA, [-117, 32.6], 5, SIZE));
    const over = pointsBetween([0, 32.53], [0, view[1]], 5).y;
    expect(over).toBeCloseTo(16, 6);
    expect(pointsBetween([-114.13, 0], [view[2], 0], 5).x).toBeCloseTo(16, 6);
    const narrow: LngLatBounds = [-117, 32.53, -114.13, 42.01];
    expect(peopleCentre(narrow, [-114.2, 36], 5, SIZE)[0]).toBeCloseTo((-117 - 114.13) / 2, 6);
  });
});
