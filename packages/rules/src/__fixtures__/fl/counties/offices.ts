// The county offices, state attorneys, public defenders and Miami-Dade charter offices that the
// counties family's fixtures run the rules on, with every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  countyGeoid: string,
  staggerGroup: string | null,
  schedule = 'fl_county_partisan',
  partisan = true,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule,
    trackSet: schedule,
    termYears: 4,
    staggerGroup,
    countyGeoid,
    partisan,
    payAnnualCents: null,
    population: null,
  };
}

/** Liberty County (12077): its constitutional officers, elected in 2024 and 2028. */
export const LIBERTY_SHERIFF = countyOffice('sheriff', 'sheriff', '12077', 'A');
export const LIBERTY_PROPERTY_APPRAISER = countyOffice(
  'property-appraiser',
  'county-assessor',
  '12077',
  'A',
);
export const LIBERTY_TAX_COLLECTOR = countyOffice(
  'tax-collector',
  'county-treasurer',
  '12077',
  'A',
);
export const LIBERTY_SUPERVISOR_OF_ELECTIONS = countyOffice(
  'supervisor-of-elections',
  'county-clerk',
  '12077',
  'A',
);
export const LIBERTY_CLERK_OF_COURT = countyOffice(
  'clerk-of-the-circuit-court',
  'county-row-other',
  '12077',
  'A',
);

/** Collier County (12021): its commissioners of districts one (2024, 2028), two and four (2022, 2026). */
export const COLLIER_COMMISSIONER_DISTRICT_1 = countyOffice(
  'county-commissioner-district-1',
  'county-commission',
  '12021',
  null,
);
export const COLLIER_COMMISSIONER_DISTRICT_2 = countyOffice(
  'county-commissioner-district-2',
  'county-commission',
  '12021',
  null,
);
export const COLLIER_COMMISSIONER_DISTRICT_4 = countyOffice(
  'county-commissioner-district-4',
  'county-commission',
  '12021',
  null,
);

/** Miami-Dade County (12086): its mayor, property appraiser and commissioners. */
export const MIAMI_DADE_MAYOR = countyOffice(
  'miami-dade-mayor',
  'county-executive',
  '12086',
  'A',
  'fl_county_miami_dade',
  false,
);
export const MIAMI_DADE_PROPERTY_APPRAISER = countyOffice(
  'miami-dade-property-appraiser',
  'county-assessor',
  '12086',
  'A',
  'fl_county_miami_dade',
  false,
);
export const MIAMI_DADE_COMMISSIONER_DISTRICT_1 = countyOffice(
  'miami-dade-commissioner-district-1',
  'county-commission',
  '12086',
  null,
  'fl_county_miami_dade',
  false,
);
export const MIAMI_DADE_COMMISSIONER_DISTRICT_2 = countyOffice(
  'miami-dade-commissioner-district-2',
  'county-commission',
  '12086',
  null,
  'fl_county_miami_dade',
  false,
);

function circuitOffice(prefix: string, officeTypeId: string, circuit: number): FixtureOffice {
  return {
    templateKey: `${prefix}-circuit-${String(circuit)}`,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: 'fl_county_state_attorney',
    trackSet: 'fl_county_state_attorney',
    termYears: 4,
    staggerGroup: 'A',
    countyGeoid: null,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** The state attorneys and public defenders of the 11th (2024, 2028) and 20th (2022, 2026) circuits. */
export const STATE_ATTORNEY_11 = circuitOffice('state-attorney', 'district-attorney', 11);
export const STATE_ATTORNEY_20 = circuitOffice('state-attorney', 'district-attorney', 20);
export const PUBLIC_DEFENDER_11 = circuitOffice('public-defender', 'county-row-other', 11);
export const PUBLIC_DEFENDER_20 = circuitOffice('public-defender', 'county-row-other', 20);

/** One office of each partisan office type the fixtures exercise. */
export const PARTISAN_FIXTURE_OFFICES: readonly FixtureOffice[] = [
  COLLIER_COMMISSIONER_DISTRICT_1,
  LIBERTY_SHERIFF,
  LIBERTY_PROPERTY_APPRAISER,
  LIBERTY_TAX_COLLECTOR,
  LIBERTY_SUPERVISOR_OF_ELECTIONS,
  LIBERTY_CLERK_OF_COURT,
  STATE_ATTORNEY_11,
];
