// The city offices the municipal family's fixtures run the rules on, with every OfficeRef key the
// part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function cityOffice(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  countyGeoid: string,
  population: number,
  termYears: number | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'city',
    schedule,
    trackSet: 'ak_muni_local',
    termYears,
    staggerGroup: null,
    countyGeoid,
    partisan: null,
    payAnnualCents: null,
    population,
  };
}

/** A first class city's council on the type's statutory entry (Wasilla, Matanuska-Susitna Borough). */
export const FIRST_CLASS_COUNCIL = cityOffice(
  'first-class-city-council',
  'city-council',
  'ak_muni_regular',
  '02170',
  10318,
  3,
);
/** A second class city's council (Savoonga, Nome Census Area). */
export const SECOND_CLASS_COUNCIL = cityOffice(
  'second-class-city-council-l-z',
  'city-council',
  'ak_muni_regular',
  '02180',
  809,
  3,
);
/** The City and Borough of Juneau's Assembly members who live in District 1. */
export const JUNEAU_DISTRICT_1 = cityOffice(
  'juneau-assembly-district-1',
  'city-council',
  'ak_muni_juneau',
  '02110',
  31572,
  3,
);
/** The Mayor of the Municipality of Anchorage, elected in 2024 for the term to June 30, 2027. */
export const ANCHORAGE_MAYOR: FixtureOffice = {
  ...cityOffice('anchorage-mayor', 'mayor', 'ak_muni_anchorage', '02020', 289600, null),
  staggerGroup: 'A',
};
/** A home rule city whose charter date is not read (North Pole, Fairbanks North Star Borough). */
export const HOME_RULE_MAYOR = cityOffice(
  'home-rule-mayor',
  'mayor',
  'ak_muni_charter',
  '02090',
  2505,
  null,
);
