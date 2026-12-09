// The county offices on ia_county_partisan the counties family's fixtures run the rules on, with
// every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'ia_county_partisan',
    trackSet: 'ia_county_partisan',
    termYears: 4,
    staggerGroup: 'A',
    // Des Moines County.
    countyGeoid: '19057',
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** The placeholder office of the board of supervisors: no stagger group and no term on the office. */
export const SUPERVISORS: FixtureOffice = {
  ...countyOffice('county-commission-placeholder', 'county-commission'),
  staggerGroup: null,
  termYears: null,
};
export const AUDITOR = countyOffice('county-auditor', 'county-clerk');
export const SHERIFF = countyOffice('sheriff', 'sheriff');
export const TREASURER = countyOffice('county-treasurer', 'county-treasurer');
export const RECORDER = countyOffice('county-recorder', 'county-row-other');
export const COUNTY_ATTORNEY = countyOffice('county-attorney', 'district-attorney');

/** One office of each county office type of the fragment. */
export const COUNTY_OFFICES: readonly FixtureOffice[] = [
  SUPERVISORS,
  SHERIFF,
  AUDITOR,
  TREASURER,
  COUNTY_ATTORNEY,
  RECORDER,
];
