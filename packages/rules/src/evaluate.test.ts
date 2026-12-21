import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { evaluateFee, evaluateSignatures } from './evaluate.ts';
import type { OfficeRef } from './types.ts';

function office(payAnnualCents: number | null): OfficeRef {
  return {
    state: 'ZZ',
    templateKey: 'county-commission',
    officeTypeId: 'county-commission',
    jurisdictionKind: 'county',
    countyGeoid: null,
    partisan: null,
    schedule: 'zz_county_general',
    trackSet: 'zz_filing',
    staggerGroup: null,
    termYears: null,
    payAnnualCents,
    population: null,
    derivedCycle: null,
  };
}

describe('the evaluators', () => {
  it('fees', async () => {
    await eachZone(() => {
      expect(evaluateFee({ kind: 'fixed', cents: 5_000 }, office(null))).toBe(5_000);
      expect(evaluateFee({ kind: 'percent_of_annual_pay', percent: 1 }, office(5_294_100))).toBe(
        52_941,
      );
      expect(evaluateFee({ kind: 'percent_of_annual_pay', percent: 2.5 }, office(1_000_001))).toBe(
        25_000,
      );
      // Half a cent rounds away from zero: 1 percent of 50 cents is 0.5.
      expect(evaluateFee({ kind: 'percent_of_annual_pay', percent: 1 }, office(50))).toBe(1);
      expect(evaluateFee({ kind: 'percent_of_annual_pay', percent: 1 }, office(null))).toBeNull();
      expect(evaluateFee({ kind: 'none' }, office(5_294_100))).toBe(0);
    });
  });

  it('applies a statutory minimum only after resolving the salary-based fee', () => {
    const fee = { kind: 'percent_of_annual_pay', percent: 4, minimumCents: 10_000 } as const;
    expect(evaluateFee(fee, office(0))).toBe(10_000);
    expect(evaluateFee(fee, office(200_000))).toBe(10_000);
    expect(evaluateFee(fee, office(250_000))).toBe(10_000);
    expect(evaluateFee(fee, office(9_000_000))).toBe(360_000);
    for (const pay of [null, -1, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER]) {
      expect(evaluateFee(fee, office(pay))).toBeNull();
    }
    for (const minimumCents of [-1, 500.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(evaluateFee({ ...fee, minimumCents }, office(500_000))).toBeNull();
    }
    expect(evaluateFee({ ...fee, percent: 0 }, office(500_000))).toBeNull();
    expect(evaluateFee({ ...fee, percent: Number.NaN }, office(500_000))).toBeNull();
  });

  it('signatures', async () => {
    await eachZone(() => {
      const inputs = { office: office(null) };
      expect(evaluateSignatures({ kind: 'fixed', count: 100 }, inputs)).toBe(100);
      expect(evaluateSignatures({ kind: 'range', min: 200, max: 400 }, inputs)).toBe(200);
      expect(evaluateSignatures({ kind: 'percent_of_registered', percent: 2 }, inputs)).toBeNull();
      expect(
        evaluateSignatures(
          { kind: 'percent_of_votes', percent: 5, base: 'last_same_office' },
          inputs,
        ),
      ).toBeNull();
      expect(
        evaluateSignatures({ kind: 'percent_of_votes', percent: 5, base: 'last_governor' }, inputs),
      ).toBeNull();
      expect(evaluateSignatures({ kind: 'none' }, inputs)).toBe(0);
    });
  });
});
