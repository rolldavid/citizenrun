import { addUsage, dayPeriod } from '@citizenrun/db';
import type { Db, UsageCounterName } from '@citizenrun/db';
import type { Logger } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';

// How much all visitors without an account read in a day, and the owner's alert when that is far
// above normal (D-1093): the limits for one address do not see a copy made from many. Only the
// day's two totals are kept, in `usage_counters`: nothing about who read. For the rest of such a day
// the allowance of each visitor is smaller (D-1096).

/** What the totals count: rows of lists and search, or units of opened pages. */
export type VisitorReading = 'list' | 'page';

/** The units a replica counts in memory before it adds them to the day's total. */
export const VISITOR_TOTAL_FLUSH_UNITS = 1_000;
/** No alert below this, however quiet the days before were: about 500 people's reading, or a quarter of all offices. */
export const VISITOR_ALERT_FLOOR: Readonly<Record<VisitorReading, number>> = {
  list: 100_000,
  page: 75_000,
};
/** Above the floor, how many usual days make an alert. */
export const VISITOR_ALERT_MULTIPLE = 5;
/** The days before today that say what is usual. */
export const VISITOR_ALERT_DAYS = 7;

/** How long a replica goes by its last look at the totals before it looks again. */
export const HIGH_DAY_CHECK_MS = 30_000;

const ALERT_THROTTLE_SECONDS = 86_400; // one alert in a UTC day, whichever total is past its own
const ALERT_KEY = 'visitor_reading_high';
const COUNTERS: Readonly<Record<VisitorReading, UsageCounterName>> = {
  list: 'visitor.list.day',
  page: 'visitor.page.day',
};

/**
 * A usual day and the total past which the owner is told. Usual is the median of the days before,
 * a day with no row counting as nothing read, so one day of copying does not become the new normal.
 */
export function visitorAlertLevel(
  reading: VisitorReading,
  daysBefore: readonly number[],
): { usual: number; threshold: number } {
  const days = [...daysBefore.slice(0, VISITOR_ALERT_DAYS)];
  while (days.length < VISITOR_ALERT_DAYS) {
    days.push(0);
  }
  days.sort((a, b) => a - b);
  const usual = days[Math.floor(VISITOR_ALERT_DAYS / 2)] ?? 0;
  return {
    usual,
    threshold: Math.max(VISITOR_ALERT_FLOOR[reading], usual * VISITOR_ALERT_MULTIPLE),
  };
}

async function totalsBefore(db: Db, name: UsageCounterName, period: string): Promise<number[]> {
  // index: usage_counters_pkey
  const rows = await db.execute<{ count: string | number }>(
    sql`select count from usage_counters
        where name = ${name} and period < ${period}::date
          and period >= ${period}::date - ${VISITOR_ALERT_DAYS}::int`,
    'objects',
  );
  return rows.map((row) => Number(row.count));
}

// Whether either total of the day is past its level, from one look at the days that decide it.
async function readIsHigh(db: Db, period: string): Promise<boolean> {
  // index: usage_counters_pkey
  const rows = await db.execute<{ name: string; is_today: boolean; count: string | number }>(
    sql`select name, period = ${period}::date as is_today, count from usage_counters
        where name in (${COUNTERS.list}, ${COUNTERS.page}) and period <= ${period}::date
          and period >= ${period}::date - ${VISITOR_ALERT_DAYS}::int`,
    'objects',
  );
  return (['list', 'page'] as const).some((reading) => {
    const own = rows.filter((row) => row.name === COUNTERS[reading]);
    const total = Number(own.find((row) => row.is_today)?.count ?? 0);
    const before = own.filter((row) => !row.is_today).map((row) => Number(row.count));
    return total > visitorAlertLevel(reading, before).threshold;
  });
}

type Pending = { period: string; units: number };

export type VisitorTotals = {
  add(reading: VisitorReading, units: number, now: Date): void;
  /**
   * Whether a total of this UTC day is past its level. Once true it stays so until midnight; before
   * that a replica looks at most every HIGH_DAY_CHECK_MS. A look that fails answers false.
   */
  isHighDay(now: Date): Promise<boolean>;
  /** Resolves when every write started so far has settled. */
  settled(): Promise<void>;
};

type TotalsDeps = Pick<Deps, 'db' | 'queue'> & { logger: Pick<Logger, 'warn'> };

/**
 * One replica's share of the totals. `add` never throws and waits for nothing: a total that could not
 * be stored is kept for the next time, and a read is never refused for it.
 */
export function createVisitorTotals(
  deps: TotalsDeps,
  enqueue: Deps['queue']['enqueue'],
): VisitorTotals {
  const pending = new Map<VisitorReading, Pending>();
  const writes = new Set<Promise<void>>();
  let alertedPeriod: string | null = null;
  let highPeriod: string | null = null; // the last day known to be past its level
  let look: { period: string; at: number; done: Promise<void> } | null = null;

  function markHigh(period: string): void {
    if (highPeriod === null || period > highPeriod) {
      highPeriod = period;
    }
  }

  async function lookAt(period: string): Promise<void> {
    try {
      if (await readIsHigh(deps.db, period)) {
        markHigh(period);
      }
    } catch {
      deps.logger.warn('visitor_reading.look_failed', {});
    }
  }

  // Tells the owner once the day's total is past its level; tried again at the next total if it fails.
  async function checkLevel(reading: VisitorReading, period: string, total: number): Promise<void> {
    if (total <= VISITOR_ALERT_FLOOR[reading] || alertedPeriod === period) {
      return;
    }
    const level = visitorAlertLevel(
      reading,
      await totalsBefore(deps.db, COUNTERS[reading], period),
    );
    if (total <= level.threshold) {
      return;
    }
    markHigh(period);
    await enqueue(
      'ops.alert',
      { kind: 'visitor_reading_high', values: { reading, value: total, ...level } },
      { throttle: { seconds: ALERT_THROTTLE_SECONDS, key: ALERT_KEY } },
    );
    alertedPeriod = period;
  }

  async function flush(reading: VisitorReading, counted: Pending): Promise<void> {
    const { units, period } = counted;
    counted.units = 0;
    let total: number;
    try {
      total = await addUsage(deps.db, COUNTERS[reading], period, units);
    } catch {
      counted.units += units;
      deps.logger.warn('visitor_reading.count_failed', { reading });
      return;
    }
    try {
      await checkLevel(reading, period, total);
    } catch {
      deps.logger.warn('visitor_reading.alert_failed', { reading });
    }
  }

  function startFlush(reading: VisitorReading, counted: Pending): void {
    const written = flush(reading, counted).finally(() => writes.delete(written));
    writes.add(written);
  }

  return {
    async settled() {
      await Promise.all(writes);
    },
    async isHighDay(now) {
      const period = dayPeriod(now);
      if (highPeriod === period) {
        return true;
      }
      if (look?.period !== period || now.getTime() - look.at >= HIGH_DAY_CHECK_MS) {
        look = { period, at: now.getTime(), done: lookAt(period) };
      }
      await look.done;
      return highPeriod === period;
    },
    add(reading, units, now) {
      const period = dayPeriod(now);
      let counted = pending.get(reading);
      if (counted?.period !== period) {
        // The rest of a day that has ended belongs to that day.
        const ended = counted;
        counted = { period, units: 0 };
        pending.set(reading, counted);
        if (ended !== undefined && ended.units > 0) {
          startFlush(reading, ended);
        }
      }
      counted.units += units;
      if (counted.units >= VISITOR_TOTAL_FLUSH_UNITS) {
        startFlush(reading, counted);
      }
    },
  };
}

const totalsByDeps = new WeakMap<Deps, VisitorTotals>();

/** The totals of this replica, made on first use. */
export function visitorTotalsOf(deps: Deps): VisitorTotals {
  let totals = totalsByDeps.get(deps);
  if (totals === undefined) {
    totals = createVisitorTotals(deps, enqueueOf(deps));
    totalsByDeps.set(deps, totals);
  }
  return totals;
}
