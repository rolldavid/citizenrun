import type { Me, WsServerFrame } from '@citizenrun/shared';
import type { UnreadMessageCounts } from '@citizenrun/shared/api';
import type { QueryClient, QueryKey } from '@tanstack/react-query';

import type { LiveThread } from './live-thread';
import { liveKeys } from './query-keys';

// L-realtime-dispatch: each frame's cache action, and the resync procedure.

export type Dispatcher = { dispatch(frame: WsServerFrame): void; resync(): void };

export function createDispatcher(queryClient: QueryClient, liveThread: LiveThread): Dispatcher {
  // Only mounted queries refetch; the others are marked stale.
  const invalidate = (queryKey: QueryKey): void => {
    void queryClient.invalidateQueries({ queryKey, refetchType: 'active' });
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
        invalidateAll(liveKeys.notifications());
        return;
      case 'unread':
        queryClient.setQueryData<UnreadMessageCounts>(liveKeys.unreadCounts(), {
          messages: frame.messages,
          requests: frame.requests,
        });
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
