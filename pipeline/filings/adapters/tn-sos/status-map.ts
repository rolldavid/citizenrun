// Tennessee's status and party labels (PIPE-filings). The Secretary of State's candidate lists have
// no status column: each lists the candidates who completed qualifying for the offices on one
// election's ballot, so a row's presence is its status, `qualified`. A label the list gains later
// is never defaulted.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { filingParty } from '../../status-map.ts';

/** A row's status: presence on the Secretary of State's list of candidates who qualified. */
export const TN_SOS_PRESENCE_STATUS: CandidacyStatusFromFiling = 'qualified';

/** The party key of a list's party cell through `filingParty` (`Republican`, `Democratic`, `Independent`); null for an empty cell. */
export function tnParty(label: string): string | null {
  return filingParty(label);
}
