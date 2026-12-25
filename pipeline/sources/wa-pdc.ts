// The Washington Public Disclosure Commission's campaign finance reporting history on data.wa.gov
// (PIPE-state-finance, D-324): the cash on hand each candidate filer stated on the newest C-4
// report, as officeholder cash. The balance is the C-4 summary's line 18 "cash on hand", which the
// Commission totals from the report's own summary lines when it is filed and publishes in the row's
// `metadata` column; line 20 ("balance", cash less liabilities) is never read, and nothing here adds
// amounts. Dollars become cents from the amount's own text, never through a float.
//
// The dataset is Socrata: it is read with SoQL pages through the fetcher (`$limit` and `$offset`,
// no app token, D-331 rule 2), each page stored as one file of the day's edition. The request names
// only the report, filer, office, date and summary columns; the report's full submission, its
// attachments and committee contact data are never requested, and no name, office or amount is
// logged (D-084).
import { addDays } from '@citizenrun/rules';
import { IsoDateSchema } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { waFinanceNameFormat } from '../filings/adapters/wa-finance/adapter.ts';
import { resolveOffice as resolveWaFinanceOffice } from '../filings/adapters/wa-finance/contest-map.ts';
import { joinNameColumns, nameParts } from '../filings/name-parts.ts';
import { FilingFormatError } from '../filings/types.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../filings/types.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import type { EditionRecord } from './dataset.ts';
import {
  EDITION_RECORD_FILE,
  EditionRecordSchema,
  openDatasetFile,
  readEditionRecord,
} from './dataset.ts';
import type { FinanceAdapter, FinanceBalance } from './finance.ts';

export const SOURCE_IDS = ['wa-pdc'] as const;

export const WA_PDC_ID = 'wa-pdc';

/** The pages' dataset id under `datasets/`. */
export const WA_PDC_DATASET = 'wa-pdc';

/** The SoQL resource of "Campaign Finance Reporting History" (7qr9-q2c9). */
export const WA_PDC_RESOURCE = 'https://data.wa.gov/resource/7qr9-q2c9.json';

/** An edition at most this many days old is read without a request. */
export const WA_PDC_FRESH_DAYS = 1;

/** Rows one SoQL page asks for (2,500 rows per election-year slice answers in 1 to 4 s). */
export const WA_PDC_PAGE_ROWS = 2500;

/** Pre-answer response-header timeout in milliseconds for Socrata SoQL pages. */
export const WA_PDC_HEADERS_TIMEOUT_MS = 60_000;

/** Pages one slice holds at most; a read that would need more keeps the newest edition. */
export const WA_PDC_MAX_PAGES = 60;

/** The largest page the download accepts. */
export const WA_PDC_PAGE_MAX_BYTES = 64 * 1024 * 1024;

/**
 * Election years read before the current one. A holder's newest report belongs to the campaign of
 * the office's latest election, and the longest term of an office the file covers is six years.
 */
export const WA_PDC_YEARS_BACK = 6;

/** The C-4 summary line the balance is read from: line 18, "cash on hand". */
export const WA_PDC_CASH_LINE = '18';

/** The columns the request selects and the reader reads. */
export const WA_PDC_SELECT: readonly string[] = Object.freeze([
  'report_number',
  'amends_report',
  'amended_by_report',
  'origin',
  'committee_id',
  'filer_id',
  'election_year',
  'type',
  'filer_name',
  'office',
  'legislative_district',
  'position',
  'jurisdiction',
  'jurisdiction_county',
  'jurisdiction_type',
  'receipt_date',
  'report_from',
  'report_through',
  'url',
  'metadata',
]);

/**
 * Every column of the dataset as its metadata listed them on 2026-12-20. A row with a column this
 * list does not name fails the read: the layout changed. Columns outside `WA_PDC_SELECT` (the
 * submission, attachments, party and checksum) are never read.
 */
export const WA_PDC_COLUMNS: readonly string[] = Object.freeze([
  'report_number',
  'amends_report',
  'amended_by_report',
  'origin',
  'committee_id',
  'fund_id',
  'filer_id',
  'election_year',
  'type',
  'filer_name',
  'office',
  'legislative_district',
  'position',
  'party',
  'ballot_number',
  'for_or_against',
  'jurisdiction',
  'jurisdiction_county',
  'jurisdiction_type',
  'receipt_date',
  'filing_method',
  'report_from',
  'report_through',
  'url',
  'user_data',
  'metadata',
  'version',
  'attachments',
  'total_cycle',
  'row_checksum',
]);

const KNOWN_COLUMNS: ReadonlySet<string> = new Set(WA_PDC_COLUMNS);

/** The report form whose summary states cash on hand. */
const C4 = 'C4';

/** The filer type of candidates (and so of officeholders); political committees hold no one's cash. */
const CANDIDATE = 'Candidate';

/** The Commission's page of one report. */
export function waPdcReportUrl(reportNumber: string): string {
  return `https://my.pdc.wa.gov/public/registrations/campaign-finance-report/${encodeURIComponent(reportNumber)}`;
}

/** A page file's name in an edition: `page-0000.json`. */
export function waPdcPageFile(page: number): string {
  return `page-${String(page).padStart(4, '0')}.json`;
}

/** A slice's page file name in an edition: `year-2026-page-0000.json` or `inc-page-0000.json`. */
export function waPdcSlicePageFile(slice: string, page: number): string {
  return `${slice}-page-${String(page).padStart(4, '0')}.json`;
}

export type WaPdcPageQuery = {
  /** Filter to one election year, or `'future'` for `election_year > currentYear`. */
  readonly electionYear?: number | 'future';
  /** Incremental filter: only reports with `receipt_date >= '<YYYY-MM-DD>T00:00:00.000'`. */
  readonly sinceReceiptDate?: string;
};

/** The election-year slices a full edition reads: the last `WA_PDC_YEARS_BACK` years through this year, plus future years. */
export function waPdcElectionYearSlices(today: string): readonly (number | 'future')[] {
  const year = Number(today.slice(0, 4));
  if (!IsoDateSchema.safeParse(today).success || !Number.isInteger(year)) {
    throw new RangeError('today is a YYYY-MM-DD date');
  }
  const slices: (number | 'future')[] = [];
  for (let y = year - WA_PDC_YEARS_BACK; y <= year; y += 1) {
    slices.push(y);
  }
  slices.push('future');
  return slices;
}

/**
 * The SoQL page `page` of unamended C-4 reports of candidates, in report number order.
 * Scoped to one election year (or future years) for initial full reads, or to `receipt_date`
 * since the last edition for incremental refreshes. No app token or key is sent.
 */
export function waPdcPageUrl(
  today: string,
  page: number,
  pageRows = WA_PDC_PAGE_ROWS,
  query: WaPdcPageQuery = {},
): string {
  const year = Number(today.slice(0, 4));
  if (!IsoDateSchema.safeParse(today).success || !Number.isInteger(year)) {
    throw new RangeError('today is a YYYY-MM-DD date');
  }
  const clauses = [`origin='${C4}'`, `type='${CANDIDATE}'`, 'amended_by_report IS NULL'];
  if (query.sinceReceiptDate !== undefined) {
    if (!IsoDateSchema.safeParse(query.sinceReceiptDate).success) {
      throw new RangeError('sinceReceiptDate is a YYYY-MM-DD date');
    }
    clauses.push(`election_year >= ${String(year - WA_PDC_YEARS_BACK)}`);
    clauses.push(`receipt_date >= '${query.sinceReceiptDate}T00:00:00.000'`);
  } else if (query.electionYear === 'future') {
    clauses.push(`election_year > ${String(year)}`);
  } else if (typeof query.electionYear === 'number') {
    clauses.push(`election_year = ${String(query.electionYear)}`);
  } else {
    clauses.push(`election_year >= ${String(year - WA_PDC_YEARS_BACK)}`);
  }
  const params = new URLSearchParams({
    $select: WA_PDC_SELECT.join(','),
    $where: clauses.join(' AND '),
    $order: 'report_number',
    $limit: String(pageRows),
    $offset: String(page * pageRows),
  });
  return `${WA_PDC_RESOURCE}?${params.toString()}`;
}

// ---------------------------------------------------------------------------------------------
// Amounts, dates and names

const AMOUNT = /^(-)?(\d+)(?:\.(\d{1,2}))?$/u;

/**
 * Dollars as the summary writes them (`54048.5`, `162410`, `-3.00`) to integer cents by string
 * arithmetic; null when the text is not an amount with at most two decimals.
 */
export function waPdcCents(text: string): number | null {
  const match = AMOUNT.exec(text.trim());
  if (match === null) {
    return null;
  }
  const cents = Number(`${match[2] ?? '0'}${(match[3] ?? '').padEnd(2, '0')}`);
  if (!Number.isSafeInteger(cents)) {
    return null;
  }
  return match[1] === '-' && cents !== 0 ? -cents : cents;
}

/** The date of a Socrata floating timestamp (`2026-11-30T00:00:00.000`), or null when it is not a real date. */
function isoDate(text: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})(?:$|T)/u.exec(text.trim());
  const iso = match?.[1] ?? null;
  return iso !== null && IsoDateSchema.safeParse(iso).success ? iso : null;
}

/** The ballot name in the parentheses after a legal name (`Robert W. Ferguson (Bob Ferguson)`), when it holds no parentheses of its own. */
const BALLOT_NAME = /^\(([^()]+)\)$/u;

/**
 * The filer name as `<last>, <first> <middle> <suffix>` from the legal name the Commission writes
 * (either order), with the ballot name kept in parentheses after it; null when it has no name.
 */
export function waPdcFilerName(raw: string): string | null {
  const paren = raw.indexOf('(');
  const legal = (paren === -1 ? raw : raw.slice(0, paren)).trim();
  const ballot = paren === -1 ? null : (BALLOT_NAME.exec(raw.slice(paren).trim())?.[1] ?? null);
  const parts = nameParts(legal, waFinanceNameFormat(legal));
  const joined = joinNameColumns({
    first: parts.first_name,
    middle: parts.middle_name,
    last: parts.last_name,
    suffix: parts.suffix,
  });
  if (joined === null) {
    return null;
  }
  const ballotName = ballot?.trim() ?? '';
  return ballotName === '' ? joined : `${joined} (${ballotName})`;
}

// ---------------------------------------------------------------------------------------------
// Offices

/** One cell of the office text: no `|`, spaces collapsed. */
function officeCell(text: string): string {
  return text.replaceAll('|', '/').replace(/\s+/gu, ' ').trim();
}

/**
 * The office text of a report as the file states it: `<office>|<district>|<jurisdiction>`, the
 * district being the legislative district and the position joined by `, ` (`35, State
 * Representative Pos. 1`), or whichever of them the row has.
 */
export function waPdcOfficeText(cells: {
  readonly office: string;
  readonly legislativeDistrict: string;
  readonly position: string;
  readonly jurisdiction: string;
}): string {
  const district = [cells.legislativeDistrict, cells.position]
    .map(officeCell)
    .filter((part) => part !== '')
    .join(', ');
  return `${officeCell(cells.office)}|${district}|${officeCell(cells.jurisdiction)}`;
}

const LEGISLATIVE = /^STATE (?:SENATOR|REPRESENTATIVE)$/u;
const LEGISLATIVE_DISTRICT = /^0*(\d{1,3})(?:, (.+))?$/u;

/** A word compared without its punctuation, upper case. */
function bareWord(word: string): string {
  return word
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** A seat that is only a number once the office's own words are taken off its front: `Pos. 1`, `District No. 3`, `#02`, `4`. */
const SEAT_NUMBER = /^(?:(?:POS|POSITION|DISTRICT|NO|NUMBER)\.?\s*)*#?\s*0*(\d{1,3})$/iu;

/**
 * The seat number of a position text (`State Representative Pos. 1` of `STATE REPRESENTATIVE` is
 * `1`, `Commissioner District No. 3` of `COUNTY COMMISSIONER` is `3`); null when what is left after
 * the office's words is not a number alone (`District 3, Position 2`, `At-Large Position`).
 */
export function waPdcSeatNumber(office: string, position: string): string | null {
  const officeWords = new Set(office.split(/\s+/u).map(bareWord));
  const words = position.trim().split(/\s+/u);
  let first = 0;
  while (first < words.length && officeWords.has(bareWord(words[first] ?? ''))) {
    first++;
  }
  const match = SEAT_NUMBER.exec(words.slice(first).join(' '));
  return match?.[1] ?? null;
}

const STATE_UNIT: ContestJurisdiction = Object.freeze({
  key: 'state:WA',
  kind: 'state',
  name: 'Washington',
  parentKey: null,
});

/**
 * Office text of a balance (`waPdcOfficeText`) to the slug of the one office it names, by the
 * Washington finance contest map: a legislative seat by its chamber district and House position, a
 * statewide office by its title, and a county, city, town or port office through its jurisdiction
 * text resolved by name among `jurisdictions` (the run's units of the state). Null for a text no
 * rule places, a jurisdiction not found, or several offices.
 */
export function resolveWaPdcOffice(
  officeText: string,
  offices: readonly ContestOffice[],
  jurisdictions: readonly ContestJurisdiction[] = [],
): string | null {
  const cells = officeText.split('|').map((cell) => cell.trim());
  if (cells.length !== 3) {
    return null;
  }
  const [office = '', district = '', jurisdiction = ''] = cells;
  if (office === '') {
    return null;
  }
  let districtText: string | null;
  if (LEGISLATIVE.test(office.toUpperCase())) {
    const match = LEGISLATIVE_DISTRICT.exec(district);
    if (match === null) {
      return null;
    }
    const seat = match[2] === undefined ? null : waPdcSeatNumber(office, match[2]);
    districtText = `DISTRICT ${match[1] ?? ''}${seat === null ? '' : ` POSITION ${seat}`}`;
  } else if (district === '') {
    districtText = null;
  } else {
    const seat = waPdcSeatNumber(office, district);
    districtText = seat === null ? district : `POSITION ${seat}`;
  }
  const units = jurisdictions.some((unit) => unit.kind === 'state')
    ? jurisdictions
    : [...jurisdictions, STATE_UNIT];
  const parse: ParseContext = {
    state: 'WA',
    today: '',
    checkedAt: '',
    jurisdictions: units,
    districts: [],
    offices,
    elections: [],
    tracks: [],
    officeholders: [],
  };
  // The contest map reads only the office, district and jurisdiction texts of the row.
  const row: AllowedFilingRow = {
    name: office,
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: office,
    district_text: districtText,
    jurisdiction_text: jurisdiction === '' ? null : jurisdiction,
    party: null,
    filed_on: null,
    status: 'committee_registered',
    election_date: '',
    source_url: WA_PDC_RESOURCE,
  };
  return resolveWaFinanceOffice(row, parse);
}

// ---------------------------------------------------------------------------------------------
// The reader

/** What a read skipped, by reason: counts only, for the log and the tests. */
export type WaPdcCounts = {
  /** Rows read from the pages. */
  rows: number;
  /** Rows of another form or filer type. */
  otherRows: number;
  /** Candidate C-4 rows without a report number, filer id, name or office. */
  incomplete: number;
  /** Candidate C-4 reports. */
  reports: number;
  /** Such reports another report read amends. */
  superseded: number;
  /** Such reports whose summary states no cash on hand on line 18. */
  noBalance: number;
  /** Such reports with a negative cash on hand. */
  negativeBalance: number;
  /** Such reports whose period end is not a date, or is after today. */
  badPeriodEnd: number;
  /** Balances yielded. */
  balances: number;
};

export function emptyWaPdcCounts(): WaPdcCounts {
  return {
    rows: 0,
    otherRows: 0,
    incomplete: 0,
    reports: 0,
    superseded: 0,
    noBalance: 0,
    negativeBalance: 0,
    badPeriodEnd: 0,
    balances: 0,
  };
}

type Row = Readonly<Record<string, unknown>>;

type Report = {
  readonly reportNumber: string;
  readonly filerId: string;
  readonly filerName: string;
  readonly officeText: string;
  readonly electionYear: number;
  readonly periodEnd: string;
  readonly received: string;
  readonly cents: number;
};

function cell(row: Row, name: string): string {
  const value = row[name];
  if (typeof value === 'string') {
    return value.trim();
  }
  return typeof value === 'number' ? String(value) : '';
}

function asObject(value: unknown): Row | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Row)
    : null;
}

/**
 * The line-18 amount of a report's summary as its text, or null when the summary does not state
 * one. Every number of the summary is read as its source text, so an amount never passes through
 * a float.
 */
function cashOnHandText(metadata: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(metadata, (_key: string, value: unknown, context?: { source?: string }) =>
      typeof value === 'number' ? (context?.source ?? null) : value,
    );
  } catch {
    return null;
  }
  const sums = asObject(asObject(parsed)?.['sums']);
  const cash = asObject(asObject(sums?.['cash_summary'])?.['cash_on_hand']);
  if (cash === null) {
    return null;
  }
  const line = cash['line_item'];
  const amount = cash['amount'];
  return line === WA_PDC_CASH_LINE && typeof amount === 'string' ? amount : null;
}

/** The rows of one page; a page that is not a JSON array of rows of the layout fails the read. */
function pageRows(text: string): readonly Row[] {
  const body = text.startsWith('﻿') ? text.slice(1) : text;
  if (body.trimStart().startsWith('<')) {
    throw new FilingFormatError('the page is not the dataset');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    // The parser's message can quote the page, so it is not passed on.
    throw new FilingFormatError('the page is not JSON');
  }
  if (!Array.isArray(parsed)) {
    throw new FilingFormatError('the page is not a list of rows');
  }
  const rows: Row[] = [];
  for (const item of parsed as readonly unknown[]) {
    const row = asObject(item);
    if (row === null) {
      throw new FilingFormatError('a row of the page is not an object');
    }
    if (Object.keys(row).some((key) => !KNOWN_COLUMNS.has(key))) {
      throw new FilingFormatError('a row has a column the layout of the dataset does not name');
    }
    rows.push(row);
  }
  return rows;
}

/** True when `a` is a newer report than `b`: a later period end, then a later election year, then a later receipt, then a higher report number. */
function newer(a: Report, b: Report): boolean {
  if (a.periodEnd !== b.periodEnd) {
    return a.periodEnd > b.periodEnd;
  }
  if (a.electionYear !== b.electionYear) {
    return a.electionYear > b.electionYear;
  }
  if (a.received !== b.received) {
    return a.received > b.received;
  }
  return Number(a.reportNumber) > Number(b.reportNumber);
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** A candidate's C-4 report with its stated cash on hand, or null when the row is not one (counted). */
function reportOf(row: Row, today: string, counts: WaPdcCounts): Report | null {
  if (cell(row, 'origin') !== C4 || cell(row, 'type') !== CANDIDATE) {
    counts.otherRows++;
    return null;
  }
  const reportNumber = cell(row, 'report_number');
  const filerId = cell(row, 'filer_id');
  const office = cell(row, 'office');
  const filerName = waPdcFilerName(cell(row, 'filer_name'));
  if (!/^\d{1,15}$/u.test(reportNumber) || filerId === '' || office === '' || filerName === null) {
    counts.incomplete++;
    return null;
  }
  counts.reports++;
  const periodEnd = isoDate(cell(row, 'report_through'));
  if (periodEnd === null || periodEnd > today) {
    counts.badPeriodEnd++;
    return null;
  }
  const amount = cashOnHandText(cell(row, 'metadata'));
  const cents = amount === null ? null : waPdcCents(amount);
  if (cents === null) {
    counts.noBalance++;
    return null;
  }
  if (cents < 0) {
    counts.negativeBalance++;
    return null;
  }
  const year = Number(cell(row, 'election_year'));
  return {
    reportNumber,
    filerId,
    filerName,
    officeText: waPdcOfficeText({
      office,
      legislativeDistrict: cell(row, 'legislative_district'),
      position: cell(row, 'position'),
      jurisdiction: cell(row, 'jurisdiction'),
    }),
    electionYear: Number.isInteger(year) ? year : 0,
    periodEnd,
    received: isoDate(cell(row, 'receipt_date')) ?? '',
    cents,
  };
}

async function textOf(bytes: AsyncIterable<Uint8Array>): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of bytes) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Pure, over the pages of one edition (each opened only when it is read): per candidate filer, the
 * C-4 report with the latest period end whose summary states a cash on hand that is not negative
 * (ties: the later election year's campaign, then the later receipt, then the higher report
 * number). A report another read row amends is replaced by its amendment. A period end after
 * `today` is a data error and the report is skipped. Balances come in filer id order.
 */
export async function* readWaPdcBalances(input: {
  readonly pages: readonly (() => Promise<AsyncIterable<Uint8Array>>)[];
  readonly today: string;
  readonly counts?: WaPdcCounts;
}): AsyncIterable<FinanceBalance> {
  const counts = input.counts ?? emptyWaPdcCounts();
  const amended = new Set<string>();
  const reports: Report[] = [];
  for (const open of input.pages) {
    for (const row of pageRows(await textOf(await open()))) {
      counts.rows++;
      const amends = cell(row, 'amends_report');
      if (amends !== '') {
        amended.add(amends);
      }
      const report = reportOf(row, input.today, counts);
      if (report !== null) {
        reports.push(report);
      }
    }
  }
  const newest = new Map<string, Report>();
  for (const report of reports) {
    if (amended.has(report.reportNumber)) {
      counts.superseded++;
      continue;
    }
    const seen = newest.get(report.filerId);
    if (seen === undefined || newer(report, seen)) {
      newest.set(report.filerId, report);
    }
  }
  for (const filerId of [...newest.keys()].sort(byteOrder)) {
    const report = newest.get(filerId);
    if (report === undefined) {
      continue;
    }
    counts.balances++;
    yield {
      filerName: report.filerName,
      officeText: report.officeText,
      endingBalanceCents: report.cents,
      reportDate: report.periodEnd,
      sourceUrl: waPdcReportUrl(report.reportNumber),
    };
  }
}

// ---------------------------------------------------------------------------------------------
// Editions

export type WaPdcEdition = {
  readonly edition: string;
  readonly objectKey: string;
  readonly sourceUrl: string;
};

type StoredEdition = WaPdcEdition & { readonly record: EditionRecord };

/** The page files a record lists, in name order. */
function pageFiles(record: EditionRecord): readonly string[] {
  return record.files
    .map((file) => file.name)
    .filter((name) => name.toLowerCase().endsWith('.json'))
    .sort(byteOrder);
}

/** The newest edition under datasets/wa-pdc/ whose record lists page files that are all stored, or null. */
async function newestEdition(ctx: RunContext): Promise<StoredEdition | null> {
  const prefix = `datasets/${WA_PDC_DATASET}/`;
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(prefix)) {
    const edition = info.key.slice(prefix.length).split('/')[0];
    if (edition !== undefined && edition !== '') {
      editions.add(edition);
    }
  }
  for (const edition of [...editions].sort(byteOrder).reverse()) {
    const record = await readEditionRecord(ctx, WA_PDC_DATASET, edition);
    const files = record === null ? [] : pageFiles(record);
    const [first] = files;
    if (record === null || first === undefined) {
      continue;
    }
    let stored = true;
    for (const name of files) {
      if ((await ctx.bucket.head(bucketKeys.dataset(WA_PDC_DATASET, edition, name))) === null) {
        stored = false;
        break;
      }
    }
    if (stored) {
      return {
        edition,
        objectKey: bucketKeys.dataset(WA_PDC_DATASET, edition, first),
        sourceUrl: record.source_url,
        record,
      };
    }
  }
  return null;
}

function asEdition(stored: StoredEdition | null): WaPdcEdition | null {
  return stored === null
    ? null
    : { edition: stored.edition, objectKey: stored.objectKey, sourceUrl: stored.sourceUrl };
}

const JSON_TYPE = /\bjson\b/i;

/** The number of rows of a stored page, or null when it is not a JSON list. */
function rowCount(bytes: Uint8Array): number | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'));
    return Array.isArray(parsed) ? parsed.length : null;
  } catch {
    return null;
  }
}

/** `ensureWaPdcEdition` with a given page size. */
export async function ensureWaPdcEditionWith(
  ctx: RunContext,
  pageRows: number,
): Promise<WaPdcEdition | null> {
  const newest = await newestEdition(ctx);
  const fresh =
    newest !== null &&
    IsoDateSchema.safeParse(newest.edition).success &&
    addDays(newest.edition, WA_PDC_FRESH_DAYS) >= ctx.today;
  if (fresh) {
    ctx.log.info('wa_pdc.edition', { edition: newest.edition, outcome: 'fresh' });
    return asEdition(newest);
  }
  const written: string[] = [];
  const files: EditionRecord['files'][number][] = [];
  const keep = async (answer: string): Promise<WaPdcEdition | null> => {
    await ctx.bucket.delete(written);
    ctx.log.info('wa_pdc.edition', { edition: newest?.edition ?? null, outcome: 'kept', answer });
    return asEdition(newest);
  };
  const confirmExisting = async (
    existing: StoredEdition,
    answer: string,
  ): Promise<WaPdcEdition | null> => {
    const record = existing.record;
    if ((record.confirmed_on ?? record.downloaded_on) < ctx.today) {
      await ctx.bucket.putJson(
        bucketKeys.dataset(WA_PDC_DATASET, existing.edition, EDITION_RECORD_FILE),
        { ...record, confirmed_on: ctx.today },
        EditionRecordSchema,
      );
    }
    return keep(answer);
  };

  type SliceOutcome =
    | { readonly kind: 'ok'; readonly rows: number }
    | { readonly kind: 'not_modified' }
    | { readonly kind: 'abort'; readonly answer: string };

  const downloadSlice = async (
    sliceName: string,
    query: WaPdcPageQuery,
    conditional?: { readonly etag: string | null; readonly lastModified: string | null },
  ): Promise<SliceOutcome> => {
    let totalRows = 0;
    for (let page = 0; page < WA_PDC_MAX_PAGES; page++) {
      const url = waPdcPageUrl(ctx.today, page, pageRows, query);
      const name = waPdcSlicePageFile(sliceName, page);
      const partKey = bucketKeys.dataset(WA_PDC_DATASET, ctx.today, `${name}.part-${ctx.runId}`);
      let result;
      try {
        result = await ctx.fetcher.download(
          {
            url,
            class: 'api',
            maxBytes: WA_PDC_PAGE_MAX_BYTES,
            headersTimeoutMs: WA_PDC_HEADERS_TIMEOUT_MS,
            ...(page === 0 && conditional !== undefined ? { conditional } : {}),
          },
          partKey,
        );
      } catch (error) {
        await ctx.bucket.delete([partKey, ...written]);
        throw error;
      }
      if (result.kind === 'not_modified' && page === 0 && conditional !== undefined) {
        await ctx.bucket.delete([partKey]);
        return { kind: 'not_modified' };
      }
      if (result.kind !== 'ok' || !JSON_TYPE.test(result.contentType ?? '')) {
        await ctx.bucket.delete([partKey]);
        return { kind: 'abort', answer: result.kind === 'ok' ? 'page' : result.kind };
      }
      const bytes = await ctx.bucket.getBytes(partKey);
      await ctx.bucket.delete([partKey]);
      const count = bytes === null ? null : rowCount(bytes);
      if (bytes === null || count === null) {
        return { kind: 'abort', answer: 'page' };
      }
      totalRows += count;
      if (count > 0 || page === 0) {
        const objectKey = bucketKeys.dataset(WA_PDC_DATASET, ctx.today, name);
        written.push(objectKey);
        const stored = await ctx.bucket.putBytes(objectKey, bytes, 'application/json');
        files.push({
          name,
          url,
          sha256: stored.sha256,
          bytes: stored.bytes,
          etag: result.etag,
          last_modified: result.lastModified,
        });
      }
      if (count < pageRows) {
        return { kind: 'ok', rows: totalRows };
      }
    }
    return { kind: 'abort', answer: 'too_many_pages' };
  };

  // Incremental mode when a valid edition from the same calendar year already exists: fetch only
  // unamended reports received since the previous edition's download date.
  const canIncremental =
    newest !== null &&
    IsoDateSchema.safeParse(newest.edition).success &&
    newest.edition.slice(0, 4) === ctx.today.slice(0, 4) &&
    newest.edition < ctx.today;

  if (canIncremental) {
    const incQuery: WaPdcPageQuery = { sinceReceiptDate: newest.edition };
    const firstIncUrl = waPdcPageUrl(ctx.today, 0, pageRows, incQuery);
    const listed = newest.record.files.find((file) => file.url === firstIncUrl) ?? null;
    const inc = await downloadSlice(
      'inc',
      incQuery,
      listed === null ? undefined : { etag: listed.etag, lastModified: listed.last_modified },
    );
    if (inc.kind === 'not_modified') {
      return confirmExisting(newest, 'not_modified');
    }
    if (inc.kind === 'abort') {
      return keep(inc.answer);
    }
    if (inc.rows === 0) {
      return confirmExisting(newest, 'no_new_reports');
    }
    // Carry forward prior edition pages alongside the new incremental pages so the edition is self-contained.
    const incFiles = [...files];
    files.length = 0;
    for (const prev of newest.record.files) {
      if (!prev.name.toLowerCase().endsWith('.json')) continue;
      const prevBytes = await ctx.bucket.getBytes(
        bucketKeys.dataset(WA_PDC_DATASET, newest.edition, prev.name),
      );
      if (prevBytes === null) {
        return keep('previous_missing');
      }
      const carriedName = prev.name.startsWith('inc-')
        ? `prev-${newest.edition}-${prev.name}`
        : prev.name;
      const objectKey = bucketKeys.dataset(WA_PDC_DATASET, ctx.today, carriedName);
      written.push(objectKey);
      const stored = await ctx.bucket.putBytes(objectKey, prevBytes, 'application/json');
      files.push({ ...prev, name: carriedName, sha256: stored.sha256, bytes: stored.bytes });
    }
    files.push(...incFiles);
  } else {
    // Full refresh: read each election year separately with unamended reports only so every page
    // answers in seconds instead of timing out over the full multi-year table.
    for (const slice of waPdcElectionYearSlices(ctx.today)) {
      const sliceName = slice === 'future' ? 'year-future' : `year-${String(slice)}`;
      const outcome = await downloadSlice(sliceName, { electionYear: slice });
      if (outcome.kind === 'abort') {
        return keep(outcome.answer);
      }
    }
  }

  const firstFile = files[0];
  if (firstFile === undefined) {
    return keep('empty');
  }
  const record: EditionRecord = {
    dataset: WA_PDC_DATASET,
    edition: ctx.today,
    downloaded_on: ctx.today,
    source_url: WA_PDC_RESOURCE,
    seeded: false,
    files,
  };
  await ctx.bucket.putJson(
    bucketKeys.dataset(WA_PDC_DATASET, ctx.today, EDITION_RECORD_FILE),
    record,
    EditionRecordSchema,
  );
  ctx.log.info('wa_pdc.edition', {
    edition: ctx.today,
    outcome: canIncremental ? 'incremental' : 'downloaded',
    pages: files.length,
  });
  return {
    edition: ctx.today,
    objectKey: bucketKeys.dataset(WA_PDC_DATASET, ctx.today, firstFile.name),
    sourceUrl: WA_PDC_RESOURCE,
  };
}

/**
 * Newest edition under datasets/wa-pdc/ when it is at most 1 day old; otherwise the SoQL pages
 * (api class, `WA_PDC_PAGE_ROWS` rows each, maxBytes 64 MB, streamed to the bucket with
 * fetcher.download) to datasets/wa-pdc/<ctx.today>/page-<n>.json until a page holds fewer rows,
 * the first page asked conditionally. On not_modified, refusal, challenge, a page that is not a
 * JSON list, or error: the newest existing edition, else null.
 */
export async function ensureWaPdcEdition(ctx: RunContext): Promise<WaPdcEdition | null> {
  return ensureWaPdcEditionWith(ctx, WA_PDC_PAGE_ROWS);
}

/** The Public Disclosure Commission's finance adapter. */
export function createWaPdcFinance(): FinanceAdapter {
  return {
    id: WA_PDC_ID,
    state: 'WA',
    async *balances(ctx) {
      const edition = await ensureWaPdcEdition(ctx);
      if (edition === null) {
        return;
      }
      const record = await readEditionRecord(ctx, WA_PDC_DATASET, edition.edition);
      const names = record === null ? [] : pageFiles(record);
      const counts = emptyWaPdcCounts();
      yield* readWaPdcBalances({
        pages: names.map(
          (name) => () =>
            openDatasetFile(ctx, bucketKeys.dataset(WA_PDC_DATASET, edition.edition, name)),
        ),
        today: ctx.today,
        counts,
      });
      ctx.log.info('wa_pdc.balances', { edition: edition.edition, ...counts });
    },
    // Campaign registrations are read by the wa-finance filing adapter, not from these reports.
    async *registrations() {},
  };
}

export const waPdcFinance: FinanceAdapter = createWaPdcFinance();
