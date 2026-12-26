// Arizona Secretary of State (PIPE-money-state): the `az-sos` state funding adapter. SeeTheMoney's
// Advanced Search exports, for an election cycle, the income transactions of one office's filers
// and the reports every filer filed, each as a comma-separated file the page's own Export Report
// control requests with a plain GET of the search's fields. The adapter asks for those files
// through the fetcher's `stream()` (each request under the crawl policy's host lock and pace) and
// reads them in memory: the bytes are never written to the bucket or the disk.
//
// An income row names the filer (the candidate) and the committee, the transaction's type as
// filed, the contributor's name, employer, occupation, city, state and ZIP code, the date and the
// amount. The transaction type carries the contributor's class (individuals, PACs, corporations,
// parties, the candidate or family) and also the receipts that are not contributions (loans,
// interest, public funding, refunds, transfers), which are dropped by reason. The office is the
// one the export was asked for, one export per office; the filer's id is the committee's own id
// from the cycle's reports export, matched by the committee's name. An organisation's row keeps its
// name as filed; an individual's name and ZIP code are hashed inside the reading function to count
// contributors, the employer and occupation go to the contributor classifier there when the
// register records those columns, and all of them are dropped (12b invariant 6; D-946). The export
// names no report and no amendment and carries no report summary, so a row's report is its year
// and every person cycle reads `no_second_source` (D-944); no row carries a per-report link (D-583).
// Only the columns named below are read (INV-75, INV-86).
import { Transform, pipeline } from 'node:stream';
import type { Readable, TransformCallback } from 'node:stream';
import { parse } from 'csv-parse';
import { IsoDateSchema, looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { StreamResult } from '../../lib/fetch/types.ts';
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

export const AZ_DATASET_ID = 'az-sos-cf';
export const SOURCE_IDS = ['az-sos-cf'] as const;
const AZ_STATE = 'AZ';

/** The Advanced Search page (the register's entry URL). */
export const AZ_SEARCH_PAGE = 'https://seethemoney.az.gov/Reporting/AdvancedSearch/';
/** The address the page's Export Report control requests. */
export const AZ_EXPORT_URL = 'https://seethemoney.az.gov/Reporting/ExportReport/';
/** The income export of every office measured 27 to 47 MB a cycle on 2026-12-21. */
export const AZ_MAX_BYTES = 200_000_000;
/** Extended pre-answer headers timeout for slow server-side CSV exports on seethemoney.az.gov. */
export const AZ_EXPORT_HEADERS_TIMEOUT_MS = 120_000;
/** Default daily request budget per run to stay within the host's 2,000-a-day cap. */
export const AZ_DAILY_REQUEST_CAP = 2_000;
/** Retries for a timeout before the server begins answering (zero bytes read). */
export const AZ_TIMEOUT_RETRIES = 2;

/** The page's election cycles (its CycleId values) as read on 2026-12-21, by the cycle's last year. */
export const AZ_CYCLES: Readonly<Record<number, string>> = {
  2018: '29~11/9/2016 12:00:00 AM~12/31/2018 11:59:59 PM',
  2020: '30~1/1/2019 12:00:00 AM~12/31/2020 11:59:59 PM',
  2022: '39~1/1/2021 12:00:00 AM~12/31/2022 11:59:59 PM',
  2024: '43~1/1/2023 12:00:00 AM~12/31/2024 11:59:59 PM',
  2026: '44~1/1/2025 12:00:00 AM~12/31/2026 11:59:59 PM',
};

/** One office of the page's Office list: its OfficeId and its label, the filer's office text. */
export type AzOffice = { readonly id: string; readonly label: string };

const DISTRICTS = 30;

/** The page's offices as read on 2026-12-21: the statewide offices, both chambers' districts and the appellate courts. */
export const AZ_OFFICES: readonly AzOffice[] = [
  { id: '2000', label: 'Governor' },
  { id: '2010', label: 'Sec of State' },
  { id: '2020', label: 'Attorney General' },
  { id: '2030', label: 'State Treasurer' },
  { id: '2040', label: 'Super of Pub Instr' },
  { id: '2050', label: 'Mine Inspector' },
  { id: '2060', label: 'Corp Commissioner' },
  ...Array.from({ length: DISTRICTS }, (_, i) => ({
    id: String(3101 + i),
    label: `Senator Dist ${String(i + 1)}`,
  })),
  ...Array.from({ length: DISTRICTS }, (_, i) => ({
    id: String(3201 + i),
    label: `Rep Dist ${String(i + 1)}`,
  })),
  { id: '4000', label: 'Justice Supreme Court' },
  { id: '4010', label: 'Judge Court Appeals' },
];

/**
 * The office types the statewide labels name (data/templates/az: governor, secretary of state,
 * attorney general, treasurer, mine inspector, corporation commission, the appellate courts). The
 * superintendent of public instruction is not an office the templates model, so it names none.
 */
export const AZ_STATEWIDE_OFFICES: Readonly<Record<string, string>> = {
  Governor: 'governor',
  'Sec of State': 'secretary-of-state',
  'Attorney General': 'attorney-general',
  'State Treasurer': 'state-treasurer',
  'Mine Inspector': 'statewide-executive-other',
  'Corp Commissioner': 'utility-commission',
  'Justice Supreme Court': 'state-appellate-judge',
  'Judge Court Appeals': 'state-appellate-judge',
};

const SENATOR = /^Senator Dist (\d{1,2})$/u;
const REPRESENTATIVE = /^Rep Dist (\d{1,2})$/u;

/** Every column read from every income row; the contributor's name only as an organisation's or for the count. */
export const AZ_INCOME_COLUMNS = [
  'TransactionDate',
  'FilerName',
  'CommitteeName',
  'Amount',
  'TransactionName',
  'TransactionType',
] as const;
/** An individual's employer and occupation, passed to the classifier and dropped. */
export const AZ_TEXT_COLUMNS = { employer: 'Employer', occupation: 'Occupation' } as const;
/** An individual's ZIP code, hashed with the name to count contributors and dropped. */
export const AZ_COUNT_COLUMNS = { zip: 'ZipCode' } as const;
/** Every column read from the reports export. */
export const AZ_REPORT_COLUMNS = ['FilerId', 'FilerName'] as const;

/** The transaction types of contributions, each the contributor's class as filed (INV-76). */
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  'Contribution from Individuals': 'individual',
  'CCEC $5 Qualifying Contribution': 'individual',
  'In-State Contributions $100 or Less': 'individual',
  'In-Kind Cont. from Individual': 'individual',
  'Individual In-Kind Contribution': 'individual',
  'Contribution from Candidate or Family': 'self',
  'In-Kind Cont. Candidate or Family': 'self',
  'Candidate/Family In-Kind Cont.': 'self',
  'Contributions from PACs': 'organisation',
  'PAC In-Kind Contribution': 'organisation',
  'Contributions from Candidate Committees': 'organisation',
  'Candidate Committee In-Kind Contrib': 'organisation',
  'Contributions from Corps and LLCs': 'organisation',
  'Corp and LLC In-Kind Contribution': 'organisation',
  'Partnership In-Kind Contribution': 'organisation',
  'Contributions from Labor Organizations': 'organisation',
  'Contributions from Partnerships': 'organisation',
  'Contributions from Parties': 'party_caucus',
  'Party In-Kind Contribution': 'party_caucus',
};

/** The income transaction types that are not contributions, by the reason each is dropped. */
export const AZ_NOT_CONTRIBUTION: Readonly<Record<string, string>> = {
  'Receive Loan from Candidate or Family Member': 'loan',
  'Receive Loan from Individual': 'loan',
  'Receive Loans from Candidate Committees': 'loan',
  'Payment on Candidate/Family Loan': 'loan',
  'Payment on Individual Loan': 'loan',
  'Payment on Candidate Committees loan': 'loan',
  'Receive Loans from Corps and LLCs': 'loan',
  'Payment on Corps and LLCs loan': 'loan',
  'Receive Interest/Dividends': 'interest',
  'Receive CCEC Funding': 'public_funding',
  'Transfer in Surplus from Prev Committee': 'transfer',
  'Transfer In Primary to General': 'transfer',
  'Transfer Out Remaining Debt': 'transfer',
  'Receive Shared Expense Payment from Committee': 'not_contribution',
  'Non-Contribution Income': 'not_contribution',
  'Non-Contribution In-Kind Income': 'not_contribution',
  'Other Income': 'not_contribution',
  'Submit $5 Qualifying Contributions to SOS': 'not_contribution',
};
/** A returned contribution of any class: every type beginning so is dropped as a refund. */
const REFUND = /^Refund\b/u;

const FILER_ID = /^[0-9]{1,12}$/u;
const SOURCE_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const FOUR_PLACES = /^(-?\d+)\.(\d{2})(\d*)$/u;

// ---------------------------------------------------------------------------------------------
// Errors

/** A column the adapter reads is missing from an export's header. */
export class AzFieldsChanged extends Error {
  override readonly name = 'AzFieldsChanged';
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
export class AzSourceRefused extends Error {
  override readonly name = 'AzSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The register does not clear the source; nothing is requested. */
export class AzSourceNotCleared extends Error {
  override readonly name = 'AzSourceNotCleared';
  readonly reason: 'not_registered' | 'forbidden';

  constructor(reason: AzSourceNotCleared['reason']) {
    super(`source_not_cleared: ${AZ_DATASET_ID} ${reason}`);
    this.reason = reason;
  }
}

/** An export did not arrive (a status, a timeout, too large). */
export class AzExportFailed extends Error {
  override readonly name = 'AzExportFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`export_failed: ${reason}`);
    this.reason = reason;
  }
}

/** The adapter was asked for something it does not do. */
export class AzSosError extends Error {
  override readonly name = 'AzSosError';
  readonly reason: 'window_rule_unsupported' | 'cycle_unknown';

  constructor(reason: AzSosError['reason'], detail?: string) {
    super(detail === undefined ? reason : `${reason}: ${detail}`);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

export const azSosProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'chamber_full_name', 'office_full_name', 'full_name'],
  chamberOf(officeText): Chamber | null {
    if (officeText === null) {
      return null;
    }
    const text = officeText.trim();
    if (SENATOR.test(text)) {
      return 'senate';
    }
    return REPRESENTATIVE.test(text) ? 'house' : null;
  },
  termYears: null,
  statewideOfficeOf(officeText): string | null {
    if (officeText === null) {
      return null;
    }
    const text = officeText.trim();
    return Object.hasOwn(AZ_STATEWIDE_OFFICES, text) ? (AZ_STATEWIDE_OFFICES[text] ?? null) : null;
  },
  // The export lists each transaction once, as last filed, and names no report or amendment.
  duplicateRule: 'none',
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['ARIZONA', 'AZ', 'ARIZ'],
  datasets: [AZ_DATASET_ID],
};

/** The offices the adapter asks for: those whose label names a chamber or a covered statewide office. */
export function azCoveredOffices(): AzOffice[] {
  return AZ_OFFICES.filter(
    (office) =>
      azSosProfile.chamberOf(office.label) !== null ||
      azSosProfile.statewideOfficeOf?.(office.label) != null,
  );
}

/** The district digits of a chamber office's label; null for a statewide office. */
export function azDistrictOf(label: string): string | null {
  return (SENATOR.exec(label) ?? REPRESENTATIVE.exec(label))?.[1] ?? null;
}

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Numeric ids as numbers, compared without loss: a shorter id is smaller. */
function idOrder(a: string, b: string): number {
  return a.length - b.length || byteOrder(a, b);
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

/**
 * The export's four-place amount (`10.0000`, `-50.0000`) as two places, its places past the cent
 * kept only when they are zeros, so `parseCents` refuses an amount with a fraction of a cent.
 */
export function cleanAmount(text: string): string {
  const trimmed = text.trim().replace(/(?<=\d),(?=\d)/gu, '');
  const match = FOUR_PLACES.exec(trimmed);
  if (match === null) {
    return trimmed;
  }
  const rest = match[3] ?? '';
  return /^0*$/u.test(rest) ? `${match[1] ?? ''}.${match[2] ?? ''}` : trimmed;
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

/** The export's `M/D/YYYY h:mm:ss AM` as `YYYY-MM-DD`; null for an empty field or a date that is not real. */
export function parseAzDate(text: string): string | null {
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

/** A committee's name with case and spacing folded: the income and reports exports agree on it. */
export function committeeKey(name: string): string {
  return name.replace(/\s+/gu, ' ').trim().toUpperCase();
}

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

const CYCLE_OPTION = /<option\b[^>]*\bvalue=(?:"([^"]+)"|'([^']+)')/giu;
const CYCLE_VALUE = /^\d+~[^~]+~\d{1,2}\/\d{1,2}\/(\d{4})\b/u;

/** Parses CycleId option values from the Advanced Search page HTML, keyed by ending year. */
export function parseAzCyclesHtml(html: string): Record<number, string> {
  const found: Record<number, string> = {};
  for (const match of html.matchAll(CYCLE_OPTION)) {
    const value = (match[1] ?? match[2] ?? '').trim();
    const parsed = CYCLE_VALUE.exec(value);
    if (parsed === null) continue;
    const cycle = Number(parsed[1]);
    if (Number.isInteger(cycle) && cycle >= 2000 && cycle % 2 === 0) {
      found[cycle] = value;
    }
  }
  return found;
}

/** Two-year cycles from the floor through `today` that `knownCycles` does not yet hold. */
export function azMissingCycles(
  today: string,
  knownCycles: Readonly<Record<number, string>> = AZ_CYCLES,
): number[] {
  const last = cycleOfDate(today);
  const missing: number[] = [];
  for (let cycle = cycleOfYear(STATE_MONEY_FIRST_YEAR); cycle <= last; cycle += 2) {
    if (knownCycles[cycle] === undefined) {
      missing.push(cycle);
    }
  }
  return missing;
}

/** True once a two-year cycle is past its following-year first-quarter filing window. */
export function azCycleClosed(cycle: number, today: string): boolean {
  return today >= `${String(cycle + 1)}-04-01`;
}

/** The two-year cycles the run reads: from the floor's to the run's own, for every known cycle. */
export function azCyclesThrough(
  today: string,
  knownCycles: Readonly<Record<number, string>> = AZ_CYCLES,
): { cycle: number; cycleId: string }[] {
  const last = cycleOfDate(today);
  const out: { cycle: number; cycleId: string }[] = [];
  for (let cycle = cycleOfYear(STATE_MONEY_FIRST_YEAR); cycle <= last; cycle += 2) {
    const cycleId = knownCycles[cycle];
    if (cycleId !== undefined) {
      out.push({ cycle, cycleId });
    }
  }
  return out;
}

/**
 * The export's address for a category, a cycle and an office (none for the reports export): the
 * fields the page's form sends, in its order, with the cycle's dates capped at the run's day.
 */
export function azExportUrl(opts: {
  readonly category: 'Income' | 'Reports';
  readonly cycle: number;
  readonly cycleId: string;
  readonly today: string;
  readonly officeId: string;
  /** The page's office type (1 statewide, 2 legislative); none when an office is named. */
  readonly officeTypeId?: string;
}): string {
  const end = `${String(opts.cycle)}-12-31`;
  const fields: [string, string][] = [
    ['CommiteeReportId', ''],
    ['CategoryType', opts.category],
    ['JurisdictionId', '0'],
    ['CycleId', opts.cycleId],
    ['StartDate', `${String(opts.cycle - 1)}-01-01`],
    ['EndDate', end < opts.today ? end : opts.today],
    ['FilerName', ''],
    ['FilerId', ''],
    ['BallotName', ''],
    ['BallotMeasureId', ''],
    ['FilerTypeId', ''],
    ['OfficeTypeId', opts.officeTypeId ?? ''],
    ['OfficeId', opts.officeId],
    ['PartyId', ''],
    ['ContributorName', ''],
    ['VendorName', ''],
    ['StateId', ''],
    ['City', ''],
    ['Employer', ''],
    ['Occupation', ''],
    ['CandidateName', ''],
    ['CandidateFilerId', ''],
    ['Position', 'Support'],
    ['LowAmount', ''],
    ['HighAmount', ''],
    ['TableSearch', ''],
    ['ExportOptions', 'CSV'],
    ['ItemSelectedForExport', ''],
  ];
  return `${AZ_EXPORT_URL}?${fields
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&')}`;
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

function optional(record: readonly string[], index: number): string | null {
  const value = cell(record, index);
  return value === '' ? null : value;
}

// ---------------------------------------------------------------------------------------------
// Reading an export

/**
 * The export's text: UTF-16 little-endian (as the site sends it, with or without a byte-order
 * mark) or UTF-8, told apart by the first two bytes.
 */
export class AzDecode extends Transform {
  private decoder: InstanceType<typeof TextDecoder> | null = null;

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    if (this.decoder === null) {
      const wide =
        (chunk.length >= 2 && chunk[0] === 0xff && chunk[1] === 0xfe) ||
        (chunk.length >= 2 && chunk[0] !== 0 && chunk[1] === 0);
      this.decoder = new TextDecoder(wide ? 'utf-16le' : 'utf-8', {
        fatal: false,
        ignoreBOM: false,
      });
    }
    done(null, this.decoder.decode(chunk, { stream: true }));
  }

  override _flush(done: TransformCallback): void {
    done(null, this.decoder === null ? '' : this.decoder.decode());
  }
}

/** Counts of the lines the reader could not take. */
export type CsvCounts = { malformed: number; csvErrors: number };

/**
 * The records of one export: `onHeader` sees the header first and returns the column it lacks, or
 * null; a lacking column ends the read with that column. A record whose field count is not the
 * header's is counted and skipped, as is one the parser cannot read.
 */
export async function readAzCsv(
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
  const records = pipeline(body, new AzDecode(), parser, () => undefined);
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
  return width < 0 ? onHeader([]) : null;
}

// ---------------------------------------------------------------------------------------------
// One income row

/** What the row parser classifies with: the run's classifier and the optional columns it may read. */
export type AzReader = {
  readonly classifier: StateClassifier;
  readonly count: boolean;
  readonly text: boolean;
};

export type AzRowOutcome =
  | {
      kind: 'named';
      committee: string;
      filerName: string;
      date: string;
      amountCents: number;
      contributorClass: string;
      organisationName: string | null;
      industryKey: string | null;
    }
  | {
      kind: 'individual';
      committee: string;
      filerName: string;
      date: string;
      amountCents: number;
      contributorClass: string;
      category: CategoryResult;
      classified: boolean;
      contributor: ContributorHash | null;
      counted: boolean;
    }
  | { kind: 'drop'; reason: string };

/**
 * One income row: a row whose date or amount is unreadable is dropped, and so is a receipt that is
 * not a contribution (a loan, interest, public funding, a transfer, a refund), each by its reason.
 * An organisation's or party's row is named with the classifier's proposal, unless its filed name
 * reads as an address, a phone number or an email, when it is kept unnamed and unclassified. An
 * individual's or the candidate's own row is a total's part with no name: the name and ZIP code
 * are hashed here, the individual's employer and occupation classified here, and all dropped. A
 * type the profile does not hold leaves with no name or category, and fails the run.
 */
export function parseAzRow(
  record: readonly string[],
  cols: Columns,
  reader: AzReader,
): AzRowOutcome {
  const type = oneSpace(cell(record, cols.at('TransactionType')));
  if (REFUND.test(type)) {
    return { kind: 'drop', reason: 'refund' };
  }
  if (Object.hasOwn(AZ_NOT_CONTRIBUTION, type)) {
    return { kind: 'drop', reason: AZ_NOT_CONTRIBUTION[type] ?? 'not_contribution' };
  }
  const date = parseAzDate(cell(record, cols.at('TransactionDate')));
  const amountCents = centsOf(cell(record, cols.at('Amount')));
  const committee = oneSpace(cell(record, cols.at('CommitteeName')));
  if (date === null || amountCents === null || committee === '') {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  const filerName = oneSpace(cell(record, cols.at('FilerName')));
  const base = { committee, filerName, date, amountCents, contributorClass: type };
  const category = Object.hasOwn(CLASSES, type) ? CLASSES[type] : undefined;
  if (category === 'individual' || category === 'self') {
    const name = optional(record, cols.at('TransactionName'));
    const contributor =
      reader.count && name !== null
        ? reader.classifier.hash(name, optional(record, cols.at(AZ_COUNT_COLUMNS.zip)))
        : null;
    if (category === 'self') {
      return {
        kind: 'individual',
        ...base,
        category: NO_CATEGORY,
        classified: false,
        contributor,
        counted: reader.count,
      };
    }
    const classified = reader.classifier.classify(
      {
        kind: 'individual',
        employer: reader.text ? optional(record, cols.at(AZ_TEXT_COLUMNS.employer)) : null,
        occupation: reader.text ? optional(record, cols.at(AZ_TEXT_COLUMNS.occupation)) : null,
      },
      contributor,
      amountCents,
    );
    return {
      kind: 'individual',
      ...base,
      category: classified,
      classified: true,
      contributor,
      counted: reader.count,
    };
  }
  if (category === undefined) {
    return { kind: 'named', ...base, organisationName: null, industryKey: null };
  }
  const filed = optional(record, cols.at('TransactionName'));
  const organisationName = filed === null || !azOrganisationNamed(filed) ? null : oneSpace(filed);
  return {
    kind: 'named',
    ...base,
    organisationName,
    industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
  };
}

/**
 * Whether a non-individual's filed name may be named and classified: never an address, a phone
 * number or an email, nor a person's `LAST, FIRST` shape without an organisation word.
 */
export function azOrganisationNamed(filedName: string): boolean {
  const collapsed = oneSpace(filedName);
  return collapsed !== '' && !looksPersonal(collapsed) && !looksLikePersonName(collapsed);
}

// ---------------------------------------------------------------------------------------------
// The filers

/** Per committee name the reports export's filer ids; a name filed under two ids is ambiguous. */
export type ReportFilers = Map<string, Set<string>>;

export function addReportFiler(index: ReportFilers, filerId: string, name: string): void {
  if (!FILER_ID.test(filerId) || name.trim() === '') {
    return;
  }
  const key = committeeKey(name);
  const ids = index.get(key) ?? new Set<string>();
  ids.add(filerId);
  index.set(key, ids);
}

/** The one filer id a committee name has, or why it has none. */
export function filerIdOf(
  index: ReadonlyMap<string, ReadonlySet<string>>,
  committee: string,
): { id: string } | { reason: 'committee_unmatched' | 'committee_ambiguous' } {
  const ids = index.get(committeeKey(committee));
  if (ids === undefined || ids.size === 0) {
    return { reason: 'committee_unmatched' };
  }
  if (ids.size > 1) {
    return { reason: 'committee_ambiguous' };
  }
  return { id: [...ids][0] ?? '' };
}

/** What the exports say of one filer: its names by rows, and its office by cycle and rows. */
export type FilerSeen = {
  readonly names: Map<string, number>;
  /** `<cycle>\u0000<office label>` to rows. */
  readonly offices: Map<string, number>;
};

/** The key with most rows; on a tie the first in byte order. */
function mostRows(counts: ReadonlyMap<string, number>): string | null {
  let chosen: { key: string; rows: number } | null = null;
  for (const [key, rows] of [...counts].sort(([a], [b]) => byteOrder(a, b))) {
    if (chosen === null || rows > chosen.rows) {
      chosen = { key, rows };
    }
  }
  return chosen?.key ?? null;
}

/**
 * The filers: each committee with a contribution row in an office's export, named by the
 * candidate name with most rows, its office that of its latest cycle (then most rows), the
 * district a chamber office's label gives, and no election year (a committee files through every
 * period it stays open). Ascending id.
 */
export function azFilersOf(seen: ReadonlyMap<string, FilerSeen>): StateFiler[] {
  const filers: StateFiler[] = [];
  for (const [filerId, filer] of seen) {
    const candidateName = mostRows(filer.names);
    let office: { cycle: number; label: string; rows: number } | null = null;
    for (const [key, rows] of [...filer.offices].sort(([a], [b]) => byteOrder(a, b))) {
      const [cycleText = '', label = ''] = key.split('\u0000');
      const cycle = Number(cycleText);
      if (
        office === null ||
        cycle > office.cycle ||
        (cycle === office.cycle && rows > office.rows)
      ) {
        office = { cycle, label, rows };
      }
    }
    if (candidateName === null || candidateName === '' || office === null) {
      continue;
    }
    filers.push({
      filerId,
      officeText: office.label,
      district: azDistrictOf(office.label),
      candidateName,
      electionYear: null,
    });
  }
  return filers.sort((a, b) => idOrder(a.filerId, b.filerId));
}

// ---------------------------------------------------------------------------------------------
// The adapter

export type AzAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
  /** Per-run request cap; defaults to AZ_DAILY_REQUEST_CAP. */
  readonly maxRequests?: number;
};

const AZ_CYCLE_CACHE_EDITION = 'cycle-cache-v1';

const AzCachedRowSchema = z.strictObject({
  filerId: z.string(),
  reportId: z.string(),
  date: z.string(),
  amountCents: z.int(),
  contributorClass: z.string(),
  organisationName: z.string().nullable(),
  industryKey: z.string().nullable(),
  contributorsCapped: z.int().nullable(),
});

const AzCachedFilerSeenSchema = z.strictObject({
  filerId: z.string(),
  names: z.record(z.string(), z.int().min(1)),
  offices: z.record(z.string(), z.int().min(1)),
});

const AzCycleCacheSchema = z.strictObject({
  version: z.literal(1),
  cycle: z.int(),
  recordedFields: z.array(z.string()).nullable(),
  byCycle: z.record(
    z.string(),
    z.strictObject({
      named: z.array(AzCachedRowSchema),
      individuals: z.array(AzCachedRowSchema),
    }),
  ),
  seen: z.array(AzCachedFilerSeenSchema),
  rowsRead: z.int().min(0),
  dropped: z.record(z.string(), z.int().min(0)),
  categoryCents: z.strictObject({
    rule: z.int(),
    model: z.int(),
    none: z.int(),
  }),
});

function azCycleCacheKey(cycle: number): string {
  return bucketKeys.dataset(AZ_DATASET_ID, AZ_CYCLE_CACHE_EDITION, `cycle-${String(cycle)}.json`);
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

function mergeFilerSeen(
  target: Map<string, FilerSeen>,
  filerId: string,
  names: Readonly<Record<string, number>>,
  offices: Readonly<Record<string, number>>,
): void {
  const existing = target.get(filerId) ?? {
    names: new Map<string, number>(),
    offices: new Map<string, number>(),
  };
  for (const [name, count] of Object.entries(names)) {
    existing.names.set(name, (existing.names.get(name) ?? 0) + count);
  }
  for (const [office, count] of Object.entries(offices)) {
    existing.offices.set(office, (existing.offices.get(office) ?? 0) + count);
  }
  target.set(filerId, existing);
}

type AzSosAdapter = StateMoneyAdapter & { report(): AdapterReport };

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
 * One fresh `az-sos` adapter: per cycle since the floor's it asks once for the reports export and
 * once for each covered office's income export, reads each in one pass, and keeps per cycle the
 * rows the run's windows ask for.
 */
export function makeAzSosAdapter(deps: AzAdapterDeps = {}): AzSosAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const maxRequests = deps.maxRequests ?? AZ_DAILY_REQUEST_CAP;
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let today: string | null = null;
  let index: Promise<Index> | null = null;

  const clearance = async (): Promise<SourceEntry> => {
    const entry = (await loadRegister()).find((item) => item.id === AZ_DATASET_ID);
    if (entry === undefined) {
      throw new AzSourceNotCleared('not_registered');
    }
    if (entry.forbidden || entry.link_only === true) {
      throw new AzSourceNotCleared('forbidden');
    }
    return entry;
  };

  /**
   * Streams one export through the fetcher; any answer but a stream ends the run's read. A timeout
   * before the answer began (zero bytes read) is retried up to AZ_TIMEOUT_RETRIES times, so no row
   * is ever counted twice.
   */
  const stream = async (
    ctx: RunContext,
    url: string,
    consume: (body: Readable) => Promise<void>,
    headersTimeoutMs?: number,
  ): Promise<void> => {
    const state = { answered: false };
    let result: StreamResult | null = null;
    for (let attempt = 0; attempt <= AZ_TIMEOUT_RETRIES; attempt += 1) {
      if (requests >= maxRequests) {
        throw new AzSourceRefused(AZ_DATASET_ID, 'daily_cap');
      }
      requests += 1;
      result = await ctx.fetcher.stream(
        {
          url,
          class: 'dataset',
          state: AZ_STATE,
          maxBytes: AZ_MAX_BYTES,
          ...(headersTimeoutMs === undefined ? {} : { headersTimeoutMs }),
        },
        async (body) => {
          state.answered = true;
          await consume(body);
          return 'done';
        },
      );
      if (
        state.answered ||
        result.kind !== 'error' ||
        result.reason !== 'timeout' ||
        attempt === AZ_TIMEOUT_RETRIES
      ) {
        break;
      }
      ctx.log.info('az_sos.timeout_retry', { dataset: AZ_DATASET_ID, attempt: attempt + 1 });
    }
    if (result === null) {
      throw new AzExportFailed('no_request');
    }
    switch (result.kind) {
      case 'streamed':
        return;
      case 'challenge':
        throw new AzSourceRefused(AZ_DATASET_ID, 'challenge');
      case 'disallowed':
        throw new AzSourceRefused(AZ_DATASET_ID, result.reason);
      case 'not_modified':
        throw new AzExportFailed('not_modified');
      case 'error':
        throw new AzExportFailed(result.reason);
    }
  };

  /** Discovers newer CycleId options from the Advanced Search page when `today` is past AZ_CYCLES. */
  const resolveCycles = async (ctx: RunContext): Promise<{ cycle: number; cycleId: string }[]> => {
    const missing = azMissingCycles(ctx.today);
    if (missing.length === 0) {
      return azCyclesThrough(ctx.today);
    }
    let html = '';
    await stream(ctx, AZ_SEARCH_PAGE, async (body) => {
      const chunks: Buffer[] = [];
      for await (const chunk of body as AsyncIterable<Buffer>) {
        chunks.push(chunk);
      }
      html = Buffer.concat(chunks).toString('utf8');
    });
    const merged: Record<number, string> = { ...AZ_CYCLES, ...parseAzCyclesHtml(html) };
    const stillMissing = azMissingCycles(ctx.today, merged);
    if (stillMissing.length > 0) {
      ctx.log.warn('az_sos.cycle_unavailable', {
        dataset: AZ_DATASET_ID,
        cycles: stillMissing,
      });
    }
    return azCyclesThrough(ctx.today, merged);
  };

  /** One pass over every cycle's exports, reusing personal-data-free caches for closed cycles. */
  const indexed = (ctx: RunContext): Promise<Index> => {
    index ??= (async () => {
      const entry = await clearance();
      today = ctx.today;
      const recorded = entry.fields ?? null;
      const recordedKey = recorded === null ? null : [...recorded].sort(byteOrder);
      const seen = new Map<string, FilerSeen>();
      const named = new Map<number, StateContributionRow[]>();
      const individualsByCycle = new Map<number, StateContributionRow[]>();
      const offices = azCoveredOffices();
      const resolvedCycles = await resolveCycles(ctx);
      for (const { cycle, cycleId } of resolvedCycles) {
        const closed = azCycleClosed(cycle, ctx.today);
        if (closed) {
          const cached = await ctx.bucket.readIndexFile(azCycleCacheKey(cycle), AzCycleCacheSchema);
          if (
            cached !== null &&
            cached.cycle === cycle &&
            sameRecordedFields(cached.recordedFields, recordedKey)
          ) {
            for (const [cycleKey, rows] of Object.entries(cached.byCycle)) {
              const rowCycle = Number(cycleKey);
              const namedList = named.get(rowCycle) ?? [];
              namedList.push(...rows.named);
              named.set(rowCycle, namedList);
              const indList = individualsByCycle.get(rowCycle) ?? [];
              indList.push(...rows.individuals);
              individualsByCycle.set(rowCycle, indList);
            }
            for (const filer of cached.seen) {
              mergeFilerSeen(seen, filer.filerId, filer.names, filer.offices);
            }
            rowsRead += cached.rowsRead;
            for (const [reason, count] of Object.entries(cached.dropped)) {
              bump(dropped, reason, count);
            }
            addCachedTally(tally, cached.categoryCents);
            ctx.log.info('az_sos.cycle_cached', {
              dataset: AZ_DATASET_ID,
              cycle,
              rows_read: cached.rowsRead,
            });
            continue;
          }
        }
        const started = performance.now();
        const reportFilers: ReportFilers = new Map();
        const cycleSeen = new Map<string, FilerSeen>();
        const cycleNamed = new Map<number, StateContributionRow[]>();
        const cycleTally = new CategoryCentsTally();
        const cycleSums = new Map<number, IndividualSums>();
        const cycleDropped: Record<string, number> = {};
        const cycleCounts: CsvCounts = { malformed: 0, csvErrors: 0 };
        await stream(
          ctx,
          azExportUrl({ category: 'Reports', cycle, cycleId, today: ctx.today, officeId: '' }),
          async (body) => {
            let cols: Columns | null = null;
            const missing = await readAzCsv(
              body,
              cycleCounts,
              (header) => {
                cols = columnsOf(header, AZ_REPORT_COLUMNS);
                return cols.missing;
              },
              (record) => {
                if (cols !== null) {
                  addReportFiler(
                    reportFilers,
                    cell(record, cols.at('FilerId')),
                    cell(record, cols.at('FilerName')),
                  );
                }
              },
            );
            if (missing !== null) {
              throw new AzFieldsChanged(AZ_DATASET_ID, missing);
            }
          },
          AZ_EXPORT_HEADERS_TIMEOUT_MS,
        );
        let rows = 0;
        for (const office of offices) {
          await stream(
            ctx,
            azExportUrl({
              category: 'Income',
              cycle,
              cycleId,
              today: ctx.today,
              officeId: office.id,
            }),
            async (body) => {
              let cols: Columns | null = null;
              let reader: AzReader | null = null;
              const missing = await readAzCsv(
                body,
                cycleCounts,
                (header) => {
                  cols = columnsOf(header, AZ_INCOME_COLUMNS);
                  const present = new Set(header);
                  reader = {
                    classifier,
                    count:
                      countColumnReadable('TransactionName', present, recorded) &&
                      countColumnReadable(AZ_COUNT_COLUMNS.zip, present, recorded),
                    text:
                      textColumnReadable(AZ_TEXT_COLUMNS.employer, present, recorded) &&
                      textColumnReadable(AZ_TEXT_COLUMNS.occupation, present, recorded),
                  };
                  return cols.missing;
                },
                (record) => {
                  if (cols === null || reader === null) {
                    return;
                  }
                  rows += 1;
                  const outcome = parseAzRow(record, cols, reader);
                  if (outcome.kind === 'drop') {
                    bump(cycleDropped, outcome.reason);
                    return;
                  }
                  const filer = filerIdOf(reportFilers, outcome.committee);
                  if ('reason' in filer) {
                    bump(cycleDropped, filer.reason);
                    return;
                  }
                  const filerSeen = cycleSeen.get(filer.id) ?? {
                    names: new Map<string, number>(),
                    offices: new Map<string, number>(),
                  };
                  if (outcome.filerName !== '') {
                    filerSeen.names.set(
                      outcome.filerName,
                      (filerSeen.names.get(outcome.filerName) ?? 0) + 1,
                    );
                  }
                  const officeKey = `${String(cycle)}\u0000${office.label}`;
                  filerSeen.offices.set(officeKey, (filerSeen.offices.get(officeKey) ?? 0) + 1);
                  cycleSeen.set(filer.id, filerSeen);
                  const rowCycle = cycleOfDate(outcome.date);
                  const reportId = outcome.date.slice(0, 4);
                  if (outcome.kind === 'named') {
                    if (outcome.organisationName === null) {
                      bump(cycleDropped, 'entity_unnamed');
                    }
                    const list = cycleNamed.get(rowCycle) ?? [];
                    list.push({
                      filerId: filer.id,
                      reportId,
                      date: outcome.date,
                      amountCents: outcome.amountCents,
                      contributorClass: outcome.contributorClass,
                      organisationName: outcome.organisationName,
                      industryKey: outcome.industryKey,
                      contributorsCapped: null,
                    });
                    cycleNamed.set(rowCycle, list);
                    return;
                  }
                  let sum = cycleSums.get(rowCycle);
                  if (sum === undefined) {
                    sum = new IndividualSums(cycleTally, byteOrder);
                    cycleSums.set(rowCycle, sum);
                  }
                  sum.add({
                    filerId: filer.id,
                    contributorClass: outcome.contributorClass,
                    reportId,
                    date: outcome.date,
                    amountCents: outcome.amountCents,
                    category: outcome.category,
                    classified: outcome.classified,
                    contributor: outcome.contributor,
                    counted: outcome.counted,
                  });
                },
              );
              if (missing !== null) {
                throw new AzFieldsChanged(AZ_DATASET_ID, missing);
              }
            },
            AZ_EXPORT_HEADERS_TIMEOUT_MS,
          );
        }
        bump(cycleDropped, 'malformed_line', cycleCounts.malformed);
        bump(cycleDropped, 'csv_error', cycleCounts.csvErrors);
        const byCyclePayload: Record<
          string,
          { named: StateContributionRow[]; individuals: StateContributionRow[] }
        > = {};
        for (const rowCycle of new Set([...cycleNamed.keys(), ...cycleSums.keys()])) {
          const cycleNamedRows = cycleNamed.get(rowCycle) ?? [];
          const cycleIndRows = cycleSums.get(rowCycle)?.rows() ?? [];
          byCyclePayload[String(rowCycle)] = {
            named: cycleNamedRows,
            individuals: cycleIndRows,
          };
          const namedList = named.get(rowCycle) ?? [];
          namedList.push(...cycleNamedRows);
          named.set(rowCycle, namedList);
          const indList = individualsByCycle.get(rowCycle) ?? [];
          indList.push(...cycleIndRows);
          individualsByCycle.set(rowCycle, indList);
        }
        const seenPayload = [...cycleSeen.entries()]
          .sort(([a], [b]) => idOrder(a, b))
          .map(([filerId, f]) => ({
            filerId,
            names: Object.fromEntries(f.names),
            offices: Object.fromEntries(f.offices),
          }));
        for (const filer of seenPayload) {
          mergeFilerSeen(seen, filer.filerId, filer.names, filer.offices);
        }
        const cycleCategoryCents = cycleTally.snapshot();
        rowsRead += rows;
        for (const [reason, count] of Object.entries(cycleDropped)) {
          bump(dropped, reason, count);
        }
        addCachedTally(tally, cycleCategoryCents);
        if (closed) {
          await ctx.bucket.putJson(
            azCycleCacheKey(cycle),
            {
              version: 1,
              cycle,
              recordedFields: recordedKey,
              byCycle: byCyclePayload,
              seen: seenPayload,
              rowsRead: rows,
              dropped: Object.fromEntries(
                Object.entries(cycleDropped).filter(([, count]) => count > 0),
              ),
              categoryCents: cycleCategoryCents,
            },
            AzCycleCacheSchema,
          );
        }
        ctx.log.info('az_sos.pass', {
          dataset: AZ_DATASET_ID,
          cycle,
          rows_read: rows,
          offices: offices.length,
          seconds: Math.round((performance.now() - started) / 1000),
        });
      }
      const cycles = new Map<number, CycleRows>();
      for (const cycle of new Set([...named.keys(), ...individualsByCycle.keys()])) {
        cycles.set(cycle, {
          named: named.get(cycle) ?? [],
          individuals: individualsByCycle.get(cycle) ?? [],
        });
      }
      const filers = azFilersOf(seen);
      ctx.log.info('az_sos.filers', { filers: filers.length });
      return { filers, cycles };
    })();
    return index;
  };

  const adapter: AzSosAdapter = {
    id: 'az-sos',
    state: 'AZ',

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new AzSosError('window_rule_unsupported');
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
        datasets[AZ_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: AZ_SEARCH_PAGE,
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

export const azSosEntry: StateAdapterEntry = {
  id: 'az-sos',
  state: 'AZ',
  profile: azSosProfile,
  create: (classifier) => makeAzSosAdapter({ classifier }),
};
