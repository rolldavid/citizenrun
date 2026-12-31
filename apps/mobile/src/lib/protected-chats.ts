import type { ChatOnScreen, ProtectedChats } from '@citizenrun/messaging/protected/client';
import { ApiError } from '@citizenrun/shared';
import type { Me } from '@citizenrun/shared';
import { useSyncExternalStore } from 'react';

import { hasRunOut, isNoted, notedHere, noteOnlyHere, noteOpen } from '@/lib/private-chats-note';
import type { FileClient } from '@/lib/private-files';
import { chatsMark } from '@/lib/realtime/chats-mark';
import { hasSignedIn, nameSession, namedPerson, onSessionEnd } from '@/lib/session-generation';
import { links } from '@/platform/links';

// The private chats of this device, as the messaging package's client answers for them. Every page may
// read here how they stand; the code that runs them loads with the pages of Chats, once they are open.

// Every call that a screen makes about a chat names it as it was drawn, with the person whose name stood
// over it (`ChatView.onScreen`). Where the id leads to somebody else by then, the call does nothing and
// fails with `wrong_person`.

export type {
  ChatOnScreen,
  ChatView,
  LineStand,
  LineView,
  NumbersView,
  PersonView,
  ProtectedChats,
  ThisDevice,
  ThreadView,
} from '@citizenrun/messaging/protected/client';
export type { DeviceState, ProtectedContent } from '@citizenrun/messaging/protected';

/** Whether a call did nothing because its chat is with somebody else than the screen says. */
export function isSomebodyElse(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'wrong_person';
}

/** The chats of one session, and a way to hear that something of them was stored. */
export type OpenChats = {
  chats: ProtectedChats;
  onNews: (listener: () => void) => () => void;
  /** Asks the server whom the person has blocked, and hides those here and nobody else. */
  readBlocked: () => Promise<void>;
  /**
   * 'elsewhere': on other devices alone. 'nextVersion': this version of the app cannot encrypt.
   * 'nowhere': this device has none, and while they are paused nothing can be asked of it.
   */
  place: 'here' | 'elsewhere' | 'nextVersion' | 'nowhere';
  /** Photos, videos and files; not there while the chats of this version have none. */
  files?: FileClient<ChatOnScreen>;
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

/** Whether the page of the connected devices is offered. */
export const SEALED_OPEN: boolean = false;
/** Its address. */
export const PRIVATE_CHATS_PATH = '/settings/devices';

/**
 * How private chats stand for a person. This app writes to one other person in private chats alone, so
 * with 'none' nothing can be written there, and with 'paused' the chats of this device can be read.
 */
export type PrivateStanding = 'none' | 'open' | 'paused';

/**
 * Whether the server names somebody who is not here. A person changes by a sign-in alone, and this
 * device keeps whose it was. Where it does not know, it goes by whose private chats it has: neither
 * anybody beside them is here, nor somebody whose session has run out.
 */
export function isStranger(person: string): boolean {
  if (hasSignedIn(person)) return false;
  const here = namedPerson() ?? notedHere();
  return (here !== null && here !== person) || hasRunOut(person);
}

/** 'none' says no more than that they are not offered: ordinary words are not taken there either. */
export function privateStandingOf(me: Me): PrivateStanding {
  if (isStranger(me.id)) return 'paused';
  // A server from before says neither.
  const flags: Partial<Me['flags']> = me.flags;
  if (flags.protectedChats?.enabled === true) return 'open';
  // What the server does not say, or takes back, this device knows by its own note.
  const hasBegun = flags.protectedOnly?.enabled === true || isNoted(me.id);
  return hasBegun ? 'paused' : 'none';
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
  // The word of the server alone notes nobody: it may be another one tomorrow.
  else if (hasSignedIn(me.id)) noteOpen(me.id);
}

/** Whether the server refused something because words between two people are taken encrypted alone. */
export function isPrivateOnly(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.code === 'chat_protected' || error.code === 'protected_paused')
  );
}

/** All that this app holds in memory of the private chats of one session, beside what runs them. */
type Held = {
  chats: PrivateChats;
  /** Whether they were paused when they were opened. */
  wasPaused: boolean;
  /** What is typed and not sent, by its chat. It is written nowhere: there it would not be encrypted. */
  drafts: Map<string, string>;
  /** Whom the person pressed on, by the conversation the server gave for them. */
  meant: Map<string, string>;
};

const CLOSED: PrivateChats = { status: 'closed' };
const nothingHeld = (): Held => ({
  chats: CLOSED,
  wasPaused: false,
  drafts: new Map(),
  meant: new Map(),
});
let held = nothingHeld();
const listeners = new Set<() => void>();

/** It is another one in each session: what began in an earlier one finds its own gone. */
export const heldPrivately = (): Held => held;

function tell(): void {
  for (const listener of [...listeners]) listener();
}

export function showPrivateChats(next: PrivateChats): void {
  if (held.chats === next) return;
  held.chats = next;
  tell();
}
// The one place where a session's end takes it all: what is added to it goes with the rest.
onSessionEnd(() => {
  held = nothingHeld();
  chatsMark.forget();
  tell();
});

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const privateChatsNow = (): PrivateChats => held.chats;
const onServer = (): PrivateChats => CLOSED;

export function usePrivateChats(): PrivateChats {
  return useSyncExternalStore(subscribe, privateChatsNow, onServer);
}
