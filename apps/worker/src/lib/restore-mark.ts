import {
  beginRestoreMark,
  forgetRestoreMarkCompared,
  readRestoreMark,
  writeRestoreMark,
} from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { z } from 'zod';
import { getObjectBytes, headObject, putObject } from './bucket-ops.ts';
import type { Bucket } from './storage.ts';

// The mark beside the backups, where no restore of the database reaches it. Each beat of the worker counts
// it up, there first and then in the database, and never goes on there before the database has followed: so
// the database is never more than one behind. One that is further behind was put back from a backup.

/** Outside the folders of the dumps and of the replay log, so nothing prunes it. */
export const RESTORE_MARK_KEY = 'restore/mark.json';

const MarkSchema = z.strictObject({ v: z.literal(1), mark: z.int().min(0) });
const MARK_MAX_BYTES = 1024;

async function readOutside(backups: Bucket, signal?: AbortSignal): Promise<number | null> {
  if ((await headObject(backups, RESTORE_MARK_KEY, signal)) === null) {
    return null;
  }
  const bytes = await getObjectBytes(backups, RESTORE_MARK_KEY, MARK_MAX_BYTES, signal);
  return MarkSchema.parse(JSON.parse(new TextDecoder().decode(bytes))).mark;
}

/**
 * Compares the two marks and counts both up. False: this database was put back. No mark is written, and
 * private chats stay closed until `acceptRestoredDatabase`. A database that knows no mark and no list of
 * devices is a new one, with nothing to lose.
 */
export async function countRestoreMark(
  db: Db | Tx,
  backups: Bucket,
  signal?: AbortSignal,
): Promise<boolean> {
  // In this order: another worker may count between the two, and the mark of the database only grows.
  const outside = await readOutside(backups, signal);
  const { mark, hasLists } = await readRestoreMark(db);
  const isBehind = mark === null ? outside !== null && hasLists : (outside ?? 0) > mark + 1;
  if (isBehind) {
    // A backup that was put into a server that runs on brings a row that looks compared.
    await forgetRestoreMarkCompared(db);
    return false;
  }
  const next = mark === null ? (outside ?? 0) + 1 : Math.max(outside ?? 0, mark + 1);
  if (mark === null) {
    // Before the first object: else a worker that is cut off after it leaves a database that looks put back.
    await beginRestoreMark(db, next - 1);
  }
  const body = new TextEncoder().encode(JSON.stringify({ v: 1, mark: next }));
  await putObject(backups, RESTORE_MARK_KEY, body, { contentType: 'application/json' });
  await writeRestoreMark(db, next);
  return true;
}

/** After the reconciliation: this database is the newest from now on. */
export async function acceptRestoredDatabase(db: Db, backups: Bucket): Promise<void> {
  await writeRestoreMark(db, (await readOutside(backups)) ?? 0);
}
