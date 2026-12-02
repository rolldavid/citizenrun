// The Illinois school and education offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A community college trustee: elected at the consolidated election, papers filed with the board's secretary. */
export const COMMUNITY_COLLEGE_TRUSTEE: FixtureOffice = {
  templateKey: 'community-college-trustees',
  officeTypeId: 'community-college-board',
  jurisdictionKind: 'school_district',
  schedule: 'il_consolidated',
  trackSet: 'il_school_college_nonpartisan',
  termYears: 6,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
