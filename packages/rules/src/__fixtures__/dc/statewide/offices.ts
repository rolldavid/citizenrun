// The statewide family's offices the District of Columbia fixtures run the part on, as
// data/templates/dc/statewide.yaml writes them (the shadow delegation as its held entries write it):
// each on its June primary and November general, with the primary, general and write-in tracks.
// Not a fixture file; the fixtures import it.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['cases'][number]['office'];

function office(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  staggerGroup: string | null = null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    partisan: true,
    schedule,
    trackSet: 'dc_partisan',
    staggerGroup,
  };
}

/** A Council ward seat of wards 1, 3, 5 and 6: 2022, 2026 and every fourth year. */
export const COUNCIL_WARD_A = office('council-ward', 'state-senate', 'dc_council_ward', 'A');
/** A Council ward seat of wards 2, 4, 7 and 8: 2024, 2028 and every fourth year. */
export const COUNCIL_WARD_B = office('council-ward', 'state-senate', 'dc_council_ward', 'B');
/** The at-large Council members: two seats every even year. */
export const COUNCIL_AT_LARGE = office('council-at-large', 'state-senate', 'dc_council_at_large');
/** The Chairman of the Council: 2022, 2026 and every fourth year. */
export const COUNCIL_CHAIR = office('council-chair', 'state-senate', 'dc_council_chair');
/** The Mayor (the municipal family's held `statewide` entry): 2022, 2026 and every fourth year. */
export const MAYOR = office('dc-mayor', 'mayor', 'dc_mayor');
/** The Attorney General: 2022, 2026 and every fourth year. */
export const ATTORNEY_GENERAL = office(
  'attorney-general',
  'attorney-general',
  'dc_attorney_general',
);
/** The Delegate to the House of Representatives: every even year. */
export const DELEGATE = office('us-house', 'us-house', 'dc_delegate');
/** The shadow Senators: one seat in 2024, the other in 2026, each every sixth year. */
export const SHADOW_SENATORS = office('shadow-senators', 'statewide-executive-other', 'dc_shadow');
/** The shadow Representative: every even year. */
export const SHADOW_REPRESENTATIVE = office(
  'shadow-representative',
  'statewide-executive-other',
  'dc_shadow_representative',
);
