// The courts family's one elected office, as data/templates/ri/courts.yaml writes it: Tiverton's
// judge of probate, partisan, on the biennial November election. Not a fixture file; the fixtures
// import it.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['cases'][number]['office'];

export const TIVERTON_PROBATE: FixtureOffice = {
  templateKey: 'tiverton-probate-judge',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'township',
  partisan: true,
  schedule: 'ri_court_probate',
  trackSet: 'ri_court_probate',
};
