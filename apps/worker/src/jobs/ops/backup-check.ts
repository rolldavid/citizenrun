import { KEY_LOG_PREFIX } from '../../lib/key-log-store.ts';
import { listAllObjects } from '../../lib/storage.ts';
import type { Bucket } from '../../lib/storage.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';

/** Where the backup service writes its dumps in the `backups` bucket. */
export const DUMP_PREFIX = 'pg/'; // OPS-backup-job
/** And those of the key log's own database. */
export const KEY_LOG_DUMP_PREFIX = 'pg-keylog/';
/** A newest dump older than this alerts; exactly this old does not. */
export const DUMP_MAX_AGE_HOURS = 36; // D-028

// One dump_stale email a day.
const DUMP_STALE_THROTTLE_SECONDS = 86_400;
const MS_PER_HOUR = 3_600_000;

// The first page of the key log's journal: there from the first change that was logged on, and deleted
// only once the dumps hold it.
const FIRST_PAGE = `${KEY_LOG_PREFIX}epoch-999999999998`;

async function newestUnder(backups: Bucket, prefix: string): Promise<number | null> {
  let newest: number | null = null;
  for await (const object of listAllObjects(backups, prefix)) {
    newest = Math.max(newest ?? 0, object.lastModified.getTime());
  }
  return newest;
}

/**
 * J-backup.check: finds the newest object under DUMP_PREFIX and raises `dump_stale` when there is
 * none or it is more than 36 hours old at the job clock's time (D-028, D-145). For the key log's dumps
 * it raises `key_log_dump_stale`; without one the age is that of the log. A listing error is thrown, so
 * pg-boss retries it.
 */
export const backupCheckJob: JobDefinition<'backup.check'> = {
  name: 'backup.check',
  queue: QUEUE_OPTIONS['backup.check'].queue,
  work: QUEUE_OPTIONS['backup.check'].work,
  async handle(_payload, ctx) {
    const { backups } = ctx.storage;
    const ageOf = (at: number | null) => {
      const ms = at === null ? null : ctx.now().getTime() - at;
      return {
        hours: ms === null ? null : Math.floor(ms / MS_PER_HOUR),
        isOld: ms !== null && ms > DUMP_MAX_AGE_HOURS * MS_PER_HOUR,
      };
    };
    const alert = (kind: 'dump_stale' | 'key_log_dump_stale', hoursSinceNewest: number | null) =>
      ctx.enqueue(
        'ops.alert',
        { kind, values: { hoursSinceNewest } },
        { throttle: { seconds: DUMP_STALE_THROTTLE_SECONDS, key: kind } },
      );

    const { hours: ageHours, isOld } = ageOf(await newestUnder(backups, DUMP_PREFIX));
    const alerted = ageHours === null || isOld;
    if (alerted) {
      await alert('dump_stale', ageHours);
    }
    const keyLog = ageOf(
      (await newestUnder(backups, KEY_LOG_DUMP_PREFIX)) ?? (await newestUnder(backups, FIRST_PAGE)),
    );
    if (keyLog.isOld) {
      await alert('key_log_dump_stale', keyLog.hours);
    }
    ctx.log.info('backup.check.done', { ageHours, alerted, keyLogAgeHours: keyLog.hours });
  },
};
