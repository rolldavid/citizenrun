import { describe, expect, it } from 'vitest';
import { line } from '../record/templates.ts';
import { giftFigures, giftsCoveredLine, type GiftFiguresInput } from './gift-figures.ts';

const STORED: GiftFiguresInput = {
  scope: 'federal',
  giftDonorCount: 5,
  giftCount: 6,
  giftCents: 100_003,
  giftMedianCents: 15_000,
  giftThrough: '2026-06-30',
  itemisationThresholdCents: 20_000,
  individualItemisedCents: 100_003,
  through: '2026-06-30',
  cycle: 2026,
  electionsInCycle: 2,
};

describe('giftFigures', () => {
  it('gives the average of the gifts, rounded once', () => {
    expect(giftFigures(STORED)).toEqual({
      donorCount: 5,
      giftCount: 6,
      averageCents: 16_667,
      medianCents: 15_000,
      through: '2026-06-30',
      thresholdCents: 20_000,
    });
  });

  it('stands beside a total that ends in the same quarter, at most 14 days after the last gift, however little lies between', () => {
    for (const giftThrough of ['2026-09-16', '2026-09-30']) {
      const report = { ...STORED, giftThrough, through: '2026-09-30' };
      for (const individualItemisedCents of [100_004, 150_003, 90_000_000]) {
        expect(giftFigures({ ...report, individualItemisedCents })?.donorCount).toBe(5);
      }
    }
  });

  it('gives nothing where the last gift is after the end or longer before it and few people may lie between', () => {
    const at = (giftThrough: string, through: string, between: number) =>
      giftFigures({
        ...STORED,
        giftCents: 5_100_003,
        giftThrough,
        through,
        individualItemisedCents: 5_100_003 + between,
      });
    // Fifteen days or more before the end, over a primary's report, and after the end by a day or more.
    for (const [giftThrough, through] of [
      ['2026-06-15', '2026-06-30'],
      ['2026-05-13', '2026-06-30'],
      ['2026-07-01', '2026-06-30'],
      ['2026-03-31', '2026-06-30'],
      ['2026-06-30', '2026-09-30'],
      ['2026-06-30', '2026-03-31'],
      ['2025-06-30', '2026-06-30'],
      // At most 14 days before the end, with the end of a quarter between.
      ['2026-09-30', '2026-10-14'],
      ['2026-06-30', '2026-07-01'],
    ] as const) {
      // Four people may give 350,000 for each of the two elections.
      for (const between of [1, 40_701, 2_800_000, -40_701]) {
        expect(at(giftThrough, through, between), `${giftThrough} ${String(between)}`).toBeNull();
      }
      expect(at(giftThrough, through, 2_800_001)).not.toBeNull();
      // The same sum: nothing is parted.
      expect(at(giftThrough, through, 0)).not.toBeNull();
    }
    const later = { ...STORED, through: '2026-09-30' };
    expect(giftFigures({ ...later, individualItemisedCents: null })).not.toBeNull();
    expect(giftFigures({ ...later, individualItemisedCents: 1, through: null })).not.toBeNull();
    // An unknown number of elections counts as four: 4 x 350,000 x 4.
    const unknown = { ...later, electionsInCycle: null };
    expect(giftFigures({ ...unknown, individualItemisedCents: 5_700_003 })).toBeNull();
    expect(giftFigures({ ...unknown, individualItemisedCents: 5_700_004 })).not.toBeNull();
  });

  it('the reports of the fourth quarter of an election year lie further apart than that', () => {
    const at = (giftThrough: string, through: string) =>
      giftFigures({ ...STORED, giftThrough, through, individualItemisedCents: 100_004 });
    for (const through of ['2026-11-23', '2026-12-31']) {
      expect(at('2026-10-14', through), through).toBeNull();
    }
    expect(at('2026-11-23', '2026-12-31')).toBeNull();
    expect(at('2026-11-12', '2026-11-23')).not.toBeNull();
  });

  it('a state has the same days and an amount of its own', () => {
    const state = { ...STORED, scope: 'WA', cycle: 2027, electionsInCycle: null };
    const at = (giftThrough: string, through: string, between: number) =>
      giftFigures({ ...state, giftThrough, through, individualItemisedCents: 100_003 + between });
    expect(at('2027-12-17', '2027-12-31', 1)).not.toBeNull();
    expect(at('2027-12-16', '2027-12-31', 1)).toBeNull();
    expect(at('2027-06-30', '2027-12-31', 2_800_000)).toBeNull();
    expect(at('2027-06-30', '2027-12-31', 2_800_001)).not.toBeNull();
    expect(at('2027-07-01', '2027-06-30', 1)).toBeNull();
    expect(at('2027-06-30', '2027-07-01', 1)).toBeNull();
  });

  it('five gifts from fewer than five donors give nothing', () => {
    for (const giftDonorCount of [0, 1, 2, 3, 4]) {
      expect(giftFigures({ ...STORED, giftDonorCount, giftCount: 5 })).toBeNull();
    }
  });

  it('a missing figure, or figures that cannot be of one set of gifts, give nothing', () => {
    for (const over of [
      { giftDonorCount: null },
      { giftCount: null },
      { giftCents: null },
      { giftMedianCents: null },
      { giftThrough: null },
      { giftCount: 4 },
      { giftCents: -1 },
    ]) {
      expect(giftFigures({ ...STORED, ...over })).toBeNull();
    }
  });

  it('an unknown threshold leaves the figures and names plain itemised gifts', () => {
    expect(giftFigures({ ...STORED, itemisationThresholdCents: null })?.thresholdCents).toBeNull();
    expect(giftsCoveredLine(null)).toEqual(line('money.gifts_covered_itemised', {}));
    expect(giftsCoveredLine(0)).toEqual(line('money.gifts_covered_all', {}));
    expect(giftsCoveredLine(20_000)).toEqual(
      line('money.gifts_covered_over', { thresholdCents: 20_000 }),
    );
  });
});
