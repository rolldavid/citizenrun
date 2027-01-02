import { Buffer } from 'node:buffer';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { keyedHash } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { sql } from 'drizzle-orm';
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
 * Changes one person makes in one chat in a day that move nobody, beside those that are due because a list
 * of devices moved.
 */
export const CHANGES_PER_DAY = 200;
/**
 * And of those that bring a device in or take one out. Whoever leads a group lets in everybody who said
 * yes, in as many changes as it takes; this only stops somebody who makes work.
 */
export const MOVES_PER_DAY = 2_000;

/** Times a day the devices of one person ask in one chat to be taken in again. Each makes work for the others. */
export const REJOINS_PER_DAY = 10;

/**
 * Texts one person writes in one group in a day, and their bytes in kilobytes: each goes to all its devices,
 * and the server cannot say whose one was. Files count where they are sent.
 */
export const TEXTS_IN_GROUP_PER_DAY = 2_000;
export const TEXT_KB_IN_GROUP_PER_DAY = 200 * KB;

/** What a session without a device brings in a day: requests to be let in, for some two hundred codes. */
export const OFFERED_KB_PER_DAY = KB;

export type Written = {
  viewer: Pick<Viewer, 'userId' | 'sessionId' | 'namedDevice'>;
  body: unknown;
  /** Whose number it takes from. A session without a device has one of its own. */
  of?: 'account' | 'session';
};

type Session = { userId: string; sessionId: string };

/**
 * What a device still has of a number of the day once the account's is used up, as a part of that number. A stolen
 * device would else hold up all the others until the next day.
 */
export const KEPT_PART = 1 / 4;

/**
 * The part of this device: `KEPT_PART` for one that was on the list a day ago, since the new ones of a stolen device
 * would each have as much. All of it for a day where it came back last with a passkey: that is how the owner
 * gets rid of a stolen one. It is known by its session, which stays when its keys are new. `device`: one that
 * signed, which may have new keys by now.
 */
async function partOf(
  db: Db | Tx,
  { userId, sessionId }: Session,
  now: Date,
  device: string | null = null,
): Promise<number> {
  const aDayAgo = sql`${new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()}::timestamptz`;
  // index: chat_identities_current, chat_devices_pkey, chat_devices_session
  const [row] = await db.execute<{ is_back: boolean; is_old: boolean }>(
    sql`select exists (
                 select from chat_identities i join chat_devices r on r.id = i.returned_id
                 where i.account_id = ${userId}::uuid and i.state = 'current'
                   and i.returned_at > ${aDayAgo} and r.session_id = ${sessionId}::uuid
               ) as is_back,
               exists (
                 select from chat_devices d
                 where (d.id = ${device}::uuid or d.session_id = ${sessionId}::uuid)
                   and d.account_id = ${userId}::uuid and d.created_at <= ${aDayAgo}
               ) as is_old`,
    'objects',
  );
  return row?.is_back === true ? 1 : row?.is_old === true ? KEPT_PART : 0;
}

/** Counts for the account, and once that is used up for the device alone. False when neither has any left. */
async function countShared(
  db: Db | Tx,
  viewer: Session,
  [action, count, most]: readonly [action: string, count: number, most: number],
  now: Date,
): Promise<boolean> {
  const { userId, sessionId } = viewer;
  if ((await countWindow(db, userKey(userId, action, '1d'), '1d', now, count)) <= most) {
    return true;
  }
  const part = await partOf(db, viewer, now);
  const own = userKey(userId, `${action}_${sessionId}`, '1d');
  return part > 0 && (await countWindow(db, own, '1d', now, count)) <= most * part;
}

/** Counts a write against the bytes of the day, in a statement of its own before the write. */
export async function countWritten(
  db: Db,
  { viewer, body, of = 'account' }: Written,
  now: Date,
): Promise<void> {
  const units = Math.ceil(Buffer.byteLength(JSON.stringify(body)) / KB);
  const isTaken =
    of === 'account'
      ? await countShared(db, viewer, ['protected_kb', units, WRITTEN_KB_PER_DAY], now)
      : (await countWindow(
          db,
          userKey(viewer.userId, `offered_kb_${viewer.sessionId}`, '1d'),
          '1d',
          now,
          units,
        )) <= OFFERED_KB_PER_DAY;
  if (!isTaken) {
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: retryAfterSeconds('1d', now) });
  }
}

/**
 * Counts a large body before it is read, by the length it says: reading costs time, whatever comes of it.
 * As many bytes a day as may be written, in a number of its own, since what is good in it counts there too.
 * Once the account's is used up, each device still has its part.
 */
export async function countLargeBody(
  db: Db,
  viewer: Written['viewer'],
  bytes: number,
  now: Date,
): Promise<void> {
  const units = Math.ceil(bytes / KB);
  if (!(await countShared(db, viewer, ['protected_body_kb', units, WRITTEN_KB_PER_DAY], now))) {
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: retryAfterSeconds('1d', now) });
  }
}

/**
 * How often a day one person may take keys of one other person's devices: for a chat, and twice more when
 * something went wrong. A device keeps ten that are good once, so nobody uses them up alone.
 */
export const CLAIMS_PER_DAY = 3;
/**
 * The same for a person of a group both are in: after a new period everybody has to be brought in again.
 * Each person of a group may do that, for as many as there are.
 */
export const GROUP_CLAIMS_PER_DAY = 10;
/**
 * Of how many people a day one person may take keys, beside those they are in an accepted chat or in a
 * group with.
 */
export const CLAIMED_PEOPLE_PER_DAY = 50;

/**
 * How often a day one person may be told that another one's devices have no keys. That takes nothing from
 * anybody: a new device comes onto its list first and leaves its keys a moment later.
 */
export const EMPTY_CLAIMS_PER_DAY = 30;

/**
 * Two people who ask and are asked. `isTalking`: they are in an accepted chat. `isTogether`: it is for a group
 * that has both; that has a number of its own, and takes nothing from the one for chats of two.
 */
export type Claim = { from: string; to: string; isTalking: boolean; isTogether: boolean };

/** The two stand in the counters as one keyed hash, so that they tell nobody who asked for whom. */
function claimKeys(
  keyRing: KeyRing,
  { from, to, isTogether }: Claim,
): { taken: string; empty: string } {
  const pair = keyedHash(keyRing, { kind: 'pair', from, to: isTogether ? `group:${to}` : to });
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
  const most = claim.isTogether ? GROUP_CLAIMS_PER_DAY : CLAIMS_PER_DAY;
  if ((await countWindow(tx, claimKeys(keyRing, claim).taken, '1d', now, 0)) >= most) {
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
  const { from, isTalking, isTogether, hasKeys } = claim;
  const { taken, empty } = claimKeys(keyRing, claim);
  const times = await countWindow(tx, taken, '1d', now, hasKeys ? 1 : 0);
  const empties = await countWindow(tx, empty, '1d', now, hasKeys ? 0 : 1);
  if (empties > EMPTY_CLAIMS_PER_DAY) {
    throw later(now);
  }
  if (times + empties > 1 || isTalking || isTogether) {
    return;
  }
  const people = await countWindow(tx, userKey(from, 'claimed_people', '1d'), '1d', now);
  if (people > CLAIMED_PEOPLE_PER_DAY) {
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: retryAfterSeconds('1d', now) });
  }
}

/** Requests a day that let a sealed copy grow, and their bytes. */
export const COPY_WRITES_PER_DAY = 1_000;
export const COPY_WRITTEN_KB_PER_DAY = 256 * KB;
/** Pieces a day that take the place of older ones, and their bytes: that is how a text leaves the copy. */
export const COPY_REPLACED_PER_DAY = 1_000;
export const COPY_REPLACED_KB_PER_DAY = 512 * KB;
/**
 * New versions of the key of the copy that one device makes in a day, with an entry or without. Whoever comes
 * back with a passkey reads all of the last thirty days, and there are 256 at the most. When somebody goes,
 * each of the others may turn it once more.
 */
export const COPY_VERSIONS_PER_DAY = 10;
/** Times a day the key of the copy is given for a passkey, and to one device. */
export const COPY_KEYS_FOR_PASSKEY_PER_DAY = 20;
export const COPY_KEYS_FOR_DEVICE_PER_DAY = 100;

/** Counts these in one go; 429 as soon as one of them is over. */
async function countDay(
  db: Db | Tx,
  userId: string,
  numbers: readonly (readonly [action: string, count: number, most: number])[],
  now: Date,
): Promise<void> {
  for (const [action, count, most] of numbers) {
    if ((await countWindow(db, userKey(userId, action, '1d'), '1d', now, count)) > most) {
      throw new ApiError('daily_limit_reached', {
        retryAfterSeconds: retryAfterSeconds('1d', now),
      });
    }
  }
}

/**
 * Counts what a write did to the sealed copy, once it is stored. One that replaces older pieces counts there
 * with all it brings, so whoever deletes something never waits for what others have written. Taking pieces
 * away whole is not counted at all. Where one device has used up the day, the others still have a part of it.
 */
export async function countCopy(
  tx: Tx,
  viewer: Session,
  { added, replaced, bytes }: { added: number; replaced: number; bytes: number },
  now: Date,
): Promise<void> {
  if (added + replaced === 0) {
    return;
  }
  const kilobytes = Math.ceil(bytes / KB);
  const numbers: readonly (readonly [action: string, count: number, most: number])[] =
    replaced > 0
      ? [
          ['copy_replaced', added + replaced, COPY_REPLACED_PER_DAY],
          ['copy_replaced_kb', kilobytes, COPY_REPLACED_KB_PER_DAY],
        ]
      : [
          ['copy_writes', 1, COPY_WRITES_PER_DAY],
          ['copy_written_kb', kilobytes, COPY_WRITTEN_KB_PER_DAY],
        ];
  for (const number of numbers) {
    if (!(await countShared(tx, viewer, number, now))) {
      throw new ApiError('daily_limit_reached', {
        retryAfterSeconds: retryAfterSeconds('1d', now),
      });
    }
  }
}

/** Counts a new version of the key, once it is stored, for the device or the passkey that made it. */
export const countCopyVersion = (tx: Tx, userId: string, by: string, now: Date): Promise<void> =>
  countDay(tx, userId, [[`copy_version_${by}`, 1, COPY_VERSIONS_PER_DAY]], now);

/** Counts that somebody asks for the key of the copy: for the passkey if they proved one, else for the device. */
export async function countCopyKey(
  db: Db,
  userId: string,
  readers: readonly ({ device: string } | object)[],
  now: Date,
): Promise<void> {
  const [reader] = readers;
  await countDay(
    db,
    userId,
    [
      reader !== undefined && 'device' in reader
        ? [`copy_key_${reader.device}`, 1, COPY_KEYS_FOR_DEVICE_PER_DAY]
        : ['copy_key', 1, COPY_KEYS_FOR_PASSKEY_PER_DAY],
    ],
    now,
  );
}

const IN_CHAT_PER_DAY = {
  change: CHANGES_PER_DAY,
  move: MOVES_PER_DAY,
  period: PERIODS_PER_DAY,
  rejoin: REJOINS_PER_DAY,
  text: TEXTS_IN_GROUP_PER_DAY,
  text_kb: TEXT_KB_IN_GROUP_PER_DAY,
} as const;

/**
 * Counts what a person did in a chat, once it is stored: a change, a new period, asking to be taken in
 * again, a text in a group. The two stand in the counter as one keyed hash, so that it tells nobody who
 * writes where.
 */
export async function countInChat(
  tx: Tx,
  keyRing: KeyRing,
  of: { chat: string; userId: string; what: keyof typeof IN_CHAT_PER_DAY },
  now: Date,
  units = 1,
): Promise<void> {
  const { chat, userId, what } = of;
  const key = `cm:${keyedHash(keyRing, { kind: 'pair', from: userId, to: chat })}:${what}:1d`;
  if ((await countWindow(tx, key, '1d', now, units)) > IN_CHAT_PER_DAY[what]) {
    throw new ApiError('later', { retryAfterSeconds: retryAfterSeconds('1d', now) });
  }
}

/** Counts a text and its bytes for who wrote it, when the chat is a group. */
export async function countTextInGroup(
  tx: Tx,
  keyRing: KeyRing,
  of: { chat: string; userId: string; bytes: number },
  now: Date,
): Promise<void> {
  const { chat, userId, bytes } = of;
  // index: chat_queues_pkey
  const [group] = await tx.execute<{ one: number }>(
    sql`select 1 as one from chat_queues where id = ${chat}::uuid and kind = 'group'`,
    'objects',
  );
  if (group === undefined) {
    return;
  }
  await countInChat(tx, keyRing, { chat, userId, what: 'text' }, now);
  await countInChat(tx, keyRing, { chat, userId, what: 'text_kb' }, now, Math.ceil(bytes / KB));
}

/** Whether a change brings in a device that is outside, or takes out one that is inside. */
export async function movesSomebody(
  tx: Tx,
  queueId: string,
  change: {
    invitation: { devices: readonly { device: string }[] } | null;
    removed: readonly { device: string }[];
  },
): Promise<boolean> {
  const comers = [...new Set(change.invitation?.devices.map(({ device }) => device))];
  const goers = change.removed.map(({ device }) => device).filter((id) => !comers.includes(id));
  if (comers.length + goers.length === 0) {
    return false;
  }
  // index: chat_cursors_pkey
  const [row] = await tx.execute<{ inside: number; gone: number }>(
    sql`select count(*) filter (where device_id = any(${sql.param(comers)}::uuid[]))::int as inside,
               count(*) filter (where device_id = any(${sql.param(goers)}::uuid[]))::int as gone
        from chat_cursors
        where queue_id = ${queueId}::uuid and status = 'active'
          and device_id = any(${sql.param([...comers, ...goers])}::uuid[])`,
    'objects',
  );
  return (row?.inside ?? 0) < comers.length || (row?.gone ?? 0) > 0;
}

/** Entries a device signs for the list it stands on in a day, whatever comes of them. */
export const ENTRIES_PER_DAY = 20;
/** The same for all devices of the account together, for each entry can name a new one. */
export const ENTRIES_OF_ACCOUNT_PER_DAY = 2 * ENTRIES_PER_DAY;
/** Of its own entries, so many a day a device hands in however many the others have signed. */
export const ENTRIES_KEPT_PER_DAY = ENTRIES_PER_DAY * KEPT_PART;
/**
 * Times a day somebody comes back with one passkey. Whoever has not touched it uses up none of them, and what
 * the devices did that day takes nothing from them.
 */
export const RETURNS_PER_DAY = 50;
/** Times a day a device takes one off the list. */
export const REMOVALS_PER_DAY = 20;
/** Times a day a session starts over with a new list. */
export const RESETS_PER_DAY = 20;

/**
 * Whether this return is the first in this hour, which is the one that is told by email. Counted in the
 * transaction of the return, so one that is refused takes nothing from the next.
 */
export const isFirstReturn = async (
  tx: Tx,
  { userId }: Pick<Session, 'userId'>,
  now: Date,
): Promise<boolean> =>
  (await countWindow(tx, userKey(userId, 'returns_told', '1h'), '1h', now, 1)) === 1;

/** `isByPasskey`: signed with a passkey, by somebody who comes back. */
export type Signed = { by: string; isRemoval: boolean; isByPasskey: boolean };

/**
 * Counts an entry whose signature held, for the device that signed it and for the account: what somebody
 * sends who only has a session of the account uses up nothing of its devices. Taking a device off, coming
 * back with a passkey and starting over have numbers of their own, and starting over is counted for the
 * session, so that no device on the list can lock the owner out of any of them.
 */
export async function countEntry(
  db: Db | Tx,
  viewer: Session,
  entry: Signed | 'reset',
  now: Date,
): Promise<void> {
  const [own, most]: readonly [action: string, most: number] =
    entry === 'reset'
      ? [`reset_${viewer.sessionId}`, RESETS_PER_DAY]
      : entry.isRemoval
        ? [`removal_${entry.by}`, REMOVALS_PER_DAY]
        : entry.isByPasskey
          ? [`return_${entry.by}`, RETURNS_PER_DAY]
          : [`entry_${entry.by}`, ENTRIES_PER_DAY];
  const count = (action: string) =>
    countWindow(db, userKey(viewer.userId, action, '1d'), '1d', now);
  const times = await count(own);
  let isOver = times > most;
  if (entry !== 'reset' && !entry.isRemoval && !entry.isByPasskey) {
    const isAccountOver = (await count('entries')) > ENTRIES_OF_ACCOUNT_PER_DAY;
    isOver ||= isAccountOver && times > ENTRIES_PER_DAY * (await partOf(db, viewer, now, entry.by));
  }
  if (isOver) {
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: retryAfterSeconds('1d', now) });
  }
}
