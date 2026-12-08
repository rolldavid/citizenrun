// The Missouri school and education offices the family's fixtures and tests run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A seven-director district's board member, elected at the general municipal election each April. */
export const SCHOOL_BOARD: FixtureOffice = {
  templateKey: 'board-of-education',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'mo_school_april',
  trackSet: 'mo_school_declaration',
  termYears: 3,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};

/** A district lying mostly in St. Charles County (RSMo 162.082). */
export const SCHOOL_BOARD_ST_CHARLES: FixtureOffice = {
  ...SCHOOL_BOARD,
  templateKey: 'board-of-education-st-charles-county',
  schedule: 'mo_school_st_charles',
  termYears: 4,
  countyGeoid: '29183',
};

/** A community college trustee elected at large, with no result-derived cycle. */
export const TRUSTEE: FixtureOffice = {
  ...SCHOOL_BOARD,
  templateKey: 'board-of-trustees',
  officeTypeId: 'community-college-board',
  schedule: 'mo_school_april_cycle',
  termYears: 6,
};

/** The Pemiscot County special school district's board member. */
export const SPECIAL_BOARD: FixtureOffice = {
  ...SCHOOL_BOARD,
  templateKey: 'special-board-of-education',
  countyGeoid: '29155',
};

/** A St. Louis City School District board member (RSMo 162.601, 162.603). */
export const ST_LOUIS_BOARD: FixtureOffice = {
  ...SCHOOL_BOARD,
  templateKey: 'board-of-education-st-louis-city',
  schedule: 'mo_school_april_cycle',
  trackSet: 'mo_school_st_louis_petition',
  termYears: 4,
  countyGeoid: '29510',
};

/** A Kansas City 33 School District board member, subdistrict and at large (RSMo 162.492). */
export const KANSAS_CITY_SUBDISTRICT: FixtureOffice = {
  ...SCHOOL_BOARD,
  templateKey: 'board-of-education-kansas-city-subdistrict',
  schedule: 'mo_school_charter_date',
  trackSet: 'mo_school_kansas_city',
  termYears: 4,
  partisan: false,
  countyGeoid: '29095',
};
export const KANSAS_CITY_AT_LARGE: FixtureOffice = {
  ...KANSAS_CITY_SUBDISTRICT,
  templateKey: 'board-of-education-kansas-city-at-large',
};
