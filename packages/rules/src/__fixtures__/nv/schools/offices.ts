// The Nevada board offices the school and education family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** The Clark County School District's elected trustees: seven districts, four-year terms. */
export const CLARK_TRUSTEES: FixtureOffice = {
  templateKey: 'clark-county-school-district-trustees',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'nv_school_trustee',
  trackSet: 'nv_school_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: '32003',
  partisan: false,
  payAnnualCents: 900000,
  population: null,
};

/** The State Board of Education's member for District 1. */
export const STATE_BOARD_DISTRICT_1: FixtureOffice = {
  templateKey: 'state-board-of-education-district-1',
  officeTypeId: 'state-education-board',
  jurisdictionKind: 'state',
  schedule: 'nv_school_state_board',
  trackSet: 'nv_school_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** The Board of Regents' member for District 1 (elected 2024 under the thirteen-district text). */
export const REGENTS_DISTRICT_1: FixtureOffice = {
  templateKey: 'board-of-regents-district-1',
  officeTypeId: 'university-regent',
  jurisdictionKind: 'state',
  schedule: 'nv_school_regents',
  trackSet: 'nv_school_nonpartisan',
  termYears: null,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** The Board of Regents' member for District 2 (elected 2026). */
export const REGENTS_DISTRICT_2: FixtureOffice = {
  ...REGENTS_DISTRICT_1,
  templateKey: 'board-of-regents-district-2',
};
