import { describe, expect, it } from 'vitest';
import {
  PAY_FACTOR_MIN,
  PAY_FACTOR_UNKNOWN,
  PAY_REF_DOLLARS,
  payFactor,
  paySort,
  type PaySort,
} from './pay-rank.ts';

function annual(dollars: number): PaySort {
  return paySort(dollars * 100, 'salary', null);
}

describe('pay rank constants', () => {
  it('are the values of D-943', () => {
    expect(PAY_FACTOR_MIN).toBe(0.5);
    expect(PAY_FACTOR_UNKNOWN).toBe(0.6);
    expect(PAY_REF_DOLLARS).toBe(200_000);
  });
});

describe('paySort', () => {
  it('an unpaid seat is 0 a year, whatever else is stored', () => {
    expect(paySort(null, 'none', null)).toEqual({ cents: 0, basis: 'annual' });
    expect(paySort(5_000, 'none', 900_000)).toEqual({ cents: 0, basis: 'annual' });
  });

  it('annual pay comes first', () => {
    expect(paySort(5_294_100, 'salary', 9_000_000)).toEqual({ cents: 5_294_100, basis: 'annual' });
  });

  it('the statutory maximum is marked up_to', () => {
    expect(paySort(null, 'per_meeting', 180_000)).toEqual({ cents: 180_000, basis: 'up_to' });
    expect(paySort(null, null, 180_000)).toEqual({ cents: 180_000, basis: 'up_to' });
  });

  it('nothing known is null', () => {
    expect(paySort(null, null, null)).toEqual({ cents: null, basis: null });
    expect(paySort(null, 'per_meeting', null)).toEqual({ cents: null, basis: null });
  });
});

describe('payFactor, the table of L-pay-rank', () => {
  it('none, or $0 a year: 0.5', () => {
    expect(payFactor(paySort(null, 'none', null))).toBe(0.5);
    expect(payFactor(annual(0))).toBe(0.5);
  });

  it('$600: 0.7621069241225459', () => {
    expect(payFactor(annual(600))).toBeCloseTo(0.7621069241225459, 12);
  });

  it('up to $1,800 a year: 0.8070641348872903', () => {
    const pay = paySort(null, 'per_meeting', 180_000);
    expect(pay.basis).toBe('up_to');
    expect(payFactor(pay)).toBeCloseTo(0.8070641348872903, 12);
  });

  it('$7,200: 0.8638341260065028', () => {
    expect(payFactor(annual(7_200))).toBeCloseTo(0.8638341260065028, 12);
  });

  it('$13,951: 0.8909273078257571', () => {
    expect(payFactor(annual(13_951))).toBeCloseTo(0.8909273078257571, 12);
  });

  it('$52,941: 0.9455547707284595', () => {
    expect(payFactor(annual(52_941))).toBeCloseTo(0.9455547707284595, 12);
  });

  it('$174,000: 0.9942954106857487', () => {
    expect(payFactor(annual(174_000))).toBeCloseTo(0.9942954106857487, 12);
  });

  it('$200,000 or $250,000: 1.0', () => {
    expect(payFactor(annual(200_000))).toBe(1);
    expect(payFactor(annual(250_000))).toBe(1);
  });

  it('not known (or per meeting only): 0.6', () => {
    expect(payFactor(paySort(null, null, null))).toBe(0.6);
    expect(payFactor(paySort(null, 'per_meeting', null))).toBe(0.6);
  });

  it('an unknown pay sits a little above a known unpaid seat', () => {
    expect(payFactor({ cents: null, basis: null })).toBeGreaterThan(payFactor(annual(0)));
  });

  it('negative pay is refused', () => {
    expect(() => payFactor({ cents: -1, basis: 'annual' })).toThrow(RangeError);
  });
});
