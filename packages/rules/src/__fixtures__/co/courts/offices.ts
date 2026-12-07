// The court offices Colorado's courts fixtures run the part on, as data/templates/co/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A justice of the Supreme Court, retained by the electors of the state at large. */
export const SUPREME_COURT_JUSTICE: FixtureOffice = {
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'co_court_retention',
  trackSet: 'co_court_retention',
};

/** A judge of the district court of the Second Judicial District, retained by the district's electors. */
export const DISTRICT_COURT_JUDGE: FixtureOffice = {
  templateKey: 'district-court-judge-2',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'co_court_retention',
  trackSet: 'co_court_retention',
};

/** A judge of the El Paso County court, retained by the county's electors. */
export const COUNTY_COURT_JUDGE: FixtureOffice = {
  templateKey: 'county-court-judge-el-paso',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'co_court_retention',
  trackSet: 'co_court_retention',
};

export const COURT_OFFICES: readonly FixtureOffice[] = [
  SUPREME_COURT_JUSTICE,
  DISTRICT_COURT_JUDGE,
  COUNTY_COURT_JUDGE,
];
