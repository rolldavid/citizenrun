import { getTestDatabaseUrl } from '@citizenrun/db/testing';
import { expect, it } from 'vitest';
import { testApiEnv } from '../testing/env.ts';
import { createApiPool } from './db.ts';
import { isDatabaseBusy, sqlStateOf } from './sql-state.ts';

it('a statement waits a few seconds for a lock, and the answer is then that the database is busy', async () => {
  const pool = createApiPool(testApiEnv({ DATABASE_URL: getTestDatabaseUrl() }));
  const [holder, waiter] = [await pool.connect(), await pool.connect()];
  try {
    const lock = 'select pg_advisory_xact_lock(4242)';
    await holder.query('begin');
    await holder.query(lock);
    const error: unknown = await waiter.query(lock).then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(sqlStateOf(error)).toBe('55P03');
    expect(isDatabaseBusy(error)).toBe(true);
  } finally {
    await holder.query('rollback');
    holder.release();
    waiter.release();
    await pool.end();
  }
});

it("the API's connections compile no statement just in time", async () => {
  const pool = createApiPool(testApiEnv({ DATABASE_URL: getTestDatabaseUrl() }));
  try {
    const result = await pool.query("select current_setting('jit') as jit");
    expect(result.rows).toEqual([{ jit: 'off' }]);
  } finally {
    await pool.end();
  }
});
