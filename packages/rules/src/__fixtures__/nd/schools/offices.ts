// The North Dakota school and education offices the family's fixtures run the rules on, with every
// OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

/** The Superintendent of Public Instruction, on the no-party ballot every fourth year from 2024. */
export const SUPERINTENDENT: FixtureOffice = {
  templateKey: 'superintendent-of-public-instruction',
  officeTypeId: 'state-education-board',
  jurisdictionKind: 'state',
  schedule: 'nd_school_superintendent',
  trackSet: 'nd_school_statewide',
  termYears: 4,
  staggerGroup: 'A',
  countyGeoid: null,
  partisan: false,
  payAnnualCents: 15241700,
  population: null,
};

/** The placeholder entry's school board: the board sets its election day each year. */
export const SCHOOL_BOARD: FixtureOffice = {
  templateKey: 'school-board',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'nd_school_board',
  trackSet: 'nd_school_board',
  termYears: 3,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
