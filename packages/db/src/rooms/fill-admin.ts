import { newId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { AUTOMATIC_ADMIN_ID, insertAdminAction } from '../admin-actions.ts';
import type { Db, Tx } from '../client.ts';
import { fillCounters, stopFill } from './fill.ts';
import type { FillCounter, FillCounters, FillCursor } from './fill.ts';
import type { AdminCall } from './sanctions.ts';
import type { DiscussionSubjectRef } from './subjects.ts';

// How an admin starts, stops and watches the run that adds older follows to their discussions.

/** A real run needs a count that was finished within this many days. */
export const DRY_RUN_VALID_DAYS = 7;
/** A run that has not moved for this long has lost its job; resuming queues a new one. */
export const FILL_STALLED_MS = 10 * 60 * 1000;

type Status = 'running' | 'paused' | 'done' | 'failed';

export type BackfillStatus = {
  id: string;
  mode: 'dry' | 'run';
  status: Status;
  /** It is running and has not moved for a while: resume it. */
  stalled: boolean;
  counters: FillCounters;
  /** The page of the largest room so far. */
  largest: DiscussionSubjectRef | null;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
};

type Row = {
  id: string;
  mode: 'dry' | 'run';
  status: Status;
  counters: Partial<Record<FillCounter, number>>;
  cursor: FillCursor | null;
  createdAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
};

async function readRuns(db: Db | Tx): Promise<Row[]> {
  // A few rows in all.
  const rows = await db.execute<
    Omit<Row, 'createdAt' | 'updatedAt' | 'finishedAt'> &
      Record<'createdAt' | 'updatedAt', string> & { finishedAt: string | null }
  >(
    sql`select id, mode, status, counters, cursor, created_at as "createdAt",
               updated_at as "updatedAt", finished_at as "finishedAt"
        from room_backfills order by created_at desc, id desc limit 50`,
    'objects',
  );
  return rows.map((row) => ({
    ...row,
    createdAt: new Date(row.createdAt),
    updatedAt: new Date(row.updatedAt),
    finishedAt: row.finishedAt === null ? null : new Date(row.finishedAt),
  }));
}

function isStalled(row: Row, now: Date): boolean {
  return row.status === 'running' && now.getTime() - row.updatedAt.getTime() > FILL_STALLED_MS;
}

function viewOf(row: Row, now: Date): BackfillStatus {
  return {
    id: row.id,
    mode: row.mode,
    status: row.status,
    stalled: isStalled(row, now),
    counters: fillCounters(row.counters),
    largest: row.cursor?.largest ?? null,
    startedAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}

/** The newest run, and the newest finished count; null where there is none. */
export async function backfillStatus(
  db: Db | Tx,
  now: Date,
): Promise<{ latest: BackfillStatus | null; counted: BackfillStatus | null }> {
  const runs = await readRuns(db);
  const counted = runs.find((run) => run.mode === 'dry' && run.status === 'done');
  return {
    latest: runs[0] === undefined ? null : viewOf(runs[0], now),
    counted: counted === undefined ? null : viewOf(counted, now),
  };
}

async function writeAction(tx: Tx, admin: AdminCall, action: string, id: string): Promise<void> {
  await insertAdminAction(tx, {
    adminId: admin.adminId,
    action,
    target: { type: 'room_backfill', id },
  });
}

/**
 * Starts a run. `dry` counts and writes nothing else; `run` adds people and is refused (`not_counted`)
 * without a count finished in the last days. `busy`: another one is running or paused.
 */
export async function startBackfill(
  tx: Tx,
  admin: AdminCall,
  mode: 'dry' | 'run',
): Promise<{ id: string } | 'busy' | 'not_counted'> {
  const at = sql`${admin.now.toISOString()}::timestamptz`;
  if (mode === 'run') {
    const [counted] = await tx.execute<{ id: string }>(
      sql`select id from room_backfills
          where mode = 'dry' and status = 'done'
            and finished_at > ${at} - make_interval(days => ${DRY_RUN_VALID_DAYS}) limit 1`,
      'objects',
    );
    if (counted === undefined) {
      return 'not_counted';
    }
  }
  // The id of a run with no admin behind it is no account's.
  const startedBy = admin.adminId === AUTOMATIC_ADMIN_ID ? null : admin.adminId;
  // index: room_backfills_one
  const [run] = await tx.execute<{ id: string }>(
    sql`insert into room_backfills (id, mode, started_by, created_at, updated_at)
        values (${newId()}::uuid, ${mode}, ${startedBy}::uuid, ${at}, ${at})
        on conflict do nothing returning id`,
    'objects',
  );
  if (run === undefined) {
    return 'busy';
  }
  await writeAction(tx, admin, `room_backfill.start_${mode}`, run.id);
  await admin.enqueue('rooms.fill', {}, { tx });
  return { id: run.id };
}

/** Stops the run after the step it is in. What was added stays. */
export async function pauseBackfill(tx: Tx, admin: AdminCall): Promise<'paused' | 'not_running'> {
  const id = await stopFill(tx, { status: 'paused', now: admin.now });
  if (id === null) {
    return 'not_running';
  }
  await writeAction(tx, admin, 'room_backfill.pause', id);
  return 'paused';
}

/** Goes on where a paused or failed run stopped, or gives a stalled one a new job. */
export async function resumeBackfill(tx: Tx, admin: AdminCall): Promise<'resumed' | 'not_stopped'> {
  const at = sql`${admin.now.toISOString()}::timestamptz`;
  // Only the newest run: one that failed before a later one was started is history.
  // index: room_backfills_pkey
  const [run] = await tx.execute<{ id: string }>(
    sql`update room_backfills set status = 'running', updated_at = ${at}
        where id = (select id from room_backfills order by created_at desc, id desc limit 1)
          and (status in ('paused', 'failed') or (status = 'running'
            and updated_at < ${at} - make_interval(secs => ${FILL_STALLED_MS / 1000})))
        returning id`,
    'objects',
  );
  if (run === undefined) {
    return 'not_stopped';
  }
  await writeAction(tx, admin, 'room_backfill.resume', run.id);
  await admin.enqueue('rooms.fill', {}, { tx });
  return 'resumed';
}
