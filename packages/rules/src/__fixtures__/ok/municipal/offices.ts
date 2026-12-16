// The offices the Oklahoma municipal family's fixtures run its part on, with every OfficeRef key the
// part reads: the board of trustees of a town of 2,000 or more, elected in part at every general
// municipal election, and its clerk, elected at alternate ones. Both file the nonpartisan
// declaration of candidacy with the county election board.
import type { ContestRef, FixtureTrackExpect, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Contest = RulesFixture['contests'][number];
type Case = RulesFixture['cases'][number];

export const MUNICIPAL_OFFICES = {
  trustees: {
    templateKey: 'ok-muni-town-trustees',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    schedule: 'ok_muni_general',
    trackSet: 'ok_muni_nonpartisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  },
  clerk: {
    templateKey: 'ok-muni-town-clerk',
    officeTypeId: 'city-officer',
    jurisdictionKind: 'city',
    schedule: 'ok_muni_cycle',
    trackSet: 'ok_muni_nonpartisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  },
} as const satisfies Record<string, FixtureOffice>;

/**
 * The general municipal election of `year` on `date`, for the trustees: the clerk's contest falls
 * only in the years of its result-derived cycle, which no calendar states.
 */
export function generalContests(year: number, date: string, quote: string): Contest[] {
  return [
    {
      id: `ok-${String(year)}-municipal-general-trustees`,
      office: MUNICIPAL_OFFICES.trustees,
      year,
      expect: [{ date, kind: 'general', party: null }],
      quote,
    },
  ];
}

/** One case per office for the general municipal election of `date`, with the same expectation. */
export function declarationCases(
  date: string,
  expect: Omit<FixtureTrackExpect, 'track'>,
  quote: string,
): Case[] {
  const contest: ContestRef = { date, kind: 'general', party: null };
  return Object.entries(MUNICIPAL_OFFICES).map(([name, office]) => ({
    id: `ok-${date.slice(0, 4)}-municipal-declaration-${name}`,
    office,
    contest,
    expect: [{ track: 'nonpartisan', ...expect }],
    quote,
  }));
}
