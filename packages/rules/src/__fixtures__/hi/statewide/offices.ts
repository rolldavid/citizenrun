// The statewide family's offices the Hawaii fixtures run the part on, as
// data/templates/hi/statewide.yaml writes them. Not a fixture file; the fixtures import it.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['cases'][number]['office'];

function office(
  templateKey: string,
  officeTypeId: string,
  partisan: boolean,
  schedule: string,
  trackSet: string,
  staggerGroup: string | null = null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    partisan,
    schedule,
    trackSet,
    staggerGroup,
  };
}

function partisan(
  templateKey: string,
  officeTypeId: string,
  staggerGroup: string | null = null,
): FixtureOffice {
  const schedule = officeTypeId === 'state-senate' ? 'hi_senate' : 'hi_primary_general';
  return office(templateKey, officeTypeId, true, schedule, 'hi_partisan', staggerGroup);
}

/** Elected in 2022 and every four years after. */
export const GOVERNOR = partisan('governor', 'governor');
/** Elected with the Governor. */
export const LIEUTENANT_GOVERNOR = partisan('lieutenant-governor', 'statewide-executive-other');
/** Elected in 2022 and 2024 (each seat every six years). */
export const US_SENATE = partisan('us-senate', 'us-senate');
/** Every even year. */
export const US_HOUSE = partisan('us-house', 'us-house');
/** Group A: elected in 2022, 2026 and 2030. */
export const STATE_SENATE_A = partisan('state-senate', 'state-senate', 'A');
/** Group B: elected in 2022, 2024 and 2028. */
export const STATE_SENATE_B = partisan('state-senate', 'state-senate', 'B');
/** Every even year. */
export const STATE_HOUSE = partisan('state-house', 'state-house');
/** The Maui resident trustee: 2022 and every four years after. */
export const OHA_MAUI = office(
  'oha-trustee-maui-resident',
  'statewide-executive-other',
  false,
  'hi_oha',
  'hi_nonpartisan',
);
/** The Kauai resident trustee: 2024 and every four years after. */
export const OHA_KAUAI = office(
  'oha-trustee-kauai-resident',
  'statewide-executive-other',
  false,
  'hi_oha',
  'hi_nonpartisan',
);
