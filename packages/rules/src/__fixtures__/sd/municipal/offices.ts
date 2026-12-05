// The offices the municipal family's fixtures run its part on, with every OfficeRef key the part
// reads: the City of Sioux Falls's mayor (its template entry) and the governing body of a
// municipality whose election month no official source gives.
import type { ContestRef, FixtureTrackExpect, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];

export const MUNICIPAL_OFFICES = {
  'sioux-falls-mayor': {
    templateKey: 'sioux-falls-mayor',
    officeTypeId: 'mayor',
    jurisdictionKind: 'city',
    schedule: 'sd_muni_sioux_falls',
    trackSet: 'sd_muni_nonpartisan',
    termYears: 4,
    staggerGroup: 'A',
    countyGeoid: '46099',
    partisan: false,
    payAnnualCents: null,
    population: 209289,
  },
  'governing-body': {
    templateKey: 'governing-body',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    schedule: 'sd_muni_municipal',
    trackSet: 'sd_muni_nonpartisan',
    termYears: null,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  },
} as const satisfies Record<string, FixtureOffice>;

/** One case per office for a municipal election, with the same expectation and quote. */
export function municipalCases(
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
