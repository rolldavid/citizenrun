import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { cycleOf, inCycle } from './cycles.ts';
import type { KeyCycleLike } from './cycles.ts';
import { fixtureDerivedCycle } from './testing/derived-cycle.ts';
import type { OfficeRef } from './types.ts';

const OFFICE: OfficeRef = {
  state: 'ZZ',
  templateKey: 'fixture-council-district-1',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  countyGeoid: null,
  partisan: false,
  schedule: 'zz_general',
  trackSet: 'zz_nonpartisan',
  staggerGroup: null,
  termYears: 4,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};

const CITED: KeyCycleLike = {
  first: 2026,
  every: 4,
  citation: {
    citation: 'Fixture Charter § 1',
    sourceUrl: 'https://charter.example.org/section-1',
    quote: 'Members shall be elected in 2026 and every four years thereafter.',
    validFrom: '2020-01-01',
    validTo: null,
  },
};

const DERIVED = fixtureDerivedCycle(2024, 4);

describe('cycleOf', () => {
  it('a cited cycle wins over a derived one', async () => {
    await eachZone(() => {
      expect(cycleOf({ ...OFFICE, derivedCycle: DERIVED }, CITED)).toBe(CITED);
      expect(cycleOf(OFFICE, CITED)).toBe(CITED);
    });
  });

  it('a derived cycle is used when none is cited', async () => {
    await eachZone(() => {
      expect(cycleOf({ ...OFFICE, derivedCycle: DERIVED }, undefined)).toBe(DERIVED);
    });
  });

  it('no cited and no derived cycle is none', async () => {
    await eachZone(() => {
      expect(cycleOf(OFFICE, undefined)).toBeUndefined();
    });
  });
});

describe('inCycle', () => {
  it('holds at first and at first + every, and not between', async () => {
    await eachZone(() => {
      expect(inCycle(DERIVED, 2024)).toBe(true);
      expect(inCycle(DERIVED, 2028)).toBe(true);
      expect(inCycle(DERIVED, 2026)).toBe(false);
      expect(inCycle(DERIVED, 2025)).toBe(false);
    });
  });

  it('holds before first on the same spacing', async () => {
    await eachZone(() => {
      expect(inCycle(DERIVED, 2020)).toBe(true);
      expect(inCycle(DERIVED, 2018)).toBe(false);
    });
  });

  it('a spacing below one year or not a whole number has no year', async () => {
    await eachZone(() => {
      expect(inCycle(fixtureDerivedCycle(2024, 0), 2024)).toBe(false);
      expect(inCycle(fixtureDerivedCycle(2024, -4), 2028)).toBe(false);
      expect(inCycle(fixtureDerivedCycle(2024, 2.5), 2029)).toBe(false);
    });
  });
});
