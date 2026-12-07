// The office the municipal family's fixtures run its part on, with every OfficeRef key the part
// reads: a city or town council (data/templates/mt/municipal.yaml, `city-council`).
import type { ContestRef, FixtureTrackExpect, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];

export const CITY_COUNCIL = {
  templateKey: 'city-council',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  schedule: 'mt_muni_municipal',
  trackSet: 'mt_muni_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: null,
  population: null,
} as const satisfies FixtureOffice;

/** One case for the council in a contest. */
export function councilCase(
  id: string,
  contest: ContestRef,
  expect: FixtureTrackExpect,
  quote: string,
): Case {
  return { id, office: CITY_COUNCIL, contest, expect: [expect], quote };
}
