import type { OfficeSummary, Page } from '@citizenrun/shared';
import { useListMyBookmarksInfinite } from '@citizenrun/shared/api';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';

export const BOOKMARKS_PAGE_SIZE = 20; // E-OFF-11's default

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: { nextCursor: string | null }): string | undefined {
  return page.nextCursor ?? undefined;
}

/** E-OFF-11, page by page; retired offices and placeholders stay, so they can be removed. */
export function useMyBookmarkPages(): UseInfiniteQueryResult<
  InfiniteData<Page<OfficeSummary>, string | undefined>
> {
  return useListMyBookmarksInfinite<InfiniteData<Page<OfficeSummary>, string | undefined>, Error>(
    { limit: BOOKMARKS_PAGE_SIZE },
    { query: { initialPageParam: undefined, getNextPageParam: nextCursorOf } },
  );
}
