// The county offices on in_county_general and in_county_cycle the counties family's fixtures run
// the rules on, with every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

/** Harrison County (18061), on Eastern time. */
const HARRISON = '18061';

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  schedule: 'in_county_general' | 'in_county_cycle',
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule,
    trackSet: 'in_county_partisan',
    termYears: 4,
    staggerGroup: schedule === 'in_county_general' ? 'A' : null,
    countyGeoid: HARRISON,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

export const SHERIFF = countyOffice('sheriff', 'sheriff', 'in_county_general');
export const ASSESSOR = countyOffice('assessor', 'county-assessor', 'in_county_general');
export const PROSECUTING_ATTORNEY = countyOffice(
  'prosecuting-attorney',
  'district-attorney',
  'in_county_cycle',
);

export const AUDITOR = countyOffice('auditor', 'county-clerk', 'in_county_cycle');

/**
 * One office of each county office type of the fragment that files with the county election board,
 * the sheriff first: the suite's never-roll proof walks the years from the first case's office, and
 * the sheriff's schedule gives every even year's contests.
 */
export const COUNTY_BOARD_OFFICES: readonly FixtureOffice[] = [
  SHERIFF,
  ASSESSOR,
  countyOffice('harrison-board-of-commissioners', 'county-executive', 'in_county_cycle'),
  countyOffice('harrison-county-council', 'county-commission', 'in_county_cycle'),
  AUDITOR,
  countyOffice('treasurer', 'county-treasurer', 'in_county_cycle'),
  countyOffice('recorder', 'county-row-other', 'in_county_cycle'),
];
