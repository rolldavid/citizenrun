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
});
