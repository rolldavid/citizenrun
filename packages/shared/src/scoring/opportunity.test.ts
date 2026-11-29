import { describe, expect, it } from 'vitest';
import { opportunity, rankBase } from './opportunity.ts';

function expectNear(actual: number | null, expected: number): void {
  expect(actual).not.toBeNull();
  expect(Math.abs((actual ?? Number.NaN) - expected)).toBeLessThan(1e-9);
}

describe('opportunity', () => {
  it.each([
    ['O1', 72.0, 84, 60.48],
    ['O2', 75.73333333333333, 46, 34.83733333333333],
    ['O3', 0, 92, 0],
    ['O4', 100, 7, 7.0],
    ['O5', 26.249999999999993, 77, 20.212499999999995],
    ['O6', 50.03688977758865, 71, 35.52619174208794],
    ['O7', 68.67129629629629, 61, 41.88949074074074],
    ['O8', 50.50139045771098, 50, 25.25069522885549],
    ['opportunity', 61.25, 77, 47.1625],
  ] as const)('row %s', (_id, impact, ease, expected) => {
    expectNear(opportunity(impact, ease), expected);
  });

  it('O9 and O10: returns null when impact or ease is not known', () => {
    expect(opportunity(null, 84)).toBeNull();
    expect(opportunity(68.67, null)).toBeNull();
  });
});

describe('rankBase', () => {
  it('is scale times pivot times term factor times ease over 100', () => {
    expectNear(rankBase(0.8, 1, 1, 84), 0.672);
    expectNear(rankBase(0.75, 0.75, 1.25, 46), 0.3234375);
  });

  it('O1 is at most 100 times its rank base', () => {
    const bound = rankBase(0.8, 1, 1, 84);
    const value = opportunity(72.0, 84);
    expect(bound).not.toBeNull();
    expect(value).not.toBeNull();
    expect(value ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(100 * (bound ?? 0));
  });

  it('returns null when any input is not known', () => {
    expect(rankBase(null, 1, 1, 84)).toBeNull();
    expect(rankBase(0.8, null, 1, 84)).toBeNull();
    expect(rankBase(0.8, 1, null, 84)).toBeNull();
    expect(rankBase(0.8, 1, 1, null)).toBeNull();
  });
});
