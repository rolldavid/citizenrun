// The municipal offices the Georgia municipal family's fixtures run its part on, with every OfficeRef
// key the part reads, and the contests and cases each published calendar gives them.
import type { ContestRef, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];
type Contest = RulesFixture['contests'][number];

function office(templateKey: string, officeTypeId: string, countyGeoid: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'city',
    schedule: 'ga_muni_general',
    trackSet: 'ga_muni_nonpartisan',
    termYears: null,
    staggerGroup: null,
    countyGeoid,
    partisan: null,
    payAnnualCents: null,
    population: null,
  };
}

export const MUNICIPAL_OFFICES = {
  /** The City of Atlanta's mayor, whose years the part's table gives (2021, then every fourth). */
  atlantaMayor: office('atlanta-mayor', 'mayor', '13121'),
  /** The City of Atlanta's council members by district. */
  atlantaCouncil: office('atlanta-council-district', 'city-council', '13121'),
  /**
   * The governing body of a municipality whose own offices the fragment does not name (a key the
   * part's table does not hold): it is elected at each general municipal election.
   */
  governingBody: office('municipal-governing-body', 'city-council', '13089'),
} as const;

export type MunicipalOfficeName = keyof typeof MUNICIPAL_OFFICES;

function contest(date: string, kind: ContestRef['kind']): ContestRef {
  return { date, kind, party: null };
}

/** The year's general municipal election and its runoff for each named office. */
export function municipalContests(
  year: number,
  dates: { readonly election: string; readonly runoff: string },
  names: readonly MunicipalOfficeName[],
  quote: string,
): readonly Contest[] {
  return names.map((name) => ({
    id: `ga-${String(year)}-municipal-contests-${name}`,
    office: MUNICIPAL_OFFICES[name],
    year,
    expect: [contest(dates.election, 'general'), contest(dates.runoff, 'general_runoff')],
    quote,
  }));
}

/** The qualifying period of each named office's general municipal election. */
export function qualifyingCases(
  year: number,
  dates: { readonly election: string; readonly opens: string; readonly closes: string },
  names: readonly MunicipalOfficeName[],
  quote: string,
): readonly Case[] {
  return names.map((name) => ({
    id: `ga-${String(year)}-municipal-qualifying-${name}`,
    office: MUNICIPAL_OFFICES[name],
    contest: contest(dates.election, 'general'),
    expect: [{ track: 'nonpartisan', opensOn: dates.opens, closesOn: dates.closes }],
    quote,
  }));
}
