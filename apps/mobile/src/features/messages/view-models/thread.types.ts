import type {
  ConversationLookup,
  ConversationView,
  ErrorCode,
  MessageView,
  SharedItem,
} from '@citizenrun/shared';

import type { ViewState } from '@/lib/view-state';
import type { BlockFlow, Href, Paged, ReportFlow, UserEntry } from '@/lib/view-models/common.types';

// SCR-messages-id
export type ThreadMessage = {
  message: MessageView;
  local: 'pending' | 'failed' | null; // an optimistic bubble not yet confirmed, or one whose send failed (L-optimistic-send)
  failureCode: ErrorCode | null;
  revealed: boolean; // a collapsed message the viewer chose to show, this visit only
  enter: 'sent' | 'incoming' | null; // arrived while the thread was open: runs MO-messages once
  sharedHref: Href | null; // where the shared item's card leads; null when unavailable
  onRetry: (() => void) | null;
  onDiscard: (() => void) | null;
  onReveal: (() => void) | null;
  onRemove: (() => void) | null; // one's own sent message (E-MSG-06)
  onReport: (() => void) | null;
  onCopy: (() => void) | null; // always null: PM-share has no member that copies text, so a bubble's menu has no Copy item
};

// SCR-messages-id
export type ThreadToast =
  | { seq: number; kind: 'photoOnly' } // a message holds a photo alone
  | {
      seq: number;
      kind: 'upload';
      copy: 'failed' | 'prepareFailed' | 'photoTooLarge' | 'unsupportedFormat' | 'photosBlocked';
    } // common:device.upload.<copy>, or common:device.photos.blocked
  | { seq: number; kind: 'error'; code: ErrorCode }; // errors:<code>

// SCR-messages-id
export type ThreadViewModel = ViewState<{
  conversation: ConversationView | null; // null: a pair with no conversation yet
  other: UserEntry;
  startMode: ConversationLookup['startMode']; // for a new pair: what the first message will create (E-MSG-13); 'not_allowed' gives composer.mode 'closed' with closedReason 'not_allowed'
  messages: Paged<ThreadMessage>; // oldest first for drawing; older pages load at the top
  seenMessageId: string | null; // the newest of one's own messages at or before otherLastReadId; null when a delivered message from the other member is newer than it, and in a request or a declined conversation
  composer: {
    mode: 'open' | 'request' | 'closed'; // 'request': an incoming request, answered with Accept and Decline
    closedReason: 'awaiting_reply' | 'not_allowed' | 'dms_paused' | 'suspended' | null;
    canAttachPhoto: boolean; // false in a request and when Me.flags.uploadsOpen is off
    linksAllowed: boolean; // conversation.linksClickable; a typed link in a request is refused by the API (links_not_allowed)
    readDraft: () => string; // what is typed and not sent, asked for as a bar is drawn; '' while conversation is null (no draft is stored for a pair with no conversation)
    attachment: {
      previewUri: string;
      status: 'ready' | 'uploading' | 'failed';
      size: number | null; // bytes of what is sent; null until the photo is made ready
      progress: number | null; // 0 to 1 while it uploads; null before the first byte
    } | null;
    dragging: boolean; // a file is held over the window and the thread would take it
    sharing: SharedItem | null; // an item handed over by the picker of SCR-messages
    onDraftChange: (text: string) => void;
    onPickPhoto: () => void;
    onRetryAttachment: () => void; // the same prepared photo once more, under a new ticket
    onRemoveAttachment: () => void;
    onSend: (text: string) => void;
    onAccept: () => void; // E-MSG-07
    onDecline: () => void; // E-MSG-08
    answering: 'accept' | 'decline' | null; // the answer to a request while its call is in flight: that button is busy and neither can be pressed
    pausedMessage: string | null; // Me.flags.dmsOpen.message: the closed line when closedReason is 'dms_paused'; null draws errors:dms_paused
  };
  muted: boolean;
  unverifiedCandidate: boolean; // ConversationView.unverifiedCandidate; false for a pair with no conversation
  zone: string; // the device's time zone, read once from push.deviceTimezone() (PM-push); the thread's stamps are formatted in it
  onToggleMute: () => void; // E-MSG-10
  onDeleteConversation: () => void; // E-MSG-11, after the confirming dialog
  onVisibleChange: (visibleMessageIds: readonly string[]) => void; // fed by C-List's onVisibleChange: the read marker (E-MSG-09) follows what is on screen
  toast: ThreadToast | null; // a new seq is a new toast, shown once
  report: ReportFlow;
  block: BlockFlow;
  onRefresh: () => void;
}>;

// SCR-messages-id: the data of the ready state, which the thread's builder and components take.
export type ThreadReady = Extract<ThreadViewModel, { status: 'ready' }>['data'];
