import type { QueryClient } from '@tanstack/react-query';

import { readChats } from './chats-reads';
import { pageReads } from './page-reads-holder';
import { liveKeys } from './query-keys';
import { readAgain, readAllAgain } from './read-again';

// What a write in Messages reads again. With page-reads.ts it is a page; before that has loaded,
// every loaded page.

/** A conversation's data (E-MSG-03). */
export function refreshConversation(client: QueryClient, conversationId: string): void {
  const parts = pageReads();
  if (parts === null) readAgain(client, liveKeys.conversation(conversationId));
  else parts.refreshConversation(client, conversationId);
}

/** A thread (E-MSG-04): its newest page, or the older stretch that holds the message. */
export function refreshThread(
  client: QueryClient,
  conversationId: string,
  messageId: string | null,
): void {
  const parts = pageReads();
  if (parts === null) readAllAgain(client, liveKeys.messages(conversationId));
  else parts.refreshThread(client, conversationId, messageId);
}

/** What the menu and the filters count, with what came within the last second. */
export function refreshCounts(client: QueryClient, wait = 0): void {
  readChats(client, liveKeys.chatsUnread(), wait);
}

/** The first page of the inbox on screen, and its counts, because of an event. */
export function refreshChats(client: QueryClient, wait = 0): void {
  readChats(client, liveKeys.chats(), wait);
  refreshCounts(client, wait);
}

/** The same after a press of the person, who is not to wait for it. */
export function refreshChatsNow(client: QueryClient): void {
  readAllAgain(client, [liveKeys.chats(), liveKeys.chatsUnread()]);
}

/** The top of each mounted conversation list (E-MSG-01), and the row of the conversation named. */
export function refreshConversationLists(
  client: QueryClient,
  conversationId: string | null,
  withCounts = true,
): void {
  readChats(client, liveKeys.chats(), 0);
  if (withCounts) refreshCounts(client);
  const parts = pageReads();
  if (parts === null) readAllAgain(client, liveKeys.conversationLists());
  else parts.refreshConversationLists(client, conversationId);
}
