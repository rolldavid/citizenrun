// The New Hampshire school offices the family's fixtures and tests run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A school district's board on the default election day (Alton School District, Belknap). */
export const SCHOOL_BOARD: FixtureOffice = {
  templateKey: 'school-board',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'nh_school_annual',
  trackSet: 'nh_school_declaration',
  termYears: 3,
  staggerGroup: null,
  countyGeoid: '33001',
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** The Oyster River Cooperative School District's board (Strafford). */
export const OYSTER_RIVER_BOARD: FixtureOffice = {
  ...SCHOOL_BOARD,
  templateKey: 'oyster-river-cooperative-school-board',
  countyGeoid: '33017',
};

/** A city school district's board: the date its charter or special act sets. */
export const CITY_BOARD: FixtureOffice = {
  ...SCHOOL_BOARD,
  templateKey: 'city-school-board',
  schedule: 'nh_school_local',
  trackSet: 'nh_school_local',
  termYears: null,
  partisan: null,
  countyGeoid: '33013',
};
