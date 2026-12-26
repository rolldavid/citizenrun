import { describe, expect, it } from 'vitest';
import { line } from '../record/templates.ts';
import { giftFigures, giftsCoveredLine, type GiftFiguresInput } from './gift-figures.ts';

const STORED: GiftFiguresInput = {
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

  it("gives nothing where the total to another day would leave a few people's gifts", () => {
    const later = { ...STORED, through: '2026-09-30' };
    // Four people may give 350,000 for each of the two elections.
    for (const between of [1, 40_701, 2_800_000, -40_701]) {
      expect(
        giftFigures({
          ...later,
          individualItemisedCents: 5_100_003 + between,
          giftCents: 5_100_003,
        }),
      ).toBeNull();
    }
    expect(giftFigures({ ...later, individualItemisedCents: 2_900_003 })).toBeNull();
    expect(giftFigures({ ...later, individualItemisedCents: 2_900_004 })).not.toBeNull();
    // The same sum, the same day, or no total beside them: nothing is parted.
    expect(giftFigures(later)).not.toBeNull();
    expect(giftFigures({ ...STORED, individualItemisedCents: 150_000 })).not.toBeNull();
    expect(giftFigures({ ...later, individualItemisedCents: null })).not.toBeNull();
    // Without the law's limit the test cannot be made.
    expect(
      giftFigures({ ...later, individualItemisedCents: 90_000_000, electionsInCycle: null }),
    ).toBeNull();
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
