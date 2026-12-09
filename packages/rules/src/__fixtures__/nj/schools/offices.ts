// The New Jersey board of education office the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A board of nine members elected at large for three years (the template's entry). */
export const BOARD_OF_EDUCATION: FixtureOffice = {
  templateKey: 'board-of-education',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'nj_school_annual',
  trackSet: 'nj_school_petition',
  termYears: 3,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
