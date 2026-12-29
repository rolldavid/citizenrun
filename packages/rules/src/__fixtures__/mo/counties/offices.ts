// The county offices the counties family's fixtures run the rules on, with every OfficeRef key the
// part reads. Adair County (29001) is a third-class county; Boone County (29019) a first-class one.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

const ADAIR = '29001';
const BOONE = '29019';
const JOHNSON = '29101';
const CASS = '29037';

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

/** Nonpartisan county emergency services board elected in April of even years (RSMo 190.335, 190.327.2). */
export const EMERGENCY_SERVICES_BOARD_EVEN: FixtureOffice = {
  templateKey: 'emergency-services-board-even',
  officeTypeId: 'county-row-other',
  jurisdictionKind: 'county',
  schedule: 'mo_county_april_even',
  trackSet: 'mo_county_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: JOHNSON,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** Nonpartisan county emergency services board elected in April of odd years (RSMo 190.335, 190.327.2). */
export const EMERGENCY_SERVICES_BOARD_ODD: FixtureOffice = {
  templateKey: 'emergency-services-board-odd',
  officeTypeId: 'county-row-other',
  jurisdictionKind: 'county',
  schedule: 'mo_county_april_odd',
  trackSet: 'mo_county_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: CASS,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
