// The county clerk filings list's status labels (PIPE-filings). The list has no status column: a
// row's presence is a filing made with a county clerk, `filed`. Its Withdrawn, Disqualified and
// Deceased columns mark a candidacy that ended; each marked cell is the label `<column>: <value>`.
// A deceased candidate's candidacy has ended, so it maps to `withdrawn` (LR-1 has no value of its
// own for it). A label the list gains later is never defaulted.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import type { StatusMap } from '../../status-map.ts';

/** A row's status with no marked flag: presence on the list of filings with the county clerks. */
export const KY_SOS_PRESENCE: CandidacyStatusFromFiling = 'filed';

/** The marked flags' labels, lower-cased. */
export const KY_SOS_STATUS_MAP: StatusMap = new Map<string, CandidacyStatusFromFiling>([
  ['withdrawn: yes', 'withdrawn'],
  ['disqualified: yes', 'disqualified'],
  ['deceased: yes', 'withdrawn'],
]);
