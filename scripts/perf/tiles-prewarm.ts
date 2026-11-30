// Makes a fresh, scored, pre-warmed tile version on the local stand-in (TEST-perf-tiles):
//   pnpm exec tsx scripts/perf/tiles-prewarm.ts --database-url <url> [--prewarm-only]
// It sends J-score.offices for every office (whose last batch hands off to J-tiles.prewarm), or with
// --prewarm-only J-tiles.prewarm alone, through a send-only pg-boss, waits for a `current` tile
// version activated after the send and prints it as TILE_VERSION=<version>. It refuses any database
// but citizenrun_standin on localhost or 127.0.0.1, and prints only its own progress lines.
import { realpathSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { QueueMissingError, createEnqueue, createPool } from '@citizenrun/db';
import { PgBoss } from 'pg-boss';
import { TilesArgsError, assertStandInDatabaseUrl } from './tiles.ts';

export type PrewarmArgs = { databaseUrl: string; prewarmOnly: boolean };

/** How often the current version is read (TEST-perf-tiles). */
export const POLL_MS = 10_000;
/** How long the script waits for the new version: the pre-warm's own limit plus scoring. */
export const WAIT_LIMIT_MS = 3 * 60 * 60 * 1000;

// The API's send-only options (D-238): no supervision, no schedules, no migration.
const SEND_ONLY = { supervise: false, schedule: false, migrate: false, max: 1 } as const;
const STOP_TIMEOUT_MS = 5000;

/** Parses --database-url (required, the stand-in's only) and --prewarm-only. */
export function parsePrewarmArgs(argv: readonly string[]): PrewarmArgs {
  let databaseUrl: string | undefined;
  let prewarmOnly = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--prewarm-only') {
      prewarmOnly = true;
      continue;
    }
    if (arg !== '--database-url') {
      throw new TilesArgsError(
        `unknown argument: ${arg.startsWith('--') ? (arg.split('=')[0] ?? arg) : 'an argument that is not a flag'}`,
      );
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new TilesArgsError('--database-url needs a value');
    }
    databaseUrl = value;
    i += 1;
  }
  if (databaseUrl === undefined) {
    throw new TilesArgsError('--database-url is required');
  }
  assertStandInDatabaseUrl(databaseUrl);
  return { databaseUrl, prewarmOnly };
}

function errorClassOf(error: unknown): string {
  return error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(error.name)
    ? error.name
    : 'Error';
}

async function send(args: PrewarmArgs, print: (line: string) => void): Promise<void> {
  const boss = new PgBoss({
    connectionString: args.databaseUrl,
    ...SEND_ONLY,
    application_name: 'perf-tiles',
  });
  boss.on('error', (error: unknown) => {
    print(`tiles-prewarm: queue error ${errorClassOf(error)}`);
  });
  await boss.start();
  try {
    const enqueue = createEnqueue(boss);
    const id = args.prewarmOnly
      ? await enqueue('tiles.prewarm', { reason: 'manual' })
      : await enqueue(
          'score.offices',
          { scope: 'all', reason: 'manual' },
          { singletonKey: 'score-all' },
        );
    print(
      id === null
        ? 'tiles-prewarm: a run was already queued or active; waiting for it'
        : `tiles-prewarm: sent ${args.prewarmOnly ? 'tiles.prewarm' : 'score.offices'}`,
    );
  } finally {
    await boss.stop({ graceful: true, timeout: STOP_TIMEOUT_MS });
  }
}

/** Sends the job, waits for the new current version and prints it; returns the exit code. */
export async function main(argv: readonly string[]): Promise<number> {
  const print = (line: string): void => {
    console.log(line);
  };
  let args: PrewarmArgs;
  try {
    args = parsePrewarmArgs(argv);
  } catch (error) {
    if (error instanceof TilesArgsError) {
      print(`tiles-prewarm: ${error.message}`);
      return 2;
    }
    throw error;
  }
  const pool = createPool(args.databaseUrl, { max: 1, applicationName: 'perf-tiles' });
  try {
    const [before] = (await pool.query<{ now: Date }>('select now() as now')).rows;
    if (before === undefined) {
      print('tiles-prewarm: the database gave no time');
      return 1;
    }
    try {
      await send(args, print);
    } catch (error) {
      print(
        error instanceof QueueMissingError
          ? `tiles-prewarm: the queue ${error.queue} does not exist; start the stand-in first`
          : `tiles-prewarm: the send failed (${errorClassOf(error)})`,
      );
      return 1;
    }
    const started = Date.now();
    for (;;) {
      const { rows } = await pool.query<{ version: string; activated_at: Date | null }>(
        "select version, activated_at from tile_versions where status = 'current'",
      );
      const fresh = rows.find(
        (row) => row.activated_at !== null && row.activated_at.getTime() > before.now.getTime(),
      );
      if (fresh !== undefined) {
        print(`TILE_VERSION=${fresh.version}`);
        return 0;
      }
      const waited = Date.now() - started;
      if (waited >= WAIT_LIMIT_MS) {
        print('tiles-prewarm: no new current tile version within 3 hours');
        return 1;
      }
      if (waited % (10 * POLL_MS) < POLL_MS) {
        print(
          `tiles-prewarm: waiting for a new current version (${String(Math.round(waited / 60_000))} min)`,
        );
      }
      await sleep(POLL_MS);
    }
  } catch (error) {
    print(`tiles-prewarm: stopped (${errorClassOf(error)})`);
    return 1;
  } finally {
    await pool.end();
  }
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
