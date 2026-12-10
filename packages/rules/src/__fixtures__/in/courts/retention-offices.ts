// The court office the retention statement fixtures add to offices.ts, as
// data/templates/in/courts.yaml writes it.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** The judges of the Marion Superior Court: retention by the voters of the county. */
export const MARION_SUPERIOR_JUDGE: FixtureOffice = {
  templateKey: 'marion-superior-court',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: null,
  population: null,
  schedule: 'in_court_local_retention',
  trackSet: 'in_court_marion_retention',
};
