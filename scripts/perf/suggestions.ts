// J-suggestions.build's batch time (TEST-perf-suggestions):
//   pnpm exec tsx scripts/perf/suggestions.ts --database-url <url> --out <file>
//     [--batch-size <n>] [--batches <n>]
// It writes synthetic viewers into a scratch copy of the stand-in's database, which the operator
// makes before the run and drops after it (TC-55), then times buildSuggestionsFor once per batch,
// one transaction each, as the job runs it. It refuses every other database before it connects. A
// record holds durations, counts and labels only, and the batch times are all it prints.
// Importing this file runs nothing.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  buildSuggestionsFor,
  createDb,
  createPool,
  lookupDistrictsAtPoint,
  userDistricts,
  userIssues,
  users,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { ISSUE_IDS, newId } from '@citizenrun/shared';
import { PerfArgsError, deviceFor, writeRecordFile } from './api.ts';
import type { DeviceInfo } from './api.ts';
import { PERF_POINTS } from './points.ts';

export const SCRATCH_DATABASE = 'citizenrun_perf_scratch';
/** A batch over 60 seconds fails (J-suggestions.build). */
export const BATCH_TARGET_MS = 60_000;

const DEFAULT_BATCH_SIZE = 500;
const DEFAULT_BATCHES = 3;
/** The handles have five digits. */
const VIEWERS_MAX = 99_999;
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1']);
const POSTGRES_PROTOCOLS: ReadonlySet<string> = new Set(['postgres:', 'postgresql:']);

export type SuggestionsArgs = {
  databaseUrl: string;
  batchSize: number;
  batches: number;
  out: string;
};

const VALUE_FLAGS: ReadonlySet<string> = new Set([
  '--database-url',
  '--batch-size',
  '--batches',
  '--out',
]);

function countOf(flag: string, text: string | undefined, fallback: number): number {
  if (text === undefined) return fallback;
  if (!/^[1-9][0-9]{0,4}$/.test(text)) {
    throw new PerfArgsError(`${flag} must be a whole number of at least 1`);
  }
  return Number(text);
}

/** Parses the run's arguments; each PerfArgsError names the flag and never repeats a value. */
export function parseSuggestionsArgs(argv: readonly string[]): SuggestionsArgs {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const arg = argv[i] ?? '';
    if (!VALUE_FLAGS.has(arg)) {
      const name = arg.startsWith('--')
        ? (arg.split('=')[0] ?? arg)
        : 'an argument that is not a flag';
      throw new PerfArgsError(`unknown argument: ${name}`);
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new PerfArgsError(`${arg} needs a value`);
    }
    if (values.has(arg)) {
      throw new PerfArgsError(`${arg} is given twice`);
    }
    values.set(arg, value);
  }
  const databaseUrl = values.get('--database-url');
  if (databaseUrl === undefined) {
    throw new PerfArgsError('--database-url is required');
  }
  const out = values.get('--out');
  if (out === undefined) {
    throw new PerfArgsError('--out is required');
  }
  if (!out.endsWith('.json')) {
    throw new PerfArgsError('--out must end in .json');
  }
  const batchSize = countOf('--batch-size', values.get('--batch-size'), DEFAULT_BATCH_SIZE);
  const batches = countOf('--batches', values.get('--batches'), DEFAULT_BATCHES);
  if (batchSize * batches > VIEWERS_MAX) {
    throw new PerfArgsError(
      `--batch-size times --batches must be at most ${String(VIEWERS_MAX)} viewers`,
    );
  }
  return { databaseUrl, batchSize, batches, out };
}

/** PerfArgsError unless the URL is the scratch database on localhost or 127.0.0.1. */
export function assertScratchDatabase(databaseUrl: string): void {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new PerfArgsError('--database-url is not a URL');
  }
  // A `host` or `dbname` in the query would connect elsewhere than the URL reads.
  if (
    !POSTGRES_PROTOCOLS.has(url.protocol) ||
    !LOCAL_HOSTS.has(url.hostname) ||
    url.pathname !== `/${SCRATCH_DATABASE}` ||
    url.search !== ''
  ) {
    throw new PerfArgsError(
      `--database-url must be the ${SCRATCH_DATABASE} database on localhost or 127.0.0.1`,
    );
  }
}

export type SyntheticViewer = {
  ordinal: number;
  handle: string;
  email: string;
  /** The viewer's point, an index into PERF_POINTS. */
  pointIndex: number;
  issueIds: readonly [string, string, string];
};

function issueAt(index: number): string {
  const id = ISSUE_IDS[index % ISSUE_IDS.length];
  if (id === undefined) throw new RangeError('no issue at this index');
  return id;
}

/** The viewer of an ordinal from 1. The issue offsets are distinct below the 19 issues' count. */
export function syntheticViewer(ordinal: number): SyntheticViewer {
  if (!Number.isInteger(ordinal) || ordinal < 1 || ordinal > VIEWERS_MAX) {
    throw new RangeError('A synthetic viewer needs an ordinal from 1 to 99999.');
  }
  const handle = `perfsyn${String(ordinal).padStart(5, '0')}`;
  return {
    ordinal,
    handle,
    email: `${handle}@example.test`,
    pointIndex: ordinal % PERF_POINTS.length,
    issueIds: [issueAt(ordinal), issueAt(ordinal + 6), issueAt(ordinal + 12)],
  };
}

/** The largest batch, passing at 60,000 ms or less. */
export function summariseBatches(samplesMs: readonly number[]): {
  statistic: 'max';
  valueMs: number;
  pass: boolean;
} {
  if (samplesMs.length === 0) {
    throw new Error('no samples');
  }
  const valueMs = Math.max(...samplesMs);
  return { statistic: 'max', valueMs, pass: valueMs <= BATCH_TARGET_MS };
}

export type SuggestionsRecord = {
  budget: 'J-suggestions.build';
  date: string;
  gitSha: string;
  environment: 'local';
  device: DeviceInfo;
  sampleSize: number;
  samples: number[];
  statistic: 'max';
  valueMs: number;
  target: { maxMs: number };
  pass: boolean;
  batchSize: number;
  database: string;
};

/** The run stopped; its message holds a point's index at most. */
class RunError extends Error {}

const INSERT_CHUNK = 1_000;

function* chunksOf<T>(rows: readonly T[]): Generator<T[]> {
  for (let start = 0; start < rows.length; start += INSERT_CHUNK) {
    yield rows.slice(start, start + INSERT_CHUNK);
  }
}

/** Inserts `count` viewers with their issues and their point's districts; their ids by ordinal. */
async function insertViewers(db: Db, count: number, now: Date): Promise<string[]> {
  const viewers = Array.from({ length: count }, (_, i) => ({
    id: newId(),
    ...syntheticViewer(i + 1),
  }));
  await db.transaction(async (tx) => {
    const districtsAt: string[][] = [];
    for (const point of PERF_POINTS) {
      const found = await lookupDistrictsAtPoint(tx, { lng: point.lng, lat: point.lat });
      if (found.length === 0) {
        throw new RunError(`point ${String(point.index)} lies in no district`);
      }
      districtsAt.push(found.map((district) => district.id));
    }
    for (const chunk of chunksOf(viewers)) {
      await tx.insert(users).values(
        chunk.map((viewer) => ({
          id: viewer.id,
          handle: viewer.handle,
          email: viewer.email,
          onboardingStep: 'done',
          onboardedAt: now,
        })),
      );
    }
    const issueRows = viewers.flatMap((viewer) =>
      viewer.issueIds.map((issueId) => ({ userId: viewer.id, issueId, starred: false })),
    );
    for (const chunk of chunksOf(issueRows)) {
      await tx.insert(userIssues).values(chunk);
    }
    const districtRows = viewers.flatMap((viewer) =>
      (districtsAt[viewer.pointIndex] ?? []).map((districtId) => ({
        userId: viewer.id,
        districtId,
      })),
    );
    for (const chunk of chunksOf(districtRows)) {
      await tx.insert(userDistricts).values(chunk);
    }
  });
  return viewers.map((viewer) => viewer.id);
}

export type SuggestionsDeps = {
  openDb: (databaseUrl: string) => { db: Db; close: () => Promise<void> };
  nowMs: () => number;
  now: () => Date;
  gitSha: () => string;
  device: () => DeviceInfo;
  writeFile: (path: string, text: string) => Promise<void>;
  print: (line: string) => void;
  printError: (line: string) => void;
};

const EXIT_PASS = 0;
const EXIT_MISS = 1;
const EXIT_ARGS = 2;
const EXIT_FAILED = 4;

/** 0 the record is written and passes, 1 it misses, 2 bad arguments or a refused database, 4 the run failed. */
export async function main(argv: readonly string[], deps: SuggestionsDeps): Promise<number> {
  let args: SuggestionsArgs;
  try {
    args = parseSuggestionsArgs(argv);
    assertScratchDatabase(args.databaseUrl);
  } catch (error) {
    if (error instanceof PerfArgsError) {
      deps.printError(`perf:suggestions: ${error.message}`);
      return EXIT_ARGS;
    }
    throw error;
  }
  const now = deps.now();
  const { db, close } = deps.openDb(args.databaseUrl);
  try {
    const viewerIds = await insertViewers(db, args.batchSize * args.batches, now);
    const samples: number[] = [];
    for (let batch = 0; batch < args.batches; batch += 1) {
      const ids = viewerIds.slice(batch * args.batchSize, (batch + 1) * args.batchSize);
      const start = deps.nowMs();
      await db.transaction((tx) => buildSuggestionsFor(tx, ids, now));
      const ms = deps.nowMs() - start;
      samples.push(ms);
      deps.print(`batch ${String(batch + 1)}: ${ms.toFixed(1)} ms`);
    }
    const summary = summariseBatches(samples);
    const record: SuggestionsRecord = {
      budget: 'J-suggestions.build',
      date: now.toISOString(),
      gitSha: deps.gitSha(),
      environment: 'local',
      device: deps.device(),
      sampleSize: args.batches,
      samples,
      statistic: summary.statistic,
      valueMs: summary.valueMs,
      target: { maxMs: BATCH_TARGET_MS },
      pass: summary.pass,
      batchSize: args.batchSize,
      database: 'scratch copy of citizenrun_standin',
    };
    await deps.writeFile(args.out, `${JSON.stringify(record, null, 2)}\n`);
    return summary.pass ? EXIT_PASS : EXIT_MISS;
  } catch (error) {
    // A database error's message can hold a row's values, so only its class is named.
    const reason =
      error instanceof RunError
        ? error.message
        : error instanceof Error
          ? error.constructor.name
          : 'unknown error';
    deps.printError(`perf:suggestions: stopped (${reason})`);
    return EXIT_FAILED;
  } finally {
    await close();
  }
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), {
    openDb: (databaseUrl) => {
      // The worker's own pool settings, so the plans are the job's.
      const pool = createPool(databaseUrl, { max: 1, applicationName: 'perf-suggestions' });
      return { db: createDb(pool), close: () => pool.end() };
    },
    nowMs: () => performance.now(),
    now: () => new Date(),
    gitSha: () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    device: () => deviceFor('local'),
    writeFile: writeRecordFile,
    print: (line) => {
      console.log(line);
    },
    printError: (line) => {
      console.error(line);
    },
  });
}
