// The Texas school and education offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

function stateBoardDistrict(n: number): FixtureOffice {
  return {
    templateKey: `state-board-of-education-district-${String(n)}`,
    officeTypeId: 'state-education-board',
    jurisdictionKind: 'state',
    schedule: 'tx_school_sboe',
    trackSet: 'tx_school_sboe_partisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: null,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** State Board of Education District 1: on the Secretary of State's 2024 list, elected every fourth year. */
export const STATE_BOARD_DISTRICT_1: FixtureOffice = stateBoardDistrict(1);
/** State Board of Education District 2: on the Secretary of State's 2026 list, elected every fourth year. */
export const STATE_BOARD_DISTRICT_2: FixtureOffice = stateBoardDistrict(2);
