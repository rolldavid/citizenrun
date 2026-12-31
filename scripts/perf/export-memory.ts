// What the export of a large account needs of the worker:
//   tsx scripts/perf/export-memory.ts --server-url <postgres url> [--messages <n>] [--follows <n>]
//     [--files <n>] [--out <file>]
// Makes a database and buckets of its own with two made-up accounts, a small and a large one, starts the
// built API and worker (pnpm build:services) on them, and asks for the export of each as the app does.
// The memory is what the system gives the worker's process, looked at up to twenty times a second: at
// rest, during the small export and during the large one. An export names the files of chats and does not
// hold them. The finished file is fetched and counted, so a measurement is of a whole export. Writes a
// table to GITHUB_STEP_SUMMARY, or to the terminal, and exits 1 when an export failed or passed a limit of
// the job or of the worker's machine.
// Everything it asks has to be on this machine. Importing this file runs nothing.
import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { appendFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  DeleteBucketCommand,
  DeleteObjectsCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { createPool, runMigrations } from '@citizenrun/db';
import {
  DataExportStatusSchema,
  DataExportViewSchema,
  ExportDownloadSchema,
  ExportFileSchema,
  newId,
} from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { QUEUE_OPTIONS } from '../../apps/worker/src/queue-options.ts';
import { ensureClassifierFiles, stackEnv } from '../e2e-stack.ts';
import { repoRoot } from '../lib/repo-root.ts';
import { FULL_ACCOUNT, fillAccount } from './full-account.ts';
import type { AccountSize, FilledAccount } from './full-account.ts';

const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1']);
const READY_LIMIT_MS = 120_000;
/** The worker's first jobs are done and its memory no longer moves. */
const REST_MS = 20_000;
const LOOK_EVERY_MS = 50;
const ASK_EVERY_MS = 250;
const MB = 1_024 * 1_024;
const SMALL: AccountSize = { follows: 10, messages: 20, files: 2, chats: 2 };
export const EXPORT_LIMITS = {
  /** The memory of the worker's machine. */
  memoryMb: 3 * 1_024,
  /** The time after which the job is given up. */
  seconds: QUEUE_OPTIONS['account.export'].queue.expireInSeconds,
} as const;
const USAGE =
  'usage: tsx scripts/perf/export-memory.ts --server-url <postgres url> [--messages <n>] [--follows <n>] [--files <n>] [--out <file>]';

export type ExportArgs = { serverUrl: string; size: AccountSize; out: string | null };

/** A bad argument; its message names the flag and never repeats a value. */
export class ExportArgsError extends Error {}

export function parseExportArgs(argv: readonly string[]): ExportArgs {
  const given = new Map<string, string>();
  for (let at = 0; at < argv.length; at += 2) {
    const [flag, value] = [argv[at] ?? '', argv[at + 1]];
    if (!['--server-url', '--messages', '--follows', '--files', '--out'].includes(flag)) {
      throw new ExportArgsError('unknown argument');
    }
    if (value === undefined) {
      throw new ExportArgsError(`${flag} needs a value`);
    }
    given.set(flag, value);
  }
  const count = (flag: string, otherwise: number, least: number, most: number): number => {
    const value = Number(given.get(flag) ?? otherwise);
    if (!Number.isInteger(value) || value < least || value > most) {
      throw new ExportArgsError(
        `${flag} takes a whole number from ${String(least)} to ${String(most)}`,
      );
    }
    return value;
  };
  const serverUrl = given.get('--server-url') ?? '';
  if (!URL.canParse(serverUrl) || !LOCAL_HOSTS.has(new URL(serverUrl).hostname)) {
    throw new ExportArgsError('--server-url takes the address of a server on this machine');
  }
  const size = {
    ...FULL_ACCOUNT,
    messages: count('--messages', FULL_ACCOUNT.messages, 200, 1_000_000),
    follows: count('--follows', FULL_ACCOUNT.follows, 200, 100_000),
    files: count('--files', FULL_ACCOUNT.files, 0, 10_000),
  };
  if (size.files > size.messages) {
    throw new ExportArgsError('--files cannot be more than --messages');
  }
  return { serverUrl, size, out: given.get('--out') ?? null };
}

export type ExportResult = {
  /** What the finished file holds. */
  held: { messages: number; follows: number; files: number };
  fileMb: number;
  /** The worker's own time with the job, and the time from the request until it was ready. */
  jobSeconds: number;
  readySeconds: number;
  /** The highest memory of the worker meanwhile. */
  memoryMb: number;
};
export type ExportReport = {
  asked: AccountSize;
  restMemoryMb: number;
  small: ExportResult;
  large: ExportResult;
};

/** The limits that were not kept, in words; none is a pass. */
export function missedExportLimits({ asked, small, large }: ExportReport): string[] {
  const missed: string[] = [];
  for (const [name, result] of Object.entries({ small, large })) {
    if (result.memoryMb > EXPORT_LIMITS.memoryMb) {
      missed.push(`${name} export: the worker needed ${String(result.memoryMb)} MB`);
    }
    if (Number.isNaN(result.jobSeconds)) {
      missed.push(`${name} export: the time of the job is not known`);
    } else if (result.jobSeconds > EXPORT_LIMITS.seconds) {
      missed.push(`${name} export: the job took ${String(result.jobSeconds)} s`);
    }
  }
  for (const what of ['messages', 'follows', 'files'] as const) {
    if (large.held[what] !== asked[what]) {
      missed.push(
        `large export: it holds ${String(large.held[what])} of ${String(asked[what])} ${what}`,
      );
    }
  }
  return missed;
}

export function exportMarkdown(report: ExportReport): string {
  const line = (cells: readonly (string | number)[]): string => `| ${cells.join(' | ')} |`;
  const row = (name: string, { held, ...result }: ExportResult): string =>
    line([
      name,
      held.messages.toLocaleString('en-US'),
      held.follows.toLocaleString('en-US'),
      held.files,
      result.fileMb.toFixed(1),
      result.memoryMb,
      result.memoryMb - report.restMemoryMb,
      result.jobSeconds.toFixed(1),
      result.readySeconds.toFixed(1),
    ]);
  const missed = missedExportLimits(report);
  return [
    '## Export of a large account',
    '',
    line([
      'Export',
      'Messages',
      'Follows',
      'Files named',
      'Size, MB',
      'Highest memory of the worker, MB',
      'Above rest, MB',
      'Job, s',
      'From request to ready, s',
    ]),
    line(Array.from({ length: 9 }, () => '---')),
    row('small', report.small),
    row('large', report.large),
    '',
    `At rest the worker holds ${String(report.restMemoryMb)} MB. Its machine has ${String(EXPORT_LIMITS.memoryMb)} MB, and the job may take ${String(EXPORT_LIMITS.seconds)} s.`,
    '',
    missed.length === 0 ? 'All limits were kept.' : 'Not kept:',
    ...missed.map((each) => `- ${each}`),
    '',
  ].join('\n');
}

const execFileAsync = promisify(execFile);

/** Memory of a process as the system counts it, in MB. */
async function memoryMbOf(pid: number): Promise<number> {
  if (process.platform === 'linux') {
    const kb = /^VmRSS:\s+(\d+) kB$/m.exec(readFileSync(`/proc/${String(pid)}/status`, 'utf8'));
    return Number(kb?.[1]) / 1_024;
  }
  const { stdout } = await execFileAsync('ps', ['-o', 'rss=', '-p', String(pid)]);
  return Number(stdout.trim()) / 1_024;
}

/** Looks at the memory until it is ended; then gives the highest. */
function watchMemory(pid: number): () => Promise<number> {
  const watching = new AbortController();
  let highest = 0;
  const looking = (async () => {
    while (!watching.signal.aborted) {
      highest = Math.max(highest, await memoryMbOf(pid));
      await sleep(LOOK_EVERY_MS);
    }
  })();
  return async () => {
    watching.abort();
    await looking;
    return Math.round(highest);
  };
}

type Service = 'api' | 'worker';

function startService(service: Service, env: Record<string, string>): ChildProcess {
  const file = { api: 'apps/api/dist/server.js', worker: 'apps/worker/dist/main.js' }[service];
  // As in the image of the service; it says only what went wrong.
  return spawn(process.execPath, ['--enable-source-maps', join(repoRoot(), file)], {
    env,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
}

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const address = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  if (address === null || typeof address === 'string') {
    throw new Error('No port was given.');
  }
  return address.port;
}

/** Waits until the API and the worker behind it are up. */
async function waitUntilReady(baseUrl: string, services: readonly ChildProcess[]): Promise<void> {
  const deadline = Date.now() + READY_LIMIT_MS;
  while (Date.now() < deadline && services.every(({ exitCode }) => exitCode === null)) {
    const answer = await fetch(`${baseUrl}/readyz`).catch(() => null);
    if (answer?.ok === true) {
      return;
    }
    await sleep(500);
  }
  throw new Error('The API and the worker did not start.');
}

async function endService(service: ChildProcess): Promise<void> {
  if (service.exitCode === null) {
    const ended = new Promise((resolve) => service.once('exit', resolve));
    service.kill('SIGKILL');
    await ended;
  }
}

const BUCKETS = ['MEDIA', 'DATA', 'BACKUPS', 'LEGAL'] as const;

/** The stack's settings with buckets named after this run, so no other stack's files are touched. */
function serviceEnv(role: Service, name: string): Record<string, string> {
  const env = stackEnv({ mode: 'seeded', role, base: process.env, reviewCode: null });
  for (const kind of BUCKETS) {
    if (env[`${kind}_BUCKET`] !== undefined) {
      env[`${kind}_BUCKET`] = `${name.replaceAll('_', '-')}-${kind.toLowerCase()}`;
    }
  }
  return env;
}

/** Makes the buckets of `env`; returns what removes them with all they hold. */
async function makeBuckets(env: Record<string, string>): Promise<() => Promise<void>> {
  const client = createS3Client({
    endpoint: env.MEDIA_ENDPOINT ?? '',
    region: env.MEDIA_REGION ?? '',
    accessKeyId: env.MEDIA_ACCESS_KEY_ID ?? '',
    secretAccessKey: env.MEDIA_SECRET_ACCESS_KEY ?? '',
    forcePathStyle: true,
  });
  const buckets = BUCKETS.map((kind) => env[`${kind}_BUCKET`] ?? '');
  for (const bucket of buckets) {
    await ensureBucket(client, bucket);
  }
  return async () => {
    for (const Bucket of buckets) {
      const { Contents = [] } = await client.send(new ListObjectsV2Command({ Bucket }));
      if (Contents.length > 0) {
        const Objects = Contents.map(({ Key }) => ({ Key }));
        await client.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects } }));
      }
      await client.send(new DeleteBucketCommand({ Bucket }));
    }
    client.destroy();
  };
}

/** What a finished file holds; the shape is the one the app promises. */
export function countHeld(text: string): ExportResult['held'] {
  const file = ExportFileSchema.parse(JSON.parse(text));
  const written = [...file.conversations.flatMap(({ messages }) => messages), ...file.roomMessages];
  return {
    messages: written.length,
    follows: file.follows.length,
    files: written.filter(({ attachment }) => attachment !== null).length,
  };
}

type Pool = ReturnType<typeof createPool>;

async function exportOf(
  { userId, token }: FilledAccount,
  { baseUrl, pool, workerPid }: { baseUrl: string; pool: Pool; workerPid: number },
): Promise<ExportResult> {
  const call = async (method: 'GET' | 'POST', path: string): Promise<unknown> => {
    const answer = await fetch(`${baseUrl}/v1/me/export${path}`, {
      method,
      headers: {
        Cookie: `os_session=${token}`,
        Origin: baseUrl,
        'X-OS-Client': 'web',
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(method === 'POST' ? { body: '{}' } : {}),
    });
    if (!answer.ok) {
      throw new Error(`${method} /v1/me/export${path} was answered with ${String(answer.status)}.`);
    }
    return answer.json();
  };
  const endWatch = watchMemory(workerPid);
  const start = performance.now();
  const { id } = DataExportViewSchema.parse(await call('POST', ''));
  let status = 'queued';
  while (status === 'queued' && performance.now() - start < EXPORT_LIMITS.seconds * 1_000) {
    await sleep(ASK_EVERY_MS);
    status = DataExportStatusSchema.parse(await call('GET', '')).export?.status ?? 'none';
  }
  const readySeconds = (performance.now() - start) / 1_000;
  const memoryMb = await endWatch();
  if (status !== 'ready') {
    throw new Error(`The export ended as ${status}.`);
  }
  // The job ends a moment after the export is ready.
  await sleep(2_000);
  const { rows } = await pool.query<{ seconds: string }>(
    `select extract(epoch from completed_on - started_on) as seconds from pgboss.job
     where name = 'account.export' and data->>'exportId' = $1 and state = 'completed'`,
    [id],
  );
  const { url } = ExportDownloadSchema.parse(await call('GET', '/download'));
  const text = await (await fetch(url)).text();
  if (!text.includes(userId)) {
    throw new Error('The file is not the export of this account.');
  }
  return {
    held: countHeld(text),
    fileMb: Buffer.byteLength(text) / MB,
    jobSeconds: Number(rows[0]?.seconds ?? Number.NaN),
    readySeconds,
    memoryMb,
  };
}

async function measure(args: ExportArgs): Promise<ExportReport> {
  await ensureClassifierFiles(repoRoot());
  const name = `perf_export_${newId().slice(-8)}`;
  const databaseUrl = new URL(args.serverUrl);
  databaseUrl.pathname = `/${name}`;
  const server = createPool(args.serverUrl, { max: 1 });
  const services: ChildProcess[] = [];
  let pool: Pool | null = null;
  let removeBuckets: (() => Promise<void>) | null = null;
  try {
    await server.query(`create database ${name}`);
    await runMigrations(databaseUrl.href);
    pool = createPool(databaseUrl.href, { max: 4 });
    const small = await fillAccount(pool, 'small', SMALL);
    const large = await fillAccount(pool, 'large', args.size);

    const port = await freePort();
    const baseUrl = `http://localhost:${String(port)}`;
    const envOf = (role: Service): Record<string, string> => ({
      ...serviceEnv(role, name),
      DATABASE_URL: databaseUrl.href,
      PORT: String(port),
      PUBLIC_URL: baseUrl,
      LOG_LEVEL: 'error',
    });
    removeBuckets = await makeBuckets(envOf('worker'));
    const worker = startService('worker', envOf('worker'));
    services.push(worker, startService('api', envOf('api')));
    await waitUntilReady(baseUrl, services);
    await sleep(REST_MS);

    const workerPid = worker.pid ?? 0;
    const restMemoryMb = Math.round(await memoryMbOf(workerPid));
    const running = { baseUrl, pool, workerPid };
    return {
      asked: args.size,
      restMemoryMb,
      small: await exportOf(small, running),
      large: await exportOf(large, running),
    };
  } finally {
    await Promise.all(services.map(endService));
    await removeBuckets?.();
    await pool?.end();
    await server.query(`drop database if exists ${name} with (force)`);
    await server.end();
  }
}

async function main(): Promise<number> {
  let args: ExportArgs;
  try {
    args = parseExportArgs(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof ExportArgsError)) {
      throw error;
    }
    process.stderr.write(`${error.message}\n${USAGE}\n`);
    return 2;
  }
  const report = await measure(args);
  if (args.out !== null) {
    writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`);
  }
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary === undefined || summary === '') {
    console.log(exportMarkdown(report));
  } else {
    appendFileSync(summary, exportMarkdown(report));
  }
  const missed = missedExportLimits(report);
  for (const line of missed) {
    console.error(`export: ${line}`);
  }
  return missed.length === 0 ? 0 : 1;
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
