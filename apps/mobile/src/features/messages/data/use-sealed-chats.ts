import { skipToken, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  InfiniteData,
  QueryClient,
  UseInfiniteQueryResult,
  UseQueryResult,
} from '@tanstack/react-query';
import type { UserSummary } from '@citizenrun/shared';
import { useEffect } from 'react';

import type {
  ChatOnScreen,
  ChatView,
  LineStand,
  OpenChats,
  ThisDevice,
  ThreadView,
} from '@/lib/protected-chats';

// What the private chats of this device answer, held like any other read. The answers come from the
// device itself: nothing waits for a connection, and nothing here is stored.

const LINES_PER_PAGE = 50;

const KEY = 'private-chats';
const keys = {
  all: [KEY],
  device: [KEY, 'device'],
  list: [KEY, 'list'],
  names: (chats: readonly ChatOnScreen[]) => [KEY, 'names', chats],
  // By whom it is with: the chat of two people may go on as another one, and its page stays.
  thread: (chat: ChatOnScreen | null, visit: number) => [
    KEY,
    'thread',
    visit,
    chat?.kind === 'dm' ? chat.person : null,
    chat?.kind === 'dm' && chat.person !== null ? null : (chat?.chat ?? null),
  ],
} as const;

const LOCAL = { networkMode: 'always', retry: false, staleTime: Infinity } as const;

/** Resolves once what is on screen was read again. */
export function refreshSealed(client: QueryClient): Promise<void> {
  return client.invalidateQueries({ queryKey: keys.all });
}

/** Reads again which chats there are; resolves once that is known, or could not be. */
export function rereadSealedList(client: QueryClient): Promise<void> {
  return client.invalidateQueries({ queryKey: keys.list });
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

/** The client itself tries a chat again no sooner than this. */
const ASK_AGAIN_MS = 60_000;

/**
 * While somebody looks at a text that waits for a person without a device, the server is asked once a
 * minute whether there is one now. By itself the client would wait longer each time.
 */
export function useAskedAgain(
  { chats }: OpenChats,
  chat: Pick<ChatView, 'waitsFor'> | null,
  isInFront: boolean,
): void {
  const waits = chat?.waitsFor.some(({ reason }) => reason === 'no_protected_device') === true;
  const isAsking = waits && isInFront;
  useEffect(() => {
    if (!isAsking) return undefined;
    const timer = setInterval(() => {
      chats.sync(null).catch(() => undefined);
    }, ASK_AGAIN_MS);
    return () => {
      clearInterval(timer);
    };
  }, [chats, isAsking]);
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

/**
 * The lines of one chat, the newest page first; idle while the device has no such chat. Whom a chat is
 * with is asked anew each time a page begins to show it, and with every `visit` nothing of the last
 * answer is left.
 */
export function useSealedThread(
  { chats }: OpenChats,
  chat: ChatOnScreen | null,
  visit: number,
): UseInfiniteQueryResult<InfiniteData<ThreadView | null, LineStand | null>> {
  return useInfiniteQuery<
    ThreadView | null,
    Error,
    InfiniteData<ThreadView | null, LineStand | null>,
    readonly unknown[],
    LineStand | null
  >({
    ...LOCAL,
    staleTime: 0,
    // Nothing is kept for the next visit: it could stand under a name it no longer belongs to.
    gcTime: 0,
    // The page asks by itself when it comes to the front, and waits for that answer.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryKey: keys.thread(chat, visit),
    queryFn:
      chat === null
        ? skipToken
        : ({ pageParam }) => chats.thread({ chat, before: pageParam, limit: LINES_PER_PAGE }),
    initialPageParam: null,
    getNextPageParam: (page) => (page?.hasBefore === true ? page.lines[0]?.stands : undefined),
  });
}

export type NamesHere = Readonly<Record<string, UserSummary>>;

/**
 * What this device calls the people of these chats, by their ids: of a chat whose first text has not left
 * yet the server says nothing. Somebody this device has no name for is left out.
 */
export function useNamesHere(
  { chats }: OpenChats,
  unnamed: readonly ChatOnScreen[],
): UseQueryResult<NamesHere> {
  return useQuery<NamesHere>({
    ...LOCAL,
    queryKey: keys.names(unnamed),
    // While one more is asked for, the names of the others stay.
    placeholderData: (before) => before,
    queryFn:
      unnamed.length === 0
        ? skipToken
        : async () => {
            const threads = await Promise.all(
              unnamed.map((chat) =>
                chats.thread({ chat, before: null, limit: 1 }).catch(() => null),
              ),
            );
            return Object.fromEntries(
              threads.flatMap((thread) =>
                (thread?.people ?? []).flatMap(({ account, named }) =>
                  named === null ? [] : [[account, knownHere(account, named.now)] as const],
                ),
              ),
            );
          },
  });
}

/** Somebody as this device alone knows them: without a picture, which it does not keep. */
function knownHere(id: string, { handle, name }: { handle: string; name: string }): UserSummary {
  return {
    id,
    handle,
    name: name === '' ? null : name,
    avatar: null,
    claimedPerson: null,
    viewer: { following: false },
  };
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
