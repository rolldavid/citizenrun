// The Vermont school offices the family's fixtures and tests run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A town school district's directors in a district that votes by Australian ballot. */
export const AUSTRALIAN_DIRECTOR: FixtureOffice = {
  templateKey: 'town-school-directors-australian-b',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'vt_school_annual',
  trackSet: 'vt_school_australian',
  termYears: 3,
  staggerGroup: null,
  countyGeoid: '50027',
  partisan: null,
  payAnnualCents: null,
  population: null,
};

/** A town school district's directors nominated and elected from the floor (the default). */
export const FLOOR_DIRECTOR: FixtureOffice = {
  ...AUSTRALIAN_DIRECTOR,
  templateKey: 'town-school-directors-c',
  trackSet: 'vt_school_floor',
  countyGeoid: '50007',
};

/** Rutland City's school commissioners, nominated by papers filed with the City Clerk. */
export const RUTLAND_COMMISSIONER: FixtureOffice = {
  ...AUSTRALIAN_DIRECTOR,
  templateKey: 'rutland-city-school-commissioners',
  trackSet: 'vt_school_rutland_city',
  countyGeoid: '50021',
};

/** A union school district's board: the date its articles of agreement set. */
export const UNION_BOARD: FixtureOffice = {
  ...AUSTRALIAN_DIRECTOR,
  templateKey: 'union-school-board',
  schedule: 'vt_school_local',
  trackSet: 'vt_school_local',
  termYears: null,
  countyGeoid: '50007',
};
