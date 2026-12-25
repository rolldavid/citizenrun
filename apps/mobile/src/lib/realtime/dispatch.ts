import type { Me, WsServerFrame } from '@citizenrun/shared';
import type { UnreadMessageCounts } from '@citizenrun/shared/api';
import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';

import type { LiveThread } from './live-thread';
import { liveKeys } from './query-keys';

// L-realtime-dispatch: each frame's cache action, and the resync procedure.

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
  const invalidateAll = (keys: readonly QueryKey[]): void => {
    for (const key of keys) invalidate(key);
  };

  const resync = (): void => {
    invalidate(liveKeys.unreadCounts());
    invalidateAll(liveKeys.conversationLists());
    invalidateAll(liveKeys.notifications());
    invalidate(liveKeys.me());
    const open = liveThread.get();
    if (open !== null) {
      invalidate(liveKeys.conversation(open));
      invalidateAll(liveKeys.messages(open));
    }
  };

  const dispatch = (frame: WsServerFrame): void => {
    switch (frame.type) {
      case 'message':
        invalidateAll(liveKeys.messages(frame.conversationId));
        invalidate(liveKeys.conversation(frame.conversationId));
        invalidateAll(liveKeys.conversationLists());
        return;
      case 'read':
        invalidate(liveKeys.conversation(frame.conversationId));
        return;
      case 'request':
        invalidateAll(liveKeys.conversationLists());
        invalidate(liveKeys.conversation(frame.conversationId));
        invalidateAll(liveKeys.messages(frame.conversationId));
        return;
      case 'notification':
        // No cached Me stays absent.
        queryClient.setQueryData<Me>(liveKeys.me(), (old) =>
          old === undefined ? old : { ...old, unreadNotifications: frame.unreadNotifications },
        );
        readAgain(liveKeys.me());
        invalidateAll(liveKeys.notifications());
        return;
      case 'unread':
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
