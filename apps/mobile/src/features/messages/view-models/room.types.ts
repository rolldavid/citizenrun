import type {
  UserSummary,
  DiscussionState,
  ErrorCode,
  RoomSubject,
  RoomView,
  SharedItem,
} from '@citizenrun/shared';

import type { ChatSeal } from '@/features/sealed';
import type { BlockFlow, Href, ReportFlow } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

import type { ChosenAttachment } from '../data/attachment-upload';
import type {
  ChatAttachment,
  ChatAttachmentKind,
  LocalAttachment,
  RoomMessageView,
  RoomReply,
} from '../data/chat-types';

import type { GroupEntry } from './group.types';
import type { AttachmentAccess, SharedPageRef, ThreadToast } from './thread.types';

export type { ChatAttachment, ChatAttachmentKind, LocalAttachment, RoomMessageView, RoomReply };

/** One message of a room, or one on its way into it. */
export type RoomEntry = {
  /** The same from the moment a message is written, so its line is never drawn anew. */
  key: string;
  message: RoomMessageView;
  /** What the device sends and the server has not answered yet. */
  local: {
    status: 'pending' | 'failed';
    errorCode: ErrorCode | null;
    /** It was refused because the message it answers is gone. */
    isReplyRefused: boolean;
    /** Nothing makes it whole: it can only be dropped. */
    isBroken?: boolean;
  } | null;
  /** The photo, video or file as the device that sent it still holds it. */
  localAttachment: LocalAttachment | null;
  /** A page somebody shares in a private group, as the encrypted text names it. */
  sharedPage?: SharedPageRef;
  sharedHref?: Href | null;
  /** It came while the room was open: it rises into place once. */
  enter: 'sent' | 'incoming' | null;
};

/** One end of what is read: there is more, it is on its way, it failed, or it is all there. */
export type RoomEdge = 'more' | 'loading' | 'failed' | 'end';

export type RoomClosed = 'suspended' | 'read_only' | 'archived' | 'moved' | 'paused' | 'restricted';

export type RoomComposer = {
  /** Why nothing can be written; null where one may write. */
  closed: { reason: RoomClosed; until: string | null } | null;
  /** What can be sent besides words. */
  attach: readonly ChatAttachmentKind[];
  /** In a room with a pause between messages: when the next one may be sent. */
  nextAt: string | null;
  /** What is typed and not sent. A bar asks once, as it is drawn: also after a pause of the room. */
  readDraft: () => string;
  /** How often words that could not be kept came back into the bar: it is another one then. */
  returned?: number;
  onDraftChange: (text: string) => void;
  /** The message that is being answered. */
  replyTo: RoomMessageView | null;
  onReply: (messageId: string | null) => void;
  sharing: SharedItem | null;
  attachment: ChosenAttachment | null;
  dragging: boolean;
  onAttach: (kind: ChatAttachmentKind) => void;
  onRetryAttachment: () => void;
  onRemoveAttachment: () => void;
  onSend: (text: string) => void;
};

/** Somebody of a group: the person of this device, or somebody else; null for somebody who is hidden. */
export type GroupSomebody = 'viewer' | UserSummary | null;

/**
 * What a yes changes in a private group, all of it: nobody agrees to what is not named here. The names of
 * devices are known of the own ones alone: nobody else is told them.
 */
export type GroupChanges = {
  comeIn: readonly (UserSummary | null)[];
  /** They become admins; somebody who comes in as one stands in both. */
  admins: readonly GroupSomebody[];
  noAdmins: readonly GroupSomebody[];
  gone: readonly (UserSummary | null)[];
  /**
   * Less is known of the devices of these people than the group went by: those named here, which they may
   * have taken off, come in again (null: one without a name here). None: one of theirs may be missing.
   */
  back: readonly { somebody: GroupSomebody; devices: readonly (string | null)[] }[];
};

/** What only the person of this device can say about a private group. One at a time. */
export type RoomQuestion = {
  /** Another one as soon as anything of what is asked is another: an answer is for this one alone. */
  key: string;
  /** The person of this device, for the line that is about them. */
  viewer: UserSummary;
  /** This device knows one lead, or nobody, and is told another; null where the lead stays. */
  lead: { now: GroupSomebody | 'nobody'; next: GroupSomebody } | null;
  /** Besides the lead. What the old lead does from then on stands here too. */
  changes: GroupChanges;
  answering: 'yes' | 'no' | null;
  /** Both take the key of what was on the screen. */
  onYes: (key: string) => void;
  onNo: (key: string) => void;
};

/** The sheet of a group over its chat; a new `seq` is a new sheet. */
export type GroupPanel = {
  seq: number;
  open: boolean;
  entry: GroupEntry;
  onClose: () => void;
  /** Leaves the group at once: it has another owner now. */
  onLeave: () => void;
  /** In a private group: opens the question once more that was answered with no. */
  onAnswer?: (key: string) => void;
  /** In a private group: asks whether somebody in it is to be reported. */
  onReport?: (person: UserSummary) => void;
};

export type RoomToast =
  | ThreadToast
  | { seq: number; kind: 'copied' }
  /** Another discussion could not be opened, by what its door says. */
  | { seq: number; kind: 'door'; state: DiscussionState };

/** A room as its member sees it. */
export type RoomMember = {
  access: 'member';
  room: RoomView;
  recordHref: Href | null;
  entries: readonly RoomEntry[];
  older: RoomEdge;
  newer: RoomEdge;
  onOlder: () => void;
  onNewer: () => void;
  /** The place read up to as the room was opened, where something newer waited: the line stands there. */
  newFrom: number | null;
  /** Something came that was not on screen yet. */
  hasUnseen: boolean;
  /** Shows a message; a new `seq` is a new request. */
  show: { seq: number; key: string | null };
  /** Each new value shows the newest message. */
  toEnd: number;
  /** The reader stands at the newest message. */
  atEnd: boolean;
  /** What a private group adds. A discussion has none, and nothing is said of it. */
  seal?: ChatSeal;
  /** Stands in the place of the message bar until it is answered. In a private group alone. */
  question?: RoomQuestion | null;
  attachments: AttachmentAccess;
  onNewest: () => void;
  /** The profile of somebody who wrote here. */
  onOpenAuthor: (author: UserSummary) => void;
  onQuote: (reply: RoomReply) => void;
  onVisible: (keys: readonly string[]) => void;
  onAtEnd: (atEnd: boolean) => void;
  composer: RoomComposer;
  onRetry: (key: string) => void;
  onDiscard: (key: string) => void;
  onCopy: (messageId: string) => void;
  onRemove: (messageId: string) => void;
  onReportMessage: (messageId: string) => void;
  /** Reports the group; null for a discussion, where a message is reported. */
  onReportRoom: (() => void) | null;
  onToggleMute: () => void;
  onLeave: () => void;
  /**
   * Takes what is left of a private group off this person's devices. Only once they are out of it: nothing
   * else is done there then.
   */
  onDelete?: (() => void) | null;
  leaving: boolean;
  /** Who is in the group; null for a discussion, which tells nobody. */
  onOpenGroup: (() => void) | null;
  /** The viewer owns the group: they choose who takes it over before they leave. Null: they just leave. */
  onHandOver: (() => void) | null;
  /** Null before the sheet was ever opened. */
  group: GroupPanel | null;
  /** Opens the discussion that goes on in place of a frozen one. */
  onDiscuss: () => void;
  discussing: boolean;
  report: ReportFlow;
  block: BlockFlow;
};

/** A discussion as somebody sees it who is not in it. */
export type RoomOutside = {
  access: 'none';
  subject: RoomSubject;
  recordHref: Href;
  state: DiscussionState;
  /** The person left it on this visit. */
  justLeft: boolean;
  joining: boolean;
  onJoin: () => void;
};

/** A private group as somebody sees it who is invited: nothing that is written in it is here. */
export type RoomInvited = {
  access: 'invited';
  /** Null where nobody whose word counts has said what it is called. */
  name: string | null;
  /** Null for somebody who is hidden; not there where nobody knows who put this person in. */
  inviter?: UserSummary | null;
  /** Who let this person in, where that was not the one who invited; null for somebody who is hidden. */
  letInBy?: UserSummary | null;
  people: number;
  isFull: boolean;
  answering: 'join' | 'notNow' | null;
  /** Null while it is not known to whom the yes would be said, or to which group. */
  onJoin: (() => void) | null;
  onNotNow: () => void;
};

export type RoomReady = (RoomMember | RoomOutside | RoomInvited) & {
  zone: string;
  toast: RoomToast | null;
  onRefresh: () => void;
};

/** A group that this device has shown as its member's own, and that is closed to them now. */
export type RoomNoAccess = {
  status: 'error';
  code: 'not_found';
  onRetry: () => void;
  wasMember: true;
};

export type RoomViewModel = ViewState<RoomReady> | RoomNoAccess;
