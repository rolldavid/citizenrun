// The court offices West Virginia's courts fixtures run the part on, as data/templates/wv/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A justice of the Supreme Court of Appeals, voted on statewide. */
export const SUPREME_JUSTICE: FixtureOffice = {
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'wv_court_supreme',
  trackSet: 'wv_court_nonpartisan',
};

/** A judge of the Intermediate Court of Appeals, voted on statewide. */
export const APPEALS_JUDGE: FixtureOffice = {
  templateKey: 'intermediate-court-of-appeals-judge',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'wv_court_appeals',
  trackSet: 'wv_court_nonpartisan',
};

/** A judge of the circuit court of the Eighth Judicial Circuit (Kanawha County). */
export const EIGHTH_CIRCUIT_JUDGE: FixtureOffice = {
  templateKey: 'circuit-judge-8',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'wv_court_circuit',
  trackSet: 'wv_court_nonpartisan',
};

/** A family court judge of the Eleventh Family Court Circuit (Kanawha County). */
export const ELEVENTH_FAMILY_JUDGE: FixtureOffice = {
  templateKey: 'family-court-judge-11',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'wv_court_family',
  trackSet: 'wv_court_nonpartisan',
};

/** A magistrate of Kanawha County. */
export const KANAWHA_MAGISTRATE: FixtureOffice = {
  templateKey: 'magistrate-kanawha',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  partisan: false,
  population: null,
  schedule: 'wv_court_magistrate',
  trackSet: 'wv_court_nonpartisan',
};
