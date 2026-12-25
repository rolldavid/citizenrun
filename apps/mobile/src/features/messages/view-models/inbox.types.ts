import type { ConversationView, ErrorCode, FlagState } from '@citizenrun/shared';

import type { Href, Paged, UserEntry } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

// SCR-messages, SCR-messages-requests
export type ConversationEntry = { conversation: ConversationView; href: Href }; // '/messages/<id>'

export type InboxToast = { seq: number; code: ErrorCode }; // a new seq is a new toast: the screen shows errors:<code> once for it

export type InboxViewModel = ViewState<{
  box: 'inbox' | 'requests';
  conversations: Paged<ConversationEntry>;
  counts: { messages: number; requests: number }; // E-MSG-12; 100 means "100 or more"
  dmsOpen: FlagState; // Me.flags.dmsOpen
  selectedId: string | null; // expanded: the thread in the right pane; null on '/messages/to-<user id>' (a pair with no conversation is no row)
  picker: {
    // "New message", and "Send in a message"
    open: boolean;
    sharing: { type: 'post' | 'office' | 'person' | 'user'; id: string } | null;
    recent: readonly UserEntry[]; // the other members of the newest 10 active conversations
    results: readonly UserEntry[];
    status: 'idle' | 'loading' | 'ready' | 'empty';
    text?: string; // what is typed in an open picker, for a list that is drawn anew under it
    onQueryChange: (text: string) => void; // E-EXP-04 type=user
    onPick: (userId: string) => void; // E-MSG-13, then the thread (with the shared item attached when `sharing` is set)
    onClose: () => void;
  };
  inboxHref: Href;
  requestsHref: Href;
  onNewMessage: () => void;
  onRefresh: () => void;
  toast: InboxToast | null; // a view-model holds no text: a refusal to show, such as the picker's messages_not_allowed
}>;

// SCR-messages: the data of the ready state, which the inbox's components take.
export type InboxReady = Extract<InboxViewModel, { status: 'ready' }>['data'];

// SCR-messages: what the route says: which box, the thread open in the right pane (expanded), and whether ?share=1 asked for the picker.
export type InboxRouteInput = {
  box: 'inbox' | 'requests';
  selectedId: string | null;
  share: boolean;
};
