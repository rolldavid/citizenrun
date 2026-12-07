// The county offices on mt_county_partisan the counties family's fixtures run the rules on, with
// every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'mt_county_cycle',
    trackSet: 'mt_county_partisan',
    termYears: 4,
    staggerGroup: null,
    // Beaverhead County.
    countyGeoid: '30001',
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** The board of county commissioners: some of its members are elected at each general election. */
export const COMMISSION: FixtureOffice = {
  ...countyOffice('county-commissioners', 'county-commission'),
  schedule: 'mt_county_commission',
  termYears: 6,
};
export const COUNTY_ATTORNEY = countyOffice('county-attorney', 'district-attorney');
export const CLERK_OF_DISTRICT_COURT = countyOffice('clerk-of-district-court', 'county-row-other');
export const CLERK_AND_RECORDER = countyOffice('clerk-and-recorder', 'county-clerk');
export const SHERIFF = countyOffice('sheriff', 'sheriff');
export const TREASURER = countyOffice('treasurer', 'county-treasurer');
export const ASSESSOR = countyOffice('assessor', 'county-assessor');
export const PUBLIC_ADMINISTRATOR = countyOffice('public-administrator', 'county-row-other');

/** One office of each county office type of the fragment. */
export const COUNTY_OFFICES: readonly FixtureOffice[] = [
  COMMISSION,
  COUNTY_ATTORNEY,
  CLERK_AND_RECORDER,
  SHERIFF,
  TREASURER,
  ASSESSOR,
  CLERK_OF_DISTRICT_COURT,
];
