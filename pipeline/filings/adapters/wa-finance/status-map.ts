// The Public Disclosure Commission's candidate status labels (`candidate_committee_status` of its
// Campaign Finance Summary), mapped to LR-1 values by meaning. A finance registration is a
// candidacy fact and nothing more, so a registered or declared campaign is `committee_registered`;
// a campaign the Commission records as withdrawn or discontinued is `withdrawn`, an explicit label.
// A label the map lacks counts the row as an error and is never defaulted.
import type { StatusMap } from '../../status-map.ts';

/** The labels, keyed by the label trimmed and lower-cased, as the dataset wrote them for 2026 to 2030 (read 2026-12-07). */
export const WA_FINANCE_STATUS_MAP: StatusMap = new Map([
  ['candidate registered', 'committee_registered'],
  ['candidate declared', 'committee_registered'],
  ['candidate withdrew', 'withdrawn'],
  ['candidate discontinued campaign', 'withdrawn'],
]);
