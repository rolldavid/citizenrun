import { addUsage, dayPeriod } from '@citizenrun/db';
import type { UsageCounterName } from '@citizenrun/db';
import type { Logger } from '@citizenrun/shared';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';

// The owner's alert for public reads that keep failing without an error status: a list answered from
// its last good copy (`read.last_good`) and a part of the landing page that could not be read
// (`explore.landing_failed`). One of them is normal while a large load runs; many in a day mean that
// visitors see old or empty lists. What is counted is the minutes that had one, in `usage_counters`,
// so a busy site and a quiet one are measured alike and a replica writes at most once a minute.

export type DegradedRead = 'last_good' | 'landing_failed';

/** The minutes in a UTC day, those of every replica added up, at which the owner is told. */
export const DEGRADED_ALERT_MINUTES = 15;

const ALERT_THROTTLE_SECONDS = 86_400; // one alert a kind in a UTC day
const MINUTE_MS = 60_000;
const COUNTERS: Readonly<Record<DegradedRead, UsageCounterName>> = {
  last_good: 'read.last_good.day',
  landing_failed: 'explore.landing_failed.day',
};

type Count = { period: string; minute: number; unstored: number; writing: boolean };

export type DegradedReads = {
  /** Counts the minute of `now`. Never throws and waits for nothing. */
  note(read: DegradedRead, now: Date): void;
  /** Resolves when every write started so far has settled. */
  settled(): Promise<void>;
};

type ReadsDeps = Pick<Deps, 'db'> & { logger: Pick<Logger, 'warn'> };

/**
 * One replica's count. The database is busy when this is called, so a minute that could not be stored
 * is kept and added with the next one of its day, and only one write a kind is under way at a time.
 */
export function createDegradedReads(
  deps: ReadsDeps,
  enqueue: Deps['queue']['enqueue'],
): DegradedReads {
  const counts = new Map<DegradedRead, Count>();
  const alerted = new Map<DegradedRead, string>();
  const writes = new Set<Promise<void>>();

  async function store(read: DegradedRead, count: Count): Promise<void> {
    const { period, unstored } = count;
    count.unstored = 0;
    let minutes: number;
    try {
      minutes = await addUsage(deps.db, COUNTERS[read], period, unstored);
    } catch {
      count.unstored += unstored;
      deps.logger.warn('degraded_reads.count_failed', { read });
      return;
    }
    if (minutes < DEGRADED_ALERT_MINUTES || alerted.get(read) === period) {
      return;
    }
    try {
      await enqueue(
        'ops.alert',
        { kind: 'reads_degraded', values: { read, minutes, threshold: DEGRADED_ALERT_MINUTES } },
        { throttle: { seconds: ALERT_THROTTLE_SECONDS, key: `reads_degraded:${read}` } },
      );
      alerted.set(read, period);
    } catch {
      // Asked again at the next minute counted.
      deps.logger.warn('degraded_reads.alert_failed', { read });
    }
  }

  return {
    async settled() {
      await Promise.all(writes);
    },
    note(read, now) {
      const period = dayPeriod(now);
      const minute = Math.floor(now.getTime() / MINUTE_MS);
      let count = counts.get(read);
      if (count?.minute === minute) {
        return;
      }
      if (count?.period !== period) {
        count = { period, minute, unstored: 0, writing: false };
        counts.set(read, count);
      }
      count.minute = minute;
      count.unstored += 1;
      if (count.writing) {
        return;
      }
      const current = count;
      current.writing = true;
      const written = store(read, current).finally(() => {
        current.writing = false;
        writes.delete(written);
      });
      writes.add(written);
    },
  };
}

const readsByDeps = new WeakMap<Deps, DegradedReads>();

/** The count of this replica, made on first use. */
export function degradedReadsOf(deps: Deps): DegradedReads {
  let reads = readsByDeps.get(deps);
  if (reads === undefined) {
    reads = createDegradedReads(deps, enqueueOf(deps));
    readsByDeps.set(deps, reads);
  }
  return reads;
}
