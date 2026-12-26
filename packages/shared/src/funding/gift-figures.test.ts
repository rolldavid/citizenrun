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

  it('stands beside a total to the end of the same report, however little lies between', () => {
    // The last gift came in July and the report ends in September.
    const report = { ...STORED, giftThrough: '2026-07-02', through: '2026-09-30' };
    for (const individualItemisedCents of [100_004, 150_003, 90_000_000]) {
      expect(giftFigures({ ...report, individualItemisedCents })?.donorCount).toBe(5);
    }
  });

  it("gives nothing where an older file of the gifts would leave a few people's", () => {
    const older = { ...STORED, giftCents: 5_100_003, through: '2026-10-01' };
    expect(
      giftFigures({ ...older, through: '2026-09-30', individualItemisedCents: 5_100_004 }),
    ).not.toBeNull();
    // Four people may give 350,000 for each of the two elections.
    for (const between of [1, 40_701, 2_800_000, -40_701]) {
      expect(
        giftFigures({ ...older, individualItemisedCents: 5_100_003 + between }),
        String(between),
      ).toBeNull();
    }
    expect(giftFigures({ ...older, individualItemisedCents: 7_900_004 })).not.toBeNull();
    // The same sum, or no total or no day beside them: nothing is parted.
    expect(giftFigures({ ...older, individualItemisedCents: 5_100_003 })).not.toBeNull();
    expect(giftFigures({ ...older, individualItemisedCents: null })).not.toBeNull();
    expect(giftFigures({ ...older, individualItemisedCents: 1, through: null })).not.toBeNull();
    // Without the number of elections the federal test cannot be made.
    expect(
      giftFigures({ ...older, individualItemisedCents: 90_000_000, electionsInCycle: null }),
    ).toBeNull();
  });

  it("a state's period has half a year and an amount of its own", () => {
    const state = {
      ...STORED,
      scope: 'WA',
      cycle: 2027,
      electionsInCycle: null,
      giftThrough: '2027-06-30',
    };
    const at = (through: string, between: number) =>
      giftFigures({ ...state, through, individualItemisedCents: 100_003 + between });
    expect(at('2027-12-31', 1)).not.toBeNull();
    expect(at('2028-01-01', 1)).toBeNull();
    expect(at('2028-01-01', 2_800_000)).toBeNull();
    expect(at('2028-01-01', 2_800_001)).not.toBeNull();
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
