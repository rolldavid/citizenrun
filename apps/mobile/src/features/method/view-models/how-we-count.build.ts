import { isIssueId } from '@citizenrun/shared';
import type { ErrorCode, IssueId, TopicMoneyList } from '@citizenrun/shared';
import type { FilerStatus, MoneyMethod, MoneyPlace } from '@citizenrun/shared/api';

import type { SectionState } from '@/features/record';
import { failureCode, readApiFailure } from '@/lib/view-models/query';

import { METHOD_ANCHORS, TOPIC_ANCHOR_PREFIX } from './constants';
import type { TopicListState } from './how-we-count.types';

/** Every anchor of the page. */
export type MethodSectionAnchor = (typeof METHOD_ANCHORS)[number];

/** The anchors of the sections the record part adds. */
type RecordPartAnchor = 'topics' | 'record' | 'counting' | 'rubric' | 'motions' | 'coverage';

/**
 * The anchors of the sections the screen draws today: the money part and the corrections section.
 * The screen's section table is keyed by it until the screen draws the record part.
 */
export type MethodAnchor = Exclude<MethodSectionAnchor, RecordPartAnchor>;

/** Where one of the screen's reads stands. */
export type ReadOutcome<T> =
  | { kind: 'pending' }
  | { kind: 'notFound' }
  | { kind: 'error'; code: ErrorCode }
  | { kind: 'data'; data: T };

export type HowWeCountStatus = 'loading' | 'notFound' | 'error' | 'offline' | 'ready';

/** The fields of a query result a read is taken from. */
export type MethodQueryLike<T> = {
  data: T | undefined;
  status: 'pending' | 'error' | 'success';
  error: unknown;
};

function isMethodAnchor(value: string): value is MethodSectionAnchor {
  return METHOD_ANCHORS.some((anchor) => anchor === value);
}

/** A query as a read. A 404 wins over cached data: a switch turned off hides the part at its next answer. */
export function methodReadOf<T>(query: MethodQueryLike<T>): ReadOutcome<T> {
  const failure =
    query.error === null || query.error === undefined ? null : readApiFailure(query.error);
  if (failure !== null && failure.kind === 'api' && failure.status === 404) {
    return { kind: 'notFound' };
  }
  if (query.data !== undefined) {
    return { kind: 'data', data: query.data };
  }
  if (query.status === 'error' && failure !== null) {
    return { kind: 'error', code: failureCode(failure) };
  }
  return { kind: 'pending' };
}

/** One of METHOD_ANCHORS, or 'topic-<id>' when <id> is in ISSUE_IDS of @citizenrun/shared; else null. */
export function parseMethodAnchor(hash: string | null | undefined): string | null {
  if (hash === null || hash === undefined) {
    return null;
  }
  const value = hash.startsWith('#') ? hash.slice(1) : hash;
  if (isMethodAnchor(value)) {
    return value;
  }
  return topicOfAnchor(value) === null ? null : value;
}

/** The issue id of a 'topic-<id>' anchor; else null. */
export function topicOfAnchor(anchor: string | null): IssueId | null {
  if (anchor === null || !anchor.startsWith(TOPIC_ANCHOR_PREFIX)) {
    return null;
  }
  const issueId = anchor.slice(TOPIC_ANCHOR_PREFIX.length);
  return isIssueId(issueId) ? issueId : null;
}

/**
 * The screen's status from the reads of E-FND-04, E-REC-04 and E-REC-07 (SCR-how-we-count): while
 * none has answered, loading, or offline with no network; notFound when every read answered 404;
 * error when none returned data and one failed otherwise; offline when none returned data and there
 * is no network; otherwise ready.
 */
export function howWeCountStatus(
  reads: readonly ReadOutcome<unknown>[],
  online: boolean,
): HowWeCountStatus {
  if (reads.every((read) => read.kind === 'pending')) {
    return online ? 'loading' : 'offline';
  }
  if (reads.every((read) => read.kind === 'notFound')) {
    return 'notFound';
  }
  const anyData = reads.some((read) => read.kind === 'data');
  if (!anyData && reads.some((read) => read.kind === 'error')) {
    return 'error';
  }
  if (!anyData && !online) {
    return 'offline';
  }
  return 'ready';
}

/** One part of the ready screen: null for a 404, else its own loading, error or ready state. */
export function methodPart<T>(
  read: ReadOutcome<T>,
  facts: { fetching: boolean; online: boolean; onRetry: () => void },
): SectionState<T> | null {
  switch (read.kind) {
    case 'notFound':
      return null;
    case 'pending':
      return { status: 'loading' };
    case 'error':
      return { status: 'error', code: read.code, onRetry: facts.onRetry };
    case 'data':
      return { status: 'ready', data: read.data, refreshing: facts.fetching, stale: !facts.online };
  }
}

/**
 * One opened topic's list from its pages: the first page's header with every page's items in the
 * order sent and the last page's cursor. Nothing is sorted or filtered.
 */
export function toTopicListState(q: {
  pages: readonly TopicMoneyList[];
  isPending: boolean;
  isError: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  hasNextPage: boolean;
}): Omit<TopicListState, 'onMore'> {
  const first = q.pages[0];
  const last = q.pages[q.pages.length - 1];
  const list =
    first === undefined || last === undefined
      ? null
      : { ...first, items: q.pages.flatMap((page) => page.items), nextCursor: last.nextCursor };
  let status: TopicListState['status'];
  if (list === null && q.isPending) {
    status = 'loading';
  } else if (list === null && q.isError) {
    status = 'moreFailed';
  } else if (q.isFetchNextPageError) {
    status = 'moreFailed';
  } else if (q.isFetchingNextPage) {
    status = 'loadingMore';
  } else if (!q.hasNextPage) {
    status = 'end';
  } else {
    status = 'ready';
  }
  return { list, status };
}

/** The periods the status table can count, newest first: those with status rows, else rule M's. */
export function statusCycles(money: Pick<MoneyMethod, 'filersByStatus' | 'ruleM'>): number[] {
  const cycles =
    money.filersByStatus.length > 0
      ? money.filersByStatus.map((row) => row.cycle)
      : money.ruleM.cycles;
  return [...new Set(cycles)].sort((a, b) => b - a);
}

/** The places sent, federal first; null from an older answer, which has no list of them. */
export function placesOf(money: {
  places?: readonly MoneyPlace[] | undefined;
}): readonly MoneyPlace[] | null {
  return money.places ?? null;
}

/** A status's count for one period and line; null when no row was sent, never zero. */
export function statusCount(
  money: Pick<MoneyMethod, 'filersByStatus'>,
  cycle: number,
  line: 'line23' | 'spending',
  status: FilerStatus,
): number | null {
  const row = money.filersByStatus.find(
    (candidate) =>
      candidate.cycle === cycle && candidate.line === line && candidate.status === status,
  );
  return row === undefined ? null : row.count;
}
