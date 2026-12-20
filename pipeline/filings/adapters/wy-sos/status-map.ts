import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { filingParty } from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';

// The rosters give filing and withdrawal dates, with no certification flag.
export const WY_SOS_PRESENCE_STATUS: CandidacyStatusFromFiling = 'filed';
export const WY_SOS_STATUS: StatusMap = new Map<string, CandidacyStatusFromFiling>([
  ['filed', WY_SOS_PRESENCE_STATUS],
  ['withdrawn', 'withdrawn'],
]);

const PARTY_ALIASES = new Map([
  ['CT', 'constitution'],
  ['LBR', 'libertarian'],
]);

export function wyParty(label: string): string | null {
  return filingParty(PARTY_ALIASES.get(label.toUpperCase()) ?? label);
}
