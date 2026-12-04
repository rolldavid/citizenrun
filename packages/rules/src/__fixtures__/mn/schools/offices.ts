// The Minnesota school and education offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A school board member of a district with no primary: the general election alone. */
export const SCHOOL_BOARD: FixtureOffice = {
  templateKey: 'school-board',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'mn_school_general',
  trackSet: 'mn_school_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A school board member of a district whose board chose nominees by primary (205A.03). */
export const SCHOOL_BOARD_WITH_PRIMARY: FixtureOffice = {
  ...SCHOOL_BOARD,
  schedule: 'mn_school_primary_general',
  trackSet: 'mn_school_primary_nonpartisan',
};

/** An at-large director of Special School District No. 1 (Minneapolis), elected with a primary. */
export const MINNEAPOLIS_AT_LARGE: FixtureOffice = {
  ...SCHOOL_BOARD_WITH_PRIMARY,
  templateKey: 'minneapolis-school-board-at-large',
};
