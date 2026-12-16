import type { ApiError, IssueId, TopicMoneyList } from '@citizenrun/shared';
import { useGetTopicMoneyListInfinite } from '@citizenrun/shared/api';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';

import { TOPIC_LIST_PAGE_SIZE } from '../view-models/constants';

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: { nextCursor: string | null }): string | undefined {
  return page.nextCursor ?? undefined;
}

/**
 * E-FND-05, one topic's listed committees 50 at a time, in FEC id order. Nothing is read until
 * `enabled`: a list is closed until the reader opens it.
 */
export function useTopicListPages(
  issueId: IssueId,
  enabled: boolean,
): UseInfiniteQueryResult<InfiniteData<TopicMoneyList, string | undefined>, ApiError> {
  return useGetTopicMoneyListInfinite<InfiniteData<TopicMoneyList, string | undefined>>(
    issueId,
    { limit: TOPIC_LIST_PAGE_SIZE },
    { query: { initialPageParam: undefined, getNextPageParam: nextCursorOf, enabled } },
  );
}
