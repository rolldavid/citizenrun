import type { NotificationsPage } from '@citizenrun/shared';
import { useListNotificationsInfinite } from '@citizenrun/shared/api';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';

export const ACTIVITY_PAGE_SIZE = 20; // E-NOTIF-01's default

/** undefined, never null, at the end: TanStack reads only undefined as "no next page". */
function nextCursorOf(page: { nextCursor: string | null }): string | undefined {
  return page.nextCursor ?? undefined;
}

/**
 * E-NOTIF-01, page by page. Typed as the shared schema's page: the generated model marks every
 * PersonSummary it holds as nullable, which the schema does not.
 */
export function useNotificationPages(): UseInfiniteQueryResult<
  InfiniteData<NotificationsPage, string | undefined>
> {
  return useListNotificationsInfinite<InfiniteData<NotificationsPage, string | undefined>, Error>(
    { limit: ACTIVITY_PAGE_SIZE },
    { query: { initialPageParam: undefined, getNextPageParam: nextCursorOf } },
  );
}
