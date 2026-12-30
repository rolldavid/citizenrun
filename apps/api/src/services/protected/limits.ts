import { Buffer } from 'node:buffer';
import type { Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { keyedHash } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { countWindow, retryAfterSeconds, userKey } from '../../middleware/rate-limit-store.ts';

// What one account may make the server keep. The server cannot read what it is given, so it can only
// count it. Everything is counted in the transaction of the write: what is refused was never kept, and
// does not count.

const KB = 1024;
/** All an account writes into protected chats in a day, as it comes in, in kilobytes. */
export const WRITTEN_KB_PER_DAY = 64 * KB;
/** New periods of one chat in a day. One is needed when nobody can follow the old one any more. */
export const PERIODS_PER_DAY = 10;
/** Changes of one chat of at most two people's devices in a day, whatever they do. */
export const CHANGES_PER_DAY = 200;

/** Counts a write against the bytes of the day. It comes first in the transaction, everywhere. */
export async function countWritten(
  tx: Tx,
  written: { userId: string; body: unknown },
  now: Date,
): Promise<void> {
  const units = Math.ceil(Buffer.byteLength(JSON.stringify(written.body)) / KB);
  const key = userKey(written.userId, 'protected_kb', '1d');
  if ((await countWindow(tx, key, '1d', now, units)) > WRITTEN_KB_PER_DAY) {
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: retryAfterSeconds('1d', now) });
  }
}

/** How often a day one person may take keys of one other person's devices. */
export const CLAIMS_PER_DAY = 10;

/**
 * Counts that somebody takes keys of another person's devices: each taking uses some up. The two stand in
 * the counter as one keyed hash, so that it tells nobody who asked for whom.
 */
export async function countClaim(
  tx: Tx,
  keyRing: KeyRing,
  between: { from: string; to: string },
  now: Date,
): Promise<void> {
  const key = `pc:${keyedHash(keyRing, { kind: 'pair', ...between })}:1d`;
  if ((await countWindow(tx, key, '1d', now)) > CLAIMS_PER_DAY) {
    throw new ApiError('later', { retryAfterSeconds: retryAfterSeconds('1d', now) });
  }
}

/** Counts a change or a new period of a chat, once it is stored. No person stands beside the chat. */
export async function countInChat(
  tx: Tx,
  chat: string,
  what: 'change' | 'period',
  now: Date,
): Promise<void> {
  const most = what === 'period' ? PERIODS_PER_DAY : CHANGES_PER_DAY;
  if ((await countWindow(tx, `chat:${chat}:${what}:1d`, '1d', now)) > most) {
    throw new ApiError('later', { retryAfterSeconds: retryAfterSeconds('1d', now) });
  }
}
