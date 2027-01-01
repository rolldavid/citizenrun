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

/** What a session without a device brings in a day: requests to be let in, for some two hundred codes. */
export const OFFERED_KB_PER_DAY = KB;

export type Written = {
  viewer: Pick<Viewer, 'userId' | 'sessionId' | 'namedDevice'>;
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
 * How often a day one person may be told that another one's devices have no keys. That takes nothing from
 * anybody: a new device comes onto its list first and leaves its keys a moment later.
 */
export const EMPTY_CLAIMS_PER_DAY = 30;

/** Two people who ask and are asked. `isTalking`: they are in an accepted chat. */
export type Claim = { from: string; to: string; isTalking: boolean };

/** The two stand in the counters as one keyed hash, so that they tell nobody who asked for whom. */
function claimKeys(keyRing: KeyRing, { from, to }: Claim): { taken: string; empty: string } {
  const pair = keyedHash(keyRing, { kind: 'pair', from, to });
  return { taken: `pc:${pair}:1d`, empty: `pe:${pair}:1d` };
}

const later = (now: Date): ApiError =>
  new ApiError('later', { retryAfterSeconds: retryAfterSeconds('1d', now) });

/** Refuses whoever has taken keys of this person often enough today. Two at once wait for each other here. */
export async function requireClaim(
  tx: Tx,
  keyRing: KeyRing,
  claim: Claim,
  now: Date,
): Promise<void> {
  if ((await countWindow(tx, claimKeys(keyRing, claim).taken, '1d', now, 0)) >= CLAIMS_PER_DAY) {
    throw later(now);
  }
}

/**
 * Counts what somebody was given of another person's devices, after `requireClaim`: keys, of which each taking
 * uses some up, or the word that there are none. How many different people it were in a day stands under the
 * one who asks, whatever they were given: so nobody looks who of all has a device that left no keys.
 */
export async function countClaim(
  tx: Tx,
  keyRing: KeyRing,
  claim: Claim & { hasKeys: boolean },
  now: Date,
): Promise<void> {
  const { from, isTalking, hasKeys } = claim;
  const { taken, empty } = claimKeys(keyRing, claim);
  const times = await countWindow(tx, taken, '1d', now, hasKeys ? 1 : 0);
  const empties = await countWindow(tx, empty, '1d', now, hasKeys ? 0 : 1);
  if (empties > EMPTY_CLAIMS_PER_DAY) {
    throw later(now);
  }
  if (times + empties > 1 || isTalking) {
    return;
  }
  const people = await countWindow(tx, userKey(from, 'claimed_people', '1d'), '1d', now);
  if (people > CLAIMED_PEOPLE_PER_DAY) {
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: retryAfterSeconds('1d', now) });
  }
}

/**
 * Counts a change or a new period that a person made in a chat, once it is stored. The two stand in the
 * counter as one keyed hash, so that it tells nobody who writes where.
 */
export async function countInChat(
  tx: Tx,
  keyRing: KeyRing,
  of: { chat: string; userId: string; what: 'change' | 'period' },
  now: Date,
): Promise<void> {
  const { chat, userId, what } = of;
  const most = what === 'period' ? PERIODS_PER_DAY : CHANGES_PER_DAY;
  const key = `cm:${keyedHash(keyRing, { kind: 'pair', from: userId, to: chat })}:${what}:1d`;
  if ((await countWindow(tx, key, '1d', now)) > most) {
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
