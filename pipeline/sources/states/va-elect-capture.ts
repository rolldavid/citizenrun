// The `va-elect` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/va-elect-capture.ts <mode> ...
// Modes: `fixtures --out <dir> [--from <YYYY_MM>] [--skip <code,code>]` (the adapter's saved
// samples: two monthly folders, cut and redacted, holding a statewide campaign too), `check-sum
// --checks <path>` (one organisation spelling's filed cents and rows per check) and `check-links
// [--reports <id,id,id>]` (the report pages' statuses). Test and capture code only: no command
// imports it. Every request goes through the pipeline's fetcher (`stream`), with the project's user
// agent and every rule of the crawl policy. A monthly file is cut and redacted in memory and only
// the redacted copy is written; unredacted bytes never reach the disk. The tool never uses the
// pipeline's home bucket.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Transform } from 'node:stream';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { parse } from 'csv-parse';
import { createLogger } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  VA_CF_BASE,
  VA_REPORT_COLUMNS,
  classifyVaOffice,
  cleanAmount,
  keepLatestAmendments,
  monthsBetween,
  parseVaReportRow,
  vaDistrict,
  vaFileUrl,
  vaReportUrl,
  vaStatewideOfficeOf,
} from './va-elect.ts';
import type { VaReport } from './va-elect.ts';

export const SOURCE_IDS = ['va-elect-cf'] as const;

/** The pipeline's home bucket, which this tool never uses. */
const HOME_BUCKET = 'data';
/** The first month folder searched for the two fixture months, and how many are searched. */
const DEFAULT_FROM = '2025_01';
const SCAN_MONTHS = 12;
const REPORT_ROWS_MAX = 20;
const SCHEDULE_ROWS_MAX = 20;
const INDIVIDUAL_ROWS_MIN = 4;
const ORG_SUM_MIN_CENTS = 100_000;
/** The House window the tests read: the 2025 election, by report end date. */
const TEST_WINDOW = { from: '2024-01-01', to: '2025-12-31' } as const;
const MAX_BYTES = 200_000_000;

/** The words that mark a name as an organisation's; a row whose name holds none is never kept by name. */
export const ORGANISATION_WORDS: ReadonlySet<string> = new Set([
  'INC',
  'LLC',
  'LLP',
  'PAC',
  'ASSN',
  'ASSOCIATION',
  'COMMITTEE',
  'UNION',
  'COUNCIL',
  'CORP',
  'CORPORATION',
  'COMPANY',
  'FUND',
  'PARTY',
  'CAUCUS',
  'TRIBE',
  'NATION',
  'GROUP',
  'FOUNDATION',
  'CLUB',
  'LEAGUE',
  'SOCIETY',
  'BANK',
  'CREDIT',
  'CAMPAIGN',
]);

/** The legal-form words dropped when two spellings of one organisation are compared. */
const FORM_WORDS: ReadonlySet<string> = new Set([
  'INC',
  'INCORPORATED',
  'LLC',
  'LLP',
  'CORP',
  'CORPORATION',
  'CO',
  'COMPANY',
  'THE',
  'OF',
  'AND',
  'PAC',
  'POLITICAL',
  'ACTION',
  'COMMITTEE',
  'ASSN',
  'ASSOCIATION',
]);

/** The fixture values a redaction writes; their tokens never count as an original remaining. */
const FIXTURE_VALUES = [
  'Fixture Person',
  'Fixture',
  'Person',
  '123 Fixture St',
  'Testville',
  'ZZ',
  '00000',
  '555-0100',
  'fixture@example.test',
  'Fixture Organisation',
] as const;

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

const FIXTURE_TOKENS: ReadonlySet<string> = new Set(FIXTURE_VALUES.flatMap(upperTokens));

/** True when a name holds one of the organisation words as a whole token. */
export function hasOrganisationWord(name: string): boolean {
  return upperTokens(name).some((token) => ORGANISATION_WORDS.has(token));
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// ---------------------------------------------------------------------------------------------
// CSV in memory

/** A monthly file as parsed: its header, its kept rows, and the original bytes' SHA-256. */
export type CsvFile = {
  readonly header: readonly string[];
  readonly rows: readonly (readonly string[])[];
};

type Streamed = CsvFile & {
  readonly sha256: string;
  readonly contentType: string;
  readonly url: string;
  readonly total: number;
};

function quote(value: string): string {
  return /[",\r\n]/u.test(value) ? `"${value.replace(/"/gu, '""')}"` : value;
}

/** The file as CSV text, LF line ends, every field quoted only when it must be. */
export function toCsv(file: CsvFile): string {
  return `${[file.header, ...file.rows].map((row) => row.map(quote).join(',')).join('\n')}\n`;
}

/**
 * One monthly file through the fetcher's `stream`, hashed as streamed and parsed in memory; only
 * the rows `keep` accepts are held (every row is still shown to `keep`, so it can count). 'absent'
 * for a 404.
 */
async function streamCsv(
  ctx: RunContext,
  url: string,
  keep: (row: readonly string[], header: readonly string[]) => boolean,
): Promise<Streamed | 'absent'> {
  const hash = createHash('sha256');
  const got: { header: string[] | null; rows: string[][]; total: number; contentType: string } = {
    header: null,
    rows: [],
    total: 0,
    contentType: 'text/csv',
  };
  const result = await ctx.fetcher.stream(
    { url, class: 'dataset', maxBytes: MAX_BYTES },
    async (body: Readable, meta) => {
      got.contentType = meta.contentType ?? 'text/csv';
      const decoder = new TextDecoder('utf-8');
      const decode = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          hash.update(chunk);
          done(null, decoder.decode(chunk, { stream: true }));
        },
        flush(done) {
          done(null, decoder.decode());
        },
      });
      const parser = parse({ bom: true, skip_empty_lines: true, relax_column_count: true });
      body.once('error', (error) => decode.destroy(error));
      decode.once('error', (error) => parser.destroy(error));
      body.pipe(decode).pipe(parser);
      for await (const record of parser as AsyncIterable<string[]>) {
        if (got.header === null) {
          got.header = record.map((column) => column.trim());
          continue;
        }
        got.total += 1;
        if (keep(record, got.header)) {
          got.rows.push(record);
        }
      }
      return 'done';
    },
  );
  if (result.kind === 'error' && result.status === 404) {
    return 'absent';
  }
  if (result.kind !== 'streamed') {
    throw new CaptureUsageError(
      `${url}: not answered: ${result.kind}${result.kind === 'disallowed' ? ` ${result.reason}` : ''}`,
    );
  }
  if (result.status !== 200 || got.header === null) {
    throw new CaptureUsageError(`${url}: status ${String(result.status)}`);
  }
  return {
    header: got.header,
    rows: got.rows,
    total: got.total,
    sha256: hash.digest('hex'),
    contentType: got.contentType,
    url,
  };
}

function record(header: readonly string[], row: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  header.forEach((column, i) => {
    out[column] = row[i] ?? '';
  });
  return out;
}

function valueOf(header: readonly string[], row: readonly string[], column: string): string {
  const at = header.indexOf(column);
  return at < 0 ? '' : (row[at] ?? '').trim();
}

// ---------------------------------------------------------------------------------------------
// Redaction

/** What one redaction did, for the sidecar's `redacted: ` entry. */
export type Redaction = {
  readonly file: CsvFile;
  readonly replaced: ReadonlySet<string>;
  readonly emptied: ReadonlySet<string>;
};

/** A Report.csv column outside VA_REPORT_COLUMNS: its fixture value by kind, or null (emptied). */
export function reportFixtureValue(column: string): string | null {
  if (/phone/iu.test(column)) return '555-0100';
  if (/email/iu.test(column)) return 'fixture@example.test';
  if (/address|street/iu.test(column)) return '123 Fixture St';
  if (/city/iu.test(column)) return 'Testville';
  if (/state/iu.test(column)) return 'ZZ';
  if (/zip/iu.test(column)) return '00000';
  if (/submitter|treasurer/iu.test(column)) return 'Fixture Person';
  return null;
}

/** Every column of Report.csv not in VA_REPORT_COLUMNS overwritten by kind, or emptied. */
export function redactReportFile(file: CsvFile): Redaction {
  const read: ReadonlySet<string> = new Set(VA_REPORT_COLUMNS);
  const replaced = new Set<string>();
  const emptied = new Set<string>();
  const rows = file.rows.map((row) =>
    file.header.map((column, i) => {
      const value = row[i] ?? '';
      if (read.has(column)) {
        return value;
      }
      const fixture = reportFixtureValue(column);
      if (fixture === null) {
        if (value !== '') emptied.add(column);
        return '';
      }
      if (value.trim() === '') {
        return '';
      }
      replaced.add(column);
      return fixture;
    }),
  );
  return { file: { header: file.header, rows }, replaced, emptied };
}

/**
 * A ScheduleA.csv row redacted: `ScheduleAId` becomes FIXTURE-<n>; every address, city, state, ZIP,
 * employer, occupation and employment column its fixture value; every name part but
 * `LastOrCompanyName`, and any phone, email or contact id, the fixture value or empty;
 * `LastOrCompanyName` becomes `Person` on an individual's row, and on an organisation's row is kept
 * only when it holds an organisation word (else `Fixture Organisation`).
 */
export function redactScheduleAFile(file: CsvFile): Redaction {
  const replaced = new Set<string>();
  const emptied = new Set<string>();
  const ids = new Map<string, string>();
  const set = (column: string, value: string, fixture: string): string => {
    if (value.trim() === '') return '';
    replaced.add(column);
    return fixture;
  };
  const rows = file.rows.map((row) => {
    const individual = valueOf(file.header, row, 'IsIndividual') !== 'False';
    return file.header.map((column, i) => {
      const value = row[i] ?? '';
      if (column === 'ScheduleAId') {
        let id = ids.get(value);
        if (id === undefined) {
          id = `FIXTURE-${String(ids.size + 1)}`;
          ids.set(value, id);
        }
        return id;
      }
      if (column === 'LastOrCompanyName') {
        if (individual) return set(column, value, 'Person');
        return hasOrganisationWord(value) ? value : set(column, value, 'Fixture Organisation');
      }
      if (/employer|occupation|employment/iu.test(column)) return set(column, value, 'Fixture');
      if (/address|street/iu.test(column)) return set(column, value, '123 Fixture St');
      if (/city/iu.test(column)) return set(column, value, 'Testville');
      if (/state/iu.test(column)) return set(column, value, 'ZZ');
      if (/zip/iu.test(column)) return set(column, value, '00000');
      if (/phone/iu.test(column)) return set(column, value, '555-0100');
      if (/email/iu.test(column)) return set(column, value, 'fixture@example.test');
      if (/name|prefix|suffix/iu.test(column)) return set(column, value, 'Fixture');
      if (/contact/iu.test(column)) {
        if (value !== '') emptied.add(column);
        return '';
      }
      return value;
    });
  });
  return { file: { header: file.header, rows }, replaced, emptied };
}

/** The original individual name tokens and contact values of the rows a file keeps. */
export function originalsOf(
  file: CsvFile,
  kind: 'report' | 'schedule',
): { tokens: Set<string>; values: Set<string> } {
  const tokens = new Set<string>();
  const values = new Set<string>();
  for (const row of file.rows) {
    const individual = valueOf(file.header, row, 'IsIndividual') !== 'False';
    file.header.forEach((column, i) => {
      const value = (row[i] ?? '').trim();
      if (value === '') return;
      if (/address|street|phone|email|zip/iu.test(column)) {
        values.add(value);
        return;
      }
      const personName =
        kind === 'report'
          ? /submitter|treasurer/iu.test(column)
          : column === 'LastOrCompanyName'
            ? individual
            : /name|prefix|suffix/iu.test(column);
      if (personName) {
        for (const token of upperTokens(value)) {
          if (token.length >= 2 && !FIXTURE_TOKENS.has(token)) tokens.add(token);
        }
      }
    });
  }
  return { tokens, values };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** The originals a written text still holds: name tokens and contact values, each as a whole word. */
export function remaining(
  text: string,
  originals: { tokens: ReadonlySet<string>; values: ReadonlySet<string> },
): string[] {
  const upper = text.toUpperCase();
  const words = new Set(upperTokens(upper));
  const hits = [...originals.tokens].filter((token) => words.has(token));
  for (const value of originals.values) {
    if (FIXTURE_VALUES.some((fixture) => fixture.toUpperCase() === value.toUpperCase())) {
      continue;
    }
    const pattern = new RegExp(
      `(?<![A-Z0-9])${escapeRegExp(value.toUpperCase())}(?![A-Z0-9])`,
      'u',
    );
    if (pattern.test(upper)) hits.push(value);
  }
  return hits;
}

/** Sentences of at most 200 characters: the first `head`, the rest continued with `and `. */
function wrap(head: string): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of head.split(' ')) {
    const next = line === '' ? word : `${line} ${word}`;
    if (next.length > 200) {
      lines.push(line);
      line = `and ${word}`;
    } else {
      line = next;
    }
  }
  lines.push(line);
  if (lines.some((entry) => entry.length > 200)) {
    throw new CaptureUsageError('a transformation word is longer than 200 characters');
  }
  return lines;
}

function redactedLines(redaction: Redaction): string[] {
  const parts = [
    ...(redaction.replaced.size === 0
      ? []
      : [`${[...redaction.replaced].sort(byteOrder).join(', ')} replaced by fixture values`]),
    ...(redaction.emptied.size === 0
      ? []
      : [`${[...redaction.emptied].sort(byteOrder).join(', ')} emptied`]),
  ];
  return wrap(`redacted: ${parts.length === 0 ? 'nothing to replace' : parts.join('; ')}`);
}

// ---------------------------------------------------------------------------------------------
// Choosing the two months and the rows

type MonthReports = {
  readonly month: string;
  readonly file: Streamed;
  readonly reports: readonly VaReport[];
};

type Choice = {
  readonly months: readonly [MonthReports, MonthReports];
  readonly committees: readonly string[];
  readonly amended: { readonly kept: string; readonly superseded: readonly string[] };
};

function officeClass(report: VaReport): ReturnType<typeof classifyVaOffice> {
  return classifyVaOffice(report.officeSought);
}

/** A label that may name a statewide office, counted in codes.json with the type it resolves to. */
const STATEWIDE_LABEL = /gov|attorney|atty|lieut|\blt\b/iu;

/**
 * Two months whose reports hold (a) two House committees of one district, (b) an amended period,
 * (c) a district label that is not all digits, (d) a Senate committee, (e) a statewide campaign
 * committee (the governor's first).
 */
function choose(scanned: readonly MonthReports[], skip: ReadonlySet<string>): Choice | null {
  for (let i = 0; i < scanned.length; i += 1) {
    for (let j = i + 1; j < scanned.length; j += 1) {
      const first = scanned[i];
      const second = scanned[j];
      if (first === undefined || second === undefined) continue;
      const union = [...first.reports, ...second.reports].filter(
        (report) => !skip.has(report.committeeCode),
      );
      const legislative = union.filter(
        (r) => officeClass(r) === 'house' || officeClass(r) === 'senate',
      );
      const { superseded } = keepLatestAmendments(legislative);
      const amendedOriginal = superseded[0];
      if (amendedOriginal === undefined) continue;
      const amendedKept = keepLatestAmendments(
        legislative.filter(
          (r) =>
            r.committeeCode === amendedOriginal.committeeCode &&
            r.startDate === amendedOriginal.startDate &&
            r.endDate === amendedOriginal.endDate,
        ),
      );
      const byDistrict = new Map<string, Set<string>>();
      for (const report of legislative.filter((r) => officeClass(r) === 'house')) {
        const district = vaDistrict(report.district);
        if (district === null) continue;
        const set = byDistrict.get(district) ?? new Set<string>();
        set.add(report.committeeCode);
        byDistrict.set(district, set);
      }
      const pair = [...byDistrict.entries()]
        .filter(([, codes]) => codes.size >= 2)
        .sort((a, b) => byteOrder(a[0], b[0]))[0];
      const label = legislative.find((r) => r.district !== null && !/^\d+$/u.test(r.district));
      const senate = legislative.find((r) => officeClass(r) === 'senate');
      const statewide =
        union.find((r) => vaStatewideOfficeOf(r.officeSought) === 'governor') ??
        union.find((r) => officeClass(r) === 'statewide');
      if (
        pair === undefined ||
        label === undefined ||
        senate === undefined ||
        statewide === undefined
      ) {
        continue;
      }
      const committees = [
        ...[...pair[1]].sort(byteOrder).slice(0, 2),
        amendedOriginal.committeeCode,
        label.committeeCode,
        senate.committeeCode,
        statewide.committeeCode,
      ];
      return {
        months: [first, second],
        committees: [...new Set(committees)],
        amended: {
          kept: amendedKept.kept[0]?.reportId ?? '',
          superseded: amendedKept.superseded.map((r) => r.reportId),
        },
      };
    }
  }
  return null;
}

/** A month's Report.csv rows of the chosen committees, the amended period's first, at most 20. */
function reportRowsOf(month: MonthReports, choice: Choice): string[][] {
  const codes = new Set(choice.committees);
  const amended = new Set([choice.amended.kept, ...choice.amended.superseded]);
  const rows = month.file.rows.filter((row) =>
    codes.has(valueOf(month.file.header, row, 'CommitteeCode')),
  );
  const first = rows.filter((row) => amended.has(valueOf(month.file.header, row, 'ReportId')));
  const rest = rows.filter((row) => !amended.has(valueOf(month.file.header, row, 'ReportId')));
  return [...first, ...rest].slice(0, REPORT_ROWS_MAX).map((row) => [...row]);
}

type Candidate = {
  readonly month: 0 | 1;
  readonly row: readonly string[];
  readonly reportId: string;
  readonly individual: boolean;
  readonly name: string;
  readonly cents: number;
};

function familyKey(name: string): string {
  return upperTokens(name)
    .filter((token) => !FORM_WORDS.has(token))
    .join(' ');
}

/**
 * The Schedule A rows kept: the amended period's rows of both reports, an organisation under two
 * spellings, one spelling whose rows for one committee in the test window reach $1,000, four
 * individuals, then other organisations; at most 20 a month. Rows in `excluded` are never picked.
 */
function pickScheduleRows(
  candidates: readonly Candidate[],
  excluded: ReadonlySet<Candidate>,
  reportInfo: ReadonlyMap<string, VaReport>,
  choice: Choice,
): { kept: Candidate[]; missing: string[] } {
  const pool = candidates.filter((c) => !excluded.has(c));
  const kept: Candidate[] = [];
  const perMonth = [0, 0];
  const add = (c: Candidate | undefined): boolean => {
    if (c === undefined || kept.includes(c) || (perMonth[c.month] ?? 0) >= SCHEDULE_ROWS_MAX) {
      return false;
    }
    kept.push(c);
    perMonth[c.month] = (perMonth[c.month] ?? 0) + 1;
    return true;
  };
  const missing: string[] = [];
  const orgs = pool.filter((c) => !c.individual && hasOrganisationWord(c.name));

  // The amended period: rows of the kept report and of the superseded original.
  for (const id of [choice.amended.kept, ...choice.amended.superseded]) {
    if (!pool.slice(0).some((c) => c.reportId === id && add(c))) {
      missing.push(`a row of report ${id}`);
    }
  }
  // An organisation under two spellings.
  const families = new Map<string, Map<string, Candidate>>();
  for (const c of orgs) {
    const key = familyKey(c.name);
    if (key === '') continue;
    const spellings = families.get(key) ?? new Map<string, Candidate>();
    if (!spellings.has(c.name)) spellings.set(c.name, c);
    families.set(key, spellings);
  }
  const twoSpellings = [...families.values()].find((spellings) => spellings.size >= 2);
  if (twoSpellings === undefined) {
    missing.push('an organisation under two spellings');
  } else {
    for (const c of [...twoSpellings.values()].slice(0, 2)) add(c);
  }
  // One spelling of $1,000 or more for one committee in the test window.
  const sums = new Map<string, Candidate[]>();
  for (const c of orgs) {
    const report = reportInfo.get(c.reportId);
    if (
      report === undefined ||
      report.endDate < TEST_WINDOW.from ||
      report.endDate > TEST_WINDOW.to
    ) {
      continue;
    }
    const key = JSON.stringify([report.committeeCode, c.name]);
    sums.set(key, [...(sums.get(key) ?? []), c]);
  }
  const big = [...sums.values()]
    .map((rows) => [...rows].sort((a, b) => b.cents - a.cents))
    .find((rows) => rows.reduce((total, c) => total + c.cents, 0) >= ORG_SUM_MIN_CENTS);
  if (big === undefined) {
    missing.push('an organisation spelling of $1,000 or more for one committee in the window');
  } else {
    let total = 0;
    for (const c of big) {
      if (total >= ORG_SUM_MIN_CENTS) break;
      if (add(c) || kept.includes(c)) total += c.cents;
    }
    if (total < ORG_SUM_MIN_CENTS) {
      missing.push('room for the $1,000 spelling rows');
    }
  }
  // Four individuals, then other organisations.
  let people = kept.filter((c) => c.individual).length;
  for (const c of pool.filter((p) => p.individual)) {
    if (people >= INDIVIDUAL_ROWS_MIN) break;
    if (add(c)) people += 1;
  }
  if (people < INDIVIDUAL_ROWS_MIN) {
    missing.push('four individual rows');
  }
  for (const c of orgs) add(c);
  return { kept, missing };
}

// ---------------------------------------------------------------------------------------------
// The fixtures mode

async function writeMonthFile(
  ctx: RunContext,
  out: string,
  month: string,
  name: 'Report.csv' | 'ScheduleA.csv',
  text: string,
  original: Streamed,
  transformations: string[],
): Promise<void> {
  if (transformations.length > 10) {
    throw new CaptureUsageError(`${month}/${name}: more than 10 transformation entries`);
  }
  await mkdir(join(out, month), { recursive: true });
  await writeFixture(join(out, month, name), Buffer.from(text, 'utf8'), {
    url: vaFileUrl(month, name),
    fetchedAt: ctx.now.toISOString(),
    contentType: original.contentType,
    originalSha256: original.sha256,
    transformations,
  });
}

/** Deletes every made-up `zz-` file under `out` and any folder it leaves empty. */
function removeMadeUp(out: string): void {
  for (const entry of readdirSync(out, { withFileTypes: true })) {
    const path = join(out, entry.name);
    if (entry.isDirectory()) {
      removeMadeUp(path);
      if (readdirSync(path).length === 0) rmSync(path, { recursive: true });
    } else if (entry.name.startsWith('zz-')) {
      rmSync(path);
    }
  }
}

async function captureFixtures(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  const from = args.flags.get('from') ?? DEFAULT_FROM;
  if (!/^\d{4}_\d{2}$/u.test(from)) {
    throw new CaptureUsageError('--from is YYYY_MM');
  }
  const skip = new Set((args.flags.get('skip') ?? '').split(',').filter((code) => code !== ''));
  const current = `${ctx.today.slice(0, 4)}_${ctx.today.slice(5, 7)}`;
  const months = monthsBetween(`${from.replace('_', '-')}-01`, ctx.today)
    .filter((month) => month < current)
    .slice(0, SCAN_MONTHS);

  // 1. Report.csv month by month until two months hold every case.
  const scanned: MonthReports[] = [];
  let choice: Choice | null = null;
  for (const month of months) {
    const file = await streamCsv(ctx, vaFileUrl(month, 'Report.csv'), () => true);
    if (file === 'absent') {
      fail(`${month}: no folder`);
      continue;
    }
    const reports: VaReport[] = [];
    for (const row of file.rows) {
      const parsed = parseVaReportRow(record(file.header, row), month);
      if (!('drop' in parsed)) reports.push(parsed);
    }
    scanned.push({ month, file, reports });
    choice = choose(scanned, skip);
    if (choice !== null) break;
  }
  if (choice === null) {
    throw new CaptureUsageError(
      `no two of ${String(scanned.length)} months hold the four cases; try another --from`,
    );
  }
  const [first, second] = choice.months;
  const reportInfo = new Map<string, VaReport>();
  for (const report of [...first.reports, ...second.reports]) {
    if (choice.committees.includes(report.committeeCode)) reportInfo.set(report.reportId, report);
  }

  // 2. Report.csv cut and redacted; nothing written while an original remains.
  const reportFiles = choice.months.map((month) => {
    const cut: CsvFile = { header: month.file.header, rows: reportRowsOf(month, choice) };
    const redaction = redactReportFile(cut);
    const text = toCsv(redaction.file);
    const hits = remaining(text, originalsOf(cut, 'report'));
    if (hits.length > 0) {
      throw new CaptureUsageError(
        `${month.month}/Report.csv: an original value remains; skip one of ${choice.committees.join(',')} with --skip`,
      );
    }
    return { month, cut, redaction, text };
  });

  // 3. ScheduleA.csv of both months, holding only the chosen reports' rows; codes counted.
  const classes = new Map<string, number>();
  const schedules: Streamed[] = [];
  for (const month of choice.months) {
    const file = await streamCsv(ctx, vaFileUrl(month.month, 'ScheduleA.csv'), (row, header) => {
      const value = valueOf(header, row, 'IsIndividual');
      classes.set(value, (classes.get(value) ?? 0) + 1);
      return reportInfo.has(valueOf(header, row, 'ReportId'));
    });
    if (file === 'absent') {
      throw new CaptureUsageError(`${month.month}/ScheduleA.csv: no file`);
    }
    schedules.push(file);
  }
  const candidates: Candidate[] = [];
  schedules.forEach((file, at) => {
    for (const row of file.rows) {
      let cents = 0;
      try {
        cents = parseCents(cleanAmount(valueOf(file.header, row, 'Amount')));
      } catch (error) {
        if (!(error instanceof AmountFormatError)) throw error;
      }
      candidates.push({
        month: at === 0 ? 0 : 1,
        row,
        reportId: valueOf(file.header, row, 'ReportId'),
        individual: valueOf(file.header, row, 'IsIndividual') !== 'False',
        name: valueOf(file.header, row, 'LastOrCompanyName'),
        cents,
      });
    }
  });

  // 4. Rows picked, redacted and scanned; a row whose original remains is left out and the pick made again.
  const excluded = new Set<Candidate>();
  let written: { text: string; redaction: Redaction; kept: Candidate[] }[] | null = null;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const picked = pickScheduleRows(candidates, excluded, reportInfo, choice);
    if (picked.missing.length > 0) {
      throw new CaptureUsageError(`ScheduleA.csv: no ${picked.missing.join('; no ')}`);
    }
    const results = schedules.map((file, at) => {
      const kept = picked.kept.filter((c) => c.month === at);
      const cut: CsvFile = { header: file.header, rows: kept.map((c) => c.row) };
      const redaction = redactScheduleAFile(cut);
      const text = toCsv(redaction.file);
      return { text, redaction, kept, hits: remaining(text, originalsOf(cut, 'schedule')) };
    });
    const hits = new Set(results.flatMap((result) => result.hits));
    if (hits.size === 0) {
      written = results;
      break;
    }
    const offenders = picked.kept.filter((c) =>
      upperTokens(c.row.join(' ')).some((token) => hits.has(token)),
    );
    if (offenders.length === 0) break;
    for (const c of offenders) excluded.add(c);
  }
  if (written === null) {
    throw new CaptureUsageError('ScheduleA.csv: an original value remains; nothing written');
  }

  // 5. Write the four files with their sidecars, months.json and codes.json.
  await mkdir(out, { recursive: true });
  removeMadeUp(out);
  for (const { month, cut, redaction, text } of reportFiles) {
    const ids = cut.rows.map((row) => valueOf(cut.header, row, 'ReportId'));
    await writeMonthFile(ctx, out, month.month, 'Report.csv', text, month.file, [
      ...wrap(
        `cut to ${String(cut.rows.length)} of ${String(month.file.total)} rows: committees ${choice.committees.join(', ')}; reports ${ids.join(', ')}`,
      ),
      ...redactedLines(redaction),
    ]);
  }
  for (const [at, month] of choice.months.entries()) {
    const schedule = schedules[at];
    const result = written[at];
    if (schedule === undefined || result === undefined) continue;
    const ids = [...new Set(result.kept.map((c) => c.reportId))];
    await writeMonthFile(ctx, out, month.month, 'ScheduleA.csv', result.text, schedule, [
      ...wrap(
        `cut to ${String(result.kept.length)} of ${String(schedule.total)} rows: reports ${ids.join(', ')} of committees ${choice.committees.join(', ')}`,
      ),
      ...redactedLines(result.redaction),
      'ids replaced by FIXTURE-<n>',
      'LastOrCompanyName became Person on an individual row, and Fixture Organisation on an organisation row without an organisation word',
    ]);
  }
  const json = (value: unknown): Buffer =>
    Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await writeFixture(
    join(out, 'months.json'),
    json({ present: [first.month, second.month], absent: [current] }),
    { url: VA_CF_BASE, fetchedAt: ctx.now.toISOString(), contentType: 'application/json' },
  );
  const committeeTypes = new Map<string, number>();
  const officeClasses = new Map<string, number>();
  const statewideSpellings = new Map<string, number>();
  for (const month of choice.months) {
    for (const row of month.file.rows) {
      const type = valueOf(month.file.header, row, 'CommitteeType');
      committeeTypes.set(type, (committeeTypes.get(type) ?? 0) + 1);
      const sought = valueOf(month.file.header, row, 'OfficeSought');
      const office = classifyVaOffice(sought);
      officeClasses.set(office, (officeClasses.get(office) ?? 0) + 1);
      if (STATEWIDE_LABEL.test(sought)) {
        const spelling = `${sought.trim()}|${vaStatewideOfficeOf(sought) ?? ''}`;
        statewideSpellings.set(spelling, (statewideSpellings.get(spelling) ?? 0) + 1);
      }
    }
  }
  const sorted = (counts: ReadonlyMap<string, number>): Record<string, number> =>
    Object.fromEntries([...counts.entries()].sort((a, b) => byteOrder(a[0], b[0])));
  await writeFixture(
    join(out, 'codes.json'),
    json({
      isIndividual: sorted(classes),
      committeeType: sorted(committeeTypes),
      officeClass: sorted(officeClasses),
      statewideSpellings: sorted(statewideSpellings),
    }),
    { url: VA_CF_BASE, fetchedAt: ctx.now.toISOString(), contentType: 'application/json' },
  );
  print(`written ${first.month} and ${second.month}: committees ${choice.committees.join(',')}`);
}

// ---------------------------------------------------------------------------------------------
// check-sum and check-links

type SumCheck = { spelling: string; committees: string[]; from: string; to: string };

function readChecks(path: string): SumCheck[] {
  const json = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  if (!Array.isArray(json)) {
    throw new CaptureUsageError('--checks is a JSON array');
  }
  return json.map((item: unknown, i) => {
    const value = item as Partial<SumCheck> | null;
    if (
      value === null ||
      typeof value.spelling !== 'string' ||
      !Array.isArray(value.committees) ||
      !value.committees.every((code) => typeof code === 'string') ||
      typeof value.from !== 'string' ||
      typeof value.to !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/u.test(value.from) ||
      !/^\d{4}-\d{2}-\d{2}$/u.test(value.to)
    ) {
      throw new CaptureUsageError(`check ${String(i)}: { spelling, committees, from, to }`);
    }
    return {
      spelling: value.spelling,
      committees: value.committees,
      from: value.from,
      to: value.to,
    };
  });
}

/** The date three months after `date`, as the last day of that month. */
function tailEnd(date: string): string {
  const index = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + 3;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
}

async function checkSum(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const checks = readChecks(need(args, 'checks'));
  const wanted = new Set<string>();
  for (const check of checks) {
    const end = tailEnd(check.to) < ctx.today ? tailEnd(check.to) : ctx.today;
    for (const month of monthsBetween(check.from, end)) wanted.add(month);
  }
  const months = [...wanted].sort(byteOrder);
  const reports: VaReport[] = [];
  for (const month of months) {
    const file = await streamCsv(ctx, vaFileUrl(month, 'Report.csv'), () => true);
    if (file === 'absent') continue;
    for (const row of file.rows) {
      const parsed = parseVaReportRow(record(file.header, row), month);
      if (!('drop' in parsed)) reports.push(parsed);
    }
  }
  const kept = keepLatestAmendments(reports).kept;
  const reportsOf = checks.map(
    (check) =>
      new Set(
        kept
          .filter(
            (r) =>
              check.committees.includes(r.committeeCode) &&
              r.endDate >= check.from &&
              r.endDate <= check.to,
          )
          .map((r) => r.reportId),
      ),
  );
  const totals = checks.map(() => ({ cents: 0, rows: 0 }));
  for (const month of months) {
    await streamCsv(ctx, vaFileUrl(month, 'ScheduleA.csv'), (row, header) => {
      if (valueOf(header, row, 'IsIndividual') !== 'False') return false;
      const reportId = valueOf(header, row, 'ReportId');
      const name = valueOf(header, row, 'LastOrCompanyName');
      checks.forEach((check, i) => {
        const total = totals[i];
        if (total === undefined || name !== check.spelling || !reportsOf[i]?.has(reportId)) return;
        try {
          total.cents += parseCents(cleanAmount(valueOf(header, row, 'Amount')));
          total.rows += 1;
        } catch (error) {
          if (!(error instanceof AmountFormatError)) throw error;
        }
      });
      return false;
    });
  }
  totals.forEach((total, i) => {
    print(`${String(i)} ${String(total.cents)} ${String(total.rows)}`);
  });
}

async function headStatus(ctx: RunContext, url: string): Promise<string> {
  const result = await ctx.fetcher.stream({ url, class: 'adapter' }, () =>
    Promise.resolve('abort' as const),
  );
  if (result.kind === 'streamed') return String(result.status);
  if (result.kind === 'error') {
    return result.status === null ? result.reason : String(result.status);
  }
  if (result.kind === 'challenge') return `challenge ${String(result.status)}`;
  return result.kind === 'disallowed' ? `disallowed ${result.reason}` : result.kind;
}

async function checkLinks(ctx: RunContext, args: CaptureArgs): Promise<void> {
  let ids =
    args.flags
      .get('reports')
      ?.split(',')
      .filter((id) => id !== '') ?? null;
  if (ids === null) {
    const current = `${ctx.today.slice(0, 4)}_${ctx.today.slice(5, 7)}`;
    const recent = monthsBetween(`${String(Number(ctx.today.slice(0, 4)) - 1)}-01-01`, ctx.today)
      .filter((month) => month <= current)
      .reverse();
    let latest: VaReport[] = [];
    for (const month of recent) {
      const file = await streamCsv(ctx, vaFileUrl(month, 'Report.csv'), () => true);
      if (file === 'absent') continue;
      for (const row of file.rows) {
        const parsed = parseVaReportRow(record(file.header, row), month);
        if (!('drop' in parsed)) latest.push(parsed);
      }
      break;
    }
    latest = keepLatestAmendments(latest).kept.filter((r) => officeClass(r) === 'house');
    ids = latest
      .map((r) => r.reportId)
      .sort((a, b) => (a.length === b.length ? byteOrder(b, a) : b.length - a.length))
      .slice(0, 3);
  }
  for (const id of ids) {
    const url = vaReportUrl(id);
    if (url === null) {
      throw new CaptureUsageError('a report id is 1 to 12 digits');
    }
    print(`${id} ${await headStatus(ctx, url)}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The command line

export type CaptureArgs = { mode: string; flags: ReadonlyMap<string, string> };

/** `<mode> --name value ...`; every flag takes a value. */
export function parseCaptureArgs(argv: readonly string[]): CaptureArgs {
  const [mode, ...rest] = argv;
  if (mode === undefined) {
    throw new CaptureUsageError('usage: va-elect-capture.ts <fixtures|check-sum|check-links> ...');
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
};

/** Runs one mode; 2 on a usage error, a refused capture, or when the bucket is the pipeline's home. */
export async function runVaElectCapture(argv: readonly string[]): Promise<number> {
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("va-elect-capture never uses the pipeline's home");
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
  process.exitCode = await runVaElectCapture(process.argv.slice(2));
}
