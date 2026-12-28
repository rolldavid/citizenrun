import type { OfficeSummary, Outline } from '@citizenrun/shared';
import { sharedFixtures } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { FIXTURE_OFFICE } from '../__fixtures__/office.fixtures.ts';
import { HARD_OUTLINES } from '../__fixtures__/outline.fixtures.ts';
import { officePlace } from '../model/office-place.ts';
import { APP_PICTURES, buildSharedCard } from '../model/shared-card.ts';
import { cardT } from '../server/testing/golden.ts';
import { SHARED_CTX } from '../server/testing/shared-fixtures.ts';
import { locatePlace, stateAlone } from './locate-place.ts';
import type { LocatedPlace } from './locate-place.ts';
import { STATE_BOXES } from './state-boxes.ts';
import { STATE_PATHS } from './state-paths.ts';

// CARD-place-locator. The districts are real ones, from public boundary files, with fewer corners.
const DISTRICTS = {
  newYork21: {
    bbox: [-8447675.04, 5214308.51, -8153216.51, 5624017.09],
    svg: 'M710 783L667 542L691 2L248 12L7 234L1 704L148 695L446 992L434 767Z',
  },
  texasSenate15: {
    bbox: [-10640831.64, 3457930.64, -10589743.57, 3507023.87],
    svg: 'M387 715L262 780L323 902L481 658L444 466L278 157L847 262L878 461L677 596L852 642L1000 124L928 72L406 0L90 166L7 151L29 402Z',
  },
  northCarolina30: {
    bbox: [-8794321.82, 4293871.93, -8776481.98, 4310645.92],
    svg: 'M113 126L0 927L499 744L716 534L988 515L996 374L815 350L699 106L649 275L512 355L445 228L515 30L385 1Z',
  },
  losAngelesCounty: {
    bbox: [-13240851.6, 3868980.92, -13096334.45, 4139802.64],
    svg: 'M525 0L21 2L127 265L1 373L156 389L219 538L477 437Z',
  },
  losAngeles11: {
    bbox: [-13202404.38, 4017571.88, -13175606.2, 4046492.45],
    svg: 'M133 7L0 266L318 492L403 377L599 535L449 630L656 933L882 933L875 717L696 555L481 227L457 8Z',
  },
  alaska37: {
    bbox: [-18361519.6, 7244296.02, -16806350.36, 8928864.02],
    svg: 'M191 410L389 517L518 461L475 626L208 826L180 927L773 463L706 426L923 145L739 37L267 49L400 193Z',
  },
  hawaii8: {
    bbox: [-17838558.67, 2485031.31, -17732340.84, 2539475.01],
    svg: 'M510 286L840 412L961 308L940 20L697 10L541 105Z',
  },
} as const;

type Point = readonly [x: number, y: number];

/** The corners of a state's shape: a path of one move and then relative steps for each piece. */
function ringsOf(svg: string): Point[][] {
  return svg
    .split('M')
    .filter((piece) => piece !== '')
    .map((piece) => {
      const numbers = (piece.match(/-?\d+/gu) ?? []).map(Number);
      const ring: Point[] = [];
      let [x, y] = [0, 0];
      for (let i = 0; i < numbers.length; i += 2) {
        x += numbers[i] ?? 0;
        y += numbers[i + 1] ?? 0;
        ring.push([x, y]);
      }
      return ring;
    });
}

/** Whether a point is on the land of a state, in the state's own units. */
function inState(state: string, [x, y]: Point): boolean {
  let inside = false;
  for (const ring of ringsOf(STATE_PATHS[state] ?? '')) {
    ring.forEach(([ax, ay], i) => {
      const [bx, by] = ring.at(i - 1) ?? [0, 0];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    });
  }
  return inside;
}

/** Where an outline lies, as the district's own lines. */
function placeOf(
  state: string,
  outline: Outline | null,
  name = 'Fixture District',
  officeTypeId?: string,
): LocatedPlace | null {
  return locatePlace({
    state,
    outline,
    district: { name, geometryQuality: 'exact' },
    ...(officeTypeId === undefined ? {} : { officeTypeId }),
  });
}

function located(state: string, district: keyof typeof DISTRICTS): LocatedPlace {
  const { svg, bbox } = DISTRICTS[district];
  const place = placeOf(state, { svg, bbox: [...bbox] });
  if (place === null) throw new Error(`${district} has no place`);
  return place;
}

/** Where the pin of a small district stands, in shares of its state's box. */
function pinOf(state: string, district: keyof typeof DISTRICTS): Point {
  const place = located(state, district);
  if (place.kind !== 'point') throw new Error(`${district} is ${place.kind}`);
  expect(inState(state, [place.x, place.y]), district).toBe(true);
  return [place.x / place.width, place.y / place.height];
}

/** The state's own shape as a district's outline: absolute, with its box. */
function wholeOf(state: string): Outline {
  const box = STATE_BOXES[state]?.bbox ?? [0, 0, 0, 0];
  const svg = ringsOf(STATE_PATHS[state] ?? '')
    .map((ring) => `M${ring.map((point) => point.join(' ')).join('L')}Z`)
    .join('');
  return { svg, bbox: [box[0], box[1], box[2], box[3]] };
}

describe('locatePlace', () => {
  it('draws a district that can be seen at its place and size', () => {
    const place = located('NY', 'newYork21');
    if (place.kind !== 'area') throw new Error('it is an area');
    // The northeast corner of the state, a good third of its height.
    expect(place.x / place.width).toBeCloseTo(0.51, 1);
    expect(place.y).toBeLessThan(5);
    expect(place.scale).toBeGreaterThan(0.4);
    expect(place.scale).toBeLessThan(0.55);
    for (const [x, y] of [
      [500, 200],
      [200, 500],
      [600, 600],
    ] as const) {
      expect(inState('NY', [place.x + x * place.scale, place.y + y * place.scale])).toBe(true);
    }
  });

  it('draws a district of Alaska, whose state is not stretched across the date line', () => {
    const place = located('AK', 'alaska37');
    if (place.kind !== 'area') throw new Error('it is an area');
    const middle: Point = [place.x + 500 * place.scale, place.y + 300 * place.scale];
    expect(inState('AK', middle)).toBe(true);
    expect(middle[0] / place.width).toBeLessThan(0.5);
  });

  it('marks a small district on the land, in its own corner of the state', () => {
    const [houstonX, houstonY] = pinOf('TX', 'texasSenate15');
    expect(houstonX).toBeGreaterThan(0.8);
    expect(houstonY).toBeGreaterThan(0.5);
    const [northX, northY] = pinOf('NC', 'northCarolina30');
    expect(northX).toBeGreaterThan(0.5);
    expect(northX).toBeLessThan(0.8);
    expect(northY).toBeLessThan(0.3);
    for (const district of ['losAngeles11', 'losAngelesCounty'] as const) {
      const [x, y] = pinOf('CA', district);
      expect(x, district).toBeGreaterThan(0.45);
      expect(x, district).toBeLessThan(0.7);
      expect(y, district).toBeGreaterThan(0.7);
    }
    // Kauai, Maui or Hawaii: the pin stands on the island, not in the sea between two.
    expect(pinOf('HI', 'hawaii8')).toHaveLength(2);
  });

  it('stands the pin in a bent district, not in the bay it bends round', () => {
    const [west, south] = [-11000000, 4600000];
    const place = placeOf('KS', {
      svg: 'M0 0L1000 0L1000 1000L0 1000L0 900L900 900L900 100L0 100Z',
      bbox: [west, south, west + 60000, south + 60000],
    });
    if (place?.kind !== 'point') throw new Error('it is a point');
    const unit = (10529534 - 11360348) / -1000;
    const inside = place.x - (west + 11360348) / unit;
    expect(inside * unit).toBeGreaterThan(54000);
    expect(inside * unit).toBeLessThan(60000);
  });

  it('stands the pin beside a hole in the district, not in it', () => {
    // A town whose middle is another town's: 40 kilometres square, with a hole of 24.
    const [west, south] = [-11000000, 4600000];
    const place = placeOf('KS', {
      svg: 'M0 0L1000 0L1000 1000L0 1000ZM200 200L200 800L800 800L800 200Z',
      bbox: [west, south, west + 40000, south + 40000],
    });
    if (place?.kind !== 'point') throw new Error('it is a point');
    const unit = (10529534 - 11360348) / -1000;
    const inside = (place.x - (west + 11360348) / unit) * unit;
    expect(inside < 8000 || inside > 32000, String(inside)).toBe(true);
  });

  it('tells nearly all of a state from the state', () => {
    // It leaves out a city that is a thirtieth of the land, no more than the simple shape of Alaska does.
    const hawaii = placeOf('HI', HARD_OUTLINES.hawaii2, 'Congressional District 2');
    expect(hawaii).toMatchObject({ kind: 'area', islands: 'small' });
    expect(placeOf('AK', HARD_OUTLINES.alaska, 'Congressional District (at Large)')).toMatchObject({
      kind: 'whole',
      islands: null,
    });
    expect(placeOf('AK', HARD_OUTLINES.alaska, 'Alaska')?.kind).toBe('whole');
  });

  it.each([
    ['Congressional District 2', undefined, 'area'],
    ['Second Congressional District', 'us-house', 'area'],
    ['Twenty-First District', undefined, 'area'],
    ['District Two', undefined, 'area'],
    ['Congressional District (at Large)', 'us-house', 'whole'],
    ['At-Large District, Position 2', undefined, 'whole'],
    ['Class 2', 'us-senate', 'whole'],
    ['Hawaii', undefined, 'whole'],
  ])('reads from the kind of seat whether it is one of several: %s', (name, type, kind) => {
    // 96.7 percent of the state.
    expect(placeOf('HI', HARD_OUTLINES.hawaii2, name, type)?.kind).toBe(kind);
  });

  it('knows the states whose islands are drawn small', () => {
    const islands = Object.keys(STATE_BOXES).map((state) => [state, stateAlone(state)?.islands]);
    expect(Object.fromEntries(islands.filter(([, size]) => size !== null))).toEqual({
      AS: 'tiny',
      HI: 'small',
      MP: 'tiny',
      VI: 'small',
    });
  });

  it('leaves far islands out of a district as they are left out of its state', () => {
    const oahu = placeOf('HI', HARD_OUTLINES.hawaiiSenate25, 'State Senate District 25');
    if (oahu?.kind !== 'point') throw new Error('it is a point');
    expect(inState('HI', [oahu.x, oahu.y])).toBe(true);
    expect(placeOf('AS', HARD_OUTLINES.americanSamoa, 'American Samoa')?.kind).toBe('whole');
    expect(placeOf('MP', HARD_OUTLINES.northernMarianas, 'At Large')?.kind).toBe('whole');
    // What is drawn is what is kept: the same district with a speck far in the east.
    const { bbox, svg } = DISTRICTS.newYork21;
    const [west, south, , north] = bbox;
    const far = placeOf('NY', {
      svg: `${svg.replace(/\d+/gu, (each) => String(Math.round(Number(each) / 2)))}M900 0L1000 0L1000 9Z`,
      bbox: [west, south - (north - south), west + 2 * (north - south), north],
    });
    if (far?.kind !== 'area') throw new Error('it is an area');
    expect(far.svg.match(/M/gu)).toHaveLength(1);
  });

  it('takes a district that is all of its state for the state', () => {
    // The simple shape of the thin Northern Mariana Islands is a fifth smaller than the islands are.
    for (const state of Object.keys(STATE_BOXES).filter((code) => code !== 'MP')) {
      expect(placeOf(state, wholeOf(state))?.kind, state).toBe('whole');
    }
  });

  it('places nothing it is not sure of', () => {
    const { svg, bbox } = DISTRICTS.newYork21;
    const outline: Outline = { svg, bbox: [...bbox] };
    expect(placeOf('NY', null)).toBeNull();
    expect(placeOf('ZZ', outline)).toBeNull();
    expect(placeOf('US', outline)).toBeNull();
    expect(placeOf('constructor', outline)).toBeNull();
    expect(placeOf('NY', { ...outline, svg: 'M0 0C1 1 2 2 3 3Z' })).toBeNull();
    // A district of another state, and one that is half out of its own.
    for (const state of ['CA', 'TX', 'VT', 'NJ']) {
      expect(placeOf(state, outline), state).toBeNull();
    }
    const [west, south, east, north] = bbox;
    const over = (east - west) * 0.7;
    expect(placeOf('NY', { svg, bbox: [west + over, south, east + over, north] })).toBeNull();
  });

  it('forgives the little that a simpler shore takes off', () => {
    const { svg, bbox } = DISTRICTS.newYork21;
    const [west, south, east, north] = bbox;
    const over = placeOf('NY', {
      svg,
      bbox: [west + 5000, south + 5000, east + 5000, north + 5000],
    });
    expect(over?.kind).toBe('area');
  });
});

describe('officePlace', () => {
  const { svg, bbox } = DISTRICTS.newYork21;
  const seat: OfficeSummary = {
    ...FIXTURE_OFFICE,
    officeTypeId: 'us-house',
    state: 'NY',
    outline: { svg, bbox: [...bbox] },
  };

  it('is for the types that are lent a drawing', () => {
    expect(officePlace(seat)?.kind).toBe('area');
    for (const own of ['county-treasurer', 'city-council', 'governor']) {
      expect(officePlace({ ...seat, officeTypeId: own }), own).toBeNull();
    }
  });

  it('leaves the drawing where the lines are not the district’s own', () => {
    for (const geometryQuality of ['parent_fallback', 'county_approx'] as const) {
      expect(
        officePlace({ ...seat, district: { ...seat.district, geometryQuality } }),
        geometryQuality,
      ).toBeNull();
    }
    expect(officePlace({ ...seat, outline: null })).toBeNull();
  });

  it('draws no place few readers know by its shape, whole or in part, and every state', () => {
    const whole = (state: string): OfficeSummary => ({
      ...seat,
      state,
      district: { ...seat.district, name: 'At-large', geometryQuality: 'exact' },
      outline: { svg: wholeOf(state).svg, bbox: [...wholeOf(state).bbox] },
    });
    const drawn = Object.keys(STATE_BOXES).filter((state) => officePlace(whole(state)) !== null);
    const left = Object.keys(STATE_BOXES).filter((state) => !drawn.includes(state));
    expect(left).toEqual(['AS', 'DC', 'GU', 'MP', 'VI']);
    // A ward is no better known by the shape round it.
    const ward = { ...whole('DC'), district: { ...seat.district, name: 'Ward 3' } };
    expect(officePlace(ward)).toBeNull();
  });

  it('the card of a shared result draws the place where a card of its office does', async () => {
    const tEn = await cardT('en');
    const { resultWon } = sharedFixtures;
    const placeIn = (state: string): LocatedPlace | null => {
      const office: OfficeSummary = {
        ...seat,
        state,
        district: { ...seat.district, name: 'At-large', geometryQuality: 'exact' },
        outline: { svg: wholeOf(state).svg, bbox: [...wholeOf(state).bbox] },
      };
      const shared = { ...resultWon, details: { ...resultWon.details, office } };
      const card = buildSharedCard(shared, tEn, SHARED_CTX, APP_PICTURES);
      if (card.kind !== 'poster') throw new Error('a result is a poster');
      expect(card.place, state).toEqual(officePlace(office));
      return card.place;
    };
    for (const state of ['KS', 'RI', 'PR']) expect(placeIn(state)?.kind, state).toBe('whole');
    for (const state of ['AS', 'DC', 'GU', 'MP', 'VI']) expect(placeIn(state), state).toBeNull();
  });
});
