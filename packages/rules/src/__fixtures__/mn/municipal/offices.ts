// The offices the municipal family's fixtures run its part on, with every OfficeRef key the part
// reads: a city without a primary, a city with a primary and a town that elects in March.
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
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind,
    schedule,
    trackSet,
    termYears: null,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

export const OFFICES = {
  cityNoPrimary: office('city-mayor', 'mayor', 'city', 'mn_muni_city', 'mn_muni_no_primary'),
  cityWithPrimary: office(
    'new-hope-council',
    'city-council',
    'city',
    'mn_muni_city_with_primary',
    'mn_muni_with_primary',
  ),
  town: office(
    'town-supervisors',
    'township-board',
    'township',
    'mn_muni_town_march',
    'mn_muni_town',
  ),
} as const;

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

/** A town's March general election in `year`, as the calendar prints its day. */
export function townContest(id: string, date: string, quote: string): Contest {
  return {
    id,
    office: OFFICES.town,
    year: Number(date.slice(0, 4)),
    expect: [{ date, kind: 'general', party: null }],
    quote,
  };
}
