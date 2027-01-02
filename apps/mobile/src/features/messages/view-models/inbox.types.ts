import type { ChatsSeal } from '@/features/sealed';
import type { ErrorCode, InvitationView, UserSummary } from '@citizenrun/shared';

import type { Href, Paged } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

import type { ChatKind, ChatThread, ChatsFilter } from '../data/chat-types';

import type { SheetToast } from './new-chat.types';

export type { ChatKind, ChatThread, ChatsFilter };

/** One row of the inbox: a direct message, a group or a discussion. */
export type ChatEntry = {
  thread: ChatThread;
  href: Href;
  /** Somebody who writes for the first time, and waits for an answer. */
  asks?: boolean;
  /** Its first words are kept from sight until the person answers. */
  isHidden?: boolean;
  /** This device cannot open the chat, and holds no text of it. */
  isNotOpened?: boolean;
  /** Something came to it that this version of the app cannot read, and there is no other text. */
  isTooOld?: boolean;
  /** A private chat this device has no word of, or not yet: nothing is said about its texts. */
  isSilent?: boolean;
  /** A private group this person is out of: what was written up to then is still here. */
  out?: 'left' | 'removed';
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
  /** Every chat of the chosen kind, the newest activity first; also with somebody who waits for an answer. */
  chats: { filter: ChatsFilter; onFilter: (filter: ChatsFilter) => void; list: Paged<ChatEntry> };
  /** Who has written to this person for the first time and waits for an answer. */
  askers: readonly UserSummary[];
  /** The invitations over the chats. Null where the screen reads them itself, once there are any. */
  invitations: InvitationsViewModel | null;
  /** What private chats add to the list; without it nothing is said of them. */
  seal?: ChatsSeal;
  /**
   * Whether groups and discussions let anybody in: 'soon' for somebody who is in none yet, 'paused' for
   * somebody who is.
   */
  rooms: 'open' | 'soon' | 'paused';
  /** Groups are private, and can be made whether the discussions are open or not. */
  makesGroups?: boolean;
  /** How many groups invite this person. */
  invited: number;
  /** The device's time zone: the rows tell their time in it. */
  zone: string;
  selectedId: string | null; // expanded: the thread in the right pane; null on '/chats/dm/to-<user id>' (a pair with no conversation is no row)
  inboxHref: Href;
  exploreHref: Href;
  onRefresh: () => void;
  toast: InboxToast | null; // a view-model holds no text: a refusal to show
}>;

// SCR-messages: the data of the ready state, which the inbox's components take.
export type InboxReady = Extract<InboxViewModel, { status: 'ready' }>['data'];

// SCR-messages: what the route says: the thread open in the right pane (expanded), and whether ?share=1 asked for the picker.
export type InboxRouteInput = {
  selectedId: string | null;
  /** The kind of the chat that is open; null where none is. */
  selectedKind: ChatKind | null;
  share: boolean;
};
