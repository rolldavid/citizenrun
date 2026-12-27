// The county offices on ne_county_partisan the counties family's fixtures run the rules on, with
// every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  countyGeoid: string,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'ne_county_partisan',
    trackSet: 'ne_county_partisan',
    termYears: 4,
    staggerGroup: 'A',
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

// Butler County (31023), a county under township organization.
export const BUTLER_COUNTY_CLERK = countyOffice('county-clerk', 'county-clerk', '31023');

/** One office of each county office type of the fragment, in Butler County. */
export const BUTLER_OFFICES: readonly FixtureOffice[] = [
  BUTLER_COUNTY_CLERK,
  countyOffice('county-treasurer', 'county-treasurer', '31023'),
  countyOffice('sheriff', 'sheriff', '31023'),
  countyOffice('county-attorney', 'district-attorney', '31023'),
  countyOffice('county-assessor', 'county-assessor', '31023'),
  countyOffice('register-of-deeds', 'county-row-other', '31023'),
  { ...countyOffice('county-supervisors', 'county-commission', '31023'), staggerGroup: null },
];

// Douglas County (31055): its commissioner districts are elected by district number (32-528(1)).
export const DOUGLAS_DISTRICT_1: FixtureOffice = {
  ...countyOffice('douglas-commissioner-district-1', 'county-commission', '31055'),
  staggerGroup: null,
};
export const DOUGLAS_DISTRICT_2: FixtureOffice = {
  ...countyOffice('douglas-commissioner-district-2', 'county-commission', '31055'),
  staggerGroup: null,
};

// Hall County (31079): county weed district board elected on the nonpartisan general ballot (32-531).
export const HALL_WEED_BOARD: FixtureOffice = {
  templateKey: 'county-weed-board',
  officeTypeId: 'county-row-other',
  jurisdictionKind: 'county',
  schedule: 'ne_county_nonpartisan',
  trackSet: 'ne_county_nonpartisan',
  termYears: 4,
  staggerGroup: 'A',
  countyGeoid: '31079',
  partisan: false,
  payAnnualCents: null,
  population: null,
};
