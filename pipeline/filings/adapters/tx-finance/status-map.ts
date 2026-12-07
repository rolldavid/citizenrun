// The Texas Ethics Commission's filer index has no status column: a candidate filer with an open
// campaign treasurer appointment is a registered campaign, so presence is `committee_registered`.
// An appointment the Commission has ended is no longer a registration and gives no row (its key
// leaves the snapshot); it is never mapped to a status.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import type { StatusMap } from '../../status-map.ts';

/** The status of every row of the index. */
export const TX_FINANCE_PRESENCE_STATUS: CandidacyStatusFromFiling = 'committee_registered';

/** The labels of a status column; empty because the index has none. */
export const TX_FINANCE_STATUS_MAP: StatusMap = new Map();
