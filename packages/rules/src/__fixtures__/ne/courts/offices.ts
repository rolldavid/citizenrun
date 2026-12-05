// The court offices Nebraska's courts fixtures run the module on, as data/templates/ne/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A judge of the Supreme Court, retained by the voters of a Supreme Court judicial district. */
export const SUPREME_COURT_JUDGE: FixtureOffice = {
  templateKey: 'supreme-court-judge',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'ne_court_retention',
  trackSet: 'ne_court_retention',
};

/** A judge of the district court of Judicial District No. 1, retained by the district's voters. */
export const DISTRICT_COURT_JUDGE: FixtureOffice = {
  templateKey: 'district-court-judge-1',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'ne_court_retention',
  trackSet: 'ne_court_retention',
};
