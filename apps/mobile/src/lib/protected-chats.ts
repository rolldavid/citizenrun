import { useSyncExternalStore } from 'react';

import { onSessionEnd } from '@/lib/session-generation';

// The private chats of this device, as the messaging package's client answers for them. The shapes are
// the parts of its interface the screens read, with times in seconds. While nothing is open here, the
// app has no private chats and no screen says anything of them.

export type DeviceState =
  'new' | 'linking' | 'waiting' | 'active' | 'removed' | 'replaced' | 'state_old';
export type OutgoingState = 'not_sent' | 'sending' | 'sent' | 'waiting' | 'ask_again' | 'refused';
export type ChatState =
  'starting' | 'active' | 'request' | 'change_needed' | 'held' | 'broken' | 'out';

/** What a line holds. Kinds without a line of their own are never asked for their fields. */
export type ProtectedContent =
  | { t: 'text'; body: string | null; files: readonly unknown[] }
  | { t: 'shared'; body: string | null; kind: 'office' | 'person'; id: string }
  | { t: 'help'; body: string }
  | {
      t:
        | 'remove'
        | 'group_name'
        | 'leave'
        | 'own_contact'
        | 'own_chat'
        | 'own_blocked'
        | 'own_summary'
        | 'own_device'
        | 'own_read'
        | 'own_draft'
        | 'own_history'
        | 'own_history_wanted'
        | 'own_packages'
        | 'own_archive';
    };

export type ThisDevice = {
  account: string;
  state: DeviceState;
  /** The account has devices, and this one is none of them. */
  hasOthers: boolean;
  round: 'ready' | 'offline' | 'full' | 'locked' | 'device' | 'failed';
};

export type ChatView = {
  chat: string;
  kind: 'dm' | 'group';
  conversation: string | null;
  room: string | null;
  other: string | null;
  people: readonly string[];
  state: ChatState;
  waitsFor: readonly { reason: string; account: string | null }[];
  isTooOld: boolean;
  isRequest: boolean;
  name: string | null;
  last: {
    message: string;
    from: string;
    isOwn: boolean;
    time: number;
    content: ProtectedContent | null;
    state: OutgoingState | null;
  } | null;
  unread: number;
  readPlace: number;
};

export type LineView = { key: string; order: number } & (
  | {
      type: 'text';
      message: string;
      from: string;
      isOwn: boolean;
      time: number;
      /** Null until the server has it. */
      place: number | null;
      content: ProtectedContent | null;
      state: OutgoingState | 'read' | 'blocked' | 'removed';
      /** The server's code, when it was refused. */
      refusal: string | null;
      removal: 'waiting' | 'refused' | null;
    }
  | { type: 'unreadable'; at: number }
  | { type: 'restarted'; at: number }
  | { type: 'missing'; from: number; to: number }
  | { type: 'people' | 'named' | 'left'; at: number }
);

export type PersonView = {
  account: string;
  changedAt: number | null;
  compared: { at: number; stillTrue: boolean } | null;
};

export type ThreadView = {
  chat: ChatView;
  /** Oldest first. */
  lines: readonly LineView[];
  hasBefore: boolean;
  people: readonly PersonView[];
};

export type NumbersView = { digits: readonly string[]; code: string; person: PersonView };

export interface ProtectedChats {
  device: (ask: null) => Promise<ThisDevice>;
  list: (ask: null) => Promise<readonly ChatView[]>;
  thread: (ask: {
    chat: string;
    before: number | null;
    limit: number;
  }) => Promise<ThreadView | null>;
  chatWith: (ask: { person: string }) => Promise<string>;
  send: (ask: {
    chat: string;
    /** A version 7 uuid, made once for a press. */
    message: string;
    content: { t: 'text'; body: string; files: readonly never[] };
    replyTo: null;
  }) => Promise<null>;
  sendAgain: (ask: { message: string }) => Promise<null>;
  /** False: it may have been sent, and stays. */
  discard: (ask: { message: string }) => Promise<boolean>;
  remove: (ask: { chat: string; message: string }) => Promise<null>;
  markRead: (ask: { chat: string; place: number }) => Promise<null>;
  accept: (ask: { chat: string }) => Promise<null>;
  block: (ask: { person: string; isBlocked: boolean }) => Promise<null>;
  report: (ask: { id: string; person: string }) => Promise<null>;
  numbers: (ask: { person: string }) => Promise<NumbersView>;
  match: (ask: { person: string }) => Promise<PersonView>;
  sync: (ask: null) => Promise<null>;
}

/** What the client of the package is still to get, by the names used here. */
export interface ProtectedChatsToCome {
  /** Its texts and files go from every own device and the recovery copy. */
  deleteChat: (ask: { chat: string }) => Promise<null>;
}

/** The chats of one session, and a way to hear that something of them was stored. */
export type OpenChats = {
  chats: ProtectedChats & ProtectedChatsToCome;
  onNews: (listener: () => void) => () => void;
};

let open: OpenChats | null = null;
const listeners = new Set<() => void>();

/** Whoever runs the chats says here that they can be asked; null: no longer. */
export function holdProtectedChats(next: OpenChats | null): void {
  if (open === next) return;
  open = next;
  for (const listener of [...listeners]) listener();
}
onSessionEnd(() => {
  holdProtectedChats(null);
});

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const openNow = (): OpenChats | null => open;
const noneOnServer = (): null => null;

/** Null while private chats are closed. */
export function useOpenChats(): OpenChats | null {
  return useSyncExternalStore(subscribe, openNow, noneOnServer);
}
