import { dayPeriod, usageCounters } from '@citizenrun/db';
import { insertUsageCounter, insertUser } from '@citizenrun/db/testing';
import { and, eq, like } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { dailyReadsSettled, spendDailyReads } from '../../middleware/daily-reads.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import {
  VISITOR_ALERT_DAYS,
  VISITOR_ALERT_FLOOR,
  VISITOR_ALERT_MULTIPLE,
  VISITOR_TOTAL_FLUSH_UNITS,
  createVisitorTotals,
  visitorAlertLevel,
} from './visitor-reading.ts';
import type { VisitorReading, VisitorTotals } from './visitor-reading.ts';

// How much all visitors read in a day, and the owner's alert (D-1093).

const DAY_MS = 86_400_000;
const FLUSH = VISITOR_TOTAL_FLUSH_UNITS;
const FLOOR = VISITOR_ALERT_FLOOR.list;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

function periodBefore(days: number): string {
  return dayPeriod(new Date(testApp.deps.clock.now().getTime() - days * DAY_MS));
}

async function setTotal(count: number, daysBefore = 0): Promise<void> {
  await insertUsageCounter(testApp.deps.db, {
    name: 'visitor.list.day',
    period: periodBefore(daysBefore),
    count,
  });
}

async function totalOf(name: string, daysBefore = 0): Promise<number | null> {
  const [row] = await testApp.deps.db
    .select({ count: usageCounters.count })
    .from(usageCounters)
    .where(and(eq(usageCounters.name, name), eq(usageCounters.period, periodBefore(daysBefore))));
  return row?.count ?? null;
}

function replica(enqueue = testApp.deps.queue.enqueue) {
  return createVisitorTotals(testApp.deps, enqueue);
}

async function add(
  totals: VisitorTotals,
  reading: VisitorReading,
  units: number,
  now: Date,
): Promise<void> {
  totals.add(reading, units, now);
  await totals.settled();
}

const alerts = () => queuedJobs(testApp.deps.db, 'ops.alert');

describe('visitorAlertLevel', () => {
  it('is the floor until a usual day is a fifth of it, then five usual days', () => {
    expect(visitorAlertLevel('list', [])).toEqual({ usual: 0, threshold: FLOOR });
    expect(visitorAlertLevel('page', []).threshold).toBe(VISITOR_ALERT_FLOOR.page);
    const quiet = new Array<number>(VISITOR_ALERT_DAYS).fill(1_000);
    expect(visitorAlertLevel('list', quiet)).toEqual({ usual: 1_000, threshold: FLOOR });
    const busy = new Array<number>(VISITOR_ALERT_DAYS).fill(300_000);
    expect(visitorAlertLevel('list', busy)).toEqual({
      usual: 300_000,
      threshold: 300_000 * VISITOR_ALERT_MULTIPLE,
    });
  });

  it('one day of copying does not raise it, and a day without a row counts as nothing', () => {
    expect(visitorAlertLevel('list', [2_000_000, 1_000, 1_000, 1_000]).threshold).toBe(FLOOR);
    expect(visitorAlertLevel('list', [300_000, 300_000, 300_000]).usual).toBe(0);
  });
});

describe('the totals of a day', () => {
  it('a replica adds them in one go, and what is left of a day goes to that day', async () => {
    const totals = replica();
    const now = testApp.deps.clock.now();
    const yesterday = new Date(now.getTime() - DAY_MS);
    await add(totals, 'list', FLUSH - 1, yesterday);
    expect(await totalOf('visitor.list.day', 1)).toBeNull();
    await add(totals, 'list', FLUSH, now);
    expect(await totalOf('visitor.list.day', 1)).toBe(FLUSH - 1);
    expect(await totalOf('visitor.list.day')).toBe(FLUSH);
    expect(await alerts()).toHaveLength(0);
  });

  it('count what visitors read, by kind, and never what an account reads or a ZIP lookup', async () => {
    const { deps } = testApp;
    const user = await insertUser(deps.db);
    const now = deps.clock.now();
    const read = async (...args: Parameters<typeof spendDailyReads>): Promise<void> => {
      const result = await spendDailyReads(...args);
      if (result.ok) {
        result.finish(0);
      }
      await dailyReadsSettled(deps);
    };
    const visitor = { userId: null, addrHash: 'fixture-hash', networkHash: null };
    await read(deps, visitor, 'list', FLUSH, now);
    await read(deps, visitor, 'page', FLUSH, now);
    await read(deps, visitor, 'zip', FLUSH, now);
    await read(deps, { ...visitor, userId: user.id }, 'list', FLUSH, now);
    const rows = await deps.db
      .select({ name: usageCounters.name, count: usageCounters.count })
      .from(usageCounters)
      .where(like(usageCounters.name, 'visitor.%'))
      .orderBy(usageCounters.name);
    expect(rows.map((row) => [row.name, row.count])).toEqual([
      ['visitor.list.day', FLUSH],
      ['visitor.page.day', FLUSH],
    ]);
  });
});

describe('the alert', () => {
  it('is raised past the floor on a new site, once a day over every replica, with counts only', async () => {
    const now = testApp.deps.clock.now();
    await setTotal(FLOOR - FLUSH);
    await add(replica(), 'list', FLUSH, now);
    expect(await alerts()).toHaveLength(0);
    const first = replica();
    await add(first, 'list', FLUSH, now);
    await add(first, 'list', FLUSH, now);
    await add(replica(), 'list', FLUSH, now);
    const raised = await alerts();
    expect(raised).toHaveLength(1);
    expect(raised[0]?.data).toEqual({
      kind: 'visitor_reading_high',
      values: { reading: 'list', value: FLOOR + FLUSH, usual: 0, threshold: FLOOR },
    });
    expect(raised[0]?.singletonKey).toBe('visitor_reading_high');
  });

  it('the day is high from then on for the replica that counted it, and until midnight', async () => {
    const now = testApp.deps.clock.now();
    await setTotal(FLOOR);
    const totals = replica();
    expect(await totals.isHighDay(now)).toBe(false);
    await add(totals, 'list', FLUSH, now);
    expect(await totals.isHighDay(now)).toBe(true);
    expect(await totals.isHighDay(new Date(now.getTime() + DAY_MS))).toBe(false);
  });

  it('a day is measured by its own usual day', async () => {
    const now = testApp.deps.clock.now();
    const usual = 300_000;
    for (let day = 1; day <= VISITOR_ALERT_DAYS; day += 1) {
      await setTotal(usual, day);
    }
    await setTotal(usual * VISITOR_ALERT_MULTIPLE);
    const totals = replica();
    expect(await totals.isHighDay(now)).toBe(false);
    await add(totals, 'list', FLUSH, now);
    expect(await totals.isHighDay(now)).toBe(true);
    // Another replica finds it by looking.
    expect(await replica().isHighDay(now)).toBe(true);
  });

  it('follows the usual day as the site grows', async () => {
    const now = testApp.deps.clock.now();
    const usual = 300_000;
    for (let day = 1; day <= VISITOR_ALERT_DAYS; day += 1) {
      await setTotal(usual, day);
    }
    // Older days are not read.
    await setTotal(1, VISITOR_ALERT_DAYS + 1);
    await setTotal(usual * VISITOR_ALERT_MULTIPLE - FLUSH);
    const totals = replica();
    await add(totals, 'list', FLUSH, now);
    expect(await alerts()).toHaveLength(0);
    await add(totals, 'list', FLUSH, now);
    expect((await alerts()).map((job) => job.data)).toEqual([
      {
        kind: 'visitor_reading_high',
        values: {
          reading: 'list',
          value: usual * VISITOR_ALERT_MULTIPLE + FLUSH,
          usual,
          threshold: usual * VISITOR_ALERT_MULTIPLE,
        },
      },
    ]);
  });

  it('a queue that refuses never fails the read, counts once and is asked again', async () => {
    const now = testApp.deps.clock.now();
    await setTotal(FLOOR);
    let asked = 0;
    const totals = replica(() => {
      asked += 1;
      return Promise.reject(new Error('queue down'));
    });
    await add(totals, 'list', FLUSH, now);
    expect(await totalOf('visitor.list.day')).toBe(FLOOR + FLUSH);
    await add(totals, 'list', FLUSH, now);
    expect(asked).toBe(2);
    expect(await totalOf('visitor.list.day')).toBe(FLOOR + 2 * FLUSH);
  });
});
