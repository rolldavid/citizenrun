// The offices the municipal family's fixtures run its part on, with every OfficeRef key the part
// reads: Reno's Mayor and its Ward 1 and Ward 2 council seats, and the Boulder City Council
// (data/templates/nv/municipal.yaml, the `reno-mayor`, `reno-council-ward-1`, `reno-council-ward-2`
// and `boulder-city-council` entries).
import type { ContestRef, FixtureTrackExpect, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];
type Contest = RulesFixture['contests'][number];

function cityOffice(templateKey: string, officeTypeId: string, countyGeoid: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'city',
    schedule: 'nv_muni_charter',
    trackSet: 'nv_muni_nonpartisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid,
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

export const RENO_MAYOR = cityOffice('reno-mayor', 'mayor', '32031');
export const RENO_WARD_1 = cityOffice('reno-council-ward-1', 'city-council', '32031');
export const RENO_WARD_2 = cityOffice('reno-council-ward-2', 'city-council', '32031');
export const BOULDER_CITY_COUNCIL = cityOffice('boulder-city-council', 'city-council', '32003');

/** The primary and general city elections of the general's year, as the calendar dates them. */
export function cityContests(
  id: string,
  office: FixtureOffice,
  primary: string,
  general: string,
  quote: string,
): Contest {
  return {
    id,
    office,
    year: Number(general.slice(0, 4)),
    expect: [
      { date: primary, kind: 'primary', party: null },
      { date: general, kind: 'general', party: null },
    ],
    quote,
  };
}

/** One case for the declaration of candidacy, filed for the primary city election. */
export function declarationCase(
  id: string,
  office: FixtureOffice,
  contest: ContestRef,
  expect: readonly FixtureTrackExpect[],
  quote: string,
): Case {
  return { id, office, contest, expect, quote };
}
