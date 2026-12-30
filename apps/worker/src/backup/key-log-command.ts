import type { Db } from '@citizenrun/db';
import { acceptLostJournal, LogError, standing } from '@citizenrun/key-log';
import { sql } from 'drizzle-orm';
import type { WorkerKeyLog } from '../lib/key-log.ts';
import { createLogStore } from '../lib/key-log-store.ts';
import type { Bucket } from '../lib/storage.ts';

// What a person on duty asks of the key log (RB-key-log): where it stands, and that it goes on without the
// pages that are lost for good.

export const KEY_LOG_USAGE = 'usage: key-log.js [--accept-lost-journal]';
export type KeyLogRequest = 'status' | 'accept';

/** Null for anything this command does not take. */
export function keyLogRequestOf(argv: readonly string[]): KeyLogRequest | null {
  if (argv.length === 0) {
    return 'status';
  }
  return argv.length === 1 && argv[0] === '--accept-lost-journal' ? 'accept' : null;
}

/** Its database has no tables yet, or no first state in them. */
const isNoLog = (error: unknown): boolean =>
  error instanceof LogError
    ? error.code === 'no_log'
    : error instanceof Error && 'code' in error && error.code === '42P01';

export type KeyLogCommandDeps = {
  db: Db;
  keyLog: Pick<WorkerKeyLog, 'pool'>;
  backups: Bucket;
  /** One line for the person, with numbers and words and nobody's name. */
  print: (line: string) => void;
};

/** False when it was asked to accept a loss that is none, or one that this database cannot stand in for. */
export async function runKeyLogCommand(
  { db, keyLog: { pool }, backups, print }: KeyLogCommandDeps,
  request: KeyLogRequest,
): Promise<boolean> {
  let now: Awaited<ReturnType<typeof standing>>;
  try {
    now = await standing({ pool, store: createLogStore(backups) });
  } catch (error) {
    if (isNoLog(error)) {
      print('This database has no key log that was begun.');
      return request === 'status';
    }
    throw error;
  }
  const { epoch, journal, stopped } = now;
  // index: chat_log_names_wanted, chat_log_names_refused
  const [names] = await db.execute<{ waiting: number; refused: number }>(
    sql`select count(*) filter (where wanted is not null)::int as waiting,
               count(*) filter (where refused is not null)::int as refused from chat_log_names`,
    'objects',
  );
  print(`newest epoch in the database: ${String(epoch)}`);
  print(`newest page of the journal: ${journal === 0 ? 'none' : String(journal)}`);
  print(`stands still: ${stopped ?? 'no'}`);
  print(
    `names that wait: ${String(names?.waiting ?? 0)}, not taken: ${String(names?.refused ?? 0)}`,
  );
  if (request === 'status') {
    return true;
  }
  if (stopped !== 'journal_gap') {
    print('refused: no page is missing.');
    return false;
  }
  if (journal > epoch) {
    print('refused: the journal is further than this database, so this is not the newest one.');
    return false;
  }
  await acceptLostJournal(pool);
  print('accepted: the log goes on from this database with the next run.');
  return true;
}
