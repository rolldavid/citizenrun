import { useListCorrectionsInfinite } from '@citizenrun/shared/api';
import type { CorrectionsPage } from '@citizenrun/shared/api';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';

import { CORRECTIONS_PAGE_SIZE } from '../view-models/constants';

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: CorrectionsPage): string | undefined {
  return page.nextCursor ?? undefined;
}

/** E-REC-06, page by page, with no filter: every label change and correction in force, newest first. */
export function useCorrectionsPages(): UseInfiniteQueryResult<
  InfiniteData<CorrectionsPage, string | undefined>
> {
  return useListCorrectionsInfinite<InfiniteData<CorrectionsPage, string | undefined>, Error>(
    { limit: CORRECTIONS_PAGE_SIZE },
    { query: { initialPageParam: undefined, getNextPageParam: nextCursorOf } },
  );
}
