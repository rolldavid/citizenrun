// The notice adapters' statuses (8.3, PIPE-crawl-candidates). A notice has no status column: the
// status is the stage the page says its list represents, read from the page's title and address
// only, by three rules in order. Never `won` or `lost`, which come only from certified results, and
// never `withdrawn`: a name missing from a later crawl is not a withdrawal (D-328).
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';

/** Presence on a sample ballot, an official ballot or a certified list. */
export const NOTICE_ON_BALLOT = 'on_ballot' satisfies CandidacyStatusFromFiling;
/** Presence on a list of qualified candidates. */
export const NOTICE_QUALIFIED = 'qualified' satisfies CandidacyStatusFromFiling;
/** Presence on any other notice: a list of candidates who have filed. */
export const NOTICE_FILED = 'filed' satisfies CandidacyStatusFromFiling;

export type NoticeStatus = typeof NOTICE_ON_BALLOT | typeof NOTICE_QUALIFIED | typeof NOTICE_FILED;

const ON_BALLOT_RULE = /sample ballot|official ballot|certified/i;
const QUALIFIED_RULE = /qualified/i;

/** The page address as words: decoded, with `-`, `_`, `+`, `.` and `/` read as spaces. */
function urlWords(url: string): string {
  let decoded = url;
  try {
    decoded = decodeURIComponent(url);
  } catch {
    // An address with a stray `%` is read as written.
  }
  return decoded.replace(/[-_+./]+/g, ' ');
}

/** The status of every candidate a page names (8.8): on the ballot, qualified, else filed. */
export function noticeStatus(pageTitle: string | null, pageUrl: string): NoticeStatus {
  const texts = [pageTitle ?? '', urlWords(pageUrl)];
  if (texts.some((value) => ON_BALLOT_RULE.test(value))) {
    return NOTICE_ON_BALLOT;
  }
  if (texts.some((value) => QUALIFIED_RULE.test(value))) {
    return NOTICE_QUALIFIED;
  }
  return NOTICE_FILED;
}

const RANK: Readonly<Record<NoticeStatus, number>> = { filed: 1, qualified: 2, on_ballot: 3 };

/** Orders two statuses by the stage they mark; the later stage is greater. */
export function statusRank(status: NoticeStatus): number {
  return RANK[status];
}
