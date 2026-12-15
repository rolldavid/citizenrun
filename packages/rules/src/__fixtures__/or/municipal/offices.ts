// The office the municipal family's fixtures run its part on, with every OfficeRef key the part
// reads: a city council (data/templates/or/municipal.yaml, the `city-council` entry).
import type { ContestRef, FixtureTrackExpect, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];
type Contest = RulesFixture['contests'][number];

/** The Secretary of State's County, City, and District Candidate Manual, as the Division hosts it. */
export const MANUAL_URL =
  'https://sos.oregon.gov/elections/Documents/county-city-district-candidates.pdf';

export const CITY_COUNCIL = {
  templateKey: 'city-council',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  schedule: 'or_muni_general',
  trackSet: 'or_muni_nonpartisan',
  termYears: null,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
} as const satisfies FixtureOffice;

/** The general election of `date` as the manual dates it. */
export function generalContest(id: string, date: string, quote: string): Contest {
  return {
    id,
    office: CITY_COUNCIL,
    year: Number(date.slice(0, 4)),
    expect: [{ date, kind: 'general', party: null }],
    quote,
  };
}

/** One case for the council at the general election. */
export function councilCase(
  id: string,
  contest: ContestRef,
  expect: readonly FixtureTrackExpect[],
  quote: string,
): Case {
  return { id, office: CITY_COUNCIL, contest, expect, quote };
}
