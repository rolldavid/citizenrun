// West Virginia's status and party labels (PIPE-filings). The Secretary of State's candidate listing
// has no status column: it lists the candidates who filed for the election it shows, on its
// "Regular Candidates" and "Write-In Candidates" tabs, so a row's presence on either is its status,
// `filed`. Neither tab marks a withdrawal. A label the list gains later is never defaulted.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { filingParty } from '../../status-map.ts';

/** A row's status: presence on the listing of candidates who filed. */
export const WV_SOS_PRESENCE_STATUS: CandidacyStatusFromFiling = 'filed';

/** The party key of a list's party cell through `filingParty` (`DEMOCRAT`, `NON-PARTISAN`, `MOUNTAIN`); null for an empty cell. */
export function wvParty(label: string): string | null {
  return filingParty(label);
}
