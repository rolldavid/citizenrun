// The Kansas school offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A member of a unified school district's board of education: seven members, four-year terms. */
export const BOARD_MEMBER: FixtureOffice = {
  templateKey: 'board-of-education',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'ks_school_board',
  trackSet: 'ks_school_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A community college trustee on the statute's six-member board. */
export const COLLEGE_TRUSTEE: FixtureOffice = {
  templateKey: 'community-college-board-of-trustees',
  officeTypeId: 'community-college-board',
  jurisdictionKind: 'school_district',
  schedule: 'ks_school_college',
  trackSet: 'ks_school_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

function stateBoard(position: number): FixtureOffice {
  return {
    templateKey: `state-board-of-education-district-${String(position)}`,
    officeTypeId: 'state-education-board',
    jurisdictionKind: 'state',
    schedule: 'ks_school_state_board',
    trackSet: 'ks_school_state_partisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: null,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** The member for position 1: the odd-numbered positions are elected in 2022, 2026, 2030. */
export const STATE_BOARD_DISTRICT_1: FixtureOffice = stateBoard(1);
/** The member for position 2: the even-numbered positions are elected in 2024, 2028. */
export const STATE_BOARD_DISTRICT_2: FixtureOffice = stateBoard(2);
