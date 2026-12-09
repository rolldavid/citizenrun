// The court offices Maryland's courts fixtures run the part on, as data/templates/md/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A judge of the Circuit Court for Montgomery County. */
export const CIRCUIT_JUDGE: FixtureOffice = {
  templateKey: 'circuit-judge-montgomery',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  partisan: false,
  population: null,
  schedule: 'md_court_circuit',
  trackSet: 'md_court_candidate',
};

/** A judge of the Orphans' Court for Allegany County. */
export const ORPHANS_COURT_JUDGE: FixtureOffice = {
  templateKey: 'orphans-court-judge-allegany',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  partisan: true,
  population: null,
  schedule: 'md_court_orphans',
  trackSet: 'md_court_candidate',
};

/** The justice of the Supreme Court of Maryland from the Seventh Appellate Judicial Circuit. */
export const SUPREME_COURT_JUSTICE: FixtureOffice = {
  templateKey: 'supreme-court-justice-7',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'md_court_appellate',
  trackSet: 'md_court_retention',
};

/** The judges of the Appellate Court of Maryland elected by the voters of the entire State. */
export const APPELLATE_JUDGE_AT_LARGE: FixtureOffice = {
  templateKey: 'appellate-court-judge-at-large',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'md_court_appellate',
  trackSet: 'md_court_retention',
};
