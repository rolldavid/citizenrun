import type { ChatAttachment, ChatKind } from '@citizenrun/shared';

export type {
  ChatAttachment,
  ChatKind,
  ChatThread,
  ChatsPage,
  ChatsUnread,
  RoomChanges,
  RoomMessageInput,
  RoomMessageView,
  RoomMessagesPage,
  RoomReply,
} from '@citizenrun/shared';

export type ChatsFilter = 'all' | ChatKind;
export type ChatAttachmentKind = ChatAttachment['kind'];

// The addresses of what is attached, until the shared schemas carry them.

/** `full`: the thing itself. `thumb` a smaller photo, `poster` the still of a video. */
export type AttachmentLinkInput = { attachmentId: string; variant: 'full' | 'thumb' | 'poster' };
export type AttachmentLink = AttachmentLinkInput & { url: string; expiresAt: string };
