import type { Db } from '@citizenrun/db';
import { getTestDb } from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { startSearchWarmUp } from './warm-search.ts';

// D-1102: the search each API process runs once after its start.

let app: TestApp;

beforeEach(async () => {
  app = await createTestApp();
});

async function readyStatus(): Promise<number> {
  return (await app.request.get('/readyz', { client: null })).status;
}

/** The fields the read logged, without those every line has. */
function logged(): unknown[] {
  return app.logs
    .filter((line) => line.parsed['event'] === 'search.warm_up')
    .map((line) => ({
      outcome: line.parsed['outcome'],
      timed: typeof line.parsed['durationMs'] === 'number',
    }));
}

/** Runs `during` while no other connection can read offices. */
async function withOfficesLocked(during: () => Promise<void>): Promise<void> {
  await getTestDb().transaction(async (tx) => {
    await tx.execute(sql`lock table offices in access exclusive mode`);
    await during();
  });
}

describe('startSearchWarmUp', () => {
  it('reads once and logs its duration and outcome alone', async () => {
    const before = app.logs.length;
    await startSearchWarmUp({ db: app.deps.db, log: app.deps.logger }).done;
    expect(logged()).toEqual([{ outcome: 'done', timed: true }]);
    expect(app.logs).toHaveLength(before + 1);
    // Neither the word nor a hit is in the line.
    expect(app.logs.at(-1)?.raw).not.toContain('county');
    // The limit was the read's own.
    const [row] = await app.deps.db.execute<{ limit: string }>(
      sql`select current_setting('statement_timeout') as limit`,
      'objects',
    );
    expect(row?.limit).not.toBe('30s');
  });

  it('a read that passes its limit fails alone: the API is ready before, during and after', async () => {
    expect(await readyStatus()).toBe(200);
    await withOfficesLocked(async () => {
      const warmUp = startSearchWarmUp({ db: app.deps.db, log: app.deps.logger }, 1_500);
      expect(await readyStatus()).toBe(200);
      await warmUp.done;
    });
    expect(logged()).toEqual([{ outcome: 'failed', timed: true }]);
    expect(await readyStatus()).toBe(200);
  });

  it('a database that refuses the read does not reach the caller', async () => {
    const refusing = {
      transaction: () => Promise.reject(new Error('refused')),
    } as unknown as Db;
    await expect(
      startSearchWarmUp({ db: refusing, log: app.deps.logger }).done,
    ).resolves.toBeUndefined();
    expect(logged()).toEqual([{ outcome: 'failed', timed: true }]);
    expect(app.logs.at(-1)?.raw).not.toContain('refused');
    expect(await readyStatus()).toBe(200);
  });

  it('a stop ends a read that still runs', async () => {
    await withOfficesLocked(async () => {
      const warmUp = startSearchWarmUp({ db: app.deps.db, log: app.deps.logger });
      await expect
        .poll(async () => {
          const rows = await getTestDb().execute<{ n: number }>(
            sql`select count(*)::int as n from pg_locks
                where not granted and relation = 'offices'::regclass
                  and database = (select oid from pg_database where datname = current_database())`,
            'objects',
          );
          return rows[0]?.n;
        })
        .toBe(1);
      const from = performance.now();
      await warmUp.stop();
      expect(performance.now() - from).toBeLessThan(10_000);
    });
    expect(logged()).toEqual([{ outcome: 'stopped', timed: true }]);
  });
});
