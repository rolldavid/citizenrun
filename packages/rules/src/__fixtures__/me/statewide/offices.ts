// The statewide family's offices the Maine fixtures run the part on, as data/templates/me/statewide.yaml
// writes them: every one on the June primary and the November general, with the nomination tracks.
// Not a fixture file; the fixtures import it.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['cases'][number]['office'];

function office(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    partisan: true,
    schedule: 'me_primary_general',
    trackSet: 'me_nomination',
  };
}

/** Elected in 2022 and every four years after. */
export const GOVERNOR = office('governor', 'governor');
/** Elected in 2024 and 2026 (each seat every six years). */
export const US_SENATE = office('us-senate', 'us-senate');
/** Every even year. */
export const US_HOUSE = office('us-house', 'us-house');
/** Every even year. */
export const STATE_SENATE = office('state-senate', 'state-senate');
/** Every even year. */
export const STATE_HOUSE = office('state-house', 'state-house');
