import type {
  ConversationLookup,
  ConversationView,
  ErrorCode,
  MessageView,
  SharedItem,
} from '@citizenrun/shared';

import type { ChatSeal } from '@/features/sealed';
import type { FileProblem } from '@/lib/private-files';
import type { ViewState } from '@/lib/view-state';
import type { BlockFlow, Href, Paged, ReportFlow, UserEntry } from '@/lib/view-models/common.types';

import type { AttachmentNotice, ChosenAttachment } from '../data/attachment-upload';
import type {
  AttachmentLinkInput,
  ChatAttachment,
  ChatAttachmentKind,
  LocalAttachment,
} from '../data/chat-types';

export type {
  AttachmentNotice,
  AttachmentProblem,
  ChosenAttachment,
} from '../data/attachment-upload';
export type { AttachmentLinkInput, ChatAttachment, ChatAttachmentKind, LocalAttachment };

/** What the photos, videos and files of an open chat need besides their messages. */
export type AttachmentAccess = {
  /** The addresses of photos and stills on screen, by `<attachment id>:<variant>`. */
  links: Readonly<Record<string, string>>;
  /** A picture behind one of them did not load. */
  onBrokenLink: (item: AttachmentLinkInput) => void;
  /** The address of a video, asked for as it is played; null where it cannot be had. */
  onAskVideo: (attachmentId: string) => Promise<string | null>;
  /** Saves a file on the device; done when the device has it, or when it was said that it has not. */
  onSaveFile: (attachment: ChatAttachment) => Promise<void>;
  /** Of a private message: nobody but the two has seen it, and nothing says that it was checked. */
  isPrivate?: (id: string) => boolean;
};

/**
 * A page somebody shared in a private chat, with nothing asked of the server. The title is the sender's
 * word for it, and null in a message of an earlier version, which has the name in its words.
 */
export type SharedPageRef = {
  kind: 'office' | 'person' | 'user';
  id: string;
  title: string | null;
  slug: string | null;
};

/** How the photo, video or file of a private message stands. `share`: from 0 to 1. */
export type MessageFile =
  | { state: 'waiting' }
  | { state: 'preparing' | 'sending' | 'opening'; share: number }
  | { state: 'failed'; problem: FileProblem }
  | { state: 'gone' | 'damaged' | 'unreached' };

// SCR-messages-id
export type ThreadMessage = {
  message: MessageView;
  sharedPage?: SharedPageRef; // a shared thing of a private chat
  file?: MessageFile; // how the file of a private message stands, where there is something to say of it
  localAttachment: LocalAttachment | null; // the photo, video or file as the device that sent it still holds it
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
  | { seq: number; kind: 'attachment'; notice: AttachmentNotice } // what could not be taken into the bar
  | { seq: number; kind: 'notSaved' } // a file did not reach the device
  | { seq: number; kind: 'unsendable' } // the words cannot go as they are, and stand in the bar again
  | { seq: number; kind: 'error'; code: ErrorCode }; // errors:<code>

// SCR-messages-id
export type ThreadViewModel = ViewState<{
  conversation: ConversationView | null; // null: a pair with no conversation yet
  other: UserEntry;
  startMode: ConversationLookup['startMode']; // for a new pair: what the first message will create (E-MSG-13); 'not_allowed' gives composer.mode 'closed' with closedReason 'not_allowed'
  messages: Paged<ThreadMessage>; // oldest first for drawing; older pages load at the top
  attachments: AttachmentAccess;
  seenMessageId: string | null; // the newest of one's own messages at or before otherLastReadId; null when a delivered message from the other member is newer than it, and in a request or a declined conversation
  composer: {
    mode: 'open' | 'request' | 'closed'; // 'request': an incoming request of a private chat, answered with Accept
    closedReason: 'awaiting_reply' | 'not_allowed' | 'suspended' | 'unavailable' | null; // 'unavailable': private chats are not open, and nothing else is written between two people
    canAttach: boolean; // a photo, a video or a file; false in a request and when Me.flags.uploadsOpen is off
    linksAllowed: boolean; // conversation.linksClickable; a typed link in a request is refused by the API (links_not_allowed)
    readDraft: () => string; // what is typed and not sent, asked for as a bar is drawn; '' while conversation is null (no draft is stored for a pair with no conversation)
    attachment: ChosenAttachment | null;
    dragging: boolean; // a file is held over the window and the thread would take it
    sharing: SharedItem | null; // an item handed over by the picker of SCR-messages
    onDraftChange: (text: string) => void;
    onAttach: (kind: ChatAttachmentKind) => void;
    onRetryAttachment: () => void; // what was stopped or did not go up, once more
    onRemoveAttachment: () => void; // stops what is on its way, takes off anything else
    onSend: (text: string) => void;
    writesTo?: string; // the person a private field is for: under another one it is another field
    returned?: number; // how often words that were sent came back into the draft: the bar is drawn anew with them
    onAccept: () => void; // E-MSG-07
    answering: 'accept' | null; // the answer to a request while its call is in flight: that button is busy and none can be pressed
  };
  seal?: ChatSeal | undefined; // what a private chat adds; without it nothing is said of it, and nothing can be written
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
