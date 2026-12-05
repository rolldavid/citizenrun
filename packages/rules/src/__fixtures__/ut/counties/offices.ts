// The county offices on ut_county_partisan the counties family's fixtures run the rules on, with
// every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  staggerGroup: string | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'ut_county_partisan',
    trackSet: 'ut_county_partisan',
    termYears: 4,
    staggerGroup,
    // Piute County (49031), a county under the county commission form.
    countyGeoid: '49031',
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

export const PIUTE_COUNTY_CLERK = countyOffice('county-clerk', 'county-clerk', 'A');
/** An office elected in 2020 and 2024 (17-66-202(2)(b)): the county treasurer. */
export const PIUTE_COUNTY_TREASURER = countyOffice('county-treasurer', 'county-treasurer', 'A');

/** One office of each county office type of the fragment, in Piute County. */
export const PIUTE_OFFICES: readonly FixtureOffice[] = [
  countyOffice('county-commission', 'county-commission', null),
  countyOffice('county-assessor', 'county-assessor', 'A'),
  countyOffice('county-attorney', 'district-attorney', 'A'),
  countyOffice('county-auditor', 'county-row-other', 'A'),
  PIUTE_COUNTY_CLERK,
  countyOffice('sheriff', 'sheriff', 'A'),
  PIUTE_COUNTY_TREASURER,
];
