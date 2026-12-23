import { getTestDatabaseUrl } from '@citizenrun/db/testing';
import { expect, it } from 'vitest';
import { testApiEnv } from '../testing/env.ts';
import { createApiPool } from './db.ts';

it("the API's connections compile no statement just in time", async () => {
  const pool = createApiPool(testApiEnv({ DATABASE_URL: getTestDatabaseUrl() }));
  try {
    const result = await pool.query("select current_setting('jit') as jit");
    expect(result.rows).toEqual([{ jit: 'off' }]);
  } finally {
    await pool.end();
  }
});
