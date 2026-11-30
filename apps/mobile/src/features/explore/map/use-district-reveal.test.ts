import { outlineBoxArea } from '@citizenrun/shared';
import type { Level } from '@citizenrun/shared';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  FIXTURE_REVEAL_APPROXIMATE,
  FIXTURE_REVEAL_CITY,
  FIXTURE_REVEAL_COUNTY,
  FIXTURE_REVEAL_DISTRICTS,
  FIXTURE_REVEAL_NO_OUTLINE,
  FIXTURE_REVEAL_ORDER,
  FIXTURE_REVEAL_SCHOOL_DISTRICT,
} from './__fixtures__/district-reveal.fixtures';
import type { MapViewerDistrict } from './office-map.types';
import { revealOrder, revealState, useDistrictReveal } from './use-district-reveal';
import type { DistrictReveal } from './use-district-reveal';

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

describe('useDistrictReveal', () => {
  it('every district at once, whatever sequence and ready are', () => {
    const all = [
      ...FIXTURE_REVEAL_DISTRICTS,
      FIXTURE_REVEAL_APPROXIMATE,
      FIXTURE_REVEAL_NO_OUTLINE,
    ];
    const final: DistrictReveal = {
      order: [FIXTURE_REVEAL_CITY, FIXTURE_REVEAL_SCHOOL_DISTRICT, FIXTURE_REVEAL_COUNTY],
      shown: 3,
      done: true,
      stepMs: 0,
    };
    expect(revealState(all)).toEqual(final);
    for (const sequence of [false, true]) {
      for (const ready of [false, true]) {
        const answer = hookAnswer(all, sequence, ready);
        expect(answer, `${String(sequence)} ${String(ready)}`).toEqual(final);
        expect(answer.shown).toBe(answer.order.length);
      }
    }
    // Nothing to draw is the final form too.
    expect(hookAnswer([], false, false)).toEqual({ order: [], shown: 0, done: true, stepMs: 0 });
  });
});
