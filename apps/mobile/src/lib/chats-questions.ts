import type { PasskeySecret } from '@/platform/passkey';

import type { ProtectedChats, ThisDevice } from './protected-chats';

// What the encryption's client answers about passkeys and the sealed copy of the chats. The version the
// app has now answers none of it, so each of it may be missing here.

/** `passkey`: its entry on the own list, null for one that is on no list any more. `opens`: the copy. */
export type PasskeyCheck = { passkey: string | null; opens: boolean };

export type CopyView = {
  /** Those on the own list. `isChecked`: false for one made here that was not seen to open the copy. */
  passkeys: readonly {
    device: string;
    /** In seconds. */
    since: number;
    addedBy: string;
    isChecked: boolean;
    /** It was taken off here, and the server has not taken that yet. */
    isLeaving: boolean;
  }[];
  /** Texts of before are still on their way. */
  isComing: boolean;
  isBehind: boolean;
  isDamaged: boolean;
  /** It has no more room: what is written now is not in it. */
  isFull: boolean;
  /**
   * Since when something from here waits to go into it, in seconds. Null for the first day, and where it is
   * full. A tab of the version before, which may hold the chats for this one, leaves it out.
   */
  waitsSince?: number | null;
  /** A new passkey goes on the list only after one of those on it was touched: `checkPasskey` comes first. */
  needsTouch: boolean;
};

/**
 * A secret is of a touch that was proved to the server just before. The client overwrites it as soon as the
 * encryption has it, so each is good for one question. After `passkey_cancelled` the work may be done all
 * the same: the page that did it went before it had answered.
 */
export type PasskeyQuestions = {
  copy: (ask: null) => Promise<CopyView>;
  /** Answers once the people and the chats are here. `gone`: who leaves a full list, or null for the one away longest. */
  comeBack: (ask: { secret: PasskeySecret; gone: string | null }) => Promise<{
    /** Null where the one that was touched has left the list meanwhile. */
    passkey: string | null;
  }>;
  /** Puts a passkey on the list, and sees it open the copy. */
  addPasskey: (ask: { secret: PasskeySecret }) => Promise<PasskeyCheck>;
  /** For two minutes it also stands beside one change that wants a touch. */
  checkPasskey: (ask: { secret: PasskeySecret }) => Promise<PasskeyCheck>;
  removePasskey: (ask: { passkey: string }) => Promise<null>;
  /**
   * Takes this device off the list, and its chats with it once the server has the entry. `copy_behind`:
   * something of here is not in the copy yet, and goes only with `withoutCopy`.
   */
  leave: (ask: { withoutCopy: boolean }) => Promise<null>;
  /**
   * Takes back a `leave` that the server has not taken; one that still waits for its answer fails with
   * `stays`. `isLeaving`: it may be with the server already, and goes on.
   */
  stay: (ask: null) => Promise<{ isLeaving: boolean }>;
  /** The person has looked at their devices after a return: the others may change the list again. */
  settleReturn: (ask: null) => Promise<null>;
  /** Looks at the copy on the server anew. */
  seeCopy: (ask: null) => Promise<null>;
};

export type DeviceNow = ThisDevice & {
  /** Another device came back with a passkey: what was pressed here waits until then, and goes by itself. */
  changesFrom?: number | null;
  /** The same for starting over. */
  freshFrom?: number | null;
  /** That time is over, and starting over wants a new sign-in. */
  wantsSignIn?: boolean;
  /** This device came back, and alone changes the list until then. */
  returned?: { until: number; passkey: string | null } | null;
};

/** How a device without chats stands towards those of the account. */
export type WithoutChats =
  /** The account has them on others, or a passkey can bring them. */
  | 'elsewhere'
  /** The server says that the account never had any. Only the person can know that it is so. */
  | 'first';

/** Null where the chats are here, and while it is not known. */
export function withoutChats(device: DeviceNow | undefined): WithoutChats | null {
  if (device?.state !== 'new') return null;
  // A passkey for chats that were never begun makes no sense: then there were some.
  if (device.hasOthers || (device.hasNoList && device.hasPasskey === true)) {
    return 'elsewhere';
  }
  return device.hasNoList ? 'first' : null;
}

export type OwnDevice = Awaited<ReturnType<ProtectedChats['devices']>>[number] & {
  /** In its first days it cannot take off those before it. */
  isNew?: boolean;
  isLeaving?: boolean;
  addedBy?: string | null;
};

export type ChatsOfPasskeys = ProtectedChats & PasskeyQuestions;

/** Whether this version of the client answers about passkeys. */
export function asksPasskeys(chats: ProtectedChats): chats is ChatsOfPasskeys {
  return 'comeBack' in chats;
}

/** The code the encryption failed with, or null. */
export function codeOf(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : null;
}

const PAUSES: ReadonlySet<unknown> = new Set(['protected_paused', 'copy_paused']);

/** The server lets no passkey open any chats now, and will again: after a start of its database, for one. */
export const isPausedNow = (error: unknown): boolean =>
  PAUSES.has((error as { detail?: unknown } | null)?.detail);

/**
 * Begins the chats anew. `hasNone`: the page says that the account has no list yet. Then none is replaced: where
 * another place has begun one since, it fails with `begun_elsewhere` and changes nothing.
 */
export const startOver = (
  chats: Pick<ProtectedChats, 'startFresh'>,
  hasNone: boolean,
): Promise<null> => chats.startFresh(hasNone ? { isFirst: true } : null);
