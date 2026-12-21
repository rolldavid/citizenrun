// The `vt-sos` capture tool, run by hand on the owner's machine (after
// `pnpm --filter @citizenrun/pipeline exec playwright install chromium` if Chromium is missing):
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/vt-sos-capture.ts <mode> ...
// Modes: `fixtures --out <dir>` (the adapter's saved sample and the codes file of every filing
// year) and `check-links` (the status of the Download Data page). Test and capture code only: no
// command imports it. Every file is exported by pressing the page's own year controls in the
// pipeline's form session, with the project's user agent and every rule of the crawl policy; the
// files are read in memory, redacted in memory, and only the redacted cut is written. No agency is
// contacted (D-415 row 5).
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import { loadSources } from '../../lib/data-files.ts';
import { FormExportError, openFormSession, pacing } from '../../lib/fetch/form-export.ts';
import type { FormSession } from '../../lib/fetch/form-export.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { spellingKey } from '../../money/state/rows.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  VT_CANDIDATE_REGISTRATION,
  VT_DATASET_ID,
  VT_DOWNLOADS_PAGE,
  VT_DOWNLOAD_TIMEOUT_MS,
  VT_EXPORT_VISIBLE_TIMEOUT_MS,
  VT_FIRST_FILE_YEAR,
  VT_MAX_BYTES,
  vtExportSelector,
  columnsOf,
  vtOrganisationNamed,
  vtSosProfile,
  readVtCsv,
} from './vt-sos.ts';
import type { Columns, CsvCounts } from './vt-sos.ts';

export const SOURCE_IDS = ['vt-sos-cf'] as const;

const ROWS_MAX = 20;
const HOME_BUCKET = 'data';

/** The fixture files `fixtures` writes, each with its sidecar. */
export const VT_FIXTURE_NAMES = ['contributions.csv', 'codes.json'] as const;

/** The columns whose values are counted in the codes file: never a name, address or figure. */
const CODE_COLUMNS = [
  'Registration Type',
  'Transaction Type',
  'Transaction Subtype',
  'Contributor Type',
  'Election Type',
  'Amended',
] as const;

/** On an individual's row (and the candidate's own) these columns take fixture values. */
const INDIVIDUAL_VALUES: Readonly<Record<string, string>> = {
  'Contributor Last Name': 'Person',
  'Contributor First Name': 'Fixture',
};
/** On every row these columns are emptied or replaced; an organisation's name is kept as filed. */
const EVERY_ROW_VALUES: Readonly<Record<string, string>> = {
  'Contributor Address Line 1': '123 Fixture St',
  'Contributor Address Line 2': '',
  'Contributor Address City': 'Fixture City',
  'Contributor Address Zip Code': '00000',
  'Goods Donated/ Service Donated': '',
  'Transaction Comments': '',
};

function colsOf(header: readonly string[]): Columns {
  return columnsOf(header, []);
}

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

function csv(header: readonly string[], rows: readonly (readonly string[])[]): Buffer {
  return Buffer.from(
    `${[header, ...rows].map((cells) => cells.map(csvField).join(',')).join('\n')}\n`,
    'utf8',
  );
}

function sorted(counts: ReadonlyMap<string, number>): Record<string, number> {
  return Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** An organisation's name with case, punctuation and spacing removed: two spellings of one name share it. */
function nameKey(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9]+/gu, '');
}

type YearFile = { readonly year: number; readonly bytes: Uint8Array };

async function exportYears(ctx: RunContext, session: FormSession): Promise<YearFile[]> {
  const files: YearFile[] = [];
  const lastYear = Number(ctx.today.slice(0, 4));
  for (let year = VT_FIRST_FILE_YEAR; year <= lastYear; year += 1) {
    let bytes: Uint8Array;
    try {
      ({ bytes } = await session.exportAfterForm({
        pageUrl: VT_DOWNLOADS_PAGE,
        state: 'VT',
        steps: [],
        exportSelector: vtExportSelector(year),
        exportVisibleTimeoutMs: VT_EXPORT_VISIBLE_TIMEOUT_MS,
        downloadTimeoutMs: VT_DOWNLOAD_TIMEOUT_MS,
        maxBytes: VT_MAX_BYTES,
      }));
    } catch (error) {
      if (
        year === lastYear &&
        error instanceof FormExportError &&
        error.reason === 'control_missing'
      ) {
        print(`year ${String(year)}: not offered`);
        continue;
      }
      throw error;
    }
    files.push({ year, bytes });
    print(`year ${String(year)}: ${String(bytes.length)} bytes`);
  }
  return files;
}

async function withSession<T>(
  ctx: RunContext,
  fetcher: PipelineFetcher,
  work: (session: FormSession) => Promise<T>,
): Promise<T> {
  const entry = (await loadSources()).find((item) => item.id === VT_DATASET_ID);
  if (entry === undefined || entry.forbidden || entry.link_only === true) {
    throw new CaptureUsageError(`${VT_DATASET_ID} is not cleared in the register`);
  }
  const session = await openFormSession(fetcher, ctx.log);
  try {
    return await work(session);
  } finally {
    print(`pacing ${JSON.stringify(pacing(session.requestLog()))}`);
    await session.close();
  }
}

// ---------------------------------------------------------------------------------------------
// The fixtures mode

type Table = { header: string[]; rows: string[][] };

/** The file's header and, when `keep`, its rows; `onRow` sees every row with the header. */
async function readTable(
  bytes: Uint8Array,
  counts: CsvCounts,
  keep: boolean,
  onRow: (header: readonly string[], row: readonly string[]) => void,
): Promise<Table> {
  const table: Table = { header: [], rows: [] };
  await readVtCsv(
    bytes,
    counts,
    (header) => {
      table.header = [...header];
      return null;
    },
    (record) => {
      onRow(table.header, record);
      if (keep) table.rows.push([...record]);
    },
  );
  return table;
}

/**
 * The cut: rows of two candidates' committees covering their classes and transaction types, a
 * report filed twice where one is found, and one organisation filed under two spellings.
 */
function pick(table: Table): {
  rows: string[][];
  filers: string[];
  spelling: string | null;
  twice: boolean;
} {
  const at = (row: readonly string[], column: string): string =>
    (row[table.header.indexOf(column)] ?? '').trim();
  const candidates = table.rows.filter(
    (row) => at(row, 'Registration Type') === VT_CANDIDATE_REGISTRATION,
  );
  const variety = new Map<string, Set<string>>();
  for (const row of candidates) {
    const id = at(row, 'Filing Entity Id');
    const seen = variety.get(id) ?? new Set<string>();
    // Classes and sub types filed; the unclassified class counts for nothing.
    if (at(row, 'Contributor Type') !== '') seen.add(at(row, 'Contributor Type'));
    seen.add(`${at(row, 'Transaction Type')}|${at(row, 'Transaction Subtype')}`);
    variety.set(id, seen);
  }
  // Filers with a report filed twice come first, then by the variety of classes and sub types.
  const refiled = new Set<string>();
  const filedOn = new Map<string, Set<string>>();
  for (const row of candidates) {
    const key = `${at(row, 'Filing Entity Id')}|${at(row, 'Report Name')}`;
    const dates = filedOn.get(key) ?? new Set<string>();
    dates.add(at(row, 'Report Filed Date'));
    filedOn.set(key, dates);
    if (dates.size > 1) refiled.add(at(row, 'Filing Entity Id'));
  }
  const filers = [...variety]
    .sort(
      (a, b) =>
        Number(refiled.has(b[0])) - Number(refiled.has(a[0])) ||
        b[1].size - a[1].size ||
        (a[0] < b[0] ? -1 : 1),
    )
    .slice(0, 2)
    .map(([id]) => id);
  const picked: string[][] = [];
  const kinds = new Set<string>();
  for (const row of candidates) {
    const id = at(row, 'Filing Entity Id');
    const kind = `${id}|${at(row, 'Contributor Type')}|${at(row, 'Transaction Type')}|${at(row, 'Transaction Subtype')}`;
    if (filers.includes(id) && !kinds.has(kind) && picked.length < ROWS_MAX - 6) {
      kinds.add(kind);
      picked.push(row);
    }
  }
  // A report of one of the two filed twice: one row of each filing.
  const filings = new Map<string, Map<string, string[]>>();
  for (const row of candidates) {
    if (!filers.includes(at(row, 'Filing Entity Id'))) continue;
    const key = `${at(row, 'Filing Entity Id')}|${at(row, 'Report Name')}`;
    const byDate = filings.get(key) ?? new Map<string, string[]>();
    if (!byDate.has(at(row, 'Report Filed Date'))) byDate.set(at(row, 'Report Filed Date'), row);
    filings.set(key, byDate);
  }
  let twice = [...filings.values()].find((byDate) => byDate.size > 1);
  if (twice === undefined) {
    // Any candidate's report filed twice, when neither of the two has one.
    const anyFilings = new Map<string, Map<string, string[]>>();
    for (const row of candidates) {
      const key = `${at(row, 'Filing Entity Id')}|${at(row, 'Report Name')}`;
      const byDate = anyFilings.get(key) ?? new Map<string, string[]>();
      if (!byDate.has(at(row, 'Report Filed Date'))) byDate.set(at(row, 'Report Filed Date'), row);
      anyFilings.set(key, byDate);
    }
    twice = [...anyFilings.values()].find((byDate) => byDate.size > 1);
  }
  if (twice !== undefined) picked.push(...[...twice.values()].slice(0, 2));
  // One organisation under two spellings, from any candidate's committee.
  const spellings = new Map<string, Map<string, string[]>>();
  for (const row of candidates) {
    const source = at(row, 'Contributor Type');
    if (vtSosProfile.classes[source] !== 'organisation') continue;
    const name = at(row, 'Contributor Last Name');
    if (name === '' || !vtOrganisationNamed(row, colsOf(table.header))) continue;
    const forms = spellings.get(nameKey(name)) ?? new Map<string, string[]>();
    if (!forms.has(spellingKey(name))) forms.set(spellingKey(name), row);
    spellings.set(nameKey(name), forms);
  }
  const two = [...spellings].find(([, forms]) => forms.size > 1);
  if (two !== undefined) picked.push(...[...two[1].values()].slice(0, 2));
  return {
    rows: picked.slice(0, ROWS_MAX),
    filers,
    spelling: two === undefined ? null : two[0],
    twice: twice !== undefined,
  };
}

/** The redacted copy of each row, and every original value the redaction removed. */
function redact(
  table: Table,
  rows: readonly string[][],
): { written: string[][]; originals: Set<string>; perRow: Set<string>[] } {
  const originals = new Set<string>();
  const perRow: Set<string>[] = [];
  const index = (column: string): number => table.header.indexOf(column);
  const written = rows.map((row, r) => {
    const out = [...row];
    const removed = new Set<string>();
    perRow.push(removed);
    const source = (row[index('Contributor Type')] ?? '').trim();
    const category = vtSosProfile.classes[source];
    const personal = category === 'individual' || category === 'self' || category === undefined;
    const replace = (column: string, value: string): void => {
      const i = index(column);
      if (i < 0) return;
      const original = (row[i] ?? '').trim();
      if (original !== '' && original !== value && original.length >= 4) {
        originals.add(original);
        removed.add(original);
      }
      out[i] = value;
    };
    for (const [column, value] of Object.entries(EVERY_ROW_VALUES)) replace(column, value);
    if (personal) {
      for (const [column, value] of Object.entries(INDIVIDUAL_VALUES)) replace(column, value);
    } else if (!vtOrganisationNamed(row, colsOf(table.header))) {
      replace('Contributor Last Name', 'Fixture Organisation');
      replace('Contributor First Name', '');
    }
    replace('Transaction Id', `FIXTURE-${String(r + 1)}`);
    return out;
  });
  return { written, originals, perRow };
}

/**
 * The cut with every row left out whose removed value still appears in a kept field of the cut
 * (a candidate's own gift under the candidate's name, an employer that is also a donor), redacted.
 */
function redactUntilClean(
  table: Table,
  rows: readonly string[][],
): { text: string; written: string[][]; originals: Set<string>; left: number } {
  let cut = [...rows];
  for (;;) {
    const { written, originals, perRow } = redact(table, cut);
    const text = csv(table.header, written).toString('utf8');
    const leaking = new Set(
      perRow.flatMap((values, i) => ([...values].some((value) => text.includes(value)) ? [i] : [])),
    );
    if (leaking.size === 0) {
      return { text, written, originals, left: rows.length - cut.length };
    }
    cut = cut.filter((_, i) => !leaking.has(i));
  }
}

async function captureFixtures(
  ctx: RunContext,
  out: string,
  fetcher: PipelineFetcher,
): Promise<void> {
  await mkdir(out, { recursive: true });
  const files = await withSession(ctx, fetcher, (session) => exportYears(ctx, session));
  const fetchedAt = ctx.now.toISOString();
  const codes: Record<string, Map<string, number>> = {};
  const years: Record<
    string,
    { rows: number; bytes: number; malformedLines: number; csvErrors: number }
  > = {};
  let latest: { year: number; bytes: Uint8Array; table: Table } | null = null;
  // The cut comes from the newest file of a general election year the page offers.
  const lastYear = Math.max(...files.map((file) => file.year).filter((year) => year % 2 === 0));
  for (const file of files) {
    const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
    let rowCount = 0;
    const table = await readTable(file.bytes, counts, file.year === lastYear, (header, row) => {
      rowCount += 1;
      for (const column of CODE_COLUMNS) {
        const i = header.indexOf(column);
        const seen = codes[column] ?? new Map<string, number>();
        const value = i < 0 ? '(missing column)' : (row[i] ?? '').trim();
        seen.set(value, (seen.get(value) ?? 0) + 1);
        codes[column] = seen;
      }
    });
    years[String(file.year)] = {
      rows: rowCount,
      bytes: file.bytes.length,
      malformedLines: counts.malformed,
      csvErrors: counts.csvErrors,
    };
    if (file.year === lastYear) latest = { ...file, table };
  }
  if (latest === null) throw new CaptureUsageError('no file was exported');
  const { rows, filers, spelling, twice } = pick(latest.table);
  if (!twice) fail('contributions.csv: no report filed twice');
  if (spelling === null) fail('contributions.csv: no organisation filed under two spellings');
  const { written, originals, text, left: leftOut } = redactUntilClean(latest.table, rows);
  if (leftOut > 0)
    print(`left out ${String(leftOut)} rows whose removed values appear in kept fields`);
  const left = [...originals].filter((value) => text.includes(value));
  if (left.length > 0) {
    throw new CaptureUsageError(
      `contributions: ${String(left.length)} original values remain; nothing written`,
    );
  }
  for (const name of await readdir(out)) {
    if (name.startsWith('zz-')) await rm(join(out, name));
  }
  await writeFixture(join(out, 'contributions.csv'), Buffer.from(text, 'utf8'), {
    url: VT_DOWNLOADS_PAGE,
    fetchedAt,
    contentType: 'text/csv',
    originalSha256: sha256(latest.bytes),
    transformations: [
      `cut to ${String(written.length)} rows of the ${String(latest.year)} file: committees ${filers.join(' and ')}${twice ? ', a report filed twice' : ''}${spelling === null ? '' : ' and one organisation under two spellings'}`,
      "redacted: individuals' and candidates' own names replaced by fixture values; a non-individual's name filed with a given name or reading as personal replaced",
      'redacted: every address, city and ZIP code replaced by fixture values; goods donated and comments emptied',
      'transaction ids replaced by FIXTURE-<n>; filers, types, classes, reports, dates and amounts as filed; organisations keep their names',
    ],
  });
  await writeFixture(
    join(out, 'codes.json'),
    Buffer.from(
      `${JSON.stringify(
        {
          years,
          ...Object.fromEntries(
            Object.entries(codes).map(([column, counts]) => [column, sorted(counts)]),
          ),
        },
        null,
        2,
      )}\n`,
      'utf8',
    ),
    { url: VT_DOWNLOADS_PAGE, fetchedAt, contentType: 'application/json' },
  );
  print(`wrote ${String(VT_FIXTURE_NAMES.length)} fixtures: ${String(written.length)} rows`);
}

// ---------------------------------------------------------------------------------------------
// The check-links mode

async function checkLinks(ctx: RunContext, fetcher: PipelineFetcher): Promise<void> {
  await withSession(ctx, fetcher, async (session) => {
    const page = await session.readDocument({
      url: VT_DOWNLOADS_PAGE,
      state: 'VT',
      maxBytes: 5_000_000,
    });
    print(`${String(page.status)} ${VT_DOWNLOADS_PAGE}`);
  });
}

// ---------------------------------------------------------------------------------------------
// The command

/** Runs one mode; 2 on a usage error, a refused capture or the pipeline's home bucket. */
export async function runVtSosCapture(argv: readonly string[]): Promise<number> {
  const [mode, ...rest] = argv;
  const outAt = rest.indexOf('--out');
  const out = outAt < 0 ? null : (rest[outAt + 1] ?? null);
  if (mode !== 'fixtures' && mode !== 'check-links') {
    fail('usage: vt-sos-capture.ts fixtures --out <dir> | check-links');
    return 2;
  }
  if (mode === 'fixtures' && out === null) {
    fail('fixtures needs --out <dir>');
    return 2;
  }
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("vt-sos-capture never uses the pipeline's home");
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
  process.exitCode = await runVtSosCapture(process.argv.slice(2));
}
