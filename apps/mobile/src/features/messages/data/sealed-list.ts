import { skipToken, useQuery } from '@tanstack/react-query';
import type { QueryClient, UseQueryResult } from '@tanstack/react-query';

import type { ChatView, OpenChats } from '@/lib/protected-chats';

// Which private chats this device has. The pages without one read this much of them; the rest loads with
// the chats.

/** Whatever is read under it is read again with any news of the chats. */
export const KEY = 'private-chats';
export const LIST_KEY = [KEY, 'list'] as const;

export const LOCAL = { networkMode: 'always', retry: false, staleTime: Infinity } as const;

/** Resolves once what is on screen was read again. */
export function refreshSealed(client: QueryClient): Promise<void> {
  return client.invalidateQueries({ queryKey: [KEY] });
}

export function useSealedList(open: OpenChats | null): UseQueryResult<readonly ChatView[]> {
  return useQuery<readonly ChatView[]>({
    ...LOCAL,
    queryKey: LIST_KEY,
    queryFn: open === null ? skipToken : () => open.chats.list(null),
  });
}
