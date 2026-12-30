import { createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  DatabaseUnavailableError,
  createDb,
  createPool,
  shareOfDb,
  waitForDatabase,
} from './client.ts';
import { getTestDatabaseUrl, getTestDb } from './testing/index.ts';
import { HARNESS_STATEMENT_TIMEOUT_MS } from './testing/settings.ts';

const UNREACHABLE_URL = 'postgres://citizenrun:citizenrun@localhost:1/x';

describe('client', () => {
  it('waits for the database and then answers', async () => {
    const pool = createPool(getTestDatabaseUrl(), {
      max: 1,
      statementTimeoutMs: HARNESS_STATEMENT_TIMEOUT_MS,
    });
    try {
      await expect(waitForDatabase(pool, { timeoutMs: 5_000 })).resolves.toBeUndefined();
      const result = await pool.query<{ one: number }>('select 1 as one');
      expect(result.rows).toEqual([{ one: 1 }]);
    } finally {
      await pool.end();
    }
  });

  it('a share of a database leaves connections for everybody else, and gives back what it took', async () => {
    const pool = createPool(getTestDatabaseUrl(), { max: 4 });
    const db = createDb(pool);
    const share = shareOfDb(db, 2);
    try {
      let most = 0;
      const asked = Array.from({ length: 10 }, (_, n) =>
        n % 2 === 0
          ? share.execute(sql`select pg_sleep(0.05)`)
          : share.transaction((tx) => tx.execute(sql`select pg_sleep(0.05)`)),
      );
      const watch = setInterval(() => {
        most = Math.max(most, pool.totalCount - pool.idleCount);
      }, 5);
      await Promise.all(asked);
      clearInterval(watch);
      expect(most).toBe(2);
      // What fails gives its connection back as well.
      for (let n = 0; n < 3; n += 1) {
        await expect(share.execute(sql`select 1 / 0`)).rejects.toThrow();
        await expect(share.transaction((tx) => tx.execute(sql`select 1 / 0`))).rejects.toThrow();
      }
      await share.execute(sql`select 1`);
      expect(pool.idleCount).toBe(pool.totalCount);
    } finally {
      await pool.end();
    }
  });

  it('gives up after its window', async () => {
    const pool = createPool(UNREACHABLE_URL, { max: 1 });
    const startedAt = Date.now();
    try {
      await expect(waitForDatabase(pool, { timeoutMs: 1_500, intervalMs: 250 })).rejects.toThrow(
        DatabaseUnavailableError,
      );
      expect(Date.now() - startedAt).toBeLessThan(5_000);
    } finally {
      await pool.end();
    }
  });

  it('gives up after its window when the server accepts and never answers', async () => {
    // A listener that takes the connection and stays silent: no startup reply, no error.
    const sockets = new Set<Socket>();
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => undefined);
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address() as AddressInfo;
    const pool = createPool(`postgres://citizenrun:citizenrun@127.0.0.1:${String(port)}/x`, {
      max: 1,
    });
    const startedAt = Date.now();
    try {
      await expect(waitForDatabase(pool, { timeoutMs: 1_500, intervalMs: 250 })).rejects.toThrow(
        DatabaseUnavailableError,
      );
      expect(Date.now() - startedAt).toBeLessThan(3_000);
    } finally {
      // Closing the silent sockets fails the abandoned attempt, so the pool can end.
      for (const socket of sockets) {
        socket.destroy();
      }
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
      await pool.end();
    }
  });

  it('jit false turns just-in-time compilation off beside the statement timeout', async () => {
    const settingsOf = async (options: Parameters<typeof createPool>[1]): Promise<unknown> => {
      const pool = createPool(getTestDatabaseUrl(), { max: 1, ...options });
      try {
        const result = await pool.query(
          `select current_setting('jit') as jit, current_setting('statement_timeout') as timeout,
                  current_setting('lock_timeout') as lock`,
        );
        return result.rows[0];
      } finally {
        await pool.end();
      }
    };
    expect(
      await settingsOf({ jit: false, statementTimeoutMs: 12_000, lockTimeoutMs: 3000 }),
    ).toEqual({ jit: 'off', timeout: '12s', lock: '3s' });
    expect(await settingsOf({})).toMatchObject({ lock: '0' });
    expect(await settingsOf({ jit: false })).toMatchObject({ jit: 'off' });
    expect(await settingsOf({})).toMatchObject({ jit: 'on' });
  });

  it('connectionCheckMs ends the running query of a client that is gone', async () => {
    const pool = createPool(getTestDatabaseUrl(), { max: 1, connectionCheckMs: 200 });
    const running = async (pid: number): Promise<boolean> => {
      const [row] = await getTestDb().execute<{ n: number }>(
        sql`select count(*)::int as n from pg_stat_activity where pid = ${pid}`,
        'objects',
      );
      return (row?.n ?? 0) > 0;
    };
    try {
      const client = await pool.connect();
      const backend = await client.query<{ pid: number; every: string }>(
        `select pg_backend_pid() as pid, current_setting('client_connection_check_interval') as every`,
      );
      const { pid, every } = backend.rows[0] ?? { pid: 0, every: '' };
      expect(every).toBe('200ms');
      // A query that never touches the socket until it is done, as a stopped load leaves behind.
      const query = client.query('select count(*) from generate_series(1, 20000000000)').then(
        () => 'answered',
        () => 'failed',
      );
      await expect.poll(() => running(pid)).toBe(true);
      const { stream } = (client as unknown as { connection: { stream: Socket } }).connection;
      client.on('error', () => undefined);
      stream.destroy();
      expect(await query).toBe('failed');
      await expect.poll(() => running(pid), { timeout: 10_000 }).toBe(false);
      client.release(true);
    } finally {
      await pool.end();
    }
  });

  it('keeps an idle client for five minutes', async () => {
    const pool = createPool(getTestDatabaseUrl(), { max: 1 });
    try {
      expect(pool.options.idleTimeoutMillis).toBe(300_000);
      const pidOf = async (): Promise<number | undefined> =>
        (await pool.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]?.pid;
      const first = await pidOf();
      expect(first).toBeTypeOf('number');
      expect(pool.idleCount).toBe(1);
      expect(await pidOf()).toBe(first);
    } finally {
      await pool.end();
    }
  });

  it("an idle client's error does not crash the pool", async () => {
    let reportError: (error: Error) => void = () => undefined;
    const reported = new Promise<Error>((resolve) => {
      reportError = resolve;
    });
    const pool = createPool(getTestDatabaseUrl(), {
      max: 1,
      statementTimeoutMs: HARNESS_STATEMENT_TIMEOUT_MS,
      onError: (error) => {
        reportError(error);
      },
    });
    try {
      const backend = await pool.query<{ pid: number }>('select pg_backend_pid() as pid');
      const pid = backend.rows[0]?.pid;
      expect(typeof pid).toBe('number');
      // The pool's one client is idle now; ending its backend makes it emit `error`.
      await getTestDb().execute(sql`select pg_terminate_backend(${pid})`);
      const error = await reported;
      expect(error).toBeInstanceOf(Error);

      const after = await pool.query<{ one: number }>('select 1 as one');
      expect(after.rows).toEqual([{ one: 1 }]);
    } finally {
      await pool.end();
    }
  });
});
