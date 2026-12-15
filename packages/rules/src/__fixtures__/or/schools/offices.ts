// The Oregon school and education offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A community college district's board, elected in part at each regular district election. */
export const COLLEGE_BOARD: FixtureOffice = {
  templateKey: 'community-college-board',
  officeTypeId: 'community-college-board',
  jurisdictionKind: 'school_district',
  schedule: 'or_school_regular',
  trackSet: 'or_school_district',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
