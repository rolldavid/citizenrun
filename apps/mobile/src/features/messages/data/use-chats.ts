import { ApiError } from '@citizenrun/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient, QueryKey, UseQueryResult } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';

import { COUNTS_FRESH_MS } from '@/lib/realtime/chats-reads';
import { holdLive } from '@/lib/realtime/live-session';
import { liveKeys } from '@/lib/realtime/query-keys';

import type { ChatKind, ChatThread, ChatsFilter, ChatsUnread } from './chat-types';
import { firstPage, onlyKind, withHead, withTail, withThread, without } from './chats-list';
import type { ChatsList } from './chats-list';
import { roomRequests } from './room-requests';

/** The keys of the lists and of the counts. Two prefixes, so that reading the lists again leaves the counts. */
export const chatsKeys = {
  lists: (): QueryKey => liveKeys.chats(),
  list: (filter: ChatsFilter): QueryKey => [...liveKeys.chats(), { filter }],
  unread: (): QueryKey => liveKeys.chatsUnread(),
};

const SECOND_MS = 1_000;
/** A pause the server asks for, where it names no time. */
const PAUSE_MS = 5_000;
/** Each app asks at a time of its own: up to a fifth sooner or later than it was told. */
const SPREAD = 0.2;

/** How long a refusal still asks to wait: a limit, or a server that names a time to come back. */
export function pauseLeft(error: unknown, at: number, now: number): number {
  if (!(error instanceof ApiError)) return 0;
  const named = error.retryAfterSeconds;
  const wait = named === null ? (error.status === 429 ? PAUSE_MS : 0) : named * SECOND_MS;
  return error.status === 429 || error.status === 503 ? Math.max(0, at + wait - now) : 0;
}

/** When to ask again: as often as the server said last, spread, or when its pause is over. */
export function askAgainAfter(
  { data, error, dataUpdatedAt, errorUpdatedAt }: AskState,
  fallbackSeconds = 60,
): number {
  const pause = pauseLeft(error, errorUpdatedAt, errorUpdatedAt);
  if (pause > 0) return pause;
  // The time of the last answer stands for chance: the same between two answers, or the wait would
  // begin anew each time it is asked for.
  const chance = ((dataUpdatedAt % SECOND_MS) / SECOND_MS) * 2 - 1;
  return (data?.refreshSeconds ?? fallbackSeconds) * SECOND_MS * (1 + SPREAD * chance);
}

type AskState = {
  data: { refreshSeconds: number } | undefined;
  error: unknown;
  dataUpdatedAt: number;
  errorUpdatedAt: number;
};

/** Focus, a mount and a reconnect ask nothing while the server wants a pause. */
function notPaused({ state }: { state: Pick<AskState, 'error' | 'errorUpdatedAt'> }): boolean {
  const { error, errorUpdatedAt } = state;
  return pauseLeft(error, errorUpdatedAt, Date.now()) === 0;
}

export const ASK_RULES = {
  refetchOnMount: notPaused,
  refetchOnReconnect: notPaused,
  refetchOnWindowFocus: notPaused,
  // A pause is waited for; everything else is tried again as everywhere.
  retry: (count: number, error: Error): boolean =>
    count < 2 &&
    pauseLeft(error, 0, 0) === 0 &&
    (!(error instanceof ApiError) || error.code === 'unavailable'),
} as const;

/** What the newest list said of groups and discussions; true until one was read. */
export function joinsOpenIn(client: QueryClient): boolean {
  const lists = client
    .getQueryCache()
    .findAll({ queryKey: chatsKeys.lists() })
    .filter(({ state }) => state.data !== undefined)
    .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt);
  return (lists[0]?.state.data as ChatsList | undefined)?.joinsOpen ?? true;
}

export type Chats = {
  query: UseQueryResult<ChatsList>;
  /** The next older rows: on their way, failed, or not asked for. */
  more: 'idle' | 'loading' | 'error';
  loadMore: () => void;
};

/**
 * The chats of a filter, newest first. Reading it again reads the first page alone, however far down
 * the person is; older pages are read once, when they are scrolled to. A filter that is opened for
 * the first time begins with what All knows.
 */
export function useChats(filter: ChatsFilter, options: { enabled?: boolean } = {}): Chats {
  const client = useQueryClient();
  const queryKey = chatsKeys.list(filter);
  const query = useQuery<ChatsList>({
    queryKey,
    queryFn: async ({ signal }) => {
      const page = await roomRequests.chats(filter, null, signal);
      return withHead(client.getQueryData<ChatsList>(chatsKeys.list(filter)), page);
    },
    placeholderData: () => {
      const all = client.getQueryData<ChatsList>(chatsKeys.list('all'));
      return filter === 'all' || all === undefined ? undefined : onlyKind(all, filter);
    },
    refetchInterval: ({ state }) => askAgainAfter(state),
    enabled: options.enabled ?? true,
    ...ASK_RULES,
  });

  // Of the filter it was asked for: another filter has older rows of its own.
  const [asked, setAsked] = useState<{ filter: ChatsFilter; state: 'loading' | 'error' } | null>(
    null,
  );
  const busy = useRef<ChatsFilter | null>(null);
  const loadMore = useCallback((): void => {
    const key = chatsKeys.list(filter);
    const cursor = client.getQueryData<ChatsList>(key)?.nextCursor ?? null;
    if (cursor === null || busy.current === filter) return;
    const isLive = holdLive(client);
    busy.current = filter;
    setAsked({ filter, state: 'loading' });
    const over = (state: 'error' | null): void => {
      if (busy.current === filter) busy.current = null;
      setAsked((now) =>
        now?.filter === filter ? (state === null ? null : { filter, state }) : now,
      );
    };
    roomRequests.chats(filter, cursor).then(
      (page) => {
        if (isLive()) {
          client.setQueryData<ChatsList>(key, (list) =>
            list === undefined ? list : withTail(list, page, cursor),
          );
          if (page.headChanged) void client.invalidateQueries({ queryKey: key, exact: true });
        }
        over(null);
      },
      (error: unknown) => {
        // A place in a list that the server no longer knows: the list begins anew.
        if (isLive() && error instanceof ApiError && error.code === 'invalid_cursor') {
          roomRequests.chats(filter, null).then(
            (page) => {
              if (isLive()) client.setQueryData<ChatsList>(key, firstPage(page));
              over(null);
            },
            () => {
              over('error');
            },
          );
          return;
        }
        over('error');
      },
    );
  }, [client, filter]);

  return { query, more: asked?.filter === filter ? asked.state : 'idle', loadMore };
}

/** The counts of the filters, of the menu's badge and of what waits for an answer. */
export function useChatsUnread(
  options: { enabled?: boolean } = {},
  client?: QueryClient,
): ChatsUnread | null {
  const query = useQuery<ChatsUnread>(
    {
      queryKey: chatsKeys.unread(),
      queryFn: ({ signal }) => roomRequests.unread(signal),
      staleTime: COUNTS_FRESH_MS,
      refetchInterval: ({ state }) => askAgainAfter(state),
      enabled: options.enabled ?? true,
      ...ASK_RULES,
    },
    client,
  );
  return query.data ?? null;
}

/** Changes one row in every list that holds it. */
export function changeChat(
  client: QueryClient,
  kind: ChatKind,
  id: string,
  change: Partial<Pick<ChatThread, 'unread' | 'muted' | 'title'>>,
): void {
  client.setQueriesData<ChatsList>({ queryKey: chatsKeys.lists() }, (list) =>
    list === undefined ? list : withThread(list, kind, id, change),
  );
}

/** Takes a chat out of every list: it was left, declined or taken away. */
export function dropChat(client: QueryClient, kind: ChatKind, id: string): void {
  client.setQueriesData<ChatsList>({ queryKey: chatsKeys.lists() }, (list) =>
    list === undefined ? list : without(list, kind, id),
  );
}
