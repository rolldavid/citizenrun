// The county offices the counties family's fixtures run the rules on, with every OfficeRef key the
// part reads. Adair County (29001) is a third-class county; Boone County (29019) a first-class one.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

const ADAIR = '29001';
const BOONE = '29019';

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  schedule: 'mo_county_midterm' | 'mo_county_presidential',
  countyGeoid: string = ADAIR,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule,
    trackSet: 'mo_county_partisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** Elected in 2022, 2026, ...: the presiding commissioner first, then one office of each other type. */
export const PRESIDING_COMMISSIONER = countyOffice(
  'presiding-commissioner',
  'county-commission',
  'mo_county_midterm',
);
export const COUNTY_CLERK = countyOffice('county-clerk', 'county-clerk', 'mo_county_midterm');
export const MIDTERM_OFFICES: readonly FixtureOffice[] = [
  PRESIDING_COMMISSIONER,
  COUNTY_CLERK,
  countyOffice('collector-1', 'county-treasurer', 'mo_county_midterm'),
  countyOffice('prosecuting-attorney', 'district-attorney', 'mo_county_midterm'),
  countyOffice('circuit-clerk', 'county-row-other', 'mo_county_midterm'),
];

/** Elected in 2024, 2028, ...: the sheriff first, then one office of each other type. */
export const SHERIFF = countyOffice('sheriff', 'sheriff', 'mo_county_presidential');
export const PRESIDENTIAL_OFFICES: readonly FixtureOffice[] = [
  SHERIFF,
  countyOffice('district-commissioner', 'county-commission', 'mo_county_presidential'),
  countyOffice('assessor', 'county-assessor', 'mo_county_presidential'),
  countyOffice('public-administrator', 'county-row-other', 'mo_county_presidential'),
  countyOffice(
    'treasurer-first-second-class',
    'county-treasurer',
    'mo_county_presidential',
    BOONE,
  ),
];
