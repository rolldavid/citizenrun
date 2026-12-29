import type { ConversationView, ErrorCode, FlagState } from '@citizenrun/shared';

import type { Href, Paged } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

import type { ChatKind, ChatThread, ChatsFilter } from '../data/chat-types';

export type { ChatKind, ChatThread, ChatsFilter };

// SCR-messages, SCR-messages-requests
export type ConversationEntry = { conversation: ConversationView; href: Href }; // '/messages/<id>'

/** One row of the inbox: a direct message, a group or a discussion. */
export type ChatEntry = { thread: ChatThread; href: Href };

export type InboxToast = { seq: number; code: ErrorCode }; // a new seq is a new toast: the screen shows errors:<code> once for it

export type InboxViewModel = ViewState<{
  box: 'inbox' | 'requests';
  /** The inbox: every chat of the chosen kind, the newest activity first. */
  chats: { filter: ChatsFilter; onFilter: (filter: ChatsFilter) => void; list: Paged<ChatEntry> };
  /** Requests: conversations that wait for an answer. */
  conversations: Paged<ConversationEntry>;
  /** What waits for an answer; 100 means "100 or more". */
  counts: { requests: number; invitations: number };
  /** The device's time zone: the rows tell their time in it. */
  zone: string;
  dmsOpen: FlagState; // Me.flags.dmsOpen
  selectedId: string | null; // expanded: the thread in the right pane; null on '/messages/to-<user id>' (a pair with no conversation is no row)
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
