import type { Tx } from '@citizenrun/db';
import {
  ChatRaceError,
  ChatRefusedError,
  DeviceIdTakenError,
} from '@citizenrun/messaging/server/protected';
import type {
  CopyRefusal,
  NotWritten,
  WaitAfterReturn,
  WriteRefusal,
} from '@citizenrun/messaging/server/protected';
import { ApiError } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { sqlStateOf } from '../../lib/sql-state.ts';
import { countWritten } from './limits.ts';
import type { Written } from './limits.ts';
import { deviceIdOf } from './own-device.ts';

// What the store of protected chats refuses, as an error of the API.

const HOUR_S = 60 * 60;
const DAY_S = 24 * HOUR_S;

/** Codes of the store that the API says in its own words. */
const IN_OUR_WORDS = {
  list_invalid: 'signature_invalid',
  package_invalid: 'signature_invalid',
  pairing_over: 'not_found',
  pairing_invalid: 'invalid_request',
  sign_in_again: 'recent_sign_in_required',
  too_large: 'payload_too_large',
  file_missing: 'upload_invalid',
  // Of a group alone, which is closed, whose place is gone, or whose member may not write.
  cannot_write: 'room_restricted',
} as const satisfies Record<string, ErrorCode>;

type OurWord = keyof typeof IN_OUR_WORDS;
export type StoreRefusal =
  | Exclude<WriteRefusal['code'], OurWord>
  | OurWord
  | CopyRefusal
  | 'proof_invalid'
  | 'passkey_touch_required'
  | 'list_full'
  | 'list_ahead'
  | 'clock_wrong';

const isOurWord = (code: StoreRefusal): code is OurWord => Object.hasOwn(IN_OUR_WORDS, code);

const untilNext = (now: Date, seconds: number): number =>
  seconds - (Math.floor(now.getTime() / 1000) % seconds);

/** The refusal as an error, with the time after which it is worth another try where there is one. */
export function refused(code: StoreRefusal, now: Date): ApiError {
  if (isOurWord(code)) {
    return new ApiError(IN_OUR_WORDS[code]);
  }
  if (code === 'later') {
    return new ApiError(code, { retryAfterSeconds: untilNext(now, DAY_S) });
  }
  if (code === 'too_many_changes') {
    return new ApiError(code, { retryAfterSeconds: untilNext(now, HOUR_S) });
  }
  return new ApiError(code);
}

/** The same for the list of devices and the key of the copy, where one waits after somebody came back. */
export const refusedOnList = (
  refusal: { code: StoreRefusal } | WaitAfterReturn,
  now: Date,
): ApiError =>
  refusal.code === 'wait_after_return'
    ? new ApiError(refusal.code, { retryAfterSeconds: refusal.seconds })
    : refused(refusal.code, now);

/**
 * The same for a write into a chat. Whoever asks has a device by then, so it is this chat it is not in.
 * `afterSeconds`: the store knows for how long it is.
 */
export function refusedInChat(
  { code, afterSeconds }: { code: StoreRefusal; afterSeconds?: number },
  now: Date,
): ApiError {
  if (code === 'later' && afterSeconds !== undefined) {
    return new ApiError(code, { retryAfterSeconds: afterSeconds });
  }
  return code === 'device_not_active' ? new ApiError('device_not_in_chat') : refused(code, now);
}

/** The same for a write to the sealed copy, with what the device needs to go on. */
export const refusedInCopy = ({ code, state }: NotWritten): ApiError =>
  new ApiError(code, { copy: state });

/** Two who begin at once: the second finds what the first has made. */
const RACE_ATTEMPTS = 3;
/** SQLSTATE of two transactions that waited for each other, of which the server ended this one. */
const DEADLOCK = '40P01';
const DEADLOCK_ATTEMPTS = 2;

/**
 * One transaction of the store: `run` throws to refuse, so that nothing of it stays. `written`: whose
 * bytes come in, for what an account may write in a day. They are counted before and by themselves: what
 * is refused has cost the database as much, and nobody waits for the counter while a write goes on. A
 * session without a device is refused before that, so it uses up nothing of what the devices may write.
 * `before`: what has to be done outside of the transaction once they are counted.
 */
export async function writeProtected<T>(
  deps: Deps,
  run: (tx: Tx, now: Date) => Promise<T>,
  written?: Written & { before?: () => Promise<void> },
): Promise<T> {
  const now = deps.clock.now();
  if (written !== undefined) {
    if (written.of !== 'session') {
      await deviceIdOf(deps.db, written.viewer);
    }
    await countWritten(deps.db, written, now);
    await written.before?.();
  }
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await deps.db.transaction((tx) => run(tx, now));
    } catch (error) {
      if (error instanceof ChatRefusedError) {
        throw refusedInChat(error.refusal, now);
      }
      if (error instanceof DeviceIdTakenError) {
        throw new ApiError('id_conflict');
      }
      const attempts =
        error instanceof ChatRaceError
          ? RACE_ATTEMPTS
          : sqlStateOf(error) === DEADLOCK
            ? DEADLOCK_ATTEMPTS
            : 1;
      if (attempt >= attempts) {
        throw error;
      }
    }
  }
}
