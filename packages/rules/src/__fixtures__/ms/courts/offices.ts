// The court offices Mississippi's courts fixtures run the part on, as data/templates/ms/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A judge of the First Circuit Court District, elected with the circuit and chancery judges. */
export const CIRCUIT_FIRST: FixtureOffice = {
  templateKey: 'circuit-judge-district-1',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'ms_court_trial',
  trackSet: 'ms_court_nonpartisan',
};

/** A justice of the Supreme Court from the First District (Position 3 was elected in 2024). */
export const SUPREME_FIRST: FixtureOffice = {
  templateKey: 'supreme-court-justice-district-1',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'ms_court_appellate',
  trackSet: 'ms_court_nonpartisan',
};

/** A justice of the Supreme Court from the Second District (Position 1 was elected in 2026). */
export const SUPREME_SECOND: FixtureOffice = {
  templateKey: 'supreme-court-justice-district-2',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'ms_court_appellate',
  trackSet: 'ms_court_nonpartisan',
};
