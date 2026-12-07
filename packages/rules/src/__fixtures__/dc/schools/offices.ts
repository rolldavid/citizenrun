// The District of Columbia State Board of Education offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

function wardMember(ward: number): FixtureOffice {
  return {
    templateKey: `state-board-of-education-ward-${String(ward)}`,
    officeTypeId: 'state-education-board',
    jurisdictionKind: 'city',
    schedule: 'dc_school_sboe',
    trackSet: 'dc_school_nonpartisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: '11001',
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

/** The at-large member, elected by the voters of the whole District. */
export const SBOE_AT_LARGE: FixtureOffice = {
  templateKey: 'state-board-of-education-at-large',
  officeTypeId: 'state-education-board',
  jurisdictionKind: 'state',
  schedule: 'dc_school_sboe',
  trackSet: 'dc_school_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** Ward members: wards 1, 3, 5 and 6 are elected in non-presidential years, 2, 4, 7 and 8 with the at-large member. */
export const SBOE_WARD_1 = wardMember(1);
export const SBOE_WARD_2 = wardMember(2);
export const SBOE_WARD_3 = wardMember(3);
export const SBOE_WARD_4 = wardMember(4);
export const SBOE_WARD_6 = wardMember(6);
export const SBOE_WARD_8 = wardMember(8);
