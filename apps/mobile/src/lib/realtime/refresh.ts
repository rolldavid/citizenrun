import type { QueryClient } from '@tanstack/react-query';

import { readHeadOnly, readWhole, noteRow } from './list-head';
import { CONVERSATION_PACE, LIST_PACE, PAGE_PACE, askRead, markStale } from './live-reads';
import type { Pace } from './live-reads';
import { liveKeys } from './query-keys';
import { checkShown, noteMessage, readOlderOnly } from './thread-history';

// L-realtime-dispatch: what one event reads. Only mounted queries are read; the others are marked
// out of date.

/** One read of a conversation's data (E-MSG-03). */
export function refreshConversation(client: QueryClient, conversationId: string): void {
  const queryKey = liveKeys.conversation(conversationId);
  markStale(client, queryKey);
  for (const query of client.getQueryCache().findAll({ queryKey })) {
    askRead(client, query, CONVERSATION_PACE);
  }
}

/** One read of a thread: its newest page, or the older stretch that holds the message. */
export function refreshThread(
  client: QueryClient,
  conversationId: string,
  messageId: string | null,
): void {
  for (const queryKey of liveKeys.messages(conversationId)) {
    markStale(client, queryKey);
    for (const query of client.getQueryCache().findAll({ queryKey })) {
      const asked = noteMessage(query, messageId);
      if (asked === 'recent') askRead(client, query, PAGE_PACE);
      if (asked === 'older') readOlder(client, query);
    }
  }
}

type AnyQuery = Parameters<typeof askRead>[1];

function readOlder(client: QueryClient, query: AnyQuery): void {
  askRead(client, query, PAGE_PACE, {
    join: true,
    before: () => {
      readOlderOnly(query);
    },
  });
}

/** Keeps which messages are on screen, and reads their stretch when events may have been missed since it was read. */
export function showMessages(
  client: QueryClient,
  conversationId: string,
  messageIds: readonly string[],
): void {
  for (const queryKey of liveKeys.messages(conversationId)) {
    for (const query of client.getQueryCache().findAll({ queryKey })) {
      if (checkShown(client, query, messageIds)) readOlder(client, query);
    }
  }
}

function readHeads(
  client: QueryClient,
  keys: ReturnType<typeof liveKeys.notifications>,
  id: string | null,
  pace: Pace,
): void {
  for (const queryKey of keys) {
    markStale(client, queryKey);
    for (const query of client.getQueryCache().findAll({ queryKey, type: 'active' })) {
      if (id !== null) noteRow(query, id);
      askRead(client, query, pace, {
        join: true,
        before: () => {
          readHeadOnly(query);
        },
      });
    }
  }
}

/** The top of each mounted conversation list (E-MSG-01), and the row of the conversation named. */
export function refreshConversationLists(client: QueryClient, conversationId: string | null): void {
  readHeads(client, liveKeys.conversationLists(), conversationId, LIST_PACE);
}

/** The top of the Activity list (E-NOTIF-01). */
export function refreshNotifications(client: QueryClient): void {
  readHeads(client, liveKeys.notifications(), null, LIST_PACE);
}

/** Every loaded page of the conversation lists and of Activity. */
export function refreshWholeLists(client: QueryClient): void {
  for (const queryKey of [...liveKeys.conversationLists(), ...liveKeys.notifications()]) {
    markStale(client, queryKey);
    for (const query of client.getQueryCache().findAll({ queryKey, type: 'active' })) {
      readWhole(query);
      askRead(client, query, LIST_PACE);
    }
  }
}
