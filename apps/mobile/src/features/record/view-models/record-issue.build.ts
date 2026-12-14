import type { PersonRecord, RecordTopic, RecordVoteRow } from '@citizenrun/shared';

import { searchParamOf } from '@/lib/navigation';
import type { Paged } from '@/lib/view-models/common.types';

import type { RecordIssueBody } from './record-issue.types';
import type { ItemFocus } from './shared.types';

/** The topic's entry as the record sent it; null for an issue the record does not list. */
export function topicOf(record: PersonRecord, issueId: string): RecordTopic | null {
  return record.topics.find((each) => each.issueId === issueId) ?? null;
}

/** The bodies the person's rows are listed in, in the order sent. */
export function issueBodies(record: PersonRecord): RecordIssueBody[] {
  return record.bodies.map((each) => ({
    bodyKey: each.bodyKey,
    name: each.name,
    stage: each.stage,
    asOf: each.asOf,
  }));
}

/** null with one body; the requested body when it is shown; else the first body. */
export function initialBody(
  bodies: readonly RecordIssueBody[],
  requested: string | null,
): string | null {
  if (bodies.length < 2) {
    return null;
  }
  if (requested !== null && bodies.some((each) => each.bodyKey === requested)) {
    return requested;
  }
  return bodies[0]?.bodyKey ?? null;
}

/** 'larger' only when asked for and the topic has larger bills; else 'votes'. */
export function initialGroup(
  topic: RecordTopic,
  requested: 'votes' | 'larger' | null,
): 'votes' | 'larger' {
  return requested === 'larger' && topic.largerCount >= 1 ? 'larger' : 'votes';
}

/** Where a group's paging stands, from the infinite query's own flags. */
export function toPagedStatus(q: {
  isPending: boolean;
  isError: boolean;
  hasData: boolean;
  isFetchingNextPage: boolean;
  hasNextPage: boolean;
  isFetchNextPageError: boolean;
}): Paged<unknown>['status'] {
  if (q.isPending) return 'loading';
  if (q.isError && !q.hasData) return 'moreFailed';
  if (q.isFetchNextPageError) return 'moreFailed';
  if (q.isFetchingNextPage) return 'loadingMore';
  if (!q.hasNextPage) return 'end';
  return 'ready';
}

export type VoteFocusStep = 'wait' | 'fetchMore' | 'switchToLarger' | 'found' | 'stop';

/**
 * The next step toward a deep-linked vote: found once its row is loaded; else wait for a page in
 * flight, page on, or try the larger bills once when the votes group ends without it. An item that
 * is not in the data is ignored.
 */
export function voteFocusStep(i: {
  rollCallKey: string;
  group: 'votes' | 'larger';
  groupFromUrl: boolean;
  largerCount: number;
  rows: readonly RecordVoteRow[];
  status: Paged<unknown>['status'];
  triedLarger: boolean;
}): VoteFocusStep {
  if (i.rows.some((row) => row.rollCallKey === i.rollCallKey)) return 'found';
  if (i.status === 'loading' || i.status === 'loadingMore') return 'wait';
  if (i.status === 'ready') return 'fetchMore';
  if (i.group === 'votes' && !i.groupFromUrl && i.largerCount >= 1 && !i.triedLarger) {
    return 'switchToLarger';
  }
  return 'stop';
}

type Param = string | readonly string[] | undefined;

/**
 * What SCR-c-slug-record-issue's address asks for: the focus is the first present of `vote`,
 * `family`, `quote` and `topicLine=1`; `body` as given; `group` when it is one of the two. Values
 * arrive percent-decoded from the router; nothing else is parsed.
 */
export function recordIssueParams(params: {
  vote?: Param;
  family?: Param;
  body?: Param;
  quote?: Param;
  topicLine?: Param;
  group?: Param;
}): { focus: ItemFocus; body: string | null; group: 'votes' | 'larger' | null } {
  const vote = searchParamOf(params.vote);
  const family = searchParamOf(params.family);
  const quote = searchParamOf(params.quote);
  const focus: ItemFocus =
    vote !== null
      ? { param: 'vote', value: vote }
      : family !== null
        ? { param: 'family', value: family }
        : quote !== null
          ? { param: 'quote', value: quote }
          : searchParamOf(params.topicLine) === '1'
            ? { param: 'topicLine', value: '1' }
            : null;
  const group = searchParamOf(params.group);
  return {
    focus,
    body: searchParamOf(params.body),
    group: group === 'votes' || group === 'larger' ? group : null,
  };
}
