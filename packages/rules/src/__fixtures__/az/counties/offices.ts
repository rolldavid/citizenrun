// The county offices the counties family's fixtures run the rules on, in Maricopa County (04013;
// the Census listing's population, 4,673,096), with every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

const MARICOPA = '04013';
const MARICOPA_POPULATION = 4_673_096;

function countyOffice(templateKey: string, officeTypeId: string, schedule: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule,
    trackSet: 'az_county_partisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: MARICOPA,
    partisan: true,
    payAnnualCents: null,
    population: MARICOPA_POPULATION,
  };
}

export const MARICOPA_SHERIFF = countyOffice('sheriff', 'sheriff', 'az_county_quadrennial');

/** The officers and supervisors elected with the President (art. XII, § 3; 11-211(A)). */
export const MARICOPA_QUADRENNIAL: readonly FixtureOffice[] = [
  countyOffice('board-of-supervisors-five', 'county-commission', 'az_county_quadrennial'),
  MARICOPA_SHERIFF,
  countyOffice('county-attorney', 'district-attorney', 'az_county_quadrennial'),
  countyOffice('county-recorder', 'county-row-other', 'az_county_quadrennial'),
  countyOffice('county-treasurer', 'county-treasurer', 'az_county_quadrennial'),
  countyOffice('county-assessor', 'county-assessor', 'az_county_quadrennial'),
];

/** The clerk of the superior court (art. VI, § 23), whose cases are the 2022 and 2026 calendars'. */
export const MARICOPA_CLERK = countyOffice(
  'clerk-of-superior-court',
  'county-row-other',
  'az_county_clerk',
);
