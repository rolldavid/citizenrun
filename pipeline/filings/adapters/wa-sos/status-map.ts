// VoteWA's two status columns mapped to LR-1 values. Each label is added from the list itself,
// with its meaning; a label the map lacks throws UnmappedStatusError and is never defaulted.
import type { StatusMap } from '../../status-map.ts';

/**
 * The `Status` column's labels, keyed by the label trimmed and lower-cased. Mapped by meaning:
 * a label saying the candidate withdrew is `withdrawn`; disqualified, rejected or not qualified is
 * `disqualified`; advanced to the general election is `advanced`; certified to the ballot is
 * `on_ballot`; qualified is `qualified`; filed or active and not yet certified is `filed`. A label
 * saying the candidate did not advance is `on_ballot`: `lost` comes only from certified results
 * (LR-1). Empty until a list has been read: no label is written from anywhere but the list.
 */
export const WA_STATUS_MAP: StatusMap = new Map();

/**
 * The `Election Status` column's labels, mapped by the same meanings as `WA_STATUS_MAP`. An empty
 * value is not a label and adds nothing; a row's status is `combineStatuses` of its two mapped
 * values. Empty until a list has been read.
 */
export const WA_ELECTION_STATUS_MAP: StatusMap = new Map();
