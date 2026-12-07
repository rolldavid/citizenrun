// The statewide family's offices the Pennsylvania fixtures run the part on, as
// data/templates/pa/statewide.yaml writes them: every one on the general primary and the general
// election, with the partisan tracks. Not a fixture file; the fixtures import it.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['cases'][number]['office'];

function office(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    partisan: true,
    schedule: 'pa_primary_general',
    trackSet: 'pa_partisan',
  };
}

/** Elected in 2018, 2022, 2026. */
export const GOVERNOR = office('governor', 'governor');
/** Nominated at its own primary, elected jointly with the Governor. */
export const LIEUTENANT_GOVERNOR = office('lieutenant-governor', 'statewide-executive-other');
/** Elected in 2020, 2024, 2028. */
export const ATTORNEY_GENERAL = office('attorney-general', 'attorney-general');
/** Elected in 2020, 2024, 2028. */
export const AUDITOR_GENERAL = office('auditor-general', 'statewide-executive-other');
/** Elected in 2020, 2024, 2028. */
export const STATE_TREASURER = office('state-treasurer', 'state-treasurer');
/** Elected in 2018 and 2024 (each seat every six years). */
export const US_SENATE = office('us-senate', 'us-senate');
/** Every even year. */
export const US_HOUSE = office('us-house', 'us-house');
/** Half the districts every even year. */
export const STATE_SENATE = office('state-senate', 'state-senate');
/** Every even year. */
export const STATE_HOUSE = office('state-house', 'state-house');
