import type { ConversationView } from '@citizenrun/shared';
import {
  acceptConversation,
  declineConversation,
  deleteConversation,
  markConversationRead,
  removeMessage,
  updateConversation,
} from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { useMemo } from 'react';

import { liveKeys } from '@/lib/realtime/query-keys';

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

function invalidateMessages(client: QueryClient, conversationId: string): void {
  for (const queryKey of liveKeys.messages(conversationId)) invalidate(client, queryKey);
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
        invalidate(client, liveKeys.unreadCounts());
        invalidateMessages(client, id);
      },
      decline: async () => {
        await declineConversation(id);
        dropThread(client, id);
        invalidateConversationLists(client);
        invalidate(client, liveKeys.unreadCounts());
      },
      setMuted: async (muted) => {
        const answer: ConversationView = await updateConversation(id, { muted });
        writeConversation(client, answer);
        invalidateConversationLists(client);
      },
      deleteConversation: async () => {
        await deleteConversation(id);
        dropThread(client, id);
        invalidateConversationLists(client);
        invalidate(client, liveKeys.unreadCounts());
      },
      removeMessage: async (messageId) => {
        await removeMessage(messageId);
        invalidateMessages(client, id);
        invalidate(client, liveKeys.conversation(id));
        invalidateConversationLists(client);
      },
      markRead: async (messageId) => {
        await markConversationRead(id, { messageId });
        invalidate(client, liveKeys.conversation(id));
        invalidate(client, liveKeys.unreadCounts());
        invalidateConversationLists(client);
      },
    };
  }, [client, conversationId]);
}
