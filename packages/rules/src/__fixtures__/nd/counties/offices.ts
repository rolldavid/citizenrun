// The county offices on nd_county_nonpartisan the counties family's fixtures run the rules on, with
// every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'nd_county_nonpartisan',
    trackSet: 'nd_county_nonpartisan',
    termYears: 4,
    staggerGroup: 'A',
    // Burleigh County.
    countyGeoid: '38015',
    partisan: false,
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
export const AUDITOR = countyOffice('county-auditor', 'county-clerk');
export const RECORDER = countyOffice('recorder', 'county-row-other');
export const TREASURER = countyOffice('county-treasurer', 'county-treasurer');
export const SHERIFF = countyOffice('sheriff', 'sheriff');
export const STATES_ATTORNEY = countyOffice('states-attorney', 'district-attorney');

/** One office of each county office type of the fragment. */
export const COUNTY_OFFICES: readonly FixtureOffice[] = [
  COMMISSION,
  AUDITOR,
  RECORDER,
  TREASURER,
  SHERIFF,
  STATES_ATTORNEY,
];
