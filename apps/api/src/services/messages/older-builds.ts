import { clientHasChats, createI18n } from '@citizenrun/shared';
import type { ConversationView, MessageView } from '@citizenrun/shared';
import type { ClientValue } from '../../middleware/client-version.ts';

// A build from before Chats knows text, photos and cards. A video or a file without words would be an
// empty bubble there, so one fixed sentence stands in for it. A build with Chats gets no such text.

/** The parsed client header of the request. */
type Client = { value: ClientValue } | null | undefined;

let serverI18n: ReturnType<typeof createI18n> | null = null;

/** The sentence for this build, or null when it can show what was sent. */
function standIn(client: Client): string | null {
  const value = client?.value;
  if (value === undefined || clientHasChats(value.platform, value.version?.join('.') ?? null)) {
    return null;
  }
  serverI18n ??= createI18n({ lng: 'en' });
  return serverI18n.t('messages:attachment.olderBuild');
}

export function messageFor(client: Client, message: MessageView): MessageView {
  if (message.attachment == null || message.body !== null || message.removed) {
    return message;
  }
  const sentence = standIn(client);
  return sentence === null ? message : { ...message, body: sentence };
}

export function conversationFor(client: Client, conversation: ConversationView): ConversationView {
  const last = conversation.lastMessage;
  if (last?.attachment === undefined || last.preview !== null) {
    return conversation;
  }
  const sentence = standIn(client);
  return sentence === null
    ? conversation
    : { ...conversation, lastMessage: { ...last, preview: sentence } };
}
