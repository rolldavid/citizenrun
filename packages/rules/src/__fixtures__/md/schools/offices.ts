// The Maryland county board of education office the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** The Montgomery County board of education: seven members elected at large, in two groups. */
export const MONTGOMERY_BOARD: FixtureOffice = {
  templateKey: 'montgomery-board-of-education',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'md_school_board',
  trackSet: 'md_school_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: '24031',
  partisan: false,
  payAnnualCents: null,
  population: null,
};
