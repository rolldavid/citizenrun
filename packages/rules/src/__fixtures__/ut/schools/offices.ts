// The Utah school and education offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

function stateBoardDistrict(n: number): FixtureOffice {
  return {
    templateKey: `state-board-of-education-district-${String(n)}`,
    officeTypeId: 'state-education-board',
    jurisdictionKind: 'state',
    schedule: 'ut_school_state_board',
    trackSet: 'ut_school_state_board',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: null,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** State Board of Education District 1: elected at the 2022 general and every fourth year after. */
export const STATE_BOARD_DISTRICT_1: FixtureOffice = stateBoardDistrict(1);
/** State Board of Education District 3: elected at the 2024 general and every fourth year after. */
export const STATE_BOARD_DISTRICT_3: FixtureOffice = stateBoardDistrict(3);

/** A local board of education: its placeholder office, elected at each regular general election. */
export const LOCAL_BOARD: FixtureOffice = {
  templateKey: 'local-board-of-education',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'ut_school_board',
  trackSet: 'ut_school_nonpartisan',
  termYears: null,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
