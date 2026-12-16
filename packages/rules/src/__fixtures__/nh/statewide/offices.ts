// The statewide family's offices the New Hampshire fixtures run the part on, as
// data/templates/nh/statewide.yaml writes them (the Executive Council's district entries are held
// for now and run on the same tracks): every one on the state primary and the state general
// election, with the partisan tracks. Not a fixture file; the fixtures import it.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['cases'][number]['office'];

function office(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    partisan: true,
    schedule: 'nh_state',
    trackSet: 'nh_partisan',
  };
}

export const GOVERNOR = office('governor', 'governor');
export const EXECUTIVE_COUNCILOR = office(
  'executive-council-district-1',
  'statewide-executive-other',
);
export const US_SENATE = office('us-senate', 'us-senate');
export const US_HOUSE = office('us-house', 'us-house');
export const STATE_SENATE = office('state-senate', 'state-senate');
export const STATE_HOUSE = office('state-house', 'state-house');

/** Every office of the family that files on the partisan tracks. */
export const PARTISAN_OFFICES: readonly FixtureOffice[] = [
  GOVERNOR,
  EXECUTIVE_COUNCILOR,
  US_SENATE,
  US_HOUSE,
  STATE_SENATE,
  STATE_HOUSE,
];
