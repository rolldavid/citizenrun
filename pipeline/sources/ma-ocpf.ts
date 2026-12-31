// The Massachusetts Office of Campaign and Political Finance's report data downloads
// (PIPE-state-finance, D-324): the ending balance of each state-level candidate's newest report as
// officeholder cash. Cash is the balance the report states for the end of its period (End_Balance
// at End_Date); nothing here adds amounts.
//
// The office publishes one zip a year, `ocpf-<year>-reports.zip`, updated nightly, holding the
// latest version of every report filed that year (`reports.txt`, tab-separated) and their items
// (`report-items.txt`). Only `reports.txt` is opened, for this year and the year before, each
// streamed line by line. Its columns name the candidate, the committee, the depository bank and,
// for some report types, a reimbursee or vendor; only the candidate's name, office and district,
// the report's type, dates and ending balance are read, and no name or amount is logged (D-084).
// The report items, which name contributors and payees, are never opened.
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { IsoDateSchema, nameKey, normaliseOfficeText } from '@citizenrun/shared';
import { joinNameColumns, nameParts } from '../filings/name-parts.ts';
import { FilingFormatError } from '../filings/types.ts';
import type { ContestOffice } from '../filings/types.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { ZipEntryMissingError, openZipEntry } from '../lib/zip.ts';
import type { EditionRecord } from './dataset.ts';
import {
  EDITION_RECORD_FILE,
  EditionRecordSchema,
  datasetTempFile,
  readEditionRecord,
} from './dataset.ts';
import type { FinanceAdapter, FinanceBalance } from './finance.ts';
import { toGeoid } from './openstates-districts/ma.ts';

export const SOURCE_IDS = ['ma-ocpf'] as const;

export const MA_OCPF_ID = 'ma-ocpf';

/** The downloads' dataset id under `datasets/`. */
export const MA_OCPF_DATASET = 'ma-ocpf';

/** The office's "Data Downloads" page, which links each year's report data. */
export const MA_OCPF_SOURCE_PAGE = 'https://www.ocpf.us/Data/Downloads';

/** The name a year's zip is published and stored under. */
export function maOcpfZipFile(year: number): string {
  return `ocpf-${String(year)}-reports.zip`;
}

/** The address of a year's report data, as the downloads page links it. */
export function maOcpfZipUrl(year: number): string {
  return `https://ocpf2.blob.core.windows.net/downloads/data2/${maOcpfZipFile(year)}`;
}

/** The largest zip the download accepts (the 2026 zip was 19,778,228 bytes on 2026-12-09). */
export const MA_OCPF_MAX_BYTES = 500_000_000;

/** Editions are conditionally revalidated on every run so due-date filings are never held stale. */
export const MA_OCPF_FRESH_DAYS = 0;

/** The zip member of the reports. */
export const MA_OCPF_REPORTS_MEMBER = 'reports.txt';

/**
 * The reports file's header as the zip writes it (read from the 2026 zip of 2026-12-09); each line
 * ends with a tab, so the last column has no name.
 */
export const MA_OCPF_REPORT_COLUMNS: readonly string[] = Object.freeze([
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
  'Reimbursee',
  'Payments_Made',
  'Interest',
  'Account_Name',
  'Check_Number',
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
  'Vendor_Name',
  '',
]);

/**
 * The report types whose End_Balance is the committee's account balance at the end of the period,
 * as the file writes their descriptions (compared in lower case with hyphens read as spaces): the
 * depository bank's report and the committee's own periodic reports. Deposit, credit card,
 * reimbursement, itemization, late contribution, segregated account and external activity reports
 * describe other money and are not read.
 */
const BALANCE_REPORTS: ReadonlySet<string> = new Set([
  'bank report',
  'initial report',
  'year end report',
  'mid year report',
  'pre primary report',
  'pre election report',
  'pre primary report (special)',
  'pre election report (special)',
  'post election report',
  'dissolution report',
  'transition report',
  'transition in report',
  'transition out report',
]);

/** The statewide offices as the file names them (`OCPF_District` of office `Statewide`), each with the title of the template's office. */
export const MA_OCPF_STATEWIDE: Readonly<Record<string, string>> = Object.freeze({
  Governor: 'Governor of Massachusetts',
  'Lieutenant Governor': 'Lieutenant Governor of Massachusetts',
  'Secretary of State': 'Secretary of the Commonwealth of Massachusetts',
  'Attorney General': 'Attorney General of Massachusetts',
  'Treasurer of the Commonwealth': 'Treasurer and Receiver-General of Massachusetts',
  Auditor: 'State Auditor of Massachusetts',
});

/** The file's offices whose balances are read: the statewide executive, Governor's Council, and the two chambers. */
const STATE_OFFICES: ReadonlySet<string> = new Set([
  'Statewide',
  'Senate',
  'House',
  "Governor's Council",
]);

/** OCPF district codes for Massachusetts's eight Governor's Council districts (`1101`–`1108`). */
export const MA_OCPF_GOVERNORS_COUNCIL_CODES: Readonly<Record<string, string>> = Object.freeze({
  '1101': 'District 1',
  '1102': 'District 2',
  '1103': 'District 3',
  '1104': 'District 4',
  '1105': 'District 5',
  '1106': 'District 6',
  '1107': 'District 7',
  '1108': 'District 8',
});

const GOVERNORS_COUNCIL_WORDS: Readonly<Record<string, number>> = Object.freeze({
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
});

const GOVERNORS_COUNCIL_OFFICE_RE = /^governor'?s\s+councill?o?r?$/iu;

/**
 * Normalizes a Massachusetts Governor's Council district label or OCPF district code
 * (`1st District`–`8th District`, `First District`–`Eighth District`, `District 1`–`District 8`,
 * `1`–`8`, or `1101`–`1108`) into canonical `District 1`..`District 8`. Returns null otherwise.
 */
export function maOcpfGovernorsCouncilDistrict(raw: string): string | null {
  const trimmed = raw.replace(/\s+/gu, ' ').trim();
  if (trimmed === '') return null;
  if (Object.hasOwn(MA_OCPF_GOVERNORS_COUNCIL_CODES, trimmed)) {
    return MA_OCPF_GOVERNORS_COUNCIL_CODES[trimmed] ?? null;
  }
  const ordMatch = /^([1-8])(?:st|nd|rd|th)(?:\s+district)?$/iu.exec(trimmed);
  if (ordMatch !== null) {
    return `District ${ordMatch[1] ?? ''}`;
  }
  const distMatch = /^(?:district\s+)?([1-8])$/iu.exec(trimmed);
  if (distMatch !== null) {
    return `District ${distMatch[1] ?? ''}`;
  }
  const wordMatch = /^([a-z]+)(?:\s+district)?$/iu.exec(trimmed);
  if (wordMatch !== null) {
    const num = GOVERNORS_COUNCIL_WORDS[(wordMatch[1] ?? '').toLowerCase()];
    if (num !== undefined) {
      return `District ${String(num)}`;
    }
  }
  return null;
}

const STATE_KEY = 'state:MA';

/** The file writes a Senate district's ordinal as digits ("1st Essex"); Open States writes it as a word ("First Essex"). */
const SENATE_ORDINALS: Readonly<Record<string, string>> = Object.freeze({
  '1st': 'First',
  '2nd': 'Second',
  '3rd': 'Third',
  '4th': 'Fourth',
  '5th': 'Fifth',
});

/**
 * A district as the file names it, written as Open States labels the chamber's districts: "&"
 * becomes "and" and, in the Senate, a leading ordinal becomes its word ("1st Bristol & Plymouth"
 * is "First Bristol and Plymouth").
 */
export function maOcpfDistrictLabel(chamber: 'upper' | 'lower', district: string): string {
  const label = district
    .replace(/\s*&\s*/gu, ' and ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (chamber === 'lower') {
    return label;
  }
  const [first = '', ...rest] = label.split(' ');
  const word = Object.hasOwn(SENATE_ORDINALS, first) ? SENATE_ORDINALS[first] : undefined;
  return word === undefined ? label : [word, ...rest].join(' ');
}

/**
 * Office text of a balance, `<office>|<district>` (and optional `|<districtCode>`) as the file
 * names them (`House|8th Suffolk`, `Statewide|Governor`, `Governor's Council|5th District`,
 * `Governor's Council||1105`), to the slug of the one office of the state it names; null for any
 * other text, for no such office, or for several.
 */
export function resolveMaOcpfOffice(
  officeText: string,
  offices: readonly ContestOffice[],
): string | null {
  const [rawOffice = '', rawDistrict = '', rawDistrictCode = ''] = officeText.split('|');
  const office = rawOffice.trim();
  const district = rawDistrict.trim();
  const districtCode = rawDistrictCode.trim();
  let matches: readonly ContestOffice[];
  if (office === 'Statewide') {
    const title = Object.hasOwn(MA_OCPF_STATEWIDE, district)
      ? MA_OCPF_STATEWIDE[district]
      : undefined;
    if (title === undefined) {
      return null;
    }
    const wanted = normaliseOfficeText(title);
    matches = offices.filter(
      (candidate) =>
        !candidate.placeholder &&
        candidate.jurisdictionKey === STATE_KEY &&
        normaliseOfficeText(candidate.title) === wanted,
    );
  } else if (GOVERNORS_COUNCIL_OFFICE_RE.test(office)) {
    const canonicalDistrict =
      maOcpfGovernorsCouncilDistrict(district) ?? maOcpfGovernorsCouncilDistrict(districtCode);
    if (canonicalDistrict === null) {
      return null;
    }
    const wanted = normaliseOfficeText(`Governor's Councillor, ${canonicalDistrict}`);
    matches = offices.filter(
      (candidate) =>
        !candidate.placeholder &&
        candidate.jurisdictionKey === STATE_KEY &&
        candidate.officeTypeId === 'statewide-executive-other' &&
        normaliseOfficeText(candidate.title) === wanted,
    );
  } else if (office === 'Senate' || office === 'House') {
    const chamber = office === 'Senate' ? 'upper' : 'lower';
    const geoid = toGeoid(chamber, maOcpfDistrictLabel(chamber, district));
    if (geoid === null) {
      return null;
    }
    const officeTypeId = chamber === 'upper' ? 'state-senate' : 'state-house';
    const districtKey = `tiger:${chamber === 'upper' ? 'sldu' : 'sldl'}:${geoid}`;
    matches = offices.filter(
      (candidate) =>
        candidate.officeTypeId === officeTypeId && candidate.districtKey === districtKey,
    );
  } else {
    return null;
  }
  return matches.length === 1 ? (matches[0]?.slug ?? null) : null;
}

/** A cell without the file's surrounding double quotes. */
function unquote(cell: string): string {
  const trimmed = cell.trim();
  return trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
    ? trimmed.slice(1, -1).replaceAll('""', '"').trim()
    : trimmed;
}

/** A cell's `M/D/YYYY` date, with or without a time, as ISO, or null when it is not a real date. */
function isoDate(cell: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: \d{1,2}:\d{2}(?::\d{2})?(?: [AP]M)?)?$/u.exec(
    cell,
  );
  if (match === null) {
    return null;
  }
  const iso = `${match[3] ?? ''}-${(match[1] ?? '').padStart(2, '0')}-${(match[2] ?? '').padStart(2, '0')}`;
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

const AMOUNT = /^(-)?(\d+)(?:\.(\d{1,4}))?$/u;

/**
 * Dollars as the file writes them (`434.5200`, four decimals) to integer cents by string
 * arithmetic; null when the text is not an amount or holds a fraction of a cent.
 */
export function maOcpfCents(text: string): number | null {
  const match = AMOUNT.exec(text);
  if (match === null) {
    return null;
  }
  const fraction = (match[3] ?? '').padEnd(4, '0');
  if (fraction.slice(2) !== '00') {
    return null;
  }
  const cents = Number(`${match[2] ?? '0'}${fraction.slice(0, 2)}`);
  if (!Number.isSafeInteger(cents)) {
    return null;
  }
  return match[1] === '-' && cents !== 0 ? -cents : cents;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The column indexes of a header, after checking it equals the layout's; a difference fails the read. */
function checkHeader(header: readonly string[]): (name: string) => number {
  if (
    header.length !== MA_OCPF_REPORT_COLUMNS.length ||
    header.some((column, index) => column.trim() !== MA_OCPF_REPORT_COLUMNS[index])
  ) {
    throw new FilingFormatError('the header is not the layout of the OCPF reports file');
  }
  return (name) => MA_OCPF_REPORT_COLUMNS.indexOf(name);
}

/** What a read skipped, by reason: counts only, for the log and the tests. */
export type MaOcpfCounts = {
  /** Lines whose field count is not the header's. */
  malformedLines: number;
  /** Balance reports of a candidate for a statewide or legislative office. */
  reports: number;
  /** Such reports with no readable ending balance. */
  noBalance: number;
  /** Such reports with a negative ending balance. */
  negativeBalance: number;
  /** Such reports whose period end is not a date, or is after today. */
  badPeriodEnd: number;
  /** Candidates and offices whose committees' newest reports share a period end and differ in balance. */
  ambiguous: number;
  /** Balances yielded. */
  balances: number;
};

export function emptyMaOcpfCounts(): MaOcpfCounts {
  return {
    malformedLines: 0,
    reports: 0,
    noBalance: 0,
    negativeBalance: 0,
    badPeriodEnd: 0,
    ambiguous: 0,
    balances: 0,
  };
}

type Report = {
  readonly reportId: number;
  readonly committee: string;
  readonly filerName: string;
  readonly officeText: string;
  readonly periodEnd: string;
  readonly filed: string;
  readonly cents: number;
};

/** True when `a` is a newer report than `b`: a later period end, then a later filing date, then a higher report id. */
function newer(a: Report, b: Report): boolean {
  if (a.periodEnd !== b.periodEnd) {
    return a.periodEnd > b.periodEnd;
  }
  if (a.filed !== b.filed) {
    return a.filed > b.filed;
  }
  return a.reportId > b.reportId;
}

/** A balance report of a candidate for a state office, or null when the line is not one. */
function reportOf(
  record: readonly string[],
  column: (name: string) => number,
  today: string,
  counts: MaOcpfCounts,
): Report | null {
  const cell = (name: string) => unquote(record[column(name)] ?? '');
  const type = cell('Report_Type_Description').toLowerCase().replaceAll('-', ' ');
  const office = cell('OCPF_Office');
  if (!BALANCE_REPORTS.has(type) || !STATE_OFFICES.has(office)) {
    return null;
  }
  const filerName = joinNameColumns({
    first: cell('OCPF_Candidate_First_Name'),
    middle: null,
    last: cell('OCPF_Candidate_Last_Name'),
    suffix: null,
  });
  const district = cell('OCPF_District');
  const committee = cell('CPF_ID');
  const reportId = Number(cell('Report_ID'));
  if (
    filerName === null ||
    district === '' ||
    committee === '' ||
    !Number.isSafeInteger(reportId)
  ) {
    return null;
  }
  counts.reports++;
  const periodEnd = isoDate(cell('End_Date'));
  if (periodEnd === null || periodEnd > today) {
    counts.badPeriodEnd++;
    return null;
  }
  const cents = maOcpfCents(cell('End_Balance'));
  if (cents === null) {
    counts.noBalance++;
    return null;
  }
  if (cents < 0) {
    counts.negativeBalance++;
    return null;
  }
  return {
    reportId,
    committee,
    filerName,
    officeText: `${office}|${district}`,
    periodEnd,
    filed: isoDate(cell('Filing_Date')) ?? '',
    cents,
  };
}

/** The candidate and office a committee's report belongs to: the name key of its candidate and its office text. */
function candidateKey(report: Report): string {
  const parts = nameParts(report.filerName, 'last_first');
  return `${nameKey(parts.first_name, parts.last_name) ?? report.filerName}|${report.officeText}`;
}

/**
 * Pure, over the reports files of one edition (each opened only when it is read): per committee,
 * its newest report with a readable ending balance (latest period end, then latest filing date,
 * then highest report id); then per candidate and office, the newest of their committees' reports.
 * When two committees' newest reports share the newest period end and their balances differ, the
 * candidate's cash is not known and no balance is given. A period end after `today` is a data error
 * and the report is skipped; so is a negative balance. Balances come in name, then office order.
 */
export async function* readMaOcpfBalances(input: {
  readonly reports: readonly (() => Promise<AsyncIterable<Uint8Array>>)[];
  readonly today: string;
  readonly counts?: MaOcpfCounts;
}): AsyncIterable<FinanceBalance> {
  const counts = input.counts ?? emptyMaOcpfCounts();
  const byCommittee = new Map<string, Report>();
  for (const open of input.reports) {
    const lines = createInterface({ input: Readable.from(await open()), crlfDelay: Infinity });
    let column: ((name: string) => number) | null = null;
    for await (const line of lines) {
      const record = line.split('\t');
      if (column === null) {
        column = checkHeader(record);
        continue;
      }
      if (line === '') {
        continue;
      }
      if (record.length !== MA_OCPF_REPORT_COLUMNS.length) {
        counts.malformedLines++;
        continue;
      }
      const report = reportOf(record, column, input.today, counts);
      if (report === null) {
        continue;
      }
      const seen = byCommittee.get(report.committee);
      if (seen === undefined || newer(report, seen)) {
        byCommittee.set(report.committee, report);
      }
    }
    if (column === null) {
      throw new FilingFormatError('the reports file has no header');
    }
  }

  const byCandidate = new Map<string, Report[]>();
  for (const report of byCommittee.values()) {
    const key = candidateKey(report);
    byCandidate.set(key, [...(byCandidate.get(key) ?? []), report]);
  }
  const out: FinanceBalance[] = [];
  for (const reports of byCandidate.values()) {
    const latest = reports.reduce((a, b) => (b.periodEnd > a.periodEnd ? b : a));
    const sameEnd = reports.filter((report) => report.periodEnd === latest.periodEnd);
    if (new Set(sameEnd.map((report) => report.cents)).size > 1) {
      counts.ambiguous++;
      continue;
    }
    const chosen = sameEnd.reduce((a, b) => (newer(b, a) ? b : a));
    out.push({
      filerName: chosen.filerName,
      officeText: chosen.officeText,
      endingBalanceCents: chosen.cents,
      reportDate: chosen.periodEnd,
      sourceUrl: MA_OCPF_SOURCE_PAGE,
    });
  }
  out.sort((a, b) => byteOrder(a.filerName, b.filerName) || byteOrder(a.officeText, b.officeText));
  counts.balances += out.length;
  yield* out;
}

export type MaOcpfEdition = {
  readonly edition: string;
  readonly objectKey: string;
  readonly sourceUrl: string;
};

/** The years an edition holds: the year of `today` and the year before, older first. */
export function maOcpfYears(today: string): readonly [number, number] {
  const year = Number(today.slice(0, 4));
  return [year - 1, year];
}

type StoredEdition = MaOcpfEdition & { readonly record: EditionRecord };

/** The newest edition under datasets/ma-ocpf/ whose record lists a zip of each year and stores them, or null. */
async function newestEdition(
  ctx: RunContext,
  years: readonly number[],
): Promise<StoredEdition | null> {
  const prefix = `datasets/${MA_OCPF_DATASET}/`;
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(prefix)) {
    const edition = info.key.slice(prefix.length).split('/')[0];
    if (edition !== undefined && edition !== '') {
      editions.add(edition);
    }
  }
  const current = years[years.length - 1] ?? 0;
  for (const edition of [...editions].sort(byteOrder).reverse()) {
    const record = await readEditionRecord(ctx, MA_OCPF_DATASET, edition);
    if (record === null) {
      continue;
    }
    let stored = true;
    for (const year of years) {
      const name = maOcpfZipFile(year);
      const key = bucketKeys.dataset(MA_OCPF_DATASET, edition, name);
      if (
        !record.files.some((entry) => entry.name === name) ||
        (await ctx.bucket.head(key)) === null
      ) {
        stored = false;
        break;
      }
    }
    if (stored) {
      return {
        edition,
        objectKey: bucketKeys.dataset(MA_OCPF_DATASET, edition, maOcpfZipFile(current)),
        sourceUrl: record.source_url,
        record,
      };
    }
  }
  return null;
}

function asEdition(stored: StoredEdition | null): MaOcpfEdition | null {
  return stored === null
    ? null
    : { edition: stored.edition, objectKey: stored.objectKey, sourceUrl: stored.sourceUrl };
}

const HTML = /^text\/html\b/i;

type EditionFile = EditionRecord['files'][number];

/**
 * Ensures an edition under datasets/ma-ocpf/ holding this year's and last year's zips by issuing
 * conditional downloads (dataset class, maxBytes 500_000_000, streamed to the bucket with
 * fetcher.download) against the newest stored edition's ETag / Last-Modified on every run so
 * due-date filings are never held stale. A zip the host answers not modified is kept or copied from
 * the newest edition. When every zip is not modified, or any request is refused, challenged, fails
 * or answers a page: the newest existing edition, else null.
 */
export async function ensureMaOcpfEdition(ctx: RunContext): Promise<MaOcpfEdition | null> {
  const years = maOcpfYears(ctx.today);
  const newest = await newestEdition(ctx, years);
  const sameDay = newest !== null && newest.edition === ctx.today;
  const staged: {
    readonly name: string;
    readonly partKey: string;
    readonly objectKey: string;
    readonly url: string;
    readonly contentType: string;
    readonly etag: string | null;
    readonly lastModified: string | null;
  }[] = [];
  const copied: {
    readonly name: string;
    readonly objectKey: string;
    readonly listed: EditionFile;
  }[] = [];
  const keptSameDay: EditionFile[] = [];
  const cleanupParts = async (): Promise<void> => {
    if (staged.length > 0) {
      await ctx.bucket.delete(staged.map((item) => item.partKey));
    }
  };
  const keep = async (answer: string): Promise<MaOcpfEdition | null> => {
    await cleanupParts();
    ctx.log.info('ma_ocpf.edition', {
      edition: newest?.edition ?? null,
      outcome: 'kept',
      answer,
    });
    return asEdition(newest);
  };
  for (const year of years) {
    const name = maOcpfZipFile(year);
    const url = maOcpfZipUrl(year);
    const listed = newest?.record.files.find((entry) => entry.name === name) ?? null;
    const partKey = bucketKeys.dataset(MA_OCPF_DATASET, ctx.today, `${name}.part-${ctx.runId}`);
    const objectKey = bucketKeys.dataset(MA_OCPF_DATASET, ctx.today, name);
    let result;
    try {
      result = await ctx.fetcher.download(
        {
          url,
          class: 'dataset',
          maxBytes: MA_OCPF_MAX_BYTES,
          ...(listed === null
            ? {}
            : { conditional: { etag: listed.etag, lastModified: listed.last_modified } }),
        },
        partKey,
      );
    } catch (error) {
      await ctx.bucket.delete([partKey, ...staged.map((item) => item.partKey)]);
      throw error;
    }
    if (result.kind === 'not_modified' && newest !== null && listed !== null) {
      await ctx.bucket.delete([partKey]);
      if (sameDay) {
        keptSameDay.push(listed);
      } else {
        copied.push({ name, objectKey, listed });
      }
      continue;
    }
    if (result.kind !== 'ok' || HTML.test(result.contentType ?? '')) {
      await ctx.bucket.delete([partKey]);
      return keep(result.kind === 'ok' ? 'page' : result.kind);
    }
    staged.push({
      name,
      partKey,
      objectKey,
      url,
      contentType: result.contentType ?? 'application/zip',
      etag: result.etag,
      lastModified: result.lastModified,
    });
  }
  if (staged.length === 0) {
    return keep('not_modified');
  }
  const written: string[] = [];
  const rollback = async (answer: string): Promise<MaOcpfEdition | null> => {
    await ctx.bucket.delete([...written, ...staged.map((item) => item.partKey)]);
    ctx.log.info('ma_ocpf.edition', {
      edition: newest?.edition ?? null,
      outcome: 'kept',
      answer,
    });
    return asEdition(newest);
  };
  const byName = new Map<string, EditionFile>();
  for (const entry of keptSameDay) {
    byName.set(entry.name, entry);
  }
  for (const item of copied) {
    if (newest === null) {
      return rollback('missing');
    }
    const old = await ctx.bucket.getStream(
      bucketKeys.dataset(MA_OCPF_DATASET, newest.edition, item.name),
    );
    if (old === null) {
      return rollback('missing');
    }
    written.push(item.objectKey);
    await ctx.bucket.putStream(item.objectKey, old.body, old.contentType ?? 'application/zip');
    byName.set(item.name, item.listed);
  }
  for (const item of staged) {
    const part = await ctx.bucket.getStream(item.partKey);
    if (part === null) {
      return rollback('missing');
    }
    if (!sameDay) written.push(item.objectKey);
    const stored = await ctx.bucket.putStream(item.objectKey, part.body, item.contentType);
    await ctx.bucket.delete([item.partKey]);
    byName.set(item.name, {
      name: item.name,
      url: item.url,
      sha256: stored.sha256,
      bytes: stored.bytes,
      etag: item.etag,
      last_modified: item.lastModified,
    });
  }
  const files = years
    .map((year) => byName.get(maOcpfZipFile(year)))
    .filter((entry): entry is EditionFile => entry !== undefined);
  const current = years[years.length - 1] ?? 0;
  const record: EditionRecord = {
    dataset: MA_OCPF_DATASET,
    edition: ctx.today,
    downloaded_on: ctx.today,
    source_url: maOcpfZipUrl(current),
    seeded: false,
    files,
  };
  await ctx.bucket.putJson(
    bucketKeys.dataset(MA_OCPF_DATASET, ctx.today, EDITION_RECORD_FILE),
    record,
    EditionRecordSchema,
  );
  ctx.log.info('ma_ocpf.edition', {
    edition: ctx.today,
    outcome: 'downloaded',
    downloaded: staged.length,
  });
  return {
    edition: ctx.today,
    objectKey: bucketKeys.dataset(MA_OCPF_DATASET, ctx.today, maOcpfZipFile(current)),
    sourceUrl: maOcpfZipUrl(current),
  };
}

/** A member of a stored zip, opened as a stream; a missing member is a format error. */
async function openMember(path: string, member: string): Promise<AsyncIterable<Uint8Array>> {
  try {
    return await openZipEntry(path, member);
  } catch (error) {
    if (error instanceof ZipEntryMissingError) {
      throw new FilingFormatError('the zip has no member of the layout');
    }
    throw error;
  }
}

/** The OCPF finance adapter. */
export function createMaOcpfFinance(): FinanceAdapter {
  return {
    id: MA_OCPF_ID,
    state: 'MA',
    async *balances(ctx) {
      const edition = await ensureMaOcpfEdition(ctx);
      if (edition === null) {
        return;
      }
      const record = await readEditionRecord(ctx, MA_OCPF_DATASET, edition.edition);
      const names = (record?.files ?? [])
        .map((entry) => entry.name)
        .filter((name) => /^ocpf-\d{4}-reports\.zip$/u.test(name))
        .sort(byteOrder);
      const temps: { path: string; remove(): Promise<void> }[] = [];
      const counts = emptyMaOcpfCounts();
      try {
        for (const name of names) {
          temps.push(
            await datasetTempFile(
              ctx,
              bucketKeys.dataset(MA_OCPF_DATASET, edition.edition, name),
              '.zip',
            ),
          );
        }
        yield* readMaOcpfBalances({
          reports: temps.map((temp) => () => openMember(temp.path, MA_OCPF_REPORTS_MEMBER)),
          today: ctx.today,
          counts,
        });
      } finally {
        for (const temp of temps) {
          await temp.remove();
        }
      }
      ctx.log.info('ma_ocpf.balances', { edition: edition.edition, ...counts });
    },
    // The filer file's statements of organization are not read: no registration comes from here.
    async *registrations() {},
  };
}

export const maOcpfFinance: FinanceAdapter = createMaOcpfFinance();
