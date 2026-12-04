// North Carolina's status labels (PIPE-filings). The State Board's candidate file has no status
// column (its layout file lists none), so a row's presence on the list is its status:
// PRESENCE_STATUS.NC, `filed`. The map stays empty; a status column the file gains later is mapped
// here by meaning, label by label, never defaulted.
import type { StatusMap } from '../../status-map.ts';

/** The labels of the file's status column, by meaning; empty because the file has none. */
export const NC_STATUS_MAP: StatusMap = new Map();
