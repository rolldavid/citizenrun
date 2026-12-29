import { createPool } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { getTestDatabaseUrl } from '@citizenrun/db/testing';
import { drizzle } from 'drizzle-orm/node-postgres';

export type RecordedStatement = { query: string; params: unknown[] };

/** The API's kind of connection (no JIT), which keeps every statement for tests of number and plan. */
export type RecordedDb = {
  db: Db;
  /** The statements since the last `clear`, without those that open and close a transaction. */
  statements: () => readonly RecordedStatement[];
  clear: () => void;
  /** The plan of a statement, as it runs now; `analyze` runs it, and undoes what it wrote. */
  planOf: (statement: RecordedStatement, options?: { analyze: boolean }) => Promise<string>;
  close: () => Promise<void>;
};

const TRANSACTION = /^\s*(begin|commit|rollback|savepoint|release)\b/i;

export function recordedDb(): RecordedDb {
  let asked: RecordedStatement[] = [];
  const pool = createPool(getTestDatabaseUrl(), { max: 3, jit: false });
  const db = drizzle({
    client: pool,
    logger: {
      logQuery: (query, params) => {
        if (!TRANSACTION.test(query)) {
          asked.push({ query, params });
        }
      },
    },
  });
  return {
    db,
    statements: () => asked,
    clear: () => {
      asked = [];
    },
    planOf: async ({ query, params }, options = { analyze: false }) => {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const how = options.analyze ? 'analyze, buffers, timing off, summary off' : 'costs off';
        const { rows } = await client.query<Record<string, string>>(
          `explain (${how}) ${query}`,
          params,
        );
        return rows.map((row) => Object.values(row).join(' ')).join('\n');
      } finally {
        await client.query('rollback');
        client.release();
      }
    },
    close: () => pool.end(),
  };
}
