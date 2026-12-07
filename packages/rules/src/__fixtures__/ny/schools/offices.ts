// The New York school board offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A union free or central school district's board (the template's placeholder entry). */
export const UNION_FREE_BOARD: FixtureOffice = {
  templateKey: 'board-of-education',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'ny_school_annual',
  trackSet: 'ny_school_board_petition',
  termYears: null,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A small city school district's board (the template's placeholder entry). */
export const CITY_BOARD: FixtureOffice = {
  templateKey: 'city-board-of-education',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'ny_school_annual',
  trackSet: 'ny_school_city_petition',
  termYears: null,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
