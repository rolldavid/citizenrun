// The Mississippi school board offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A county board of education member: petition filed with the county election commissioners. */
export const COUNTY_BOARD_MEMBER: FixtureOffice = {
  templateKey: 'county-board-of-education',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'ms_school_board',
  trackSet: 'ms_school_county_board',
  termYears: 6,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A consolidated school district trustee: petition filed with the county registrar. */
export const CONSOLIDATED_TRUSTEE: FixtureOffice = {
  templateKey: 'consolidated-board-of-trustees',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'ms_school_board',
  trackSet: 'ms_school_trustee',
  termYears: 5,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
