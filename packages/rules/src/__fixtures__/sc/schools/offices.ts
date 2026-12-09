// The South Carolina school offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A Charleston County School District trustee: a nonpartisan statement of candidacy. */
export const CHARLESTON_TRUSTEE: FixtureOffice = {
  templateKey: 'charleston-board-of-trustees',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'sc_school_general',
  trackSet: 'sc_school_statement',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** The State Superintendent of Education: party primaries or a nominating petition. */
export const SUPERINTENDENT: FixtureOffice = {
  templateKey: 'state-superintendent-of-education',
  officeTypeId: 'state-education-board',
  jurisdictionKind: 'state',
  schedule: 'sc_school_partisan',
  trackSet: 'sc_school_partisan',
  termYears: 4,
  staggerGroup: 'A',
  countyGeoid: null,
  partisan: true,
  payAnnualCents: null,
  population: null,
};
