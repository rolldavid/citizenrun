// The county offices the counties family's fixtures run the rules on, with every OfficeRef key the
// part reads. Chittenden County is 50007.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  termYears: number,
  countyGeoid = '50007',
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule,
    trackSet: 'vt_county_partisan',
    termYears,
    staggerGroup: null,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

export const SHERIFF = countyOffice('sheriff', 'sheriff', 'vt_county_four_year', 4);
export const STATES_ATTORNEY = countyOffice(
  'states-attorney',
  'district-attorney',
  'vt_county_four_year',
  4,
);
export const HIGH_BAILIFF = countyOffice('high-bailiff', 'county-row-other', 'vt_county_two_year', 2);

/** One office of each county office type of the fragment, in Chittenden County. */
export const COUNTY_OFFICES: readonly FixtureOffice[] = [SHERIFF, STATES_ATTORNEY, HIGH_BAILIFF];

/** The same offices in another county, for the pay tables. */
export function inCounty(office: FixtureOffice, countyGeoid: string): FixtureOffice {
  return { ...office, countyGeoid };
}
