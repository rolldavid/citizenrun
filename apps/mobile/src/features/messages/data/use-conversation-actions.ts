import type { ConversationView, MessageView } from '@citizenrun/shared';
import {
  acceptConversation,
  declineConversation,
  deleteConversation,
  markConversationRead,
  removeMessage,
  updateConversation,
} from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query';
import { useMemo } from 'react';

import { liveSocket } from '@/lib/realtime/live-thread';
import { liveKeys } from '@/lib/realtime/query-keys';
import {
  refreshConversation,
  refreshConversationLists,
  refreshCounts,
  refreshThread,
} from '@/lib/realtime/refresh';

import { changeChat, dropChat } from './use-chats';
import { invalidateConversationLists } from './use-send-message';

// E-MSG-06 to E-MSG-11. None is optimistic: each call waits for the answer, then patches or
// invalidates. A failed call rejects with the ApiError.

export type ConversationActions = {
  accept: () => Promise<void>; // E-MSG-07
  decline: () => Promise<void>; // E-MSG-08
  setMuted: (muted: boolean) => Promise<void>; // E-MSG-10
  deleteConversation: () => Promise<void>; // E-MSG-11
  removeMessage: (messageId: string) => Promise<void>; // E-MSG-06
  markRead: (messageId: string) => Promise<void>; // E-MSG-09
};

function invalidate(client: QueryClient, queryKey: QueryKey): void {
  void client.invalidateQueries({ queryKey, refetchType: 'active' });
}

/** What waits and what is unread, as the menu and the inbox count it. */
function readCountsAgain(client: QueryClient): void {
  invalidate(client, liveKeys.unreadCounts());
  invalidate(client, liveKeys.chatsUnread());
}

function markStale(client: QueryClient, queryKey: QueryKey): void {
  void client.invalidateQueries({ queryKey, refetchType: 'none' });
}

type Pages<Item> = Partial<InfiniteData<{ items: Item[] }>>;

/** Changes one row wherever the pages under a key hold it. */
function patchRow<Item extends { id: string }>(
  client: QueryClient,
  queryKey: QueryKey,
  id: string,
  change: (row: Item) => Item,
): void {
  client.setQueriesData<Pages<Item>>({ queryKey }, (data) => {
    if (data?.pages?.some((page) => page.items.some((row) => row.id === id)) !== true) return data;
    const pages = data.pages.map((page) => ({
      ...page,
      items: page.items.map((row) => (row.id === id ? change(row) : row)),
    }));
    return { ...data, pages };
  });
}

/** A conversation the viewer has read up to a message, as the server now has it. */
function readUpTo(conversation: ConversationView, messageId: string): ConversationView {
  const { lastReadId, lastMessage, unread } = conversation;
  if (lastReadId !== null && lastReadId >= messageId) return conversation;
  return {
    ...conversation,
    lastReadId: messageId,
    unread: unread && lastMessage !== null && lastMessage.id > messageId,
  };
}

/** A removed message, as both members see it (E-MSG-04). */
function asRemoved(message: MessageView): MessageView {
  return { ...message, removed: true, body: null, photo: null, shared: null };
}

/** Drops the conversation's E-MSG-03 and E-MSG-04 queries: it is no longer the viewer's to read. */
function dropThread(client: QueryClient, conversationId: string): void {
  client.removeQueries({ queryKey: liveKeys.conversation(conversationId) });
  for (const queryKey of liveKeys.messages(conversationId)) client.removeQueries({ queryKey });
}

function writeConversation(client: QueryClient, conversation: ConversationView): void {
  client.setQueryData<ConversationView>(liveKeys.conversation(conversation.id), conversation);
}

export function useConversationActions(conversationId: string | null): ConversationActions {
  const client = useQueryClient();
  return useMemo<ConversationActions>(() => {
    if (conversationId === null) {
      const nothing = (): Promise<void> => Promise.resolve();
      return {
        accept: nothing,
        decline: nothing,
        setMuted: nothing,
        deleteConversation: nothing,
        removeMessage: nothing,
        markRead: nothing,
      };
    }
    const id = conversationId;
    return {
      accept: async () => {
        const answer: ConversationView = await acceptConversation(id);
        writeConversation(client, answer);
        invalidateConversationLists(client);
        readCountsAgain(client);
        refreshThread(client, id, null);
      },
      decline: async () => {
        await declineConversation(id);
        dropThread(client, id);
        dropChat(client, 'dm', id);
        invalidateConversationLists(client);
        readCountsAgain(client);
      },
      setMuted: async (muted) => {
        const answer: ConversationView = await updateConversation(id, { muted });
        writeConversation(client, answer);
        changeChat(client, 'dm', id, { muted });
        refreshConversationLists(client, id);
      },
      deleteConversation: async () => {
        await deleteConversation(id);
        dropThread(client, id);
        dropChat(client, 'dm', id);
        invalidateConversationLists(client);
        readCountsAgain(client);
      },
      removeMessage: async (messageId) => {
        await removeMessage(messageId);
        const [, pages] = liveKeys.messages(id);
        if (pages !== undefined) patchRow(client, pages, messageId, asRemoved);
        // While the socket is open the removal's own event reads the rest.
        if (liveSocket.isOpen()) return;
        refreshThread(client, id, messageId);
        refreshConversation(client, id);
        refreshConversationLists(client, id);
      },
      markRead: async (messageId) => {
        await markConversationRead(id, { messageId });
        // A read under way may be older than the mark, and would take it back: once more after it.
        const isRead = (queryKey: QueryKey): boolean => client.isFetching({ queryKey }) > 0;
        const readsConversation = isRead(liveKeys.conversation(id));
        const readsLists = liveKeys.conversationLists().some(isRead);
        // The answer says all that changed, so nothing is read for it.
        client.setQueryData<ConversationView>(liveKeys.conversation(id), (held) =>
          held === undefined ? held : readUpTo(held, messageId),
        );
        markStale(client, liveKeys.conversation(id));
        for (const queryKey of liveKeys.conversationLists()) {
          patchRow<ConversationView>(client, queryKey, id, (row) => readUpTo(row, messageId));
          markStale(client, queryKey);
        }
        if (readsConversation) refreshConversation(client, id);
        if (readsLists) refreshConversationLists(client, id);
        changeChat(client, 'dm', id, { unread: false });
        markStale(client, liveKeys.unreadCounts());
        // While the socket is open the mark's own event has the counts read.
        if (!liveSocket.isOpen()) refreshCounts(client);
      },
    };
  }, [client, conversationId]);
}
