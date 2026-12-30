import {
  getGetConversationQueryKey,
  getGetMeQueryKey,
  getGetUnreadMessageCountsQueryKey,
  getListConversationsInfiniteQueryKey,
  getListConversationsQueryKey,
  getListMessagesInfiniteQueryKey,
  getListMessagesQueryKey,
  getListNotificationsInfiniteQueryKey,
  getListNotificationsQueryKey,
} from '@citizenrun/shared/api';
import type { QueryKey } from '@tanstack/react-query';

// Every key the live updates touch, from the generated key functions only. A list key with no
// parameters is the path-only key, which matches every parameter set by prefix (both boxes, every
// cursor); the infinite key is added so a list matches whichever hook a screen mounts.
export const liveKeys: {
  unreadCounts(): QueryKey;
  me(): QueryKey;
  conversationLists(): readonly QueryKey[];
  conversation(id: string): QueryKey;
  messages(id: string): readonly QueryKey[];
  notifications(): readonly QueryKey[];
  /** Every list of the inbox. */
  chats(): QueryKey;
  chatsUnread(): QueryKey;
} = {
  // E-MSG-12
  unreadCounts: () => getGetUnreadMessageCountsQueryKey(),
  // E-ME-01
  me: () => getGetMeQueryKey(),
  // E-MSG-01
  conversationLists: () => [getListConversationsQueryKey(), getListConversationsInfiniteQueryKey()],
  // E-MSG-03
  conversation: (id) => getGetConversationQueryKey(id),
  // E-MSG-04
  messages: (id) => [getListMessagesQueryKey(id), getListMessagesInfiniteQueryKey(id)],
  // E-NOTIF-01
  notifications: () => [getListNotificationsQueryKey(), getListNotificationsInfiniteQueryKey()],
  // Written out until the generated client holds the inbox.
  chats: () => ['/v1/chats'],
  chatsUnread: () => ['/v1/chats/unread'],
};
