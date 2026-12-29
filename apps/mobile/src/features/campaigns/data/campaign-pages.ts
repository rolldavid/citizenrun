import type { CampaignsFilter, CampaignsOrder, CampaignsPage } from '@citizenrun/shared';
import { queryCampaigns } from '@citizenrun/shared/api';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';

export const CAMPAIGNS_PAGE_SIZE = 25;

/** What is asked for: the search as it is sent, null for none, the kind and the order. */
export type CampaignsAsk = { q: string | null; filter: CampaignsFilter; order: CampaignsOrder };

/** The start of the key of every Campaigns read, whatever is asked for. */
export const CAMPAIGNS_KEY = ['campaigns'] as const;

export function campaignsKey(ask: CampaignsAsk): readonly unknown[] {
  return [...CAMPAIGNS_KEY, ask];
}

/**
 * The person's followed offices and people, page by page. A read sent as a POST, so the search stands
 * in no address; the cache that holds it is in memory alone and goes with the session. While another
 * search or order is on its way the rows of the last one stay.
 */
export function useCampaignPages(
  ask: CampaignsAsk,
): UseInfiniteQueryResult<InfiniteData<CampaignsPage, string | undefined>> {
  return useInfiniteQuery({
    queryKey: campaignsKey(ask),
    queryFn: ({ pageParam, signal }): Promise<CampaignsPage> =>
      queryCampaigns(
        {
          filter: ask.filter,
          order: ask.order,
          limit: CAMPAIGNS_PAGE_SIZE,
          ...(ask.q === null ? {} : { q: ask.q }),
          ...(pageParam === undefined ? {} : { cursor: pageParam }),
        },
        { signal },
      ),
    initialPageParam: undefined as string | undefined,
    // undefined, never null, at the end: TanStack reads only undefined as "no next page".
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
}
