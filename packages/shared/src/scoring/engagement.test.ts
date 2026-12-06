import { describe, expect, it } from 'vitest';
import { ENGAGEMENT_LOG_DIVISOR, ENGAGEMENT_WEIGHTS, engagementTerm } from './engagement.ts';

/** Five decimal places, as the L-engagement-term table writes them. */
const PLACES = 5;

function counts(
  rankedLikes: number | null,
  rankedComments: number | null,
  rankedReposts: number | null,
) {
  return { rankedLikes, rankedComments, rankedReposts };
}

describe('L-engagement-term', () => {
  it('the weights and the divisor', () => {
    expect(ENGAGEMENT_WEIGHTS).toEqual({ likes: 1, comments: 2, reposts: 3 });
    expect(ENGAGEMENT_LOG_DIVISOR).toBe(3);
  });

  it('row 1: nothing gives 0', () => {
    expect(engagementTerm(counts(0, 0, 0))).toBe(0);
  });

  it('row 2: 10 likes, 2 comments, 1 repost is log10(18) / 3', () => {
    expect(engagementTerm(counts(10, 2, 1))).toBeCloseTo(0.41842, PLACES);
  });

  it('row 3: 100 likes, 20 comments, 10 reposts is log10(171) / 3', () => {
    expect(engagementTerm(counts(100, 20, 10))).toBeCloseTo(0.74433, PLACES);
  });

  it('row 4: 999 likes reach exactly 1', () => {
    expect(engagementTerm(counts(999, 0, 0))).toBeCloseTo(1, PLACES);
  });

  it('row 5: more than that is capped at 1', () => {
    expect(engagementTerm(counts(5000, 300, 100))).toBe(1);
  });

  it('row 6: one repost weighs three, log10(4) / 3', () => {
    expect(engagementTerm(counts(0, 0, 1))).toBeCloseTo(0.20069, PLACES);
  });

  it('row 7: three likes weigh the same as one repost', () => {
    expect(engagementTerm(counts(3, 0, 0))).toBeCloseTo(0.20069, PLACES);
  });

  it('row 8: one comment weighs two, log10(3) / 3', () => {
    expect(engagementTerm(counts(0, 1, 0))).toBeCloseTo(0.15904, PLACES);
  });

  it('row 9: all null gives 0', () => {
    expect(engagementTerm(counts(null, null, null))).toBe(0);
  });

  it('a null count is zero', () => {
    expect(engagementTerm(counts(3, null, null))).toBeCloseTo(0.20069, PLACES);
  });

  it('impossible counts throw', () => {
    expect(() => engagementTerm(counts(-1, 0, 0))).toThrow(RangeError);
    expect(() => engagementTerm(counts(0, 2.5, 0))).toThrow(RangeError);
    expect(() => engagementTerm(counts(0, 0, -1))).toThrow(RangeError);
    expect(() => engagementTerm(counts(2.5, null, null))).toThrow(RangeError);
  });
});
