// The Maine school and education offices the family's tests run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A school administrative district's board of directors: elected at the member towns' elections. */
export const SAD_DIRECTOR: FixtureOffice = {
  templateKey: 'sad-board-of-directors',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'me_school_unit',
  trackSet: 'me_school_local',
  termYears: null,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: null,
  population: null,
};

/** A municipal school committee: elected at the town's annual meeting (20-A M.R.S. 2302). */
export const SCHOOL_COMMITTEE_MEMBER: FixtureOffice = {
  ...SAD_DIRECTOR,
  templateKey: 'school-committee',
};
