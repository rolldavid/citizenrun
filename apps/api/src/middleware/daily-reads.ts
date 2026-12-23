import type { Context, MiddlewareHandler } from 'hono';
import { ApiError } from '@citizenrun/shared';
import { DAILY_READ_LIMITS, dailyReadsOf } from '../config/rate-limits.ts';
import type { DailyReadKind } from '../config/rate-limits.ts';
import type { Deps } from '../deps.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';
import {
  addrKey,
  countWindow,
  readWindow,
  retryAfterSeconds,
  userKey,
  windowStart,
} from './rate-limit-store.ts';
import type { RouteMetaIndex } from './route-meta.ts';

// The daily limits on reading the civic data (D-1088), for each address without an account and for
// each account. The day's count is in `rate_limits`, so every replica and a restarted one share it.
// A replica adds to it a hundred units at a time and counts between in memory: no read writes to
// the database (D-240), and most people never cause a write. Only how much was read is kept, never
// what was read.

/** The units a replica counts in memory before it adds them to the shared count. */
export const DAILY_FLUSH_UNITS = 100;
/** The most subjects one replica counts at once; past it the one unused longest is let go. */
export const DAILY_METER_MAX_KEYS = 100_000;

const WINDOW = '1d';
const NO_ADDRESS = 'none';

type Entry = { windowStart: number; shared: number; pending: number };

/** Who is reading: the account, or the hash of the address when there is none. */
export type Reader = { userId: string | null; addrHash: string | null };
type SpendResult = { ok: true } | { ok: false; retryAfterSeconds: number };

type DailyMeter = {
  spend(reader: Reader, kind: DailyReadKind, units: number, now: Date): Promise<SpendResult>;
};

/** One replica's meter over the shared counts. */
export function createDailyMeter(
  db: Deps['db'],
  maxKeys: number = DAILY_METER_MAX_KEYS,
): DailyMeter {
  // In the order of use, the one unused longest first.
  const entries = new Map<string, Entry>();

  async function entryOf(key: string, now: Date): Promise<Entry> {
    const start = windowStart(WINDOW, now).getTime();
    const known = entries.get(key);
    if (known?.windowStart === start) {
      entries.delete(key);
      entries.set(key, known);
      return known;
    }
    const shared = await readWindow(db, key, WINDOW, now);
    // Another request of the same reader may have made the entry meanwhile.
    const made = entries.get(key);
    if (made?.windowStart === start) {
      return made;
    }
    const entry: Entry = { windowStart: start, shared, pending: 0 };
    entries.delete(key);
    if (entries.size >= maxKeys) {
      const [oldest] = entries.keys();
      if (oldest !== undefined) {
        entries.delete(oldest); // loses less than DAILY_FLUSH_UNITS of its count
      }
    }
    entries.set(key, entry);
    return entry;
  }

  async function flush(key: string, entry: Entry, now: Date): Promise<void> {
    const units = entry.pending;
    entry.pending = 0;
    entry.shared += units;
    try {
      const total = await countWindow(db, key, WINDOW, now, units);
      entry.shared = Math.max(entry.shared, total);
    } catch (error) {
      entry.shared -= units;
      entry.pending += units;
      throw error;
    }
  }

  return {
    async spend(reader, kind, units, now) {
      const limits = DAILY_READ_LIMITS[kind];
      const key =
        reader.userId === null
          ? addrKey(reader.addrHash ?? NO_ADDRESS, limits.action, WINDOW)
          : userKey(reader.userId, limits.action, WINDOW);
      const limit = reader.userId === null ? limits.visitor : limits.user;
      const entry = await entryOf(key, now);
      if (entry.shared + entry.pending >= limit) {
        return { ok: false, retryAfterSeconds: retryAfterSeconds(WINDOW, now) };
      }
      entry.pending += units;
      if (entry.pending >= DAILY_FLUSH_UNITS) {
        await flush(key, entry, now);
      }
      return { ok: true };
    },
  };
}

// One meter per dependencies object (each app, each replica), made on first use.
const meterByDeps = new WeakMap<Deps, DailyMeter>();

/**
 * Counts `units` of a day's reading for the account, or for the address when there is none, and
 * says whether the day's limit was already reached. A refused read counts nothing.
 */
export function spendDailyReads(
  deps: Deps,
  reader: Reader,
  kind: DailyReadKind,
  units: number,
  now: Date,
): Promise<SpendResult> {
  let meter = meterByDeps.get(deps);
  if (meter === undefined) {
    meter = createDailyMeter(deps.db);
    meterByDeps.set(deps, meter);
  }
  return meter.spend(reader, kind, units, now);
}

/** Tells the daily limit how much this answer holds: the rows of a list, or the weight of a page. */
export function countReadUnits(c: Context<RouterEnv>, units: number): void {
  c.set('readUnits', units);
}

/**
 * The daily limit of the `/v1` reads whose policy has one: one unit when the request arrives, and
 * the rest of what `countReadUnits` reported once it is answered. Past the limit the answer is 429
 * `daily_limit_reached`, with the seconds to the next UTC day in `Retry-After`.
 */
export function dailyReads(deps: Deps, index: RouteMetaIndex): MiddlewareHandler<RouterEnv> {
  return async (c, next) => {
    const kind = dailyReadsOf(index.match(c)?.rateLimit ?? null);
    if (kind === null) {
      await next();
      return;
    }
    const reader: Reader = {
      userId: c.get('viewer')?.userId ?? null,
      addrHash: c.get('addrHash'),
    };
    const now = deps.clock.now();
    const result = await spendDailyReads(deps, reader, kind, 1, now);
    if (!result.ok) {
      throw new ApiError('daily_limit_reached', { retryAfterSeconds: result.retryAfterSeconds });
    }
    await next();
    const rest = c.get('readUnits') - 1;
    if (rest > 0) {
      try {
        await spendDailyReads(deps, reader, kind, rest, now);
      } catch {
        // The answer is made. The meter keeps units it could not store and stores them next time.
      }
    }
  };
}
