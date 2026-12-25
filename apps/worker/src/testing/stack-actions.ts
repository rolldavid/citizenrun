// The two direct actions the smoke tool takes on the seeded stack: one bundle load from disk
// through the load core, and one notify.deadlines job.
//   <repo>/node_modules/.bin/tsx src/testing/stack-actions.ts load-bundle --database-url <url> --manifest <dir>/full/manifest.json
//   <repo>/node_modules/.bin/tsx src/testing/stack-actions.ts send-job --database-url <url> --queue notify.deadlines
// It refuses every database but the seeded stack's and any manifest inside the repository before
// it opens a connection, and prints one JSON line. No service imports it; importing it runs nothing.
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createEnqueue, createPool } from '@citizenrun/db';
import {
  createMediaAssetWriter,
  diskReader,
  insertLoadingBundle,
  loadBundle,
} from '@citizenrun/db/bundle';
import { createS3Client } from '@citizenrun/shared/storage';
import { PgBoss } from 'pg-boss';
import { mediaObjectStore } from '../jobs/bundle/io.ts';
import { withCivicLock } from '../lib/civic-lock.ts';
import { createWorkerDb } from '../lib/db.ts';
import type { Bucket } from '../lib/storage.ts';

export const SEEDED_DATABASE_NAME = 'citizenrun_e2e';
/** The compose store's public development constants that the seeded worker gets. */
export const SEEDED_MEDIA_BUCKET = {
  name: 'e2e-media',
  endpoint: 'http://localhost:8333',
  region: 'us-east-1',
  accessKeyId: 'osdev',
  secretAccessKey: 'osdev-secret-key',
  forcePathStyle: true,
} as const;

export type StackAction =
  | { action: 'load-bundle'; databaseUrl: string; manifestPath: string }
  | { action: 'send-job'; databaseUrl: string; queue: 'notify.deadlines' };

export type StackActionResult =
  | {
      action: 'load-bundle';
      bundleId: string;
      version: string;
      status: 'loaded' | 'rejected' | 'held';
      gates: unknown;
      holds: unknown;
      deadlineNotices: number;
    }
  | { action: 'send-job'; queue: 'notify.deadlines'; jobId: string };

/** A bad, missing or unknown argument, or a target the actions refuse; names a flag, never a value. */
export class StackActionArgsError extends Error {
  override readonly name = 'StackActionArgsError';
}

/** A refusal after the arguments passed: the version exists, the lock stayed busy, a send was refused. */
export class StackActionRefusedError extends Error {
  override readonly name = 'StackActionRefusedError';
}

const MANIFEST_SUFFIX = '/full/manifest.json';
const ROOT_MANIFEST = 'manifest.json';
const POOL_MAX = 2;
const APPLICATION_NAME = 'stack-actions';
const LOCK_RETRY_MS = 10_000;
const LOCK_RETRIES = 30;
const SEND_RETRY_MS = 30_000;
const BOSS_STOP_TIMEOUT_MS = 5000;
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1']);
// Query parameters with which `pg` replaces the URL's host or port, so a URL carrying one is
// refused: the host the guard reads would not be where it connects.
const HOST_OVERRIDE_PARAMS: readonly string[] = ['host', 'hostaddr', 'port'];
const FLAGS: Readonly<Record<StackAction['action'], readonly string[]>> = {
  'load-bundle': ['--database-url', '--manifest'],
  'send-job': ['--database-url', '--queue'],
};

const EXIT_DONE = 0;
const EXIT_ARGS = 2;
const EXIT_REFUSED = 3;
const EXIT_ERROR = 4;

function flagName(arg: string): string {
  return arg.startsWith('--') ? (arg.split('=')[0] ?? arg) : 'an argument that is not a flag';
}

/** The action and its flags; an unknown, missing or bad flag throws StackActionArgsError naming it. */
export function parseStackActionArgs(argv: readonly string[]): StackAction {
  const [action, ...rest] = argv;
  if (action !== 'load-bundle' && action !== 'send-job') {
    throw new StackActionArgsError('the first argument must be load-bundle or send-job');
  }
  const allowed = FLAGS[action];
  const values = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const arg = rest[i] ?? '';
    if (!allowed.includes(arg)) {
      throw new StackActionArgsError(`unknown argument: ${flagName(arg)}`);
    }
    const value = rest[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new StackActionArgsError(`${arg} needs a value`);
    }
    if (values.has(arg)) {
      throw new StackActionArgsError(`${arg} is given twice`);
    }
    values.set(arg, value);
  }
  for (const flag of allowed) {
    if (!values.has(flag)) {
      throw new StackActionArgsError(`${flag} is required`);
    }
  }
  const databaseUrl = values.get('--database-url') ?? '';
  if (action === 'load-bundle') {
    return { action, databaseUrl, manifestPath: values.get('--manifest') ?? '' };
  }
  if (values.get('--queue') !== 'notify.deadlines') {
    throw new StackActionArgsError('--queue must be notify.deadlines');
  }
  return { action, databaseUrl, queue: 'notify.deadlines' };
}

/** Throws unless the URL is a postgres URL on localhost or 127.0.0.1 naming exactly citizenrun_e2e. */
export function assertSeededDatabaseUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new StackActionArgsError('--database-url is not a URL');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new StackActionArgsError('--database-url must be a postgres URL');
  }
  if (!LOCAL_HOSTS.has(parsed.hostname)) {
    throw new StackActionArgsError('--database-url must name a database on localhost or 127.0.0.1');
  }
  if (HOST_OVERRIDE_PARAMS.some((name) => parsed.searchParams.has(name))) {
    throw new StackActionArgsError(
      '--database-url must not carry a host, hostaddr or port query parameter',
    );
  }
  if (decodeURIComponent(parsed.pathname.slice(1)) !== SEEDED_DATABASE_NAME) {
    throw new StackActionArgsError('--database-url must name the seeded stack database');
  }
}

/** Throws unless the path is absolute, ends with /full/manifest.json and lies outside the repository. */
export function assertManifestOutsideRepo(manifestPath: string, repoRoot: string): void {
  if (!isAbsolute(manifestPath)) {
    throw new StackActionArgsError('--manifest must be an absolute path');
  }
  if (!manifestPath.endsWith(MANIFEST_SUFFIX)) {
    throw new StackActionArgsError('--manifest must end with /full/manifest.json');
  }
  if (!relative(resolve(repoRoot), resolve(manifestPath)).startsWith('..')) {
    throw new StackActionArgsError('--manifest must lie outside the repository');
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms);
  });
}

function seededMediaBucket(): Bucket {
  return {
    client: createS3Client({
      endpoint: SEEDED_MEDIA_BUCKET.endpoint,
      region: SEEDED_MEDIA_BUCKET.region,
      accessKeyId: SEEDED_MEDIA_BUCKET.accessKeyId,
      secretAccessKey: SEEDED_MEDIA_BUCKET.secretAccessKey,
      forcePathStyle: SEEDED_MEDIA_BUCKET.forcePathStyle,
    }),
    bucket: SEEDED_MEDIA_BUCKET.name,
  };
}

/** A send-only pg-boss as the API builds it (no supervision, schedules or migration). */
async function startBoss(databaseUrl: string): Promise<PgBoss> {
  const boss = new PgBoss({
    connectionString: databaseUrl,
    supervise: false,
    schedule: false,
    migrate: false,
    max: POOL_MAX,
    application_name: APPLICATION_NAME,
  });
  // An unhandled `error` event would end the process; the error surfaces through the failed call.
  boss.on('error', () => undefined);
  await boss.start();
  return boss;
}

async function stopBoss(boss: PgBoss): Promise<void> {
  // pg-boss 12's stop() resolves once the instance has stopped; it has no `wait` option.
  await boss.stop({ graceful: true, timeout: BOSS_STOP_TIMEOUT_MS }).catch(() => undefined);
}

async function loadFromDisk(
  action: Extract<StackAction, { action: 'load-bundle' }>,
  now: () => Date,
): Promise<StackActionResult> {
  const pool = createPool(action.databaseUrl, {
    max: POOL_MAX,
    applicationName: APPLICATION_NAME,
  });
  const db = createWorkerDb(pool);
  let boss: PgBoss | null = null;
  try {
    const manifest = await diskReader(action.manifestPath).readManifest(ROOT_MANIFEST);
    const existing = await pool.query('select 1 from data_bundles where version = $1', [
      manifest.version,
    ]);
    if (existing.rowCount !== null && existing.rowCount > 0) {
      throw new StackActionRefusedError('version exists');
    }
    boss = await startBoss(action.databaseUrl);
    const enqueue = createEnqueue(boss);
    const media = createMediaAssetWriter(mediaObjectStore(seededMediaBucket()));
    const run = async (): Promise<StackActionResult> => {
      const bundleId = await db.transaction((tx) =>
        insertLoadingBundle(tx, { version: manifest.version, kind: 'full' }),
      );
      if (bundleId === null) {
        throw new StackActionRefusedError('version exists');
      }
      const result = await loadBundle(db, diskReader(action.manifestPath), ROOT_MANIFEST, {
        bundleId,
        approved: false,
        now: now(),
        enqueue,
        media,
      });
      return {
        action: 'load-bundle',
        bundleId,
        version: manifest.version,
        status: result.status,
        gates: result.stats.gates,
        holds: result.stats.holds,
        deadlineNotices: result.stats.notices?.deadline_changed ?? 0,
      };
    };
    for (let attempt = 0; attempt <= LOCK_RETRIES; attempt += 1) {
      const locked = await withCivicLock(db, run);
      if (locked.ran) {
        return locked.value;
      }
      if (attempt < LOCK_RETRIES) {
        await delay(LOCK_RETRY_MS);
      }
    }
    throw new StackActionRefusedError('civic lock busy');
  } finally {
    if (boss !== null) {
      await stopBoss(boss);
    }
    await pool.end().catch(() => undefined);
  }
}

async function sendDeadlinesJob(
  action: Extract<StackAction, { action: 'send-job' }>,
): Promise<StackActionResult> {
  const boss = await startBoss(action.databaseUrl);
  try {
    const enqueue = createEnqueue(boss);
    let jobId = await enqueue(action.queue, {});
    if (jobId === null) {
      // The queue's policy refused the send while another such job waits.
      await delay(SEND_RETRY_MS);
      jobId = await enqueue(action.queue, {});
    }
    if (jobId === null) {
      throw new StackActionRefusedError('send refused');
    }
    return { action: 'send-job', queue: action.queue, jobId };
  } finally {
    await stopBoss(boss);
  }
}

/** Runs one action against the seeded stack; the caller has checked the database and the manifest. */
export async function runStackAction(
  action: StackAction,
  now: () => Date,
): Promise<StackActionResult> {
  return action.action === 'load-bundle' ? loadFromDisk(action, now) : sendDeadlinesJob(action);
}

/** The repository root: four levels above this folder, never the working directory. */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

function errorLine(kind: string, message: string): string {
  return `${JSON.stringify({ error: kind, message })}\n`;
}

/** CLI: 0 done, 2 an argument error, 3 a refusal, 4 any other error. */
export async function main(argv: readonly string[]): Promise<number> {
  let action: StackAction;
  try {
    action = parseStackActionArgs(argv);
    assertSeededDatabaseUrl(action.databaseUrl);
    if (action.action === 'load-bundle') {
      assertManifestOutsideRepo(action.manifestPath, REPO_ROOT);
    }
  } catch (error) {
    if (error instanceof StackActionArgsError) {
      process.stdout.write(errorLine(error.name, error.message));
      return EXIT_ARGS;
    }
    throw error;
  }
  try {
    const result = await runStackAction(action, () => new Date());
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return EXIT_DONE;
  } catch (error) {
    if (error instanceof StackActionRefusedError) {
      process.stdout.write(errorLine(error.name, error.message));
      return EXIT_REFUSED;
    }
    // The class name only: a driver or zod message can carry a URL or a value.
    const name = error instanceof Error ? error.name : 'Error';
    process.stdout.write(
      errorLine(/^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(name) ? name : 'Error', 'failed'),
    );
    return EXIT_ERROR;
  }
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  process.exitCode = await main(process.argv.slice(2));
}
