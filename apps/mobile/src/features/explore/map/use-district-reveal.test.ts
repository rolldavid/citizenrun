import { mercatorBoundsToLngLat, outlineBoxArea } from '@citizenrun/shared';
import type { Level } from '@citizenrun/shared';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { motion } from '@/ui/motion';
import { space } from '@/ui/tokens';

import {
  FIXTURE_REVEAL_APPROXIMATE,
  FIXTURE_REVEAL_CITY,
  FIXTURE_REVEAL_COUNTY,
  FIXTURE_REVEAL_DISTRICTS,
  FIXTURE_REVEAL_NO_OUTLINE,
  FIXTURE_REVEAL_ORDER,
  FIXTURE_REVEAL_SCHOOL_DISTRICT,
} from './__fixtures__/district-reveal.fixtures';
import { AUTO_MAX_ZOOM } from './map-constants';
import type { MapViewerDistrict } from './office-map.types';
import {
  REVEAL_PADDING,
  homeDistricts,
  revealBounds,
  revealFit,
  revealOrder,
  revealState,
  statewideIds,
  useDistrictReveal,
} from './use-district-reveal';
import type { DistrictReveal } from './use-district-reveal';

// The motion entry loads Reanimated, which a test without a DOM cannot import. The reveal reads only
// the duration tokens.
vi.mock('@/ui/motion', async () => {
  const { motion: tokens } = await import('@citizenrun/shared');
  return { motion: tokens };
});

/** An exact fixture district whose box is `side` metres square. */
function square(name: string, level: Level, side: number): MapViewerDistrict {
  return {
    districtId: `d_fixture_${name.toLowerCase().replaceAll(' ', '_')}`,
    tileId: 1,
    name,
    level,
    exact: true,
    outline: { svg: 'M0 0 L1000 0 L1000 1000 L0 1000 Z', bbox: [0, 0, side, side] },
    labelPoint: null,
  };
}

function namesOf(districts: readonly MapViewerDistrict[]): string[] {
  return districts.map((district) => district.name);
}

/** What the hook answers on its first render. */
function hookAnswer(
  districts: readonly MapViewerDistrict[],
  sequence: boolean,
  ready: boolean,
): DistrictReveal {
  const seen: DistrictReveal[] = [];
  function Probe(): null {
    seen.push(useDistrictReveal(districts, sequence, ready));
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  const [answer] = seen;
  if (answer === undefined) throw new Error('the hook did not run');
  return answer;
}

describe('revealOrder', () => {
  it('smallest first', () => {
    const nine = square('Fixture Nine', 'local', 3);
    const one = square('Fixture One', 'local', 1);
    const four = square('Fixture Four', 'local', 2);
    const order = revealOrder([nine, one, four]);
    expect(order.map((district) => outlineBoxArea(district.outline?.bbox ?? [0, 0, 0, 0]))).toEqual(
      [1, 4, 9],
    );
    expect(order).toEqual([one, four, nine]);
    // The fixture districts: the city inside the school district inside the county.
    expect(revealOrder(FIXTURE_REVEAL_DISTRICTS)).toEqual(FIXTURE_REVEAL_ORDER);
  });

  it('ties', () => {
    const county = square('Fixture Alder', 'county', 2);
    const local = square('Fixture Birch', 'local', 2);
    // The same box: the level decides, whatever the names are.
    expect(revealOrder([county, local])).toEqual([local, county]);
    const levels: readonly Level[] = ['federal', 'state', 'special', 'county', 'local'];
    expect(
      revealOrder(levels.map((level) => square(`Fixture ${level}`, level, 2))).map(
        (district) => district.level,
      ),
    ).toEqual(['local', 'county', 'special', 'state', 'federal']);
    // The same box and level: the name decides, by code unit, so a capital comes before a small letter.
    expect(
      namesOf(
        revealOrder([
          square('Fixture ward', 'local', 2),
          square('Fixture Ward 2', 'local', 2),
          square('Fixture Ward 10', 'local', 2),
        ]),
      ),
    ).toEqual(['Fixture Ward 10', 'Fixture Ward 2', 'Fixture ward']);
  });

  it('left out', () => {
    const order = revealOrder([
      FIXTURE_REVEAL_APPROXIMATE,
      FIXTURE_REVEAL_COUNTY,
      FIXTURE_REVEAL_NO_OUTLINE,
      FIXTURE_REVEAL_CITY,
    ]);
    expect(order).toEqual([FIXTURE_REVEAL_CITY, FIXTURE_REVEAL_COUNTY]);
    expect(order).not.toContain(FIXTURE_REVEAL_APPROXIMATE);
    expect(order).not.toContain(FIXTURE_REVEAL_NO_OUTLINE);
    expect(revealOrder([FIXTURE_REVEAL_APPROXIMATE, FIXTURE_REVEAL_NO_OUTLINE])).toEqual([]);
  });

  it('keeps what it is given', () => {
    const given = [...FIXTURE_REVEAL_DISTRICTS];
    revealOrder(given);
    expect(given).toEqual(FIXTURE_REVEAL_DISTRICTS);
  });
});

/** The box of a fixture district in degrees. */
function boxOf(district: MapViewerDistrict): readonly [number, number, number, number] {
  if (district.outline === null) throw new Error('the fixture district has no outline');
  return mercatorBoundsToLngLat(district.outline.bbox);
}

/** The smallest box around these boxes, worked out here and not by the code under test. */
function around(
  boxes: readonly (readonly [number, number, number, number])[],
): [number, number, number, number] {
  return [
    Math.min(...boxes.map((box) => box[0])),
    Math.min(...boxes.map((box) => box[1])),
    Math.max(...boxes.map((box) => box[2])),
    Math.max(...boxes.map((box) => box[3])),
  ];
}

describe('revealBounds', () => {
  it('revealBounds is the union of the districts drawn so far', () => {
    const order = FIXTURE_REVEAL_ORDER;
    const [city, school, county] = order.map(boxOf);
    if (city === undefined || school === undefined || county === undefined) {
      throw new Error('three fixture districts');
    }
    const two = revealBounds(order, 2);
    const expected = around([city, school]);
    expect(two).not.toBeNull();
    two?.forEach((value, index) => {
      expect(Math.abs(value - (expected[index] ?? Number.NaN))).toBeLessThan(1e-9);
    });
    // The school district is not wholly around the city on every side, so this is a real union.
    expect(two).not.toEqual(city);
    expect(revealBounds(order, 1)).toEqual([...city]);
    expect(revealBounds(order, 0)).toBeNull();
    expect(revealBounds(order, -1)).toBeNull();
    expect(revealBounds([], 3)).toBeNull();
    const all = around([city, school, county]);
    revealBounds(order, 9)?.forEach((value, index) => {
      expect(Math.abs(value - (all[index] ?? Number.NaN))).toBeLessThan(1e-9);
    });
    expect(revealBounds(order, 9)).toEqual(revealBounds(order, 3));
  });
});

describe('revealFit', () => {
  it('each reveal step fits the drawn districts and never asks for a zoom above 12', () => {
    const order = FIXTURE_REVEAL_ORDER;
    expect(AUTO_MAX_ZOOM).toBe(12);
    for (const shown of [1, 2, 3]) {
      const fit = revealFit(order, shown, false, 240);
      expect(fit, String(shown)).toEqual({
        bounds: revealBounds(order, shown),
        opts: {
          durationMs: 240,
          padding: { top: space.x6, right: space.x6, bottom: space.x6, left: space.x6 },
          maxZoom: 12,
        },
      });
      expect(fit?.opts.padding).toEqual(REVEAL_PADDING);
    }
    // A jump is the same fit with no duration.
    expect(revealFit(order, 3, false, 0)?.opts).toEqual({
      durationMs: 0,
      padding: REVEAL_PADDING,
      maxZoom: 12,
    });
    expect(revealFit(order, 0, false, 240)).toBeNull();
    expect(revealFit([], 1, false, 240)).toBeNull();
  });
});

describe('the last frame', () => {
  const at = (
    name: string,
    level: Level,
    bbox: readonly [number, number, number, number],
  ): MapViewerDistrict => ({
    ...square(name, level, 1),
    outline: { svg: 'M0 0 L1000 0 L1000 1000 L0 1000 Z', bbox: [...bbox] },
  });
  const city = at('Fixture City', 'local', [400, 400, 420, 420]);
  const senate = at('Fixture Senate District', 'state', [300, 300, 500, 500]);
  const congress = at('Fixture Congressional District', 'federal', [200, 300, 600, 500]);
  const state = at('Fixture State', 'state', [0, 0, 1000, 1000]);
  const namesHeld = (districts: readonly MapViewerDistrict[]): string[] =>
    namesOf(homeDistricts(revealOrder(districts)));

  it('holds every district but the state', () => {
    const order = revealOrder([state, congress, city, senate]);
    expect([...statewideIds(order)]).toEqual([state.districtId]);
    expect(homeDistricts(order)).toEqual([city, senate, congress]);
    expect(revealFit(order, 4, true, 240)?.bounds).toEqual(revealBounds(order, 3));
    // Until it settles the camera is out on the whole state.
    expect(revealFit(order, 4, false, 240)?.bounds).toEqual(revealBounds(order, 4));
  });

  it('leaves out a district of the shape of the state, however its outline was rounded', () => {
    const only = at('Fixture District At Large', 'federal', [1, 0, 1000, 998]);
    expect(namesHeld([state, only, city])).toEqual(['Fixture City']);
  });

  it('is the state where every district covers it', () => {
    const only = at('Fixture District At Large', 'federal', [0, 0, 1000, 1000]);
    expect(namesHeld([state, only])).toEqual(['Fixture State', 'Fixture District At Large']);
    expect(namesHeld([state])).toEqual(['Fixture State']);
  });

  it('leaves out nothing where no district holds the others', () => {
    expect(homeDistricts(FIXTURE_REVEAL_ORDER)).toBe(FIXTURE_REVEAL_ORDER);
    const apart = at('Fixture City', 'local', [900, 900, 920, 920]);
    expect(namesHeld([senate, apart])).toEqual(['Fixture City', 'Fixture Senate District']);
  });
});

describe('useDistrictReveal', () => {
  it('on its first render, every district at once without the sequence and none with it', () => {
    const all = [
      ...FIXTURE_REVEAL_DISTRICTS,
      FIXTURE_REVEAL_APPROXIMATE,
      FIXTURE_REVEAL_NO_OUTLINE,
    ];
    const final: DistrictReveal = {
      order: [FIXTURE_REVEAL_CITY, FIXTURE_REVEAL_SCHOOL_DISTRICT, FIXTURE_REVEAL_COUNTY],
      shown: 3,
      done: true,
      settled: true,
      stepMs: 0,
    };
    expect(revealState(all)).toEqual(final);
    for (const ready of [false, true]) {
      const answer = hookAnswer(all, false, ready);
      expect(answer, String(ready)).toEqual(final);
      expect(answer.shown).toBe(answer.order.length);
    }
    // The sequence draws nothing before the map is ready, and its camera steps take a sheet's time.
    expect(hookAnswer(all, true, false)).toEqual({
      order: final.order,
      shown: 0,
      done: false,
      settled: false,
      stepMs: motion.duration.sheet,
    });
    expect(motion.duration.sheet).toBe(240);
    // Nothing to draw is the final form, with or without the sequence.
    for (const sequence of [false, true]) {
      expect(hookAnswer([], sequence, false)).toEqual({
        order: [],
        shown: 0,
        done: true,
        settled: true,
        stepMs: 0,
      });
    }
  });
});
