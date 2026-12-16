import { describe, expect, it } from 'vitest';
import { roundHalfAwayFromZero } from '../num/rounding.ts';
import { overall, overallBase } from './overall.ts';
import { payFactor, paySort } from './pay-rank.ts';
import { CONFIDENCE_FACTOR, type RelevanceBasis } from './relevance-confidence.ts';

/** The pay factor of an annual pay in dollars, or of an unknown pay. */
function factorOf(dollars: number | null): number {
  return payFactor(paySort(dollars === null ? null : dollars * 100, 'salary', null));
}

const ROWS: readonly [
  name: string,
  opportunity: number,
  payDollars: number | null,
  basis: RelevanceBasis,
  expected: number,
  shown: number,
][] = [
  ['R1 a high Opportunity, well paid, quoted', 60.48, 174_000, 'quoted', 60.134986438274076, 60],
  ['R2 well paid on the default map', 34.83733333333333, 52_941, 'default', 27.999515722872278, 28],
  [
    'R3 pay not known on the default map',
    20.212499999999995,
    null,
    'default',
    10.308374999999996,
    10,
  ],
  ['R4 a stipend, quoted', 41.88949074074074, 13_951, 'quoted', 37.32049121184013, 37],
  ['R5 an unpaid seat, quoted', 25.25069522885549, 0, 'quoted', 12.625347614427746, 13],
  ['R6 the reference pay on the default map', 7.0, 250_000, 'default', 5.95, 6],
  [
    'R7 a stipend, the body voting on the issues',
    35.52619174208794,
    7_200,
    'record_activity',
    29.15429995417267,
    29,
  ],
];

describe('overall, the rows of L-overall', () => {
  it.each(ROWS)('%s', (_name, opportunity, payDollars, basis, expected, shown) => {
    const value = overall(opportunity, factorOf(payDollars), CONFIDENCE_FACTOR[basis]);
    expect(value).toBeCloseTo(expected, 12);
    expect(roundHalfAwayFromZero(value ?? Number.NaN)).toBe(shown);
  });

  it('R8 no opportunity, no overall', () => {
    expect(overall(null, factorOf(174_000), CONFIDENCE_FACTOR.quoted)).toBeNull();
    expect(overall(null, factorOf(null), CONFIDENCE_FACTOR.default)).toBeNull();
  });
});

describe('overallBase', () => {
  it('R1 bound: rank_base 0.672 at $174,000, quoted', () => {
    const base = overallBase(0.672, factorOf(174_000), CONFIDENCE_FACTOR.quoted);
    expect(base).toBeCloseTo(0.6681665159808231, 12);
    // R1's 60.13 is at most 66.82.
    expect(overall(60.48, factorOf(174_000), CONFIDENCE_FACTOR.quoted)).toBeLessThanOrEqual(
      100 * (base ?? 0),
    );
  });

  it('R2 bound: rank_base 0.3234375 at $52,941, default', () => {
    expect(overallBase(0.3234375, factorOf(52_941), CONFIDENCE_FACTOR.default)).toBeCloseTo(
      0.2599536904838632,
      12,
    );
  });

  it('null rank_base gives null', () => {
    expect(overallBase(null, 1, 1)).toBeNull();
  });
});
