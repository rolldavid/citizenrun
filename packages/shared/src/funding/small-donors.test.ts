import { describe, expect, it } from 'vitest';
import { line } from '../record/templates.ts';
import {
  federalSmallDonorCents,
  smallDonorFigures,
  smallDonorLine,
  type SmallDonorInput,
} from './small-donors.ts';

const FEDERAL: SmallDonorInput = {
  scope: 'federal',
  individualItemisedCents: 900_000,
  individualUnitemisedCents: 300_000,
  smallDonorCents: null,
  itemisationThresholdCents: 20_000,
};
const STATE: SmallDonorInput = {
  scope: 'ZZ',
  individualItemisedCents: 1_000_000,
  individualUnitemisedCents: null,
  smallDonorCents: 250_000,
  itemisationThresholdCents: 0,
};

describe('smallDonorFigures', () => {
  it('federal is the unitemised figure as reported, of all money from individuals', () => {
    expect(smallDonorFigures(FEDERAL)).toEqual({
      cents: 300_000,
      baseCents: 1_200_000,
      shareBp: 2_500,
    });
    expect(federalSmallDonorCents(FEDERAL)).toBe(300_000);
    expect(federalSmallDonorCents(STATE)).toBeNull();
  });

  it('a share that is neither nothing nor everything never says it is', () => {
    const shareOf = (small: number, itemised: number): number | null | undefined =>
      smallDonorFigures({
        ...FEDERAL,
        individualUnitemisedCents: small,
        individualItemisedCents: itemised,
      })?.shareBp;
    expect(shareOf(100_000, 3_000_000_000)).toBe(1);
    expect(shareOf(299_990_000, 10_000)).toBe(9_999);
    expect(shareOf(0, 300_000)).toBe(0);
    expect(shareOf(300_000, 0)).toBe(10_000);
  });

  it('a state is its own stored figure', () => {
    expect(smallDonorFigures(STATE)).toEqual({
      cents: 250_000,
      baseCents: 1_000_000,
      shareBp: 2_500,
    });
    // Nothing stands in for a figure the state row does not hold.
    expect(smallDonorFigures({ ...STATE, smallDonorCents: null })).toBeNull();
    expect(smallDonorFigures({ ...FEDERAL, individualUnitemisedCents: null })).toBeNull();
  });

  it('a state whose unitemised money is not in its individuals has no share', () => {
    for (const itemisationThresholdCents of [20_000, null]) {
      expect(smallDonorFigures({ ...STATE, itemisationThresholdCents })).toEqual({
        cents: 250_000,
        baseCents: null,
        shareBp: null,
      });
    }
    expect(
      smallDonorFigures({
        ...STATE,
        itemisationThresholdCents: 20_000,
        individualUnitemisedCents: 250_000,
      }),
    ).toMatchObject({ baseCents: 1_250_000, shareBp: 2_000 });
  });

  it('money that fewer than five people may have given is not shown, federal or state', () => {
    // Four donors at $200 each.
    for (const cents of [1, 20_000, 80_000]) {
      expect(smallDonorFigures({ ...FEDERAL, individualUnitemisedCents: cents })).toBeNull();
      expect(federalSmallDonorCents({ ...FEDERAL, individualUnitemisedCents: cents })).toBeNull();
      expect(smallDonorFigures({ ...STATE, smallDonorCents: cents })).toBeNull();
    }
    for (const cents of [0, 80_001]) {
      expect(smallDonorFigures({ ...FEDERAL, individualUnitemisedCents: cents })?.cents).toBe(
        cents,
      );
      expect(smallDonorFigures({ ...STATE, smallDonorCents: cents })?.cents).toBe(cents);
    }
  });

  it('no share is made of a base that is missing, empty or smaller than the part', () => {
    for (const individualItemisedCents of [null, 0, 249_999]) {
      expect(smallDonorFigures({ ...STATE, individualItemisedCents })).toMatchObject({
        baseCents: null,
        shareBp: null,
      });
    }
  });

  it('the line has its share only with the base', () => {
    expect(smallDonorLine({ cents: 100, baseCents: 400, shareBp: 2_500 })).toEqual(
      line('money.small_donors_share', {
        amountCents: 100,
        limitCents: 20_000,
        shareBp: 2_500,
        baseCents: 400,
      }),
    );
    expect(smallDonorLine({ cents: 100, baseCents: null, shareBp: null })).toEqual(
      line('money.small_donors', { amountCents: 100, limitCents: 20_000 }),
    );
  });
});
