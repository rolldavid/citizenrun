// The Nebraska school and education offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A member of a Class I, II or III board of education: papers filed with the county. */
export const SCHOOL_BOARD_MEMBER: FixtureOffice = {
  templateKey: 'board-of-education',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'ne_school_board',
  trackSet: 'ne_school_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A regent of the University of Nebraska from `district`: papers filed with the Secretary of State. */
export function regent(district: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8): FixtureOffice {
  return {
    templateKey: `regent-district-${String(district)}`,
    officeTypeId: 'university-regent',
    jurisdictionKind: 'state',
    schedule: 'ne_school_regent',
    trackSet: 'ne_school_state_nonpartisan',
    termYears: 6,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

/** A member of the State Board of Education from `district`: papers filed with the Secretary of State. */
export function stateBoard(district: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8): FixtureOffice {
  return {
    templateKey: `state-board-of-education-district-${String(district)}`,
    officeTypeId: 'state-education-board',
    jurisdictionKind: 'state',
    schedule: 'ne_school_state_board',
    trackSet: 'ne_school_state_nonpartisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

/**
 * A member of an educational service unit board (the type's placeholder entry): papers for the
 * general election ballot alone, filed with the Secretary of State.
 */
export const ESU_BOARD_MEMBER: FixtureOffice = {
  templateKey: 'esu-board',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'ne_school_esu',
  trackSet: 'ne_school_general_filing',
  termYears: null,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
