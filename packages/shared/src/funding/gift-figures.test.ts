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

  it('stands beside a total to the end of the same period, however little lies between', () => {
    // The last gift came in July and the report ends in September.
    const report = { ...STORED, giftThrough: '2026-07-01', through: '2026-09-30' };
    for (const individualItemisedCents of [100_004, 150_003, 90_000_000]) {
      expect(giftFigures({ ...report, individualItemisedCents })?.donorCount).toBe(5);
    }
  });

  it('gives nothing where the last gift is of another period and few people may lie between', () => {
    const at = (giftThrough: string, through: string, between: number) =>
      giftFigures({
        ...STORED,
        giftCents: 5_100_003,
        giftThrough,
        through,
        individualItemisedCents: 5_100_003 + between,
      });
    // Totals of a later quarter, one day later or 91, and gifts of a later quarter or year.
    for (const [giftThrough, through] of [
      ['2026-06-30', '2026-07-01'],
      ['2026-03-31', '2026-06-30'],
      ['2026-06-30', '2026-09-30'],
      ['2026-06-30', '2026-03-31'],
      ['2025-06-30', '2026-06-30'],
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

  it('the fourth quarter of an election year is three reports', () => {
    const at = (giftThrough: string, through: string) =>
      giftFigures({ ...STORED, giftThrough, through, individualItemisedCents: 100_004 });
    // The election is on 3 November 2026: reports end on 14 October, 23 November and 31 December.
    for (const [giftThrough, through] of [
      ['2026-10-14', '2026-11-23'],
      ['2026-10-14', '2026-10-15'],
      ['2026-11-23', '2026-11-24'],
      ['2026-10-02', '2026-12-31'],
      ['2026-11-23', '2026-10-14'],
      // 8 November 2022: reports to 19 October and 28 November.
      ['2022-10-19', '2022-10-20'],
      ['2022-11-28', '2022-11-29'],
    ] as const) {
      expect(at(giftThrough, through), `${giftThrough} ${through}`).toBeNull();
    }
    for (const [giftThrough, through] of [
      ['2026-10-01', '2026-10-14'],
      ['2026-10-15', '2026-11-23'],
      ['2026-11-24', '2026-12-31'],
      ['2022-10-20', '2022-11-28'],
      // No general election in an odd year: one report.
      ['2025-10-14', '2025-12-31'],
    ] as const) {
      expect(at(giftThrough, through), `${giftThrough} ${through}`).not.toBeNull();
    }
  });

  it("a state's period is half a year and has an amount of its own", () => {
    const state = { ...STORED, scope: 'WA', cycle: 2027, electionsInCycle: null };
    const at = (giftThrough: string, through: string, between: number) =>
      giftFigures({ ...state, giftThrough, through, individualItemisedCents: 100_003 + between });
    expect(at('2027-07-01', '2027-12-31', 1)).not.toBeNull();
    expect(at('2027-06-30', '2027-07-01', 1)).toBeNull();
    expect(at('2027-06-30', '2027-12-31', 2_800_000)).toBeNull();
    expect(at('2027-06-30', '2027-12-31', 2_800_001)).not.toBeNull();
    expect(at('2027-07-01', '2027-06-30', 1)).toBeNull();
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
