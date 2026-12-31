import type { ChatsSeal } from '@/features/sealed';
import type { ConversationView, ErrorCode, FlagState, InvitationView } from '@citizenrun/shared';

import type { Href, Paged } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

import type { ChatKind, ChatThread, ChatsFilter } from '../data/chat-types';

import type { SheetToast } from './new-chat.types';

export type { ChatKind, ChatThread, ChatsFilter };

// SCR-messages, SCR-messages-requests
export type ConversationEntry = {
  conversation: ConversationView;
  href: Href; // '/chats/dm/<id>'
  /** As in the inbox. */
  isNotOpened?: boolean;
  isElsewhere?: boolean;
  isSilent?: boolean;
};

/** One row of the inbox: a direct message, a group or a discussion. */
export type ChatEntry = {
  thread: ChatThread;
  href: Href;
  /** This device cannot open the chat, and holds no text of it. */
  isNotOpened?: boolean;
  /** Its texts are on other devices of the person alone. */
  isElsewhere?: boolean;
  /** A private chat this device has no word of, or not yet: nothing is said about its texts. */
  isSilent?: boolean;
  /** The newest text is an own one that has not left: it waits, or it goes no more until it is asked for. */
  unsent?: 'waiting' | 'failed';
};

export type InboxToast = { seq: number; code: ErrorCode }; // a new seq is a new toast: the screen shows errors:<code> once for it

/** The groups that invited this person, with the two answers. */
/** An invitation, with what a private group tells of itself before a yes: how many are in it. */
export type InvitationEntry = InvitationView & { seal?: { people: number; isFull: boolean } };

export type InvitationsViewModel = {
  items: readonly InvitationEntry[];
  status: 'loading' | 'failed' | 'ready';
  /** Older ones: to be asked for, on their way, or none. */
  more: 'idle' | 'loading' | null;
  /** One is answered at a time. */
  answering: { id: string; way: 'accept' | 'decline' } | null;
  onAccept: (id: string) => void;
  onDecline: (id: string) => void;
  onMore: () => void;
  onRetry: () => void;
  toast: SheetToast | null;
};

export type InboxViewModel = ViewState<{
  box: 'inbox' | 'requests';
  /** The inbox: every chat of the chosen kind, the newest activity first. */
  chats: { filter: ChatsFilter; onFilter: (filter: ChatsFilter) => void; list: Paged<ChatEntry> };
  /** Requests: conversations that wait for an answer. */
  conversations: Paged<ConversationEntry>;
  /**
   * The invitations over the requests. Null where the screen reads them itself: their code comes with
   * what draws them.
   */
  invitations: InvitationsViewModel | null;
  /** Discussions came to the list from what the person follows, and nobody has said so yet. */
  added: { onClose: () => void } | null;
  /** What private chats add to the list; without it nothing is said of them. */
  seal?: ChatsSeal;
  /**
   * Whether groups and discussions let anybody in: 'soon' for somebody who is in none yet, 'paused' for
   * somebody who is.
   */
  rooms: 'open' | 'soon' | 'paused';
  /** What waits for an answer; 100 means "100 or more". */
  counts: { requests: number; invitations: number };
  /** The device's time zone: the rows tell their time in it. */
  zone: string;
  dmsOpen: FlagState; // Me.flags.dmsOpen
  selectedId: string | null; // expanded: the thread in the right pane; null on '/chats/dm/to-<user id>' (a pair with no conversation is no row)
  inboxHref: Href;
  requestsHref: Href;
  exploreHref: Href;
  onRefresh: () => void;
  toast: InboxToast | null; // a view-model holds no text: a refusal to show, such as dms_paused
}>;

// SCR-messages: the data of the ready state, which the inbox's components take.
export type InboxReady = Extract<InboxViewModel, { status: 'ready' }>['data'];

// SCR-messages: what the route says: which box, the thread open in the right pane (expanded), and whether ?share=1 asked for the picker.
export type InboxRouteInput = {
  box: 'inbox' | 'requests';
  selectedId: string | null;
  /** The kind of the chat that is open; null where none is. */
  selectedKind: ChatKind | null;
  share: boolean;
};
