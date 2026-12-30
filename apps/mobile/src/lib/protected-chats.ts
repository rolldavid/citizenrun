import type { ProtectedChats } from '@citizenrun/messaging/protected/client';
import { ApiError } from '@citizenrun/shared';
import type { Me } from '@citizenrun/shared';
import { useSyncExternalStore } from 'react';

import { isNoted, notedHere, noteOnlyHere, noteOpen } from '@/lib/private-chats-note';
import { nameSession, namedPerson, onSessionEnd } from '@/lib/session-generation';
import { links } from '@/platform/links';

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
  /**
   * 'elsewhere': on other devices alone. 'nextVersion': this version of the app cannot encrypt.
   * 'nowhere': this device has none, and while they are paused nothing can be asked of it.
   */
  place: 'here' | 'elsewhere' | 'nextVersion' | 'nowhere';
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

/**
 * How private chats stand for a person. Once they have begun no chat of two takes ordinary words again,
 * whatever the switch says: with the switch off they are paused, and an ordinary field never comes back.
 */
export type PrivateStanding = 'none' | 'open' | 'paused';

/** The server refused ordinary words in this session, so they have begun, whatever Me said before. */
let hasRefused = false;

/**
 * Whether the server names somebody who is not here. A person changes by a sign-in alone, so this is
 * neither the one of this session nor the one whose private chats this device has in it.
 */
export function isStranger(person: string): boolean {
  return [namedPerson(), notedHere()].some((here) => here !== null && here !== person);
}

/** The ordinary field stands only where everything speaks for it: what is unclear is paused. */
export function privateStandingOf(me: Me): PrivateStanding {
  if (isStranger(me.id)) return 'paused';
  // A server from before says neither.
  const flags: Partial<Me['flags']> = me.flags;
  if (flags.protectedChats?.enabled === true) return 'open';
  // What the server does not say, or takes back, this device knows by its own note.
  const hasBegun = flags.protectedOnly?.enabled === true || isNoted(me.id);
  return hasBegun || hasRefused ? 'paused' : 'none';
}

/**
 * Notes on this device that they have begun, as soon as the server says it once. A stranger changes no
 * note. Another tab may have signed in, so the page starts over once; what it then hears stays paused.
 */
export function followPrivateStanding(me: Me): void {
  if (isStranger(me.id)) {
    links.reloadOnce('person_changed');
    return;
  }
  nameSession(me.id);
  if (privateStandingOf(me) === 'none') noteOnlyHere(me.id);
  else noteOpen(me.id);
}

/** Whether the server refused something because words between two people are taken encrypted alone. */
export function isPrivateOnly(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.code === 'chat_protected' || error.code === 'protected_paused')
  );
}

const CLOSED: PrivateChats = { status: 'closed' };
let now: PrivateChats = CLOSED;
const listeners = new Set<() => void>();

export function showPrivateChats(next: PrivateChats): void {
  if (now === next) return;
  now = next;
  for (const listener of [...listeners]) listener();
}
/** After such a refusal no ordinary field stands in this session any more. */
export function noteRefused(): void {
  if (hasRefused) return;
  hasRefused = true;
  for (const listener of [...listeners]) listener();
}
onSessionEnd(() => {
  hasRefused = false;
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

const refusedNow = (): boolean => hasRefused;
const notOnServer = (): boolean => false;

/** Null until it is known who is here. */
export function usePrivateStanding(me: Me | null): PrivateStanding | null {
  useSyncExternalStore(subscribe, refusedNow, notOnServer);
  return me === null ? null : privateStandingOf(me);
}
