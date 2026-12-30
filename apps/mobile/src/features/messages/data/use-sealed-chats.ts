import { skipToken, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  InfiniteData,
  QueryClient,
  UseInfiniteQueryResult,
  UseQueryResult,
} from '@tanstack/react-query';
import type { UserSummary } from '@citizenrun/shared';
import { useEffect } from 'react';

import type { ChatView, OpenChats, ThisDevice, ThreadView } from '@/lib/protected-chats';

// What the private chats of this device answer, held like any other read. The answers come from the
// device itself: nothing waits for a connection, and nothing here is stored.

const LINES_PER_PAGE = 50;

const KEY = 'private-chats';
const keys = {
  all: [KEY],
  device: [KEY, 'device'],
  list: [KEY, 'list'],
  thread: (chat: string | null) => [KEY, 'thread', chat],
} as const;

const LOCAL = { networkMode: 'always', retry: false, staleTime: Infinity } as const;

/** Resolves once what is on screen was read again. */
export function refreshSealed(client: QueryClient): Promise<void> {
  return client.invalidateQueries({ queryKey: keys.all });
}

/** Reads again whenever something of the chats was stored. */
export function useSealedNews({ onNews }: OpenChats): void {
  const client = useQueryClient();
  useEffect(() => {
    // Whatever happened while nobody listened.
    void refreshSealed(client);
    return onNews(() => {
      void refreshSealed(client);
    });
  }, [client, onNews]);
}

export function useSealedDevice({ chats }: OpenChats): UseQueryResult<ThisDevice> {
  return useQuery<ThisDevice>({
    ...LOCAL,
    queryKey: keys.device,
    queryFn: () => chats.device(null),
  });
}

export function useSealedList({ chats }: OpenChats): UseQueryResult<readonly ChatView[]> {
  return useQuery<readonly ChatView[]>({
    ...LOCAL,
    queryKey: keys.list,
    queryFn: () => chats.list(null),
  });
}

/** The lines of one chat, the newest page first; idle while the device has no such chat. */
export function useSealedThread(
  { chats }: OpenChats,
  chat: string | null,
): UseInfiniteQueryResult<InfiniteData<ThreadView | null, number | null>> {
  return useInfiniteQuery<
    ThreadView | null,
    Error,
    InfiniteData<ThreadView | null, number | null>,
    readonly unknown[],
    number | null
  >({
    ...LOCAL,
    queryKey: keys.thread(chat),
    queryFn:
      chat === null
        ? skipToken
        : ({ pageParam }) => chats.thread({ chat, before: pageParam, limit: LINES_PER_PAGE }),
    initialPageParam: null,
    getNextPageParam: (page) => (page?.hasBefore === true ? page.lines[0]?.order : undefined),
  });
}

/**
 * Tells the device what the server calls these people on this screen, so that it can say when somebody
 * goes by another name. `known` is what it holds of the one person of a chat already; undefined while
 * that is being read.
 */
export function useSeenNames(
  { chats }: OpenChats,
  people: readonly Pick<UserSummary, 'id' | 'handle' | 'name'>[],
  known: { handle: string; name: string } | null | undefined,
): void {
  const client = useQueryClient();
  const isReading = known === undefined;
  const now =
    known === null || known === undefined ? '' : JSON.stringify([known.handle, known.name]);
  // As one string: the lists are made anew with every answer, and seldom say anything new.
  const shown = JSON.stringify(
    people
      .map(({ id, handle, name }) => ({ account: id, handle, name: name ?? '' }))
      .filter((one) => JSON.stringify([one.handle, one.name]) !== now),
  );
  useEffect(() => {
    const seen = JSON.parse(shown) as { account: string; handle: string; name: string }[];
    if (isReading || seen.length === 0) return;
    chats.sawNames({ people: seen }).then(
      () => {
        void refreshSealed(client);
      },
      () => undefined,
    );
  }, [chats, client, isReading, shown]);
}
