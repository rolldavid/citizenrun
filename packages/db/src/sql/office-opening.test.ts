import { describe, expect, it } from 'vitest';
import { OPENING_PLACES, openingOrder } from './office-opening.ts';
import type { OpeningOffice } from './office-opening.ts';

// L-office-list, "The opening order": the strongest first, with no more than a few of one kind in a page.

const PAGE = 24;

/** `count` offices of each of the types in each of the states, the strongest first. */
function offices(states: number, types: number, count: number): OpeningOffice[] {
  return Array.from({ length: states * types * count }, (_unused, index) => {
    // One type and one state lead by far, as judges of one state do.
    const type = Math.floor(index / (states * count));
    const state = Math.floor(index / count) % states;
    return {
      id: `o${String(index).padStart(6, '0')}`,
      state: `S${String(state)}`,
      officeTypeId: `type-${String(type)}`,
      licensed: type === 0,
    };
  });
}

function most(rows: readonly OpeningOffice[], of: (row: OpeningOffice) => string): number {
  const counts = new Map<string, number>();
  for (const row of rows) {
    counts.set(of(row), (counts.get(of(row)) ?? 0) + 1);
  }
  return Math.max(0, ...counts.values());
}

describe('openingOrder', () => {
  it('has at most two of a state and three of a type in any page, wherever it starts', () => {
    const order = openingOrder(offices(50, 20, 10));
    expect(order).toHaveLength(OPENING_PLACES);
    expect(new Set(order.map((row) => row.id)).size).toBe(OPENING_PLACES);
    for (let from = 0; from + PAGE <= order.length; from += 1) {
      const page = order.slice(from, from + PAGE);
      expect(most(page, (row) => row.state)).toBeLessThanOrEqual(2);
      expect(most(page, (row) => row.officeTypeId)).toBeLessThanOrEqual(3);
    }
  });

  it('takes the strongest that fits, and none that needs a licence among the first twelve', () => {
    const order = openingOrder(offices(50, 20, 10));
    expect(order.slice(0, 12).some((row) => row.licensed)).toBe(false);
    expect(order[0]).toMatchObject({ officeTypeId: 'type-1', state: 'S0' });
    expect(order[12]).toMatchObject({ officeTypeId: 'type-0' });
  });

  /** Offices of one state and one type stand at one rank, as the scores put them. */
  function country(states: number, types: number, count: number): OpeningOffice[] {
    const kinds = Array.from({ length: states * types }, (_unused, index) => ({
      state: `S${String(index % states)}`,
      officeTypeId: `type-${String(Math.floor(index / states))}`,
      // Spread over the ranks without chance: 7919 is prime to every size used here.
      rank: (index * 7919) % (states * types),
    })).sort((a, b) => a.rank - b.rank);
    return kinds.flatMap(({ state, officeTypeId }) =>
      Array.from({ length: count }, (_unused, n) => ({
        id: `${state}-${officeTypeId}-${String(n)}`,
        state,
        officeTypeId,
        licensed: false,
      })),
    );
  }

  /** The places whose office has the state and the type of one of the three before it. */
  function alike(order: readonly OpeningOffice[]): number[] {
    return order.flatMap((row, at) =>
      order
        .slice(Math.max(0, at - 3), at)
        .some(({ state, officeTypeId }) => state === row.state && officeTypeId === row.officeTypeId)
        ? [at]
        : [],
    );
  }

  it('puts no two of one state and one type within three places while another fits', () => {
    const all = country(50, 12, 10);
    // In the order of the scores they stand side by side.
    expect(alike(all.slice(0, 48)).length).toBeGreaterThan(30);
    for (const whenNoneFits of ['end', 'least'] as const) {
      const order = openingOrder(all, whenNoneFits);
      expect(alike(order.slice(0, 48))).toEqual([]);
      for (let from = 0; from + PAGE <= order.length; from += 1) {
        const page = order.slice(from, from + PAGE);
        expect(most(page, (row) => row.state)).toBeLessThanOrEqual(2);
        expect(most(page, (row) => row.officeTypeId)).toBeLessThanOrEqual(3);
      }
    }
  });

  it('fills the list from two states, and from one state with one type', () => {
    const two = openingOrder(country(2, 12, 30), 'least');
    expect(two).toHaveLength(OPENING_PLACES);
    expect(alike(two.slice(0, 48))).toEqual([]);
    const one = openingOrder(country(1, 1, 60), 'least');
    expect(one.map((row) => row.id)).toEqual(country(1, 1, 60).map((row) => row.id));
  });

  it('says nothing when the offices are too few or too alike for one page', () => {
    expect(openingOrder([])).toEqual([]);
    expect(openingOrder(offices(3, 20, 10))).toEqual([]);
    expect(openingOrder(offices(50, 5, 10))).toEqual([]);
  });

  it('ends where no office fits any more', () => {
    const order = openingOrder(offices(20, 10, 1).slice(0, 100));
    expect(order).toEqual([]);
    const some = openingOrder(offices(20, 20, 1));
    expect(some.length).toBeGreaterThanOrEqual(PAGE);
    expect(some.length).toBeLessThanOrEqual(400);
  });

  describe('of one level, which may have few states or kinds of office', () => {
    const pagesOf = (order: readonly OpeningOffice[]): OpeningOffice[][] =>
      Array.from({ length: order.length - PAGE + 1 }, (_unused, from) =>
        order.slice(from, from + PAGE),
      );

    it('shares each page out among the two kinds there are, and keeps to two of a state', () => {
      const order = openingOrder(offices(40, 2, 10), 'least');
      expect(order).toHaveLength(OPENING_PLACES);
      expect(new Set(order.map((row) => row.id)).size).toBe(OPENING_PLACES);
      // The first page takes no office that needs a licence before its thirteenth place.
      for (const page of pagesOf(order.slice(OPENING_PLACES / 2))) {
        expect(most(page, (row) => row.state)).toBeLessThanOrEqual(2);
        expect(most(page, (row) => row.officeTypeId)).toBeLessThanOrEqual(13);
      }
    });

    it('shares each page out among the few states there are', () => {
      const order = openingOrder(offices(5, 9, 10), 'least');
      expect(order).toHaveLength(450);
      for (const page of pagesOf(order.slice(0, 200))) {
        expect(new Set(page.map((row) => row.state)).size).toBe(5);
        expect(most(page, (row) => row.state)).toBeLessThanOrEqual(7);
      }
    });

    it('is the order of the whole list wherever that one is mixed', () => {
      const all = offices(50, 20, 10);
      expect(openingOrder(all, 'least')).toEqual(openingOrder(all));
    });

    it('opens with licensed offices only where the level has no other', () => {
      const judges = offices(40, 1, 10);
      expect(judges.every((row) => row.licensed)).toBe(true);
      expect(openingOrder(judges, 'least')).toHaveLength(400);
      const order = openingOrder(offices(40, 2, 10), 'least');
      expect(order.slice(0, 12).some((row) => row.licensed)).toBe(false);
      expect(order.slice(12, PAGE).some((row) => row.licensed)).toBe(true);
    });

    it('says nothing for a level within one page', () => {
      expect(openingOrder(offices(4, 5, 1), 'least')).toEqual([]);
    });
  });
});
