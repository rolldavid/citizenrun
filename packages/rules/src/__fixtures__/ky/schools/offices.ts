// The Kentucky board of education office the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/**
 * A member of an independent district's board of education: elected at large, part of the board
 * at each even-year November election, nominated by a petition filed with the county clerk.
 */
export const INDEPENDENT_MEMBER: FixtureOffice = {
  templateKey: 'independent-board-of-education',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'ky_school_independent',
  trackSet: 'ky_school_board',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
