import { describe, expect, it } from 'vitest';
import { fewGiversOf, withoutFewGivers } from './few-givers.ts';
import type { PeriodFigures } from './few-givers.ts';

const PERIOD: PeriodFigures = {
  totalReceiptsCents: 1_000_000,
  committeeMoneyCents: 400_000,
  typeBreakdown: null,
  individualItemisedCents: 500_000,
  individualUnitemisedCents: 100_000,
  candidateContributionsCents: 0,
  candidateLoansCents: 0,
};

describe('fewGiversOf', () => {
  it('leaves a period with five givers as it is', () => {
    expect(fewGiversOf(PERIOD, false)).toBe('none');
    expect(withoutFewGivers(PERIOD, 'none')).toEqual(PERIOD);
  });

  it('leaves out the itemised gifts of fewer than five people', () => {
    // 50,000 cents of other receipts stand between the total and the gifts.
    expect(fewGiversOf({ ...PERIOD, totalReceiptsCents: 1_050_000 }, true)).toBe('itemised');
    // Nobody gave: there is nothing to leave out.
    expect(fewGiversOf({ ...PERIOD, individualItemisedCents: 0 }, true)).toBe('none');
  });

  it('with nothing else received the small-donor money goes too', () => {
    expect(fewGiversOf(PERIOD, true)).toBe('individuals');
  });

  it('and so do the other parts where that money covers no five people', () => {
    for (const small of [null, 0, 30_000]) {
      const period = {
        ...PERIOD,
        individualUnitemisedCents: small,
        totalReceiptsCents: 900_000 + (small ?? 0),
      };
      expect(fewGiversOf(period, true)).toBe('parts');
    }
  });

  it('joins hidden small-donor money that is all the total leaves with the itemised gifts', () => {
    const small = { ...PERIOD, individualUnitemisedCents: 30_000, totalReceiptsCents: 930_000 };
    expect(fewGiversOf(small, false)).toBe('individuals');
    expect(fewGiversOf({ ...small, totalReceiptsCents: 940_000 }, false)).toBe('none');
    // The candidate's own money is a part of the total like any other.
    expect(
      fewGiversOf({ ...small, totalReceiptsCents: 940_000, candidateLoansCents: 10_000 }, false),
    ).toBe('individuals');
  });

  it('reads the committees from the breakdown where a read has no sum of them', () => {
    const period: PeriodFigures = {
      ...PERIOD,
      typeBreakdown: [{ cents: 300_000 }, { cents: 100_000 }],
      individualUnitemisedCents: 30_000,
      totalReceiptsCents: 930_000,
    };
    delete period.committeeMoneyCents;
    expect(fewGiversOf(period, false)).toBe('individuals');
    expect(fewGiversOf({ ...period, typeBreakdown: null }, false)).toBe('none');
  });
});

describe('withoutFewGivers', () => {
  it('nulls only what the period has', () => {
    expect(withoutFewGivers(PERIOD, 'itemised')).toEqual({
      ...PERIOD,
      individualItemisedCents: null,
    });
    expect(withoutFewGivers({ ...PERIOD, giftCount: 7 }, 'individuals')).toEqual({
      ...PERIOD,
      individualItemisedCents: null,
      individualUnitemisedCents: null,
      giftCount: null,
    });
    expect(withoutFewGivers(PERIOD, 'parts')).toEqual({
      totalReceiptsCents: 1_000_000,
      committeeMoneyCents: null,
      typeBreakdown: null,
      individualItemisedCents: null,
      individualUnitemisedCents: null,
      candidateContributionsCents: null,
      candidateLoansCents: null,
    });
  });
});
