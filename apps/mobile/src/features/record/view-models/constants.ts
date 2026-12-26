import type { Href } from '@/lib/view-models/common.types';

export const REPORT_NOTE_MAX = 1000; // E-REC-05
export const REPORT_SOURCE_MAX = 200; // E-REC-05
export const RECORD_VOTES_PAGE_SIZE = 20; // E-REC-02, E-REC-16
export const RECENT_VOTES = 3; // the newest votes the Record section shows of E-REC-16
export const QUOTES_PAGE_SIZE = 20; // E-REC-08
export const REPLY_MAX_CHARS = 500; // E-REC-09
export const REPLY_MAX_LINE_BREAKS = 5; // E-REC-09
export const RECORD_METHOD_HREF = '/how-we-count#record'; // SCR-how-we-count
export const RECORD_COVERAGE_HREF = '/how-we-count#coverage'; // SCR-how-we-count

/** Where a topic's list of committees stands, with its bases. */
export function topicListHref(issueId: string): Href {
  return '/how-we-count#topic-' + issueId; // SCR-how-we-count
}
export const EXECUTIVE_ACTIONS_PAGE_SIZE = 20; // E-REC-12
