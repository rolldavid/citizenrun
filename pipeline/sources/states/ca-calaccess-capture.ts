// The `ca-calaccess` capture tool, run by hand on the owner's machine:
//   pnpm --filter @citizenrun/pipeline exec tsx sources/states/ca-calaccess-capture.ts <mode> ...
// Modes: `fixtures --out <dir>` (the adapter's saved samples, the export's codes and the totals
// check counts), `statewide --out <dir>` (one statewide campaign's saved samples beside them, and
// the statewide office codes' counts), `check-sum` (the totals check counts alone) and
// `check-links` (the status of the CA scope's search page; the adapter links no report page).
// Test and capture code only: no command imports it. Every request goes through the pipeline's
// fetcher (`stream`), with the project's user agent and every rule of the crawl policy. The
// export is requested once per mode and held in memory, never written to disk, the cache or the
// bucket; rows are redacted in memory and only the redacted copy is written. The tool never uses
// the pipeline's home bucket.
import { createHash } from 'node:crypto';
import type { Hash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import { loadFundingFiles } from '../../lib/data-files.ts';
import { repoRoot } from '../../lib/paths.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import { writeFixture } from '../../testing/money-fixtures.ts';
import {
  CA_CALACCESS_ZIP,
  CA_COVER_COLUMNS,
  CA_COVER_MEMBER,
  CA_RECEIPTS_MEMBER,
  CA_RECEIPT_COLUMNS,
  CA_RECEIPT_SCHEDULE,
  CA_SUMMARY_COLUMNS,
  CA_SUMMARY_MEMBER,
  CA_TRANSFER_TYPE,
  CA_ZIP_MAX_BYTES,
  caCalaccessEntry,
  caCalaccessProfile,
  caFilersOf,
  cleanAmount,
  columnsOf,
  latestCovers,
  parseCaCover,
  parseCaDate,
  readCaZip,
  tsvRecords,
} from './ca-calaccess.ts';
import type { CaFiling, Columns, CoverOutcome } from './ca-calaccess.ts';

export const SOURCE_IDS = ['ca-calaccess-cf'] as const;

/** The pipeline's home bucket, which this tool never uses. */
const HOME_BUCKET = 'data';
const ROWS_MAX = 20;
/** The candidate filers per chamber whose receipts the fixture choice looks at. */
const POOL_PER_CHAMBER = 12;

/** The fixture files `fixtures` writes, each with its sidecar. */
export const CA_FIXTURE_NAMES = [
  'zip-entries.json',
  'CVR_CAMPAIGN_DISCLOSURE_CD.TSV',
  'RCPT_CD.TSV',
  'SMRY_CD.TSV',
  'codes.json',
] as const;

/** The fixture files `statewide` writes beside them, each with its sidecar. */
export const CA_STATEWIDE_FIXTURE_NAMES = [
  'statewide-CVR_CAMPAIGN_DISCLOSURE_CD.TSV',
  'statewide-RCPT_CD.TSV',
  'statewide-SMRY_CD.TSV',
  'statewide-codes.json',
] as const;

/** The statewide filers whose receipts the statewide fixture choice looks at. */
const STATEWIDE_POOL = 4;
/** The statewide fixture's receipts: organisations', individuals' and a party's. */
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
  'TRIBE',
  'NATION',
  'GROUP',
  'FOUNDATION',
  'CLUB',
  'LEAGUE',
  'SOCIETY',
  'BANK',
  'CAMPAIGN',
  'FEDERATION',
  'FIREFIGHTERS',
  'ASSOCIATES',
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

/** The cover columns kept as filed: ids, codes, dates, the committee's and candidate's names and the seat. */
const COVER_KEPT: ReadonlySet<string> = new Set([
  ...CA_COVER_COLUMNS,
  'REC_TYPE',
  'FILER_NAMT',
  'FILER_NAMS',
  'REPORT_NUM',
  'RPT_DATE',
  'STMT_TYPE',
  'LATE_RPTNO',
  'ELECT_DATE',
  'CMTTE_TYPE',
  'CONTROL_YN',
  'SPONSOR_YN',
  'PRIMFRM_YN',
  'BRDBASE_YN',
  'RPT_ATT_CB',
  'CMTTE_ID',
  'RPTFROMDT',
  'RPTTHRUDT',
  'CAND_NAMT',
  'OFFIC_DSCR',
  'JURIS_CD',
  'JURIS_DSCR',
  'OFF_S_H_CD',
  'SUP_OPP_CD',
  'CAND_ID',
]);

/** The receipt columns kept as filed on every row: ids, codes, dates and amounts. */
const RECEIPT_KEPT: ReadonlySet<string> = new Set([
  'FILING_ID',
  'AMEND_ID',
  'LINE_ITEM',
  'REC_TYPE',
  'FORM_TYPE',
  'ENTITY_CD',
  'AMOUNT',
  'RCPT_DATE',
  'DATE_THRU',
  'MEMO_CODE',
  'TRAN_TYPE',
  'CMTE_ID',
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

/**
 * The zip's bytes, held in memory only: the tool reads the body once at the network's pace and
 * parses the copy in memory as often as it needs. Nothing is written to disk, the cache or the
 * bucket.
 */
async function downloadZip(ctx: RunContext): Promise<Buffer[]> {
  const chunks: Buffer[] = [];
  const got = { bytes: 0, tooLarge: false };
  const result = await ctx.fetcher.stream(
    { url: CA_CALACCESS_ZIP, class: 'dataset', maxBytes: CA_ZIP_MAX_BYTES },
    async (body) => {
      for await (const chunk of body) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        got.bytes += buffer.length;
        if (got.bytes > CA_ZIP_MAX_BYTES) {
          got.tooLarge = true;
          return 'abort';
        }
        chunks.push(buffer);
      }
      return 'done';
    },
  );
  if (got.tooLarge) {
    throw new CaptureUsageError('the zip is larger than the adapter reads');
  }
  if (result.kind !== 'streamed') {
    throw new CaptureUsageError(`the request was not answered: ${result.kind}`);
  }
  if (result.status !== 200 || result.aborted) {
    throw new CaptureUsageError(`the request failed with status ${String(result.status)}`);
  }
  fail(`downloaded ${String(got.bytes)} bytes`);
  return chunks;
}

type Member = { readonly header: readonly string[]; readonly sha256: string };

/**
 * One read of the zip held in memory, front to back: each member `readers` names is read line by
 * line (the header to `onHeader`, every record of the header's width to `onRecord`); the others
 * are skipped. Returns every member name in zip order and each read member's header and hash.
 */
async function readZip(
  zip: readonly Buffer[],
  readers: ReadonlyMap<
    string,
    { onHeader: (header: readonly string[]) => void; onRecord: (record: readonly string[]) => void }
  >,
): Promise<{ names: string[]; members: Map<string, Member>; malformed: number }> {
  const names: string[] = [];
  const members = new Map<string, Member>();
  let malformed = 0;
  const progress = { at: '' };
  const beat = setInterval(() => {
    fail(`progress: at ${progress.at}`);
  }, 60_000);
  beat.unref();
  try {
    await readCaZip(Readable.from(zip, { objectMode: false }), async (name, open) => {
      names.push(name);
      const reader = readers.get(name);
      if (reader === undefined) {
        return 'skip';
      }
      progress.at = name;
      const hash = createHash('sha256');
      const entry = open().pipe(hashing(hash));
      let header: readonly string[] | null = null;
      for await (const record of tsvRecords(entry)) {
        if (header === null) {
          header = record.map((column) => column.trim());
          reader.onHeader(header);
          continue;
        }
        if (record.length !== header.length) {
          malformed += 1;
          continue;
        }
        reader.onRecord(record);
      }
      members.set(name, { header: header ?? [], sha256: hash.digest('hex') });
      return 'consume';
    });
  } finally {
    clearInterval(beat);
  }
  return { names, members, malformed };
}

function centsOf(text: string): number | null {
  try {
    return parseCents(cleanAmount(text));
  } catch (error) {
    if (error instanceof AmountFormatError) return null;
    throw error;
  }
}

function count(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

function sorted(counts: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => byteOrder(a, b)));
}

// ---------------------------------------------------------------------------------------------
// The covers pass

type CoverPass = {
  readonly filers: ReturnType<typeof caFilersOf>['filers'];
  readonly index: Map<string, CaFiling>;
  /** Every cover row of a listed (chamber or statewide) filing, all amendments, for the fixture. */
  readonly rows: Map<string, string[][]>;
  readonly codes: { coverForms: Record<string, number>; coverOffices: Record<string, number> };
  readonly header: readonly string[];
  readonly names: string[];
  readonly sha256: string;
};

async function readCovers(zip: readonly Buffer[]): Promise<CoverPass> {
  const coverForms: Record<string, number> = {};
  const coverOffices: Record<string, number> = {};
  const outcomes: CoverOutcome[] = [];
  const rows = new Map<string, string[][]>();
  let cols: Columns | null = null;
  const read = await readZip(
    zip,
    new Map([
      [
        CA_COVER_MEMBER,
        {
          onHeader: (header: readonly string[]) => {
            cols = columnsOf(header, CA_COVER_COLUMNS);
            if (cols.missing !== null) {
              throw new CaptureUsageError(`the covers lack ${cols.missing}`);
            }
          },
          onRecord: (record: readonly string[]) => {
            if (cols === null) return;
            const form = (record[cols.at('FORM_TYPE')] ?? '').trim();
            const entity = (record[cols.at('ENTITY_CD')] ?? '').trim();
            count(coverForms, `${form}|${entity}`);
            if (form === 'F460') {
              count(coverOffices, `${entity}|${(record[cols.at('OFFICE_CD')] ?? '').trim()}`);
            }
            const outcome = parseCaCover(record, cols);
            if (outcome.kind === 'cover' || outcome.kind === 'other') {
              outcomes.push(outcome);
            }
            if (outcome.kind === 'cover') {
              const list = rows.get(outcome.cover.filingId) ?? [];
              list.push([...record]);
              rows.set(outcome.cover.filingId, list);
            }
          },
        },
      ],
    ]),
  );
  const member = read.members.get(CA_COVER_MEMBER);
  if (member === undefined) {
    throw new CaptureUsageError('the zip holds no cover table');
  }
  const built = caFilersOf(latestCovers(outcomes));
  fail(`covers: ${String(built.filers.length)} filers, ${String(built.index.size)} filings`);
  return {
    filers: built.filers,
    index: built.index,
    rows,
    codes: { coverForms, coverOffices },
    header: member.header,
    names: read.names,
    sha256: member.sha256,
  };
}

// ---------------------------------------------------------------------------------------------
// The receipts and summaries pass

type Receipt = {
  readonly values: string[];
  readonly filingId: string;
  readonly amend: number;
  readonly form: string;
  readonly entity: string;
  readonly memo: boolean;
  readonly date: string | null;
  readonly cents: number | null;
  readonly name: string;
  /** A transfer in from another committee (TRAN_TYPE X), which the adapter drops. */
  readonly transfer: boolean;
};

type SummaryLines = Map<string, Map<number, Record<string, number | null>>>;

type DetailPass = {
  readonly receipts: Map<string, Receipt[]>;
  readonly summaries: SummaryLines;
  readonly summaryRows: Map<string, string[][]>;
  readonly receiptHeader: readonly string[];
  readonly summaryHeader: readonly string[];
  readonly receiptSha: string;
  readonly summarySha: string;
  readonly codes: Record<string, Record<string, number>>;
  /** Per filing of the period, the itemised Schedule A cents at each amendment. */
  readonly itemised: Map<string, Map<number, number>>;
  readonly malformed: number;
};

const SUMMARY_KEYS = ['F460|1', 'A|1', 'A|2', 'A|3'];

async function readDetails(
  zip: readonly Buffer[],
  periodFilings: ReadonlyMap<string, CaFiling>,
  poolFilings: ReadonlySet<string>,
): Promise<DetailPass> {
  const receipts = new Map<string, Receipt[]>();
  const summaries: SummaryLines = new Map();
  const summaryRows = new Map<string, string[][]>();
  const itemised = new Map<string, Map<number, number>>();
  const codes: Record<string, Record<string, number>> = {
    receiptEntityAll: {},
    receiptEntityScheduleA: {},
    receiptEntityChamberScheduleA: {},
    receiptForm: {},
    receiptMemo: {},
    receiptTranType: {},
    summaryLines: {},
  };
  let rc: Columns | null = null;
  let sc: Columns | null = null;
  const at = (cols: Columns, record: readonly string[], column: string): string =>
    (record[cols.at(column)] ?? '').trim();
  const read = await readZip(
    zip,
    new Map([
      [
        CA_RECEIPTS_MEMBER,
        {
          onHeader: (header: readonly string[]) => {
            rc = columnsOf(header, CA_RECEIPT_COLUMNS);
            if (rc.missing !== null) {
              throw new CaptureUsageError(`the receipts lack ${rc.missing}`);
            }
          },
          onRecord: (record: readonly string[]) => {
            if (rc === null) return;
            const form = at(rc, record, 'FORM_TYPE');
            const entity = at(rc, record, 'ENTITY_CD');
            count(codes.receiptEntityAll ?? {}, entity);
            count(codes.receiptForm ?? {}, form);
            const filingId = at(rc, record, 'FILING_ID');
            const amend = Number.parseInt(at(rc, record, 'AMEND_ID'), 10);
            if (poolFilings.has(filingId) && Number.isSafeInteger(amend)) {
              const list = receipts.get(filingId) ?? [];
              list.push({
                values: [...record],
                filingId,
                amend,
                form,
                entity,
                memo: at(rc, record, 'MEMO_CODE') !== '',
                date: parseCaDate(at(rc, record, 'RCPT_DATE')),
                cents: centsOf(at(rc, record, 'AMOUNT')),
                name: at(rc, record, 'CTRIB_NAML'),
                transfer: at(rc, record, 'TRAN_TYPE').toUpperCase() === CA_TRANSFER_TYPE,
              });
              receipts.set(filingId, list);
            }
            if (form !== CA_RECEIPT_SCHEDULE) return;
            count(codes.receiptEntityScheduleA ?? {}, entity);
            count(codes.receiptMemo ?? {}, at(rc, record, 'MEMO_CODE'));
            count(codes.receiptTranType ?? {}, at(rc, record, 'TRAN_TYPE'));
            const filing = periodFilings.get(filingId);
            if (filing !== undefined) {
              count(codes.receiptEntityChamberScheduleA ?? {}, entity);
              const memo = at(rc, record, 'MEMO_CODE') !== '';
              const cents = centsOf(at(rc, record, 'AMOUNT'));
              if (!memo && cents !== null && Number.isSafeInteger(amend)) {
                const byAmend = itemised.get(filingId) ?? new Map<number, number>();
                byAmend.set(amend, (byAmend.get(amend) ?? 0) + cents);
                itemised.set(filingId, byAmend);
              }
            }
          },
        },
      ],
      [
        CA_SUMMARY_MEMBER,
        {
          onHeader: (header: readonly string[]) => {
            sc = columnsOf(header, CA_SUMMARY_COLUMNS);
            if (sc.missing !== null) {
              throw new CaptureUsageError(`the summaries lack ${sc.missing}`);
            }
          },
          onRecord: (record: readonly string[]) => {
            if (sc === null) return;
            const filingId = at(sc, record, 'FILING_ID');
            if (!periodFilings.has(filingId)) return;
            const key = `${at(sc, record, 'FORM_TYPE')}|${at(sc, record, 'LINE_ITEM')}`;
            count(codes.summaryLines ?? {}, key);
            if (!SUMMARY_KEYS.includes(key)) return;
            const amend = Number.parseInt(at(sc, record, 'AMEND_ID'), 10);
            if (!Number.isSafeInteger(amend)) return;
            const byAmend =
              summaries.get(filingId) ?? new Map<number, Record<string, number | null>>();
            const lines = byAmend.get(amend) ?? {};
            lines[key] = centsOf(at(sc, record, 'AMOUNT_A'));
            byAmend.set(amend, lines);
            summaries.set(filingId, byAmend);
            if (poolFilings.has(filingId)) {
              const list = summaryRows.get(filingId) ?? [];
              list.push([...record]);
              summaryRows.set(filingId, list);
            }
          },
        },
      ],
    ]),
  );
  const receiptMember = read.members.get(CA_RECEIPTS_MEMBER);
  const summaryMember = read.members.get(CA_SUMMARY_MEMBER);
  if (receiptMember === undefined || summaryMember === undefined) {
    throw new CaptureUsageError('the zip holds no receipts or summary table');
  }
  return {
    receipts,
    summaries,
    summaryRows,
    receiptHeader: receiptMember.header,
    summaryHeader: summaryMember.header,
    receiptSha: receiptMember.sha256,
    summarySha: summaryMember.sha256,
    codes,
    itemised,
    malformed: read.malformed,
  };
}

// ---------------------------------------------------------------------------------------------
// The totals check counts (D-944)

/** Whether two cent figures agree within 0.1% of the second (money_gate_03's rule). */
function agrees(a: number, b: number): boolean {
  return (a === 0 && b === 0) || Math.abs(a - b) * 1000 <= Math.max(b, 0);
}

/**
 * Over the period's chamber filings at their latest amendment: how the itemised Schedule A sum
 * compares with the summary lines. Counts only; no name, no figure of a filing.
 */
function totalsCounts(details: DetailPass, filings: ReadonlyMap<string, CaFiling>): string[] {
  const tally: Record<string, number> = {};
  for (const [filingId, filing] of filings) {
    const lines = details.summaries.get(filingId)?.get(filing.amend);
    const items = details.itemised.get(filingId)?.get(filing.amend) ?? 0;
    if (lines === undefined) {
      count(tally, 'no_summary_at_latest');
      continue;
    }
    const f1 = lines['F460|1'];
    const a1 = lines['A|1'];
    const a2 = lines['A|2'];
    const a3 = lines['A|3'];
    count(tally, 'filings');
    if (f1 === undefined || f1 === null) {
      count(tally, 'no_f460_line_1');
      continue;
    }
    if (a3 !== undefined && a3 !== null) count(tally, a3 === f1 ? 'a3_eq_f1' : 'a3_ne_f1');
    if (a1 !== undefined && a1 !== null) count(tally, a1 === items ? 'a1_eq_items' : 'a1_ne_items');
    if (
      a1 !== undefined &&
      a1 !== null &&
      a2 !== undefined &&
      a2 !== null &&
      a3 !== undefined &&
      a3 !== null
    ) {
      count(tally, a1 + a2 === a3 ? 'a1_plus_a2_eq_a3' : 'a1_plus_a2_ne_a3');
    }
    count(tally, agrees(items, f1) ? 'items_agree_f1' : 'items_differ_f1');
    const second = f1 - (a2 ?? 0);
    count(tally, agrees(items, second) ? 'items_agree_f1_less_a2' : 'items_differ_f1_less_a2');
    if (a2 === undefined || a2 === null) count(tally, 'no_a2');
  }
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
  readonly receipts: Receipt[];
  readonly unmet: string[];
};

/**
 * The fixture's two filers (an Assembly and a Senate committee) and at most 20 of their receipts:
 * one organisation under two spellings when the pool holds one, organisations' and a party's rows,
 * three individuals' rows of each filer, a memo entry, a row of a filing's earlier amendment, a row
 * of another schedule and a row dated before the period.
 */
export function chooseReceipts(
  pool: ReadonlyMap<string, Receipt[]>,
  index: ReadonlyMap<string, CaFiling>,
  chambers: ReadonlyMap<string, string>,
  period: { from: string; to: string },
  classes: Readonly<Record<string, string>>,
): Choice {
  const byFiler = new Map<string, Receipt[]>();
  for (const [filingId, rows] of pool) {
    const filerId = index.get(filingId)?.filerId;
    if (filerId === undefined) continue;
    byFiler.set(filerId, [...(byFiler.get(filerId) ?? []), ...rows]);
  }
  const latest = (row: Receipt): boolean => index.get(row.filingId)?.amend === row.amend;
  const usable = (row: Receipt): boolean =>
    latest(row) &&
    row.form === CA_RECEIPT_SCHEDULE &&
    !row.memo &&
    row.cents !== null &&
    row.date !== null &&
    row.date >= period.from &&
    row.date <= period.to;
  const orgRow = (row: Receipt): boolean =>
    usable(row) && classes[row.entity] === 'organisation' && hasOrganisationWord(row.name);
  const house = [...byFiler.keys()].filter((id) => chambers.get(id) === 'ASM').sort();
  const senate = [...byFiler.keys()].filter((id) => chambers.get(id) === 'SEN').sort();
  let pair: { a: string; b: string; spellings: [Receipt, Receipt] | null } | null = null;
  for (const a of house) {
    for (const b of senate) {
      const families = new Map<string, Receipt>();
      for (const row of (byFiler.get(a) ?? []).filter(orgRow)) {
        families.set(spellingFamily(row.name), row);
      }
      const other = (byFiler.get(b) ?? []).filter(orgRow).find((row) => {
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
    throw new CaptureUsageError('no Assembly and Senate filer with receipts in the period');
  }
  const picked: Receipt[] = [];
  const unmet: string[] = [];
  const add = (row: Receipt | undefined, need: string): void => {
    if (row === undefined) unmet.push(need);
    else if (!picked.includes(row)) picked.push(row);
  };
  if (pair.spellings === null) unmet.push('one organisation under two spellings');
  else {
    for (const row of pair.spellings) add(row, 'spelling');
  }
  for (const filerId of [pair.a, pair.b]) {
    const rows = byFiler.get(filerId) ?? [];
    add(
      rows.find((row) => orgRow(row) && !picked.includes(row)),
      `an organisation's row of ${filerId}`,
    );
    rows
      .filter((row) => usable(row) && classes[row.entity] === 'individual')
      .slice(0, 3)
      .forEach((row) => {
        add(row, 'individual');
      });
  }
  const both = [...(byFiler.get(pair.a) ?? []), ...(byFiler.get(pair.b) ?? [])];
  add(
    both.find((row) => usable(row) && classes[row.entity] === 'party_caucus'),
    "a party's row",
  );
  add(
    both.find((row) => latest(row) && row.form === CA_RECEIPT_SCHEDULE && row.memo),
    'a memo entry',
  );
  add(
    both.find((row) => !latest(row) && row.form === CA_RECEIPT_SCHEDULE),
    "a row of a filing's earlier amendment",
  );
  add(
    both.find((row) => latest(row) && row.form !== CA_RECEIPT_SCHEDULE),
    'a row of another schedule',
  );
  add(
    both.find(
      (row) =>
        latest(row) &&
        row.form === CA_RECEIPT_SCHEDULE &&
        !row.memo &&
        row.date !== null &&
        row.date < period.from,
    ),
    'a row dated before the period',
  );
  return { filers: [pair.a, pair.b], receipts: picked.slice(0, ROWS_MAX), unmet };
}

type Redaction = { readonly replaced: Set<string>; readonly emptied: Set<string> };

/** The fixture value of a column not kept as filed; '' empties it. */
function fixtureValue(column: string, individual: boolean): string {
  if (/(_CITY)$/u.test(column)) return 'Testville';
  if (/(_ST)$/u.test(column)) return 'ZZ';
  if (/(_ZIP4)$/u.test(column)) return '00000';
  if (/(_PHON|_FAX)$/u.test(column)) return '555-0100';
  if (/EMAIL$/u.test(column)) return 'fixture@example.test';
  if (/_NAML$/u.test(column)) return individual || !column.startsWith('CTRIB') ? 'Person' : '';
  if (/_NAMF$/u.test(column)) return 'Fixture';
  if (/(_EMP|_OCC|EMPLOYER|OCCUPATION)$/u.test(column)) return 'Fixture';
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
    if (kept(column) || original.trim() === '') {
      return original;
    }
    const fixture = fixtureValue(column, individual);
    (fixture === '' ? redaction.emptied : redaction.replaced).add(column);
    return fixture;
  });
}

function tsv(header: readonly string[], rows: readonly (readonly string[])[]): Buffer {
  return Buffer.from(`${[header, ...rows].map((row) => row.join('\t')).join('\n')}\n`, 'utf8');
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
  const replaced = [...redaction.replaced].sort();
  const emptied = [...redaction.emptied].sort();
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
  wrap('redacted: replaced by fixture values: ', replaced);
  wrap('redacted: emptied: ', emptied);
  return lines;
}

// ---------------------------------------------------------------------------------------------
// The fixtures mode

async function captureFixtures(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  await mkdir(out, { recursive: true });
  const period = lastCompletePeriod(ctx.today);
  const zip = await downloadZip(ctx);
  const covers = await readCovers(zip);
  const chamberOf = new Map(covers.filers.map((filer) => [filer.filerId, filer.officeText ?? '']));
  const periodFilings = new Map(
    [...covers.index].filter(
      ([, filing]) =>
        filing.thru !== null && filing.thru >= period.from && filing.thru <= period.to,
    ),
  );
  // The pool: per chamber, the filers with most period filings, amended ones first.
  const stats = new Map<string, { filings: number; amended: boolean }>();
  for (const filing of periodFilings.values()) {
    const stat = stats.get(filing.filerId) ?? { filings: 0, amended: false };
    stat.filings += 1;
    stat.amended ||= filing.amend > 0;
    stats.set(filing.filerId, stat);
  }
  const poolFilers = new Set<string>();
  for (const office of ['ASM', 'SEN']) {
    [...stats]
      .filter(([filerId]) => chamberOf.get(filerId) === office)
      .sort(
        ([a, x], [b, y]) =>
          Number(y.amended) - Number(x.amended) || y.filings - x.filings || byteOrder(a, b),
      )
      .slice(0, POOL_PER_CHAMBER)
      .forEach(([filerId]) => poolFilers.add(filerId));
  }
  const poolFilings = new Set(
    [...periodFilings].filter(([, f]) => poolFilers.has(f.filerId)).map(([id]) => id),
  );
  const details = await readDetails(zip, periodFilings, poolFilings);
  for (const line of totalsCounts(details, periodFilings)) print(line);
  print(`malformed_lines ${String(details.malformed)}`);
  const classes = caCalaccessEntry.profile.classes;
  const choice = chooseReceipts(details.receipts, covers.index, chamberOf, period, classes);
  for (const need of choice.unmet) fail(`RCPT_CD.TSV: no row found for ${need}`);
  const fetchedAt = ctx.now.toISOString();
  const chosenFilings = [...new Set(choice.receipts.map((row) => row.filingId))].sort(
    (a, b) => a.length - b.length || byteOrder(a, b),
  );

  // Clear made-up files the capture replaces.
  for (const name of await readdir(out)) {
    if (name.startsWith('zz-')) await rm(join(out, name));
  }

  // zip-entries.json
  await writeFixture(
    join(out, 'zip-entries.json'),
    Buffer.from(`${JSON.stringify({ entries: covers.names }, null, 2)}\n`, 'utf8'),
    { url: CA_CALACCESS_ZIP, fetchedAt, contentType: 'application/json' },
  );

  // CVR_CAMPAIGN_DISCLOSURE_CD.TSV: every cover row of the chosen filings.
  const coverRows = chosenFilings.flatMap((id) => covers.rows.get(id) ?? []).slice(0, ROWS_MAX);
  const coverRedaction: Redaction = { replaced: new Set(), emptied: new Set() };
  const coverKept = (column: string): boolean => COVER_KEPT.has(column);
  const coverOut = coverRows.map((row) =>
    redactCells(covers.header, row, coverKept, false, coverRedaction),
  );
  const coverOriginals = originalTokens(covers.header, coverRows, (_, column) => coverKept(column));
  const coverPublic = (_: number, c: number): boolean => coverKept(covers.header[c] ?? '');
  if (remaining(coverOut, coverPublic, coverOriginals) > 0) {
    throw new CaptureUsageError('covers: an original value remains; nothing written');
  }
  await writeFixture(join(out, 'CVR_CAMPAIGN_DISCLOSURE_CD.TSV'), tsv(covers.header, coverOut), {
    url: CA_CALACCESS_ZIP,
    fetchedAt,
    contentType: 'text/tab-separated-values',
    originalSha256: covers.sha256,
    transformations: [
      `cut to the header and the ${String(coverOut.length)} cover rows (every amendment) of the ${String(chosenFilings.length)} Form 460 filings of the fixture receipts, in file order`,
      ...redactedLines(coverRedaction),
      'committee and candidate names, office codes, dates and filing ids are as filed',
    ],
  });

  // RCPT_CD.TSV
  const receiptHeader = details.receiptHeader;
  const receiptRedaction: Redaction = { replaced: new Set(), emptied: new Set() };
  const individual = (row: Receipt): boolean => classes[row.entity] === 'individual';
  const receiptKept =
    (row: Receipt) =>
    (column: string): boolean =>
      RECEIPT_KEPT.has(column) ||
      column === 'TRAN_ID' ||
      (column === 'CTRIB_NAML' && !individual(row) && hasOrganisationWord(row.name));
  const receiptOut = choice.receipts.map((row, i) => {
    const cells = redactCells(
      receiptHeader,
      row.values,
      receiptKept(row),
      individual(row),
      receiptRedaction,
    );
    const tranAt = receiptHeader.indexOf('TRAN_ID');
    if (tranAt >= 0) cells[tranAt] = `FIXTURE-${String(i + 1)}`;
    return cells;
  });
  const receiptOriginals = originalTokens(
    receiptHeader,
    choice.receipts.map((row) => row.values),
    (r, column) => {
      const row = choice.receipts[r];
      return row !== undefined && receiptKept(row)(column);
    },
  );
  const receiptPublic = (r: number, c: number): boolean => {
    const row = choice.receipts[r];
    return row !== undefined && receiptKept(row)(receiptHeader[c] ?? '');
  };
  if (remaining(receiptOut, receiptPublic, receiptOriginals) > 0) {
    throw new CaptureUsageError('receipts: an original value remains; nothing written');
  }
  await writeFixture(join(out, 'RCPT_CD.TSV'), tsv(receiptHeader, receiptOut), {
    url: CA_CALACCESS_ZIP,
    fetchedAt,
    contentType: 'text/tab-separated-values',
    originalSha256: details.receiptSha,
    transformations: [
      `cut to ${String(receiptOut.length)} rows of filers ${choice.filers.join(', ')} (Form 460 filings ending ${period.from} to ${period.to})`,
      ...redactedLines(receiptRedaction),
      'TRAN_ID replaced by FIXTURE-<n>; organisation names, codes, dates and amounts are as filed',
    ],
  });

  // SMRY_CD.TSV: the read lines of the chosen filings, every amendment.
  const summaryOut = chosenFilings
    .flatMap((id) => details.summaryRows.get(id) ?? [])
    .slice(0, ROWS_MAX);
  await writeFixture(join(out, 'SMRY_CD.TSV'), tsv(details.summaryHeader, summaryOut), {
    url: CA_CALACCESS_ZIP,
    fetchedAt,
    contentType: 'text/tab-separated-values',
    originalSha256: details.summarySha,
    transformations: [
      `cut to the ${String(summaryOut.length)} lines F460 1 and A 1 to 3 (every amendment) of the fixture receipts' filings`,
    ],
  });

  // codes.json
  await writeFixture(
    join(out, 'codes.json'),
    Buffer.from(
      `${JSON.stringify(
        {
          coverForms: sorted(covers.codes.coverForms),
          coverOffices: sorted(covers.codes.coverOffices),
          ...Object.fromEntries(
            Object.entries(details.codes).map(([key, counts]) => [key, sorted(counts)]),
          ),
        },
        null,
        2,
      )}\n`,
      'utf8',
    ),
    { url: CA_CALACCESS_ZIP, fetchedAt, contentType: 'application/json' },
  );
  print(
    `wrote ${String(CA_FIXTURE_NAMES.length)} fixtures: ${String(coverOut.length)} covers, ${String(receiptOut.length)} receipts, ${String(summaryOut.length)} summary lines, ${String(choice.unmet.length)} unmet`,
  );
}

// ---------------------------------------------------------------------------------------------
// The statewide mode

/**
 * The statewide fixture's filer and at most STATEWIDE_ROWS_MAX of its receipts, all Schedule A
 * rows of the period at their filing's latest amendment that are no transfer in: organisations'
 * rows by an organisation word, individuals' rows and a party's. The filer is the pool's one with
 * the most such organisations' rows (then the lowest id).
 */
export function chooseStatewideReceipts(
  pool: ReadonlyMap<string, Receipt[]>,
  index: ReadonlyMap<string, CaFiling>,
  period: { from: string; to: string },
  classes: Readonly<Record<string, string>>,
): { filer: string; receipts: Receipt[]; unmet: string[] } {
  const byFiler = new Map<string, Receipt[]>();
  for (const [filingId, rows] of pool) {
    const filerId = index.get(filingId)?.filerId;
    if (filerId === undefined) continue;
    byFiler.set(filerId, [...(byFiler.get(filerId) ?? []), ...rows]);
  }
  const usable = (row: Receipt): boolean =>
    index.get(row.filingId)?.amend === row.amend &&
    row.form === CA_RECEIPT_SCHEDULE &&
    !row.memo &&
    !row.transfer &&
    row.cents !== null &&
    row.date !== null &&
    row.date >= period.from &&
    row.date <= period.to;
  const orgRow = (row: Receipt): boolean =>
    usable(row) && classes[row.entity] === 'organisation' && hasOrganisationWord(row.name);
  const ranked = [...byFiler]
    .map(([filerId, rows]) => ({ filerId, rows, orgs: rows.filter(orgRow).length }))
    .sort(
      (a, b) =>
        b.orgs - a.orgs || a.filerId.length - b.filerId.length || byteOrder(a.filerId, b.filerId),
    );
  const best = ranked[0];
  if (best === undefined) {
    throw new CaptureUsageError('no statewide filer with receipts in the period');
  }
  const picked: Receipt[] = [];
  const unmet: string[] = [];
  const add = (row: Receipt | undefined, need: string): void => {
    if (row === undefined) unmet.push(need);
    else if (!picked.includes(row)) picked.push(row);
  };
  const orgs = best.rows.filter(orgRow).slice(0, 3);
  if (orgs.length === 0) unmet.push("an organisation's row");
  for (const row of orgs) add(row, 'organisation');
  const people = best.rows.filter((row) => usable(row) && classes[row.entity] === 'individual');
  if (people.length === 0) unmet.push("an individual's row");
  for (const row of people.slice(0, 3)) add(row, 'individual');
  add(
    best.rows.find((row) => usable(row) && classes[row.entity] === 'party_caucus'),
    "a party's row",
  );
  return { filer: best.filerId, receipts: picked.slice(0, STATEWIDE_ROWS_MAX), unmet };
}

/**
 * One statewide campaign's covers, receipts and summary lines, redacted as the fixtures mode's, in
 * files of their own beside them, and the counts of the statewide office codes. The operator sees
 * one committee name per code on the terminal, to check the code's meaning; none is written.
 */
async function captureStatewide(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = resolve(need(args, 'out'));
  await mkdir(out, { recursive: true });
  const period = lastCompletePeriod(ctx.today);
  const zip = await downloadZip(ctx);
  const covers = await readCovers(zip);
  const officeOf = new Map(covers.filers.map((filer) => [filer.filerId, filer.officeText]));
  const statewide = (filerId: string): boolean =>
    (caCalaccessProfile.statewideOfficeOf?.(officeOf.get(filerId) ?? null) ?? null) !== null;
  const filerAt = covers.header.indexOf('FILER_ID');
  const nameAt = covers.header.indexOf('FILER_NAML');
  const committeeOf = new Map<string, string>();
  for (const rows of covers.rows.values()) {
    for (const values of rows) {
      const filerId = values[filerAt] ?? '';
      if (!committeeOf.has(filerId)) committeeOf.set(filerId, values[nameAt] ?? '');
    }
  }
  const offices: Record<string, number> = {};
  const shown = new Set<string>();
  for (const filer of covers.filers) {
    if (!statewide(filer.filerId)) continue;
    const code = filer.officeText ?? '';
    count(offices, code);
    if (!shown.has(code)) {
      shown.add(code);
      fail(`office ${code}: e.g. ${committeeOf.get(filer.filerId) ?? '(no name)'}`);
    }
  }
  const periodFilings = new Map(
    [...covers.index].filter(
      ([, filing]) =>
        statewide(filing.filerId) &&
        filing.thru !== null &&
        filing.thru >= period.from &&
        filing.thru <= period.to,
    ),
  );
  const stats = new Map<string, { filings: number; amended: boolean }>();
  for (const filing of periodFilings.values()) {
    const stat = stats.get(filing.filerId) ?? { filings: 0, amended: false };
    stat.filings += 1;
    stat.amended ||= filing.amend > 0;
    stats.set(filing.filerId, stat);
  }
  const periodOffices: Record<string, number> = {};
  for (const filerId of stats.keys()) count(periodOffices, officeOf.get(filerId) ?? '');
  // The pool: the statewide filers with most period filings, amended ones first.
  const poolFilers = new Set(
    [...stats]
      .sort(
        ([a, x], [b, y]) =>
          Number(y.amended) - Number(x.amended) || y.filings - x.filings || byteOrder(a, b),
      )
      .slice(0, STATEWIDE_POOL)
      .map(([filerId]) => filerId),
  );
  const poolFilings = new Set(
    [...periodFilings].filter(([, f]) => poolFilers.has(f.filerId)).map(([id]) => id),
  );
  const details = await readDetails(zip, periodFilings, poolFilings);
  const classes = caCalaccessEntry.profile.classes;
  const choice = chooseStatewideReceipts(details.receipts, covers.index, period, classes);
  for (const unmet of choice.unmet) fail(`statewide-RCPT_CD.TSV: no row found for ${unmet}`);
  const fetchedAt = ctx.now.toISOString();
  const chosenFilings = [...new Set(choice.receipts.map((row) => row.filingId))].sort(
    (a, b) => a.length - b.length || byteOrder(a, b),
  );

  // The covers of the chosen filings, every amendment.
  const coverRows = chosenFilings.flatMap((id) => covers.rows.get(id) ?? []).slice(0, ROWS_MAX);
  const coverRedaction: Redaction = { replaced: new Set(), emptied: new Set() };
  const coverKept = (column: string): boolean => COVER_KEPT.has(column);
  const coverOut = coverRows.map((row) =>
    redactCells(covers.header, row, coverKept, false, coverRedaction),
  );
  const coverOriginals = originalTokens(covers.header, coverRows, (_, column) => coverKept(column));
  const coverPublic = (_: number, c: number): boolean => coverKept(covers.header[c] ?? '');
  if (remaining(coverOut, coverPublic, coverOriginals) > 0) {
    throw new CaptureUsageError('statewide covers: an original value remains; nothing written');
  }

  // The chosen receipts.
  const receiptHeader = details.receiptHeader;
  const receiptRedaction: Redaction = { replaced: new Set(), emptied: new Set() };
  const individual = (row: Receipt): boolean => classes[row.entity] === 'individual';
  const receiptKept =
    (row: Receipt) =>
    (column: string): boolean =>
      RECEIPT_KEPT.has(column) ||
      column === 'TRAN_ID' ||
      (column === 'CTRIB_NAML' && !individual(row) && hasOrganisationWord(row.name));
  const receiptOut = choice.receipts.map((row, i) => {
    const cells = redactCells(
      receiptHeader,
      row.values,
      receiptKept(row),
      individual(row),
      receiptRedaction,
    );
    const tranAt = receiptHeader.indexOf('TRAN_ID');
    if (tranAt >= 0) cells[tranAt] = `FIXTURE-${String(i + 1)}`;
    return cells;
  });
  const receiptOriginals = originalTokens(
    receiptHeader,
    choice.receipts.map((row) => row.values),
    (r, column) => {
      const row = choice.receipts[r];
      return row !== undefined && receiptKept(row)(column);
    },
  );
  const receiptPublic = (r: number, c: number): boolean => {
    const row = choice.receipts[r];
    return row !== undefined && receiptKept(row)(receiptHeader[c] ?? '');
  };
  if (remaining(receiptOut, receiptPublic, receiptOriginals) > 0) {
    throw new CaptureUsageError('statewide receipts: an original value remains; nothing written');
  }
  const summaryOut = chosenFilings
    .flatMap((id) => details.summaryRows.get(id) ?? [])
    .slice(0, ROWS_MAX);

  await writeFixture(
    join(out, 'statewide-CVR_CAMPAIGN_DISCLOSURE_CD.TSV'),
    tsv(covers.header, coverOut),
    {
      url: CA_CALACCESS_ZIP,
      fetchedAt,
      contentType: 'text/tab-separated-values',
      originalSha256: covers.sha256,
      transformations: [
        `cut to the header and the ${String(coverOut.length)} cover rows (every amendment) of the ${String(chosenFilings.length)} Form 460 filings of the statewide fixture receipts, in file order`,
        ...redactedLines(coverRedaction),
        'committee and candidate names, office codes, dates and filing ids are as filed',
      ],
    },
  );
  await writeFixture(join(out, 'statewide-RCPT_CD.TSV'), tsv(receiptHeader, receiptOut), {
    url: CA_CALACCESS_ZIP,
    fetchedAt,
    contentType: 'text/tab-separated-values',
    originalSha256: details.receiptSha,
    transformations: [
      `cut to ${String(receiptOut.length)} rows of statewide filer ${choice.filer} (Form 460 filings ending ${period.from} to ${period.to})`,
      ...redactedLines(receiptRedaction),
      'TRAN_ID replaced by FIXTURE-<n>; organisation names, codes, dates and amounts are as filed',
    ],
  });
  await writeFixture(join(out, 'statewide-SMRY_CD.TSV'), tsv(details.summaryHeader, summaryOut), {
    url: CA_CALACCESS_ZIP,
    fetchedAt,
    contentType: 'text/tab-separated-values',
    originalSha256: details.summarySha,
    transformations: [
      `cut to the ${String(summaryOut.length)} lines F460 1 and A 1 to 3 (every amendment) of the statewide fixture receipts' filings`,
    ],
  });
  await writeFixture(
    join(out, 'statewide-codes.json'),
    Buffer.from(
      `${JSON.stringify(
        { statewideOffices: sorted(offices), statewidePeriodOffices: sorted(periodOffices) },
        null,
        2,
      )}\n`,
      'utf8',
    ),
    { url: CA_CALACCESS_ZIP, fetchedAt, contentType: 'application/json' },
  );
  print(
    `wrote ${String(CA_STATEWIDE_FIXTURE_NAMES.length)} fixtures: ${String(coverOut.length)} covers, ${String(receiptOut.length)} receipts, ${String(summaryOut.length)} summary lines of filer ${choice.filer}, ${String(choice.unmet.length)} unmet`,
  );
}

// ---------------------------------------------------------------------------------------------
// The check-sum mode

async function checkSum(ctx: RunContext): Promise<void> {
  const period = lastCompletePeriod(ctx.today);
  const zip = await downloadZip(ctx);
  const covers = await readCovers(zip);
  const periodFilings = new Map(
    [...covers.index].filter(
      ([, filing]) =>
        filing.thru !== null && filing.thru >= period.from && filing.thru <= period.to,
    ),
  );
  const details = await readDetails(zip, periodFilings, new Set());
  for (const line of totalsCounts(details, periodFilings)) print(line);
  print(`malformed_lines ${String(details.malformed)}`);
}

// ---------------------------------------------------------------------------------------------
// The check-links mode

/** The CA scope's search page: its status and final host; `no_scope_entry` with no request when the entry is absent. */
async function checkLinks(ctx: RunContext): Promise<void> {
  const entry = loadFundingFiles(repoRoot()).scopes.find(
    (scope) => scope.scope === caCalaccessEntry.state,
  );
  if (entry === undefined || entry.scope === 'federal') {
    print('no_scope_entry');
    throw new NoScopeEntry();
  }
  const result = await ctx.fetcher.stream({ url: entry.state_site_url, class: 'crawl' }, () =>
    Promise.resolve('abort'),
  );
  if (result.kind !== 'streamed') {
    print(`${result.kind} ${new URL(entry.state_site_url).host}`);
    return;
  }
  print(`${String(result.status)} ${new URL(result.finalUrl).host}`);
}

/** check-links found no CA scope entry; the tool exits 2 having made no request. */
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
      'usage: ca-calaccess-capture.ts <fixtures|statewide|check-sum|check-links> ...',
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

/** Runs one mode; 2 on a usage error, a refused capture, no CA scope entry, or the pipeline's home bucket. */
export async function runCaCalaccessCapture(argv: readonly string[]): Promise<number> {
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
    !loadFundingFiles(repoRoot()).scopes.some((scope) => scope.scope === caCalaccessEntry.state)
  ) {
    print('no_scope_entry');
    return 2;
  }
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("ca-calaccess-capture never uses the pipeline's home");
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
  process.exitCode = await runCaCalaccessCapture(process.argv.slice(2));
}
