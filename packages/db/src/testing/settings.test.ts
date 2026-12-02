import { describe, expect, it, vi } from 'vitest';
import type pg from 'pg';
import {
  HARNESS_DROP_TIMEOUT_MS,
  HARNESS_STATEMENT_TIMEOUT_MS,
  HarnessRefusedError,
  dropDatabase,
  harnessSettings,
} from './settings.ts';

function settingsFor(databaseUrl: string): ReturnType<typeof harnessSettings> {
  vi.stubEnv('TEST_DATABASE_URL', databaseUrl);
  return harnessSettings();
}

describe('harnessSettings', () => {
  it('accepts a local database URL', () => {
    expect(settingsFor('postgres://u:p@127.0.0.1:55432/postgres').databaseUrl).toBe(
      'postgres://u:p@127.0.0.1:55432/postgres',
    );
    expect(settingsFor('postgresql://u:p@localhost/postgres').databaseUrl).toBe(
      'postgresql://u:p@localhost/postgres',
    );
  });

  it('refuses a host that is not local or CI', () => {
    expect(() => settingsFor('postgres://u:p@db.example.test/postgres')).toThrow(
      HarnessRefusedError,
    );
  });

  it('refuses a query parameter that replaces the host', () => {
    expect(() => settingsFor('postgres://u:p@localhost/postgres?host=db.example.test')).toThrow(
      HarnessRefusedError,
    );
    expect(() => settingsFor('postgres://u:p@localhost/postgres?hostaddr=192.0.2.1')).toThrow(
      HarnessRefusedError,
    );
  });

  it('refuses a query parameter that replaces the port', () => {
    expect(() => settingsFor('postgres://u:p@localhost:5432/postgres?port=6543')).toThrow(
      HarnessRefusedError,
    );
  });

  it('refuses a socket URL', () => {
    expect(() => settingsFor('socket://u:p@localhost/var/run/postgresql?db=postgres')).toThrow(
      HarnessRefusedError,
    );
  });
});

/** A client that records each statement and answers the reads a drop makes. */
function recordingClient(options: { template: boolean; dropFails: boolean }): {
  admin: pg.Client;
  statements: string[];
} {
  const statements: string[] = [];
  const query = (text: string, values?: readonly unknown[]) => {
    statements.push(values === undefined ? text : `${text} ${JSON.stringify(values)}`);
    if (text.startsWith('select datistemplate')) {
      return Promise.resolve({ rows: [{ datistemplate: options.template }] });
    }
    if (text.includes("current_setting('statement_timeout')")) {
      return Promise.resolve({ rows: [{ value: '20s' }] });
    }
    if (text.startsWith('drop database') && options.dropFails) {
      return Promise.reject(new Error('canceling statement due to statement timeout'));
    }
    return Promise.resolve({ rows: [] });
  };
  const admin = {
    escapeIdentifier: (name: string) => `"${name}"`,
    query,
  } as unknown as pg.Client;
  return { admin, statements };
}

describe('dropDatabase', () => {
  it('drops under the longer limit and restores the session limit after', async () => {
    expect(HARNESS_DROP_TIMEOUT_MS).toBeGreaterThan(HARNESS_STATEMENT_TIMEOUT_MS);
    const { admin, statements } = recordingClient({ template: true, dropFails: false });
    await dropDatabase(admin, 'os_t_fixture');
    expect(statements.slice(1)).toEqual([
      'alter database "os_t_fixture" is_template false',
      "select current_setting('statement_timeout') as value",
      `set statement_timeout = ${String(HARNESS_DROP_TIMEOUT_MS)}`,
      'drop database if exists "os_t_fixture" with (force)',
      `select set_config('statement_timeout', $1, false) ["20s"]`,
    ]);
  });

  it('restores the session limit when the drop fails', async () => {
    const { admin, statements } = recordingClient({ template: false, dropFails: true });
    await expect(dropDatabase(admin, 'os_t_fixture')).rejects.toThrow('statement timeout');
    expect(statements.at(-1)).toBe(`select set_config('statement_timeout', $1, false) ["20s"]`);
  });
});
