// The Secretary of State's filings list's status labels (PIPE-filings). The list has no status
// column: a row's presence is a filing made with the Secretary of State, `filed`. Its Withdrawn
// and Disqualified columns mark a candidacy that ended; each marked cell is the label
// `<column>: <value>`. A label the list gains later is never defaulted.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import type { StatusMap } from '../../status-map.ts';

/** A row's status with no marked flag: presence on the list of filings with the Secretary of State. */
export const KY_SOS_STATEWIDE_PRESENCE: CandidacyStatusFromFiling = 'filed';

/** The marked flags' labels, lower-cased. */
export const KY_SOS_STATEWIDE_STATUS_MAP: StatusMap = new Map<string, CandidacyStatusFromFiling>([
  ['withdrawn: yes', 'withdrawn'],
  ['disqualified: yes', 'disqualified'],
]);
