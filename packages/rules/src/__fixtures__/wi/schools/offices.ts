// The Wisconsin school and education offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A school board member of a common, union high or unified school district (ch. 120). */
export const SCHOOL_BOARD: FixtureOffice = {
  templateKey: 'school-board',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  districtKey: null,
  schedule: 'wi_school_spring',
  trackSet: 'wi_school_spring',
  // The office of a placeholder entry carries no term (PIPE-expand step 2).
  termYears: null,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: null,
  population: null,
};

/** The at-large member of the Milwaukee board of school directors (119.08(1)(a)). */
export const MILWAUKEE_AT_LARGE: FixtureOffice = {
  ...SCHOOL_BOARD,
  templateKey: 'milwaukee-board-of-school-directors-at-large',
  termYears: 4,
};

/** A member of the Milwaukee board of school directors from an election district (119.08(1)(a)). */
export const MILWAUKEE_DISTRICT: FixtureOffice = {
  ...MILWAUKEE_AT_LARGE,
  templateKey: 'milwaukee-board-of-school-directors-districts',
};

/** The State Superintendent of Public Instruction (Wis. Const. art. X, sec. 1; 8.25(4)(a)). */
export const STATE_SUPERINTENDENT: FixtureOffice = {
  templateKey: 'state-superintendent-of-public-instruction',
  officeTypeId: 'state-education-board',
  jurisdictionKind: 'state',
  schedule: 'wi_school_superintendent',
  trackSet: 'wi_school_spring',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
