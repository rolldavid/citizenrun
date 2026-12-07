// The Pennsylvania school director office the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A board of nine school directors elected at large (the template's default entry). */
export const SCHOOL_DIRECTORS: FixtureOffice = {
  templateKey: 'school-directors',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'pa_school_municipal',
  trackSet: 'pa_school_cross_file',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: true,
  payAnnualCents: null,
  population: null,
};
