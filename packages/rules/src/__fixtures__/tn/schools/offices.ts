// The Tennessee school board offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** The Memphis-Shelby County Schools board: nine members elected by district at the August election. */
export const SHELBY_BOARD: FixtureOffice = {
  templateKey: 'shelby-county-board-of-education',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'tn_school_board',
  trackSet: 'tn_school_nonpartisan',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '47157',
  partisan: null,
  payAnnualCents: null,
  population: null,
};

/** A county board of education with no sourced seat count: the board's placeholder entry. */
export const HAMILTON_BOARD: FixtureOffice = {
  templateKey: 'board-of-education',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'tn_school_board',
  trackSet: 'tn_school_nonpartisan',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '47065',
  partisan: null,
  payAnnualCents: null,
  population: null,
};
