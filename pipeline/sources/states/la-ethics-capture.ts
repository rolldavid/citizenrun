// The `la-ethics` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/la-ethics-capture.ts <mode> ...
// Modes: `fixtures --filers <n,n,n,n> [--statewide <n>] --out <dir>` (the adapter's saved
// samples; with `--statewide`, also a statewide campaign's cut of that filer number), `check-sum
// --checks <path>` (organisations' filed dollars and rows after the repeat rule), `check-links
// [--reports <n,n,n>]` (the report pages' statuses) and `expenditure-fields --year <yyyy>` (the
// expenditure file's header, Last-Modified, size and rows by report code, checked against the
// columns the adapter reads; no row value is printed). Test and capture code only: no command imports
// it. Every request goes through the pipeline's fetcher (`stream`), with the project's user agent
// and every rule of the crawl policy. The contribution file is redacted in memory and only the
// redacted copy is written; unredacted bytes never reach the disk. The tool never uses the
// pipeline's home bucket.
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Transform, pipeline } from 'node:stream';
import type { Readable, TransformCallback } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { parse } from 'csv-parse';
import { ORGANISATION_WORDS, createLogger } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { dropRepeatsAcrossReports } from '../../money/state/rows.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  LA_CANDIDATE_REPORT_CODES,
  LA_EXPENDITURE_BASE,
  LA_EXPENDITURE_COLUMNS,
  LA_EXPENDITURE_COUNT_COLUMNS,
  LA_FILE_BASE,
  LA_FILE_MAX_BYTES,
  cleanAmount,
  laExpenditureFileName,
  laFileName,
  laRepeatKey,
  laReportUrl,
  laEthicsProfile,
  parseSourceDate,
} from './la-ethics.ts';
import { parseCents } from '../../money/amounts.ts';

export const SOURCE_IDS = ['la-ethics-cf'] as const;

/** The pipeline's home bucket, which this tool never uses. */
const HOME_BUCKET = 'data';
/** The range file the fixtures are cut from. */
const CAPTURE_YEAR = 2020;
const CAPTURE_FROM = '2020-01-01';
const CAPTURE_TO = '2023-12-31';
const ROWS_MAX = 20;
const FLOOR_CENTS = 100_000;
const FILER_NUMBER = /^[0-9]{1,12}$/u;
const REQUIRED_CODES = ['IND', 'CAN', 'BUS', 'PAC', 'OTH'] as const;
const UNNAMED_CLASSES: ReadonlySet<string> = new Set(['IND', 'CAN']);
/** The fixture names of the four filers, in the order given, and of the other report code's filer. */
const RENAMES = [
  { last: 'Fixtureone', first: 'Pat' },
  { last: 'Fixtureone', first: 'Pat' },
  { last: 'Fixturetwo', first: 'Lee' },
  { last: 'Fixturethree', first: 'Robert' },
] as const;
const OTHER_RENAME = { last: 'Fixtureother', first: 'Sam' } as const;
/** The fixture name of the statewide campaign's filer. */
const STATEWIDE_RENAME = { last: 'Fixturegov', first: 'Dana' } as const;
/** The statewide campaign's cut: at most this many organisation and individual rows each. */
const STATEWIDE_ROWS_EACH = 2;

/** The fixture files `fixtures` writes, each with its sidecar. */
export const LA_FIXTURE_NAMES = ['contributions.csv', 'codes.json'] as const;
/** The statewide campaign's saved sample, written with `--statewide`. */
export const LA_STATEWIDE_FIXTURE_NAME = 'contributions-statewide.csv';

/** A command line the tool cannot run, or a capture it refuses to write. */
export class CaptureUsageError extends Error {
  override readonly name = 'CaptureUsageError';
}

function fail(message: string): void {
  process.stderr.write(`${message}\n`);
}

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

function upperTokens(value: string): string[] {
  return value
    .toUpperCase()
    .split(/[^A-Z0-9]+/u)
    .filter((token) => token !== '');
}

/** True when a name holds one of the organisation words as a whole token. */
export function hasOrganisationWord(name: string): boolean {
  return upperTokens(name).some((token) => ORGANISATION_WORDS.has(token));
}

function isOrganisationClass(code: string): boolean {
  return laEthicsProfile.classes[code] === 'organisation';
}

// ---------------------------------------------------------------------------------------------
// Streaming a range file

/** Hashes the bytes as streamed, then decodes UTF-8 with the byte-order mark removed. */
class HashAndDecode extends Transform {
  readonly hash = createHash('sha256');
  private readonly decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: false });

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    this.hash.update(chunk);
    done(null, this.decoder.decode(chunk, { stream: true }));
  }

  override _flush(done: TransformCallback): void {
    done(null, this.decoder.decode());
  }
}

export type CsvTable = { readonly header: readonly string[] };

type Streamed = {
  sha256: string;
  contentType: string;
  url: string;
  header: readonly string[];
  lastModified: string | null;
  bytes: number;
};

/** One stream of a range file; `onRow` sees each record as an array in file order. */
async function streamFile(
  ctx: RunContext,
  name: string,
  onRow: (row: readonly string[], col: (column: string) => string) => void,
  base: string = LA_FILE_BASE,
): Promise<Streamed> {
  const url = base + name;
  const got: {
    sha256: string | null;
    contentType: string | null;
    header: string[] | null;
    lastModified: string | null;
  } = {
    sha256: null,
    contentType: null,
    header: null,
    lastModified: null,
  };
  const result = await ctx.fetcher.stream(
    { url, class: 'dataset', maxBytes: LA_FILE_MAX_BYTES },
    async (body: Readable, meta) => {
      if (meta.status < 200 || meta.status > 299) {
        body.destroy();
        return 'abort';
      }
      got.contentType = meta.contentType;
      got.lastModified = meta.lastModified;
      const decode = new HashAndDecode();
      const parser = parse({
        bom: true,
        skip_empty_lines: true,
        relax_column_count: true,
        skip_records_with_error: true,
      });
      const records = pipeline(body, decode, parser, () => undefined);
      let index: ReadonlyMap<string, number> = new Map();
      for await (const record of records as AsyncIterable<string[]>) {
        if (got.header === null) {
          got.header = record;
          index = new Map(record.map((column, i) => [column, i]));
          continue;
        }
        onRow(record, (column) => {
          const at = index.get(column);
          return at === undefined ? '' : (record[at] ?? '').trim();
        });
      }
      got.sha256 = decode.hash.digest('hex');
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    throw new CaptureUsageError(`${name} was not answered: ${result.kind}`);
  }
  if (result.status !== 200 || got.sha256 === null || got.header === null) {
    throw new CaptureUsageError(`${name} failed with status ${String(result.status)}`);
  }
  return {
    sha256: got.sha256,
    contentType: got.contentType ?? 'text/csv',
    url,
    header: got.header,
    lastModified: got.lastModified,
    bytes: result.bytes,
  };
}

// ---------------------------------------------------------------------------------------------
// Picking the fixture rows

export type HeldRow = {
  /** The record's position in the file. */
  readonly at: number;
  readonly values: readonly string[];
  readonly filer: string;
  readonly reportCode: string;
  readonly report: string;
  readonly code: string;
  readonly name: string;
  readonly date: string | null;
  readonly cents: number | null;
};

function centsOf(text: string): number | null {
  try {
    return parseCents(cleanAmount(text));
  } catch {
    return null;
  }
}

/** The contributor name as the fixture writes it. */
function redactedName(row: HeldRow): string {
  if (UNNAMED_CLASSES.has(row.code)) {
    return 'Fixture Person';
  }
  return hasOrganisationWord(row.name) ? row.name : 'Fixture Organisation';
}

function originalKey(row: HeldRow): string {
  return JSON.stringify([row.filer, row.name, row.date, row.cents]);
}

function redactedKey(row: HeldRow): string {
  return JSON.stringify([row.filer, redactedName(row), row.date, row.cents]);
}

/** Two partitions of the rows by key are the same: no redaction merged two different gifts. */
function sameRepeatStructure(rows: readonly HeldRow[]): boolean {
  const byOriginal = new Map<string, string>();
  const byRedacted = new Map<string, string>();
  for (const row of rows) {
    const a = originalKey(row);
    const b = redactedKey(row);
    if ((byOriginal.get(a) ?? b) !== b || (byRedacted.get(b) ?? a) !== a) {
      return false;
    }
    byOriginal.set(a, b);
    byRedacted.set(b, a);
  }
  return true;
}

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = out.get(k);
    if (list === undefined) out.set(k, [row]);
    else list.push(row);
  }
  return out;
}

/**
 * The fixture rows of the four filers, in file order: one filer's cross-report repeat and in-report
 * equal pair, the third filer's organisation spelling of $1,000 or more, every required class, and
 * an organisation and an individual row of each filer. Rows in `excluded` are never picked.
 */
export function pickFixtureRows(
  held: readonly HeldRow[],
  filers: readonly string[],
  excluded: ReadonlySet<number>,
): HeldRow[] {
  const usable = held.filter(
    (row) =>
      !excluded.has(row.at) &&
      row.date !== null &&
      row.cents !== null &&
      row.date >= CAPTURE_FROM &&
      row.date <= CAPTURE_TO &&
      row.report !== '' &&
      LA_CANDIDATE_REPORT_CODES.includes(row.reportCode),
  );
  const chosen: HeldRow[] = [];
  const chosenAt = new Set<number>();
  const keys = new Set<string>();
  const add = (row: HeldRow): void => {
    chosen.push(row);
    chosenAt.add(row.at);
    keys.add(redactedKey(row));
  };
  /** A row whose key no chosen row has, so it makes no repeat of its own. */
  const free = (row: HeldRow): boolean => !chosenAt.has(row.at) && !keys.has(redactedKey(row));

  // 1. One filer with a cross-report repeat and an in-report equal pair.
  let repeatsFound = false;
  for (const filer of filers) {
    const groups = [
      ...groupBy(
        usable.filter((row) => row.filer === filer),
        originalKey,
      ).values(),
    ];
    const cross = groups.find(
      (rows) =>
        new Set(rows.map((row) => row.report)).size >= 2 &&
        rows.length === new Set(rows.map((row) => row.report)).size,
    );
    const inReport = groups
      .filter((rows) => rows !== cross)
      .map((rows) =>
        [...groupBy(rows, (row) => row.report).values()].find((same) => same.length >= 2),
      )
      .find((same): same is HeldRow[] => same !== undefined);
    if (cross === undefined || inReport === undefined) {
      continue;
    }
    const [a] = cross;
    const b = cross.find((row) => row.report !== a?.report);
    const [c, d] = inReport;
    if (a === undefined || b === undefined || c === undefined || d === undefined) {
      continue;
    }
    if (keys.has(redactedKey(a)) || keys.has(redactedKey(c)) || redactedKey(a) === redactedKey(c)) {
      continue;
    }
    chosen.push(a, b, c, d);
    for (const row of [a, b, c, d]) {
      chosenAt.add(row.at);
      keys.add(redactedKey(row));
    }
    repeatsFound = true;
    break;
  }
  if (!repeatsFound) {
    throw new CaptureUsageError(
      'no given filer has both a cross-report repeat and an in-report pair',
    );
  }

  // 2. The third filer's organisation spelling of $1,000 or more, in the fewest rows.
  const third = filers[2] ?? '';
  const spellings = groupBy(
    usable.filter(
      (row) =>
        row.filer === third &&
        isOrganisationClass(row.code) &&
        hasOrganisationWord(row.name) &&
        (row.cents ?? 0) > 0,
    ),
    (row) => row.name,
  );
  let best: HeldRow[] | null = null;
  for (const rows of spellings.values()) {
    const picked: HeldRow[] = [];
    const seen = new Set<string>();
    let sum = 0;
    for (const row of [...rows].sort((x, y) => (y.cents ?? 0) - (x.cents ?? 0) || x.at - y.at)) {
      if (!free(row) || seen.has(redactedKey(row))) continue;
      picked.push(row);
      seen.add(redactedKey(row));
      sum += row.cents ?? 0;
      if (sum >= FLOOR_CENTS) break;
    }
    if (
      sum >= FLOOR_CENTS &&
      picked.length <= 4 &&
      (best === null || picked.length < best.length)
    ) {
      best = picked;
    }
  }
  if (best === null) {
    throw new CaptureUsageError('the third filer has no organisation spelling of $1,000 or more');
  }
  for (const row of best) add(row);

  // 3. Every required class, then an organisation and an individual row of each filer.
  for (const code of REQUIRED_CODES) {
    if (chosen.some((row) => row.code === code)) continue;
    const found = filers
      .map((filer) => usable.find((row) => row.filer === filer && row.code === code && free(row)))
      .find((row): row is HeldRow => row !== undefined);
    if (found === undefined) {
      throw new CaptureUsageError(`no row of class ${code} among the given filers`);
    }
    add(found);
  }
  for (const filer of filers) {
    for (const wanted of [isOrganisationClass, (code: string) => code === 'IND']) {
      if (chosen.some((row) => row.filer === filer && wanted(row.code))) continue;
      const found = usable.find((row) => row.filer === filer && wanted(row.code) && free(row));
      if (found === undefined) {
        throw new CaptureUsageError(`filer ${filer} lacks an organisation or an individual row`);
      }
      add(found);
    }
  }
  if (chosen.length > ROWS_MAX) {
    throw new CaptureUsageError(
      `${String(chosen.length)} rows picked; at most ${String(ROWS_MAX)}`,
    );
  }
  if (!sameRepeatStructure(chosen)) {
    throw new CaptureUsageError('the redaction would merge two different gifts');
  }
  return chosen.sort((x, y) => x.at - y.at);
}

/**
 * A statewide campaign's rows, in file order: up to STATEWIDE_ROWS_EACH organisation rows whose
 * names hold an organisation word and as many individual rows, each with its own repeat key, of
 * candidates' reports in the capture range. Rows in `excluded` are never picked.
 */
export function pickStatewideRows(
  held: readonly HeldRow[],
  filer: string,
  excluded: ReadonlySet<number>,
): HeldRow[] {
  const chosen: HeldRow[] = [];
  const keys = new Set<string>();
  const counts = { organisation: 0, individual: 0 };
  for (const row of held) {
    if (
      row.filer !== filer ||
      excluded.has(row.at) ||
      row.date === null ||
      row.cents === null ||
      row.date < CAPTURE_FROM ||
      row.date > CAPTURE_TO ||
      row.report === '' ||
      !LA_CANDIDATE_REPORT_CODES.includes(row.reportCode) ||
      keys.has(redactedKey(row))
    ) {
      continue;
    }
    const kind =
      row.code === 'IND'
        ? 'individual'
        : isOrganisationClass(row.code) && hasOrganisationWord(row.name)
          ? 'organisation'
          : null;
    if (kind === null || counts[kind] >= STATEWIDE_ROWS_EACH) {
      continue;
    }
    counts[kind] += 1;
    chosen.push(row);
    keys.add(redactedKey(row));
  }
  if (counts.organisation === 0 || counts.individual === 0) {
    throw new CaptureUsageError(
      `statewide filer ${filer} lacks an organisation or an individual row`,
    );
  }
  return chosen;
}

// ---------------------------------------------------------------------------------------------
// Redaction

/** The fixture value of a contributor's state column; a source value equal to it is not a leak. */
const FIXTURE_STATE = 'ZZ';

/** The fixture value of a contributor column, by its kind; null keeps the column. */
export function fixtureValueOf(column: string): string | null {
  if (column.includes('Addr')) return '123 Fixture St';
  if (column.includes('City')) return 'Testville';
  if (column.includes('State')) return FIXTURE_STATE;
  if (column.includes('Zip')) return '00000';
  if (
    column.includes('Employer') ||
    column.includes('Occupation') ||
    column.includes('Description')
  ) {
    return 'Fixture';
  }
  return null;
}

function csvField(value: string): string {
  return /[",\r\n]/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function csvLine(values: readonly string[]): string {
  return values.map(csvField).join(',');
}

type Rename = { readonly last: string; readonly first: string };

/** The redacted rows as CSV bytes, the header first. */
function redactedCsv(
  header: readonly string[],
  rows: readonly { row: HeldRow; rename: Rename }[],
): { bytes: Buffer; replaced: string[] } {
  const replaced = header.filter((column) => fixtureValueOf(column) !== null);
  const index = new Map(header.map((column, i) => [column, i]));
  const lines = [csvLine(header)];
  for (const { row, rename } of rows) {
    const values = header.map((_, i) => row.values[i] ?? '');
    for (const column of replaced) {
      const at = index.get(column);
      if (at !== undefined) values[at] = fixtureValueOf(column) ?? '';
    }
    const set = (column: string, value: string): void => {
      const at = index.get(column);
      if (at !== undefined) values[at] = value;
    };
    set('FilerLastName', rename.last);
    set('FilerFirstName', rename.first);
    set('ContributorName', redactedName(row));
    lines.push(csvLine(values));
  }
  return { bytes: Buffer.from(`${lines.join('\n')}\n`, 'utf8'), replaced };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** The original tokens and values a written file still holds, each as a whole word. */
export function remainingOriginals(
  output: string,
  tokens: ReadonlySet<string>,
  values: ReadonlySet<string>,
): string[] {
  const text = output.toUpperCase();
  const words = new Set(upperTokens(text));
  const hits = [...tokens].filter((token) => words.has(token));
  for (const value of values) {
    const pattern = new RegExp(
      `(?<![A-Z0-9])${escapeRegExp(value.toUpperCase())}(?![A-Z0-9])`,
      'u',
    );
    if (pattern.test(text)) hits.push(value);
  }
  return hits;
}

function nameTokensOf(value: string): string[] {
  return upperTokens(value).filter((token) => token.length >= 2);
}

/** Split into entries of at most 200 characters, each beginning `redacted: `. */
function redactedEntries(parts: readonly string[]): string[] {
  const entries: string[] = [];
  let line = '';
  for (const part of parts) {
    const next = line === '' ? `redacted: ${part}` : `${line}; ${part}`;
    if (next.length > 200 && line !== '') {
      entries.push(line);
      line = `redacted: ${part}`;
    } else {
      line = next;
    }
  }
  if (line !== '') entries.push(line);
  if (entries.some((entry) => entry.length > 200)) {
    throw new CaptureUsageError('a redaction note is longer than 200 characters');
  }
  return entries;
}

// ---------------------------------------------------------------------------------------------
// The modes

function encodeJson(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function sortedCounts(counts: ReadonlyMap<string, number>): Record<string, number> {
  return Object.fromEntries([...counts.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function filerList(text: string, count: number | null): string[] {
  const ids = text.split(',').map((id) => id.trim());
  if (ids.some((id) => !FILER_NUMBER.test(id)) || (count !== null && ids.length !== count)) {
    throw new CaptureUsageError(
      count === null
        ? 'a number is 1 to 12 digits'
        : `--filers takes ${String(count)} filer numbers`,
    );
  }
  return ids;
}

async function captureFixtures(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const filers = filerList(need(args, 'filers'), 4);
  if (new Set(filers).size !== 4) {
    throw new CaptureUsageError('--filers takes four different filer numbers');
  }
  const statewideFlag = args.flags.get('statewide');
  const statewide = statewideFlag === undefined ? null : (filerList(statewideFlag, 1)[0] ?? null);
  if (statewide !== null && filers.includes(statewide)) {
    throw new CaptureUsageError('--statewide takes a filer number not in --filers');
  }
  const out = resolve(need(args, 'out'));
  const name = laFileName(CAPTURE_YEAR);
  const wanted = new Set(statewide === null ? filers : [...filers, statewide]);
  const held: HeldRow[] = [];
  const found: { other: HeldRow | null } = { other: null };
  const reportCodes = new Map<string, number>();
  const classCodes = new Map<string, number>();
  let at = 0;
  const streamed = await streamFile(ctx, name, (values, col) => {
    at += 1;
    const reportCode = col('ReportCode');
    const code = col('ContributorTypeCode');
    reportCodes.set(reportCode, (reportCodes.get(reportCode) ?? 0) + 1);
    classCodes.set(code, (classCodes.get(code) ?? 0) + 1);
    const filer = col('FilerNumber');
    const isCandidate = LA_CANDIDATE_REPORT_CODES.includes(reportCode);
    if (!wanted.has(filer) && (isCandidate || found.other !== null)) {
      return;
    }
    const row: HeldRow = {
      at,
      values: [...values],
      filer,
      reportCode,
      report: col('ReportNumber'),
      code,
      name: col('ContributorName'),
      date: parseSourceDate(col('ContributionDate')),
      cents: centsOf(col('ContributionAmt')),
    };
    if (!isCandidate) {
      found.other ??= row;
      return;
    }
    held.push(row);
  });
  const otherRow = found.other;
  if (otherRow === null) {
    throw new CaptureUsageError('the file holds no row of another report code');
  }
  const renameOf = (filer: string): Rename => {
    const i = filers.indexOf(filer);
    return i < 0 ? OTHER_RENAME : (RENAMES[i] ?? OTHER_RENAME);
  };
  const filerNames = new Map<string, string>();
  for (const row of [...held, otherRow]) {
    const at = (column: string): string => row.values[streamed.header.indexOf(column)] ?? '';
    if (!filerNames.has(row.filer)) {
      filerNames.set(row.filer, `${at('FilerLastName')} ${at('FilerFirstName')}`);
    }
  }

  const statewideHeld = held.filter((row) => row.filer === statewide);
  const legislativeHeld = held.filter((row) => row.filer !== statewide);
  if (statewide !== null) {
    await captureStatewide(ctx, out, streamed, statewideHeld, statewide);
  }
  const excluded = new Set<number>();
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const rows = pickFixtureRows(legislativeHeld, filers, excluded);
    const all = [...rows, otherRow].sort((x, y) => x.at - y.at);
    const { bytes, replaced } = redactedCsv(
      streamed.header,
      all.map((row) => ({ row, rename: renameOf(row.filer) })),
    );
    // Every original token of an individual's or a renamed filer's name, and every address value.
    const tokens = new Set<string>();
    const values = new Set<string>();
    for (const row of all) {
      if (UNNAMED_CLASSES.has(row.code) || !hasOrganisationWord(row.name)) {
        for (const token of nameTokensOf(row.name)) tokens.add(token);
      }
      for (const token of nameTokensOf(filerNames.get(row.filer) ?? '')) tokens.add(token);
      for (const column of replaced) {
        const value = (row.values[streamed.header.indexOf(column)] ?? '').trim();
        if (value.length >= 3 && fixtureValueOf(column) !== FIXTURE_STATE) values.add(value);
      }
    }
    const hits = new Set(remainingOriginals(bytes.toString('utf8'), tokens, values));
    if (hits.size === 0) {
      await mkdir(out, { recursive: true });
      const renaming = filers
        .map((filer, i) => `${filer} ${RENAMES[i]?.last ?? ''}/${RENAMES[i]?.first ?? ''}`)
        .join(', ');
      const otherNote = filers.includes(otherRow.filer)
        ? `the other report code's row renamed as its filer ${otherRow.filer}`
        : `filer ${otherRow.filer} of the other report code ${OTHER_RENAME.last}/${OTHER_RENAME.first}`;
      const transformations = [
        `cut to ${String(all.length)} rows: ${String(rows.length)} rows of filers ${filers.join(', ')} (report codes ${LA_CANDIDATE_REPORT_CODES.join(', ')}) and one row of report code ${otherRow.reportCode}`,
        ...redactedEntries([
          `${replaced.join(', ')} replaced by fixture values`,
          'ContributorName of IND and CAN rows became Fixture Person',
          'an organisation name without an organisation word became Fixture Organisation',
          `filers renamed by number: ${renaming}`,
          otherNote,
        ]),
      ];
      await writeFixture(join(out, 'contributions.csv'), bytes, {
        url: streamed.url,
        fetchedAt: ctx.now.toISOString(),
        contentType: streamed.contentType,
        originalSha256: streamed.sha256,
        transformations,
      });
      await writeFixture(
        join(out, 'codes.json'),
        encodeJson({
          ReportCode: sortedCounts(reportCodes),
          ContributorTypeCode: sortedCounts(classCodes),
        }),
        { url: streamed.url, fetchedAt: ctx.now.toISOString(), contentType: 'application/json' },
      );
      print(`contributions.csv ${String(all.length)} rows`);
      print('codes.json');
      return;
    }
    // An organisation row whose kept name holds a hit is left out and the pick made again.
    const offenders = rows.filter(
      (row) =>
        !UNNAMED_CLASSES.has(row.code) &&
        hasOrganisationWord(row.name) &&
        nameTokensOf(row.name).some((token) => hits.has(token)),
    );
    if (offenders.length === 0) {
      break;
    }
    for (const row of offenders) excluded.add(row.at);
  }
  throw new CaptureUsageError('contributions.csv: an original value remains; nothing written');
}

/** Writes the statewide campaign's cut, redacted and renamed; an original left writes nothing. */
async function captureStatewide(
  ctx: RunContext,
  out: string,
  streamed: Streamed,
  held: readonly HeldRow[],
  filer: string,
): Promise<void> {
  const excluded = new Set<number>();
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const rows = pickStatewideRows(held, filer, excluded);
    const { bytes, replaced } = redactedCsv(
      streamed.header,
      rows.map((row) => ({ row, rename: STATEWIDE_RENAME })),
    );
    const tokens = new Set<string>();
    const values = new Set<string>();
    for (const row of rows) {
      const at = (column: string): string => row.values[streamed.header.indexOf(column)] ?? '';
      if (UNNAMED_CLASSES.has(row.code)) {
        for (const token of nameTokensOf(row.name)) tokens.add(token);
      }
      for (const token of nameTokensOf(`${at('FilerLastName')} ${at('FilerFirstName')}`)) {
        tokens.add(token);
      }
      for (const column of replaced) {
        const value = at(column).trim();
        if (value.length >= 3 && fixtureValueOf(column) !== FIXTURE_STATE) values.add(value);
      }
    }
    const hits = new Set(remainingOriginals(bytes.toString('utf8'), tokens, values));
    if (hits.size === 0) {
      await mkdir(out, { recursive: true });
      await writeFixture(join(out, LA_STATEWIDE_FIXTURE_NAME), bytes, {
        url: streamed.url,
        fetchedAt: ctx.now.toISOString(),
        contentType: streamed.contentType,
        originalSha256: streamed.sha256,
        transformations: [
          `cut to ${String(rows.length)} rows of the statewide campaign's filer ${filer} (report codes ${LA_CANDIDATE_REPORT_CODES.join(', ')})`,
          ...redactedEntries([
            `${replaced.join(', ')} replaced by fixture values`,
            'ContributorName of IND rows became Fixture Person',
            `filer renamed by number: ${filer} ${STATEWIDE_RENAME.last}/${STATEWIDE_RENAME.first}`,
          ]),
        ],
      });
      print(`${LA_STATEWIDE_FIXTURE_NAME} ${String(rows.length)} rows`);
      return;
    }
    const offenders = rows.filter(
      (row) =>
        !UNNAMED_CLASSES.has(row.code) && nameTokensOf(row.name).some((token) => hits.has(token)),
    );
    if (offenders.length === 0) {
      break;
    }
    for (const row of offenders) excluded.add(row.at);
  }
  throw new CaptureUsageError(
    `${LA_STATEWIDE_FIXTURE_NAME}: an original value remains; nothing written`,
  );
}

type SumCheck = { spelling: string; filers: string[]; from: string; to: string };

function parseChecks(json: unknown): SumCheck[] {
  if (!Array.isArray(json)) {
    throw new CaptureUsageError('--checks holds an array');
  }
  return json.map((item: unknown) => {
    const value = item as Partial<SumCheck>;
    if (
      typeof value.spelling !== 'string' ||
      !Array.isArray(value.filers) ||
      typeof value.from !== 'string' ||
      typeof value.to !== 'string' ||
      parseSourceDate(value.from) !== value.from ||
      parseSourceDate(value.to) !== value.to
    ) {
      throw new CaptureUsageError('a check is { spelling, filers, from, to }');
    }
    return {
      spelling: value.spelling,
      filers: filerList(value.filers.map(String).join(','), null),
      from: value.from,
      to: value.to,
    };
  });
}

async function checkSum(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const checks = parseChecks(JSON.parse(await readFile(resolve(need(args, 'checks')), 'utf8')));
  const names = new Set<string>();
  for (const check of checks) {
    for (
      let year = Number(check.from.slice(0, 4));
      year <= Number(check.to.slice(0, 4));
      year += 1
    ) {
      names.add(laFileName(year));
    }
  }
  type Kept = { check: number; report: string; key: string; cents: number };
  const kept: Kept[] = [];
  for (const name of [...names].sort()) {
    await streamFile(ctx, name, (_values, col) => {
      const code = col('ContributorTypeCode');
      if (UNNAMED_CLASSES.has(code) || !LA_CANDIDATE_REPORT_CODES.includes(col('ReportCode'))) {
        return;
      }
      const filer = col('FilerNumber');
      const name = col('ContributorName');
      const date = parseSourceDate(col('ContributionDate'));
      const cents = centsOf(col('ContributionAmt'));
      if (date === null || cents === null) {
        return;
      }
      checks.forEach((check, i) => {
        if (
          check.spelling === name &&
          check.filers.includes(filer) &&
          date >= check.from &&
          date <= check.to
        ) {
          kept.push({
            check: i,
            report: col('ReportNumber'),
            key: laRepeatKey(filer, name, date, cents),
            cents,
          });
        }
      });
    });
  }
  checks.forEach((_, i) => {
    const { kept: rows } = dropRepeatsAcrossReports(
      kept.filter((row) => row.check === i),
      (row) => row.key,
      (row) => row.report,
    );
    print(
      `${String(i)} ${String(rows.reduce((sum, row) => sum + row.cents, 0))} ${String(rows.length)}`,
    );
  });
}

function reportOrder(a: string, b: string): number {
  return a.length === b.length ? (a < b ? -1 : a > b ? 1 : 0) : a.length - b.length;
}

async function checkLinks(ctx: RunContext, args: CaptureArgs): Promise<void> {
  let reports: string[];
  const given = args.flags.get('reports');
  if (given !== undefined) {
    reports = filerList(given, null);
  } else {
    const found = new Set<string>();
    await streamFile(ctx, laFileName(CAPTURE_YEAR), (_values, col) => {
      const report = col('ReportNumber');
      if (col('ReportCode') === 'F102' && laReportUrl(report) !== null) {
        found.add(report);
      }
    });
    reports = [...found].sort(reportOrder).slice(-3).reverse();
  }
  for (const report of reports) {
    const url = laReportUrl(report);
    if (url === null) {
      throw new CaptureUsageError('a report number is digits, or LA- and digits');
    }
    const result = await ctx.fetcher.stream({ url, class: 'adapter' }, (body) => {
      body.destroy();
      return Promise.resolve('abort' as const);
    });
    print(
      `${report} ${result.kind === 'streamed' || result.kind === 'error' || result.kind === 'challenge' ? String(result.status) : result.kind}`,
    );
  }
}

/**
 * The expenditure file of the range holding `--year`: its URL, Last-Modified, size, header, each
 * column the adapter reads as present or missing, and its rows by report code. Run by hand to
 * settle the file's name and fields before the adapter reads it; no row value is printed.
 */
async function expenditureFields(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const year = Number(need(args, 'year'));
  if (!Number.isInteger(year) || year < 1990 || year > 2100) {
    throw new CaptureUsageError('--year is a four-digit year');
  }
  const reportCodes = new Map<string, number>();
  const streamed = await streamFile(
    ctx,
    laExpenditureFileName(year),
    (_values, col) => {
      const code = col('ReportCode');
      reportCodes.set(code, (reportCodes.get(code) ?? 0) + 1);
    },
    LA_EXPENDITURE_BASE,
  );
  const present = new Set(streamed.header);
  print(`url ${streamed.url}`);
  print(`last-modified ${streamed.lastModified ?? 'none'}`);
  print(`bytes ${String(streamed.bytes)}`);
  print(`header ${streamed.header.join(',')}`);
  for (const column of [...LA_EXPENDITURE_COLUMNS, LA_EXPENDITURE_COUNT_COLUMNS.zip]) {
    print(`${present.has(column) ? 'present' : 'missing'} ${column}`);
  }
  print(`report codes ${JSON.stringify(sortedCounts(reportCodes))}`);
  if (LA_EXPENDITURE_COLUMNS.some((column) => !present.has(column))) {
    throw new CaptureUsageError('the expenditure file lacks a column the adapter reads');
  }
}

// ---------------------------------------------------------------------------------------------
// The command line

export type CaptureArgs = { mode: string; flags: ReadonlyMap<string, string> };

/** `<mode> --name value ...`; every flag takes a value. */
export function parseCaptureArgs(argv: readonly string[]): CaptureArgs {
  const [mode, ...rest] = argv;
  if (mode === undefined) {
    throw new CaptureUsageError(
      'usage: la-ethics-capture.ts <fixtures|check-sum|check-links|expenditure-fields> ...',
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
  return { mode, flags };
}

function need(args: CaptureArgs, name: string): string {
  const value = args.flags.get(name);
  if (value === undefined || value === '') {
    throw new CaptureUsageError(`missing --${name}`);
  }
  return value;
}

const MODES: Readonly<Record<string, (ctx: RunContext, args: CaptureArgs) => Promise<void>>> = {
  fixtures: captureFixtures,
  'check-sum': checkSum,
  'check-links': checkLinks,
  'expenditure-fields': expenditureFields,
};

/** Runs one mode; 2 on a usage error, a refused capture, or when the bucket is the pipeline's home. */
export async function runLaEthicsCapture(argv: readonly string[]): Promise<number> {
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("la-ethics-capture never uses the pipeline's home");
    return 2;
  }
  let args: CaptureArgs;
  try {
    args = parseCaptureArgs(argv);
  } catch (error) {
    fail(error instanceof Error ? error.message : 'bad arguments');
    return 2;
  }
  const mode = MODES[args.mode];
  if (mode === undefined) {
    fail(`unknown mode: ${args.mode}`);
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
    await mode(ctx, args);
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
  process.exitCode = await runLaEthicsCapture(process.argv.slice(2));
}
