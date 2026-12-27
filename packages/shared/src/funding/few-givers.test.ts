import { describe, expect, it } from 'vitest';
import { fewGiversOf, namedGiftsSumShown, passedOnShown, withoutFewGivers } from './few-givers.ts';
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

describe('passedOnShown', () => {
  /** Four people may give 350,000 for each of the two elections. */
  const FEW = 2_800_000;
  const NO_GIFTS = {
    giftDonorCount: null,
    giftCount: null,
    giftCents: null,
    giftMedianCents: null,
    giftThrough: null,
    itemisationThresholdCents: null,
    through: '2026-06-30',
  };
  const at = (
    itemised: number | null,
    platformCents: number,
    earmarkedCents: number,
    more: { listedCents?: number; giversWithheld?: boolean; few?: 'itemised' | 'individuals' } = {},
  ) =>
    passedOnShown(
      {
        ...PERIOD,
        ...NO_GIFTS,
        electionsInCycle: 2,
        totalReceiptsCents: null,
        individualItemisedCents: itemised,
      },
      more.few ?? 'none',
      {
        platformCents,
        earmarkedCents,
        listedCents: more.listedCents ?? null,
        giversWithheld: more.giversWithheld ?? false,
      },
    );
  const BOTH = { platforms: true, earmarked: true };

  it('with an unknown number of elections a large difference still shows, a small one does not', () => {
    const period = {
      ...PERIOD,
      ...NO_GIFTS,
      electionsInCycle: null,
      totalReceiptsCents: null,
      individualItemisedCents: 150_000_000,
    };
    for (const cycle of [2026, 2028]) {
      const shown = (platformCents: number, earmarkedCents: number) =>
        passedOnShown({ ...period, cycle }, 'none', {
          platformCents,
          earmarkedCents,
          listedCents: null,
          giversWithheld: false,
        });
      expect(shown(100_000_000, 5_000_000), String(cycle)).toEqual(BOTH);
      expect(shown(100_000_000, 45_000_000), String(cycle)).toEqual({
        platforms: false,
        earmarked: true,
      });
      // The sum of the named gifts stands by the same test.
      const named = (baseCents: number) =>
        namedGiftsSumShown({ ...period, cycle }, { baseCents, secondSourceCents: null });
      expect(named(105_000_000), String(cycle)).toBe(true);
      expect(named(145_000_000), String(cycle)).toBe(false);
    }
  });

  it('gives both where more than a few people gave directly', () => {
    expect(at(50_000_000 + FEW + 1, 40_000_000, 10_000_000)).toEqual(BOTH);
  });

  it('leaves the platforms out where the two leave what a few people gave', () => {
    for (const direct of [1, 70_000, FEW, -70_000]) {
      expect(at(50_000_000 + direct, 40_000_000, 10_000_000)).toEqual({
        platforms: false,
        earmarked: true,
      });
      expect(at(40_000_000 + direct, 40_000_000, 0).platforms).toBe(false);
    }
  });

  it("leaves the committees' amounts out where they alone leave it", () => {
    expect(at(10_070_000, 0, 10_000_000)).toEqual({ platforms: false, earmarked: false });
  });

  it('leaves nothing out where nothing lies between, or no sum stands beside them', () => {
    expect(at(50_000_000, 40_000_000, 10_000_000)).toEqual(BOTH);
    expect(at(null, 40_000_000, 10_000_000)).toEqual(BOTH);
  });

  it('reads the itemized gifts and the small-donor money together too', () => {
    const period = {
      ...PERIOD,
      ...NO_GIFTS,
      electionsInCycle: 2,
      totalReceiptsCents: null,
      individualItemisedCents: 10_000_000,
    };
    const shown = (individualUnitemisedCents: number, platformCents: number, earmarkedCents = 0) =>
      passedOnShown({ ...period, individualUnitemisedCents }, 'none', {
        platformCents,
        earmarkedCents,
        listedCents: null,
        giversWithheld: false,
      });
    // $100,000 and $60,000, less $155,000 passed on, leave $5,000.
    expect(shown(6_000_000, 15_500_000).platforms).toBe(false);
    expect(shown(6_000_000, 0, 15_500_000).earmarked).toBe(false);
    expect(shown(9_000_000, 15_500_000)).toEqual(BOTH);
  });

  it('reads the sum of the listed gifts too', () => {
    expect(at(90_000_000, 40_000_000, 0, { listedCents: 40_070_000 }).platforms).toBe(false);
  });

  it('leaves both out where the named gifts are of a few people themselves', () => {
    expect(at(null, 40_000_000, 10_000_000, { few: 'itemised', giversWithheld: true })).toEqual({
      platforms: false,
      earmarked: false,
    });
  });
});
