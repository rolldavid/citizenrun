// The Oklahoma school offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/**
 * A member of an independent school district's board of education: the fragment's placeholder
 * entry, filed with the county election board in December for the February primary.
 */
export const BOARD_MEMBER: FixtureOffice = {
  templateKey: 'independent-board-of-education',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'ok_school_board',
  trackSet: 'ok_school_nonpartisan',
  termYears: null,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** The State Superintendent of Public Instruction: a partisan state office elected every fourth year. */
export const SUPERINTENDENT: FixtureOffice = {
  templateKey: 'state-superintendent-of-public-instruction',
  officeTypeId: 'state-education-board',
  jurisdictionKind: 'state',
  schedule: 'ok_school_superintendent',
  trackSet: 'ok_school_partisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: true,
  payAnnualCents: null,
  population: null,
};
