// The scratch database helper against the scratch PostGIS server (PIPELINE_SCRATCH_URL when set,
// else the fixed address). Each case names its database from testRunId() and checks only that
// name: other files and runs create theirs on the same server at the same time.
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '@citizenrun/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testRunId, testScratchUrl } from '../testing/setup.ts';
import {
  SCRATCH_SERVER_URL,
  ScratchDbError,
  ScratchDbNameError,
  dropScratchDb,
  scratchName,
  withScratchDb,
} from './scratch-db.ts';

const SERVER = testScratchUrl() ?? SCRATCH_SERVER_URL;
const QUIET = {
  server: SERVER,
  log: createLogger({ service: 'pipeline', level: 'error', sink: () => undefined }),
};

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pipeline-scratch-'));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function databaseCount(name: string): string {
  const result = spawnSync('psql', ['-X', '-At', '-d', SERVER, '-v', `name=${name}`], {
    encoding: 'utf8',
    input: "select count(*) from pg_database where datname = :'name';\n",
  });
  if (result.status !== 0) throw new Error(`psql failed: ${result.stderr}`);
  return result.stdout.trim();
}

async function sqlFile(name: string, text: string): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, text);
  return path;
}

describe('withScratchDb', () => {
  it('creates, runs and drops a scratch database', async () => {
    const runId = testRunId();
    const name = scratchName('results', 'ZZ', runId);
    const file = await sqlFile('version.sql', 'select postgis_version();\n');
    let seen = '';
    const output = await withScratchDb(
      'results',
      'ZZ',
      runId,
      async (db) => {
        seen = databaseCount(db.name);
        return db.run(file, null);
      },
      QUIET,
    );
    expect(seen).toBe('1');
    expect(output.trim()).not.toBe('');
    expect(databaseCount(name)).toBe('0');
  });

  it('drops the database when the SQL fails', async () => {
    const runId = testRunId();
    const name = scratchName('lean', 'ZZ', runId);
    const file = await sqlFile('fail.sql', 'select 1/0;\n');
    const failure = await withScratchDb(
      'lean',
      'ZZ',
      runId,
      (db) => db.run(file, null),
      QUIET,
    ).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(ScratchDbError);
    expect((failure as ScratchDbError).exitCode).toBe(3);
    expect((failure as ScratchDbError).message).toContain('division by zero');
    expect(databaseCount(name)).toBe('0');
  });

  it('refuses a name outside the prefix', async () => {
    await expect(dropScratchDb('citizenrun_standin', SERVER)).rejects.toBeInstanceOf(
      ScratchDbNameError,
    );
    await expect(dropScratchDb('pipeline_scratch_', SERVER)).rejects.toBeInstanceOf(
      ScratchDbNameError,
    );
  });

  it('scratchName stays under 63 bytes', () => {
    const ci = scratchName('results', 'NC', '19876543210-1');
    expect(ci).toBe('pipeline_scratch_rnc_19876543210_1');
    const local = scratchName('lean', 'WA', 'local-0f8fad5b-d9cb-469f-a165-70867728950e');
    expect(Buffer.byteLength(local)).toBe(63);
    expect(local.startsWith('pipeline_scratch_lwa_local_')).toBe(true);
    expect(() => scratchName('results', 'NC', 'x'.repeat(60))).toThrow(ScratchDbNameError);
  });
});
