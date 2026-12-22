// Utah Lieutenant Governor (PIPE-money-state): the `ut-ltgov` state funding adapter. The financial
// disclosures site's Advanced Search offers, for candidates and office holders, one comma-separated
// file of all report data per report year (a plain GET), and lists every candidate's folder with
// the office and district it was opened for ("Abbott, Nelson (2022 House-57)"). The adapter reads
// the folder list once per run, then each report year's file from the floor's first year to the
// run's year, each through the fetcher's `stream()` under the crawl policy's host lock and pace,
// and reads them in memory: the bytes are never written to the bucket or the disk.
//
// A file row names the candidate as the folder does, without its office ("Abbott, Nelson"), the
// report, the transaction's type (contribution or expenditure), date and amount, an in-kind and a
// loan flag, whether it is filed, and the transaction it amends. It files no contributor class,
// employer or occupation, so every contribution is `unclassified`: its dollars count in the total
// only, nobody is named and nothing is classified (D-946 has no text to read). The contributor's
// name and address columns are never read. Loans, expenditures, returns and transactions not yet
// filed are not contributions received; in-kind contributions are (D-1057). A transaction an
// amendment names is superseded (`superseded_original`). A row's filer is the candidate's name
// with the office and district of the folder that name resolves to in that report year; a name
// whose folders give two offices in a year stays a filer by name alone, with no office. The file
// carries no report summary, so every person cycle reads `no_second_source` (D-944), and no row
// carries a per-report link (D-583). Only the columns named below are read (INV-75, INV-86).
import { pipeline } from 'node:stream';
import type { Readable } from 'node:stream';
import { parse } from 'csv-parse';
import { IsoDateSchema } from '@citizenrun/shared';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import { cycleOfDate, cycleOfYear } from '../../money/period.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
} from '../../money/state/rows-individuals.ts';
import { STATE_MONEY_FIRST_YEAR } from '../../money/state/scope.ts';
import type {
  AdapterReport,
  Chamber,
  ContributorCategory,
  StateAdapterEntry,
  StateAdapterProfile,
  StateContributionRow,
  StateFiler,
  StateMoneyAdapter,
} from '../../money/state/types.ts';

export const UT_DATASET_ID = 'ut-ltgov-cf';
export const SOURCE_IDS = ['ut-ltgov-cf'] as const;
export const UT_STATE_CODE = 'UT';

const UT_BASE = 'https://disclosures.utah.gov/Search/AdvancedSearch';
/** The Advanced Search page (the register's search page). */
export const UT_SEARCH_PAGE = UT_BASE;
/** The entity type of candidates and office holders. */
export const UT_ENTITY_TYPE = 'PCC';
/** A page of the folder list is about 80 KB; a year's file measured 8.65 MB for 2024 on 2026-12-20. */
export const UT_LIST_MAX_BYTES = 5_000_000;
export const UT_FILE_MAX_BYTES = 500_000_000;
/** The folder list had 97 pages of 25 folders on 2026-12-21; a list longer than this is refused. */
export const UT_LIST_MAX_PAGES = 400;

/** A report year's file of all candidates' and office holders' report data. */
export function utYearFileUrl(year: number): string {
  return `${UT_BASE}/GenerateReport?ReportYear=${String(year)}&EntityType=${UT_ENTITY_TYPE}`;
}

/** A page of the list of candidates' folders, as the search's Find control asks for it. */
export function utFolderListUrl(year: number, page: number): string {
  return `${UT_BASE}/GetEntityReportList?Search=&EntityType=${UT_ENTITY_TYPE}&ReportYear=${String(year)}&PageNumber=${String(page)}`;
}

/** The first report year read: the first year of the floor's cycle. */
export function utFirstFileYear(): number {
  return cycleOfYear(STATE_MONEY_FIRST_YEAR) - 1;
}

/** Every column read from every row; never the contributor's name, address or the purpose. */
export const UT_CONTRIBUTION_COLUMNS = [
  'FILED',
  'PCC',
  'REPORT',
  'TRAN_ID',
  'TRAN_TYPE',
  'TRAN_DATE',
  'TRAN_AMT',
  'INKIND',
  'LOAN',
  'AMENDS',
] as const;

/** The transaction type of a contribution received. */
export const UT_CONTRIBUTION_TYPE = 'Contribution';
/** The transaction types that are not receipts, skipped without a count. */
export const UT_NOT_RECEIPT_TYPES: readonly string[] = ['Expenditure'];
/** The mark of a set flag (FILED, INKIND, LOAN). */
export const UT_FLAG = 'X';
/** The class every contribution is given: the file names no contributor class. */
export const UT_UNCLASSIFIED = 'UNCLASSIFIED';

const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  [UT_UNCLASSIFIED]: 'unclassified',
};

/** One covered office: its code in the filer id, and its chamber or statewide office type. */
export type UtOffice = {
  readonly code: string;
  readonly chamber: Chamber | null;
  readonly officeType: string | null;
};

/**
 * The offices of the folder list, by the office text a folder's name gives (upper case): both
 * chambers (the Senate under its two labels) and the statewide offices the templates model
 * (data/templates/ut: governor, lieutenant governor, attorney general, auditor, treasurer, the
 * State Board of Education).
 */
export const UT_OFFICES: Readonly<Record<string, UtOffice>> = {
  HOUSE: { code: 'H', chamber: 'house', officeType: null },
  SENATE: { code: 'S', chamber: 'senate', officeType: null },
  'UTAH SENATOR': { code: 'S', chamber: 'senate', officeType: null },
  GOVERNOR: { code: 'GOV', chamber: null, officeType: 'governor' },
  'LIEUTENANT GOVERNOR': { code: 'LG', chamber: null, officeType: 'statewide-executive-other' },
  'ATTORNEY GENERAL': { code: 'AG', chamber: null, officeType: 'attorney-general' },
  'STATE TREASURER': { code: 'TRE', chamber: null, officeType: 'state-treasurer' },
  'STATE AUDITOR': { code: 'AUD', chamber: null, officeType: 'statewide-executive-other' },
  'STATE SCHOOL BOARD': { code: 'SBE', chamber: null, officeType: 'state-education-board' },
};

/** The filer id's prefix for a candidate whose office the folders do not settle. */
export const UT_NAME_ONLY = 'N';

const SOURCE_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const FOLDER_ID = /^[0-9]{1,12}$/u;
const FILER_ID_MAX = 64;

// ---------------------------------------------------------------------------------------------
// Errors

/** A column the adapter reads is missing from a file's header, or the folder list has no folder. */
export class UtFieldsChanged extends Error {
  override readonly name = 'UtFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

/** The host refused a request (a policy refusal or a challenge); nothing is retried. */
export class UtSourceRefused extends Error {
  override readonly name = 'UtSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The register does not clear the source; nothing is requested. */
export class UtSourceNotCleared extends Error {
  override readonly name = 'UtSourceNotCleared';
  readonly reason: 'not_registered' | 'forbidden';

  constructor(reason: UtSourceNotCleared['reason']) {
    super(`source_not_cleared: ${UT_DATASET_ID} ${reason}`);
    this.reason = reason;
  }
}

/** A list page or a file did not arrive (a status, a timeout, too large, a list too long). */
export class UtFetchFailed extends Error {
  override readonly name = 'UtFetchFailed';
  readonly reason: string;
  readonly status: number | null;

  constructor(reason: string, status: number | null = null) {
    super(`fetch_failed: ${reason}${status === null ? '' : ` ${String(status)}`}`);
    this.reason = reason;
    this.status = status;
  }
}

/** The adapter was asked for something it does not do. */
export class UtLtgovError extends Error {
  override readonly name = 'UtLtgovError';
  readonly reason: 'window_rule_unsupported';

  constructor(reason: UtLtgovError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** The covered office an office text names; null for any other text. */
export function utOfficeOf(officeText: string | null): UtOffice | null {
  if (officeText === null) {
    return null;
  }
  const text = oneSpace(officeText).toUpperCase();
  return Object.hasOwn(UT_OFFICES, text) ? (UT_OFFICES[text] ?? null) : null;
}

export const utLtgovProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'chamber_full_name', 'office_full_name', 'full_name'],
  chamberOf(officeText): Chamber | null {
    return utOfficeOf(officeText)?.chamber ?? null;
  },
  termYears: null,
  statewideOfficeOf(officeText): string | null {
    return utOfficeOf(officeText)?.officeType ?? null;
  },
  // A transaction's amendment is its own row, naming the transaction it amends (AMENDS).
  duplicateRule: 'superseded_original',
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['UTAH', 'UT'],
  datasets: [UT_DATASET_ID],
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

/** The file's `M/D/YYYY` (a time may follow) as `YYYY-MM-DD`; null for a date that is not real. */
export function parseUtDate(text: string): string | null {
  const match = SOURCE_DATE.exec(text.trim());
  if (match === null) {
    return null;
  }
  const iso = `${match[3] ?? ''}-${(match[1] ?? '').padStart(2, '0')}-${(match[2] ?? '').padStart(2, '0')}`;
  if (!IsoDateSchema.safeParse(iso).success) {
    return null;
  }
  const day = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === iso ? iso : null;
}

/** The file's amount (`100`, `26.03`, `-500`, `1,000.00`) as `parseCents` reads it. */
export function cleanAmount(text: string): string {
  return text.trim().replace(/(?<=\d),(?=\d)/gu, '');
}

function centsOf(text: string): number | null {
  try {
    return parseCents(cleanAmount(text));
  } catch (error) {
    if (error instanceof AmountFormatError) {
      return null;
    }
    throw error;
  }
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  nbsp: ' ',
};

/** A page's text with its character references read. */
export function decodeHtml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/giu, (whole, ref: string) => {
    if (ref.startsWith('#x') || ref.startsWith('#X')) {
      return String.fromCodePoint(Number.parseInt(ref.slice(2), 16));
    }
    if (ref.startsWith('#')) {
      return String.fromCodePoint(Number(ref.slice(1)));
    }
    return ENTITIES[ref.toLowerCase()] ?? whole;
  });
}

const CLOSED = /\[CLOSED\]/giu;
const OFFICE_GROUP = /\((\d{4}) ([^()]+)\)\s*$/u;

/**
 * A candidate's name as the folder list and the files give it, as one key: case, quotation marks,
 * a `[CLOSED]` mark and spacing removed, and a space before a comma dropped.
 */
export function utNameKey(text: string): string {
  return oneSpace(text.replace(CLOSED, '').replace(/"/gu, '')).replace(/\s+,/gu, ',').toUpperCase();
}

/** A folder of the list: its id, the candidate's name, the office text and district, the years it offers. */
export type UtFolder = {
  readonly folderId: string;
  readonly name: string;
  readonly officeText: string | null;
  readonly district: string | null;
  readonly years: readonly number[];
  /** True when the folder's listed title carries a `[CLOSED]` marker. */
  readonly closed?: boolean;
  /** True when the folder list row shows zero contributions (`C: $0.00`) in the listed year. */
  readonly zeroContributions?: boolean;
};

/** A folder's name as listed: the candidate's name, then the office it was opened for. */
export function parseUtFolderName(
  listed: string,
): Pick<UtFolder, 'name' | 'officeText' | 'district'> {
  const text = oneSpace(decodeHtml(listed).replace(CLOSED, ''));
  const group = OFFICE_GROUP.exec(text);
  const name = oneSpace(group === null ? text : text.slice(0, group.index)).replace(/\s+,/gu, ',');
  if (group === null) {
    return { name, officeText: null, district: null };
  }
  const label = oneSpace(group[2] ?? '');
  const seat = /^(.*?)\s*-\s*(\d{1,3})$/u.exec(label);
  return seat === null
    ? { name, officeText: label, district: null }
    : { name, officeText: oneSpace(seat[1] ?? ''), district: String(Number(seat[2])) };
}

const CONTRIB_CELL = /\bC:\s*\$([0-9,]+(?:\.\d{2})?)/gu;

function rowHasOnlyZeroContributions(rowHtml: string): boolean {
  const amounts = [...rowHtml.matchAll(CONTRIB_CELL)].map((match) =>
    Number((match[1] ?? '').replace(/,/gu, '')),
  );
  return amounts.length > 0 && amounts.every((value) => value === 0);
}

/** One page of the folder list: its folders, and whether the pager links a page after `page`. */
export function parseUtFolderPage(
  html: string,
  page: number,
): { folders: UtFolder[]; hasNext: boolean } {
  const folders: UtFolder[] = [];
  for (const row of html.split(/<tr[\s>]/iu).slice(1)) {
    const anchor = /href="\/Search\/PublicSearch\/FolderDetails\/(\d+)"[^>]*>([^<]*)<\/a>/iu.exec(
      row,
    );
    if (anchor === null) {
      continue;
    }
    const folderId = anchor[1] ?? '';
    if (!FOLDER_ID.test(folderId)) {
      continue;
    }
    const years = new Set<number>();
    for (const link of row.matchAll(/GenerateReport\/(\d+)\?ReportYear=(\d{4})/gu)) {
      if (link[1] === folderId) {
        years.add(Number(link[2]));
      }
    }
    const listedTitle = anchor[2] ?? '';
    const closed = CLOSED.test(listedTitle);
    const zeroContributions = rowHasOnlyZeroContributions(row);
    folders.push({
      folderId,
      ...parseUtFolderName(listedTitle),
      years: [...years].sort((a, b) => a - b),
      ...(closed ? { closed: true } : {}),
      ...(zeroContributions ? { zeroContributions: true } : {}),
    });
  }
  return { folders, hasNext: html.includes(`setPage(${String(page + 1)})`) };
}

function slug(text: string): string {
  return text
    .toUpperCase()
    .split(/[^A-Z0-9]+/u)
    .filter((part) => part !== '')
    .join('-');
}

/** A filer as the files and folders name it: the candidate, the office and the district. */
export type UtFilerKey = {
  readonly filerId: string;
  readonly officeText: string | null;
  readonly district: string | null;
};

/**
 * The filer of a candidate's name with an office: the office's code and the district's digits,
 * then the family and given names, e.g. `H57:ABBOTT.NELSON`; with no office, `N:ABBOTT.NELSON`.
 * Null when the name is empty.
 */
export function utFilerOf(
  name: string,
  office: { officeText: string; district: string | null } | null,
): UtFilerKey | null {
  const comma = name.indexOf(',');
  const family = slug(comma < 0 ? name : name.slice(0, comma));
  const given = slug(comma < 0 ? '' : name.slice(comma + 1));
  if (family === '') {
    return null;
  }
  const covered = office === null ? null : utOfficeOf(office.officeText);
  const prefix =
    office === null || covered === null ? UT_NAME_ONLY : `${covered.code}${office.district ?? ''}`;
  const filerId = `${prefix}:${family}.${given}`.slice(0, FILER_ID_MAX).replace(/[.:-]+$/u, '');
  return {
    filerId,
    officeText: covered === null || office === null ? null : oneSpace(office.officeText),
    district: covered === null || office === null ? null : office.district,
  };
}

/** The candidates' folders by name key. */
export type UtFolderIndex = ReadonlyMap<string, readonly UtFolder[]>;

export function utFolderIndex(folders: readonly UtFolder[]): Map<string, UtFolder[]> {
  const index = new Map<string, UtFolder[]>();
  for (const folder of folders) {
    const key = utNameKey(folder.name);
    if (key === '') continue;
    const list = index.get(key) ?? [];
    list.push(folder);
    index.set(key, list);
  }
  return index;
}

function seatOf(folder: UtFolder): string | null {
  const office = utOfficeOf(folder.officeText);
  return office === null ? null : `${office.code}|${folder.district ?? ''}`;
}

/**
 * The office of a candidate's name in a report year: the folders of that name which offer the
 * year's report data, or when none does, those that offer the latest year any of them offers, or
 * when none offers a year, all of them. Their one covered office and district; null when they give
 * none or two (the filer is then the name alone).
 */
export function utOfficeForName(
  index: UtFolderIndex,
  nameKey: string,
  year: number,
): { officeText: string; district: string | null } | null {
  const all = index.get(nameKey) ?? [];
  if (all.length === 0) {
    return null;
  }
  let chosen = all.filter((folder) => folder.years.includes(year));
  if (chosen.length === 0) {
    const latest = Math.max(...all.map((folder) => folder.years.at(-1) ?? 0));
    chosen = latest === 0 ? [...all] : all.filter((folder) => folder.years.at(-1) === latest);
  }
  // When a candidate transitioned offices and closed an older folder (leaving only $0.00
  // contribution rows or a [CLOSED] marker in the overlap year), prefer active folders that took
  // contributions over closed/zero-contribution ones; genuinely active two-office overlaps stay null.
  if (new Set(chosen.map(seatOf)).size > 1) {
    const withContributions = chosen.filter((folder) => folder.zeroContributions !== true);
    if (withContributions.length > 0 && withContributions.length < chosen.length) {
      chosen = withContributions;
    }
  }
  if (new Set(chosen.map(seatOf)).size > 1) {
    const open = chosen.filter((folder) => folder.closed !== true);
    if (open.length > 0 && open.length < chosen.length) {
      chosen = open;
    }
  }
  const seats = new Set(chosen.map(seatOf));
  const [first] = chosen;
  if (seats.size !== 1 || seats.has(null) || first === undefined || first.officeText === null) {
    return null;
  }
  return { officeText: first.officeText, district: first.district };
}

/** A file's column positions; the first named column the header lacks, or null. */
export type Columns = { readonly at: (column: string) => number; readonly missing: string | null };

export function columnsOf(header: readonly string[], named: readonly string[]): Columns {
  const positions = new Map<string, number>();
  header.forEach((column, i) => {
    const name = column.trim();
    if (!positions.has(name)) {
      positions.set(name, i);
    }
  });
  return {
    at: (column) => positions.get(column) ?? -1,
    missing: named.find((column) => !positions.has(column)) ?? null,
  };
}

function cell(record: readonly string[], index: number): string {
  return index < 0 ? '' : (record[index] ?? '').trim();
}

// ---------------------------------------------------------------------------------------------
// Reading a file

/** Counts of the lines the reader could not take. */
export type CsvCounts = { malformed: number; csvErrors: number };

/**
 * The records of one file: `onHeader` sees the header first and returns the column it lacks, or
 * null; a lacking column ends the read with that column. A record whose field count is not the
 * header's is counted and skipped, as is one the parser cannot read. A file with no header at all
 * lacks the first column.
 */
export async function readUtCsv(
  body: Readable,
  counts: CsvCounts,
  onHeader: (header: readonly string[]) => string | null,
  onRecord: (record: readonly string[]) => void,
): Promise<string | null> {
  const parser = parse({
    bom: true,
    skip_empty_lines: true,
    relax_quotes: true,
    relax_column_count: true,
    skip_records_with_error: true,
    on_skip: () => {
      counts.csvErrors += 1;
      return undefined;
    },
  });
  const records = pipeline(body, parser, () => undefined);
  let width = -1;
  for await (const record of records as AsyncIterable<string[]>) {
    if (width < 0) {
      width = record.length;
      const missing = onHeader(record.map((column) => column.trim()));
      if (missing !== null) {
        body.destroy();
        return missing;
      }
      continue;
    }
    if (record.length !== width) {
      counts.malformed += 1;
      continue;
    }
    onRecord(record);
  }
  return width < 0 ? UT_CONTRIBUTION_COLUMNS[0] : null;
}

// ---------------------------------------------------------------------------------------------
// One row

/** A contribution as the reading function leaves it: no contributor's text. */
export type UtPart = {
  readonly nameKey: string;
  readonly candidateName: string;
  readonly year: number;
  readonly transactionId: string;
  readonly amends: string | null;
  readonly reportId: string;
  readonly date: string;
  readonly amountCents: number;
};

export type UtRowOutcome =
  | { kind: 'part'; part: UtPart }
  | { kind: 'drop'; reason: string; amends: string | null }
  | { kind: 'skip'; amends: string | null };

/**
 * One row of a report year's file: an expenditure is skipped; a loan, a transaction not yet filed,
 * another type, a return (an amount below zero), a zero amount and a row whose candidate, date or
 * amount is unreadable are dropped by reason. Every other contribution, in-kind included, is a
 * total's part with no name: the contributor's columns are never read. Each outcome carries the
 * transaction the row amends, which is superseded whatever the row itself is.
 */
export function parseUtRow(record: readonly string[], cols: Columns, year: number): UtRowOutcome {
  const filed = cell(record, cols.at('FILED')).toUpperCase() === UT_FLAG;
  const transactionId = cell(record, cols.at('TRAN_ID'));
  const amendsText = cell(record, cols.at('AMENDS'));
  // Only a filed row amending another transaction supersedes its original; unfiled drafts and
  // self-referencing rows never wipe out a filed contribution.
  const amends = filed && amendsText !== '' && amendsText !== transactionId ? amendsText : null;
  const type = cell(record, cols.at('TRAN_TYPE'));
  if (UT_NOT_RECEIPT_TYPES.includes(type)) {
    return { kind: 'skip', amends };
  }
  if (type !== UT_CONTRIBUTION_TYPE) {
    return { kind: 'drop', reason: 'transaction_type_other', amends };
  }
  if (cell(record, cols.at('LOAN')).toUpperCase() === UT_FLAG) {
    return { kind: 'drop', reason: 'loan', amends };
  }
  if (!filed) {
    return { kind: 'drop', reason: 'not_filed', amends: null };
  }
  const candidateName = oneSpace(cell(record, cols.at('PCC')).replace(/"/gu, '')).replace(
    /\s+,/gu,
    ',',
  );
  const nameKey = utNameKey(candidateName);
  const date = parseUtDate(cell(record, cols.at('TRAN_DATE')));
  const amountCents = centsOf(cell(record, cols.at('TRAN_AMT')));
  if (nameKey === '' || date === null || amountCents === null || transactionId === '') {
    return { kind: 'drop', reason: 'row_invalid', amends };
  }
  if (amountCents < 0) {
    return { kind: 'drop', reason: 'refund', amends };
  }
  if (amountCents === 0) {
    return { kind: 'drop', reason: 'zero_amount', amends };
  }
  return {
    kind: 'part',
    part: {
      nameKey,
      candidateName,
      year,
      transactionId,
      amends,
      reportId: `${String(year)} ${oneSpace(cell(record, cols.at('REPORT')))}`,
      date,
      amountCents,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The filers

/** What the files say of one filer: its key, and its candidate names by rows. */
export type FilerSeen = { readonly key: UtFilerKey; readonly names: Map<string, number> };

/**
 * The filers: one per candidate, office and district (or name alone), named by the spelling with
 * most rows (ties: byte order), with no election year (a folder files through every period it
 * stays open). Ascending id.
 */
export function utFilersOf(seen: ReadonlyMap<string, FilerSeen>): StateFiler[] {
  const filers: StateFiler[] = [];
  for (const [filerId, filer] of seen) {
    let chosen: { name: string; rows: number } | null = null;
    for (const [name, rows] of [...filer.names].sort(([a], [b]) => byteOrder(a, b))) {
      if (chosen === null || rows > chosen.rows) chosen = { name, rows };
    }
    if (chosen === null) continue;
    filers.push({
      filerId,
      officeText: filer.key.officeText,
      district: filer.key.district,
      candidateName: chosen.name,
      electionYear: null,
    });
  }
  return filers.sort((a, b) => byteOrder(a.filerId, b.filerId));
}

// ---------------------------------------------------------------------------------------------
// The adapter

export type UtAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
};

type UtLtgovAdapter = StateMoneyAdapter & { report(): AdapterReport };

type Index = {
  readonly filers: StateFiler[];
  readonly cycles: ReadonlyMap<number, StateContributionRow[]>;
};

/** The outcome of one stream: read, or a status the caller may accept. */
type Streamed =
  { readonly kind: 'read' } | { readonly kind: 'error'; readonly status: number | null };

/**
 * One fresh `ut-ltgov` adapter: it reads the folder list, then each report year's file from the
 * floor's first year to the run's year once per run, in one pass each, and keeps per two-year
 * cycle the totals the run's windows ask for.
 */
export function makeUtLtgovAdapter(deps: UtAdapterDeps = {}): UtLtgovAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;
  let today: string | null = null;
  let index: Promise<Index> | null = null;

  const clearance = async (): Promise<SourceEntry> => {
    const entry = (await loadRegister()).find((item) => item.id === UT_DATASET_ID);
    if (entry === undefined) {
      throw new UtSourceNotCleared('not_registered');
    }
    if (entry.forbidden || entry.link_only === true) {
      throw new UtSourceNotCleared('forbidden');
    }
    return entry;
  };

  /** Streams one answer through the fetcher; a refusal or a challenge ends the run's read. */
  const stream = async (
    ctx: RunContext,
    url: string,
    maxBytes: number,
    consume: (body: Readable) => Promise<void>,
  ): Promise<Streamed> => {
    requests += 1;
    const result = await ctx.fetcher.stream(
      { url, class: 'dataset', state: UT_STATE_CODE, maxBytes, transientStream: true },
      async (body) => {
        await consume(body);
        return 'done';
      },
    );
    switch (result.kind) {
      case 'streamed':
        return { kind: 'read' };
      case 'challenge':
        throw new UtSourceRefused(UT_DATASET_ID, 'challenge');
      case 'disallowed':
        throw new UtSourceRefused(UT_DATASET_ID, result.reason);
      case 'not_modified':
        throw new UtFetchFailed('not_modified');
      case 'error':
        return { kind: 'error', status: result.status };
    }
  };

  /** Every page of the folder list, in order. */
  const folderList = async (ctx: RunContext, year: number): Promise<UtFolder[]> => {
    const folders: UtFolder[] = [];
    for (let page = 1; ; page += 1) {
      if (page > UT_LIST_MAX_PAGES) {
        throw new UtFetchFailed('list_too_long');
      }
      let html = '';
      const answer = await stream(
        ctx,
        utFolderListUrl(year, page),
        UT_LIST_MAX_BYTES,
        async (body) => {
          const chunks: Buffer[] = [];
          for await (const chunk of body as AsyncIterable<Buffer>) chunks.push(chunk);
          html = Buffer.concat(chunks).toString('utf8');
        },
      );
      if (answer.kind === 'error') {
        throw new UtFetchFailed('folder_list', answer.status);
      }
      const parsed = parseUtFolderPage(html, page);
      if (parsed.folders.length === 0) {
        throw new UtFieldsChanged(UT_DATASET_ID, 'folder list');
      }
      folders.push(...parsed.folders);
      if (!parsed.hasNext) {
        return folders;
      }
    }
  };

  const indexed = (ctx: RunContext): Promise<Index> => {
    index ??= (async () => {
      await clearance();
      today = ctx.today;
      const lastYear = Number(ctx.today.slice(0, 4));
      const folders = utFolderIndex(await folderList(ctx, lastYear));
      const parts: UtPart[] = [];
      const amended = new Set<string>();
      const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
      for (let year = utFirstFileYear(); year <= lastYear; year += 1) {
        const started = performance.now();
        let rows = 0;
        const read: { missing: string | null } = { missing: null };
        const answer = await stream(ctx, utYearFileUrl(year), UT_FILE_MAX_BYTES, async (body) => {
          let cols: Columns | null = null;
          read.missing = await readUtCsv(
            body,
            counts,
            (header) => {
              cols = columnsOf(header, UT_CONTRIBUTION_COLUMNS);
              return cols.missing;
            },
            (record) => {
              if (cols === null) return;
              rows += 1;
              const outcome = parseUtRow(record, cols, year);
              if (outcome.kind === 'part') {
                if (outcome.part.amends !== null) amended.add(outcome.part.amends);
                parts.push(outcome.part);
                return;
              }
              if (outcome.amends !== null) amended.add(outcome.amends);
              if (outcome.kind === 'drop') bump(dropped, outcome.reason);
            },
          );
        });
        if (answer.kind === 'error') {
          // The run's own year may have no file yet early in January: its rows are not yet filed.
          if (year === lastYear && answer.status === 404) {
            ctx.log.info('ut_ltgov.year_not_offered', { datasetId: UT_DATASET_ID, year });
            continue;
          }
          throw new UtFetchFailed('year_file', answer.status);
        }
        if (read.missing !== null) {
          throw new UtFieldsChanged(UT_DATASET_ID, read.missing);
        }
        rowsRead += rows;
        ctx.log.info('ut_ltgov.pass', {
          dataset: UT_DATASET_ID,
          year,
          rows_read: rows,
          seconds: Math.round((performance.now() - started) / 1000),
        });
      }
      bump(dropped, 'malformed_line', counts.malformed);
      bump(dropped, 'csv_error', counts.csvErrors);
      const seen = new Map<string, FilerSeen>();
      const sums = new Map<number, IndividualSums>();
      // Keep each transaction's latest filing by transaction ID, then drop any superseded original.
      const latestByTransaction = new Map<string, UtPart>();
      for (const part of parts) {
        if (latestByTransaction.has(part.transactionId)) {
          duplicatesRemoved += 1;
        }
        latestByTransaction.delete(part.transactionId);
        latestByTransaction.set(part.transactionId, part);
      }
      let nameOnly = 0;
      for (const part of latestByTransaction.values()) {
        if (amended.has(part.transactionId)) {
          duplicatesRemoved += 1;
          continue;
        }
        const office = utOfficeForName(folders, part.nameKey, part.year);
        const filer = utFilerOf(part.candidateName, office);
        if (filer === null) {
          bump(dropped, 'row_invalid');
          continue;
        }
        if (filer.officeText === null) nameOnly += 1;
        const filerSeen = seen.get(filer.filerId) ?? {
          key: filer,
          names: new Map<string, number>(),
        };
        filerSeen.names.set(part.candidateName, (filerSeen.names.get(part.candidateName) ?? 0) + 1);
        seen.set(filer.filerId, filerSeen);
        const cycle = cycleOfDate(part.date);
        let sum = sums.get(cycle);
        if (sum === undefined) {
          sum = new IndividualSums(tally, byteOrder);
          sums.set(cycle, sum);
        }
        sum.add({
          filerId: filer.filerId,
          contributorClass: UT_UNCLASSIFIED,
          reportId: part.reportId,
          date: part.date,
          amountCents: part.amountCents,
          category: NO_CATEGORY,
          classified: false,
          contributor: null,
          counted: false,
        });
      }
      // Per cycle and filer, the totals hold the latest dated report's id; the window filter is by date.
      const cycles = new Map<number, StateContributionRow[]>();
      for (const [cycle, sum] of sums) {
        cycles.set(cycle, sum.rows());
      }
      const filers = utFilersOf(seen);
      ctx.log.info('ut_ltgov.filers', {
        filers: filers.length,
        name_only_rows: nameOnly,
        superseded: duplicatesRemoved,
      });
      return { filers, cycles };
    })();
    return index;
  };

  const adapter: UtLtgovAdapter = {
    id: 'ut-ltgov',
    state: 'UT',

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new UtLtgovError('window_rule_unsupported');
      }
      const { cycles } = await indexed(ctx);
      const wanted = new Set(window.filerIds);
      const rows = cycles.get(window.cycle) ?? [];
      yield* rows.filter(
        (row) => wanted.has(row.filerId) && row.date >= window.from && row.date <= window.to,
      );
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        datasets[UT_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: UT_SEARCH_PAGE,
        };
      }
      return {
        datasets,
        rowsRead,
        requests,
        duplicatesRemoved,
        rowsDropped: Object.entries(dropped)
          .filter(([, count]) => count > 0)
          .sort(([a], [b]) => byteOrder(a, b))
          .map(([reason, count]) => ({ reason, count })),
        categoryCents: tally.snapshot(),
      };
    },
  };
  return adapter;
}

export const utLtgovEntry: StateAdapterEntry = {
  id: 'ut-ltgov',
  state: 'UT',
  profile: utLtgovProfile,
  // The file files no contributor text, so the run's classifier pass has nothing to read.
  create: () => makeUtLtgovAdapter(),
};
