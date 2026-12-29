import type { Me, WsServerFrame } from '@citizenrun/shared';
import type { UnreadMessageCounts } from '@citizenrun/shared/api';
import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';

import { isGone } from './live-reads';
import { holdLive } from './live-session';
import type { LiveThread } from './live-thread';
import { liveKeys } from './query-keys';
import {
  refreshConversation,
  refreshConversationLists,
  refreshNotifications,
  refreshThread,
  refreshWholeLists,
} from './refresh';
import { checkShown, noteGap } from './thread-history';

// L-realtime-dispatch: each frame's cache action, and the resync procedure.

/** The lists are read whole after a gap, and at most this often: a socket that keeps dropping reads their tops. */
export const WHOLE_LISTS_MS = 60_000;
/** A message's `unread` frame follows its own within this time. */
const COMPANION_MS = 2_000;

export type Dispatcher = { dispatch(frame: WsServerFrame): void; resync(): void };

export function createDispatcher(queryClient: QueryClient, liveThread: LiveThread): Dispatcher {
  // First loads an event has to be read after.
  const behind = new Set<Query>();

  // Only mounted queries refetch; the others are marked stale. An invalidation starts a refetch that
  // is under way again, but joins a first load, which may have been answered before the event: that
  // one is read once more when it is done.
  const invalidate = (queryKey: QueryKey): void => {
    const loading = queryClient.getQueryCache().findAll({
      queryKey,
      type: 'active',
      fetchStatus: 'fetching',
      predicate: (query) => query.state.data === undefined && !behind.has(query),
    });
    for (const query of loading) behind.add(query);
    void queryClient.invalidateQueries({ queryKey, refetchType: 'active' }).then(() => {
      for (const query of loading) {
        behind.delete(query);
        // One that failed is read anew when it is tried again.
        if (query.state.data !== undefined) {
          void queryClient.invalidateQueries({
            queryKey: query.queryKey,
            exact: true,
            refetchType: 'active',
          });
        }
      }
    });
  };
  // A read under way may be older than what a frame has just set, and would take it back.
  const readAgain = (queryKey: QueryKey): void => {
    if (queryClient.isFetching({ queryKey, exact: true }) > 0) invalidate(queryKey);
  };

  let isLive = holdLive();
  let messageAt = -Infinity;
  let wholeListsAt = -Infinity;
  let wholeListsTimer: ReturnType<typeof setTimeout> | null = null;
  // What was kept of the last session says nothing in this one.
  const startAnew = (): void => {
    if (isLive()) return;
    isLive = holdLive();
    messageAt = -Infinity;
    wholeListsAt = -Infinity;
    if (wholeListsTimer !== null) clearTimeout(wholeListsTimer);
    wholeListsTimer = null;
  };

  const readLists = (): void => {
    const wait = wholeListsAt + WHOLE_LISTS_MS - Date.now();
    if (wait <= 0) {
      wholeListsAt = Date.now();
      refreshWholeLists(queryClient);
      return;
    }
    refreshConversationLists(queryClient, null);
    refreshNotifications(queryClient);
    const mine = isLive;
    wholeListsTimer ??= setTimeout(() => {
      if (!mine()) return;
      wholeListsTimer = null;
      wholeListsAt = Date.now();
      refreshWholeLists(queryClient);
    }, wait);
  };

  const resync = (): void => {
    startAnew();
    noteGap(queryClient);
    invalidate(liveKeys.unreadCounts());
    readLists();
    invalidate(liveKeys.me());
    const open = liveThread.get();
    if (open !== null) {
      refreshConversation(queryClient, open);
      // The stretch on screen too, when it is an older one.
      for (const queryKey of liveKeys.messages(open)) {
        for (const query of queryClient.getQueryCache().findAll({ queryKey })) {
          checkShown(queryClient, query);
        }
      }
      refreshThread(queryClient, open, null);
    }
  };

  // A block and an account that goes send `unread` alone: the open thread asks whether it is still
  // there, and the lists may hold the row anywhere.
  const checkAccess = (): void => {
    if (Date.now() - messageAt < COMPANION_MS) return;
    const open = liveThread.get();
    const isLost =
      open !== null &&
      queryClient
        .getQueryCache()
        .findAll({ queryKey: liveKeys.conversation(open) })
        .some(isGone);
    if (open !== null && !isLost) refreshConversation(queryClient, open);
    readLists();
  };

  const dispatch = (frame: WsServerFrame): void => {
    startAnew();
    switch (frame.type) {
      case 'message':
      case 'request':
        messageAt = Date.now();
        refreshThread(
          queryClient,
          frame.conversationId,
          frame.type === 'message' ? frame.messageId : null,
        );
        refreshConversation(queryClient, frame.conversationId);
        refreshConversationLists(queryClient, frame.conversationId);
        return;
      case 'read':
        refreshConversation(queryClient, frame.conversationId);
        return;
      case 'notification':
        // No cached Me stays absent.
        queryClient.setQueryData<Me>(liveKeys.me(), (old) =>
          old === undefined ? old : { ...old, unreadNotifications: frame.unreadNotifications },
        );
        readAgain(liveKeys.me());
        refreshNotifications(queryClient);
        return;
      case 'unread':
        checkAccess();
        queryClient.setQueryData<UnreadMessageCounts>(liveKeys.unreadCounts(), {
          messages: frame.messages,
          requests: frame.requests,
        });
        readAgain(liveKeys.unreadCounts());
        return;
      case 'resync':
        resync();
        return;
      case 'pong':
        // The connection consumes pongs.
        return;
      default:
        // A frame type this build does not know changes nothing.
        return;
    }
  };

  return { dispatch, resync };
}
