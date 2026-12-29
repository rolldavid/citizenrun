import type {
  ConversationLookup,
  ConversationView,
  StartConversationResponse,
} from '@citizenrun/shared';
import {
  getGetConversationQueryKey,
  getListMessagesInfiniteQueryKey,
  startConversation,
} from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';
import { useMemo } from 'react';

import { refreshConversationLists } from '@/lib/realtime/refresh';

import { conversationLookupOptions } from './use-conversation-lookup';
import {
  START_CONVERSATION_KEY,
  insertConfirmedMessage,
  messageBody,
  useLocalSendMutation,
} from './use-send-message';
import type { LocalSend } from './use-send-message';
import { releaseLocalPhoto } from './use-message-photo';
import type { MessagePage } from './use-thread';

/** E-MSG-02 to the send's recipient; the recipient travels in the variables, so a retry reaches the same user. */
function startFor(v: LocalSend): Promise<StartConversationResponse> {
  const userId = v.recipientId;
  if (userId === null) {
    return Promise.reject(new Error('A first message needs a recipient'));
  }
  return startConversation({ userId, message: messageBody(v.input) }).then(
    (answer) => answer as StartConversationResponse, // the response's schema; the generated model types a photo's media apart
  );
}

/** E-MSG-02 to each send's recipientId; the same retry, network mode, retry and discard as useSendMessage. */
export function useStartConversation(): {
  start: (v: LocalSend) => void;
  retry: (messageId: string) => void;
  discard: (messageId: string) => void;
} {
  const { send, retry, discard } = useLocalSendMutation<StartConversationResponse>(
    START_CONVERSATION_KEY,
    startFor,
    (client, answer, variables) => {
      const conversation: ConversationView = answer.conversation;
      const id = conversation.id;
      client.setQueryData<ConversationView>(getGetConversationQueryKey(id), conversation);
      const messagesKey = getListMessagesInfiniteQueryKey(id);
      if (client.getQueryData(messagesKey) === undefined) {
        client.setQueryData<InfiniteData<MessagePage, string | undefined>>(messagesKey, {
          pages: [{ items: [answer.message], nextCursor: null }],
          pageParams: [undefined],
        });
      } else {
        insertConfirmedMessage(client, id, answer.message);
      }
      // The thread watches the lookup to replace its route with the conversation's.
      if (variables.recipientId !== null) {
        client.setQueryData<ConversationLookup>(
          conversationLookupOptions(variables.recipientId).queryKey,
          { conversation, startMode: null },
        );
      }
      refreshConversationLists(client, id);
      releaseLocalPhoto(answer.message.id);
    },
  );
  return useMemo(() => ({ start: send, retry, discard }), [send, retry, discard]);
}
