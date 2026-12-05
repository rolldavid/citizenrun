// Captures the money fixtures, run by hand:
//   pnpm --filter @citizenrun/pipeline exec tsx testing/money-capture.ts <kind> ...
// Every request goes through the pipeline's fetcher with the project's user agent and every rule
// of the crawl policy. A raw filing or an `indiv` row is redacted in memory and only the redacted
// copy is written; unredacted bytes never reach the disk. The tool never uses the pipeline's home:
// it runs with a scratch bucket of its own, `DATA_BUCKET=capture-<name>`.
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../cli.ts';
import { loadEnv } from '../env.ts';
import { createDataBucket, dataBucketConfig } from '../lib/bucket.ts';
import { loadSources } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import { repoRoot } from '../lib/paths.ts';
import { createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { readZipSequential } from '../lib/zip-stream.ts';
import { deletePostedFiling, fetchPostedFiling, postedFilingUrl } from '../money/posted.ts';
import { loadFecMapping } from '../sources/fec-raw/mapping.ts';
import { writeFixture } from './money-fixtures.ts';
import { redactFecFiling, redactFecLines } from './money-redact.ts';

/** The pipeline's home bucket, which this tool never uses. */
const HOME_BUCKET = 'data';
const DEFAULT_MAX_ROWS = 50;
const BULK_MAX_BYTES = 4_000_000_000;

/** The tool's one message channel: a line on standard error. */
function fail(message: string): void {
  process.stderr.write(`${message}\n`);
}

/** A command line the tool cannot run. */
export class CaptureUsageError extends Error {
  override readonly name = 'CaptureUsageError';
}

export type CaptureArgs = { kind: string; flags: ReadonlyMap<string, string> };

/** `<kind> --name value ...`; every flag takes a value. */
export function parseCaptureArgs(argv: readonly string[]): CaptureArgs {
  const [kind, ...rest] = argv;
  if (kind === undefined) {
    throw new CaptureUsageError(
      'usage: money-capture.ts <filing|bulk-excerpt|csv-excerpt|indiv-excerpt> ...',
    );
  }
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i] ?? '';
    const value = rest[i + 1];
    if (!name.startsWith('--') || value === undefined) {
      throw new CaptureUsageError(`a flag needs a value: ${name}`);
    }
    flags.set(name.slice(2), value);
  }
  return { kind, flags };
}

function need(args: CaptureArgs, name: string): string {
  const value = args.flags.get(name);
  if (value === undefined) {
    throw new CaptureUsageError(`missing --${name}`);
  }
  return value;
}

function positiveInt(text: string, name: string): number {
  if (!/^[1-9]\d{0,9}$/.test(text)) {
    throw new CaptureUsageError(`--${name} is a positive integer`);
  }
  return Number(text);
}

function cycleOf(text: string): number {
  const cycle = positiveInt(text, 'cycle');
  if (cycle % 2 !== 0) {
    throw new CaptureUsageError('--cycle is an even year');
  }
  return cycle;
}

/** A source's URL for one cycle, from its `<yyyy>` and `<yy>` pattern. */
export function cycleUrl(entry: SourceEntry, cycle: number): string {
  return entry.url
    .replaceAll('<yyyy>', String(cycle))
    .replaceAll('<yy>', String(cycle % 100).padStart(2, '0'));
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function sourceEntry(id: string): Promise<SourceEntry & { fields: string[] }> {
  const entry = (await loadSources()).find((candidate) => candidate.id === id);
  if (entry?.fields === undefined) {
    throw new CaptureUsageError(`no verified field list for ${id} in data/sources.yaml`);
  }
  return { ...entry, fields: [...entry.fields] };
}

/** Reads `body` line by line, hashing every byte; `keep` decides each line until `max` are kept. */
async function linesOf(
  body: Readable,
  keep: (line: string, index: number) => boolean,
  max: number,
): Promise<{ kept: string[]; sha256: string }> {
  const hash = createHash('sha256');
  const kept: string[] = [];
  let rest = '';
  let index = 0;
  const decoder = new TextDecoder('utf-8');
  const take = (line: string): void => {
    if (kept.length < max && keep(line, index)) {
      kept.push(line);
    }
    index += 1;
  };
  for await (const chunk of body) {
    const bytes = chunk as Uint8Array;
    hash.update(bytes);
    const text = rest + decoder.decode(bytes, { stream: true });
    const parts = text.split('\n');
    rest = parts.pop() ?? '';
    for (const part of parts) {
      take(part.endsWith('\r') ? part.slice(0, -1) : part);
    }
  }
  rest += decoder.decode();
  if (rest !== '') {
    take(rest);
  }
  return { kept, sha256: hash.digest('hex') };
}

/** Streams a zip, hashing the whole download, and reads its first entry's lines. */
async function zipLines(
  ctx: RunContext,
  url: string,
  keep: (line: string) => boolean,
  max: number,
): Promise<{ kept: string[]; originalSha256: string }> {
  const read: { kept: string[] | null; sha256: string | null } = { kept: null, sha256: null };
  const result = await ctx.fetcher.stream(
    { url, class: 'dataset', maxBytes: BULK_MAX_BYTES },
    async (body) => {
      const hash = createHash('sha256');
      const tee = new PassThrough();
      body.on('data', (chunk: Uint8Array) => hash.update(chunk));
      body.on('error', (error) => tee.destroy(error));
      body.pipe(tee);
      await readZipSequential(tee, async (_name, open) => {
        if (read.kept === null) {
          read.kept = (await linesOf(open(), keep, max)).kept;
          return 'consume';
        }
        return 'skip';
      });
      read.sha256 = hash.digest('hex');
      return 'done';
    },
  );
  if (result.kind !== 'streamed' || read.kept === null || read.sha256 === null) {
    throw new CaptureUsageError(`the download did not complete: ${result.kind}`);
  }
  return { kept: read.kept, originalSha256: read.sha256 };
}

async function captureFiling(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const committeeId = need(args, 'committee');
  const fileNumber = positiveInt(need(args, 'file'), 'file');
  const out = need(args, 'out');
  const cutTo = args.flags
    .get('cut-to')
    ?.split(',')
    .filter((id) => id !== '');
  const req = { committeeId, fileNumber, filedOn: args.flags.get('filed-on') ?? null };
  const result = await fetchPostedFiling(ctx, req);
  if (result.kind !== 'ok') {
    throw new CaptureUsageError(`the filing was not fetched: ${result.kind}`);
  }
  try {
    const redacted = redactFecFiling(result.bytes, loadFecMapping(repoRoot()), {
      ...(cutTo === undefined ? {} : { cutToRecipients: cutTo }),
    });
    await writeFixture(out, redacted.bytes, {
      url: postedFilingUrl(fileNumber),
      fetchedAt: ctx.now.toISOString(),
      contentType: 'text/plain',
      originalSha256: sha256Hex(result.bytes),
      transformations: redacted.transformations,
    });
  } finally {
    await deletePostedFiling(ctx, req);
  }
}

async function captureBulkExcerpt(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const entry = await sourceEntry(need(args, 'dataset'));
  const cycle = cycleOf(need(args, 'cycle'));
  const out = need(args, 'out');
  const max = positiveInt(args.flags.get('max-rows') ?? String(DEFAULT_MAX_ROWS), 'max-rows');
  const committee = args.flags.get('committee');
  const other = args.flags.get('other');
  const cmteAt = entry.fields.indexOf('CMTE_ID');
  const otherAt = entry.fields.indexOf('OTHER_ID');
  const url = cycleUrl(entry, cycle);
  const { kept, originalSha256 } = await zipLines(
    ctx,
    url,
    (line) => {
      const values = line.split('|');
      return (
        (committee === undefined || values[cmteAt] === committee) &&
        (other === undefined || values[otherAt] === other)
      );
    },
    max,
  );
  const redacted = redactFecLines(kept, entry.fields);
  const filter = [
    committee === undefined ? null : `CMTE_ID ${committee}`,
    other === undefined ? null : `OTHER_ID ${other}`,
  ].filter((part) => part !== null);
  await writeFixture(out, new TextEncoder().encode(`${redacted.lines.join('\n')}\n`), {
    url,
    fetchedAt: ctx.now.toISOString(),
    contentType: 'text/plain',
    originalSha256,
    transformations: [
      ...redacted.transformations,
      `cut to the first ${String(kept.length)} rows${filter.length === 0 ? '' : ` with ${filter.join(' and ')}`}`,
    ],
  });
}

async function captureCsvExcerpt(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const entry = await sourceEntry(need(args, 'dataset'));
  const cycle = cycleOf(need(args, 'cycle'));
  const out = need(args, 'out');
  const [column = '', value = ''] = need(args, 'filter').split('=');
  const max = positiveInt(args.flags.get('max-rows') ?? String(DEFAULT_MAX_ROWS), 'max-rows');
  const at = entry.fields.indexOf(column);
  if (at < 0) {
    throw new CaptureUsageError('--filter names a column the verified field list lacks');
  }
  const url = cycleUrl(entry, cycle);
  let captured: { kept: string[]; sha256: string } | null = null;
  const result = await ctx.fetcher.stream(
    { url, class: 'dataset', maxBytes: BULK_MAX_BYTES },
    async (body) => {
      // A plain split is enough to pick rows; the kept lines are stored byte for byte.
      captured = await linesOf(
        body,
        (line, index) => index === 0 || (line.split(',')[at] ?? '').replaceAll('"', '') === value,
        max + 1,
      );
      return 'done';
    },
  );
  const lines = captured as { kept: string[]; sha256: string } | null;
  if (result.kind !== 'streamed' || lines === null) {
    throw new CaptureUsageError(`the download did not complete: ${result.kind}`);
  }
  await writeFixture(out, new TextEncoder().encode(`${lines.kept.join('\n')}\n`), {
    url,
    fetchedAt: ctx.now.toISOString(),
    contentType: 'text/csv',
    originalSha256: lines.sha256,
    transformations: [
      `cut to the header and the first ${String(lines.kept.length - 1)} rows whose ${column} is ${value}`,
    ],
  });
}

async function captureIndivExcerpt(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const entry = await sourceEntry('fec-indiv');
  const cycle = cycleOf(need(args, 'cycle'));
  const recipient = need(args, 'recipient');
  const out = need(args, 'out');
  const max = positiveInt(need(args, 'max-rows'), 'max-rows');
  const cmteAt = entry.fields.indexOf('CMTE_ID');
  const url = cycleUrl(entry, cycle);
  const { kept, originalSha256 } = await zipLines(
    ctx,
    url,
    (line) => line.split('|')[cmteAt] === recipient,
    max,
  );
  const redacted = redactFecLines(kept, entry.fields);
  await writeFixture(out, new TextEncoder().encode(`${redacted.lines.join('\n')}\n`), {
    url,
    fetchedAt: ctx.now.toISOString(),
    contentType: 'text/plain',
    originalSha256,
    transformations: [
      ...redacted.transformations,
      `cut to the first ${String(kept.length)} rows with CMTE_ID ${recipient}`,
    ],
  });
}

const KINDS: Readonly<Record<string, (ctx: RunContext, args: CaptureArgs) => Promise<void>>> = {
  filing: captureFiling,
  'bulk-excerpt': captureBulkExcerpt,
  'csv-excerpt': captureCsvExcerpt,
  'indiv-excerpt': captureIndivExcerpt,
};

/** Runs one capture; 2 on a usage error or when the bucket is the pipeline's home. */
export async function runCapture(argv: readonly string[]): Promise<number> {
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("money-capture never uses the pipeline's home");
    return 2;
  }
  let args: CaptureArgs;
  try {
    args = parseCaptureArgs(argv);
  } catch (error) {
    fail(error instanceof Error ? error.message : 'bad arguments');
    return 2;
  }
  const capture = KINDS[args.kind];
  if (capture === undefined) {
    fail(`unknown kind: ${args.kind}`);
    return 2;
  }
  const config = dataBucketConfig(env);
  const client = createS3Client(config);
  try {
    await ensureBucket(client, config.bucket);
  } finally {
    client.destroy();
  }
  const log = createLogger({ service: 'pipeline', level: env.LOG_LEVEL });
  const bucket = createDataBucket(config, { dryRun: false, log });
  const fetcher = await defaultCliDeps().makeFetcher(env, bucket, log);
  if (fetcher === null) {
    fail('the fetcher refused to start');
    return 2;
  }
  const ctx = createRunContext({ env, now: new Date(), bucket, fetcher, log });
  try {
    await capture(ctx, args);
  } catch (error) {
    if (error instanceof CaptureUsageError) {
      fail(error.message);
      return 2;
    }
    throw error;
  }
  return 0;
}

const entryPoint = process.argv[1];
if (entryPoint !== undefined && realpathSync(entryPoint) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runCapture(process.argv.slice(2));
}
