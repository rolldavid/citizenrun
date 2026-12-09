// L-record-summary: the brief summary of a member's record in one body, and the topic order. The
// order never reads a count, a category or a money value.
import type { RenderedLine } from '../schemas/record.ts';
import { DIRECTION_LINE_MIN, SUMMARY_MAX_TOPIC_LINES } from './constants.ts';
import { line } from './templates.ts';

export { SUMMARY_MAX_TOPIC_LINES };

export type ViewerPicks = Array<{ issueId: string; starred: boolean }> | null;

/** Byte order of two ids, for ids the sort does not place. */
function byteOrder(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/** Issue ids in display order: the viewer's picks (starred first), then the fixed issue order. */
export function topicOrder(
  issueIds: readonly string[],
  picks: ViewerPicks,
  issueSort: ReadonlyMap<string, number>,
): string[] {
  const bySort = (a: string, b: string): number => {
    const left = issueSort.get(a);
    const right = issueSort.get(b);
    if (left !== undefined && right !== undefined) {
      return left - right || byteOrder(a, b);
    }
    if (left !== undefined) {
      return -1;
    }
    if (right !== undefined) {
      return 1;
    }
    return byteOrder(a, b);
  };
  const ids = [...new Set(issueIds)];
  const starred = new Set<string>();
  const picked = new Set<string>();
  for (const pick of picks ?? []) {
    picked.add(pick.issueId);
    if (pick.starred) {
      starred.add(pick.issueId);
    }
  }
  const first = ids.filter((id) => starred.has(id)).sort(bySort);
  const second = ids.filter((id) => picked.has(id) && !starred.has(id)).sort(bySort);
  const rest = ids.filter((id) => !picked.has(id)).sort(bySort);
  return [...first, ...second, ...rest];
}

export type SummaryInput = {
  bodyName: string;
  sinceYear: number;
  /** Distinct roll calls counted in at least one family, after holds. */
  counted: number;
  /** Recorded votes the member cast in this body since `sinceYear`. */
  recordedCast: number;
  families: Array<{
    issueId: string;
    topicName: string;
    familySort: number;
    kSide: number;
    mCounted: number;
    outcome: string;
  }>;
  /** Issues with at least one listed row in this body. */
  topicsWithRows: string[];
  /** `topicOrder`'s result. */
  order: string[];
};

/** The summary's lines: the lead, at most three topic lines, and the "more topics" line. */
export function summaryLines(i: SummaryInput): RenderedLine[] {
  const lines: RenderedLine[] = [
    line('record.summary_lead', {
      count: i.counted,
      recorded: i.recordedCast,
      sinceYear: i.sinceYear,
      body: i.bodyName,
    }),
  ];
  const position = new Map<string, number>();
  i.order.forEach((issueId, index) => {
    if (!position.has(issueId)) {
      position.set(issueId, index);
    }
  });
  const last = i.order.length;
  const qualifying = i.families
    .filter((family) => family.mCounted >= DIRECTION_LINE_MIN)
    .sort(
      (a, b) =>
        (position.get(a.issueId) ?? last) - (position.get(b.issueId) ?? last) ||
        a.familySort - b.familySort,
    );
  for (const family of qualifying.slice(0, SUMMARY_MAX_TOPIC_LINES)) {
    lines.push(
      line('record.summary_topic', {
        topic: family.topicName,
        k: family.kSide,
        count: family.mCounted,
        outcome: family.outcome,
      }),
    );
  }
  const withTopicLine = new Set(qualifying.map((family) => family.issueId));
  const more = new Set(i.topicsWithRows.filter((issueId) => !withTopicLine.has(issueId))).size;
  if (more >= 1) {
    lines.push(line('record.summary_more', { count: more }));
  }
  return lines;
}
