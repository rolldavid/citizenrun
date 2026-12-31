import { Buffer } from 'node:buffer';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { keyedHash } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { countWindow, retryAfterSeconds, userKey } from '../../middleware/rate-limit-store.ts';
import type { Viewer } from '../../middleware/session.ts';

// What one account may make the server keep. The server cannot read what it is given, so it can only
// count it. Bytes are counted before they are written and stay counted when the write is refused. The
// rest is counted in the transaction of the write: what is refused there was never kept.

const KB = 1024;
/** All an account writes into protected chats in a day, as it comes in, in kilobytes. */
export const WRITTEN_KB_PER_DAY = 64 * KB;
/** New periods one person begins in one chat in a day. One is needed when nobody can follow the old one any more. */
export const PERIODS_PER_DAY = 10;
/**
 * Changes one person makes in one chat in a day, beside those that are due because a list of devices
 * moved. This is for chats of two. A group needs a number of its own once groups open.
 */
export const CHANGES_PER_DAY = 200;

/** Times a day the devices of one person ask in one chat to be taken in again. Each makes work for the others. */
export const REJOINS_PER_DAY = 10;

/** What a session without a device brings in a day: requests to be let in, for some two hundred codes. */
export const OFFERED_KB_PER_DAY = KB;

export type Written = {
  viewer: Pick<Viewer, 'userId' | 'sessionId'>;
  body: unknown;
  /** Whose number it takes from. A session without a device has one of its own. */
  of?: 'account' | 'session';
};

/** Counts a write against the bytes of the day, in a statement of its own before the write. */
export async function countWritten(
  db: Db,
  { viewer, body, of = 'account' }: Written,
  now: Date,
): Promise<void> {
  const units = Math.ceil(Buffer.byteLength(JSON.stringify(body)) / KB);
  const [action, most] =
    of === 'account'
      ? ['protected_kb', WRITTEN_KB_PER_DAY]
      : [`offered_kb_${viewer.sessionId}`, OFFERED_KB_PER_DAY];
  const key = userKey(viewer.userId, action, '1d');
  if ((await countWindow(db, key, '1d', now, units)) > most) {
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: retryAfterSeconds('1d', now) });
  }
}

/**
 * How often a day one person may take keys of one other person's devices: for a chat, and twice more when
 * something went wrong. A device keeps ten that are good once, so nobody uses them up alone.
 */
export const CLAIMS_PER_DAY = 3;
/**
 * Of how many people a day one person may take keys, beside those they are in an accepted chat with. This
 * is for chats of two. Bringing a group together needs a number of its own once groups open.
 */
export const CLAIMED_PEOPLE_PER_DAY = 50;

/**
 * Counts that somebody takes keys of another person's devices: each taking uses some up. The two stand in
 * the counter as one keyed hash, so that it tells nobody who asked for whom. How many different people it
 * were stands under the one who asks. `isTalking`: the two are in an accepted chat.
 */
export async function countClaim(
  tx: Tx,
  keyRing: KeyRing,
  between: { from: string; to: string; isTalking: boolean },
  now: Date,
): Promise<void> {
  const { from, to, isTalking } = between;
  const key = `pc:${keyedHash(keyRing, { kind: 'pair', from, to })}:1d`;
  const times = await countWindow(tx, key, '1d', now);
  if (times > CLAIMS_PER_DAY) {
    throw new ApiError('later', { retryAfterSeconds: retryAfterSeconds('1d', now) });
  }
  if (times > 1 || isTalking) {
    return;
  }
  const people = await countWindow(tx, userKey(from, 'claimed_people', '1d'), '1d', now);
  if (people > CLAIMED_PEOPLE_PER_DAY) {
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: retryAfterSeconds('1d', now) });
  }
}

const IN_CHAT_PER_DAY = {
  change: CHANGES_PER_DAY,
  period: PERIODS_PER_DAY,
  rejoin: REJOINS_PER_DAY,
} as const;

/**
 * Counts what a person did in a chat, once it is stored: a change, a new period, asking to be taken in
 * again. The two stand in the
 * counter as one keyed hash, so that it tells nobody who writes where.
 */
export async function countInChat(
  tx: Tx,
  keyRing: KeyRing,
  of: { chat: string; userId: string; what: keyof typeof IN_CHAT_PER_DAY },
  now: Date,
): Promise<void> {
  const { chat, userId, what } = of;
  const key = `cm:${keyedHash(keyRing, { kind: 'pair', from: userId, to: chat })}:${what}:1d`;
  if ((await countWindow(tx, key, '1d', now)) > IN_CHAT_PER_DAY[what]) {
    throw new ApiError('later', { retryAfterSeconds: retryAfterSeconds('1d', now) });
  }
}

/** Entries a device signs for the list it stands on in a day, whatever comes of them. */
export const ENTRIES_PER_DAY = 20;
/** The same for all devices of the account together, for each entry can name a new one. */
export const ENTRIES_OF_ACCOUNT_PER_DAY = 2 * ENTRIES_PER_DAY;
/** Times a day a device takes one off the list. */
export const REMOVALS_PER_DAY = 20;
/** Times a day a session starts over with a new list. */
export const RESETS_PER_DAY = 20;

export type Signed = { by: string; isRemoval: boolean };

/**
 * Counts an entry whose signature held, for the device that signed it and for the account: what somebody
 * sends who only has a session of the account uses up nothing of its devices. Taking a device off and
 * starting over have numbers of their own, and starting over is counted for the session, so that nobody can
 * lock the owner out of either.
 */
export async function countEntry(
  db: Db | Tx,
  viewer: { userId: string; sessionId: string },
  entry: Signed | 'reset',
  now: Date,
): Promise<void> {
  const numbers: (readonly [action: string, most: number])[] =
    entry === 'reset'
      ? [[`reset_${viewer.sessionId}`, RESETS_PER_DAY]]
      : entry.isRemoval
        ? [[`removal_${entry.by}`, REMOVALS_PER_DAY]]
        : [
            [`entry_${entry.by}`, ENTRIES_PER_DAY],
            ['entries', ENTRIES_OF_ACCOUNT_PER_DAY],
          ];
  let isOver = false;
  for (const [action, most] of numbers) {
    const count = await countWindow(db, userKey(viewer.userId, action, '1d'), '1d', now);
    isOver ||= count > most;
  }
  if (isOver) {
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: retryAfterSeconds('1d', now) });
  }
}
