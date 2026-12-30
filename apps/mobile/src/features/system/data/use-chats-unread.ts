import { apiFetch } from '@citizenrun/shared';
import type { ChatsUnread } from '@citizenrun/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';

import type { NavBadge } from '@/lib/nav-items';
import { chatsMark, useChatsMark } from '@/lib/realtime/chats-mark';
import { COUNTS_FRESH_MS } from '@/lib/realtime/chats-reads';
import { queryClient } from '@/platform/query-client';

/** The key every reader of the counts shares; it is the address of the request. */
export const CHATS_UNREAD_KEY = ['/v1/chats/unread'] as const;

const SECOND_MS = 1_000;
/** How often to ask before the server has said it. */
const REFRESH_SECONDS = 60;
/** Each app asks at a time of its own: up to a fifth sooner or later than it was told. */
const SPREAD = 0.2;

/** When to ask again. The time of the last answer stands for chance, so the wait does not begin anew. */
export function askAgainAfter(
  counts: Pick<ChatsUnread, 'refreshSeconds'> | undefined,
  answeredAt: number,
): number {
  const chance = ((answeredAt % SECOND_MS) / SECOND_MS) * 2 - 1;
  return (counts?.refreshSeconds ?? REFRESH_SECONDS) * SECOND_MS * (1 + SPREAD * chance);
}

/** A server from before does not say whether something in a private chat waits for this device. */
type Counts = Omit<ChatsUnread, 'waiting'> & Partial<Pick<ChatsUnread, 'waiting'>>;

/**
 * How many chats of the person hold something new, for the menu: direct messages, groups and
 * discussions, muted ones left out by the server. 0 until it is known, and while not `enabled`. Where
 * there is no number to show, 'some' while something is new in a private chat; not in Chats themselves,
 * whose list says where.
 */
export function useChatsUnread(enabled: boolean, isInChats: boolean): NavBadge {
  const { data } = useQuery<Counts>(
    {
      queryKey: CHATS_UNREAD_KEY,
      // By its address: the shell stands on every page, and the client of the rooms is large.
      queryFn: ({ signal }) => apiFetch<Counts>('/v1/chats/unread', { method: 'GET', signal }),
      enabled,
      staleTime: COUNTS_FRESH_MS,
      refetchInterval: ({ state }) => askAgainAfter(state.data, state.dataUpdatedAt),
    },
    // The platform module's client: the root view-model calls this above the query provider.
    queryClient.get(),
  );
  const isMarked = useChatsMark();
  const waiting = data?.waiting === true;
  useEffect(() => chatsMark.follow(), []);
  useEffect(() => {
    if (!enabled) chatsMark.forget();
    else chatsMark.setInChats(isInChats);
  }, [enabled, isInChats]);
  useEffect(() => {
    if (enabled) chatsMark.answered(waiting);
  }, [enabled, waiting]);
  if (!enabled) return 0;
  const threads = data?.threads ?? 0;
  return threads === 0 && isMarked && !isInChats ? 'some' : threads;
}
