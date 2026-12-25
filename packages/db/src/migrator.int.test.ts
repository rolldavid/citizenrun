import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { describe, expect, inject, it, vi } from 'vitest';
import { MigrationConnectError, runMigrations } from './migrator.ts';
import { getTestDatabaseUrl } from './testing/index.ts';
import { scratchDatabaseName } from './testing/names.ts';
import {
  connectHarnessClient,
  databaseUrlFor,
  dropDatabase,
  harnessSettings,
} from './testing/settings.ts';

const MIGRATIONS_DIR = new URL('../migrations', import.meta.url);
const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));
const EXTENSIONS = 'citext,pg_trgm,postgis,unaccent';
// A little longer than the session's 5-second lock_timeout, which would end a runner's wait on
// the advisory lock if the runner did not exempt that wait.
const LOCK_HELD_MS = 5_500;
// A case that migrates a scratch database from empty takes one to ten seconds alone and has passed
// the project's 20 seconds inside a full parallel run, so it has three times that.
const FROM_EMPTY_MS = 60_000;

let scratchCount = 0;

// Each case works on a scratch database of its own on the harness server, never on the clone.
async function withScratchDatabase(
  body: (url: string, name: string) => Promise<void>,
  options: { owner?: string } = {},
): Promise<void> {
  scratchCount += 1;
  const { stamp, runId } = inject('harness');
  const name = scratchDatabaseName(stamp, runId, `mig_${String(scratchCount)}`);
  const { databaseUrl } = harnessSettings();
  const admin = await connectHarnessClient(databaseUrl, 'os-test-migrator');
  try {
    const owner =
      options.owner === undefined ? '' : ` owner ${admin.escapeIdentifier(options.owner)}`;
    await admin.query(`create database ${admin.escapeIdentifier(name)}${owner}`);
    await body(databaseUrlFor(databaseUrl, name), name);
  } finally {
    await dropDatabase(admin, name);
    await admin.end();
  }
}

async function queryOne<T extends Record<string, unknown>>(url: string, text: string): Promise<T> {
  const client = await connectHarnessClient(url, 'os-test-migrator');
  try {
    const result = await client.query<T>(text);
    const row = result.rows[0];
    if (row === undefined) {
      throw new Error('The query returned no row');
    }
    return row;
  } finally {
    await client.end();
  }
}

// The MigrationConnectError a run rejects with; fails the case when it resolves or rejects with
// anything else.
async function connectFailure(run: Promise<unknown>): Promise<MigrationConnectError> {
  const error: unknown = await run.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(MigrationConnectError);
  if (!(error instanceof MigrationConnectError)) {
    throw new Error('The run did not reject with MigrationConnectError.');
  }
  return error;
}

type Exit = { code: number | null; lines: Record<string, unknown>[]; output: string };

// Runs the runner's command as the deploy does, with `variables` added to the test environment.
function runCommand(variables: readonly string[]): Promise<Exit> {
  return new Promise((resolve, reject) => {
    const child = spawn('env', [...variables, 'pnpm', 'exec', 'tsx', 'src/migrate.ts'], {
      cwd: PACKAGE_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      const lines = output
        .split('\n')
        .filter((line) => line.startsWith('{'))
        .map((line) => {
          const value: unknown = JSON.parse(line);
          return typeof value === 'object' && value !== null
            ? Object.fromEntries(Object.entries(value))
            : {};
        });
      resolve({ code, lines, output });
    });
  });
}

// Runs one migration of the case's own on a scratch database. `retries` holds the runner's
// `migrate.retry` lines.
async function runOneMigration(
  url: string,
  statements: readonly string[],
  lockRetryPausesMs: readonly number[],
): Promise<{ applied: number | null; retries: unknown[] }> {
  const folder = await mkdtemp(path.join(tmpdir(), 'migrator-'));
  const retries: unknown[] = [];
  const logger = createLogger({
    service: 'api',
    level: 'info',
    sink: (line) => {
      const value: unknown = JSON.parse(line);
      if (
        typeof value === 'object' &&
        value !== null &&
        'event' in value &&
        value.event === 'migrate.retry'
      ) {
        retries.push(value);
      }
    },
  });
  try {
    await mkdir(path.join(folder, '20260101000000_case'));
    await writeFile(
      path.join(folder, '20260101000000_case', 'migration.sql'),
      statements.join('--> statement-breakpoint\n'),
    );
    const applied = await runMigrations(url, {
      migrationsFolder: folder,
      lockRetryPausesMs,
      logger,
    }).then(
      (result) => result.applied,
      () => null,
    );
    return { applied, retries };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

// Resolves once the runner's session waits for a table that another session holds.
async function untilRunnerWaits(url: string): Promise<void> {
  await vi.waitFor(
    async () => {
      const waiting = await queryOne<{ n: number }>(
        url,
        `select count(*)::int as n from pg_locks l join pg_stat_activity a on a.pid = l.pid
         where a.datname = current_database() and a.application_name = 'os-migrate'
           and l.locktype = 'relation' and not l.granted`,
      );
      expect(waiting.n).toBe(1);
    },
    { timeout: 10_000, interval: 20 },
  );
}

function migrationCount(): number {
  return readdirSync(MIGRATIONS_DIR, { withFileTypes: true }).filter((entry) => entry.isDirectory())
    .length;
}

describe('runMigrations', () => {
  it('applies every migration from empty', { timeout: FROM_EMPTY_MS }, async () => {
    await withScratchDatabase(async (url) => {
      await expect(runMigrations(url)).resolves.toEqual({ applied: migrationCount() });
      const extensions = await queryOne<{ names: string }>(
        url,
        `select string_agg(extname, ',' order by extname) as names from pg_extension
         where extname in ('citext', 'pg_trgm', 'postgis', 'unaccent')`,
      );
      expect(extensions.names).toBe(EXTENSIONS);
      const schema = await queryOne<{ present: boolean }>(
        url,
        "select exists (select 1 from pg_namespace where nspname = 'pgboss') as present",
      );
      expect(schema.present).toBe(true);
      await expect(runMigrations(url)).resolves.toEqual({ applied: 0 });
    });
  });

  it('holds the session settings', { timeout: FROM_EMPTY_MS }, async () => {
    await withScratchDatabase(async (url) => {
      const lines: string[] = [];
      const logger = createLogger({
        service: 'api',
        level: 'debug',
        sink: (line) => {
          lines.push(line);
        },
      });
      await runMigrations(url, { logger });
      const events = lines.map((line): unknown => JSON.parse(line));
      const start = events.find(
        (event) =>
          typeof event === 'object' &&
          event !== null &&
          'event' in event &&
          event.event === 'migrate.start',
      );
      expect(start).toMatchObject({ statementTimeout: '0', lockTimeout: '5s' });
      expect(lines.join('\n')).not.toContain(url);
      expect(lines.join('\n')).not.toContain(':citizenrun@');
    });
  });

  it('a second runner waits on the lock', { timeout: FROM_EMPTY_MS }, async () => {
    await withScratchDatabase(async (url) => {
      const holder = await connectHarnessClient(url, 'os-test-lock-holder');
      let running: Promise<{ applied: number }> | null = null;
      try {
        await holder.query("select pg_advisory_lock(hashtext('os_migrate'))");
        let settled = false;
        let failure: unknown = null;
        running = runMigrations(url).finally(() => {
          settled = true;
        });
        void running.catch((error: unknown) => {
          failure = error;
        });
        // Only this scratch database's sessions: other runs on the server have runners of their own.
        await vi.waitFor(
          async () => {
            const waiting = await holder.query<{ n: number }>(
              `select count(*)::int as n from pg_locks l
               join pg_stat_activity a on a.pid = l.pid
               where a.datname = current_database() and a.application_name = 'os-migrate'
                 and l.locktype = 'advisory' and not l.granted`,
            );
            expect(waiting.rows[0]?.n).toBe(1);
          },
          { timeout: 10_000, interval: 100 },
        );
        // The runner must outwait the session's lock_timeout, not only start waiting.
        await sleep(LOCK_HELD_MS);
        expect(failure).toBeNull();
        expect(settled).toBe(false);
        await holder.query("select pg_advisory_unlock(hashtext('os_migrate'))");
        const result = await running;
        expect(result.applied).toBeGreaterThanOrEqual(0);
      } finally {
        // Ending the holder's session releases the lock, so a runner left waiting finishes too.
        await holder.end();
        await running?.catch(() => undefined);
      }
    });
  });

  it('applies its migrations again after a deadlock', { timeout: FROM_EMPTY_MS }, async () => {
    await withScratchDatabase(async (url) => {
      const app = await connectHarnessClient(url, 'os-test-app');
      try {
        await app.query('create table first_table (id int); create table second_table (id int)');
        await app.query('begin; select 1 from second_table');
        const running = runOneMigration(
          url,
          ['alter table first_table add n int;', 'alter table second_table add n int;'],
          [100],
        );
        await untilRunnerWaits(url);
        // Each side now waits for the other. The runner has waited longer, so the server ends it.
        await app.query('select 1 from first_table; commit');
        const { applied, retries } = await running;
        expect(retries).toMatchObject([{ attempt: 1, sqlState: '40P01' }]);
        expect(applied).toBe(1);
        const columns = await queryOne<{ n: number }>(
          url,
          `select count(*)::int as n from information_schema.columns
           where table_schema = 'public' and column_name = 'n'`,
        );
        expect(columns.n).toBe(2);
      } finally {
        await app.end();
      }
    });
  });

  it('applies its migrations again after a lock it could not get', async () => {
    await withScratchDatabase(async (url) => {
      const app = await connectHarnessClient(url, 'os-test-app');
      try {
        await app.query('create table busy (id int)');
        await app.query('begin; select 1 from busy');
        const running = runOneMigration(url, ['alter table busy add n int;'], [100]);
        await untilRunnerWaits(url);
        await sleep(LOCK_HELD_MS);
        await app.query('commit');
        const { applied, retries } = await running;
        expect(retries).toMatchObject([{ attempt: 1, sqlState: '55P03' }]);
        expect(applied).toBe(1);
      } finally {
        await app.end();
      }
    });
  });

  it('fails after its last try, and at once on any other error', async () => {
    const raise = (state: string): string =>
      `do $$ begin raise exception 'case' using errcode = '${state}'; end $$;`;
    await withScratchDatabase(async (url) => {
      const conflict = await runOneMigration(url, [raise('40P01')], [10, 10]);
      expect(conflict.applied).toBeNull();
      expect(conflict.retries).toMatchObject([{ attempt: 1 }, { attempt: 2 }]);
      const other = await runOneMigration(url, [raise('22000')], [10, 10]);
      expect(other).toEqual({ applied: null, retries: [] });
    });
  });

  it('gives up connecting after its window', async () => {
    const startedAt = Date.now();
    const error = await connectFailure(
      runMigrations('postgres://citizenrun:citizenrun@localhost:1/x', { connectTimeoutMs: 2000 }),
    );
    expect(error.sqlState).toBeNull();
    expect(Date.now() - startedAt).toBeLessThan(5_000);
  });

  it('stops at once on a refused password', async () => {
    const url = new URL(getTestDatabaseUrl());
    // A visibly fake password that the server refuses.
    url.password = 'not-the-password-fixture';
    const startedAt = Date.now();
    const error = await connectFailure(runMigrations(url.href));
    expect(error.sqlState).toBe('28P01');
    expect(error.message).not.toContain(url.username);
    expect(Date.now() - startedAt).toBeLessThan(5_000);
  });

  it('stops at once on a missing database', async () => {
    const url = databaseUrlFor(
      getTestDatabaseUrl(),
      scratchDatabaseName(inject('harness').stamp, inject('harness').runId, 'mig_missing'),
    );
    const startedAt = Date.now();
    const error = await connectFailure(runMigrations(url));
    expect(error.sqlState).toBe('3D000');
    expect(Date.now() - startedAt).toBeLessThan(5_000);
  });

  it('the command logs the class and the code of a refused login only', async () => {
    const url = new URL(getTestDatabaseUrl());
    url.password = 'not-the-password-fixture';
    const exit = await runCommand([`DATABASE_URL=${url.href}`]);
    expect(exit.code).toBe(1);
    const failed = exit.lines.filter((line) => line.event === 'migrate.failed');
    expect(failed).toHaveLength(1);
    const line = failed[0] ?? {};
    expect(Object.keys(line).sort()).toEqual(
      ['errorClass', 'event', 'level', 'service', 'sqlState', 'time'].sort(),
    );
    expect(line).toMatchObject({ errorClass: 'MigrationConnectError', sqlState: '28P01' });
    expect(exit.output).not.toContain(url.password);
    expect(exit.output).not.toContain(url.hostname);
    expect(exit.output).not.toContain('password authentication failed');
  });

  it('applies the extensions migration as a non-superuser when the extensions exist', async () => {
    const { databaseUrl } = harnessSettings();
    const role = `os_ext_${inject('harness').runId}`;
    // A visibly fake password for a role that lives only for this case.
    const password = 'os-ext-fixture';
    const admin = await connectHarnessClient(databaseUrl, 'os-test-migrator');
    try {
      await admin.query(
        `create role ${admin.escapeIdentifier(role)} login nosuperuser nocreatedb nocreaterole password ${admin.escapeLiteral(password)}`,
      );
      await withScratchDatabase(
        async (url) => {
          const superuser = await connectHarnessClient(url, 'os-test-migrator');
          try {
            for (const extension of ['postgis', 'pg_trgm', 'citext', 'unaccent']) {
              await superuser.query(`create extension ${superuser.escapeIdentifier(extension)}`);
            }
          } finally {
            await superuser.end();
          }
          const asRole = new URL(url);
          asRole.username = role;
          asRole.password = password;
          await expect(runMigrations(asRole.href)).resolves.toEqual({
            applied: migrationCount(),
          });
          const owner = await queryOne<{ owner: string }>(
            url,
            "select pg_get_userbyid(nspowner) as owner from pg_namespace where nspname = 'pgboss'",
          );
          expect(owner.owner).toBe(role);
        },
        { owner: role },
      );
    } finally {
      await admin.query(`drop role if exists ${admin.escapeIdentifier(role)}`);
      await admin.end();
    }
  });
});
