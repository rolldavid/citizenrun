import { describe, expect, it } from 'vitest';
import {
  keptPowers,
  POWER_FIRST_SCORE,
  POWER_MIN_SCORE,
  POWER_WITHIN_BEST,
  SCORE_EPSILON,
} from './powers.ts';

function ids(scores: readonly { powerId: string; score: number }[]): string[] {
  return keptPowers(scores).map((row) => row.powerId);
}

describe('keptPowers', () => {
  it("follows the contract's examples", () => {
    expect(
      keptPowers([
        { powerId: 'a', score: 0.9 },
        { powerId: 'b', score: 0.7 },
        { powerId: 'c', score: 0.64 },
        { powerId: 'd', score: 0.2 },
      ]),
    ).toEqual([
      { powerId: 'a', score: 0.9 },
      { powerId: 'b', score: 0.7 },
    ]);
    expect(keptPowers([{ powerId: 'a', score: 0.29 }])).toEqual([]);
  });

  it('keeps the boundaries with float scores', () => {
    expect(
      ids([
        { powerId: 'a', score: 0.55 },
        { powerId: 'b', score: 0.3 },
      ]),
    ).toEqual(['a', 'b']);
    expect(
      ids([
        { powerId: 'a', score: 0.7 },
        { powerId: 'b', score: 0.45 },
      ]),
    ).toEqual(['a', 'b']);
    expect(ids([{ powerId: 'a', score: 0.3 }])).toEqual(['a']);
    expect(ids([{ powerId: 'a', score: 0.2999999 }])).toEqual([]);
    expect(
      ids([
        { powerId: 'a', score: 0.7 },
        { powerId: 'b', score: 0.4499999 },
      ]),
    ).toEqual(['a']);
  });

  it('sorts unsorted input, best first and ties by power id', () => {
    expect(
      ids([
        { powerId: 'b', score: 0.6 },
        { powerId: 'a', score: 0.6 },
        { powerId: 'c', score: 0.8 },
      ]),
    ).toEqual(['c', 'a', 'b']);
  });

  it('returns [] for no scores', () => {
    expect(keptPowers([])).toEqual([]);
  });

  it('holds the constants', () => {
    expect(POWER_MIN_SCORE).toBe(0.3);
    expect(POWER_WITHIN_BEST).toBe(0.25);
    expect(POWER_FIRST_SCORE).toBe(0.45);
    expect(SCORE_EPSILON).toBe(1e-9);
  });
});
