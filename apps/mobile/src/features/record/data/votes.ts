import { ISSUE_IDS, isIssueId } from '@citizenrun/shared';
import type { RecordVoteRowPage } from '@citizenrun/shared';
import { useListPersonRecordVotesInfinite } from '@citizenrun/shared/api';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';

import { RECORD_VOTES_PAGE_SIZE } from '../view-models/constants';

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: { nextCursor: string | null }): string | undefined {
  return page.nextCursor ?? undefined;
}

/**
 * E-REC-02: one group of a topic's receipts for a person, newest first as sent, 20 at a time.
 * `bodyKey` is sent only when given (a person with two or more bodies shown). Disabled until the
 * person is known; a topic id the API would refuse is never asked for.
 */
export function usePersonRecordVotesPages(input: {
  personId: string | null;
  issueId: string;
  bodyKey: string | null;
  group: 'votes' | 'larger';
  enabled: boolean;
}): UseInfiniteQueryResult<InfiniteData<RecordVoteRowPage, string | undefined>> {
  const { personId, issueId, bodyKey, group } = input;
  const topic = isIssueId(issueId) ? issueId : null;
  const params =
    bodyKey === null
      ? { group, limit: RECORD_VOTES_PAGE_SIZE }
      : { bodyKey, group, limit: RECORD_VOTES_PAGE_SIZE };
  return useListPersonRecordVotesInfinite<
    InfiniteData<RecordVoteRowPage, string | undefined>,
    Error
  >(personId ?? '', topic ?? ISSUE_IDS[0], params, {
    query: {
      enabled: input.enabled && personId !== null && topic !== null,
      initialPageParam: undefined,
      getNextPageParam: nextCursorOf,
    },
  });
}
