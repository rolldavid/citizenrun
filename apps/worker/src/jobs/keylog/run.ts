import { chatLogSeen } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { checkLookup, KeyLog, LogError, publicKeyOf, runLog } from '@citizenrun/key-log';
import type { LogRun } from '@citizenrun/key-log';
import type { OpsAlertKind } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { openKeyLog } from '../../lib/key-log.ts';
import { someLogged, wantChanged } from '../../lib/key-log-source.ts';
import type { WorkerKeyLog } from '../../lib/key-log.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';

/** The newest state is signed again every hour; a device takes none that is six hours old. */
export const STATE_LATE_SECONDS = 2 * 3600;
/** How long a changed name may wait before somebody is told. */
export const NAME_LATE_SECONDS = 3600;
const MINUTE = 60;
/** The minute of the day (UTC) in which what changed lately is compared once more, 04:17. */
const AGAIN_AT = 4 * 60 + 17;
/** Three days, so that a day on which that minute was missed is made good on the next. */
const AGAIN_MS = 3 * 86_400_000;
/** The minute after it, in which so many names are looked at as a device does it. */
const LOOK_AT = AGAIN_AT + 1;
const LOOKED_AT_A_DAY = 50;
// The first two repeat while the fault stands, the others once a day.
const THROTTLE_SECONDS = {
  key_log_stopped: 6 * 3600,
  key_log_late: 6 * 3600,
  key_log_unset: 86_400,
  key_log_refused: 86_400,
  key_log_damaged: 86_400,
} as const satisfies Partial<Record<OpsAlertKind, number>>;

type Kind = keyof typeof THROTTLE_SECONDS;

const alert = (ctx: JobContext, kind: Kind, values: Record<string, string | number>) =>
  ctx.enqueue(
    'ops.alert',
    { kind, values },
    { throttle: { seconds: THROTTLE_SECONDS[kind], key: kind } },
  );

/** How many names wait and since when, and how many the log did not take. */
async function readNames(
  db: Db,
): Promise<{ waiting: number; waitedSeconds: number; refused: number; isNew: boolean }> {
  // A name may stay refused for good, when nobody comes back with its list: it is told of once.
  // index: chat_log_names_wanted, chat_log_names_refused
  const [row] = await db.execute<{
    waiting: number;
    waitedSeconds: number;
    refused: number;
    isNew: boolean;
  }>(
    sql`select w.waiting, w.seconds as "waitedSeconds", r.refused, r.is_new as "isNew"
        from (select count(*)::int as waiting,
                     coalesce(extract(epoch from now() - min(wanted_at)), 0)::float8 as seconds
              from chat_log_names where wanted is not null) w,
             (select count(*)::int as refused,
                     coalesce(max(refused_at) > now() - interval '1 day', false) as is_new
              from chat_log_names where refused is not null) r`,
    'objects',
  );
  if (row === undefined) {
    throw new TypeError('The names gave no count.');
  }
  return row;
}

/** When the newest state and the first one were signed; without the log's database, what the app knows. */
async function readTimes(
  db: Db,
  { pool, names }: WorkerKeyLog,
  now: number,
): Promise<{ newest: number; first: number }> {
  try {
    const log = new KeyLog({ pool, names });
    const [newest, first] = [await log.state(), await log.state(0)];
    return { newest: newest?.time ?? 0, first: first?.time ?? now };
  } catch {
    // index: chat_log_seen_pkey
    const [seen] = await db
      .select({ age: sql<number>`extract(epoch from now() - ${chatLogSeen.seenAt})::float8` })
      .from(chatLogSeen);
    return seen === undefined
      ? { newest: now, first: now }
      : { newest: Math.floor(now - seen.age), first: 0 };
  }
}

/** Tells somebody when a name has waited too long or the newest state is old; what it found, for the line. */
async function tellIfLate(
  ctx: JobContext,
  keyLog: WorkerKeyLog,
): Promise<{ waiting: number; refused: number; isNew: boolean }> {
  const { waiting, waitedSeconds, refused, isNew } = await readNames(ctx.db);
  const now = Math.floor(ctx.now().getTime() / 1000);
  const { newest, first } = await readTimes(ctx.db, keyLog, now);
  // Before the log was begun nothing could wait for it.
  const waited = Math.min(waitedSeconds, now - first);
  const age = now - newest;
  if (age > STATE_LATE_SECONDS || waited > NAME_LATE_SECONDS) {
    await alert(ctx, 'key_log_late', {
      ...{ waiting, minutes: Math.floor(waited / MINUTE) },
      signedMinutes: Math.floor(age / MINUTE),
    });
  }
  return { waiting, refused, isNew };
}

/**
 * How many of some names have no proof that a device takes. Such a name is no fault of the log as a whole,
 * which goes on, but the chats with whoever it is stop after a day (D-1256).
 */
async function countDamaged(
  db: Db,
  { pool, names, signer, olderSigners = [] }: WorkerKeyLog,
): Promise<{ looked: number; damaged: number }> {
  const log = new KeyLog({ pool, names });
  const first = await log.state(0);
  const looked = first === null ? [] : await someLogged(db, LOOKED_AT_A_DAY);
  if (first === null || looked.length === 0) {
    return { looked: 0, damaged: 0 };
  }
  const signers = [signer.publicKey, ...olderSigners];
  const keys = { vrf: await publicKeyOf(names), first: first.state, signers };
  let damaged = 0;
  for (const name of looked) {
    try {
      const proof = await log.lookup(name);
      if (proof === null) {
        damaged += 1;
      } else {
        await checkLookup(keys, name, proof);
      }
    } catch (error) {
      if (!(error instanceof LogError)) {
        throw error;
      }
      damaged += 1;
    }
  }
  return { looked: looked.length, damaged };
}

/**
 * J-keylog.run, every minute: puts what changed in the lists of devices and in handles into the key log
 * (contracts/04). It keeps no state of its own: what is not logged yet stands in `chat_log_names`.
 */
export const keyLogRun: JobDefinition<'keylog.run'> = {
  name: 'keylog.run',
  queue: QUEUE_OPTIONS['keylog.run'].queue,
  work: QUEUE_OPTIONS['keylog.run'].work,
  async handle(_payload, ctx) {
    if (!(await ctx.flags.isOn('protected_key_log'))) {
      return;
    }
    if (ctx.keyLog === null) {
      await alert(ctx, 'key_log_unset', {});
      return;
    }
    const now = ctx.now();
    const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
    let run: LogRun;
    try {
      const writer = await openKeyLog(ctx.keyLog, {
        ...{ db: ctx.db, backups: ctx.storage.backups },
        now: () => ctx.now(),
      });
      if (minute === AGAIN_AT) {
        await wantChanged(ctx.db, new Date(now.getTime() - AGAIN_MS));
      }
      run = await runLog(writer);
    } catch (error) {
      // Another secret than the one the log was begun with, or a damaged one: no retry mends it.
      if (error instanceof LogError) {
        await alert(ctx, 'key_log_stopped', { why: error.code });
        ctx.log.error('keylog.stopped', { why: error.code });
        return;
      }
      // The bucket or the database refuses, minute after minute: that names wait is said all the same.
      await tellIfLate(ctx, ctx.keyLog).catch(() => undefined);
      throw error;
    }
    if (run.end !== 'quiet' && run.end !== 'more' && run.end !== 'busy') {
      // Every run looks again: but for a split it goes on by itself when what is wrong is put right.
      await alert(ctx, 'key_log_stopped', { why: run.end });
      ctx.log.error('keylog.stopped', { why: run.end });
      return;
    }

    const { waiting, refused, isNew } = await tellIfLate(ctx, ctx.keyLog);
    if (isNew) {
      await alert(ctx, 'key_log_refused', { count: refused });
    }
    const { end, epochs, entries, caughtUp } = run;
    ctx.log.info('keylog.done', { end, epochs, entries, caughtUp, waiting, refused });
    if (minute === LOOK_AT) {
      const { looked, damaged } = await countDamaged(ctx.db, ctx.keyLog);
      if (damaged > 0) {
        ctx.log.error('keylog.damaged', { looked, damaged });
        await alert(ctx, 'key_log_damaged', {});
      }
    }
  },
};
