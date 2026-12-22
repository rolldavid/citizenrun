// The `ut-ltgov` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/ut-ltgov-capture.ts <mode> ...
// Modes: `fixtures --out <dir>` (the adapter's saved samples: a cut of the folder list, a cut of the
// run's latest report year's file and the codes file of every year) and `check-links` (the status
// of the search page and of the folder list's first page). Test and capture code only: no command
// imports it. Every request goes through the fetcher's `stream()` with the project's user agent and
// every rule of the crawl policy; the files are read in memory, redacted in memory, and only the
// redacted cut is written. No agency is contacted (D-415 row 5).
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  UT_CONTRIBUTION_TYPE,
  UT_DATASET_ID,
  UT_FILE_MAX_BYTES,
  UT_LIST_MAX_BYTES,
  UT_LIST_MAX_PAGES,
  UT_SEARCH_PAGE,
  parseUtFolderPage,
  readUtCsv,
  utFirstFileYear,
  utFolderIndex,
  utFolderListUrl,
  utNameKey,
  utOfficeForName,
  utOfficeOf,
  utYearFileUrl,
} from './ut-ltgov.ts';
import type { CsvCounts, UtFolder } from './ut-ltgov.ts';

export const SOURCE_IDS = ['ut-ltgov-cf'] as const;

const ROWS_MAX = 20;
const HOME_BUCKET = 'data';

/** The fixture files `fixtures` writes, each with its sidecar. */
export const UT_FIXTURE_NAMES = ['folders.html', 'report-year.csv', 'codes.json'] as const;

/** The columns whose values are counted in the codes file: never a name, address or figure. */
const CODE_COLUMNS = ['FILED', 'REPORT', 'TRAN_TYPE', 'INKIND', 'LOAN'] as const;

/** On every row these columns take fixture values: the file files no contributor class. */
const EVERY_ROW_VALUES: Readonly<Record<string, string>> = {
  NAME: 'Fixture Person',
  PURPOSE: '',
  ADDRESS1: '123 Fixture St',
  ADDRESS2: '',
  CITY: 'Testville',
  STATE: 'ZZ',
  ZIP: '00000',
  INKIND_COMMENTS: '',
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

function csvField(value: string): string {
  return /[",\r\n]/u.test(value) ? `"${value.replace(/"/gu, '""')}"` : value;
}

function csv(header: readonly string[], rows: readonly (readonly string[])[]): string {
  return `${[header, ...rows].map((cells) => cells.map(csvField).join(',')).join('\n')}\n`;
}

function sorted(counts: ReadonlyMap<string, number>): Record<string, number> {
  return Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function bump(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

/** One answer's bytes, through the fetcher's `stream()`; any other answer ends the capture. */
async function streamBytes(
  fetcher: PipelineFetcher,
  url: string,
  maxBytes: number,
): Promise<{ status: number; bytes: Buffer }> {
  let bytes = Buffer.alloc(0);
  const result = await fetcher.stream(
    { url, class: 'dataset', state: 'UT', maxBytes, transientStream: true },
    async (body) => {
      const chunks: Buffer[] = [];
      for await (const chunk of body as AsyncIterable<Buffer>) chunks.push(chunk);
      bytes = Buffer.concat(chunks);
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    throw new CaptureUsageError(`${UT_DATASET_ID}: ${result.kind} for a request`);
  }
  return { status: result.status, bytes };
}

async function cleared(): Promise<void> {
  const entry = (await loadSources()).find((item) => item.id === UT_DATASET_ID);
  if (entry === undefined || entry.forbidden || entry.link_only === true) {
    throw new CaptureUsageError(`${UT_DATASET_ID} is not cleared in the register`);
  }
}

// ---------------------------------------------------------------------------------------------
// The fixtures mode

type Page = { readonly html: string; readonly folders: UtFolder[] };

async function readFolderList(fetcher: PipelineFetcher, year: number): Promise<Page[]> {
  const pages: Page[] = [];
  for (let page = 1; page <= UT_LIST_MAX_PAGES; page += 1) {
    const { bytes } = await streamBytes(fetcher, utFolderListUrl(year, page), UT_LIST_MAX_BYTES);
    const html = bytes.toString('utf8');
    const parsed = parseUtFolderPage(html, page);
    pages.push({ html, folders: parsed.folders });
    if (!parsed.hasNext) return pages;
  }
  throw new CaptureUsageError('the folder list is longer than UT_LIST_MAX_PAGES');
}

type Table = { header: string[]; rows: string[][] };

async function readYear(bytes: Buffer, counts: CsvCounts): Promise<Table> {
  const table: Table = { header: [], rows: [] };
  await readUtCsv(
    Readable.from([bytes]),
    counts,
    (header) => {
      table.header = [...header];
      return null;
    },
    (record) => {
      table.rows.push([...record]);
    },
  );
  return table;
}

/**
 * The folder list's rows of the chosen names, inside the first page's table: the page's head and
 * header row, the folder rows of every chosen name key, and a pager with no next page.
 */
function cutList(first: string, pages: readonly Page[], keys: ReadonlySet<string>): string {
  const start = first.search(/<tbody>/iu);
  const head = start < 0 ? '' : first.slice(0, start + '<tbody>'.length);
  const rows: string[] = [];
  for (const page of pages) {
    const body = /<tbody>([\s\S]*?)<\/tbody>/iu.exec(page.html)?.[1] ?? '';
    for (const row of body.split(/(?=<tr[\s>])/iu)) {
      const folder = parseUtFolderPage(row, 0).folders[0];
      if (folder !== undefined && keys.has(utNameKey(folder.name))) rows.push(row.trimEnd());
    }
  }
  return `${head}\n${rows.join('\n')}\n        </tbody>\n        <tfoot>\n            <tr><th colspan="19">1&nbsp;</th></tr>\n        </tfoot>\n    </table>\n`;
}

type Choice = { readonly key: string; readonly group: string };

/**
 * The names the cut keeps: one candidate of each chamber and one statewide candidate whose office
 * the folders settle, and one name whose folders give two offices, each with the most kinds of row.
 */
function choose(table: Table, year: number, index: ReturnType<typeof utFolderIndex>): Choice[] {
  const at = (row: readonly string[], column: string): string =>
    (row[table.header.indexOf(column)] ?? '').trim();
  const kinds = new Map<string, Set<string>>();
  for (const row of table.rows) {
    const key = utNameKey(at(row, 'PCC'));
    const seen = kinds.get(key) ?? new Set<string>();
    seen.add(`${at(row, 'TRAN_TYPE')}|${at(row, 'INKIND')}|${at(row, 'LOAN')}|${at(row, 'FILED')}`);
    kinds.set(key, seen);
  }
  const groupOf = (key: string): string => {
    const office = utOfficeForName(index, key, year);
    if (office === null) return (index.get(key)?.length ?? 0) > 0 ? 'two_offices' : 'no_folder';
    const covered = utOfficeOf(office.officeText);
    return covered === null ? 'other' : (covered.chamber ?? 'statewide');
  };
  const chosen: Choice[] = [];
  for (const group of ['house', 'senate', 'statewide', 'two_offices']) {
    const best = [...kinds]
      .filter(([key]) => groupOf(key) === group)
      .sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1))[0];
    if (best !== undefined) chosen.push({ key: best[0], group });
  }
  return chosen;
}

/** The cut: up to five rows of each chosen name, one of each kind first. */
function pick(table: Table, chosen: readonly Choice[]): string[][] {
  const at = (row: readonly string[], column: string): string =>
    (row[table.header.indexOf(column)] ?? '').trim();
  const picked: string[][] = [];
  for (const { key } of chosen) {
    const rows = table.rows.filter((row) => utNameKey(at(row, 'PCC')) === key);
    const kinds = new Set<string>();
    const mine: string[][] = [];
    for (const row of rows) {
      const kind = `${at(row, 'TRAN_TYPE')}|${at(row, 'INKIND')}|${at(row, 'LOAN')}|${at(row, 'FILED')}`;
      if (!kinds.has(kind)) {
        kinds.add(kind);
        mine.push(row);
      }
    }
    for (const row of rows) {
      if (mine.length >= 5) break;
      if (!mine.includes(row) && at(row, 'TRAN_TYPE') === UT_CONTRIBUTION_TYPE) mine.push(row);
    }
    picked.push(...mine.slice(0, 5));
  }
  return picked.slice(0, ROWS_MAX);
}

/** The redacted copy of each row, and every original value the redaction removed. */
function redact(
  table: Table,
  rows: readonly string[][],
): { written: string[][]; perRow: Set<string>[] } {
  const perRow: Set<string>[] = [];
  const index = (column: string): number => table.header.indexOf(column);
  const ids = new Map<string, string>();
  rows.forEach((row, r) =>
    ids.set((row[index('TRAN_ID')] ?? '').trim(), `FIXTURE-${String(r + 1)}`),
  );
  const written = rows.map((row) => {
    const out = [...row];
    const removed = new Set<string>();
    perRow.push(removed);
    for (const [column, value] of Object.entries(EVERY_ROW_VALUES)) {
      const i = index(column);
      if (i < 0) continue;
      const original = (row[i] ?? '').trim();
      if (original !== '' && original !== value && original.length >= 4) removed.add(original);
      out[i] = value;
    }
    const id = index('TRAN_ID');
    out[id] = ids.get((row[id] ?? '').trim()) ?? '';
    const amends = index('AMENDS');
    out[amends] = ids.get((row[amends] ?? '').trim()) ?? '';
    return out;
  });
  return { written, perRow };
}

/** The cut with every row left out whose removed value still appears in the written file. */
function redactUntilClean(table: Table, rows: readonly string[][]): { text: string; kept: number } {
  let cut = [...rows];
  for (;;) {
    const { written, perRow } = redact(table, cut);
    const text = csv(table.header, written);
    const leaking = new Set(
      perRow.flatMap((values, i) => ([...values].some((value) => text.includes(value)) ? [i] : [])),
    );
    if (leaking.size === 0) return { text, kept: written.length };
    cut = cut.filter((_, i) => !leaking.has(i));
  }
}

async function captureFixtures(
  ctx: RunContext,
  out: string,
  fetcher: PipelineFetcher,
): Promise<void> {
  await cleared();
  await mkdir(out, { recursive: true });
  const lastYear = Number(ctx.today.slice(0, 4));
  const pages = await readFolderList(fetcher, lastYear);
  const folders = pages.flatMap((page) => page.folders);
  const index = utFolderIndex(folders);
  print(`folder list: ${String(pages.length)} pages, ${String(folders.length)} folders`);
  const fetchedAt = ctx.now.toISOString();
  const codes: Record<string, Map<string, number>> = {};
  const years: Record<
    string,
    { rows: number; bytes: number; malformedLines: number; csvErrors: number }
  > = {};
  const resolution = new Map<string, number>();
  let latest: { year: number; bytes: Buffer; table: Table } | null = null;
  for (let year = utFirstFileYear(); year <= lastYear; year += 1) {
    const { bytes } = await streamBytes(fetcher, utYearFileUrl(year), UT_FILE_MAX_BYTES);
    const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
    const table = await readYear(bytes, counts);
    years[String(year)] = {
      rows: table.rows.length,
      bytes: bytes.length,
      malformedLines: counts.malformed,
      csvErrors: counts.csvErrors,
    };
    for (const row of table.rows) {
      for (const column of CODE_COLUMNS) {
        const i = table.header.indexOf(column);
        const seen = codes[column] ?? new Map<string, number>();
        bump(seen, i < 0 ? '(missing column)' : (row[i] ?? '').trim());
        codes[column] = seen;
      }
      const amends = (row[table.header.indexOf('AMENDS')] ?? '').trim();
      bump(
        codes.AMENDS ?? (codes.AMENDS = new Map<string, number>()),
        amends === '' ? '(empty)' : '(names a transaction)',
      );
      if ((row[table.header.indexOf('TRAN_TYPE')] ?? '').trim() === UT_CONTRIBUTION_TYPE) {
        const key = utNameKey(row[table.header.indexOf('PCC')] ?? '');
        const office = utOfficeForName(index, key, year);
        bump(
          resolution,
          office === null
            ? (index.get(key)?.length ?? 0) > 0
              ? 'two_offices'
              : 'no_folder'
            : 'office',
        );
      }
    }
    if (table.rows.length > 0) latest = { year, bytes, table };
    print(`year ${String(year)}: ${String(table.rows.length)} rows`);
  }
  if (latest === null) throw new CaptureUsageError('no year file held a row');
  const chosen = choose(latest.table, latest.year, index);
  const { text, kept } = redactUntilClean(latest.table, pick(latest.table, chosen));
  // Saved with LF lines, as the repository stores text; the tests send CRLF as the site does.
  const list = cutList(pages[0]?.html ?? '', pages, new Set(chosen.map((c) => c.key)));
  for (const name of await readdir(out)) {
    if (name.startsWith('zz-')) await rm(join(out, name));
  }
  const offices = new Map<string, number>();
  for (const folder of folders) bump(offices, folder.officeText ?? '(no office)');
  await writeFixture(join(out, 'folders.html'), Buffer.from(list.replace(/\r\n/gu, '\n'), 'utf8'), {
    url: utFolderListUrl(lastYear, 1),
    fetchedAt,
    contentType: 'text/html',
    originalSha256: sha256(Buffer.from(pages[0]?.html ?? '', 'utf8')),
    transformations: [
      `cut to the ${String(chosen.length)} candidates of the report-year cut, from ${String(pages.length)} pages, under the first page's head`,
      'redacted: none: the list names candidates, their offices and report totals only',
      'pager replaced by a single page',
    ],
  });
  await writeFixture(join(out, 'report-year.csv'), Buffer.from(text, 'utf8'), {
    url: utYearFileUrl(latest.year),
    fetchedAt,
    contentType: 'text/csv',
    originalSha256: sha256(latest.bytes),
    transformations: [
      `cut to ${String(kept)} rows of the ${String(latest.year)} file: ${chosen.map((c) => c.group).join(', ')}`,
      "redacted: every contributor's or payee's name, address and purpose replaced by fixture values",
      'transaction ids replaced by FIXTURE-<n>; candidates, reports, types, flags, dates and amounts as filed',
    ],
  });
  await writeFixture(
    join(out, 'codes.json'),
    Buffer.from(
      `${JSON.stringify(
        {
          fileYear: latest.year,
          years,
          ...Object.fromEntries(
            Object.entries(codes).map(([column, counts]) => [column, sorted(counts)]),
          ),
          folderOffices: sorted(offices),
          contributionRowsByFiler: sorted(resolution),
        },
        null,
        2,
      )}\n`,
      'utf8',
    ),
    { url: UT_SEARCH_PAGE, fetchedAt, contentType: 'application/json' },
  );
  print(`wrote ${String(UT_FIXTURE_NAMES.length)} fixtures: ${String(kept)} rows`);
}

// ---------------------------------------------------------------------------------------------
// The check-links mode

async function checkLinks(ctx: RunContext, fetcher: PipelineFetcher): Promise<void> {
  await cleared();
  for (const url of [UT_SEARCH_PAGE, utFolderListUrl(Number(ctx.today.slice(0, 4)), 1)]) {
    const { status } = await streamBytes(fetcher, url, UT_LIST_MAX_BYTES);
    print(`${String(status)} ${url}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The command

/** Runs one mode; 2 on a usage error, a refused capture or the pipeline's home bucket. */
export async function runUtLtgovCapture(argv: readonly string[]): Promise<number> {
  const [mode, ...rest] = argv;
  const outAt = rest.indexOf('--out');
  const out = outAt < 0 ? null : (rest[outAt + 1] ?? null);
  if (mode !== 'fixtures' && mode !== 'check-links') {
    fail('usage: ut-ltgov-capture.ts fixtures --out <dir> | check-links');
    return 2;
  }
  if (mode === 'fixtures' && out === null) {
    fail('fixtures needs --out <dir>');
    return 2;
  }
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("ut-ltgov-capture never uses the pipeline's home");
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
  } finally {
    await fetcher.close();
  }
  return 0;
}

const entryPoint = process.argv[1];
if (entryPoint !== undefined && realpathSync(entryPoint) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runUtLtgovCapture(process.argv.slice(2));
}
