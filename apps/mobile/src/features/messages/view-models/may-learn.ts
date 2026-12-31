import type { ConversationView } from '@citizenrun/shared';

import type { ChatView } from '@/lib/protected-chats';

/**
 * May this chat learn something about me? Whatever goes out by itself, with nobody pressing anything,
 * asks here first: earlier messages that were read, pictures that load, and links that can be followed.
 * Nothing does before the person has answered a request, nor where it is not sure who is there. Without
 * a private chat the two have to be in a conversation of before.
 */
export function mayLearnOfMe({
  chat,
  isUnsure,
  state,
}: {
  chat: Pick<ChatView, 'isRequest'> | null;
  isUnsure: boolean;
  /** How the server says that the conversation stands; null while it has said nothing. */
  state: ConversationView['state'] | null;
}): boolean {
  if (isUnsure || state === 'request_incoming') return false;
  return chat === null ? state !== null : !chat.isRequest;
}
