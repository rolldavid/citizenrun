// The West Virginia county board of education office the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** The Kanawha County board of education: five members elected at large on primary day. */
export const KANAWHA_BOARD: FixtureOffice = {
  templateKey: 'board-of-education',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'wv_school_board',
  trackSet: 'wv_school_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: '54039',
  partisan: false,
  payAnnualCents: null,
  population: null,
};
