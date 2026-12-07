// The Massachusetts school and education offices the family's tests run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A town's school committee: chosen at the town's annual election (M.G.L. c. 41, § 1). */
export const TOWN_SCHOOL_COMMITTEE: FixtureOffice = {
  templateKey: 'school-committee-1',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'ma_school_unit',
  trackSet: 'ma_school_local',
  termYears: null,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: null,
  population: null,
};

/** A regional school district committee: chosen as the regional agreement provides (c. 71, § 14E). */
export const REGIONAL_SCHOOL_COMMITTEE: FixtureOffice = {
  ...TOWN_SCHOOL_COMMITTEE,
  templateKey: 'regional-school-committee-1',
};

/** A city's school committee whose special act fixes its seats (St. 2007, c. 125, § 2). */
export const SPRINGFIELD_SCHOOL_COMMITTEE: FixtureOffice = {
  ...TOWN_SCHOOL_COMMITTEE,
  templateKey: 'springfield-school-committee-at-large',
  termYears: 4,
};
