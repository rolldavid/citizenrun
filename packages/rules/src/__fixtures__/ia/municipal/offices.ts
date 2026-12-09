// The offices the municipal family's fixtures run its part on, with every OfficeRef key the part
// reads: the council of a city on the default mayor-council form, and the City of Des Moines's
// mayor (its template entry). Both file in the window for cities with no primary.
import type { ContestRef, FixtureTrackExpect, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Contest = RulesFixture['contests'][number];
type Case = RulesFixture['cases'][number];

export const MUNICIPAL_OFFICES = {
  'city-council': {
    templateKey: 'city-council',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    schedule: 'ia_muni_regular',
    trackSet: 'ia_muni_petition',
    termYears: 2,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  },
  'des-moines-mayor': {
    templateKey: 'des-moines-mayor',
    officeTypeId: 'mayor',
    jurisdictionKind: 'city',
    schedule: 'ia_muni_regular',
    trackSet: 'ia_muni_petition',
    termYears: null,
    staggerGroup: null,
    countyGeoid: '19153',
    partisan: false,
    payAnnualCents: null,
    population: 213096,
  },
} as const satisfies Record<string, FixtureOffice>;

/** The regular city election of `year` on `date`, for each office. */
export function regularContests(
  prefix: string,
  year: number,
  date: string,
  quote: string,
): Contest[] {
  return Object.entries(MUNICIPAL_OFFICES).map(([name, office]) => ({
    id: `${prefix}-${name}`,
    office,
    year,
    expect: [{ date, kind: 'general', party: null }],
    quote,
  }));
}

/** One case per office for the regular city election, with the same expectation and quote. */
export function petitionCases(
  prefix: string,
  date: string,
  expect: Omit<FixtureTrackExpect, 'track'>,
  quote: string,
): Case[] {
  const contest: ContestRef = { date, kind: 'general', party: null };
  return Object.entries(MUNICIPAL_OFFICES).map(([name, office]) => ({
    id: `${prefix}-${name}`,
    office,
    contest,
    expect: [{ track: 'nonpartisan', ...expect }],
    quote,
  }));
}
