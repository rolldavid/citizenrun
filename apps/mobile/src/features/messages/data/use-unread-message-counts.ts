import { useGetUnreadMessageCounts } from '@citizenrun/shared/api';
import type { UnreadMessageCounts } from '@citizenrun/shared/api';

import { queryClient } from '@/platform/query-client';

// E-MSG-12. No refetchInterval: the live-update poller is the only polling, and the client's defaults
// refetch on focus (D-179). The key is the generated one, where the socket's `unread` frame lands.

/** The viewer's unread message counts (E-MSG-12), or null while unknown or disabled. */
export function useUnreadMessageCounts(options: { enabled: boolean }): UnreadMessageCounts | null {
  // The platform module's client: the root view-model calls this above the query provider.
  const query = useGetUnreadMessageCounts(
    { query: { enabled: options.enabled } },
    queryClient.get(),
  );
  return query.data ?? null;
}
