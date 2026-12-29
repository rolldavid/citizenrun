import type { Media, RoomSubject, SharedItem, SubjectKind, UserSummary } from '@citizenrun/shared';

// The shapes of messages and of the inbox on the wire, until the shared schemas carry them.

export type ChatKind = 'dm' | 'group' | 'discussion';
export type ChatsFilter = 'all' | ChatKind;
export type ChatAttachmentKind = 'photo' | 'video' | 'file';

export type ChatAttachment = {
  id: string;
  kind: ChatAttachmentKind;
  state: 'processing' | 'ready' | 'blocked';
  name: string | null;
  contentType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  blurhash: string | null;
};

/** What a message answers. All but the id is null where the person may not see it. */
export type RoomReply = {
  messageId: string;
  position: number | null;
  author: UserSummary | null;
  text: string | null;
};

export type RoomMessageInput = {
  sendKey: string;
  epoch: number;
  body?: string;
  replyToId?: string;
  uploadId?: string;
  shared?: { type: SubjectKind; id: string };
};

export type RoomMessageView = {
  id: string;
  position: number | null;
  /** Told to its author alone. */
  sendKey: string | null;
  author: UserSummary | null;
  own: boolean;
  sentAt: string;
  status: 'processing' | 'sent' | 'held' | 'blocked' | 'removed';
  body: string | null;
  replyTo: RoomReply | null;
  attachment: ChatAttachment | null;
  shared: SharedItem | null;
  canRemove: boolean;
};

export type RoomMessagesPage = {
  /** Rising position. */
  messages: RoomMessageView[];
  /** One's own that have no position yet. */
  pending: RoomMessageView[];
  hasBefore: boolean;
  hasAfter: boolean;
  before: number | null;
  after: number | null;
  revision: number;
};

export type RoomChanges = {
  changed: RoomMessageView[];
  removedIds: string[];
  revision: number;
  more: boolean;
  reset: boolean;
};

/** `full`: the thing itself. `thumb` a smaller photo, `poster` the still of a video. */
export type AttachmentLinkInput = { attachmentId: string; variant: 'full' | 'thumb' | 'poster' };
export type AttachmentLink = AttachmentLinkInput & { url: string; expiresAt: string };

/** `officeTypeId` names the drawing of an office, where the server says it. */
export type ChatSubject = RoomSubject & { officeTypeId?: string | null };

export type ChatThread = {
  kind: ChatKind;
  id: string;
  title: string;
  subtitle: string | null;
  photo: Media | null;
  activityAt: string;
  preview: {
    author: string | null;
    own: boolean;
    text: string | null;
    attachment: ChatAttachmentKind | null;
    /** Something of the app was sent, with no words of its own. */
    shared: boolean;
  } | null;
  unread: boolean;
  muted: boolean;
  subject: ChatSubject | null;
};

export type ChatsPage = {
  threads: ChatThread[];
  nextCursor: string | null;
  asOf: string;
  /** Something moved after `asOf`: the first page is due again. */
  headChanged: boolean;
  addedByFollowsAt: string | null;
  refreshSeconds: number;
};

/** Each count stops at 100. */
export type ChatsUnread = {
  dms: number;
  groups: number;
  discussions: number;
  requests: number;
  invitations: number;
  threads: number;
  refreshSeconds: number;
};
