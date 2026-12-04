// The court offices Utah's courts fixtures run the part on, as data/templates/ut/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A justice of the Supreme Court, retained by the voters of the whole state. */
export const SUPREME_COURT_JUSTICE: FixtureOffice = {
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'ut_court_retention',
  trackSet: 'ut_court_retention',
};

/** A judge of the district court of the Third Judicial District, retained by the district's voters. */
export const DISTRICT_COURT_JUDGE: FixtureOffice = {
  templateKey: 'district-court-judge-3',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'ut_court_retention',
  trackSet: 'ut_court_retention',
};
