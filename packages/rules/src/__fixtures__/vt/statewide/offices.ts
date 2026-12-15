// The statewide family's offices the Vermont fixtures run the part on, as
// data/templates/vt/statewide.yaml writes them: every one on the August primary and the November
// general, with the partisan tracks. Not a fixture file; the fixtures import it.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['cases'][number]['office'];

function office(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    partisan: true,
    schedule: 'vt_primary_general',
    trackSet: 'vt_partisan',
  };
}

export const GOVERNOR = office('governor', 'governor');
export const LIEUTENANT_GOVERNOR = office('lieutenant-governor', 'statewide-executive-other');
export const SECRETARY_OF_STATE = office('secretary-of-state', 'secretary-of-state');
export const TREASURER = office('treasurer', 'state-treasurer');
export const ATTORNEY_GENERAL = office('attorney-general', 'attorney-general');
export const US_SENATE = office('us-senate', 'us-senate');
export const US_HOUSE = office('us-house', 'us-house');
export const STATE_SENATE = office('state-senate', 'state-senate');
export const STATE_HOUSE = office('state-house', 'state-house');

/** Every office of the family that files on the partisan tracks. */
export const PARTISAN_OFFICES: readonly FixtureOffice[] = [
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  SECRETARY_OF_STATE,
  TREASURER,
  ATTORNEY_GENERAL,
  US_SENATE,
  US_HOUSE,
  STATE_SENATE,
  STATE_HOUSE,
];
