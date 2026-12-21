// The `wy-sos` capture tool, run by hand on the owner's machine (after
// `pnpm --filter @citizenrun/pipeline exec playwright install chromium` if Chromium is missing):
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/wy-sos-capture.ts <mode> ...
// Modes: `fixtures --out <dir>` (the adapter's saved sample and the codes file of every election
// year cycle searched) and `check-links` (the status of the Search Contributions page). Test and
// capture code only: no command imports it. Every export is pressed on the page's own controls in
// the pipeline's form session, with the project's user agent and every rule of the crawl policy;
// the files are read in memory, redacted in memory, and only the redacted cut is written. No agency
// is contacted (D-415 row 5).
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'csv-parse/sync';
import { createLogger } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import { loadSources } from '../../lib/data-files.ts';
import { openFormSession, pacing } from '../../lib/fetch/form-export.ts';
import type { FormSession } from '../../lib/fetch/form-export.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  WY_DATASET_ID,
  WY_DOWNLOAD_TIMEOUT_MS,
  WY_EXPORT_CONTROL,
  WY_EXPORT_VISIBLE_TIMEOUT_MS,
  WY_MAX_BYTES,
  WY_RECIPIENT_TYPES,
  WY_SEARCH_PAGE,
  wyCyclesThrough,
  wySearchSteps,
} from './wy-sos.ts';

export const SOURCE_IDS = ['wy-sos-cf'] as const;

const ROWS_MAX = 20;
const HOME_BUCKET = 'data';

/** The fixture files `fixtures` writes, each with its sidecar. */
export const WY_FIXTURE_NAMES = ['export.txt', 'codes.json'] as const;

/** The columns whose values are counted in the codes file: never a name, address or figure. */
const CODE_COLUMNS = ['Recipient Type', 'Contribution Type', 'Filing Status'] as const;

/** On every row these columns take fixture values: the contributor's columns are never read. */
const EVERY_ROW_VALUES: Readonly<Record<string, string>> = {
  'Contributor Name': 'FIXTURE CONTRIBUTOR',
  'City State Zip': 'FIXTURE CITY, WY 00000',
};

class CaptureUsageError extends Error {
  override readonly name = 'CaptureUsageError';
}

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

function fail(line: string): void {
  process.stderr.write(`${line}\n`);
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Every field quoted, as the site's export writes it; LF lines (a saved sample has no CR). */
function quoted(header: readonly string[], rows: readonly (readonly string[])[]): Buffer {
  const line = (cells: readonly string[]): string =>
    cells.map((value) => `"${value.replace(/"/gu, '""')}"`).join(',');
  return Buffer.from(`${[header, ...rows].map(line).join('\n')}\n`, 'utf8');
}

function sorted(counts: ReadonlyMap<string, number>): Record<string, number> {
  return Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

type CycleFile = { readonly cycle: number; readonly bytes: Uint8Array };

async function exportCycles(ctx: RunContext, session: FormSession): Promise<CycleFile[]> {
  const files: CycleFile[] = [];
  for (const cycle of wyCyclesThrough(ctx.today)) {
    const { bytes } = await session.exportAfterForm({
      pageUrl: WY_SEARCH_PAGE,
      state: 'WY',
      steps: wySearchSteps(cycle),
      exportSelector: WY_EXPORT_CONTROL,
      exportVisibleTimeoutMs: WY_EXPORT_VISIBLE_TIMEOUT_MS,
      downloadTimeoutMs: WY_DOWNLOAD_TIMEOUT_MS,
      maxBytes: WY_MAX_BYTES,
    });
    files.push({ cycle, bytes });
    print(`cycle ${String(cycle)}: ${String(bytes.length)} bytes`);
  }
  return files;
}

async function withSession<T>(
  ctx: RunContext,
  fetcher: PipelineFetcher,
  work: (session: FormSession) => Promise<T>,
): Promise<T> {
  const entry = (await loadSources()).find((item) => item.id === WY_DATASET_ID);
  if (entry === undefined || entry.forbidden || entry.link_only === true) {
    throw new CaptureUsageError(`${WY_DATASET_ID} is not cleared in the register`);
  }
  const session = await openFormSession(fetcher, ctx.log);
  try {
    return await work(session);
  } finally {
    print(`pacing ${JSON.stringify(pacing(session.requestLog()))}`);
    await session.close();
  }
}

type Table = { header: string[]; rows: string[][] };

function tableOf(bytes: Uint8Array): Table {
  const records: string[][] = parse(new TextDecoder('utf-8', { fatal: false }).decode(bytes), {
    bom: true,
    skip_empty_lines: true,
    relax_quotes: true,
    relax_column_count: true,
  });
  const [head = [], ...rows] = records;
  return { header: head.map((column) => column.trim()), rows };
}

/**
 * The cut: rows of a candidate and a candidate committee covering their contribution types and
 * filing statuses.
 */
function pick(table: Table): { rows: string[][]; filers: string[] } {
  const at = (row: readonly string[], column: string): string =>
    (row[table.header.indexOf(column)] ?? '').trim();
  const campaigns = table.rows.filter((row) =>
    WY_RECIPIENT_TYPES.has(at(row, 'Recipient Type').toUpperCase()),
  );
  const variety = new Map<string, { type: string; kinds: Set<string> }>();
  for (const row of campaigns) {
    const name = at(row, 'Recipient Name');
    const seen = variety.get(name) ?? { type: at(row, 'Recipient Type'), kinds: new Set() };
    seen.kinds.add(`${at(row, 'Contribution Type')}|${at(row, 'Filing Status')}`);
    variety.set(name, seen);
  }
  const ranked = [...variety].sort(
    (a, b) => b[1].kinds.size - a[1].kinds.size || (a[0] < b[0] ? -1 : 1),
  );
  const filers = [...new Set(ranked.map(([, seen]) => seen.type))]
    .map((type) => ranked.find(([, seen]) => seen.type === type)?.[0])
    .filter((name): name is string => name !== undefined)
    .slice(0, 2);
  const picked: string[][] = [];
  const kinds = new Set<string>();
  for (const row of campaigns) {
    const name = at(row, 'Recipient Name');
    const kind = `${name}|${at(row, 'Contribution Type')}|${at(row, 'Filing Status')}`;
    if (filers.includes(name) && !kinds.has(kind) && picked.length < ROWS_MAX) {
      kinds.add(kind);
      picked.push(row);
    }
  }
  return { rows: picked, filers };
}

async function captureFixtures(
  ctx: RunContext,
  out: string,
  fetcher: PipelineFetcher,
): Promise<void> {
  await mkdir(out, { recursive: true });
  const files = await withSession(ctx, fetcher, (session) => exportCycles(ctx, session));
  const fetchedAt = ctx.now.toISOString();
  const codes: Record<string, Map<string, number>> = {};
  const cycles: Record<string, { rows: number; bytes: number }> = {};
  let fullest: { file: CycleFile; table: Table } | null = null;
  for (const file of files) {
    const table = tableOf(file.bytes);
    for (const row of table.rows) {
      for (const column of CODE_COLUMNS) {
        const i = table.header.indexOf(column);
        const seen = codes[column] ?? new Map<string, number>();
        const value = i < 0 ? '(missing column)' : (row[i] ?? '').trim();
        seen.set(value, (seen.get(value) ?? 0) + 1);
        codes[column] = seen;
      }
    }
    cycles[String(file.cycle)] = { rows: table.rows.length, bytes: file.bytes.length };
    if (fullest === null || table.rows.length > fullest.table.rows.length) {
      fullest = { file, table };
    }
  }
  if (fullest === null) throw new CaptureUsageError('no file was exported');
  const { table, file } = fullest;
  const { rows, filers } = pick(table);
  const originals = new Set<string>();
  const written = rows.map((row) => {
    const outRow = [...row];
    for (const [column, value] of Object.entries(EVERY_ROW_VALUES)) {
      const i = table.header.indexOf(column);
      if (i < 0) continue;
      const original = (row[i] ?? '').trim();
      if (original.length >= 4 && original !== value) originals.add(original);
      outRow[i] = value;
    }
    return outRow;
  });
  const recipients = new Set(
    written.map((row) => (row[table.header.indexOf('Recipient Name')] ?? '').trim()),
  );
  // A row whose contributor is also a kept recipient (a candidate's own gift) is left out.
  const clean = written.filter((_, r) => {
    const original = (rows[r]?.[table.header.indexOf('Contributor Name')] ?? '').trim();
    return !recipients.has(original);
  });
  const bytes = quoted(table.header, clean);
  const text = bytes.toString('utf8');
  const left = [...originals].filter((value) => text.includes(value));
  if (left.length > 0) {
    throw new CaptureUsageError(`export: ${String(left.length)} original values remain`);
  }
  for (const name of await readdir(out)) {
    if (name.startsWith('zz-')) await rm(join(out, name));
  }
  await writeFixture(join(out, 'export.txt'), bytes, {
    url: WY_SEARCH_PAGE,
    fetchedAt,
    contentType: 'text/plain',
    originalSha256: sha256(file.bytes),
    transformations: [
      `cut to ${String(clean.length)} rows of the ${String(file.cycle)} election year cycle's export: recipients ${filers.join(' and ')}`,
      "redacted: every contributor's name and city, state and ZIP code replaced by fixture values",
      'recipients, recipient types, contribution types, dates, filing statuses and amounts as filed; CRLF lines written as LF',
    ],
  });
  await writeFixture(
    join(out, 'codes.json'),
    Buffer.from(
      `${JSON.stringify(
        {
          header: table.header,
          cycles,
          ...Object.fromEntries(
            Object.entries(codes).map(([column, counts]) => [column, sorted(counts)]),
          ),
        },
        null,
        2,
      )}\n`,
      'utf8',
    ),
    { url: WY_SEARCH_PAGE, fetchedAt, contentType: 'application/json' },
  );
  print(`wrote ${String(WY_FIXTURE_NAMES.length)} fixtures: ${String(clean.length)} rows`);
}

async function checkLinks(ctx: RunContext, fetcher: PipelineFetcher): Promise<void> {
  await withSession(ctx, fetcher, async (session) => {
    const page = await session.readDocument({
      url: WY_SEARCH_PAGE,
      state: 'WY',
      maxBytes: 5_000_000,
    });
    print(`${String(page.status)} ${WY_SEARCH_PAGE}`);
  });
}

/** Runs one mode; 2 on a usage error, a refused capture or the pipeline's home bucket. */
export async function runWySosCapture(argv: readonly string[]): Promise<number> {
  const [mode, ...rest] = argv;
  const outAt = rest.indexOf('--out');
  const out = outAt < 0 ? null : (rest[outAt + 1] ?? null);
  if (mode !== 'fixtures' && mode !== 'check-links') {
    fail('usage: wy-sos-capture.ts fixtures --out <dir> | check-links');
    return 2;
  }
  if (mode === 'fixtures' && out === null) {
    fail('fixtures needs --out <dir>');
    return 2;
  }
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("wy-sos-capture never uses the pipeline's home");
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
    if (mode === 'fixtures' && out !== null) {
      await captureFixtures(ctx, resolve(out), fetcher);
    } else {
      await checkLinks(ctx, fetcher);
    }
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
  process.exitCode = await runWySosCapture(process.argv.slice(2));
}
