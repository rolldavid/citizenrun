// The court offices Tennessee's courts fixtures run the module on, as data/templates/tn/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A judge of the Shelby County Circuit Court. */
export const SHELBY_CIRCUIT_JUDGE: FixtureOffice = {
  templateKey: 'shelby-circuit-court-judge',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  partisan: null,
  population: null,
  schedule: 'tn_court_shelby',
  trackSet: 'tn_court_shelby',
};

/** A judge of the Shelby County General Sessions Criminal Court. */
export const SHELBY_SESSIONS_CRIMINAL_JUDGE: FixtureOffice = {
  templateKey: 'shelby-general-sessions-criminal-judge',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  partisan: null,
  population: null,
  schedule: 'tn_court_shelby',
  trackSet: 'tn_court_shelby',
};

/** A justice of the Supreme Court: retention by the voters of the state. */
export const SUPREME_COURT_JUSTICE: FixtureOffice = {
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: null,
  population: null,
  schedule: 'tn_court_retention',
  trackSet: 'tn_court_retention',
};

/** A judge of the Court of Appeals: retention by the voters of the state. */
export const COURT_OF_APPEALS_JUDGE: FixtureOffice = {
  templateKey: 'court-of-appeals-judge',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: null,
  population: null,
  schedule: 'tn_court_retention',
  trackSet: 'tn_court_retention',
};

/** A judge of the Court of Criminal Appeals: retention by the voters of the state. */
export const COURT_OF_CRIMINAL_APPEALS_JUDGE: FixtureOffice = {
  templateKey: 'court-of-criminal-appeals-judge',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: null,
  population: null,
  schedule: 'tn_court_retention',
  trackSet: 'tn_court_retention',
};
