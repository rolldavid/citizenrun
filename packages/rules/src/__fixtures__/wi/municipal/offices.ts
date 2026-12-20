// The offices the municipal family's fixtures run its part on, with every OfficeRef key the part
// reads: a city's alderpersons (a city of 20,000, below the 1st class), a town's board and a village's
// president.
import type { ContestRef, FixtureTrackExpect, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];
type Contest = RulesFixture['contests'][number];

function office(
  templateKey: string,
  officeTypeId: string,
  jurisdictionKind: 'city' | 'township',
  schedule: string,
  trackSet: string,
  population: number | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind,
    districtKey: null,
    schedule,
    trackSet,
    termYears: 2,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population,
  };
}

export const OFFICES = {
  alderpersons: office(
    'wi-muni-city-alderpersons',
    'city-council',
    'city',
    'wi_muni_city',
    'wi_muni_papers',
    20_000,
  ),
  town: office(
    'wi-muni-town-board',
    'township-board',
    'township',
    'wi_muni_town',
    'wi_muni_caucus',
    null,
  ),
  village: office(
    'wi-muni-village-president',
    'mayor',
    'city',
    'wi_muni_village_officers',
    'wi_muni_caucus',
    null,
  ),
} as const;

/** The spring election on the first Tuesday in April of `date`'s year. */
export function spring(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

/** One case of an office for a contest. */
export function oneCase(
  id: string,
  target: keyof typeof OFFICES,
  contest: ContestRef,
  expect: readonly FixtureTrackExpect[],
  quote: string,
): Case {
  return { id, office: OFFICES[target], contest, expect, quote };
}

/** The spring election of `date`'s year for `target`, as the document prints its day. */
export function springContest(
  id: string,
  target: keyof typeof OFFICES,
  date: string,
  quote: string,
): Contest {
  return {
    id,
    office: OFFICES[target],
    year: Number(date.slice(0, 4)),
    expect: [spring(date)],
    quote,
  };
}

/** The first circulation day of the nomination papers, as a calendar states it. */
export function circulation(petitionOpens: string): readonly FixtureTrackExpect[] {
  return [{ track: 'nonpartisan', petitionOpens }];
}

/** The 5 p.m. filing deadline of the nomination papers, as a calendar states it. */
export function deadline(closesOn: string): readonly FixtureTrackExpect[] {
  return [{ track: 'nonpartisan', closesOn, petitionDue: closesOn, closesTime: '17:00' }];
}
