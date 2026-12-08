// The county offices on id_county_partisan the counties family's fixtures run the rules on, with
// every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'id_county_officer',
    trackSet: 'id_county_partisan',
    termYears: 4,
    staggerGroup: null,
    // Ada County.
    countyGeoid: '16001',
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** The board of county commissioners: two of its seats are elected at each general election. */
export const COMMISSION: FixtureOffice = {
  ...countyOffice('county-commissioners', 'county-commission'),
  schedule: 'id_county_commission',
  termYears: null,
};
export const CLERK = countyOffice('clerk-of-the-district-court', 'county-clerk');
export const SHERIFF = countyOffice('sheriff', 'sheriff');
export const TREASURER = countyOffice('treasurer', 'county-treasurer');
export const ASSESSOR = countyOffice('assessor', 'county-assessor');
export const CORONER = countyOffice('coroner', 'county-row-other');
export const PROSECUTOR = countyOffice('prosecuting-attorney', 'district-attorney');

/** The offices elected in 2022 and 2026 (34-617, 34-619 to 34-622). */
export const GUBERNATORIAL_YEAR_OFFICES: readonly FixtureOffice[] = [
  COMMISSION,
  CLERK,
  TREASURER,
  ASSESSOR,
  CORONER,
];
/** The offices elected in 2024 (34-617, 34-618, 34-623). */
export const PRESIDENTIAL_YEAR_OFFICES: readonly FixtureOffice[] = [COMMISSION, SHERIFF, PROSECUTOR];
