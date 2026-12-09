// The office the municipal family's fixtures run its part on, with every OfficeRef key the part
// reads: a city council (data/templates/id/municipal.yaml, the `city-council` entry).
import type { ContestRef, FixtureTrackExpect, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];
type Contest = RulesFixture['contests'][number];

export const CITY_COUNCIL = {
  templateKey: 'city-council',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  schedule: 'id_muni_general',
  trackSet: 'id_muni_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
} as const satisfies FixtureOffice;

/** The general city election of `date` as the calendar dates it. */
export function generalContest(id: string, date: string, quote: string): Contest {
  return {
    id,
    office: CITY_COUNCIL,
    year: Number(date.slice(0, 4)),
    expect: [{ date, kind: 'general', party: null }],
    quote,
  };
}

/** One case for the council in the general city election. */
export function councilCase(
  id: string,
  contest: ContestRef,
  expect: readonly FixtureTrackExpect[],
  quote: string,
): Case {
  return { id, office: CITY_COUNCIL, contest, expect, quote };
}
