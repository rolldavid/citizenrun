import type { ProtectedChats } from '@citizenrun/messaging/protected/client';
import type { Me } from '@citizenrun/shared';
import { useSyncExternalStore } from 'react';

import { onSessionEnd } from '@/lib/session-generation';

// The private chats of this device, as the messaging package's client answers for them. Every page may
// read here how they stand; the code that runs them loads with the pages of Chats, once they are open.

export type {
  ChatView,
  LineView,
  NumbersView,
  PersonView,
  ProtectedChats,
  ThisDevice,
  ThreadView,
} from '@citizenrun/messaging/protected/client';
export type { DeviceState, ProtectedContent } from '@citizenrun/messaging/protected';

/** The chats of one session, and a way to hear that something of them was stored. */
export type OpenChats = {
  chats: ProtectedChats;
  onNews: (listener: () => void) => () => void;
  /** 'elsewhere': on other devices alone. 'nextVersion': this version of the app cannot encrypt. */
  place: 'here' | 'elsewhere' | 'nextVersion';
};

export type PrivateChats =
  /** Private chats are not offered, and no screen says anything of them. */
  | { status: 'closed' }
  | { status: 'opening' }
  | { status: 'failed'; onRetry: () => void }
  /** A browser keeps nothing before the person has said so. */
  | {
      status: 'asking';
      /** The person began something that needs the answer. Until then it is one quiet line. */
      isWanted: boolean;
      onKeep: (keep: 'trusted' | 'session') => void;
      onClose: () => void;
    }
  | { status: 'open'; open: OpenChats };

/** Whether private chats are encrypted ones for this person. A server from before does not say. */
export function takesPrivateChats(me: Me | null): boolean {
  const flags: Partial<Me['flags']> | undefined = me?.flags;
  return flags?.protectedChats?.enabled === true;
}

const CLOSED: PrivateChats = { status: 'closed' };
let now: PrivateChats = CLOSED;
const listeners = new Set<() => void>();

export function showPrivateChats(next: PrivateChats): void {
  if (now === next) return;
  now = next;
  for (const listener of [...listeners]) listener();
}
onSessionEnd(() => {
  showPrivateChats(CLOSED);
});

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const privateChatsNow = (): PrivateChats => now;
const onServer = (): PrivateChats => CLOSED;

export function usePrivateChats(): PrivateChats {
  return useSyncExternalStore(subscribe, privateChatsNow, onServer);
}
