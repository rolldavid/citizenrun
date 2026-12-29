import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  cycleFromRegularYears,
  cycleOf,
  earliestCycleYear,
  inCycle,
  nextCycleYear,
} from './cycles.ts';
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

describe('cycleFromRegularYears and earliestCycleYear', () => {
  it('derives 2-, 3-, and 4-year cycles from two or more regular years and projects next years', () => {
    const twoYear = cycleFromRegularYears({ years: [2025, 2023, 2023], citation: CITED.citation });
    expect(twoYear).toEqual({ first: 2023, every: 2, citation: CITED.citation });
    expect(twoYear && nextCycleYear(twoYear, 2027)).toBe(2027);

    const threeYear = cycleFromRegularYears({ years: [2022, 2025], citation: CITED.citation });
    expect(threeYear).toEqual({ first: 2022, every: 3, citation: CITED.citation });
    expect(threeYear && nextCycleYear(threeYear, 2027)).toBe(2028);

    const fourYear = cycleFromRegularYears({ years: [2022, 2026], citation: CITED.citation });
    expect(fourYear).toEqual({ first: 2022, every: 4, citation: CITED.citation });
    expect(fourYear && nextCycleYear(fourYear, 2027)).toBe(2030);

    if (twoYear === null || threeYear === null || fourYear === null) {
      throw new Error('expected derived cycles');
    }
    // An unsized board takes the earliest upcoming seat year across its dated seats.
    expect(earliestCycleYear([threeYear, fourYear, twoYear], 2027)).toBe(2027);
    expect(earliestCycleYear([threeYear, fourYear], 2027)).toBe(2028);
    expect(earliestCycleYear([], 2027)).toBeNull();
  });

  it('rejects single-window seats, 1-year gaps (unmarked unexpired seats), and conflicting gaps', () => {
    expect(cycleFromRegularYears({ years: [2025], citation: CITED.citation })).toBeNull();
    expect(cycleFromRegularYears({ years: [2024, 2025], citation: CITED.citation })).toBeNull();
    expect(
      cycleFromRegularYears({ years: [2022, 2024, 2025], citation: CITED.citation }),
    ).toBeNull();
    expect(
      cycleFromRegularYears({ years: [2022, 2024, 2027], citation: CITED.citation }),
    ).toBeNull();
    expect(cycleFromRegularYears({ years: [2020, 2026], citation: CITED.citation })).toBeNull();
  });
});
