import { dayPeriod, usageCounters } from '@citizenrun/db';
import { insertUsageCounter } from '@citizenrun/db/testing';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import { DEGRADED_ALERT_MINUTES, createDegradedReads } from './degraded-reads.ts';

// The minutes of a day in which a public read answered with an old or an empty list, and the alert.

const NOW = new Date('2027-03-05T12:00:00.000Z');
const MINUTE_MS = 60_000;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const at = (minutes: number): Date => new Date(NOW.getTime() + minutes * MINUTE_MS);
const replica = (enqueue = testApp.deps.queue.enqueue) =>
  createDegradedReads(testApp.deps, enqueue);
const alerts = () => queuedJobs(testApp.deps.db, 'ops.alert');

async function minutesOf(name: string, now = NOW): Promise<number | null> {
  const [row] = await testApp.deps.db
    .select({ count: usageCounters.count })
    .from(usageCounters)
    .where(and(eq(usageCounters.name, name), eq(usageCounters.period, dayPeriod(now))));
  return row?.count ?? null;
}

const minutesBefore = (count: number) =>
  insertUsageCounter(testApp.deps.db, {
    name: 'read.last_good.day',
    period: dayPeriod(NOW),
    count,
  });

describe('degraded reads', () => {
  it('count a minute once, each kind on its own, over every replica', async () => {
    const [first, second] = [replica(), replica()];
    for (const reads of [first, first, second]) {
      reads.note('last_good', NOW);
      reads.note('landing_failed', at(0.5));
      await reads.settled();
    }
    first.note('last_good', at(1));
    await first.settled();
    expect(await minutesOf('read.last_good.day')).toBe(3);
    expect(await minutesOf('explore.landing_failed.day')).toBe(2);
    expect(await alerts()).toEqual([]);
  });

  it('tell the owner once a day, at the minute that reaches the limit', async () => {
    await minutesBefore(DEGRADED_ALERT_MINUTES - 2);
    const reads = replica();
    reads.note('last_good', NOW);
    await reads.settled();
    expect(await alerts()).toEqual([]);
    for (const [who, minute] of [
      [reads, 1],
      [reads, 2],
      [replica(), 3],
    ] as const) {
      who.note('last_good', at(minute));
      await who.settled();
    }
    const raised = await alerts();
    expect(raised.map((job) => job.data)).toEqual([
      {
        kind: 'reads_degraded',
        values: {
          read: 'last_good',
          minutes: DEGRADED_ALERT_MINUTES,
          threshold: DEGRADED_ALERT_MINUTES,
        },
      },
    ]);
    expect(raised[0]?.singletonKey).toBe('reads_degraded:last_good');
  });

  it('keep a minute the busy database did not take, for the rest of its day', async () => {
    const reads = replica();
    const execute = vi.spyOn(testApp.deps.db, 'execute').mockRejectedValue(new Error('busy'));
    for (const minute of [0, 1, 2]) {
      reads.note('last_good', at(minute));
      await reads.settled();
    }
    execute.mockRestore();
    expect(await minutesOf('read.last_good.day')).toBeNull();
    reads.note('last_good', at(3));
    await reads.settled();
    expect(await minutesOf('read.last_good.day')).toBe(4);
    const tomorrow = at(24 * 60);
    reads.note('last_good', tomorrow);
    await reads.settled();
    expect(await minutesOf('read.last_good.day', tomorrow)).toBe(1);
  });

  it('ask a queue that refused again at the next minute', async () => {
    await minutesBefore(DEGRADED_ALERT_MINUTES);
    let asked = 0;
    const reads = replica(() => {
      asked += 1;
      return Promise.reject(new Error('queue down'));
    });
    for (const minute of [0, 1]) {
      reads.note('last_good', at(minute));
      await reads.settled();
    }
    expect(asked).toBe(2);
  });
});
