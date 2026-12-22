// The `ma-ocpf` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/ma-ocpf-capture.ts <mode> ...
// Modes: `fixtures --out <dir>` (the adapter's saved samples, the files' codes and the totals
// check counts), `statewide --out <dir>` (one statewide campaign's saved reports and items beside
// them, and the statewide seats' report counts), `check-sum` (the totals check counts alone) and `check-links --report <id>` (the
// status of the MA scope's search page and of one report's page, which the adapter links only once
// it answers 200). Test and capture code only: no
// command imports it. Every request goes through the pipeline's fetcher (`stream`), with the
// project's user agent and every rule of the crawl policy. Each year's zip is requested once per
// mode and held in memory, never written to disk, the cache or the bucket; rows are redacted in
// memory and only the redacted copy is written. The tool never uses the pipeline's home bucket.
import { createHash } from 'node:crypto';
import type { Hash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { moneyAgreement } from '@citizenrun/shared/funding';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import { loadFundingFiles } from '../../lib/data-files.ts';
import type { FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import { repoRoot } from '../../lib/paths.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  classify,
  latestSummaries,
  personTotals,
  secondSourceSum,
} from '../../money/state/rows.ts';
import type {
  StateContributionRow,
  StateSummaryRow,
  StateWindow,
} from '../../money/state/types.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  MA_CHAMBER_OFFICES,
  MA_DROPPED_TYPES,
  MA_ITEMS_MEMBER,
  MA_LATE_REPORT_TYPE,
  MA_OTHER_RECEIPTS,
  MA_REPORTS_MEMBER,
  MA_REPORT_PAGE,
  MA_SUMMARY_REPORT_TYPES,
  MA_ZIP_MAX_BYTES,
  makeMaOcpfAdapter,
  maOcpfCfZipUrl,
  maOcpfEntry,
  maReportPage,
  maSeat,
  maWindowYears,
  parseMaDate,
  readMaZip,
  tsvRecords,
} from './ma-ocpf.ts';

export const SOURCE_IDS = ['ma-ocpf-cf'] as const;

/** The pipeline's home bucket, which this tool never uses. */
const HOME_BUCKET = 'data';
const ROWS_MAX = 20;
/** The filers per chamber whose items the fixture choice looks at. */
const POOL_PER_CHAMBER = 12;
/** The statewide filers whose items the statewide fixture choice looks at. */
const POOL_STATEWIDE = 12;
/** The statewide fixture's items: organisations' and individuals'. */
const STATEWIDE_ROWS_MAX = 8;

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
  'LOCAL',
  'FEDERATION',
  'FIREFIGHTERS',
  'SOCIETY',
  'LEAGUE',
  'CLUB',
  'GROUP',
  'BROTHERHOOD',
  'TEAMSTERS',
  'WORKERS',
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
]);

/** The values the redaction writes; never scanned for as originals. */
const FIXTURE_WORDS: ReadonlySet<string> = new Set([
  'FIXTURE',
  'PERSON',
  'TESTVILLE',
  'ZZ',
  'EXAMPLE',
  'TEST',
  '00000',
  '555',
  '0100',
]);

/** The report columns kept as filed: ids, codes, dates, totals, the candidate's name, the committee and the seat. */
const REPORT_KEPT: ReadonlySet<string> = new Set([
  'Report_ID',
  'GUID',
  'CPF_ID',
  'Filer_CPF_ID',
  'Report_Type_ID',
  'Report_Type_Description',
  'Is_Amendment',
  'Amendment_To_Report_ID',
  'Filing_Date',
  'Reporting_Period',
  'Report_Year',
  'Start_Date',
  'End_Date',
  'Start_Balance',
  'Receipts_Total',
  'Subtotal',
  'Expenditures_Total',
  'End_Balance',
  'Inkinds_Total',
  'Receipts_Unitemized_Total',
  'Receipts_Itemized_Total',
  'Expenditures_Unitemized_Total',
  'Expenditures_Itemized_Total',
  'Inkinds_Unitemized_Total',
  'Inkinds_Itemized_Total',
  'Liabilities_Itemized_Total',
  'Savings_Total',
  'Out_Of_Pocket_Itemized_Total',
  'Out_Of_Pocket_Unitemized_Total',
  'Deposit_Sequence',
  'Payments_Made',
  'Interest',
  'OCPF_Candidate_First_Name',
  'OCPF_Candidate_Last_Name',
  'OCPF_Full_Name',
  'OCPF_Depository_Bank_Name',
  'OCPF_District_Code',
  'OCPF_Office',
  'OCPF_District',
  'OCPF_Comm_Name',
  'Payment_Date',
  'In_Transit_Adjustment',
  '',
]);

/** The item columns kept as filed on every row: ids, codes, dates and amounts. */
const ITEM_KEPT: ReadonlySet<string> = new Set([
  'Report_ID',
  'Record_Type_ID',
  'Date',
  'Amount',
  'Related_CPF_ID',
  'Tender_Type_ID',
  'Is_Supported',
  'Is_Previous_Year_Receipt',
  '',
]);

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

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function upperTokens(value: string): string[] {
  return value
    .toUpperCase()
    .split(/[^A-Z0-9]+/u)
    .filter((token) => token !== '');
}

export function hasOrganisationWord(name: string): boolean {
  return upperTokens(name).some((token) => ORGANISATION_WORDS.has(token));
}

/** The last complete two-year period before the one `today` is in: the fixture's window. */
export function lastCompletePeriod(today: string): { from: string; to: string; cycle: number } {
  const year = Number.parseInt(today.slice(0, 4), 10);
  const end = (year % 2 === 0 ? year : year + 1) - 2;
  return { from: `${String(end - 1)}-01-01`, to: `${String(end)}-12-31`, cycle: end };
}

function hashing(hash: Hash): Transform {
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      callback(null, chunk);
    },
  });
}

function unquote(value: string): string {
  const trimmed = value.trim();
  return trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
    ? trimmed.slice(1, -1).trim()
    : trimmed;
}

function count(counts: Record<string, number>, key: string, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

function sorted(counts: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => byteOrder(a, b)));
}

/**
 * A year's zip, held in memory only: the tool reads the body once at the network's pace and parses
 * the copy in memory as often as it needs. Nothing is written to disk, the cache or the bucket.
 * Null when the year's zip is not published (404).
 */
async function downloadZip(ctx: RunContext, year: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  const got = { bytes: 0, tooLarge: false };
  const result = await ctx.fetcher.stream(
    { url: maOcpfCfZipUrl(year), class: 'dataset', maxBytes: MA_ZIP_MAX_BYTES },
    async (body) => {
      for await (const chunk of body) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        got.bytes += buffer.length;
        if (got.bytes > MA_ZIP_MAX_BYTES) {
          got.tooLarge = true;
          return 'abort';
        }
        chunks.push(buffer);
      }
      return 'done';
    },
  );
  if (result.kind === 'error' && result.status === 404) {
    fail(`${String(year)}: not published`);
    return null;
  }
  if (got.tooLarge) {
    throw new CaptureUsageError('a zip is larger than the adapter reads');
  }
  if (result.kind !== 'streamed') {
    throw new CaptureUsageError(`the request was not answered: ${result.kind}`);
  }
  if (result.status !== 200 || result.aborted) {
    throw new CaptureUsageError(`the request failed with status ${String(result.status)}`);
  }
  fail(`${String(year)}: downloaded ${String(got.bytes)} bytes`);
  return Buffer.concat(chunks);
}

type Member = { readonly header: readonly string[]; readonly sha256: string };

/**
 * One read of a zip held in memory, front to back: each member `readers` names is read line by line
 * (the header to `onHeader`, every record of the header's width to `onRecord`); the others are
 * skipped. Returns every member name in zip order and each read member's header and hash.
 */
async function readZip(
  zip: Buffer,
  readers: ReadonlyMap<
    string,
    { onHeader: (header: readonly string[]) => void; onRecord: (record: string[]) => void }
  >,
): Promise<{ names: string[]; members: Map<string, Member> }> {
  const names: string[] = [];
  const members = new Map<string, Member>();
  await readMaZip(Readable.from([zip], { objectMode: false }), async (name, open) => {
    names.push(name);
    const reader = readers.get(name);
    if (reader === undefined) {
      return 'skip';
    }
    const hash = createHash('sha256');
    const entry = open().pipe(hashing(hash));
    let header: readonly string[] | null = null;
    for await (const record of tsvRecords(entry)) {
      if (header === null) {
        header = record.map((column) => unquote(column));
        reader.onHeader(header);
        continue;
      }
      if (record.length !== header.length) {
        continue;
      }
      reader.onRecord([...record]);
    }
    members.set(name, { header: header ?? [], sha256: hash.digest('hex') });
    return 'consume';
  });
  return { names, members };
}

/** A fetcher that serves the zips held in memory, so the adapter itself reads them. */
function memoryFetcher(zips: ReadonlyMap<number, Buffer>): Fetcher {
  const byUrl = new Map([...zips].map(([year, zip]) => [maOcpfCfZipUrl(year), zip]));
  const refuse = (): Promise<FetchResult> => Promise.reject(new Error('stream only'));
  return {
    fetch: refuse,
    download: refuse,
    async stream(req, consume): Promise<StreamResult> {
      const zip = byUrl.get(req.url);
      if (zip === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const verdict = await consume(Readable.from([zip], { objectMode: false }), {
        status: 200,
        contentType: 'application/octet-stream',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: zip.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: zip.length,
        aborted: verdict === 'abort',
      };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The years' files

type ItemRow = {
  readonly year: number;
  readonly values: string[];
  readonly reportId: string;
  readonly type: string;
  readonly date: string | null;
  readonly name: string;
};

type ReportRow = {
  readonly year: number;
  readonly values: string[];
  readonly reportId: string;
  readonly filerId: string;
  readonly type: string;
  readonly office: string;
  readonly end: string | null;
};

type YearRead = {
  readonly year: number;
  readonly names: string[];
  readonly reportHeader: readonly string[];
  readonly itemHeader: readonly string[];
  readonly reportSha: string;
  readonly itemSha: string;
  readonly reports: Map<string, ReportRow>;
  /** The items of chamber reports, by filer, only for the filers `keepItems` names. */
  readonly items: Map<string, ItemRow[]>;
};

type Codes = {
  offices: Record<string, number>;
  /** The statewide seats' reports, by the seat's office text (`maSeat`). */
  statewideSeats: Record<string, number>;
  reportTypes: Record<string, number>;
  itemTypesByReportType: Record<string, number>;
  receiptTypes: Record<string, number>;
};

function emptyCodes(): Codes {
  return {
    offices: {},
    statewideSeats: {},
    reportTypes: {},
    itemTypesByReportType: {},
    receiptTypes: {},
  };
}

function isChamber(office: string): boolean {
  return Object.hasOwn(MA_CHAMBER_OFFICES, office);
}

/**
 * One year's reports of the chamber and statewide campaigns (each report's office its seat's,
 * `maSeat`) and, for the filers `keepItems` accepts, their items. The codes count the chamber
 * reports' types and items, and the statewide seats' reports.
 */
async function readYear(
  year: number,
  zip: Buffer,
  codes: Codes,
  keepItems: (filerId: string) => boolean,
  itemsOfFiler: Map<string, number> | null,
  period: { from: string; to: string },
): Promise<YearRead> {
  const reports = new Map<string, ReportRow>();
  const items = new Map<string, ItemRow[]>();
  let rc: ((column: string) => number) | null = null;
  let ic: ((column: string) => number) | null = null;
  const at = (index: number, record: readonly string[]): string =>
    index < 0 ? '' : unquote(record[index] ?? '');
  const read = await readZip(
    zip,
    new Map([
      [
        MA_REPORTS_MEMBER,
        {
          onHeader: (header: readonly string[]) => {
            rc = (column) => header.indexOf(column);
          },
          onRecord: (record: string[]) => {
            if (rc === null) return;
            const filed = at(rc('OCPF_Office'), record);
            count(codes.offices, filed);
            const district = at(rc('OCPF_District'), record);
            const seat = maSeat(filed, district === '' ? null : district);
            if (seat === null) return;
            const office = seat.officeText;
            const type = at(rc('Report_Type_ID'), record);
            if (isChamber(office)) count(codes.reportTypes, type);
            else count(codes.statewideSeats, office);
            const reportId = at(rc('Report_ID'), record);
            reports.set(reportId, {
              year,
              values: record,
              reportId,
              filerId: at(rc('CPF_ID'), record),
              type,
              office,
              end: parseMaDate(at(rc('End_Date'), record)),
            });
          },
        },
      ],
      [
        MA_ITEMS_MEMBER,
        {
          onHeader: (header: readonly string[]) => {
            ic = (column) => header.indexOf(column);
          },
          onRecord: (record: string[]) => {
            if (ic === null) return;
            const report = reports.get(at(ic('Report_ID'), record));
            if (report === undefined) return;
            const type = at(ic('Record_Type_ID'), record);
            if (isChamber(report.office)) {
              count(codes.itemTypesByReportType, `${type}|${report.type}`);
              if (type.startsWith('2')) count(codes.receiptTypes, type);
            }
            const date = parseMaDate(at(ic('Date'), record));
            if (
              itemsOfFiler !== null &&
              Object.hasOwn(maOcpfEntry.profile.classes, type) &&
              date !== null &&
              date >= period.from &&
              date <= period.to
            ) {
              itemsOfFiler.set(report.filerId, (itemsOfFiler.get(report.filerId) ?? 0) + 1);
            }
            if (!keepItems(report.filerId)) return;
            const list = items.get(report.filerId) ?? [];
            list.push({
              year,
              values: record,
              reportId: report.reportId,
              type,
              date,
              name: at(ic('Name'), record),
            });
            items.set(report.filerId, list);
          },
        },
      ],
    ]),
  );
  const reportMember = read.members.get(MA_REPORTS_MEMBER);
  const itemMember = read.members.get(MA_ITEMS_MEMBER);
  if (reportMember === undefined || itemMember === undefined) {
    throw new CaptureUsageError('a zip holds no reports or items file');
  }
  return {
    year,
    names: read.names,
    reportHeader: reportMember.header,
    itemHeader: itemMember.header,
    reportSha: reportMember.sha256,
    itemSha: itemMember.sha256,
    reports,
    items,
  };
}

// ---------------------------------------------------------------------------------------------
// The totals check counts (D-944)

/**
 * The adapter over the period's zips held in memory, for every chamber filer: how many filers the
 * summaries were withheld from and how the offered ones compare. Counts only; no name, no figure.
 */
async function totalsCounts(
  outer: RunContext,
  zips: ReadonlyMap<number, Buffer>,
  period: { from: string; to: string; cycle: number },
  filerIds: readonly string[],
): Promise<string[]> {
  const adapter = makeMaOcpfAdapter();
  const tally: Record<string, number> = {};
  const log = createLogger({
    service: 'pipeline',
    level: 'info',
    sink: (line) => {
      const event = JSON.parse(line) as {
        event?: string;
        summaries_withheld?: Record<string, number>;
      };
      if (event.event !== 'ma_ocpf_cf.pass') return;
      for (const [reason, n] of Object.entries(event.summaries_withheld ?? {})) {
        count(tally, `withheld_by_${reason}`, n);
      }
    },
  });
  const ctx = createRunContext({
    env: outer.env,
    now: outer.now,
    bucket: outer.bucket,
    fetcher: memoryFetcher(zips),
    log,
  });
  const window: StateWindow = {
    rule: 'two_year_dated',
    cycle: period.cycle,
    from: period.from,
    to: period.to,
    chamber: null,
    filerIds: [...filerIds].sort(),
  };
  const rows: StateContributionRow[] = [];
  for await (const row of adapter.contributions(ctx, window)) rows.push(row);
  const summaries: StateSummaryRow[] = [];
  for await (const row of adapter.summaries?.(ctx, window) ?? []) summaries.push(row);
  const classified = classify(rows, maOcpfEntry.profile).rows;
  const latest = latestSummaries(summaries);
  const offered = new Set(summaries.map((row) => row.filerId));
  for (const filerId of window.filerIds) {
    const totals = personTotals([filerId], window, classified);
    if (!offered.has(filerId)) {
      count(
        tally,
        totals.totalCents === null || totals.totalCents === 0 ? 'no_rows_no_summary' : 'withheld',
      );
      continue;
    }
    const second = secondSourceSum([filerId], window, latest);
    const agreement = moneyAgreement(totals.totalCents, second?.cents ?? null);
    count(tally, `offered_${agreement}`);
  }
  for (const entry of adapter.report().rowsDropped)
    count(tally, `dropped_${entry.reason}`, entry.count);
  return Object.entries(sorted(tally)).map(([key, value]) => `totals ${key} ${String(value)}`);
}

// ---------------------------------------------------------------------------------------------
// Choosing and redacting the fixture rows

function spellingFamily(name: string): string {
  return upperTokens(name)
    .filter((token) => !FORM_WORDS.has(token))
    .join(' ');
}

function spellingKey(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/gu, ' ').toUpperCase();
}

type Choice = {
  readonly filers: readonly string[];
  readonly items: ItemRow[];
  readonly unmet: string[];
};

/**
 * The fixture's two filers (a House and a Senate campaign) and their items: one organisation under
 * two spellings when the pool holds one, organisations' rows, three individuals' rows of each
 * filer, a receipt that is not a contribution, an unitemised aggregate, an in-kind gift or bank
 * credit, a late contribution report's item, an item dated before the period and one dated in it
 * on a report of the next year.
 */
export function chooseItems(
  pool: ReadonlyMap<string, ItemRow[]>,
  reports: ReadonlyMap<string, ReportRow>,
  chambers: ReadonlyMap<string, string>,
  period: { from: string; to: string },
): Choice {
  const classes = maOcpfEntry.profile.classes;
  const inPeriod = (row: ItemRow): boolean =>
    row.date !== null && row.date >= period.from && row.date <= period.to;
  const usable = (row: ItemRow): boolean =>
    inPeriod(row) && reports.get(row.reportId)?.type !== MA_LATE_REPORT_TYPE;
  const orgRow = (row: ItemRow): boolean =>
    usable(row) && classes[row.type] === 'organisation' && hasOrganisationWord(row.name);
  const house = [...pool.keys()].filter((id) => chambers.get(id) === 'House').sort();
  const senate = [...pool.keys()].filter((id) => chambers.get(id) === 'Senate').sort();
  let pair: { a: string; b: string; spellings: [ItemRow, ItemRow] | null } | null = null;
  for (const a of house) {
    for (const b of senate) {
      const families = new Map<string, ItemRow>();
      for (const row of (pool.get(a) ?? []).filter(orgRow)) {
        families.set(spellingFamily(row.name), row);
      }
      const other = (pool.get(b) ?? []).filter(orgRow).find((row) => {
        const first = families.get(spellingFamily(row.name));
        return first !== undefined && spellingKey(first.name) !== spellingKey(row.name);
      });
      if (other !== undefined) {
        const first = families.get(spellingFamily(other.name));
        if (first !== undefined) {
          pair = { a, b, spellings: [first, other] };
          break;
        }
      }
      pair ??= { a, b, spellings: null };
    }
    if (pair?.spellings !== null && pair !== null) break;
  }
  if (pair === null) {
    throw new CaptureUsageError('no House and Senate filer with items in the period');
  }
  const picked: ItemRow[] = [];
  const unmet: string[] = [];
  const add = (row: ItemRow | undefined, need: string): void => {
    if (row === undefined) unmet.push(need);
    else if (!picked.includes(row)) picked.push(row);
  };
  if (pair.spellings === null) unmet.push('one organisation under two spellings');
  else {
    for (const row of pair.spellings) add(row, 'spelling');
  }
  for (const filerId of [pair.a, pair.b]) {
    const rows = pool.get(filerId) ?? [];
    add(
      rows.find((row) => orgRow(row) && !picked.includes(row)),
      `an organisation's row of ${filerId}`,
    );
    rows
      .filter((row) => usable(row) && classes[row.type] === 'individual')
      .slice(0, 3)
      .forEach((row) => {
        add(row, 'individual');
      });
  }
  const both = [...(pool.get(pair.a) ?? []), ...(pool.get(pair.b) ?? [])];
  add(
    both.find((row) => inPeriod(row) && Object.hasOwn(MA_OTHER_RECEIPTS, row.type)),
    'a receipt that is not a contribution',
  );
  add(
    both.find((row) => inPeriod(row) && MA_DROPPED_TYPES[row.type] === 'unitemised'),
    'an unitemised aggregate',
  );
  add(
    both.find(
      (row) =>
        inPeriod(row) &&
        (MA_DROPPED_TYPES[row.type] === 'in_kind' || MA_DROPPED_TYPES[row.type] === 'bank_credit'),
    ),
    'an in-kind gift or a bank credit',
  );
  add(
    both.find(
      (row) =>
        inPeriod(row) &&
        Object.hasOwn(classes, row.type) &&
        reports.get(row.reportId)?.type === MA_LATE_REPORT_TYPE,
    ),
    "a late contribution report's item",
  );
  add(
    both.find(
      (row) =>
        Object.hasOwn(classes, row.type) &&
        row.date !== null &&
        row.date < period.from &&
        MA_SUMMARY_REPORT_TYPES.has(reports.get(row.reportId)?.type ?? ''),
    ),
    'an item dated before the period',
  );
  add(
    both.find(
      (row) =>
        usable(row) &&
        Object.hasOwn(classes, row.type) &&
        row.year > Number.parseInt(period.to.slice(0, 4), 10),
    ),
    "an item of the period on the next year's report",
  );
  return { filers: [pair.a, pair.b], items: picked, unmet };
}

type Redaction = { readonly replaced: Set<string>; readonly emptied: Set<string> };

/** The fixture value of a column not kept as filed; '' empties it. */
function fixtureValue(column: string, individual: boolean): string {
  if (column === 'City') return 'Testville';
  if (column === 'State') return 'ZZ';
  if (column === 'Zip') return '00000';
  if (column === 'Name') return individual ? 'Person' : '';
  if (column === 'First_Name') return 'Fixture';
  if (column === 'Occupation' || column === 'Employer') return 'Fixture';
  if (column === 'Reimbursee') return 'Person';
  return '';
}

function redactCells(
  header: readonly string[],
  values: readonly string[],
  kept: (column: string) => boolean,
  individual: boolean,
  redaction: Redaction,
): string[] {
  return header.map((column, i) => {
    const original = values[i] ?? '';
    if (kept(column) || unquote(original) === '') {
      return original;
    }
    const fixture = fixtureValue(column, individual);
    (fixture === '' ? redaction.emptied : redaction.replaced).add(column);
    return fixture;
  });
}

/** The rows as tab-separated text with LF line ends (the files end lines with CRLF). */
function tsv(header: readonly string[], rows: readonly (readonly string[])[]): Buffer {
  return Buffer.from(`${[header, ...rows].map((row) => row.join('\t')).join('\n')}\n`, 'utf8');
}

const FOUR_DECIMALS = /^(-?\d+\.\d{2})00$/u;

/**
 * A report's cells with each amount written with two decimals where the file's last two of four
 * are zero: a six-figure balance in four decimals reads like a phone number to the redaction scan.
 */
function twoDecimals(cells: readonly string[]): string[] {
  return cells.map((value) => FOUR_DECIMALS.exec(value)?.[1] ?? value);
}

/**
 * The original personal values the written rows still hold outside their public columns: every
 * token of three or more letters or digits of a redacted value, as a whole word.
 */
function remaining(
  rows: readonly (readonly string[])[],
  isPublic: (row: number, column: number) => boolean,
  originals: ReadonlySet<string>,
): number {
  const words = new Set<string>();
  rows.forEach((row, r) => {
    row.forEach((value, c) => {
      if (!isPublic(r, c)) upperTokens(value).forEach((token) => words.add(token));
    });
  });
  return [...originals].filter((token) => words.has(token)).length;
}

function originalTokens(
  header: readonly string[],
  rows: readonly (readonly string[])[],
  kept: (row: number, column: string) => boolean,
): Set<string> {
  const tokens = new Set<string>();
  rows.forEach((row, r) => {
    header.forEach((column, c) => {
      if (kept(r, column)) return;
      for (const token of upperTokens(row[c] ?? '')) {
        if (token.length >= 3 && !FIXTURE_WORDS.has(token)) tokens.add(token);
      }
    });
  });
  return tokens;
}

function redactedLines(redaction: Redaction): string[] {
  const lines: string[] = [];
  const wrap = (head: string, columns: readonly string[]): void => {
    let line = head;
    for (const column of columns) {
      const next = line.endsWith(': ') ? `${line}${column}` : `${line}, ${column}`;
      if (next.length > 190) {
        lines.push(line);
        line = `redacted: ${column}`;
      } else {
        line = next;
      }
    }
    if (!line.endsWith(': ')) lines.push(line);
  };
  wrap('redacted: replaced by fixture values: ', [...redaction.replaced].sort());
  wrap('redacted: emptied: ', [...redaction.emptied].sort());
  return lines;
}

// ---------------------------------------------------------------------------------------------
// The fixtures mode

/** The years a capture reads: the period's window years, and the filer list's years. */
function captureYears(
  today: string,
  period: { from: string; to: string; cycle: number },
): number[] {
  const window: StateWindow = {
    rule: 'two_year_dated',
    cycle: period.cycle,
    from: period.from,
    to: period.to,
    chamber: null,
    filerIds: ['0'],
  };
  const year = Number.parseInt(today.slice(0, 4), 10);
  return [...new Set([...maWindowYears(window, today), year - 1, year])].sort((a, b) => a - b);
}

async function downloadAll(
  ctx: RunContext,
  years: readonly number[],
): Promise<Map<number, Buffer>> {
  const zips = new Map<number, Buffer>();
  for (const year of years) {
    const zip = await downloadZip(ctx, year);
    if (zip !== null) zips.set(year, zip);
  }
  return zips;
}

async function captureFixtures(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  await mkdir(out, { recursive: true });
  const period = lastCompletePeriod(ctx.today);
  const zips = await downloadAll(ctx, captureYears(ctx.today, period));
  const codes = emptyCodes();
  // First pass: every chamber report and, per filer, its contributions in the period.
  const itemsOfFiler = new Map<string, number>();
  const firstPass: YearRead[] = [];
  for (const [year, zip] of zips) {
    firstPass.push(await readYear(year, zip, codes, () => false, itemsOfFiler, period));
  }
  const allReports = new Map<string, ReportRow>();
  for (const read of firstPass) for (const [id, report] of read.reports) allReports.set(id, report);
  const chamberOf = new Map<string, string>();
  const newestEnd = new Map<string, string>();
  for (const report of allReports.values()) {
    const end = report.end ?? '';
    if (end >= (newestEnd.get(report.filerId) ?? '')) {
      newestEnd.set(report.filerId, end);
      chamberOf.set(report.filerId, report.office);
    }
  }
  const filerIds = [
    ...new Set(
      [...allReports.values()]
        .filter((report) => isChamber(report.office))
        .map((report) => report.filerId),
    ),
  ].sort();
  const windowZips = new Map(
    [...zips].filter(([year]) =>
      maWindowYears(
        {
          rule: 'two_year_dated',
          cycle: period.cycle,
          from: period.from,
          to: period.to,
          chamber: null,
          filerIds,
        },
        ctx.today,
      ).includes(year),
    ),
  );
  for (const line of await totalsCounts(ctx, windowZips, period, filerIds)) print(line);
  // The pool: per chamber, the filers with most contributions in the period.
  const poolFilers = new Set<string>();
  for (const office of Object.keys(MA_CHAMBER_OFFICES)) {
    [...itemsOfFiler]
      .filter(([filerId]) => chamberOf.get(filerId) === office)
      .sort(([a, x], [b, y]) => y - x || byteOrder(a, b))
      .slice(0, POOL_PER_CHAMBER)
      .forEach(([filerId]) => poolFilers.add(filerId));
  }
  // Second pass: the pool's items.
  const reads: YearRead[] = [];
  for (const [year, zip] of zips) {
    reads.push(await readYear(year, zip, emptyCodes(), (id) => poolFilers.has(id), null, period));
  }
  const pool = new Map<string, ItemRow[]>();
  for (const read of reads) {
    for (const [filerId, rows] of read.items)
      pool.set(filerId, [...(pool.get(filerId) ?? []), ...rows]);
  }
  const choice = chooseItems(pool, allReports, chamberOf, period);
  for (const need of choice.unmet) fail(`report-items: no row found for ${need}`);
  const fetchedAt = ctx.now.toISOString();

  // Clear made-up files the capture replaces.
  for (const name of await readdir(out)) {
    if (name.startsWith('zz-')) await rm(join(out, name));
  }

  await writeFixture(
    join(out, 'zip-entries.json'),
    Buffer.from(
      `${JSON.stringify(Object.fromEntries(reads.map((read) => [String(read.year), read.names])), null, 2)}\n`,
      'utf8',
    ),
    { url: maOcpfCfZipUrl(period.cycle), fetchedAt, contentType: 'application/json' },
  );

  const classes = maOcpfEntry.profile.classes;
  let itemCount = 0;
  let reportCount = 0;
  for (const read of reads) {
    const items = choice.items.filter((row) => row.year === read.year).slice(0, ROWS_MAX);
    // The reports of the chosen items, and each chosen filer's newest report of the year.
    const wanted = new Set(items.map((row) => row.reportId));
    for (const filerId of choice.filers) {
      const newest = [...read.reports.values()]
        .filter((report) => report.filerId === filerId)
        .sort(
          (a, b) => byteOrder(b.end ?? '', a.end ?? '') || byteOrder(b.reportId, a.reportId),
        )[0];
      if (newest !== undefined) wanted.add(newest.reportId);
    }
    const reports = [...read.reports.values()]
      .filter((report) => wanted.has(report.reportId))
      .slice(0, ROWS_MAX);
    if (reports.length === 0) continue;
    const url = maOcpfCfZipUrl(read.year);

    const reportRedaction: Redaction = { replaced: new Set(), emptied: new Set() };
    const reportKept = (column: string): boolean => REPORT_KEPT.has(column);
    const reportOut = reports.map((report) =>
      redactCells(read.reportHeader, report.values, reportKept, false, reportRedaction),
    );
    const reportOriginals = originalTokens(
      read.reportHeader,
      reports.map((report) => report.values),
      (_, column) => reportKept(column),
    );
    if (
      remaining(reportOut, (_, c) => reportKept(read.reportHeader[c] ?? ''), reportOriginals) > 0
    ) {
      throw new CaptureUsageError('reports: an original value remains; nothing written');
    }
    await writeFixture(
      join(out, `ocpf-${String(read.year)}-reports.txt`),
      tsv(read.reportHeader, reportOut.map(twoDecimals)),
      {
        url,
        fetchedAt,
        contentType: 'text/tab-separated-values',
        originalSha256: read.reportSha,
        transformations: [
          `cut to the header and the ${String(reportOut.length)} reports of the fixture items and the fixture filers' newest of ${String(read.year)}`,
          ...redactedLines(reportRedaction),
          'amounts written with two decimals where the last two of four are zero; line ends written as LF',
          'candidate and committee names, offices, districts, dates, totals and report ids are as filed',
        ],
      },
    );
    reportCount += reportOut.length;

    const itemRedaction: Redaction = { replaced: new Set(), emptied: new Set() };
    const individual = (row: ItemRow): boolean => classes[row.type] === 'individual';
    const itemKept =
      (row: ItemRow) =>
      (column: string): boolean =>
        ITEM_KEPT.has(column) ||
        column === 'Item_ID' ||
        (column === 'Name' &&
          classes[row.type] === 'organisation' &&
          hasOrganisationWord(row.name));
    const itemOut = items.map((row, i) => {
      const cells = redactCells(
        read.itemHeader,
        row.values,
        itemKept(row),
        individual(row),
        itemRedaction,
      );
      const idAt = read.itemHeader.indexOf('Item_ID');
      if (idAt >= 0) cells[idAt] = `FIXTURE-${String(read.year)}-${String(i + 1)}`;
      return cells;
    });
    const itemOriginals = originalTokens(
      read.itemHeader,
      items.map((row) => row.values),
      (r, column) => {
        const row = items[r];
        return row !== undefined && itemKept(row)(column);
      },
    );
    const itemPublic = (r: number, c: number): boolean => {
      const row = items[r];
      return row !== undefined && itemKept(row)(read.itemHeader[c] ?? '');
    };
    if (remaining(itemOut, itemPublic, itemOriginals) > 0) {
      throw new CaptureUsageError('items: an original value remains; nothing written');
    }
    await writeFixture(
      join(out, `ocpf-${String(read.year)}-report-items.txt`),
      tsv(read.itemHeader, itemOut),
      {
        url,
        fetchedAt,
        contentType: 'text/tab-separated-values',
        originalSha256: read.itemSha,
        transformations: [
          `cut to ${String(itemOut.length)} items of filers ${choice.filers.join(', ')} (${period.from} to ${period.to} and its edges)`,
          ...redactedLines(itemRedaction),
          'line ends written as LF',
          'Item_ID replaced by FIXTURE-<year>-<n>; organisation names, record types, dates and amounts are as filed',
        ],
      },
    );
    itemCount += itemOut.length;
  }

  await writeFixture(
    join(out, 'codes.json'),
    Buffer.from(
      `${JSON.stringify(
        {
          years: [...zips.keys()],
          offices: sorted(codes.offices),
          reportTypes: sorted(codes.reportTypes),
          itemTypesByReportType: sorted(codes.itemTypesByReportType),
          receiptTypes: sorted(codes.receiptTypes),
        },
        null,
        2,
      )}\n`,
      'utf8',
    ),
    { url: maOcpfCfZipUrl(period.cycle), fetchedAt, contentType: 'application/json' },
  );
  print(
    `wrote fixtures: ${String(reportCount)} reports, ${String(itemCount)} items, ${String(choice.unmet.length)} unmet; filers ${choice.filers.join(', ')}`,
  );
}

// ---------------------------------------------------------------------------------------------
// The statewide mode

/**
 * The statewide fixture's filer and at most STATEWIDE_ROWS_MAX of its items dated in the period on
 * a report that is not a late contribution report: organisations' items by an organisation word
 * and individuals' items. The filer is the pool's one with most such organisations' items (then
 * the lowest id).
 */
export function chooseStatewideItems(
  pool: ReadonlyMap<string, ItemRow[]>,
  reports: ReadonlyMap<string, ReportRow>,
  period: { from: string; to: string },
): { filer: string; items: ItemRow[]; unmet: string[] } {
  const classes = maOcpfEntry.profile.classes;
  const usable = (row: ItemRow): boolean =>
    row.date !== null &&
    row.date >= period.from &&
    row.date <= period.to &&
    reports.get(row.reportId)?.type !== MA_LATE_REPORT_TYPE;
  const orgRow = (row: ItemRow): boolean =>
    usable(row) && classes[row.type] === 'organisation' && hasOrganisationWord(row.name);
  const best = [...pool]
    .map(([filerId, own]) => ({ filerId, own, orgs: own.filter(orgRow).length }))
    .sort(
      (a, b) =>
        b.orgs - a.orgs || a.filerId.length - b.filerId.length || byteOrder(a.filerId, b.filerId),
    )[0];
  if (best === undefined) {
    throw new CaptureUsageError('no statewide filer with items in the period');
  }
  const unmet: string[] = [];
  const orgs = best.own.filter(orgRow).slice(0, 4);
  if (orgs.length === 0) unmet.push("an organisation's item");
  const people = best.own.filter((row) => usable(row) && classes[row.type] === 'individual');
  if (people.length === 0) unmet.push("an individual's item");
  return {
    filer: best.filerId,
    items: [...orgs, ...people.slice(0, 4)].slice(0, STATEWIDE_ROWS_MAX),
    unmet,
  };
}

/**
 * One statewide campaign's reports and items, redacted as the fixtures mode's, in files of their
 * own beside them (`statewide-ocpf-<year>-reports.txt`, `statewide-ocpf-<year>-report-items.txt`,
 * for each year holding a chosen item), and the statewide seats' report counts.
 */
async function captureStatewide(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  await mkdir(out, { recursive: true });
  const period = lastCompletePeriod(ctx.today);
  const zips = await downloadAll(ctx, captureYears(ctx.today, period));
  const codes = emptyCodes();
  // First pass: every chamber and statewide report and, per filer, its contributions in the period.
  const itemsOfFiler = new Map<string, number>();
  const allReports = new Map<string, ReportRow>();
  for (const [year, zip] of zips) {
    const read = await readYear(year, zip, codes, () => false, itemsOfFiler, period);
    for (const [id, report] of read.reports) allReports.set(id, report);
  }
  // Each filer's seat: its newest report's.
  const seatOf = new Map<string, string>();
  const newestEnd = new Map<string, string>();
  for (const report of allReports.values()) {
    const end = report.end ?? '';
    if (end >= (newestEnd.get(report.filerId) ?? '')) {
      newestEnd.set(report.filerId, end);
      seatOf.set(report.filerId, report.office);
    }
  }
  const statewide = (filerId: string): boolean =>
    (maOcpfEntry.profile.statewideOfficeOf?.(seatOf.get(filerId) ?? null) ?? null) !== null;
  const poolFilers = new Set(
    [...itemsOfFiler]
      .filter(([filerId]) => statewide(filerId))
      .sort(([a, x], [b, y]) => y - x || byteOrder(a, b))
      .slice(0, POOL_STATEWIDE)
      .map(([filerId]) => filerId),
  );
  // Second pass: the pool's items.
  const reads: YearRead[] = [];
  for (const [year, zip] of zips) {
    reads.push(await readYear(year, zip, emptyCodes(), (id) => poolFilers.has(id), null, period));
  }
  const pool = new Map<string, ItemRow[]>();
  for (const read of reads) {
    for (const [filerId, rows] of read.items)
      pool.set(filerId, [...(pool.get(filerId) ?? []), ...rows]);
  }
  const choice = chooseStatewideItems(pool, allReports, period);
  for (const unmet of choice.unmet) fail(`statewide report-items: no row found for ${unmet}`);
  const fetchedAt = ctx.now.toISOString();
  const classes = maOcpfEntry.profile.classes;
  let written = 0;
  for (const read of reads) {
    const items = choice.items.filter((row) => row.year === read.year);
    // The reports of the chosen items, and the filer's newest report of the year (which lists the
    // filer in a run reading only the latest years).
    const wanted = new Set(items.map((row) => row.reportId));
    const newest = [...read.reports.values()]
      .filter((report) => report.filerId === choice.filer)
      .sort((a, b) => byteOrder(b.end ?? '', a.end ?? '') || byteOrder(b.reportId, a.reportId))[0];
    if (newest !== undefined) wanted.add(newest.reportId);
    if (wanted.size === 0) continue;
    const reports = [...read.reports.values()]
      .filter((report) => wanted.has(report.reportId))
      .slice(0, ROWS_MAX);
    const url = maOcpfCfZipUrl(read.year);

    const reportRedaction: Redaction = { replaced: new Set(), emptied: new Set() };
    const reportKept = (column: string): boolean => REPORT_KEPT.has(column);
    const reportOut = reports.map((report) =>
      redactCells(read.reportHeader, report.values, reportKept, false, reportRedaction),
    );
    const reportOriginals = originalTokens(
      read.reportHeader,
      reports.map((report) => report.values),
      (_, column) => reportKept(column),
    );
    if (
      remaining(reportOut, (_, c) => reportKept(read.reportHeader[c] ?? ''), reportOriginals) > 0
    ) {
      throw new CaptureUsageError('statewide reports: an original value remains; nothing written');
    }
    await writeFixture(
      join(out, `statewide-ocpf-${String(read.year)}-reports.txt`),
      tsv(read.reportHeader, reportOut.map(twoDecimals)),
      {
        url,
        fetchedAt,
        contentType: 'text/tab-separated-values',
        originalSha256: read.reportSha,
        transformations: [
          `cut to the header and the ${String(reportOut.length)} reports of statewide filer ${choice.filer}'s fixture items and its newest of ${String(read.year)}`,
          ...redactedLines(reportRedaction),
          'amounts written with two decimals where the last two of four are zero; line ends written as LF',
          'candidate and committee names, offices, districts, dates, totals and report ids are as filed',
        ],
      },
    );
    written += 1;

    const itemRedaction: Redaction = { replaced: new Set(), emptied: new Set() };
    const individual = (row: ItemRow): boolean => classes[row.type] === 'individual';
    const itemKept =
      (row: ItemRow) =>
      (column: string): boolean =>
        ITEM_KEPT.has(column) ||
        column === 'Item_ID' ||
        (column === 'Name' &&
          classes[row.type] === 'organisation' &&
          hasOrganisationWord(row.name));
    const itemOut = items.map((row, i) => {
      const cells = redactCells(
        read.itemHeader,
        row.values,
        itemKept(row),
        individual(row),
        itemRedaction,
      );
      const idAt = read.itemHeader.indexOf('Item_ID');
      if (idAt >= 0) cells[idAt] = `FIXTURE-${String(read.year)}-${String(900 + i + 1)}`;
      return cells;
    });
    const itemOriginals = originalTokens(
      read.itemHeader,
      items.map((row) => row.values),
      (r, column) => {
        const row = items[r];
        return row !== undefined && itemKept(row)(column);
      },
    );
    const itemPublic = (r: number, c: number): boolean => {
      const row = items[r];
      return row !== undefined && itemKept(row)(read.itemHeader[c] ?? '');
    };
    if (remaining(itemOut, itemPublic, itemOriginals) > 0) {
      throw new CaptureUsageError('statewide items: an original value remains; nothing written');
    }
    await writeFixture(
      join(out, `statewide-ocpf-${String(read.year)}-report-items.txt`),
      tsv(read.itemHeader, itemOut),
      {
        url,
        fetchedAt,
        contentType: 'text/tab-separated-values',
        originalSha256: read.itemSha,
        transformations: [
          `cut to ${String(itemOut.length)} items of statewide filer ${choice.filer} (${period.from} to ${period.to})`,
          ...redactedLines(itemRedaction),
          'line ends written as LF',
          'Item_ID replaced by FIXTURE-<year>-<n>; organisation names, record types, dates and amounts are as filed',
        ],
      },
    );
    written += 1;
  }
  const filers: Record<string, number> = {};
  for (const [filerId, office] of seatOf) if (statewide(filerId)) count(filers, office);
  await writeFixture(
    join(out, 'statewide-codes.json'),
    Buffer.from(
      `${JSON.stringify(
        {
          years: [...zips.keys()],
          statewideSeatReports: sorted(codes.statewideSeats),
          statewideFilers: sorted(filers),
        },
        null,
        2,
      )}\n`,
      'utf8',
    ),
    { url: maOcpfCfZipUrl(period.cycle), fetchedAt, contentType: 'application/json' },
  );
  written += 1;
  print(
    `wrote ${String(written)} fixtures: ${String(choice.items.length)} items of statewide filer ${choice.filer}, ${String(choice.unmet.length)} unmet`,
  );
}

// ---------------------------------------------------------------------------------------------
// The check-sum mode

async function checkSum(ctx: RunContext): Promise<void> {
  const period = lastCompletePeriod(ctx.today);
  const window: StateWindow = {
    rule: 'two_year_dated',
    cycle: period.cycle,
    from: period.from,
    to: period.to,
    chamber: null,
    filerIds: ['0'],
  };
  const zips = await downloadAll(ctx, maWindowYears(window, ctx.today));
  const codes = emptyCodes();
  const filerIds = new Set<string>();
  for (const [year, zip] of zips) {
    const read = await readYear(year, zip, codes, () => false, null, period);
    for (const report of read.reports.values()) filerIds.add(report.filerId);
  }
  for (const line of await totalsCounts(ctx, zips, period, [...filerIds])) print(line);
}

// ---------------------------------------------------------------------------------------------
// The check-links mode

/** The MA scope's search page and one report's page: each one's status and final host. */
async function checkLinks(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const entry = loadFundingFiles(repoRoot()).scopes.find(
    (scope) => scope.scope === maOcpfEntry.state,
  );
  if (entry === undefined || entry.scope === 'federal') {
    print('no_scope_entry');
    throw new NoScopeEntry();
  }
  const reportId = need(args, 'report');
  const page = maReportPage(reportId);
  if (page === null || !page.startsWith(MA_REPORT_PAGE)) {
    throw new CaptureUsageError('--report is not a report id');
  }
  for (const url of [entry.state_site_url, page]) {
    const result = await ctx.fetcher.stream({ url, class: 'crawl' }, () =>
      Promise.resolve('abort'),
    );
    if (result.kind !== 'streamed') {
      print(
        `${result.kind}${result.kind === 'disallowed' ? `:${result.reason}` : ''} ${new URL(url).host}`,
      );
      continue;
    }
    print(`${String(result.status)} ${new URL(result.finalUrl).host}`);
  }
}

/** check-links found no MA scope entry; the tool exits 2 having made no request. */
class NoScopeEntry extends Error {
  override readonly name = 'NoScopeEntry';
}

// ---------------------------------------------------------------------------------------------
// The command line

export type CaptureArgs = { mode: string; flags: ReadonlyMap<string, string> };

/** `<mode> --name value ...`; every flag takes a value. */
export function parseCaptureArgs(argv: readonly string[]): CaptureArgs {
  const [mode, ...rest] = argv;
  if (mode === undefined) {
    throw new CaptureUsageError(
      'usage: ma-ocpf-capture.ts <fixtures|statewide|check-sum|check-links> ...',
    );
  }
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i] ?? '';
    const flagValue = rest[i + 1];
    if (!name.startsWith('--') || flagValue === undefined) {
      throw new CaptureUsageError(`a flag needs a value: ${name}`);
    }
    flags.set(name.slice(2), flagValue);
  }
  return { mode, flags };
}

function need(args: CaptureArgs, name: string): string {
  const flagValue = args.flags.get(name);
  if (flagValue === undefined || flagValue === '') {
    throw new CaptureUsageError(`missing --${name}`);
  }
  return flagValue;
}

const MODES: Readonly<Record<string, (ctx: RunContext, args: CaptureArgs) => Promise<void>>> = {
  fixtures: captureFixtures,
  statewide: captureStatewide,
  'check-sum': checkSum,
  'check-links': checkLinks,
};

/** Runs one mode; 2 on a usage error, a refused capture, no MA scope entry, or the pipeline's home bucket. */
export async function runMaOcpfCapture(argv: readonly string[]): Promise<number> {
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
  if (
    args.mode === 'check-links' &&
    !loadFundingFiles(repoRoot()).scopes.some((scope) => scope.scope === maOcpfEntry.state)
  ) {
    print('no_scope_entry');
    return 2;
  }
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("ma-ocpf-capture never uses the pipeline's home");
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
    if (error instanceof NoScopeEntry) {
      return 2;
    }
    throw error;
  }
  return 0;
}

const entryPoint = process.argv[1];
if (entryPoint !== undefined && realpathSync(entryPoint) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runMaOcpfCapture(process.argv.slice(2));
}
