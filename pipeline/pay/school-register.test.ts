import { describe, expect, it } from 'vitest';
import type { CcdLea, F33Row } from '../sources/nces-edge.ts';
import { joinSchoolAgencies } from '../sources/school-agencies.ts';
import { schoolRegisterMatch as matchRegister } from './school-register.ts';
import type { UnitIndex } from './units.ts';

function schoolRegisterMatch(units: UnitIndex, ...files: Parameters<typeof joinSchoolAgencies>) {
  return matchRegister(units, joinSchoolAgencies(...files));
}

const lea: CcdLea = {
  leaid: '0699901',
  fips: '06',
  name: 'Fixture Regional Unified',
  website: null,
  status: 1,
  leaType: 1,
  charter: false,
  gradeLow: null,
  gradeHigh: null,
};
const row: F33Row = {
  pid6: '900006',
  leaid: lea.leaid,
  fips: '06',
  year: 2023,
  enrollment: null,
  gradeLow: null,
  gradeHigh: null,
};
const office = {
  kind: 'school_district',
  name: 'Fixture Regional Unified',
  county: 'Fixture',
} as const;
const key = 'census:900006';
const unit = {
  kind: 'school_district',
  key,
  name: 'Fixture Reg Unif Sch Dist',
  fipsCounty: '901',
} as const;
const index: UnitIndex = {
  state: 'CA',
  byPid6: new Map([[row.pid6, unit]]),
  byName: new Map([['school_district|901|fixture reg unif sch dist', [key]]]),
  counties: new Map([
    ['fixture', ['901']],
    ['elsewhere', ['903']],
  ]),
};
const f33 = { rows: new Map([[row.pid6, row]]), ambiguous: [] };
const finance = new Map([[row.pid6, lea.leaid]]);
const directory = new Map([[lea.leaid, lea]]);
const nameKey = 'school_district|901|fixture regional unified';

describe('official school district names for pay registers', () => {
  it('only accepts the full name within the named county, state, type and covered years', () => {
    const match = schoolRegisterMatch(index, f33, finance, directory);
    for (const year of [2024, 2025]) expect(match(office, year)).toEqual({ key, leaid: lea.leaid });
    expect(match({ ...office, name: unit.name }, 2025)).toEqual({ key });
    for (const year of [2023, 2026]) expect(match(office, year)).toBe('unmatched');
    for (const fields of [
      { name: 'Fixture Regional' },
      { name: 'Fixture Regional Unified School District' },
      { county: 'Elsewhere' },
      { county: '' },
      { kind: 'city' },
    ] as const)
      expect(match({ ...office, ...fields }, 2025)).toBe('unmatched');
    expect(
      schoolRegisterMatch({ ...index, state: 'OR' }, f33, finance, directory)(office, 2025),
    ).toBe('unmatched');
  });
  it('refuses conflicting names, two namesakes and ambiguous original joins', () => {
    for (const matches of [['census:900007'], [key, 'census:900007']])
      expect(
        schoolRegisterMatch(
          { ...index, byName: new Map([[nameKey, matches]]) },
          f33,
          finance,
          directory,
        )(office, 2025),
      ).toBe('ambiguous');
    const duplicate = new Map(directory).set('0699902', { ...lea, leaid: '0699902' });
    expect(schoolRegisterMatch(index, f33, finance, duplicate)(office, 2025)).toBe('ambiguous');
    const counties = new Map(index.counties).set('fixture', ['901', '903']);
    expect(schoolRegisterMatch({ ...index, counties }, f33, finance, directory)(office, 2025)).toBe(
      'ambiguous',
    );
  });
  it('requires both finance sources to identify the same single agency, without reusing an ID', () => {
    for (const crosswalk of [
      new Map(),
      new Map([[row.pid6, '0699902']]),
      new Map(finance).set('900007', lea.leaid),
    ])
      expect(schoolRegisterMatch(index, f33, crosswalk, directory)(office, 2025)).toBe('unmatched');
    for (const rows of [
      new Map(),
      new Map([[row.pid6, { ...row, year: 2022 }]]),
      new Map(f33.rows).set('900007', { ...row, pid6: '900007' }),
    ])
      expect(
        schoolRegisterMatch(index, { rows, ambiguous: [] }, finance, directory)(office, 2025),
      ).toBe('unmatched');
  });
  it('withholds charter, inactive, out-of-state and nonregular agencies', () => {
    for (const change of [
      { charter: true },
      { charter: null },
      { status: 2 },
      { status: 5 },
      { leaType: 7 },
      { fips: '42' },
    ])
      expect(
        schoolRegisterMatch(
          index,
          f33,
          finance,
          new Map([[lea.leaid, { ...lea, ...change }]]),
        )(office, 2025),
      ).toBe('unmatched');
  });
});
