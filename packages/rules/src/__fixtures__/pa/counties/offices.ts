// The county offices on pa_county_municipal and pa_county_partisan the counties family's fixtures
// run the rules on, with every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

/** Berks County (42011), a county of the third class. */
const BERKS = '42011';

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  staggerGroup: string | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'pa_county_municipal',
    trackSet: 'pa_county_partisan',
    termYears: 4,
    staggerGroup,
    countyGeoid: BERKS,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** The three commissioners, elected in 1955 and every fourth year after (group A from 2023). */
export const BERKS_COMMISSIONERS = countyOffice('county-commissioners', 'county-commission', 'A');
/** Offices elected on the terms of 1955, which carry no stagger group of their own. */
export const BERKS_SHERIFF = countyOffice('sheriff', 'sheriff', null);
export const BERKS_TREASURER = countyOffice('treasurer', 'county-treasurer', null);
export const BERKS_CONTROLLER = countyOffice('controller', 'county-row-other', null);

/**
 * Philadelphia's district attorney, an extension entry of the municipal family's city type, elected
 * in 2017, 2021 and 2025 (group A from 2025).
 */
export const PHILADELPHIA_DISTRICT_ATTORNEY: FixtureOffice = {
  templateKey: 'philadelphia-district-attorney',
  officeTypeId: 'district-attorney',
  jurisdictionKind: 'city',
  schedule: 'pa_county_municipal',
  trackSet: 'pa_county_partisan',
  termYears: 4,
  staggerGroup: 'A',
  countyGeoid: '42101',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** One office of each county office type of the fragment that files on these rules. */
export const PA_COUNTY_OFFICES: readonly FixtureOffice[] = [
  BERKS_COMMISSIONERS,
  BERKS_SHERIFF,
  BERKS_TREASURER,
  BERKS_CONTROLLER,
  PHILADELPHIA_DISTRICT_ATTORNEY,
];
