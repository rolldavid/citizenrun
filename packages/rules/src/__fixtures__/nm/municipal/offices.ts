// The offices the municipal family's fixtures run its part on, with every OfficeRef key the part
// reads (data/templates/nm/municipal.yaml): the governing body of a municipality that elects its
// officers at the regular local election and of one that elects them at the municipal officer
// election, and a mayor of each.
import type { ContestRef, FixtureTrackExpect, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];
type Contest = RulesFixture['contests'][number];

export const MUNICIPAL_OFFICES = {
  'governing-body-local': {
    templateKey: 'governing-body-local',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    schedule: 'nm_muni_local',
    trackSet: 'nm_muni_local_filing',
    termYears: null,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  },
  'mayor-local-2025-1': {
    templateKey: 'mayor-local-2025-1',
    officeTypeId: 'mayor',
    jurisdictionKind: 'city',
    schedule: 'nm_muni_local_2025',
    trackSet: 'nm_muni_local_filing',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  },
  'governing-body-officer': {
    templateKey: 'governing-body-officer',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    schedule: 'nm_muni_officer',
    trackSet: 'nm_muni_officer_filing',
    termYears: null,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  },
  'mayor-officer-2026-1': {
    templateKey: 'mayor-officer-2026-1',
    officeTypeId: 'mayor',
    jurisdictionKind: 'city',
    schedule: 'nm_muni_officer_2026',
    trackSet: 'nm_muni_officer_filing',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  },
} as const satisfies Record<string, FixtureOffice>;

export type MunicipalOffice = keyof typeof MUNICIPAL_OFFICES;

/** One case per named office for a contest, with the same expectation and quote. */
export function municipalCases(
  prefix: string,
  offices: readonly MunicipalOffice[],
  contest: ContestRef,
  expect: FixtureTrackExpect,
  quote: string,
): Case[] {
  return offices.map((name) => ({
    id: `${prefix}-${name}`,
    office: MUNICIPAL_OFFICES[name],
    contest,
    expect: [expect],
    quote,
  }));
}

/** One contest expectation per named office for a year, with the same date and quote. */
export function municipalContests(
  prefix: string,
  offices: readonly MunicipalOffice[],
  year: number,
  expect: readonly ContestRef[],
  quote: string,
): Contest[] {
  return offices.map((name) => ({
    id: `${prefix}-${name}`,
    office: MUNICIPAL_OFFICES[name],
    year,
    expect,
    quote,
  }));
}
