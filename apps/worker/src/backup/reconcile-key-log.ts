import type { Db } from '@citizenrun/db';
import { changedSince, LogError, runLog, standing } from '@citizenrun/key-log';
import type { LogWriter } from '@citizenrun/key-log';
import { sql } from 'drizzle-orm';
import { openKeyLog } from '../lib/key-log.ts';
import type { WorkerKeyLog } from '../lib/key-log.ts';
import { wantAgain } from '../lib/key-log-source.ts';
import { createLogStore } from '../lib/key-log-store.ts';
import type { Bucket } from '../lib/storage.ts';
import type { ReconcileOptions } from './reconcile-run.ts';

// The part of a restore for the key log (contracts/09 section 5.5). The log itself never goes back: its own
// database is brought up to its journal, which lies outside of it. The application may have gone back, so
// every name that changed since the backup is compared once more with what is true now.

const NAMES_PER_PAGE = 10_000;
/** Another writer gets this long to end: the worker's job is stopped before a restore. */
const BUSY_TRIES = 10;
const BUSY_WAIT_MS = 1000;

export type ComparedNames = {
  /** Names that changed in the log since the backup. */
  changed: number;
  /** Epochs the log's own database had lost: made again out of the journal, or to be made with `apply`. */
  caughtUp: number;
  /**
   * Lists of devices of which the log knows a newer entry than the database: their devices bring it back.
   * Null without `apply`: only the comparison itself can say it.
   */
  behind: number | null;
  /** Names the log did not take for another reason. Null as well. */
  refused: number | null;
};

export type KeyLogDeps = {
  db: Db;
  keyLog: WorkerKeyLog | null;
  backups: Bucket;
  now: () => Date;
};

/** Null: there is no key log, or the target is a copy, which must not write into the real one. */
export async function compareNames(
  { db, keyLog, backups, now }: KeyLogDeps,
  { since, target, apply }: ReconcileOptions,
): Promise<ComparedNames | null> {
  // Asked outside of both databases, as either may have gone back to before the first name.
  if (target === 'scratch' || (await createLogStore(backups).first()) === null) {
    return null;
  }
  if (keyLog === null) {
    throw new LogError('no_log');
  }
  const from = Math.floor(since.getTime() / 1000);
  if (!apply) {
    const store = createLogStore(backups);
    const { epoch, journal } = await standing({ ...keyLog, store }).catch((error: unknown) => {
      // An empty database: nobody has made the log's tables in it yet (undefined_table).
      const isEmpty = error instanceof Error && 'code' in error && error.code === '42P01';
      throw isEmpty ? new LogError('no_log') : error;
    });
    const names = await changedSince({ ...keyLog, store }, from);
    const caughtUp = Math.max(journal - epoch, 0);
    return { changed: names.length, caughtUp, behind: null, refused: null };
  }
  const writer = await openKeyLog(keyLog, { db, backups, now });
  const caughtUp = await runToEnd(writer);
  const names = await changedSince(writer, from);
  for (let at = 0; at < names.length; at += NAMES_PER_PAGE) {
    await wantAgain(db, names.slice(at, at + NAMES_PER_PAGE));
  }
  await runToEnd(writer);
  return { changed: names.length, caughtUp, ...(await readRefused(db)) };
}

async function runToEnd(writer: LogWriter): Promise<number> {
  let caughtUp = 0;
  for (let busy = 0; busy < BUSY_TRIES;) {
    const run = await runLog(writer);
    caughtUp += run.caughtUp;
    switch (run.end) {
      case 'quiet':
        return caughtUp;
      case 'more':
        break;
      case 'busy':
        busy += 1;
        await new Promise((resolve) => setTimeout(resolve, BUSY_WAIT_MS));
        break;
      case 'split':
      case 'journal_gap':
      case 'wrong_key':
      case 'unproven':
        throw new LogError('stopped');
    }
  }
  throw new Error('Another process writes the key log.');
}

async function readRefused(db: Db): Promise<{ behind: number; refused: number }> {
  // index: chat_log_names_refused
  const [row] = await db.execute<{ behind: number; refused: number }>(
    sql`select count(*) filter (where refused = 'list_behind')::int as behind,
               count(*) filter (where refused <> 'list_behind')::int as refused
        from chat_log_names where refused is not null`,
    'objects',
  );
  return row ?? { behind: 0, refused: 0 };
}
