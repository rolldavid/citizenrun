import { relativeAge } from '@citizenrun/shared';
import type { ConversationView, TFunction } from '@citizenrun/shared';

import type { ConversationRowProps } from '@/ui/components/conversation-row';

import type { ConversationEntry } from '../view-models/inbox.types';

export type PresentCtx = { locale: string; now: Date };

type LastMessage = NonNullable<ConversationView['lastMessage']>;

/** What a shared item's row says, by what was shared; one written key for each. */
function sharedPreview(sharedType: LastMessage['sharedType'], t: TFunction): string {
  switch (sharedType) {
    case 'post':
      return t('messages:preview.sharedPost');
    case 'office':
      return t('messages:preview.sharedOffice');
    case 'person':
      return t('messages:preview.sharedPerson');
    case 'user':
      return t('messages:preview.sharedUser');
    case null:
      // Nothing says what was shared: the row says no more than that the message is gone.
      return t('common:ui.message.removed');
  }
}

/** The words of the last message alone, before "You:" is put in front of one's own. */
function basePreview(last: LastMessage, t: TFunction): string {
  if (last.removed) {
    return t('common:ui.message.removed');
  }
  if (last.hidden) {
    return t('messages:preview.hidden'); // R-004
  }
  switch (last.kind) {
    case 'photo':
      return t('messages:preview.photo');
    case 'shared':
      return sharedPreview(last.sharedType, t);
    case 'text':
      return last.preview ?? t('common:ui.message.removed');
  }
}

/**
 * The preview line of a conversation: the last message's own words, or what stands for a photo, a
 * shared item, a hidden or a removed message, with "You:" in front of one's own. Null where the
 * conversation has no last message, and the row then says the message was removed.
 */
export function conversationPreview(c: ConversationView, t: TFunction): string | null {
  const last = c.lastMessage;
  if (last === null) {
    return null;
  }
  const base = basePreview(last, t);
  return last.isOwn ? t('messages:preview.you', { text: base }) : base;
}

/** C-ConversationRow's props for one conversation of the inbox or of Requests. */
export function presentConversationRow(
  entry: ConversationEntry,
  t: TFunction,
  ctx: PresentCtx,
  selectedId: string | null,
): ConversationRowProps {
  const { conversation } = entry;
  const { other, lastMessage } = conversation;
  return {
    person: {
      image: other.avatar === null ? null : { key: other.avatar.key, url: other.avatar.url },
      name: other.name,
      handle: other.handle,
    },
    preview: conversationPreview(conversation, t),
    // L-relative-age: how long ago the last message was sent, or the conversation began.
    ageLabel: relativeAge(lastMessage?.createdAt ?? conversation.createdAt, ctx.now, ctx.locale, t),
    unread: conversation.unread,
    muted: conversation.muted,
    selected: conversation.id === selectedId,
    href: entry.href,
    testID: 'messages.row',
  };
}
