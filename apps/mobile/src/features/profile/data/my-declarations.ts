import type { DeclarationView, Page } from '@citizenrun/shared';
import { useListMyDeclarationsInfinite } from '@citizenrun/shared/api';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';

export const RUNNING_PAGE_SIZE = 20; // E-RUN-02's default

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: { nextCursor: string | null }): string | undefined {
  return page.nextCursor ?? undefined;
}

/** E-RUN-02, page by page: the viewer's open declarations only (R-041). */
export function useMyDeclarationPages(): UseInfiniteQueryResult<
  InfiniteData<Page<DeclarationView>, string | undefined>
> {
  return useListMyDeclarationsInfinite<
    InfiniteData<Page<DeclarationView>, string | undefined>,
    Error
  >(
    { status: 'open', limit: RUNNING_PAGE_SIZE },
    { query: { initialPageParam: undefined, getNextPageParam: nextCursorOf } },
  );
}
