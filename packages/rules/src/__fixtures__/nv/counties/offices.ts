// The county offices the counties family's fixtures run the rules on, with every OfficeRef key the
// part reads: Clark County's officers, whose filing officer publishes the calendars, and the
// three-member board of Humboldt County, elected at large at each general election (NRS 244.025).
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function clarkOffice(templateKey: string, officeTypeId: string, partisan: boolean): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'nv_county_officer',
    trackSet: partisan ? 'nv_county_partisan' : 'nv_county_nonpartisan',
    termYears: 4,
    staggerGroup: null,
    // Clark County.
    countyGeoid: '32003',
    partisan,
    payAnnualCents: null,
    population: 2398871,
  };
}

/** Humboldt County's three-member board of county commissioners. */
export const COMMISSION: FixtureOffice = {
  templateKey: 'county-commission',
  officeTypeId: 'county-commission',
  jurisdictionKind: 'county',
  schedule: 'nv_county_commission',
  trackSet: 'nv_county_partisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: '32013',
  partisan: true,
  payAnnualCents: null,
  population: 17116,
};
export const CLERK = clarkOffice('county-clerk', 'county-clerk', true);
export const TREASURER = clarkOffice('county-treasurer', 'county-treasurer', true);
export const ASSESSOR = clarkOffice('county-assessor', 'county-assessor', true);
export const RECORDER = clarkOffice('county-recorder', 'county-row-other', true);
export const DISTRICT_ATTORNEY = clarkOffice('county-district-attorney', 'district-attorney', true);
export const PUBLIC_ADMINISTRATOR = clarkOffice(
  'county-public-administrator',
  'county-row-other',
  true,
);
/** The sheriff, a nonpartisan office (NRS 293.195(1)). */
export const SHERIFF = clarkOffice('county-sheriff', 'sheriff', false);

/** The partisan offices elected in 2022 and 2026 (the officers from 1922, and the board). */
export const OFFICER_YEAR_PARTISAN: readonly FixtureOffice[] = [
  COMMISSION,
  CLERK,
  TREASURER,
  ASSESSOR,
  RECORDER,
  DISTRICT_ATTORNEY,
  PUBLIC_ADMINISTRATOR,
];
