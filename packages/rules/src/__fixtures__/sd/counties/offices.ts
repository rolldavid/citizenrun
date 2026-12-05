// The county offices on sd_county_partisan the counties family's fixtures run the rules on, with
// every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'sd_county_partisan',
    trackSet: 'sd_county_partisan',
    termYears: 4,
    staggerGroup: 'A',
    // Minnehaha County.
    countyGeoid: '46099',
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** The placeholder office of the county commission: no stagger group and no term on the office. */
export const COMMISSION: FixtureOffice = {
  ...countyOffice('county-commissioners', 'county-commission'),
  staggerGroup: null,
  termYears: null,
};
export const SHERIFF = countyOffice('sheriff', 'sheriff');
export const AUDITOR = countyOffice('county-auditor', 'county-clerk');
export const REGISTER_OF_DEEDS = countyOffice('register-of-deeds', 'county-row-other');
export const TREASURER = countyOffice('county-treasurer', 'county-treasurer');
export const STATES_ATTORNEY = countyOffice('states-attorney', 'district-attorney');
export const CORONER = countyOffice('coroner', 'county-row-other');

/** One office of each county office type of the fragment. */
export const COUNTY_OFFICES: readonly FixtureOffice[] = [
  COMMISSION,
  SHERIFF,
  AUDITOR,
  TREASURER,
  STATES_ATTORNEY,
  REGISTER_OF_DEEDS,
];
