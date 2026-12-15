// The Arkansas school board office the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A member of a school district board of directors: a petition filed with the county clerk. */
export const BOARD_MEMBER: FixtureOffice = {
  templateKey: 'board-of-directors',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'ar_school_board',
  trackSet: 'ar_school_petition',
  termYears: null,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
