import type {
  AttachmentLinksBody,
  AttachmentLinksResponse,
  ChatAttachment,
  ChatKind,
} from '@citizenrun/shared';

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

/** What goes with a message, as the device that sent it holds it. */
export type LocalAttachment = {
  kind: ChatAttachmentKind;
  /** Of a file alone. */
  name: string | null;
  contentType: string;
  uri: string;
  size: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  /** Of a private video: made here, and drawn until it plays. */
  still?: { uri: string; size: number };
};

/** `full`: the thing itself. `thumb` a smaller photo, `poster` the still of a video. */
export type AttachmentLinkInput = AttachmentLinksBody['items'][number];
export type AttachmentLink = AttachmentLinksResponse['links'][number];
