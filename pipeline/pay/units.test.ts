import { describe, expect, it } from 'vitest';
import type { ParsedListingRow } from '../sources/census-gus.ts';
import {
  buildUnitIndex,
  matchUnit,
  normalizePosition,
  normalizeUnitName,
  unitByPid6,
} from './units.ts';

/** A listing row of the fixture state ZZ (FIPS 99). */
function listed(
  pid6: string,
  tab: ParsedListingRow['tab'],
  name: string,
  fields: Partial<ParsedListingRow> = {},
): ParsedListingRow {
  return {
    tab,
    pid6,
    unit_name: name,
    unit_type: null,
    title: null,
    city: null,
    state: 'ZZ',
    zip: null,
    web_address: null,
    political_code_description: null,
    population: null,
    population_source_year: null,
    fips_state: '99',
    fips_county: '001',
    fips_place: null,
    county_area_name: null,
    active: true,
    function_name: null,
    school_enrollment: null,
    enrollment_year: null,
    school_level_description: null,
    parent_pid6: null,
    parent_unit_name: null,
    ...fields,
  };
}

const LISTING: readonly ParsedListingRow[] = [
  listed('990001', 'General Purpose', 'FIXTURE COUNTY', { unit_type: '1 - COUNTY' }),
  listed('990002', 'General Purpose', 'OTHER FIXTURE COUNTY', {
    unit_type: '1 - COUNTY',
    fips_county: '003',
  }),
  listed('990010', 'General Purpose', 'SAN MATEO CITY', { unit_type: '2 - MUNICIPAL' }),
  listed('990011', 'General Purpose', 'SPRINGFIELD TOWNSHIP', { unit_type: '3 - TOWNSHIP' }),
  listed('990012', 'General Purpose', 'SPRINGFIELD TOWNSHIP', { unit_type: '3 - TOWNSHIP' }),
  listed('990013', 'General Purpose', 'MAPLE TOWN', { unit_type: '2 - MUNICIPAL' }),
  // A unit of another state is never indexed.
  listed('980001', 'General Purpose', 'SAN MATEO CITY', {
    unit_type: '2 - MUNICIPAL',
    state: 'YY',
    fips_state: '98',
  }),
];

describe('normalizeUnitName', () => {
  it('drops the kind words, case and punctuation of ruling R1', () => {
    expect(normalizeUnitName('City of San Mateo')).toBe(normalizeUnitName('SAN MATEO'));
    expect(normalizeUnitName('SAN MATEO CITY')).toBe('san mateo');
    expect(normalizeUnitName('The Town of Maple')).toBe('maple');
    expect(normalizeUnitName('St. Mary’s  Fire & Rescue District')).toBe(
      'st marys fire and rescue',
    );
    expect(normalizeUnitName('County of Fixture')).toBe(normalizeUnitName('FIXTURE COUNTY'));
  });

  it('keeps a name made only of kind words', () => {
    expect(normalizeUnitName('City')).toBe('city');
  });
});

describe('normalizePosition', () => {
  it('upper-cases, collapses spaces and drops trailing punctuation', () => {
    expect(normalizePosition('  Council   Member.  ')).toBe('COUNCIL MEMBER');
    expect(normalizePosition('Mayor;')).toBe('MAYOR');
  });
});

describe('matchUnit', () => {
  const index = buildUnitIndex(LISTING, 'ZZ');

  it('joins a name within its county and kind', () => {
    expect(
      matchUnit(index, { name: 'City of San Mateo', county: 'Fixture County', kind: 'city' }),
    ).toEqual({ key: 'census:990010' });
    expect(matchUnit(index, { name: 'Fixture', county: 'Fixture', kind: 'county' })).toEqual({
      key: 'census:990001',
    });
  });

  it('two Springfield townships in one county are ambiguous', () => {
    expect(
      matchUnit(index, {
        name: 'Springfield Township',
        county: 'Fixture County',
        kind: 'township',
      }),
    ).toBe('ambiguous');
  });

  it('a name in another county is unmatched', () => {
    expect(
      matchUnit(index, { name: 'San Mateo', county: 'Other Fixture County', kind: 'city' }),
    ).toBe('unmatched');
    expect(matchUnit(index, { name: 'San Mateo', county: 'No Such County', kind: 'city' })).toBe(
      'unmatched',
    );
  });

  it('a matching kind is required', () => {
    expect(matchUnit(index, { name: 'Maple', county: 'Fixture County', kind: 'township' })).toBe(
      'unmatched',
    );
    expect(matchUnit(index, { name: 'Maple', county: 'Fixture County', kind: 'city' })).toEqual({
      key: 'census:990013',
    });
  });

  it('indexes only the state’s units by PID6', () => {
    expect(unitByPid6(index, '990011')?.kind).toBe('township');
    expect(unitByPid6(index, '980001')).toBeNull();
  });
});
