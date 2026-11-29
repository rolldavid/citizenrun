// The pipeline's one database: a throwaway PostGIS database on the scratch server, created for one
// state's work, reached only through the psql binary and dropped when the work ends (INV-14). The
// pipeline never connects to an app database.
import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import { createLogger } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import type { PipelineEnv } from '../env.ts';

/** The scratch server: the job's service container in a workflow, the compose server by hand (INV-14). */
export const SCRATCH_SERVER_URL = 'postgresql://citizenrun:citizenrun@localhost:5432/postgres';
export const SCRATCH_PREFIX = 'pipeline_scratch_';

/** Postgres truncates a longer identifier, and the drop would then miss the database. */
const MAX_NAME_BYTES = 63;
const NAME = /^pipeline_scratch_[a-z0-9_]+$/;
const NEVER: ReadonlySet<string> = new Set([
  'citizenrun',
  'citizenrun_e2e',
  'citizenrun_standin',
  'citizenrun_ci',
]);
const PURPOSE_LETTER = { results: 'r', lean: 'l' } as const;
const VAR_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const VAR_VALUE = /^[A-Za-z0-9_.:-]{1,64}$/;
const STDERR_LINES = 20;
const STDERR_LINE_CHARS = 300;

export type ScratchPurpose = keyof typeof PURPOSE_LETTER;

/** A scratch database name the pipeline will not create or drop. */
export class ScratchDbNameError extends Error {
  override readonly name = 'ScratchDbNameError';
}

/** A psql run that ended with a non-zero exit code; the message never holds row data. */
export class ScratchDbError extends Error {
  override readonly name = 'ScratchDbError';
  readonly exitCode: number | null;

  constructor(exitCode: number | null, detail: string) {
    super(`psql exited with code ${String(exitCode)}${detail === '' ? '' : `: ${detail}`}`);
    this.exitCode = exitCode;
  }
}

/** The scratch server of this machine: PIPELINE_SCRATCH_URL when set (D-869), else the fixed address. */
export function scratchServerUrl(env: Pick<PipelineEnv, 'PIPELINE_SCRATCH_URL'>): string {
  return env.PIPELINE_SCRATCH_URL ?? SCRATCH_SERVER_URL;
}

/** Throws ScratchDbNameError unless `name` is a `pipeline_scratch_` name of at most 63 bytes. */
export function assertScratchDbName(name: string): void {
  if (NEVER.has(name) || !name.startsWith(SCRATCH_PREFIX) || !NAME.test(name)) {
    throw new ScratchDbNameError('a scratch database is named pipeline_scratch_<...>');
  }
  if (Buffer.byteLength(name, 'utf8') > MAX_NAME_BYTES) {
    throw new ScratchDbNameError('a scratch database name is at most 63 bytes');
  }
}

/**
 * `pipeline_scratch_<r for results, l for lean><state lower-case>_<run id with every character
 * outside a-z, 0-9 and _ replaced by _>`; throws when the name is over 63 bytes.
 */
export function scratchName(purpose: ScratchPurpose, state: string, runId: string): string {
  if (!/^[A-Z]{2}$/.test(state)) {
    throw new ScratchDbNameError('a scratch database is named for a two-letter state code');
  }
  const name = `${SCRATCH_PREFIX}${PURPOSE_LETTER[purpose]}${state.toLowerCase()}_${runId.replace(/[^a-z0-9_]/g, '_')}`;
  assertScratchDbName(name);
  return name;
}

function databaseUrl(server: string, name: string): string {
  const url = new URL(server);
  url.pathname = `/${encodeURIComponent(name)}`;
  url.search = '';
  return url.href;
}

/** The lines of psql's standard error worth reporting: never a COPY context line, which quotes data. */
function stderrDetail(stderr: string): string {
  return stderr
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line !== '' && !/\bCOPY\b/.test(line) && !line.startsWith('CONTEXT:'))
    .slice(0, STDERR_LINES)
    .map((line) => line.slice(0, STDERR_LINE_CHARS))
    .join(' | ');
}

/** Runs psql with an argument array, never a shell; `input` is its standard input. */
function psql(args: readonly string[], input: Readable | null): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('psql', ['-v', 'ON_ERROR_STOP=1', '-X', '-q', ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    // A psql that stops early closes its input; the exit code then says why.
    child.stdin.on('error', () => undefined);
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve(Buffer.concat(out).toString('utf8'));
        return;
      }
      reject(new ScratchDbError(code, stderrDetail(Buffer.concat(err).toString('utf8'))));
    });
    if (input === null) {
      child.stdin.end();
      return;
    }
    input.on('error', (error) => {
      child.stdin.destroy();
      child.kill();
      reject(error);
    });
    input.pipe(child.stdin);
  });
}

/** `create database "<name>"` on the server, after the name check. */
export async function createScratchDb(name: string, server: string): Promise<void> {
  assertScratchDbName(name);
  await psql(['-d', server, '-c', `create database "${name}"`], null);
}

/** `drop database if exists "<name>" with (force)` on the server, after the name check. */
export async function dropScratchDb(name: string, server: string): Promise<void> {
  assertScratchDbName(name);
  await psql(['-d', server, '-c', `drop database if exists "${name}" with (force)`], null);
}

export type ScratchDb = {
  readonly name: string;
  /**
   * Spawns psql with -v ON_ERROR_STOP=1 -X -q -d <scratch url> -f <sqlFile> [-v <name>=<value>...];
   * writes `input` to psql's standard input (read by `\copy ... from pstdin` in the file) and
   * returns its standard output.
   */
  run(
    sqlFile: string,
    input: Readable | null,
    vars?: Readonly<Record<string, string>>,
  ): Promise<string>;
};

export type ScratchDbOptions = {
  /** The scratch server; scratchServerUrl(ctx.env) in a stage. Defaults to SCRATCH_SERVER_URL. */
  readonly server?: string;
  readonly log?: Logger;
};

/**
 * Creates the database (a quoted identifier) on the scratch server, creates the postgis extension
 * in it, calls `fn`, and drops it in a finally, whether `fn` succeeded or failed.
 */
export async function withScratchDb<T>(
  purpose: ScratchPurpose,
  state: string,
  runId: string,
  fn: (db: ScratchDb) => Promise<T>,
  opts: ScratchDbOptions = {},
): Promise<T> {
  const server = opts.server ?? SCRATCH_SERVER_URL;
  const log = opts.log ?? createLogger({ service: 'pipeline', level: 'info' });
  const name = scratchName(purpose, state, runId);
  const url = databaseUrl(server, name);
  const created = Date.now();
  await createScratchDb(name, server);
  log.info('scratch_db.created', { name, durationMs: Date.now() - created });
  const started = Date.now();
  try {
    await psql(['-d', url, '-c', 'create extension postgis'], null);
    return await fn({
      name,
      run(sqlFile, input, vars = {}) {
        const args = ['-d', url, '-f', sqlFile];
        for (const [key, value] of Object.entries(vars)) {
          if (!VAR_NAME.test(key) || !VAR_VALUE.test(value)) {
            return Promise.reject(
              new TypeError('a psql variable is a plain name and a short plain value'),
            );
          }
          args.push('-v', `${key}=${value}`);
        }
        return psql(args, input);
      },
    });
  } finally {
    await dropScratchDb(name, server);
    log.info('scratch_db.dropped', { name, durationMs: Date.now() - started });
  }
}
