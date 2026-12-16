import { describe, expect, it } from 'vitest';
import { FX1, FX2, FX3, fxCandidate, fxId } from './__fixtures__/feed-fixtures.ts';
import type { FeedCandidate } from './candidate.ts';
import { FEED_CONSTANTS } from './constants.ts';
import { greedyOrder, orderCarousels } from './greedy.ts';
import { officeItemKey, SET_LOCATION_ITEM_KEY } from './item-key.ts';
import type { FeedUser } from './terms.ts';

const R = FEED_CONSTANTS.relationship;
const TABLE_TOLERANCE = 5e-5; // the fixture tables round to four decimals
const TOLERANCE = 1e-9;

function expectWithin(actual: number, expected: number, tolerance: number, label: string): void {
  expect(
    Math.abs(actual - expected),
    `${label}: ${String(actual)} vs ${String(expected)}`,
  ).toBeLessThanOrEqual(tolerance);
}

const plainUser: FeedUser = {
  issues: [],
  personalize: true,
  affinities: new Map(),
  hasDistricts: true,
};

/** A run-against card whose base is 3r + 1 (F 1, no O, U, I or E). */
function card(n: number, overrides: Partial<FeedCandidate> = {}): FeedCandidate {
  return fxCandidate({
    key: officeItemKey(fxId(n)),
    cardType: 'run_against',
    source: 'office_cards',
    r: R.district,
    officeIds: [fxId(n)],
    officeId: fxId(n),
    daysSinceChange: 0,
    ...overrides,
  });
}

describe('greedyOrder', () => {
  it('subtracts repetition greedily', () => {
    const first = card(1, { officeTypeId: 'school-board' });
    const second = card(2, { officeTypeId: 'school-board' });
    const order = greedyOrder([second, first], plainUser);
    expect(order.map((c) => c.key)).toEqual([first.key, second.key]);
    const [a, b] = order;
    if (a === undefined || b === undefined) {
      throw new Error('two items expected');
    }
    expect(a.d).toBe(0);
    expect(b.d).toBe(0.5);
    expect(b.terms.base).toBe(a.terms.base);
    expectWithin(b.score, b.terms.base - 0.5, TOLERANCE, 'second score');
    expectWithin(a.score, a.terms.base, TOLERANCE, 'first score');
    expect(order.map((c) => c.greedyRank)).toEqual([0, 1]);
  });

  it('orders FX-1', () => {
    const expected: [string, number, number, number][] = [
      ['deadline:F1', 5.0848, 0, 5.0848],
      ['office:B', 4.8511, 0, 4.8511],
      ['candidacy:G1', 4.2191, 0, 4.2191],
      ['office:A', 4.5071, 0.5, 4.0071],
      ['office:D', 4.4649, 1.5, 2.9649],
      ['office:C', 3.5395, 1.0, 2.5395],
      ['post:P1', 4.4195, 2.0, 2.4195],
      ['office:E', 2.8669, 1.0, 1.8669],
      ['office:J', 1.5173, 0, 1.5173],
      ['post:P2', 2.3796, 2.0, 0.3796],
    ];
    const order = greedyOrder(FX1.candidates, FX1.user);
    expect(order.map((c) => c.key)).toEqual(expected.map(([name]) => FX1.key(name)));
    order.forEach((item, index) => {
      const row = expected[index];
      if (row === undefined) {
        throw new Error('row expected');
      }
      const [name, base, d, g] = row;
      expectWithin(item.terms.base, base, TABLE_TOLERANCE, `${name} base`);
      expect(item.d, `${name} d`).toBe(d);
      expectWithin(item.score, g, TABLE_TOLERANCE, `${name} g`);
      expect(item.greedyRank).toBe(index);
    });
  });

  it('checks the deadline card term by term', () => {
    const [first] = greedyOrder(FX1.candidates, FX1.user);
    expect(first?.key).toBe(FX1.key('deadline:F1'));
    expectWithin(first?.terms.base ?? 0, 5.084772, 1e-6, 'deadline:F1 base');
  });

  it('orders FX-2', () => {
    const expected: [string, number, number, number][] = [
      ['post:F2', 5.0639, 1.3, 6.5831],
      ['office:Q', 5.4997, 1.0, 5.4997],
      ['deadline:Z1', 5.2811, 1.12, 5.3548],
      ['post:F1', 4.1599, 1.2, 4.9919],
      ['deadline:Y1', 5.1335, 1.12, 4.6296],
      ['post:F3', 3.3529, 1.2, 4.0234],
      ['deadline:X1', 5.9348, 0.7, 3.8044],
      ['office:X', 5.6348, 0.7, 2.8944],
      ['post:F4', 4.6908, 0.75, 1.6431],
      ['post:N1', 2.7853, 1.3, 1.0209],
    ];
    const order = greedyOrder(FX2.candidates, FX2.user);
    expect(order.map((c) => c.key)).toEqual(expected.map(([name]) => FX2.key(name)));
    order.forEach((item, index) => {
      const row = expected[index];
      if (row === undefined) {
        throw new Error('row expected');
      }
      const [name, base, multiplier, g] = row;
      expectWithin(item.terms.base, base, TABLE_TOLERANCE, `${name} base`);
      expectWithin(item.terms.multiplier, multiplier, TOLERANCE, `${name} multiplier`);
      expectWithin(item.score, g, TABLE_TOLERANCE, `${name} g`);
    });
  });

  it('orders FX-3', () => {
    const names = [
      'office:S0',
      'office:S1',
      'office:S2',
      'office:S3',
      'office:S4',
      'office:S5',
      'post:T1',
      'office:S6',
      'post:T2',
      'office:S7',
    ];
    const order = greedyOrder(FX3.candidates, FX3.user);
    expect(order.map((c) => c.key)).toEqual(names.map((name) => FX3.key(name)));
    expect(order.map((c) => c.greedyRank)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    // D grows by 0.5 per earlier schools card in the last ten slots.
    expect(order.map((c) => c.d)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 0, 3, 0, 3.5]);
  });

  it('leaves carousels, modules and notices out', () => {
    const notice = fxCandidate({
      key: SET_LOCATION_ITEM_KEY,
      cardType: 'set_location',
      source: 'notice',
      r: R.nation,
    });
    const order = greedyOrder([...FX1.candidates, notice], FX1.user);
    expect(order).toHaveLength(10);
    const types = new Set(order.map((c) => c.cardType));
    expect(types.has('issue_spotlight')).toBe(false);
    expect(types.has('suggested_follows')).toBe(false);
    expect(types.has('set_location')).toBe(false);
  });

  it('breaks ties by base, then by key', () => {
    // Both score 4.5: base 4 × 1.125 and base 6 × 0.75.
    const user: FeedUser = {
      issues: [{ issueId: 'schools', starred: false }],
      personalize: true,
      affinities: new Map([
        ['office_type:mayor', 0.125],
        ['office_type:sheriff', -0.25],
      ]),
      hasDistricts: true,
    };
    const smallBase = card(1, { r: R.followedAccount, officeTypeId: 'mayor' });
    const largeBase = card(2, {
      r: R.followedAccount,
      officeTypeId: 'sheriff',
      issueIds: ['schools'],
    });
    const byBase = greedyOrder([smallBase, largeBase], user);
    expect(byBase.map((c) => c.terms.base)).toEqual([6, 4]);
    expect(byBase.map((c) => c.score)).toEqual([4.5, 4.5]);
    expect(byBase.map((c) => c.key)).toEqual([largeBase.key, smallBase.key]);

    const later = card(4);
    const earlier = card(3);
    const byKey = greedyOrder([later, earlier], plainUser);
    expect(byKey[0]?.score).toBe(byKey[1]?.score);
    expect(byKey.map((c) => c.key)).toEqual([earlier.key, later.key]);
  });

  it('compares keys by code unit, not by locale', () => {
    const upper = card(1, {
      key: 'story:B-type:2026',
      cardType: 'nationwide_story',
      officeIds: [],
    });
    const lower = card(2, {
      key: 'story:a-type:2026',
      cardType: 'nationwide_story',
      officeIds: [],
    });
    const order = greedyOrder([lower, upper], plainUser);
    expect(order.map((c) => c.key)).toEqual(['story:B-type:2026', 'story:a-type:2026']);
  });
});

describe('orderCarousels', () => {
  it('queues carousels by base times multiplier', () => {
    const queue = orderCarousels(FX1.candidates, FX1.user);
    expect(queue.map((c) => c.key)).toEqual([
      FX1.key('spotlight:rent-housing'),
      FX1.key('spotlight:schools'),
    ]);
    expectWithin(queue[0]?.score ?? 0, 4.03106278, TOLERANCE, 'spotlight:rent-housing');
    expectWithin(queue[1]?.score ?? 0, 3.53106278, TOLERANCE, 'spotlight:schools');
    expect(queue.map((c) => c.greedyRank)).toEqual([0, 1]);
    expect(queue.map((c) => c.d)).toEqual([0, 0]);
  });

  it('breaks equal scores by key', () => {
    const spotlight = (issue: string): FeedCandidate =>
      fxCandidate({
        key: `spotlight:${issue}`,
        cardType: 'issue_spotlight',
        source: 'spotlights',
        r: R.district,
        daysSinceChange: 1,
      });
    const queue = orderCarousels([spotlight('water-land'), spotlight('climate')], plainUser);
    expect(queue.map((c) => c.key)).toEqual(['spotlight:climate', 'spotlight:water-land']);
  });
});
