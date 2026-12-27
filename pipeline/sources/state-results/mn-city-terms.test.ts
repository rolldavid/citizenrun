import { describe, expect, it } from 'vitest';
import {
  deriveMnCouncilTermYears,
  deriveMnMayorTermYears,
  loadMnCityTerms,
  mnCityTermYearsForOffice,
} from './mn-city-terms.ts';

describe('Minnesota city term-length table and ballot rules', () => {
  it('loads data/mn-city-terms.csv with all verified mayors and city councils', () => {
    const rows = loadMnCityTerms();
    expect(rows).toHaveLength(1418);
    expect(rows.filter((r) => r.officeType === 'city-council')).toHaveLength(712);
    expect(rows.filter((r) => r.officeType === 'mayor' && r.termYears === 2)).toHaveLength(599);
    expect(rows.filter((r) => r.officeType === 'mayor' && r.termYears === 4)).toHaveLength(107);
  });

  it('derives 2-year vs 4-year mayor terms and council 4-year add-up rule', () => {
    expect(deriveMnMayorTermYears([2022, 2024, 2026])).toBe(2);
    expect(deriveMnMayorTermYears([2018, 2020, 2022, 2024, 2026])).toBe(2);
    expect(deriveMnMayorTermYears([2022, 2026])).toBe(4);
    expect(deriveMnMayorTermYears([2018, 2022, 2026])).toBe(4);
    expect(deriveMnMayorTermYears([2024, 2026])).toBeNull();

    // Council: 4-year term when seats(2024) + seats(2026) === bodySize; null when mismatch.
    expect(deriveMnCouncilTermYears(2, 2, 4)).toBe(4);
    expect(deriveMnCouncilTermYears(2, 3, 5)).toBe(4);
    expect(deriveMnCouncilTermYears(3, 4, 7)).toBe(4);
    expect(deriveMnCouncilTermYears(2, 2, 5)).toBeNull();
    expect(deriveMnCouncilTermYears(1, 2, 4)).toBeNull();
  });

  it('resolves Minnesota city term years by slug and TIGER place code without overwriting explicit terms', () => {
    // Ada mayor: 4-year term (2018 2022 2026).
    expect(
      mnCityTermYearsForOffice(
        { state: 'MN', slug: 'mn-ada-city-mayor', officeTypeId: 'mayor' },
        null,
      ),
    ).toBe(4);

    // Adrian mayor: 2-year term (2018 2020 2022 2024 2026).
    expect(
      mnCityTermYearsForOffice(
        { state: 'MN', slug: 'mn-adrian-city-mayor', officeTypeId: 'mayor' },
        null,
      ),
    ).toBe(2);

    // Lookup by TIGER place code (`00262` = Adrian) when slug differs.
    expect(
      mnCityTermYearsForOffice(
        {
          state: 'MN',
          slug: 'mn-adrian-custom-slug',
          districtKey: 'tiger:place:2700262',
          officeTypeId: 'city-council',
        },
        null,
      ),
    ).toBe(4);

    // Explicit charter/template term years are never overwritten.
    expect(
      mnCityTermYearsForOffice(
        { state: 'MN', slug: 'mn-adrian-city-mayor', officeTypeId: 'mayor' },
        3,
      ),
    ).toBe(3);

    // Non-MN offices are untouched.
    expect(
      mnCityTermYearsForOffice(
        { state: 'AL', slug: 'mn-adrian-city-mayor', officeTypeId: 'mayor' },
        null,
      ),
    ).toBeNull();
  });
});
