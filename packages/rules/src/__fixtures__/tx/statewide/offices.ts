// The offices the statewide family's Texas fixtures ask about: the statewide offices the family's
// fragment adds, stating only the keys the module reads (fixtureOffice). Not a fixture file; the
// fixtures import it.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOfficeRef = RulesFixture['cases'][number]['office'];

/** The Commissioner of Agriculture: elected for four years (Agric. Code § 11.004). */
export const AGRICULTURE_COMMISSIONER: FixtureOfficeRef = {
  templateKey: 'agriculture-commissioner',
  officeTypeId: 'statewide-executive-other',
  jurisdictionKind: 'state',
  partisan: true,
  schedule: 'tx_state_general',
  trackSet: 'tx_partisan',
};

/** A Railroad Commissioner: one of three, one elected every two years (Const. art. 16, § 30(b)). */
export const RAILROAD_COMMISSIONER: FixtureOfficeRef = {
  templateKey: 'railroad-commissioner',
  officeTypeId: 'oil-gas-land-commission',
  jurisdictionKind: 'state',
  partisan: true,
  schedule: 'tx_state_general',
  trackSet: 'tx_partisan',
};
