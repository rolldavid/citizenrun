import { describe, expect, it } from 'vitest';
import { fewGiversOf, withoutFewGivers } from './few-givers.ts';
import type { PeriodFigures } from './few-givers.ts';

const PERIOD: PeriodFigures = {
  scope: 'federal',
  cycle: 2026,
  electionsInCycle: 2,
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
    expect(fewGiversOf(PERIOD, null)).toBe('none');
    expect(withoutFewGivers(PERIOD, 'none')).toEqual(PERIOD);
  });

  it('leaves out the itemised gifts of fewer than five people', () => {
    // Other receipts stand between the total and the gifts.
    expect(fewGiversOf({ ...PERIOD, totalReceiptsCents: 1_050_001 }, 'few')).toBe('itemised');
    // Nobody gave: there is nothing to leave out.
    expect(fewGiversOf({ ...PERIOD, individualItemisedCents: 0 }, 'few')).toBe('none');
  });

  it('with nothing else received the small-donor money goes too', () => {
    expect(fewGiversOf(PERIOD, 'few')).toBe('individuals');
  });

  it("and so does the candidate's own money where the small donors are not five people", () => {
    for (const small of [null, 0, 30_000]) {
      const period = {
        ...PERIOD,
        individualUnitemisedCents: small,
        totalReceiptsCents: 900_000 + (small ?? 0),
      };
      expect(fewGiversOf(period, 'few')).toBe('individuals_and_own');
    }
  });

  it('counts a little other income as none: up to $500, or a tenth of what is left out', () => {
    // 1,200 cents of interest beside the parts.
    expect(fewGiversOf({ ...PERIOD, totalReceiptsCents: 1_001_200 }, 'few')).toBe('individuals');
    expect(fewGiversOf({ ...PERIOD, totalReceiptsCents: 1_050_000 }, 'few')).toBe('individuals');
    const large = { ...PERIOD, individualItemisedCents: 2_000_000 };
    expect(fewGiversOf({ ...large, totalReceiptsCents: 2_700_000 }, 'few')).toBe('individuals');
    expect(fewGiversOf({ ...large, totalReceiptsCents: 2_700_001 }, 'few')).toBe('itemised');
  });

  it('joins hidden small-donor money that is all the total leaves with the itemised gifts', () => {
    const small = { ...PERIOD, individualUnitemisedCents: 30_000, totalReceiptsCents: 930_000 };
    expect(fewGiversOf(small, null)).toBe('individuals');
    expect(fewGiversOf({ ...small, totalReceiptsCents: 980_000 }, null)).toBe('individuals');
    expect(fewGiversOf({ ...small, totalReceiptsCents: 980_001 }, null)).toBe('none');
    // The candidate's own money is a part of the total like any other.
    expect(
      fewGiversOf({ ...small, totalReceiptsCents: 1_030_000, candidateLoansCents: 90_000 }, null),
    ).toBe('individuals');
  });

  it('gifts the source gives no count of are few unless five donors or the amount say otherwise', () => {
    const state = {
      ...PERIOD,
      scope: 'WA',
      cycle: 2027,
      electionsInCycle: null,
      individualUnitemisedCents: null,
      totalReceiptsCents: 900_000,
    };
    expect(fewGiversOf(state, 'not_counted')).toBe('individuals_and_own');
    expect(fewGiversOf({ ...state, giftDonorCount: 4 }, 'not_counted')).toBe('individuals_and_own');
    expect(fewGiversOf({ ...state, giftDonorCount: 5 }, 'not_counted')).toBe('none');
    const gifts = (cents: number) => ({
      ...state,
      individualItemisedCents: cents,
      totalReceiptsCents: 400_000 + cents,
    });
    expect(fewGiversOf(gifts(2_800_000), 'not_counted')).toBe('individuals_and_own');
    expect(fewGiversOf(gifts(2_800_001), 'not_counted')).toBe('none');
    // A count of fewer than five stands whatever the amount.
    expect(fewGiversOf(gifts(90_000_000), 'few')).toBe('individuals_and_own');
  });

  it('reads the committees from the breakdown where a read has no sum of them', () => {
    const period: PeriodFigures = {
      ...PERIOD,
      typeBreakdown: [{ cents: 300_000 }, { cents: 100_000 }],
      individualUnitemisedCents: 30_000,
      totalReceiptsCents: 930_000,
    };
    delete period.committeeMoneyCents;
    expect(fewGiversOf(period, null)).toBe('individuals');
    expect(fewGiversOf({ ...period, typeBreakdown: null }, null)).toBe('none');
  });
});

describe('withoutFewGivers', () => {
  it('nulls only what the period has', () => {
    expect(withoutFewGivers(PERIOD, 'itemised')).toEqual({
      ...PERIOD,
      individualItemisedCents: null,
    });
    expect(
      withoutFewGivers({ ...PERIOD, homeStateCents: 7, placeMinDonors: 5 }, 'itemised'),
    ).toEqual({
      ...PERIOD,
      individualItemisedCents: null,
      homeStateCents: null,
      placeMinDonors: null,
    });
    expect(withoutFewGivers({ ...PERIOD, giftCount: 7 }, 'individuals')).toEqual({
      ...PERIOD,
      individualItemisedCents: null,
      individualUnitemisedCents: null,
      giftCount: null,
    });
    // The committees' sums stay: the total less the listed committees gives the same.
    expect(withoutFewGivers(PERIOD, 'individuals_and_own')).toEqual({
      ...PERIOD,
      individualItemisedCents: null,
      individualUnitemisedCents: null,
      candidateContributionsCents: null,
      candidateLoansCents: null,
    });
  });
});
