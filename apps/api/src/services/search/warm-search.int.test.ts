import { getTestDb } from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { WARM_UP_APPLICATION } from '../../lib/warm-read.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { startSearchWarmUp, WARM_SEARCHES } from './warm-search.ts';

// D-1102: the searches each API process runs once after its start.

let app: TestApp;

beforeEach(async () => {
  app = await createTestApp();
});

async function readyStatus(): Promise<number> {
  return (await app.request.get('/readyz', { client: null })).status;
}

/** The lines the read logged, without the fields every line has. */
function logged(): unknown[] {
  return app.logs
    .filter((line) => line.parsed['event'] === 'search.warm_up')
    .map((line) => ({
      outcome: line.parsed['outcome'],
      timed: typeof line.parsed['durationMs'] === 'number',
      searches: line.parsed['searches'],
    }));
}

/** The read's connections to this test's database; `waiting` counts those held up by a lock alone. */
async function connections(waiting = false): Promise<number> {
  const rows = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from pg_stat_activity
        where datname = current_database() and application_name = ${WARM_UP_APPLICATION}
          and (not ${waiting}::boolean or wait_event_type = 'Lock')`,
    'objects',
  );
  return rows[0]?.n ?? 0;
}

/** The backend of the read's search that waits for a lock, null when none does. */
async function waitingBackend(): Promise<number | null> {
  const rows = await getTestDb().execute<{ pid: number }>(
    sql`select pid from pg_stat_activity
        where datname = current_database() and application_name = ${WARM_UP_APPLICATION}
          and wait_event_type = 'Lock'`,
    'objects',
  );
  return rows[0]?.pid ?? null;
}

/** Runs `during` while no other connection can read the table. */
async function withLocked(table: 'offices' | 'people', during: () => Promise<void>): Promise<void> {
  await getTestDb().transaction(async (tx) => {
    await tx.execute(sql`lock table ${sql.identifier(table)} in access exclusive mode`);
    await during();
  });
}

describe('startSearchWarmUp', () => {
  it('runs each search once and logs one line, with no word in it', async () => {
    const before = app.logs.length;
    await startSearchWarmUp(app.deps).done;
    expect(logged()).toEqual([{ outcome: 'done', timed: true, searches: 8 }]);
    expect(app.logs).toHaveLength(before + 1);
    for (const word of WARM_SEARCHES) {
      expect(app.logs.at(-1)?.raw).not.toContain(word);
    }
    // Its connection is closed.
    await expect.poll(() => connections()).toBe(0);
  });

  it.each(['offices', 'people'] as const)(
    'reads %s, as a visitor’s search does; past its limit it fails alone and the API stays ready',
    async (table) => {
      expect(await readyStatus()).toBe(200);
      await withLocked(table, async () => {
        const warmUp = startSearchWarmUp(app.deps, { eachMs: 1_500, allMs: 60_000 });
        await expect.poll(() => connections(true)).toBe(1);
        // One connection, whatever the branches of a search.
        expect(await connections()).toBe(1);
        expect(await readyStatus()).toBe(200);
        await warmUp.done;
      });
      expect(logged()).toEqual([{ outcome: 'failed', timed: true, searches: 0 }]);
      expect(await readyStatus()).toBe(200);
      await expect.poll(() => connections()).toBe(0);
    },
  );

  it('runs the searches after one that fails', async () => {
    // The first search waits for a lock until its limit; the lock is gone before the others run.
    let warmUp: ReturnType<typeof startSearchWarmUp> | undefined;
    await withLocked('offices', async () => {
      warmUp = startSearchWarmUp(app.deps, { eachMs: 5_000, allMs: 60_000 });
      await expect.poll(() => waitingBackend()).not.toBeNull();
      const backend = await waitingBackend();
      // The next search has a connection of its own.
      await expect
        .poll(async () => [null, backend].includes(await waitingBackend()), { timeout: 15_000 })
        .toBe(false);
    });
    await warmUp?.done;
    expect(logged()).toEqual([{ outcome: 'failed', timed: true, searches: 7 }]);
    await expect.poll(() => connections()).toBe(0);
  });

  it('all searches together have a limit too', async () => {
    await withLocked('offices', async () => {
      const from = performance.now();
      await startSearchWarmUp(app.deps, { eachMs: 60_000, allMs: 1_000 }).done;
      expect(performance.now() - from).toBeLessThan(20_000);
      // What ran when the limit passed is cancelled, not left behind.
      await expect.poll(() => connections()).toBe(0);
    });
    expect(logged()).toEqual([{ outcome: 'failed', timed: true, searches: 0 }]);
  });

  it('a database that cannot be reached does not reach the caller', async () => {
    const url = new URL(app.deps.env.DATABASE_URL);
    url.port = '1';
    const env = { ...app.deps.env, DATABASE_URL: url.href };
    await expect(startSearchWarmUp({ ...app.deps, env }).done).resolves.toBeUndefined();
    expect(logged()).toEqual([{ outcome: 'failed', timed: true, searches: 0 }]);
    expect(await readyStatus()).toBe(200);
  });

  it('a connection lost during a search is a failure and nothing more', async () => {
    await withLocked('offices', async () => {
      const warmUp = startSearchWarmUp(app.deps);
      await expect.poll(() => connections(true)).toBe(1);
      await getTestDb().execute(
        sql`select pg_terminate_backend(pid) from pg_stat_activity
            where datname = current_database() and application_name = ${WARM_UP_APPLICATION}`,
      );
      await warmUp.done;
    });
    expect(logged()).toEqual([{ outcome: 'failed', timed: true, searches: 0 }]);
    expect(await readyStatus()).toBe(200);
  });

  it('a stop ends a read that still runs', async () => {
    await withLocked('offices', async () => {
      const warmUp = startSearchWarmUp(app.deps);
      await expect.poll(() => connections(true)).toBe(1);
      const from = performance.now();
      await warmUp.stop();
      expect(performance.now() - from).toBeLessThan(10_000);
      await expect.poll(() => connections()).toBe(0);
    });
    expect(logged()).toEqual([{ outcome: 'stopped', timed: true, searches: 0 }]);
  });
});
