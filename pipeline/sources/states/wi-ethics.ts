// Wisconsin Ethics Commission (PIPE-money-state): the `wi-ethics` state funding adapter. Sunshine's
// Browse Data pages offer their results as comma-separated files with a plain GET of the page's own
// filters: the registrants of one type (`committees`) and the transactions of one type, registrant
// type and date range (`transactions`). The adapter reads the state candidates' registrations once
// per run, then the state candidates' contributions month by month from the year before the first
// two-year cycle covered to the run's day, each through the fetcher's `stream()` under the crawl
// policy's host lock and pace, and reads each in memory: the bytes are never written to the bucket
// or the disk. A download holds at most WI_EXPORT_ROW_CAP rows: a range that reaches the cap is
// split in two and read again, and a single day that reaches it fails the run.
//
// A registration names the candidate and the ballot events the committee registered for, each
// with its office and district; the filer's office is that of its latest event. Only candidates
// for the legislature and the statewide offices are filers. A transaction names the registrant, the
// contributor's name, entity type (the class as filed), ZIP code and occupation, the transaction's
// category (money, in kind, through a conduit, a loan, a refund, a transfer from a local office
// committee), the date and amount, and the reports it was filed on. Loans, refunds, transfers and
// other income are dropped by reason. An organisation's row keeps its name as filed; an
// individual's name and ZIP code are hashed inside the reading function to count contributors, the
// occupation goes to the contributor classifier there when the register records the column, and
// all of them are dropped (12b invariant 6; D-946). The download holds each report as last filed
// (`none`). It carries no report summary, so every person cycle reads `no_second_source` (D-944),
// and no row carries a per-report link (D-583). Only the columns named below are read (INV-75,
// INV-86).
import { pipeline } from 'node:stream';
import type { Readable } from 'node:stream';
import { parse } from 'csv-parse';
import { IsoDateSchema, looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import type { CategoryResult, ContributorHash } from '../../money/categories/classify.ts';
import { cycleOfDate, cycleOfYear } from '../../money/period.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
  countColumnReadable,
  organisationProposal,
  textColumnReadable,
  unclassifiedStateClassifier,
} from '../../money/state/rows-individuals.ts';
import { STATE_MONEY_FIRST_YEAR } from '../../money/state/scope.ts';
import type {
  AdapterReport,
  Chamber,
  ContributorCategory,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateFiler,
  StateMoneyAdapter,
} from '../../money/state/types.ts';

export const WI_DATASET_ID = 'wi-ethics-cf';
export const SOURCE_IDS = ['wi-ethics-cf'] as const;
const WI_STATE = 'WI';

/** The register's entry URL: the transactions page whose results the downloads give. */
export const WI_TRANSACTIONS_PAGE = 'https://campaignfinance.wi.gov/browse-data/transactions';
const WI_DOWNLOADS = 'https://campaignfinance.wi.gov/api/data-download';
/** The registrant type id of a state candidate, as the page's filter sends it. */
export const WI_STATE_CANDIDATE_TYPE_ID = 1;
/** The transaction type id of a contribution, as the page's filter sends it. */
export const WI_CONTRIBUTION_TYPE_ID = 1;
/** The most rows one download holds (a full 2022 download held exactly this many). */
export const WI_EXPORT_ROW_CAP = 100_000;
/** The first calendar year read: the year before the first two-year cycle covered. */
export const WI_FIRST_YEAR = cycleOfYear(STATE_MONEY_FIRST_YEAR) - 1;
export const WI_MAX_BYTES = 500_000_000;
export const WI_COMMITTEES_MAX_BYTES = 100_000_000;

/** The state candidates' registrations, as the registrants page's download gives them. */
export const WI_COMMITTEES_URL = `${WI_DOWNLOADS}/committees?queryParams=${encodeURIComponent(
  JSON.stringify({ committeeTypeId: [WI_STATE_CANDIDATE_TYPE_ID] }),
)}`;

/** The state candidates' contributions dated `from` to `to`, as the transactions page's download gives them. */
export function wiTransactionsUrl(from: string, to: string): string {
  return `${WI_DOWNLOADS}/transactions?queryParams=${encodeURIComponent(
    JSON.stringify({
      dateFrom: from,
      dateTo: to,
      committeeTypeId: [WI_STATE_CANDIDATE_TYPE_ID],
      transactionType: [WI_CONTRIBUTION_TYPE_ID],
    }),
  )}`;
}

/** Every column read from a registration. */
export const WI_COMMITTEE_COLUMNS = [
  'Registrant ID',
  'Candidate Name',
  'Registrant Type',
  'Ballot events',
] as const;

/** Every column read from a transaction; the contributor's name only as the class allows. */
export const WI_CONTRIBUTION_COLUMNS = [
  'Date',
  'Amount',
  'Contributor Name (-> Related Payer Name if applicable)',
  'Contributor Entity Type',
  'Transaction Type',
  'Transaction Category',
  'Registrant ID',
  'Reports',
] as const;
const CONTRIBUTOR_NAME = 'Contributor Name (-> Related Payer Name if applicable)';
/** An individual's occupation, passed to the classifier and dropped. */
export const WI_TEXT_COLUMNS = { occupation: 'Contributor Occupation' } as const;
/** An individual's ZIP code, hashed with the name to count contributors and dropped. */
export const WI_COUNT_COLUMNS = { zip: 'Contributor Zip' } as const;

/** The transaction type of a contribution; every other type is dropped. */
export const WI_CONTRIBUTION_TYPE = 'Contribution';
/** The categories that are contributions (money, in kind and through a conduit, D-1057). */
export const WI_CONTRIBUTION_CATEGORIES: ReadonlySet<string> = new Set([
  'Monetary',
  'In-Kind',
  'Conduit Contribution',
]);
/** The categories that are not contributions, by the reason each is dropped. */
export const WI_NOT_CONTRIBUTION: Readonly<Record<string, string>> = {
  'Personal Loan': 'loan',
  'Loan Forgiven': 'loan',
  'Expense Refund': 'refund',
  'Returned Contribution': 'refund',
  'Local Office': 'transfer',
  'Other Income': 'other_income',
  'Incurred Obligation Forgiven': 'obligation_forgiven',
};
/** The class code a row with no filed class is given: its dollars count in the total only. */
export const WI_UNCLASSIFIED = 'UNCLASSIFIED';

/** The contributor classes the download records, by the filed text only (INV-76). */
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  Individual: 'individual',
  // Another registrant: a committee, a PAC or a party, as filed with no finer class.
  Registrant: 'organisation',
  Business: 'organisation',
  Unregistered: 'organisation',
  'Depository/Bank': 'organisation',
  Anonymous: 'unclassified',
  Unitemized: 'unclassified',
  // An entity type the browse pages do not describe: counted in the total only, never named.
  'Staff Exclusive Entity': 'unclassified',
  [WI_UNCLASSIFIED]: 'unclassified',
};

/** The office texts of the legislature's chambers, as the ballot events name them. */
const CHAMBERS: Readonly<Record<string, Chamber>> = {
  'State Assembly': 'house',
  'State Senate': 'senate',
};

/** The statewide office texts, as the ballot events name them, by office type. */
const STATEWIDE_OFFICES: Readonly<Record<string, string>> = {
  Governor: 'governor',
  'Lieutenant Governor': 'statewide-executive-other',
  'Attorney General': 'attorney-general',
  'Secretary of State': 'secretary-of-state',
  'State Treasurer': 'state-treasurer',
  'Superintendent of Public Instruction': 'state-education-board',
  'Supreme Court': 'state-appellate-judge',
  'Court of Appeals': 'state-appellate-judge',
};

const SOURCE_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u;
const ZIP = /^(\d{5})(?:-?\d{4})?$/u;
const EVENT = /\(Date: (\d{2}\/\d{2}\/\d{4}), Type: [^)]*\) - (.+)$/u;
const DISTRICT = /District No\. 0*(\d{1,3})$/u;
const REPORT_ID = /\(ID: (\d+)\)\s*$/u;

// ---------------------------------------------------------------------------------------------
// Errors

/** A column the adapter reads is missing from a download's header. */
export class WiFieldsChanged extends Error {
  override readonly name = 'WiFieldsChanged';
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
export class WiSourceRefused extends Error {
  override readonly name = 'WiSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The register does not clear the source; nothing is requested. */
export class WiSourceNotCleared extends Error {
  override readonly name = 'WiSourceNotCleared';
  readonly reason: 'not_registered' | 'forbidden';

  constructor(reason: WiSourceNotCleared['reason']) {
    super(`source_not_cleared: ${WI_DATASET_ID} ${reason}`);
    this.reason = reason;
  }
}

/** A download did not finish, or a single day's download reached the row cap. */
export class WiExportFailed extends Error {
  override readonly name = 'WiExportFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`export_failed: ${reason}`);
    this.reason = reason;
  }
}

/** The adapter was asked for something it does not do. */
export class WiEthicsError extends Error {
  override readonly name = 'WiEthicsError';
  readonly reason: 'window_rule_unsupported';

  constructor(reason: WiEthicsError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

export const wiEthicsProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'chamber_full_name', 'full_name'],
  chamberOf: (officeText) =>
    officeText !== null && Object.hasOwn(CHAMBERS, officeText)
      ? (CHAMBERS[officeText] ?? null)
      : null,
  termYears: null,
  statewideOfficeOf: (officeText) =>
    officeText !== null && Object.hasOwn(STATEWIDE_OFFICES, officeText)
      ? (STATEWIDE_OFFICES[officeText] ?? null)
      : null,
  duplicateRule: 'none',
  reportUrl: () => null,
  nameFormat: 'first_last',
  stateNameTokens: ['WISCONSIN', 'WI', 'WIS'],
  datasets: [WI_DATASET_ID],
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

/**
 * Trims, reads a leading minus or enclosing parentheses as a negative sign, and removes one `$`
 * and every comma between two digits; `parseCents` reads the rest.
 */
export function cleanAmount(text: string): string {
  let rest = text.trim();
  let negative = false;
  if (rest.startsWith('(') && rest.endsWith(')')) {
    negative = true;
    rest = rest.slice(1, -1).trim();
  }
  if (rest.startsWith('-')) {
    negative = !negative;
    rest = rest.slice(1).trim();
  }
  if (rest.startsWith('$')) {
    rest = rest.slice(1);
  }
  rest = rest.replace(/(?<=\d),(?=\d)/gu, '');
  return negative ? `-${rest}` : rest;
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

/** The download's `MM/DD/YYYY`; null for an empty field or a date that is not real. */
export function parseWiDate(text: string): string | null {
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

/** The first five digits of a filed ZIP code; null when the field holds none. */
export function zipOf(text: string | null): string | null {
  if (text === null) {
    return null;
  }
  return ZIP.exec(text.trim())?.[1] ?? null;
}

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** A ballot event: its date, its office text and its district's digits (null when it names none). */
export type WiBallotEvent = {
  readonly date: string;
  readonly office: string;
  readonly district: string | null;
};

/**
 * The ballot events of a registration, one per line:
 * `<event> (Date: MM/DD/YYYY, Type: <type>) - <office> / <office, District No. NN> / ...`. A line
 * of any other form is left out.
 */
export function parseBallotEvents(text: string): WiBallotEvent[] {
  const events: WiBallotEvent[] = [];
  for (const line of text.split(/\r?\n/u)) {
    const match = EVENT.exec(line.trim());
    if (match === null) {
      continue;
    }
    const date = parseWiDate(match[1] ?? '');
    const parts = (match[2] ?? '').split(' / ').map(oneSpace);
    const office = parts[0] ?? '';
    if (date === null || office === '') {
      continue;
    }
    const district = DISTRICT.exec(parts.at(-1) ?? '')?.[1] ?? null;
    events.push({ date, office, district });
  }
  return events;
}

/** The latest event of a registration (on a tie, the last listed); null when it lists none. */
export function latestEvent(events: readonly WiBallotEvent[]): WiBallotEvent | null {
  let latest: WiBallotEvent | null = null;
  for (const event of events) {
    if (latest === null || event.date >= latest.date) {
      latest = event;
    }
  }
  return latest;
}

/** The report a row was filed on, as its first listed report reads; the id alone when it has one. */
export function wiReportId(reports: string): string {
  const first = oneSpace(reports.split(/\r?\n/u)[0] ?? '');
  const id = REPORT_ID.exec(first)?.[1];
  return id === undefined ? first : `${first.replace(REPORT_ID, '').trim()} ${id}`;
}

/** A download's column positions; the first named column the header lacks, or null. */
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

function optional(record: readonly string[], index: number): string | null {
  const value = cell(record, index);
  return value === '' ? null : value;
}

/** The date `days` after `iso`. */
function addDays(iso: string, days: number): string {
  const day = new Date(`${iso}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round(
    (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000,
  );
}

/** The calendar months of one two-year cycle (`cycle - 1` and `cycle`), capped at `today`. */
export function wiCycleMonthRanges(cycle: number, today: string): { from: string; to: string }[] {
  const ranges: { from: string; to: string }[] = [];
  for (let year = cycle - 1; year <= cycle; year += 1) {
    for (let month = 1; month <= 12; month += 1) {
      const from = `${String(year)}-${String(month).padStart(2, '0')}-01`;
      if (from > today) {
        return ranges;
      }
      const next =
        month === 12
          ? `${String(year + 1)}-01-01`
          : `${String(year)}-${String(month + 1).padStart(2, '0')}-01`;
      const end = addDays(next, -1);
      ranges.push({ from, to: end < today ? end : today });
    }
  }
  return ranges;
}

/** True once a two-year cycle is past its following-year first-quarter filing window. */
export function wiCycleClosed(cycle: number, today: string): boolean {
  return today >= `${String(cycle + 1)}-04-01`;
}

/** The calendar months from WI_FIRST_YEAR to `today`, the last ending on `today`. */
export function wiMonthRanges(today: string): { from: string; to: string }[] {
  const ranges: { from: string; to: string }[] = [];
  const lastYear = Number(today.slice(0, 4));
  for (let year = WI_FIRST_YEAR; year <= lastYear; year += 1) {
    for (let month = 1; month <= 12; month += 1) {
      const from = `${String(year)}-${String(month).padStart(2, '0')}-01`;
      if (from > today) {
        return ranges;
      }
      const next =
        month === 12
          ? `${String(year + 1)}-01-01`
          : `${String(year)}-${String(month + 1).padStart(2, '0')}-01`;
      const end = addDays(next, -1);
      ranges.push({ from, to: end < today ? end : today });
    }
  }
  return ranges;
}

// ---------------------------------------------------------------------------------------------
// Reading a download

/** Counts of the lines the reader could not take. */
export type CsvCounts = { malformed: number; csvErrors: number };

/**
 * The records of one download: `onHeader` sees the header first and returns the column it lacks,
 * or null; a lacking column ends the read with that column. A record whose field count is not the
 * header's is counted and skipped, as is one the parser cannot read. Returns the column lacking
 * and the number of records read.
 */
export async function readWiCsv(
  body: Readable,
  counts: CsvCounts,
  onHeader: (header: readonly string[]) => string | null,
  onRecord: (record: readonly string[]) => void,
): Promise<{ missing: string | null; records: number }> {
  const startErrors = counts.csvErrors;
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
  let read = 0;
  for await (const record of records as AsyncIterable<string[]>) {
    if (width < 0) {
      width = record.length;
      const missing = onHeader(record.map((column) => column.trim()));
      if (missing !== null) {
        body.destroy();
        return { missing, records: 0 };
      }
      continue;
    }
    read += 1;
    if (record.length !== width) {
      counts.malformed += 1;
      continue;
    }
    onRecord(record);
  }
  const skipped = counts.csvErrors - startErrors;
  return { missing: width < 0 ? 'header' : null, records: width < 0 ? 0 : read + skipped };
}

// ---------------------------------------------------------------------------------------------
// The filers

/** A covered registration: its candidate and the office and district of its latest event. */
export type WiRegistration = {
  readonly filerId: string;
  readonly candidateName: string;
  readonly officeText: string;
  readonly district: string | null;
};

/**
 * A registration row as a filer: a state candidate whose latest ballot event is for a chamber of
 * the legislature or a statewide office; null for every other registration.
 */
export function wiRegistrationOf(record: readonly string[], cols: Columns): WiRegistration | null {
  const filerId = cell(record, cols.at('Registrant ID'));
  const candidateName = oneSpace(cell(record, cols.at('Candidate Name')));
  if (!/^[0-9]{1,12}$/u.test(filerId) || candidateName === '') {
    return null;
  }
  if (!cell(record, cols.at('Registrant Type')).startsWith('State Candidate')) {
    return null;
  }
  const event = latestEvent(parseBallotEvents(cell(record, cols.at('Ballot events'))));
  if (event === null) {
    return null;
  }
  const chamber = wiEthicsProfile.chamberOf(event.office);
  const statewide = wiEthicsProfile.statewideOfficeOf?.(event.office) ?? null;
  if (chamber === null && statewide === null) {
    return null;
  }
  return {
    filerId,
    candidateName,
    officeText: event.office,
    district: chamber === null ? null : event.district,
  };
}

// ---------------------------------------------------------------------------------------------
// One row

/** What the row parser classifies with: the run's classifier and the optional columns it may read. */
export type WiReader = {
  readonly classifier: StateClassifier;
  readonly count: boolean;
  readonly text: boolean;
};

/** One contribution as the reading function leaves it: no individual's text. */
export type WiPart = {
  readonly filerId: string;
  readonly reportId: string;
  readonly date: string;
  readonly amountCents: number;
  readonly contributorClass: string;
} & (
  | {
      readonly kind: 'named';
      readonly organisationName: string | null;
      readonly industryKey: string | null;
    }
  | {
      readonly kind: 'individual';
      readonly category: CategoryResult;
      readonly classified: boolean;
      readonly contributor: ContributorHash | null;
      readonly counted: boolean;
    }
);

export type WiRowOutcome =
  { kind: 'part'; part: WiPart } | { kind: 'drop'; reason: string } | { kind: 'skip' };

/**
 * One row: a row of a registrant that is not a covered filer is skipped. A transaction that is not
 * a contribution, or whose category is a loan, a refund, a transfer or other income, is dropped by
 * its reason, as is a row whose date or amount is unreadable. A non-individual's row is named with
 * the classifier's proposal, unless its filed name reads as an address, a phone number or an
 * email, when it is kept unnamed and unclassified. An individual's row is a total's part with no
 * name: its name and ZIP code are hashed here and its occupation classified here, then dropped. An
 * unclassified row (anonymous, or with no class) is a total's part with no category.
 */
export function parseWiRow(
  record: readonly string[],
  cols: Columns,
  reader: WiReader,
  filers: ReadonlySet<string>,
): WiRowOutcome {
  const filerId = cell(record, cols.at('Registrant ID'));
  if (!filers.has(filerId)) {
    return { kind: 'skip' };
  }
  if (cell(record, cols.at('Transaction Type')) !== WI_CONTRIBUTION_TYPE) {
    return { kind: 'drop', reason: 'transaction_type_other' };
  }
  const category = cell(record, cols.at('Transaction Category'));
  if (!WI_CONTRIBUTION_CATEGORIES.has(category)) {
    return {
      kind: 'drop',
      reason: Object.hasOwn(WI_NOT_CONTRIBUTION, category)
        ? (WI_NOT_CONTRIBUTION[category] ?? 'category_other')
        : 'category_other',
    };
  }
  const date = parseWiDate(cell(record, cols.at('Date')));
  const amountCents = centsOf(cell(record, cols.at('Amount')));
  if (date === null || amountCents === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  const reportId = wiReportId(cell(record, cols.at('Reports')));
  const filedClass = cell(record, cols.at('Contributor Entity Type'));
  const contributorClass = filedClass === '' ? WI_UNCLASSIFIED : filedClass;
  const filed = Object.hasOwn(wiEthicsProfile.classes, contributorClass)
    ? wiEthicsProfile.classes[contributorClass]
    : undefined;
  const base = { filerId, reportId, date, amountCents, contributorClass };
  if (filed === 'unclassified') {
    return {
      kind: 'part',
      part: {
        ...base,
        kind: 'individual',
        category: NO_CATEGORY,
        classified: false,
        contributor: null,
        counted: false,
      },
    };
  }
  if (filed === 'individual' || filed === 'self') {
    const name = optional(record, cols.at(CONTRIBUTOR_NAME));
    const contributor =
      reader.count && name !== null
        ? reader.classifier.hash(
            oneSpace(name),
            zipOf(optional(record, cols.at(WI_COUNT_COLUMNS.zip))),
          )
        : null;
    if (filed === 'self') {
      return {
        kind: 'part',
        part: {
          ...base,
          kind: 'individual',
          category: NO_CATEGORY,
          classified: false,
          contributor,
          counted: reader.count,
        },
      };
    }
    const classified = reader.classifier.classify(
      {
        kind: 'individual',
        employer: null,
        occupation: reader.text ? optional(record, cols.at(WI_TEXT_COLUMNS.occupation)) : null,
      },
      contributor,
      amountCents,
    );
    return {
      kind: 'part',
      part: {
        ...base,
        kind: 'individual',
        category: classified,
        classified: true,
        contributor,
        counted: reader.count,
      },
    };
  }
  if (filed === undefined) {
    // A class the profile does not hold fails the run; its row leaves with no name or category.
    return {
      kind: 'part',
      part: { ...base, kind: 'named', organisationName: null, industryKey: null },
    };
  }
  const filedName = optional(record, cols.at(CONTRIBUTOR_NAME));
  const organisationName =
    filedName === null || !wiOrganisationNamed(filedName) ? null : oneSpace(filedName);
  return {
    kind: 'part',
    part: {
      ...base,
      kind: 'named',
      organisationName,
      industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
    },
  };
}

/**
 * Whether a non-individual's filed name may be named and classified: never a related-payer pair
 * containing ` -> `, an address, a phone number or an email, nor a name with a person's
 * `LAST, FIRST` shape and no organisation word.
 */
export function wiOrganisationNamed(filedName: string): boolean {
  const collapsed = oneSpace(filedName);
  return (
    collapsed !== '' &&
    !collapsed.includes(' -> ') &&
    !looksPersonal(collapsed) &&
    !looksLikePersonName(collapsed)
  );
}

// ---------------------------------------------------------------------------------------------
// The adapter

export type WiAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
  /** Override for the download row cap in tests; defaults to WI_EXPORT_ROW_CAP. */
  readonly rowCap?: number;
};

const WI_CYCLE_CACHE_EDITION = 'cycle-cache-v1';

const WiCachedRowSchema = z.strictObject({
  filerId: z.string(),
  reportId: z.string(),
  date: z.string(),
  amountCents: z.int(),
  contributorClass: z.string(),
  organisationName: z.string().nullable(),
  industryKey: z.string().nullable(),
  contributorsCapped: z.int().nullable(),
});

const WiCycleCacheSchema = z.strictObject({
  version: z.literal(1),
  cycle: z.int(),
  recordedFields: z.array(z.string()).nullable(),
  named: z.array(WiCachedRowSchema),
  individuals: z.array(WiCachedRowSchema),
  seenFilerIds: z.array(z.string()),
  rowsRead: z.int().min(0),
  dropped: z.record(z.string(), z.int().min(0)),
  categoryCents: z.strictObject({
    rule: z.int(),
    model: z.int(),
    none: z.int(),
  }),
});

function wiCycleCacheKey(cycle: number): string {
  return bucketKeys.dataset(WI_DATASET_ID, WI_CYCLE_CACHE_EDITION, `cycle-${String(cycle)}.json`);
}

function sameRecordedFields(a: readonly string[] | null, b: readonly string[] | null): boolean {
  if (a === null || b === null) return a === b;
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

function addCachedTally(
  tally: CategoryCentsTally,
  cents: { readonly rule: number; readonly model: number; readonly none: number },
): void {
  if (cents.rule !== 0) tally.add({ code: null, method: 'rule' }, cents.rule);
  if (cents.model !== 0) tally.add({ code: null, method: 'model' }, cents.model);
  if (cents.none !== 0) tally.add(NO_CATEGORY, cents.none);
}

type WiEthicsAdapter = StateMoneyAdapter & { report(): AdapterReport };

/** Per two-year cycle, the rows a window yields: organisations' as filed, individuals' as totals. */
type CycleRows = {
  readonly named: StateContributionRow[];
  readonly individuals: StateContributionRow[];
};

type Index = {
  readonly filers: StateFiler[];
  readonly cycles: ReadonlyMap<number, CycleRows>;
};

/**
 * One fresh `wi-ethics` adapter: it reads the registrations and then each month's contributions
 * once per run, keeps the parts of covered filers, and holds per two-year cycle the rows the run's
 * windows ask for.
 */
export function makeWiEthicsAdapter(deps: WiAdapterDeps = {}): WiEthicsAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const rowCap = deps.rowCap ?? WI_EXPORT_ROW_CAP;
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let today: string | null = null;
  let index: Promise<Index> | null = null;

  /** The register's entry: a missing, forbidden or link-only entry requests nothing. */
  const clearance = async (): Promise<SourceEntry> => {
    const entry = (await loadRegister()).find((item) => item.id === WI_DATASET_ID);
    if (entry === undefined) {
      throw new WiSourceNotCleared('not_registered');
    }
    if (entry.forbidden || entry.link_only === true) {
      throw new WiSourceNotCleared('forbidden');
    }
    return entry;
  };

  /** Streams one download through the fetcher; any answer but a stream ends the run's read. */
  const stream = async (
    ctx: RunContext,
    url: string,
    maxBytes: number,
    consume: (body: Readable) => Promise<void>,
  ): Promise<void> => {
    requests += 1;
    const result = await ctx.fetcher.stream(
      { url, class: 'dataset', state: WI_STATE, maxBytes },
      async (body) => {
        await consume(body);
        return 'done';
      },
    );
    switch (result.kind) {
      case 'streamed':
        return;
      case 'challenge':
        throw new WiSourceRefused(WI_DATASET_ID, 'challenge');
      case 'disallowed':
        throw new WiSourceRefused(WI_DATASET_ID, result.reason);
      case 'not_modified':
        throw new WiExportFailed('not_modified');
      case 'error':
        throw new WiExportFailed(result.reason);
    }
  };

  /** The covered registrations, by id. */
  const registrations = async (ctx: RunContext): Promise<Map<string, WiRegistration>> => {
    const found = new Map<string, WiRegistration>();
    const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
    const read = { missing: null as string | null, records: 0 };
    await stream(ctx, WI_COMMITTEES_URL, WI_COMMITTEES_MAX_BYTES, async (body) => {
      let cols: Columns | null = null;
      Object.assign(
        read,
        await readWiCsv(
          body,
          counts,
          (header) => {
            cols = columnsOf(header, WI_COMMITTEE_COLUMNS);
            return cols.missing;
          },
          (record) => {
            if (cols === null) return;
            const registration = wiRegistrationOf(record, cols);
            if (registration !== null) found.set(registration.filerId, registration);
          },
        ),
      );
    });
    if (read.missing !== null) {
      throw new WiFieldsChanged(WI_DATASET_ID, read.missing);
    }
    if (read.records >= rowCap) {
      throw new WiExportFailed('row_cap_reached');
    }
    bump(dropped, 'committee_malformed_line', counts.malformed + counts.csvErrors);
    return found;
  };

  /** Streams every month of a cycle, splitting ranges that hit the download row cap. */
  const readCycle = async (
    ctx: RunContext,
    cycle: number,
    recorded: readonly string[] | null,
    ids: ReadonlySet<string>,
  ): Promise<{
    parts: WiPart[];
    rowsRead: number;
    dropped: Record<string, number>;
  }> => {
    const parts: WiPart[] = [];
    const localDroppedAll: Record<string, number> = {};
    const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
    let cycleRowsRead = 0;
    const ranges = wiCycleMonthRanges(cycle, ctx.today);
    while (ranges.length > 0) {
      const range = ranges.shift();
      if (range === undefined) break;
      const local: WiPart[] = [];
      const localDropped: Record<string, number> = {};
      const localCounts: CsvCounts = { malformed: 0, csvErrors: 0 };
      const read = { missing: null as string | null, records: 0 };
      let rows = 0;
      await stream(ctx, wiTransactionsUrl(range.from, range.to), WI_MAX_BYTES, async (body) => {
        let cols: Columns | null = null;
        let reader: WiReader | null = null;
        Object.assign(
          read,
          await readWiCsv(
            body,
            localCounts,
            (header) => {
              cols = columnsOf(header, WI_CONTRIBUTION_COLUMNS);
              const present = new Set(header);
              reader = {
                classifier,
                count:
                  countColumnReadable(CONTRIBUTOR_NAME, present, recorded) &&
                  countColumnReadable(WI_COUNT_COLUMNS.zip, present, recorded),
                text: textColumnReadable(WI_TEXT_COLUMNS.occupation, present, recorded),
              };
              return cols.missing;
            },
            (record) => {
              if (cols === null || reader === null) return;
              const outcome = parseWiRow(record, cols, reader, ids);
              if (outcome.kind === 'skip') return;
              rows += 1;
              if (outcome.kind === 'drop') {
                bump(localDropped, outcome.reason);
                return;
              }
              local.push(outcome.part);
            },
          ),
        );
      });
      if (read.missing !== null) {
        throw new WiFieldsChanged(WI_DATASET_ID, read.missing);
      }
      if (read.records >= rowCap) {
        // The download stopped at its cap: read the range again in two halves.
        const span = daysBetween(range.from, range.to);
        if (span < 1) {
          throw new WiExportFailed('row_cap_reached');
        }
        const middle = addDays(range.from, Math.floor(span / 2));
        ranges.unshift(
          { from: range.from, to: middle },
          { from: addDays(middle, 1), to: range.to },
        );
        ctx.log.info('wi_ethics.range_split', { from: range.from, to: range.to });
        continue;
      }
      parts.push(...local);
      cycleRowsRead += rows;
      for (const [reason, count] of Object.entries(localDropped)) {
        bump(localDroppedAll, reason, count);
      }
      counts.malformed += localCounts.malformed;
      counts.csvErrors += localCounts.csvErrors;
    }
    bump(localDroppedAll, 'malformed_line', counts.malformed);
    bump(localDroppedAll, 'csv_error', counts.csvErrors);
    return { parts, rowsRead: cycleRowsRead, dropped: localDroppedAll };
  };

  /** One pass over every cycle's contributions, reusing personal-data-free caches for closed cycles. */
  const indexed = (ctx: RunContext): Promise<Index> => {
    index ??= (async () => {
      const entry = await clearance();
      today = ctx.today;
      const recorded = entry.fields ?? null;
      const recordedKey = recorded === null ? null : [...recorded].sort(byteOrder);
      const covered = await registrations(ctx);
      const ids = new Set(covered.keys());
      const cycles = new Map<number, CycleRows>();
      const seen = new Set<string>();
      const firstCycle = cycleOfYear(STATE_MONEY_FIRST_YEAR);
      const lastCycle = cycleOfDate(ctx.today);
      for (let cycle = firstCycle; cycle <= lastCycle; cycle += 2) {
        const closed = wiCycleClosed(cycle, ctx.today);
        if (closed) {
          const cached = await ctx.bucket.readIndexFile(wiCycleCacheKey(cycle), WiCycleCacheSchema);
          if (
            cached !== null &&
            cached.cycle === cycle &&
            sameRecordedFields(cached.recordedFields, recordedKey)
          ) {
            cycles.set(cycle, {
              named: [...cached.named],
              individuals: [...cached.individuals],
            });
            for (const filerId of cached.seenFilerIds) seen.add(filerId);
            rowsRead += cached.rowsRead;
            for (const [reason, count] of Object.entries(cached.dropped)) {
              bump(dropped, reason, count);
            }
            addCachedTally(tally, cached.categoryCents);
            ctx.log.info('wi_ethics.cycle_cached', { cycle, rows_read: cached.rowsRead });
            continue;
          }
        }
        const read = await readCycle(ctx, cycle, recorded, ids);
        const cycleNamed: StateContributionRow[] = [];
        const cycleTally = new CategoryCentsTally();
        const cycleSums = new IndividualSums(cycleTally, byteOrder);
        const cycleSeen = new Set<string>();
        const cycleDropped: Record<string, number> = { ...read.dropped };
        for (const part of read.parts) {
          cycleSeen.add(part.filerId);
          seen.add(part.filerId);
          if (part.kind === 'named') {
            if (part.organisationName === null) {
              bump(cycleDropped, 'entity_unnamed');
            }
            cycleNamed.push({
              filerId: part.filerId,
              reportId: part.reportId,
              date: part.date,
              amountCents: part.amountCents,
              contributorClass: part.contributorClass,
              organisationName: part.organisationName,
              industryKey: part.industryKey,
              contributorsCapped: null,
            });
            continue;
          }
          cycleSums.add({
            filerId: part.filerId,
            contributorClass: part.contributorClass,
            reportId: part.reportId,
            date: part.date,
            amountCents: part.amountCents,
            category: part.category,
            classified: part.classified,
            contributor: part.contributor,
            counted: part.counted,
          });
        }
        const cycleIndividuals = cycleSums.rows();
        const cycleCategoryCents = cycleTally.snapshot();
        cycles.set(cycle, { named: cycleNamed, individuals: cycleIndividuals });
        rowsRead += read.rowsRead;
        for (const [reason, count] of Object.entries(cycleDropped)) {
          bump(dropped, reason, count);
        }
        addCachedTally(tally, cycleCategoryCents);
        if (closed) {
          await ctx.bucket.putJson(
            wiCycleCacheKey(cycle),
            {
              version: 1,
              cycle,
              recordedFields: recordedKey,
              named: cycleNamed,
              individuals: cycleIndividuals,
              seenFilerIds: [...cycleSeen].sort(byteOrder),
              rowsRead: read.rowsRead,
              dropped: Object.fromEntries(
                Object.entries(cycleDropped).filter(([, count]) => count > 0),
              ),
              categoryCents: cycleCategoryCents,
            },
            WiCycleCacheSchema,
          );
        }
      }
      // Filers: the covered registrations with a contribution read, with no election year (a
      // committee files through every period it stays open).
      const filers: StateFiler[] = [...covered.values()]
        .filter((registration) => seen.has(registration.filerId))
        .map((registration) => ({
          filerId: registration.filerId,
          officeText: registration.officeText,
          district: registration.district,
          candidateName: registration.candidateName,
          electionYear: null,
        }))
        .sort((a, b) => byteOrder(a.filerId, b.filerId));
      ctx.log.info('wi_ethics.filers', { filers: filers.length, requests });
      return { filers, cycles };
    })();
    return index;
  };

  const adapter: WiEthicsAdapter = {
    id: 'wi-ethics',
    state: 'WI',

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new WiEthicsError('window_rule_unsupported');
      }
      const { cycles } = await indexed(ctx);
      const wanted = new Set(window.filerIds);
      const rows = cycles.get(window.cycle);
      if (rows === undefined) {
        return;
      }
      const inWindow = (row: StateContributionRow): boolean =>
        wanted.has(row.filerId) && row.date >= window.from && row.date <= window.to;
      yield* rows.named.filter(inWindow);
      yield* rows.individuals.filter(inWindow);
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        datasets[WI_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: WI_TRANSACTIONS_PAGE,
        };
      }
      return {
        datasets,
        rowsRead,
        requests,
        duplicatesRemoved: 0,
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

export const wiEthicsEntry: StateAdapterEntry = {
  id: 'wi-ethics',
  state: 'WI',
  profile: wiEthicsProfile,
  create: (classifier) => makeWiEthicsAdapter({ classifier }),
};
