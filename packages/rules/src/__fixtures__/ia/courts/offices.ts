// The court offices Iowa's courts fixtures run the part on, as data/templates/ia/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A justice of the Supreme Court, retained by the electors of the state at large. */
export const SUPREME_COURT_JUSTICE: FixtureOffice = {
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'ia_court_retention',
  trackSet: 'ia_court_retention',
};

/** A judge of the Court of Appeals, retained by the electors of the state at large. */
export const COURT_OF_APPEALS_JUDGE: FixtureOffice = {
  templateKey: 'court-of-appeals-judge',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'ia_court_retention',
  trackSet: 'ia_court_retention',
};

export const COURT_OFFICES: readonly FixtureOffice[] = [
  SUPREME_COURT_JUSTICE,
  COURT_OF_APPEALS_JUDGE,
];
