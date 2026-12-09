// The Iowa school and education offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A school district director, elected at the regular school election (277.1, 277.4). */
export const SCHOOL_BOARD: FixtureOffice = {
  templateKey: 'school-board',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'ia_school_regular',
  trackSet: 'ia_school_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A merged area (community college) director, elected at the same election (260C.15). */
export const COLLEGE_BOARD: FixtureOffice = {
  ...SCHOOL_BOARD,
  templateKey: 'dmacc-board-of-directors',
  officeTypeId: 'community-college-board',
  trackSet: 'ia_school_college',
};
