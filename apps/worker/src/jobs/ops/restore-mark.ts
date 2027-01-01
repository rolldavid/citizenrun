import type { Db, Enqueue } from '@citizenrun/db';
import type { Logger } from '@citizenrun/shared';
import { countRestoreMark } from '../../lib/restore-mark.ts';
import type { Bucket } from '../../lib/storage.ts';
import { errorClassOf } from '../types.ts';

/** One email in six hours while private chats stay closed after a restore. */
const PUT_BACK_THROTTLE_SECONDS = 6 * 60 * 60;
/** So long a beat waits for the store of objects. */
const STORE_TIMEOUT_MS = 8_000;

type Deps = { db: Db; storage: { backups: Bucket }; enqueue: Enqueue; log: Logger };

/**
 * With each beat and as the worker starts (D-1200): makes sure that the database did not come back from a
 * backup, which is what opens private chats after a start of the database. Never fails the beat: while the
 * store of objects does not answer, what was open stays open and what was closed stays closed.
 */
export async function keepRestoreMark({ db, storage, enqueue, log }: Deps): Promise<void> {
  try {
    const signal = AbortSignal.timeout(STORE_TIMEOUT_MS);
    if (await countRestoreMark(db, storage.backups, signal)) {
      return;
    }
    log.error('restore.database_put_back');
    await enqueue(
      'ops.alert',
      { kind: 'database_put_back', values: {} },
      { throttle: { seconds: PUT_BACK_THROTTLE_SECONDS, key: 'database_put_back' } },
    );
  } catch (error) {
    log.warn('restore.mark_failed', { errorClass: errorClassOf(error) });
  }
}
