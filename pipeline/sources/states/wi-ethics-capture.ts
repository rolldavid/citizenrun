// The `wi-ethics` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/wi-ethics-capture.ts <mode> ...
// Modes: `fixtures --out <dir> [--year <yyyy>]` (the adapter's saved samples: the state
// candidates' registrations, one month's contributions and the codes file of the year's months) and
// `check-links` (the status of the transactions page). Test and capture code only: no command
// imports it. Every download is read through the fetcher's `stream()` with the project's user agent
// and every rule of the crawl policy; the files are read in memory, redacted in memory, and only
// the redacted cut is written. No agency is contacted (D-415 row 5).
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Transform } from 'node:stream';
import type { Readable, TransformCallback } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createLogger, looksPersonal } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { spellingKey } from '../../money/state/rows.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  WI_COMMITTEES_MAX_BYTES,
  WI_COMMITTEES_URL,
  WI_COMMITTEE_COLUMNS,
  WI_DATASET_ID,
  WI_EXPORT_ROW_CAP,
  WI_MAX_BYTES,
  WI_TRANSACTIONS_PAGE,
  columnsOf,
  parseBallotEvents,
  readWiCsv,
  wiEthicsProfile,
  wiRegistrationOf,
  wiTransactionsUrl,
} from './wi-ethics.ts';
import type { CsvCounts, WiRegistration } from './wi-ethics.ts';

export const SOURCE_IDS = ['wi-ethics-cf'] as const;

const ROWS_MAX = 20;
const HOME_BUCKET = 'data';
/** The month the contributions cut is taken from, in the capture's year. */
const CUT_MONTH = 10;

/** The fixture files `fixtures` writes, each with its sidecar. */
export const WI_FIXTURE_NAMES = ['committees.csv', 'transactions.csv', 'codes.json'] as const;

/** The transaction columns whose values are counted in the codes file: never a name, address or figure. */
const CODE_COLUMNS = [
  'Contributor Entity Type',
  'Transaction Type',
  'Transaction Category',
  'Registrant Type',
] as const;

/** On every transaction these columns take fixture values; an organisation's name is kept as filed. */
const EVERY_ROW_VALUES: Readonly<Record<string, string>> = {
  ID: '',
  Comment: '',
  'Contributor Address 1': '123 Fixture St',
  'Contributor Address 2': '',
  'Contributor City': 'Fixture City',
  'Contributor Zip': '00000',
  'Payee Address 1': '123 Fixture St',
  'Payee Address 2': '',
  'Payee City': 'Fixture City',
  'Payee Zip': '00000',
  'Related Entity Address 1': '',
  'Related Entity Address 2': '',
  'Related Entity City': '',
  'Related Entity Zip': '',
  'Final Recipient Address 1': '',
  'Final Recipient Address 2': '',
  'Final Recipient City': '',
  'Final Recipient Zip': '',
  'Registrant Address': '123 Fixture St Fixture City, WI 00000',
};
/** On an individual's row (and any row of a class the profile lacks) these columns take fixture values. */
const INDIVIDUAL_VALUES: Readonly<Record<string, string>> = {
  'Contributor Entity ID (-> Related Payer Entity ID if applicable)': '0',
  'Contributor Name (-> Related Payer Name if applicable)': 'Fixture Person',
  'Contributor Occupation': 'Fixture',
};
/** On every registration these columns take fixture values. */
const COMMITTEE_VALUES: Readonly<Record<string, string>> = {
  'Registrant Address': '123 Fixture St Fixture City, WI 00000',
  'Registrant Email': '',
  'Registrant Phone': '',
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

type Table = { header: string[]; rows: string[][] };

/** One download read whole through the fetcher's stream: its table, digest and byte count. */
async function readDownload(
  ctx: RunContext,
  url: string,
  maxBytes: number,
  keep: boolean,
  onRow: (header: readonly string[], row: readonly string[]) => void,
): Promise<{ table: Table; sha256: string; bytes: number; records: number }> {
  const table: Table = { header: [], rows: [] };
  const hash = createHash('sha256');
  let bytes = 0;
  let records = 0;
  const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
  const result = await ctx.fetcher.stream(
    { url, class: 'dataset', state: 'WI', maxBytes },
    async (body: Readable) => {
      const tap = new Transform({
        transform(chunk: Buffer, _encoding, done: TransformCallback) {
          hash.update(chunk);
          bytes += chunk.length;
          done(null, chunk);
        },
      });
      body.pipe(tap);
      ({ records } = await readWiCsv(
        tap,
        counts,
        (header) => {
          table.header = [...header];
          return null;
        },
        (record) => {
          onRow(table.header, record);
          if (keep) table.rows.push([...record]);
        },
      ));
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    throw new CaptureUsageError(`download refused: ${result.kind}`);
  }
  return { table, sha256: hash.digest('hex'), bytes, records };
}

function monthRange(year: number, month: number, today: string): { from: string; to: string } {
  const from = `${String(year)}-${String(month).padStart(2, '0')}-01`;
  const last = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return { from, to: last < today ? last : today };
}

/**
 * The cut: rows of a legislative and a statewide candidate covering their classes and categories,
 * and one organisation filed under two spellings, from any covered candidate.
 */
function pick(
  table: Table,
  covered: ReadonlyMap<string, WiRegistration>,
): { rows: string[][]; filers: string[]; spelling: string | null } {
  const at = (row: readonly string[], column: string): string =>
    (row[table.header.indexOf(column)] ?? '').trim();
  const ofFiler = table.rows.filter((row) => covered.has(at(row, 'Registrant ID')));
  const variety = new Map<string, Set<string>>();
  for (const row of ofFiler) {
    const id = at(row, 'Registrant ID');
    const seen = variety.get(id) ?? new Set<string>();
    seen.add(`${at(row, 'Contributor Entity Type')}|${at(row, 'Transaction Category')}`);
    variety.set(id, seen);
  }
  const ranked = [...variety].sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1));
  const isStatewide = (id: string): boolean =>
    wiEthicsProfile.chamberOf(covered.get(id)?.officeText ?? null) === null;
  const legislative = ranked.find(([id]) => !isStatewide(id))?.[0];
  const statewide = ranked.find(([id]) => isStatewide(id))?.[0];
  const filers = [legislative, statewide].filter((id): id is string => id !== undefined);
  const picked: string[][] = [];
  const kinds = new Set<string>();
  for (const row of ofFiler) {
    const id = at(row, 'Registrant ID');
    const kind = `${id}|${at(row, 'Contributor Entity Type')}|${at(row, 'Transaction Category')}`;
    if (filers.includes(id) && !kinds.has(kind) && picked.length < ROWS_MAX - 4) {
      kinds.add(kind);
      picked.push(row);
    }
  }
  const spellings = new Map<string, Map<string, string[]>>();
  for (const row of ofFiler) {
    const type = at(row, 'Contributor Entity Type');
    if (wiEthicsProfile.classes[type] !== 'organisation') continue;
    const name = at(row, 'Contributor Name (-> Related Payer Name if applicable)');
    if (name === '' || looksPersonal(name)) continue;
    const forms = spellings.get(nameKey(name)) ?? new Map<string, string[]>();
    if (!forms.has(spellingKey(name))) forms.set(spellingKey(name), row);
    spellings.set(nameKey(name), forms);
  }
  const two = [...spellings].find(([, forms]) => forms.size > 1);
  if (two !== undefined) picked.push(...[...two[1].values()].slice(0, 2));
  return { rows: picked.slice(0, ROWS_MAX), filers, spelling: two === undefined ? null : two[0] };
}

/** The redacted copy of each row, every original value removed, and which row removed which. */
function redact(
  header: readonly string[],
  rows: readonly string[][],
  personal: (row: readonly string[]) => boolean,
  everyRow: Readonly<Record<string, string>>,
  individual: Readonly<Record<string, string>>,
): { written: string[][]; originals: Set<string>; perRow: Set<string>[] } {
  const originals = new Set<string>();
  const perRow: Set<string>[] = [];
  const written = rows.map((row) => {
    const out = [...row];
    const removed = new Set<string>();
    perRow.push(removed);
    const replace = (column: string, value: string): void => {
      const i = header.indexOf(column);
      if (i < 0) return;
      const original = (row[i] ?? '').trim();
      if (original !== '' && original !== value && original.length >= 4) {
        originals.add(original);
        removed.add(original);
      }
      out[i] = value;
    };
    for (const [column, value] of Object.entries(everyRow)) replace(column, value);
    if (personal(row)) {
      for (const [column, value] of Object.entries(individual)) replace(column, value);
    }
    return out;
  });
  return { written, originals, perRow };
}

/** The cut with every row left out whose removed value still appears in a kept field, redacted. */
function redactUntilClean(
  header: readonly string[],
  rows: readonly string[][],
  personal: (row: readonly string[]) => boolean,
  everyRow: Readonly<Record<string, string>>,
  individual: Readonly<Record<string, string>>,
): { text: string; written: string[][]; originals: Set<string> } {
  let cut = [...rows];
  for (;;) {
    const { written, originals, perRow } = redact(header, cut, personal, everyRow, individual);
    const text = csv(header, written).toString('utf8');
    const leaking = new Set(
      perRow.flatMap((values, i) => ([...values].some((value) => text.includes(value)) ? [i] : [])),
    );
    if (leaking.size === 0) {
      return { text, written, originals };
    }
    cut = cut.filter((_, i) => !leaking.has(i));
  }
}

async function captureFixtures(ctx: RunContext, out: string, year: number): Promise<void> {
  const entry = (await loadSources()).find((item) => item.id === WI_DATASET_ID);
  if (entry === undefined || entry.forbidden || entry.link_only === true) {
    throw new CaptureUsageError(`${WI_DATASET_ID} is not cleared in the register`);
  }
  await mkdir(out, { recursive: true });
  const fetchedAt = ctx.now.toISOString();
  // The registrations.
  const offices = new Map<string, number>();
  const committees = await readDownload(
    ctx,
    WI_COMMITTEES_URL,
    WI_COMMITTEES_MAX_BYTES,
    true,
    (h, r) => {
      for (const event of parseBallotEvents((r[h.indexOf('Ballot events')] ?? '').trim())) {
        offices.set(event.office, (offices.get(event.office) ?? 0) + 1);
      }
    },
  );
  const ccols = columnsOf(committees.table.header, WI_COMMITTEE_COLUMNS);
  if (ccols.missing !== null) throw new CaptureUsageError(`committees lack ${ccols.missing}`);
  const covered = new Map<string, WiRegistration>();
  for (const row of committees.table.rows) {
    const registration = wiRegistrationOf(row, ccols);
    if (registration !== null) covered.set(registration.filerId, registration);
  }
  print(`committees: ${String(committees.records)} rows, ${String(covered.size)} covered`);
  // The year's contributions, month by month: codes from every month, the cut from one.
  const codes: Record<string, Map<string, number>> = {};
  const months: Record<string, { rows: number; bytes: number; capReached: boolean }> = {};
  let cut: { table: Table; sha256: string; month: number } | null = null;
  for (let month = 1; month <= 12; month += 1) {
    const range = monthRange(year, month, ctx.today);
    if (range.from > ctx.today) break;
    const read = await readDownload(
      ctx,
      wiTransactionsUrl(range.from, range.to),
      WI_MAX_BYTES,
      month === CUT_MONTH,
      (header, row) => {
        for (const column of CODE_COLUMNS) {
          const i = header.indexOf(column);
          const seen = codes[column] ?? new Map<string, number>();
          const value = i < 0 ? '(missing column)' : (row[i] ?? '').trim();
          seen.set(value, (seen.get(value) ?? 0) + 1);
          codes[column] = seen;
        }
      },
    );
    months[range.from.slice(0, 7)] = {
      rows: read.records,
      bytes: read.bytes,
      capReached: read.records >= WI_EXPORT_ROW_CAP,
    };
    print(`${range.from.slice(0, 7)}: ${String(read.records)} rows, ${String(read.bytes)} bytes`);
    if (month === CUT_MONTH) cut = { table: read.table, sha256: read.sha256, month };
  }
  if (cut === null) throw new CaptureUsageError('the cut month was not read');
  const { rows, filers, spelling } = pick(cut.table, covered);
  if (spelling === null) fail('transactions.csv: no organisation filed under two spellings');
  const typeAt = cut.table.header.indexOf('Contributor Entity Type');
  const personal = (row: readonly string[]): boolean => {
    const category = wiEthicsProfile.classes[(row[typeAt] ?? '').trim() || 'UNCLASSIFIED'];
    return category !== 'organisation' && category !== 'party_caucus';
  };
  const tx = redactUntilClean(
    cut.table.header,
    rows,
    personal,
    EVERY_ROW_VALUES,
    INDIVIDUAL_VALUES,
  );
  const left = [...tx.originals].filter((value) => tx.text.includes(value));
  if (left.length > 0) {
    throw new CaptureUsageError(`transactions: ${String(left.length)} original values remain`);
  }
  // The registrations of the cut's filers, and of two registrations that are not covered.
  const idAt = committees.table.header.indexOf('Registrant ID');
  const cutIds = new Set(
    tx.written.map((row) => (row[cut.table.header.indexOf('Registrant ID')] ?? '').trim()),
  );
  const kept = committees.table.rows.filter((row) => cutIds.has((row[idAt] ?? '').trim()));
  const uncovered = committees.table.rows
    .filter((row) => !covered.has((row[idAt] ?? '').trim()))
    .slice(0, 2);
  const cm = redactUntilClean(
    committees.table.header,
    [...kept, ...uncovered],
    () => false,
    COMMITTEE_VALUES,
    {},
  );
  const leftCm = [...cm.originals].filter((value) => cm.text.includes(value));
  if (leftCm.length > 0) {
    throw new CaptureUsageError(`committees: ${String(leftCm.length)} original values remain`);
  }
  for (const name of await readdir(out)) {
    if (name.startsWith('zz-')) await rm(join(out, name));
  }
  await writeFixture(join(out, 'committees.csv'), Buffer.from(cm.text, 'utf8'), {
    url: WI_COMMITTEES_URL,
    fetchedAt,
    contentType: 'text/csv',
    originalSha256: committees.sha256,
    transformations: [
      `cut to ${String(cm.written.length)} rows: the registrations of the contributions cut and two registrations that are not covered`,
      'redacted: every registrant address replaced by a fixture value; emails and phones emptied',
    ],
  });
  await writeFixture(join(out, 'transactions.csv'), Buffer.from(tx.text, 'utf8'), {
    url: wiTransactionsUrl(
      ...(Object.values(monthRange(year, cut.month, ctx.today)) as [string, string]),
    ),
    fetchedAt,
    contentType: 'text/csv',
    originalSha256: cut.sha256,
    transformations: [
      `cut to ${String(tx.written.length)} rows of ${String(year)}-${String(cut.month).padStart(2, '0')}: registrants ${filers.join(' and ')}${spelling === null ? '' : ' and one organisation under two spellings'}`,
      "redacted: individuals' names, entity ids and occupations replaced by fixture values",
      'redacted: every address, city and ZIP code replaced by fixture values; transaction ids and comments emptied',
      'registrants, classes, categories, reports, dates and amounts as filed; organisations keep their names',
    ],
  });
  await writeFixture(
    join(out, 'codes.json'),
    Buffer.from(
      `${JSON.stringify(
        {
          year,
          months,
          offices: sorted(offices),
          ...Object.fromEntries(
            Object.entries(codes).map(([column, counts]) => [column, sorted(counts)]),
          ),
        },
        null,
        2,
      )}\n`,
      'utf8',
    ),
    { url: WI_TRANSACTIONS_PAGE, fetchedAt, contentType: 'application/json' },
  );
  print(`wrote ${String(WI_FIXTURE_NAMES.length)} fixtures: ${String(tx.written.length)} rows`);
}

async function checkLinks(ctx: RunContext): Promise<void> {
  const result = await ctx.fetcher.stream(
    { url: WI_TRANSACTIONS_PAGE, class: 'dataset', state: 'WI', maxBytes: 5_000_000 },
    () => Promise.resolve('abort'),
  );
  print(
    `${result.kind === 'streamed' ? String(result.status) : result.kind} ${WI_TRANSACTIONS_PAGE}`,
  );
}

/** Runs one mode; 2 on a usage error, a refused capture or the pipeline's home bucket. */
export async function runWiEthicsCapture(argv: readonly string[]): Promise<number> {
  const [mode, ...rest] = argv;
  const outAt = rest.indexOf('--out');
  const out = outAt < 0 ? null : (rest[outAt + 1] ?? null);
  const yearAt = rest.indexOf('--year');
  if (mode !== 'fixtures' && mode !== 'check-links') {
    fail('usage: wi-ethics-capture.ts fixtures --out <dir> [--year <yyyy>] | check-links');
    return 2;
  }
  if (mode === 'fixtures' && out === null) {
    fail('fixtures needs --out <dir>');
    return 2;
  }
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("wi-ethics-capture never uses the pipeline's home");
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
  const fetcher: PipelineFetcher | null = await defaultCliDeps().makeFetcher(env, bucket, log);
  if (fetcher === null) {
    fail('the fetcher refused to start');
    return 2;
  }
  const ctx = createRunContext({ env, now: new Date(), bucket, fetcher, log });
  const year = yearAt < 0 ? Number(ctx.today.slice(0, 4)) : Number(rest[yearAt + 1]);
  try {
    if (mode === 'fixtures' && out !== null) {
      await captureFixtures(ctx, resolve(out), year);
    } else {
      await checkLinks(ctx);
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
  process.exitCode = await runWiEthicsCapture(process.argv.slice(2));
}
