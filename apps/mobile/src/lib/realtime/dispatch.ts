import type { Me, WsServerFrame } from '@citizenrun/shared';
import type { UnreadMessageCounts } from '@citizenrun/shared/api';
import type { QueryClient, QueryKey } from '@tanstack/react-query';

import { CHATS_EVERY_MS } from './chats-reads';
import type { LiveThread } from './live-thread';
import { COMPANION_MS, pageReads } from './page-reads-holder';
import { liveKeys } from './query-keys';
import { readAgain, readAllAgain } from './read-again';
import { refreshChats } from './refresh';

// L-realtime-dispatch: each frame's cache action, and the resync procedure. What a frame reads of
// messages and of Activity is in page-events.ts; before that has loaded it is every loaded page.

export type Dispatcher = { dispatch(frame: WsServerFrame): void; resync(): void };

export function createDispatcher(queryClient: QueryClient, liveThread: LiveThread): Dispatcher {
  let messageAt = -Infinity;
  // A read under way may be older than what a frame has just set, and would take it back.
  const readOver = (queryKey: QueryKey): void => {
    if (queryClient.isFetching({ queryKey, exact: true }) > 0) readAgain(queryClient, queryKey);
  };
  const readAllOf = (conversationId: string | null): void => {
    if (conversationId !== null) {
      readAgain(queryClient, liveKeys.conversation(conversationId));
      readAllAgain(queryClient, liveKeys.messages(conversationId));
    }
    readAllAgain(queryClient, liveKeys.conversationLists());
  };

  const resync = (): void => {
    readAgain(queryClient, liveKeys.unreadCounts());
    readAgain(queryClient, liveKeys.me());
    refreshChats(queryClient);
    const parts = pageReads();
    if (parts !== null) {
      parts.onResync(queryClient, liveThread.get());
      return;
    }
    readAllOf(liveThread.get());
    readAllAgain(queryClient, liveKeys.notifications());
  };

  const dispatch = (frame: WsServerFrame): void => {
    const parts = pageReads();
    switch (frame.type) {
      case 'message':
      case 'request':
        messageAt = Date.now();
        // One in the chat on screen is read in a moment, and is not counted before.
        refreshChats(
          queryClient,
          frame.conversationId === liveThread.get() ? CHATS_EVERY_MS : undefined,
        );
        if (parts === null) readAllOf(frame.conversationId);
        else {
          const messageId = frame.type === 'message' ? frame.messageId : null;
          parts.onMessage(queryClient, frame.conversationId, messageId);
        }
        return;
      case 'read':
        if (parts === null) readAgain(queryClient, liveKeys.conversation(frame.conversationId));
        else parts.refreshConversation(queryClient, frame.conversationId);
        return;
      case 'notification':
        // No cached Me stays absent.
        queryClient.setQueryData<Me>(liveKeys.me(), (old) =>
          old === undefined ? old : { ...old, unreadNotifications: frame.unreadNotifications },
        );
        readOver(liveKeys.me());
        if (parts === null) readAllAgain(queryClient, liveKeys.notifications());
        else parts.refreshNotifications(queryClient);
        return;
      case 'unread':
        // A block and an account that goes send it alone; one follows each message.
        if (parts !== null) parts.onUnread(queryClient, liveThread.get());
        else if (Date.now() - messageAt >= COMPANION_MS) readAllOf(liveThread.get());
        // One follows each message, whose own frame has read the inbox.
        if (Date.now() - messageAt >= COMPANION_MS) refreshChats(queryClient);
        messageAt = -Infinity;
        queryClient.setQueryData<UnreadMessageCounts>(liveKeys.unreadCounts(), {
          messages: frame.messages,
          requests: frame.requests,
        });
        readOver(liveKeys.unreadCounts());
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
