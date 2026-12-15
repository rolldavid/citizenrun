// The municipal offices the Alabama municipal family's fixtures run its part on, with every OfficeRef
// key the part reads, and the contests and cases each published notice gives them.
import type { ContestRef, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];
type Contest = RulesFixture['contests'][number];

function office(templateKey: string, officeTypeId: string, countyGeoid: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'city',
    schedule: 'al_muni_regular',
    trackSet: 'al_muni_nonpartisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid,
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

export const MUNICIPAL_OFFICES = {
  /** The mayor of a city or town (the fragment's `municipal-mayor`), in Russell County. */
  mayor: office('municipal-mayor', 'mayor', '01113'),
  /** The five aldermen of a town under 12,000 (`municipal-council`), in Jefferson County. */
  council: office('municipal-council', 'city-council', '01073'),
  /** A Phenix City council member by district (`phenix-city-council-district`). */
  phenixDistrict: office('phenix-city-council-district', 'city-council', '01113'),
} as const;

export type MunicipalOfficeName = keyof typeof MUNICIPAL_OFFICES;

function contest(date: string, kind: ContestRef['kind']): ContestRef {
  return { date, kind, party: null };
}

/** The year's regular municipal election and its runoff for each named office. */
export function municipalContests(
  year: number,
  dates: { readonly election: string; readonly runoff: string },
  names: readonly MunicipalOfficeName[],
  quote: string,
): readonly Contest[] {
  return names.map((name) => ({
    id: `al-${String(year)}-municipal-contests-${name}`,
    office: MUNICIPAL_OFFICES[name],
    year,
    expect: [contest(dates.election, 'general'), contest(dates.runoff, 'general_runoff')],
    quote,
  }));
}

/** The qualifying period of each named office's regular municipal election. */
export function qualifyingCases(
  year: number,
  dates: { readonly election: string; readonly opens: string; readonly closes: string },
  names: readonly MunicipalOfficeName[],
  quote: string,
): readonly Case[] {
  return names.map((name) => ({
    id: `al-${String(year)}-municipal-qualifying-${name}`,
    office: MUNICIPAL_OFFICES[name],
    contest: contest(dates.election, 'general'),
    expect: [{ track: 'nonpartisan', opensOn: dates.opens, closesOn: dates.closes }],
    quote,
  }));
}
