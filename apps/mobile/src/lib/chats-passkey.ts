import type { Me } from '@citizenrun/shared';
import { useCallback, useSyncExternalStore } from 'react';

import { passkey } from '@/platform/passkey';
import type { ChatsSecret } from '@/platform/passkey';

import { CHATS_PASSKEY_OPEN } from './chats-passkey-open';
import type { OpenChats } from './protected-chats';

// What the app asks of the passkey that keeps somebody's private chats. Whatever carries it out stands
// behind this: the encryption's client once it can, and a stand-in in the tests. The secret of a
// passkey is no part of it: one that was just made passes through once, closed.

/** An entry of the person's own list: a place with their chats, or a passkey that opens them. */
export type ListedKey = {
  device: string;
  deviceClass: 'ios' | 'android' | 'web' | 'recovery';
  /** In seconds. */
  since: number;
  /** The entry that added it, by the id it has now or had last. */
  addedBy: string | null;
};

export type OwnKeys = {
  /** This place; null while it is not on the list. */
  own: string | null;
  list: readonly ListedKey[];
  /** What each place calls itself, where it has told. */
  names: Readonly<Record<string, string | null>>;
  /** When each was last used, where that is known. */
  used: Readonly<Record<string, string | null>>;
  /** Taken off here, and that is not yet confirmed. */
  leaving?: readonly string[];
  /** Of those, what waits for the end of an hour alone: a touch of a passkey takes it off at once. */
  hurried?: readonly string[];
  /** The list cannot be relied on now. */
  isUnsure: boolean;
  /** The time after a passkey opened the chats in which one place alone may change the list. */
  only: { until: string; isThis: boolean } | null;
  /**
   * A passkey opened the chats in this place, and the person has not said since which of the others are
   * theirs. `passkey`: the entry of the one that was used.
   */
  returned?: { until: string; passkey: string | null } | null;
};

export type PasskeyStanding = {
  /** Whether the account has one that opens the chats. Null while it is not known. */
  hasPasskey: boolean | null;
  /** Whether one can be made here. */
  canMake: boolean;
  /** Null while it is not known. */
  keys: OwnKeys | null;
  /**
   * What the chats that came back lack: 'isBehind' the newest texts, 'isDamaged' what nobody can read.
   * A copy that nothing is known against, and that nobody has confirmed yet, is neither. 'isWaiting': something
   * from here has not got into the copy for more than a day, or there is no room for it.
   */
  copy: { isBehind: boolean; isDamaged: boolean; isWaiting: boolean } | null;
};

/**
 * The passkey opens nothing and keeps nothing: 'cannotThis' where another one may do, 'cannotHere' where none
 * does in this browser.
 */
export type NoSecret = 'cannotThis' | 'cannotHere';

/** 'closed': the person closed the system's window. Anything that fails rejects. */
export type ChatsPasskey = {
  /** The same answer until something of it changed. */
  now: () => PasskeyStanding;
  onChange: (listener: () => void) => () => void;
  /** Asks the server ahead of a press: a browser opens its window only for a press that is fresh. */
  prepare: () => void;
  make: () => Promise<'made' | 'closed' | NoSecret>;
  /**
   * Keeps the chats with a passkey that was just added to the ways to sign in. Without what it gave, one of
   * the account's is touched once more.
   */
  keepNew: (secret: ChatsSecret | null) => Promise<'made' | 'closed' | NoSecret>;
  /**
   * Opens the chats here. `passkey`: the entry of the one that was used, where it is known. `wasHere`: they
   * were only closed here, so nothing of them was missed.
   */
  open: () => Promise<
    { opens: boolean; passkey: string | null; wasHere?: true } | 'closed' | NoSecret
  >;
  /**
   * Takes these places and passkeys off the list. Some go only with a touch, one for each; where one is not
   * given, those before it are gone, and the next press goes on with the rest. 'waits': one of them is still
   * on the list, and goes by itself once the server takes it.
   */
  remove: (devices: readonly string[]) => Promise<'removed' | 'waits' | 'closed' | NoSecret>;
  /**
   * Takes this place off the list, and the chats with it. 'behind': the newest texts are in no copy yet, and
   * nothing happened; `isSure` takes them along all the same. Nothing happened either, and nothing will, with
   * 'offline', where every text is in the copy, and with 'refused', where that is not known. 'goes': the
   * server may have it already.
   */
  leave: (isSure: boolean) => Promise<'left' | 'goes' | 'behind' | 'offline' | 'refused'>;
  /** The person does not want it any more. True where it may be too late for that. */
  stay: () => Promise<boolean>;
  /** The person has looked at the other places after they opened the chats here. */
  settle: () => void;
};

/** The passkey of these chats; null where the app offers none. */
export function passkeyOf(open: OpenChats): ChatsPasskey | null {
  return CHATS_PASSKEY_OPEN ? (open.passkey ?? null) : null;
}

/** Passkeys keep chats for this person now. Until then the app says nothing of them beside the chats. */
export function passkeysKeepChats(me: Me | null | undefined): boolean {
  const flags: Partial<Me['flags']> & { protectedRecovery?: { enabled: boolean } } =
    me?.flags ?? {};
  return CHATS_PASSKEY_OPEN && flags.protectedRecovery?.enabled === true;
}

/** The same, and this app can use one. */
export const mayKeepChats = (me: Me | null | undefined): boolean =>
  passkeysKeepChats(me) && passkey.isSupported();

const UNKNOWN: PasskeyStanding = { hasPasskey: null, canMake: false, keys: null, copy: null };
const none = (): void => undefined;
const unknown = (): PasskeyStanding => UNKNOWN;

export function usePasskeyStanding(way: ChatsPasskey | null): PasskeyStanding {
  const subscribe = useCallback(
    (listener: () => void) => (way === null ? none : way.onChange(listener)),
    [way],
  );
  return useSyncExternalStore(subscribe, way === null ? unknown : way.now, unknown);
}
