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
