// The Colorado school and education offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A board of education: its placeholder office, elected at each regular biennial school election. */
export const SCHOOL_BOARD: FixtureOffice = {
  templateKey: 'board-of-education',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'co_school_board',
  trackSet: 'co_school_director',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A local college district's board of trustees: its placeholder office. */
export const COLLEGE_BOARD: FixtureOffice = {
  templateKey: 'board-of-trustees',
  officeTypeId: 'community-college-board',
  jurisdictionKind: 'school_district',
  schedule: 'co_school_board',
  trackSet: 'co_school_director',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: null,
  population: null,
};

function regent(seat: string): FixtureOffice {
  return {
    templateKey: `cu-regent-${seat}`,
    officeTypeId: 'university-regent',
    jurisdictionKind: 'state',
    schedule: 'co_school_statewide_board',
    trackSet: 'co_school_statewide_board',
    termYears: 6,
    staggerGroup: null,
    countyGeoid: null,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** Elected in 2022 and every sixth year after: 2028, 2034 (C.R.S. 23-20-102(2)(a)(II)). */
export const REGENT_DISTRICT_1: FixtureOffice = regent('district-1');
/** Elected in 2002 and every sixth year after: 2026, 2032, 2038 (C.R.S. 23-20-102(2)(c)(II)). */
export const REGENT_DISTRICT_2: FixtureOffice = regent('district-2');
/** Elected in 1976 and every sixth year after: 2024, 2030, 2036 (C.R.S. 23-20-102(2)(b)). */
export const REGENT_DISTRICT_3: FixtureOffice = regent('district-3');
/** In the 2002 group with the second district. */
export const REGENT_DISTRICT_6: FixtureOffice = regent('district-6');
/** In the 2002 group with the second district. */
export const REGENT_DISTRICT_7: FixtureOffice = regent('district-7');
