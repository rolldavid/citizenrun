import type { NotificationsT } from '../email/render.ts';
import type { PushMessage } from '../push.ts';

// L-message-push: the text and the delivery fields of a message push (P-01 to P-07 are the job's).

export type MessagePushInput = {
  senderHandle: string;
  previewText: string | null;
  hasPhoto: boolean;
  hasShared: boolean;
  previewsOn: boolean;
};

/** The title is '@' plus the sender's handle; the body is the preview, or the photo, card or generic sentence (L-message-push). */
export function renderMessagePush(
  input: MessagePushInput,
  t: NotificationsT,
): { title: string; body: string } {
  // The handle is data and is not translated.
  const title = `@${input.senderHandle}`;
  // With previews off the push says only that a message arrived (CTL-29, INV-46).
  if (!input.previewsOn) {
    return { title, body: t('notifications:message.generic') };
  }
  if (input.previewText !== null) {
    return { title, body: input.previewText };
  }
  if (input.hasPhoto) {
    return { title, body: t('notifications:message.photo') };
  }
  if (input.hasShared) {
    return { title, body: t('notifications:message.shared') };
  }
  return { title, body: t('notifications:message.generic') };
}

/** Everything of a message push but its device, title and body: the message row of the push type registry. */
export function messagePushFields(
  conversationId: string,
): Omit<PushMessage, 'to' | 'title' | 'body'> {
  return {
    data: { url: `/messages/${conversationId}`, nid: null, t: 'message' },
    ttl: 3_600,
    priority: 'high',
    collapseId: `m:${conversationId}`,
    channelId: 'messages',
    sound: 'default',
  };
}
