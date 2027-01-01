import { isRestoreMarkStuck, restoreMarkMissedStart } from '@citizenrun/db';
import type { Db, Enqueue } from '@citizenrun/db';
import type { Logger } from '@citizenrun/shared';
import { countRestoreMark } from '../../lib/restore-mark.ts';
import type { Bucket } from '../../lib/storage.ts';
import { errorClassOf } from '../types.ts';

/** One email in six hours while it goes on. */
const THROTTLE_SECONDS = 6 * 60 * 60;
/** So long a beat waits for the store of objects. */
const STORE_TIMEOUT_MS = 8_000;

type Deps = { db: Db; storage: { backups: Bucket }; enqueue: Enqueue; log: Logger };

/**
 * With each beat and as the worker starts (D-1200): makes sure that the database did not come back from a
 * backup, which is what opens private chats after a start of the database. Never fails the beat: while the
 * store of objects does not answer, what was open stays open and what was closed stays closed, and after
 * 15 minutes an email says that a restored database would not be noticed. Where the worker itself was away
 * when the database started again, an email asks whether it was put back, and nothing closes.
 */
export async function keepRestoreMark({ db, storage, enqueue, log }: Deps): Promise<void> {
  const alert = (
    kind: 'database_put_back' | 'restore_mark_stuck' | 'worker_away_at_start',
    values: Record<string, string> = {},
  ) =>
    enqueue('ops.alert', { kind, values }, { throttle: { seconds: THROTTLE_SECONDS, key: kind } });
  try {
    const signal = AbortSignal.timeout(STORE_TIMEOUT_MS);
    const missed = await restoreMarkMissedStart(db);
    if (missed !== null) {
      // Before the count, after which no later beat would know of it.
      log.warn('restore.worker_was_away');
      await alert('worker_away_at_start', { lastCounted: missed.toISOString() });
    }
    if (await countRestoreMark(db, storage.backups, signal)) {
      return;
    }
    log.error('restore.database_put_back');
    await alert('database_put_back');
  } catch (error) {
    log.warn('restore.mark_failed', { errorClass: errorClassOf(error) });
    try {
      if (await isRestoreMarkStuck(db)) {
        await alert('restore_mark_stuck');
      }
    } catch {
      // The database does not answer either, which the beat itself says.
    }
  }
}
