// Massachusetts Office of Campaign and Political Finance (PIPE-money-state): the `ma-ocpf` state
// funding adapter. It streams the office's report data by year (one zip a year,
// `ocpf-<year>-reports.zip`, holding the latest version of every report tied to that year) through
// the fetcher without storing it. `reports.txt` lists every report with its filer (CPF_ID), the
// office and district the candidate sought when it was filed, its period and its own receipts
// totals; `report-items.txt` lists each report's items, the record type being the class as filed
// (INV-76). Only the House and Senate campaigns' reports and the statewide offices' are read
// (MA_STATEWIDE_OFFICES, the Governor's Council among them). An organisation's item is kept
// by its name as filed; an individual's only into an in-memory total per filer, class and category:
// the name and ZIP code are hashed and the employer and occupation classified inside the reading
// function, then dropped (12b invariant 6; D-946). The reports' own receipts totals are the second
// source of the totals check (D-944), offered for a filer and window only where they count the same
// money as the items read. No row carries a per-report link: every Massachusetts row links to the
// scope's `state_site_url` (D-583). Only the columns named below are ever read from a row (INV-75,
// INV-86).
//
// The same pass reads the filers' own expenditures from the items (PIPE-money-state step 4b): the
// expenditure record types, by the office's own codes, on the reports that carry the period's own
// payments (a depository campaign's bank and deposit reports, a non-depository campaign's periodic
// reports). The depository itemisation reports (credit card, reimbursement, subvendor, payroll and
// bank-expenditure itemisations) detail payments the bank already reported, and the depository
// year-end and transition reports restate the year, so their items are dropped and counted. A
// payment's purpose text goes only to the run's purpose lookup and its payee's name and ZIP code
// only to the run's payee test, which counts every Massachusetts payee as an individual since the
// items type no payee (A1b). Each kept report's own expenditures total is the second source (D-944),
// offered for a filer and window only where it counts the same payments as the items read.
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { IsoDateSchema, looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import type { SpendingPurpose } from '@citizenrun/shared/funding';
import { joinNameColumns } from '../../filings/name-parts.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readZipSequential } from '../../lib/zip-stream.ts';
import type { ZipEntryAction } from '../../lib/zip-stream.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import type { CategoryResult, ContributorHash } from '../../money/categories/classify.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
  countColumnReadable,
  organisationProposal,
  textColumnReadable,
  unclassifiedStateClassifier,
} from '../../money/state/rows-individuals.ts';
import { validateFiledReports } from '../../money/state/filed-reports.ts';
import type {
  AdapterReport,
  Chamber,
  ContributorCategory,
  HeldFiledReport,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateExpenditureRow,
  StateExpenditureTotal,
  StateFiledReport,
  StateFiler,
  StateMoneyAdapter,
  StateSummaryRow,
  StateWindow,
} from '../../money/state/types.ts';
import { maOcpfDistrictLabel } from '../ma-ocpf.ts';
import { toGeoid } from '../openstates-districts/ma.ts';

export const MA_DATASET_ID = 'ma-ocpf-cf';
export const SOURCE_IDS = ['ma-ocpf-cf'] as const;

/** The address of a year's report data, as the office's Data Downloads page links it. */
export function maOcpfCfZipUrl(year: number): string {
  return `https://ocpf2.blob.core.windows.net/downloads/data2/ocpf-${String(year)}-reports.zip`;
}

/** The 2026 zip measured 20,629,461 bytes on 2026-12-20. */
export const MA_ZIP_MAX_BYTES = 500_000_000;
/** The reports: one row per report at its latest version, with its receipts totals. */
export const MA_REPORTS_MEMBER = 'reports.txt';
/** The items: one row per item of a report, keyed by report. */
export const MA_ITEMS_MEMBER = 'report-items.txt';
/**
 * The office's page of one report, as the zip's readme gives it: the report id is appended. No row
 * links it until the capture's check-links answers 200 for it (D-583 item 5); until then every
 * Massachusetts row links to the scope's `state_site_url`.
 */
export const MA_REPORT_PAGE = 'https://www.ocpf.us/Reports/DisplayReport?menuHidden=true&id=';

/** The office texts of the two chambers, as `OCPF_Office` files them. */
export const MA_CHAMBER_OFFICES: Readonly<Record<string, Chamber>> = {
  House: 'house',
  Senate: 'senate',
};

/** The office text of a statewide executive campaign's reports; `OCPF_District` names the office. */
export const MA_STATEWIDE_OFFICE = 'Statewide';
/** The office text of a Governor's Council campaign's reports; `OCPF_District` names its district. */
export const MA_GOVERNORS_COUNCIL = "Governor's Council";
/**
 * The statewide offices a filer's office text names, each with the office type the Massachusetts
 * templates give the office (STATE_SCOPE_STATEWIDE_TYPES). A statewide executive campaign's office
 * text is the office `OCPF_District` names under `Statewide`: the Governor, the Lieutenant Governor,
 * the Secretary of the Commonwealth, the Attorney General, the Treasurer and Receiver-General and
 * the State Auditor. A Governor's Council campaign's is the office itself, its district as filed.
 * The Commonwealth elects no judge, and the county and city offices of the file are not statewide.
 */
export const MA_STATEWIDE_OFFICES: Readonly<Record<string, string>> = {
  Governor: 'governor',
  'Lieutenant Governor': 'statewide-executive-other',
  'Secretary of State': 'secretary-of-state',
  'Attorney General': 'attorney-general',
  'Treasurer of the Commonwealth': 'state-treasurer',
  Auditor: 'statewide-executive-other',
  [MA_GOVERNORS_COUNCIL]: 'statewide-executive-other',
};

/**
 * The report types whose own receipts total covers the items it lists: the depository candidate's
 * deposit report and the non-depository committee's periodic reports. A bank report's receipts are
 * the bank's credits for those deposits, and a depository year-end report restates the year.
 */
export const MA_SUMMARY_REPORT_TYPES: ReadonlySet<string> = new Set([
  '20',
  '21',
  '22',
  '23',
  '24',
  '25',
  '26',
  '28',
  '29',
  '60',
]);
/** The late contribution report: its items are reported again in the committee's next report. */
export const MA_LATE_REPORT_TYPE = '61';

/**
 * The receipt record types that are not a contribution, each dropped with its reason: they count in
 * a report's receipts total, so a report that files one is not compared with its items.
 */
export const MA_OTHER_RECEIPTS: Readonly<Record<string, string>> = {
  '204': 'receipt_other',
  '205': 'interest',
  '206': 'loan',
  '207': 'transfer_in',
  '209': 'transfer_in',
  '210': 'payroll_deduction',
  '212': 'fee_refund',
  '230': 'segregated_donation',
};
/** The record types dropped that a report's receipts total does not count as itemised receipts. */
export const MA_DROPPED_TYPES: Readonly<Record<string, string>> = {
  '220': 'unitemised',
  '801': 'bank_credit',
};

/**
 * The expenditure record types read (the readme's ITEM RECORD TYPES) and the purpose each states,
 * by code only (FEC categories by their own descriptions): a bank or merchant fee and an
 * administrative expense are administrative, a contribution to a registered committee a
 * contribution, a refund of a contribution a refund, an IEPAC transfer out a transfer; an
 * expenditure, a bank-reported expenditure, a liability repayment, an independent expenditure and
 * the sub-items of a reimbursement or credit card payment name no purpose, so their rows count
 * under `not_categorised` unless the reviewed purpose map places their purpose text.
 */
export const MA_PURPOSE_CLASSES: Readonly<Record<string, SpendingPurpose>> = {
  '301': 'not_categorised',
  '302': 'administrative',
  '303': 'contributions',
  '304': 'not_categorised',
  '311': 'not_categorised',
  '312': 'not_categorised',
  '314': 'refunds',
  '315': 'not_categorised',
  '316': 'administrative',
  '317': 'transfers',
  '319': 'administrative',
  '351': 'not_categorised',
  '354': 'not_categorised',
};
/**
 * Expenditure record types never read, each dropped with its reason: a refunded credit card
 * contribution and a candidate loan repayment, which the reports' expenditures totals do not count;
 * a reimbursement, credit card payment or vendor payment with sub-items, whose sub-items are read
 * instead; the aggregated unitemised expenditures; and the out-of-pocket candidate expenses of the
 * deprecated reports.
 */
export const MA_SPEND_DROPPED: Readonly<Record<string, string>> = {
  '305': 'expense_refunded_card_contribution',
  '307': 'expense_with_sub_items',
  '308': 'expense_with_sub_items',
  '309': 'expense_with_sub_items',
  '310': 'expense_candidate_loan_repayment',
  '320': 'expense_unitemised',
  '331': 'expense_out_of_pocket',
  '332': 'expense_out_of_pocket',
};
/**
 * The report types whose items and expenditures total are the period's own payments: the
 * non-depository campaign's periodic reports, and the depository campaign's deposit and bank
 * reports. Every other report type's expenditure items are dropped and counted.
 */
export const MA_SPEND_REPORT_TYPES: ReadonlySet<string> = new Set([
  '20',
  '21',
  '22',
  '23',
  '24',
  '25',
  '26',
  '28',
  '29',
  '60',
  '70',
  '71',
  '72',
]);

export const MA_REPORT_COLUMNS = [
  'Report_ID',
  'CPF_ID',
  'Report_Type_ID',
  'Amendment_To_Report_ID',
  'Filing_Date',
  'Start_Date',
  'End_Date',
  'Receipts_Total',
  'Expenditures_Total',
  'Inkinds_Total',
  'Receipts_Unitemized_Total',
  'OCPF_Candidate_First_Name',
  'OCPF_Candidate_Last_Name',
  'OCPF_Office',
  'OCPF_District',
] as const;
export const MA_ITEM_COLUMNS = ['Report_ID', 'Record_Type_ID', 'Date', 'Amount', 'Name'] as const;
/**
 * The item columns an expenditure also reads: the description and the filer's clarified purpose
 * go only to the run's purpose lookup; the payee's names and ZIP code only to the run's payee test.
 */
export const MA_SPEND_COLUMNS = [
  'First_Name',
  'Zip',
  'Description',
  'Clarified_Name',
  'Clarified_Purpose',
] as const;
/** An individual's name and ZIP code, hashed in memory to count contributors and dropped. */
export const MA_COUNT_COLUMNS = {
  first: 'First_Name',
  last: 'Name',
  zip: 'Zip',
} as const;
/** An individual's employer and occupation, read for the classifier only where recorded. */
export const MA_TEXT_COLUMNS = {
  employer: 'Employer',
  occupation: 'Occupation',
} as const;

/** Which optional item columns a read may take: the counting columns and the classifier's texts. */
export type MaReadable = {
  readonly count: boolean;
  readonly employer: boolean;
  readonly occupation: boolean;
};

const NOTHING_READABLE: MaReadable = { count: false, employer: false, occupation: false };

/** The optional columns of the items header the run may read, against the recorded one. */
export function maReadable(
  header: readonly string[],
  recorded: readonly string[] | null,
): MaReadable {
  const present = new Set(header);
  return {
    count:
      countColumnReadable(MA_COUNT_COLUMNS.last, present, recorded) &&
      countColumnReadable(MA_COUNT_COLUMNS.first, present, recorded) &&
      countColumnReadable(MA_COUNT_COLUMNS.zip, present, recorded),
    employer: textColumnReadable(MA_TEXT_COLUMNS.employer, present, recorded),
    occupation: textColumnReadable(MA_TEXT_COLUMNS.occupation, present, recorded),
  };
}

const REPORT_ID = /^[0-9]{1,12}$/u;
const CPF_ID = /^[0-9]{1,9}$/u;
const RECEIPT_TYPE = /^2\d{2}$/u;
const SOURCE_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: \d{1,2}:\d{2}(?::\d{2})?(?: [AP]M)?)?$/u;
/** A House district's TIGER code: the state's FIPS code, then three digits. */
const HOUSE_GEOID = /^25(\d{3})$/u;

// ---------------------------------------------------------------------------------------------
// Errors

/** A column the adapter reads is missing from a file's header or from its recorded header. */
export class MaFieldsChanged extends Error {
  override readonly name = 'MaFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

/** The host refused the request (a policy refusal or a challenge); nothing is retried. */
export class MaSourceRefused extends Error {
  override readonly name = 'MaSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The request failed (a network error, a timeout, a status that is not 2xx). */
export class MaFetchFailed extends Error {
  override readonly name = 'MaFetchFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`fetch_failed: ${reason}`);
    this.reason = reason;
  }
}

/** The adapter was asked for something it does not do, or a zip is not laid out as read. */
export class MaOcpfError extends Error {
  override readonly name = 'MaOcpfError';
  readonly reason: 'window_rule_unsupported' | 'member_missing' | 'member_order';

  constructor(reason: MaOcpfError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

/**
 * The items' record types of a contribution as filed: monetary (`201`–`203`, `211`) and in-kind
 * (`401`–`405`, `420`). Individuals (`201`, `401`) are summed without names; committees, unions,
 * associations and businesses (`202`, `203`, `211`, `402`, `403`) are organisations; other and
 * unitemised in-kind types (`404`, `405`, `420`) count in unclassified receipts without names.
 */
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  '201': 'individual',
  '202': 'organisation',
  '203': 'organisation',
  '211': 'organisation',
  '401': 'individual',
  '402': 'organisation',
  '403': 'organisation',
  '404': 'unclassified',
  '405': 'unclassified',
  '420': 'unclassified',
};

/** The office's page of a report, for check-links; null for an id that is not one. */
export function maReportPage(reportId: string): string | null {
  return REPORT_ID.test(reportId) ? `${MA_REPORT_PAGE}${reportId}` : null;
}

export const maOcpfProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'chamber_full_name', 'full_name'],
  chamberOf(officeText): Chamber | null {
    if (officeText === null) {
      return null;
    }
    const office = officeText.trim();
    return Object.hasOwn(MA_CHAMBER_OFFICES, office) ? (MA_CHAMBER_OFFICES[office] ?? null) : null;
  },
  statewideOfficeOf(officeText): string | null {
    if (officeText === null) {
      return null;
    }
    const office = officeText.trim();
    return Object.hasOwn(MA_STATEWIDE_OFFICES, office)
      ? (MA_STATEWIDE_OFFICES[office] ?? null)
      : null;
  },
  termYears: null,
  // The zips hold only the latest version of every report (the readme): no amendment repeats.
  duplicateRule: 'none',
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['MASSACHUSETTS', 'MASS', 'MA'],
  datasets: [MA_DATASET_ID],
  purposeClasses: MA_PURPOSE_CLASSES,
  // No payeeEntityClasses: report-items files no payee entity type, so payees stay unclassified.
};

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
 * Trims, removes one leading `$` and every comma between two digits, and the file's third and
 * fourth decimals when both are zero (`434.5200`); `parseCents` reads the rest, so a fraction of
 * a cent is refused.
 */
export function cleanAmount(text: string): string {
  const trimmed = text.trim();
  const unsigned = trimmed.startsWith('$') ? trimmed.slice(1) : trimmed;
  return unsigned.replace(/(?<=\d),(?=\d)/gu, '').replace(/(\.\d{2})0{1,2}$/u, '$1');
}

function centsOf(text: string): number | null {
  if (text.trim() === '') {
    return null;
  }
  try {
    return parseCents(cleanAmount(text));
  } catch (error) {
    if (error instanceof AmountFormatError) {
      return null;
    }
    throw error;
  }
}

/** The file's `M/D/YYYY`, with or without a time, as `YYYY-MM-DD`; null for an empty field or one that is not a real date. */
export function parseMaDate(text: string): string | null {
  const match = SOURCE_DATE.exec(text.trim());
  if (match === null) {
    return null;
  }
  const iso = `${match[3] ?? ''}-${(match[1] ?? '').padStart(2, '0')}-${(match[2] ?? '').padStart(2, '0')}`;
  if (!IsoDateSchema.safeParse(iso).success) {
    return null;
  }
  const at = new Date(`${iso}T00:00:00.000Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === iso ? iso : null;
}

/** A cell without the file's surrounding double quotes. */
function unquote(value: string): string {
  const trimmed = value.trim();
  return trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
    ? trimmed.slice(1, -1).replaceAll('""', '"').trim()
    : trimmed;
}

/** A file's column positions; the first named column the header lacks, or null. */
export type Columns = { readonly at: (column: string) => number; readonly missing: string | null };

export function columnsOf(header: readonly string[], named: readonly string[]): Columns {
  const positions = new Map<string, number>();
  header.forEach((column, i) => {
    const name = unquote(column);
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
  return index < 0 ? '' : unquote(record[index] ?? '');
}

function optional(record: readonly string[], index: number): string | null {
  const value = cell(record, index);
  return value === '' ? null : value;
}

/**
 * The district a filer is listed under: for the House, the three digits of the TIGER code of the
 * district the office names (the code the state's offices carry, D-313); otherwise, and for a name
 * no House district has, the district as filed.
 */
export function maDistrict(officeText: string, district: string | null): string | null {
  if (district === null || officeText !== 'House') {
    return district;
  }
  const geoid = toGeoid('lower', maOcpfDistrictLabel('lower', district));
  const digits = geoid === null ? undefined : HOUSE_GEOID.exec(geoid)?.[1];
  return digits ?? district;
}

/**
 * The seat a report's `OCPF_Office` and `OCPF_District` name: a House or Senate seat or the
 * Governor's Council, the office and its district as filed; a statewide executive office, the
 * office `OCPF_District` names and no district; null for any other office.
 */
export function maSeat(
  office: string,
  district: string | null,
): { readonly officeText: string; readonly district: string | null } | null {
  if (Object.hasOwn(MA_CHAMBER_OFFICES, office) || office === MA_GOVERNORS_COUNCIL) {
    return { officeText: office, district };
  }
  if (
    office === MA_STATEWIDE_OFFICE &&
    district !== null &&
    district !== MA_GOVERNORS_COUNCIL &&
    Object.hasOwn(MA_STATEWIDE_OFFICES, district)
  ) {
    return { officeText: district, district: null };
  }
  return null;
}

/** One report of a House, Senate or statewide campaign, as the reports file gives it. */
export type MaReport = {
  readonly reportId: string;
  readonly filerId: string;
  readonly type: string;
  /** The earlier report id this amendment supersedes, when present and non-zero. */
  readonly amendsReportId: string | null;
  readonly filed: string;
  readonly from: string | null;
  readonly to: string | null;
  /** The report's receipts total, as filed; null when unreadable. */
  readonly receiptsCents: number | null;
  /** The report's unitemised receipts, as filed; null when it states none or is unreadable. */
  readonly unitemisedCents: number | null;
  /** True when the report states a non-empty unitemised figure that cannot be parsed. */
  readonly unitemisedUnreadable: boolean;
  /** The report's in-kind receipts total, as filed; null when it states none or is unreadable. */
  readonly inKindCents: number | null;
  /** True when the report states a non-empty in-kind figure that cannot be parsed. */
  readonly inKindUnreadable: boolean;
  /** The report's expenditures total, as filed; null when unreadable. */
  readonly expenditureCents: number | null;
  /** The report's opening cash balance (`Start_Balance`), as filed; null when absent or unreadable. */
  readonly startBalanceCents?: number | null;
  /** The report's closing cash balance (`End_Balance`), as filed; null when absent or unreadable. */
  readonly endBalanceCents?: number | null;
  readonly officeText: string;
  readonly district: string | null;
  /** The candidate's name as the office's filer record gives it: `Last, First`. */
  readonly candidateName: string | null;
};

export type ReportOutcome =
  { kind: 'report'; report: MaReport } | { kind: 'skip' } | { kind: 'drop'; reason: string };

/**
 * One reports row: a report of any other office is skipped; a row whose report or filer id is
 * unreadable is dropped; a House, Senate or statewide campaign's report is read (`maSeat`).
 */
export function parseMaReport(record: readonly string[], cols: Columns): ReportOutcome {
  const seat = maSeat(
    cell(record, cols.at('OCPF_Office')),
    optional(record, cols.at('OCPF_District')),
  );
  if (seat === null) {
    return { kind: 'skip' };
  }
  const reportId = cell(record, cols.at('Report_ID'));
  const filerId = cell(record, cols.at('CPF_ID'));
  if (!REPORT_ID.test(reportId) || !CPF_ID.test(filerId)) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  const unitemised = cell(record, cols.at('Receipts_Unitemized_Total'));
  const unitemisedCents = unitemised === '' ? null : centsOf(unitemised);
  const inKind = cell(record, cols.at('Inkinds_Total'));
  const inKindCents = inKind === '' ? null : centsOf(inKind);
  const amendsRaw = cell(record, cols.at('Amendment_To_Report_ID'));
  const amendsReportId =
    amendsRaw !== '' && amendsRaw !== '0' && amendsRaw !== reportId && REPORT_ID.test(amendsRaw)
      ? amendsRaw
      : null;
  return {
    kind: 'report',
    report: {
      reportId,
      filerId,
      type: cell(record, cols.at('Report_Type_ID')),
      amendsReportId,
      filed: parseMaDate(cell(record, cols.at('Filing_Date'))) ?? '',
      from: parseMaDate(cell(record, cols.at('Start_Date'))),
      to: parseMaDate(cell(record, cols.at('End_Date'))),
      receiptsCents: centsOf(cell(record, cols.at('Receipts_Total'))),
      unitemisedCents,
      unitemisedUnreadable: unitemised !== '' && unitemisedCents === null,
      inKindCents,
      inKindUnreadable: inKind !== '' && inKindCents === null,
      expenditureCents: centsOf(cell(record, cols.at('Expenditures_Total'))),
      ...(cols.at('Start_Balance') >= 0
        ? { startBalanceCents: centsOf(cell(record, cols.at('Start_Balance'))) }
        : {}),
      ...(cols.at('End_Balance') >= 0
        ? { endBalanceCents: centsOf(cell(record, cols.at('End_Balance'))) }
        : {}),
      officeText: seat.officeText,
      district: seat.district,
      candidateName: joinNameColumns({
        first: optional(record, cols.at('OCPF_Candidate_First_Name')),
        middle: null,
        last: optional(record, cols.at('OCPF_Candidate_Last_Name')),
        suffix: null,
      }),
    },
  };
}

/** True when report `a` is newer than `b`: a later period end, then a later filing, then a greater id. */
function newerReport(a: MaReport, b: MaReport): boolean {
  const at = a.to ?? '';
  const bt = b.to ?? '';
  if (at !== bt) {
    return at > bt;
  }
  if (a.filed !== b.filed) {
    return a.filed > b.filed;
  }
  return idOrder(a.reportId, b.reportId) > 0;
}

/**
 * The filers of the reports read: one per CPF_ID, its seat the office and district of its newest
 * report, named by the candidate name its reports carry most (the newest on a tie). Ascending
 * `filerId`.
 */
export function maFilersOf(reports: Iterable<MaReport>): {
  filers: StateFiler[];
  variants: number;
} {
  const byFiler = new Map<string, MaReport[]>();
  for (const report of reports) {
    const list = byFiler.get(report.filerId) ?? [];
    list.push(report);
    byFiler.set(report.filerId, list);
  }
  const filers: StateFiler[] = [];
  let variants = 0;
  for (const [filerId, list] of byFiler) {
    let newest: MaReport | undefined;
    for (const report of list) {
      if (newest === undefined || newerReport(report, newest)) {
        newest = report;
      }
    }
    if (newest === undefined) {
      continue;
    }
    const names = new Map<string, number>();
    for (const report of list) {
      if (report.candidateName !== null) {
        names.set(report.candidateName, (names.get(report.candidateName) ?? 0) + 1);
      }
    }
    if (names.size === 0) {
      continue;
    }
    variants += names.size - 1;
    let name = newest.candidateName ?? '';
    let most = names.get(name) ?? 0;
    for (const [candidate, count] of [...names].sort(([a], [b]) => byteOrder(a, b))) {
      if (count > most) {
        name = candidate;
        most = count;
      }
    }
    filers.push({
      filerId,
      officeText: newest.officeText,
      district: maDistrict(newest.officeText, newest.district),
      candidateName: name,
      electionYear: null,
    });
  }
  filers.sort((a, b) => idOrder(a.filerId, b.filerId));
  return { filers, variants };
}

/** What the item parser classifies with: the run's classifier and the columns it may read. */
export type MaReader = { readonly classifier: StateClassifier; readonly readable: MaReadable };

export type MaItemOutcome =
  | { kind: 'named'; report: MaReport; row: StateContributionRow; personalNameGuarded?: boolean }
  | {
      kind: 'individual';
      report: MaReport;
      filerId: string;
      date: string;
      amountCents: number;
      contributorClass: string;
      category: CategoryResult;
      classified: boolean;
      contributor: ContributorHash | null;
      counted: boolean;
    }
  /** A receipt that counts in the report's receipts total but is not a listed contribution. */
  | { kind: 'other_receipt'; report: MaReport; reason: string; date: string | null }
  /** A contribution dated outside the window: not a row, but its report's total holds it. */
  | { kind: 'outside'; report: MaReport }
  /** Not a row; `date` the item's, so a read counts only the window's drops. */
  | { kind: 'drop'; reason: string; date: string | null; report?: MaReport }
  | { kind: 'skip' };

/**
 * One items row of a wanted report: a contribution dated in the window is a row (an organisation's
 * by its name as filed with the classifier's proposal, guarded against personal names; an
 * individual's a total's part with no name: its name and ZIP code hashed and its employer and
 * occupation classified here, then dropped; an unclassified in-kind type a total's part with no
 * name and no category); a contribution of a late contribution report is dropped, as the
 * committee's next report repeats it; a non-contribution receipt, an unlisted 2xx receipt type, an
 * unitemised aggregate, a bank credit and any other item are dropped by reason.
 */
export function parseMaItem(
  record: readonly string[],
  cols: Columns,
  window: StateWindow,
  reports: ReadonlyMap<string, MaReport>,
  reader: MaReader = { classifier: unclassifiedStateClassifier(), readable: NOTHING_READABLE },
): MaItemOutcome {
  const report = reports.get(cell(record, cols.at('Report_ID')));
  if (report === undefined) {
    return { kind: 'skip' };
  }
  const type = cell(record, cols.at('Record_Type_ID'));
  const date = parseMaDate(cell(record, cols.at('Date')));
  if (Object.hasOwn(MA_OTHER_RECEIPTS, type)) {
    return { kind: 'other_receipt', report, reason: MA_OTHER_RECEIPTS[type] ?? type, date };
  }
  const category = Object.hasOwn(CLASSES, type) ? CLASSES[type] : undefined;
  if (category === undefined) {
    if (Object.hasOwn(MA_DROPPED_TYPES, type)) {
      return { kind: 'drop', reason: MA_DROPPED_TYPES[type] ?? 'not_receipt', date };
    }
    if (RECEIPT_TYPE.test(type)) {
      return { kind: 'other_receipt', report, reason: 'receipt_unlisted', date };
    }
    return { kind: 'drop', reason: 'not_receipt', date };
  }
  if (report.type === MA_LATE_REPORT_TYPE) {
    return { kind: 'drop', reason: 'late_report_repeat', date };
  }
  if (date === null) {
    return { kind: 'drop', reason: 'row_invalid', date, report };
  }
  if (date < window.from || date > window.to) {
    return { kind: 'outside', report };
  }
  const amountCents = centsOf(cell(record, cols.at('Amount')));
  if (amountCents === null) {
    return { kind: 'drop', reason: 'row_invalid', date, report };
  }
  if (category === 'unclassified') {
    return {
      kind: 'individual',
      report,
      filerId: report.filerId,
      date,
      amountCents,
      contributorClass: type,
      category: NO_CATEGORY,
      classified: false,
      contributor: null,
      counted: false,
    };
  }
  if (category === 'individual') {
    const { classifier, readable } = reader;
    let contributor: ContributorHash | null = null;
    if (readable.count) {
      const name = [
        optional(record, cols.at(MA_COUNT_COLUMNS.first)),
        optional(record, cols.at(MA_COUNT_COLUMNS.last)),
      ]
        .filter((part): part is string => part !== null)
        .join(' ');
      contributor =
        name === '' ? null : classifier.hash(name, optional(record, cols.at(MA_COUNT_COLUMNS.zip)));
    }
    const result = classifier.classify(
      {
        kind: 'individual',
        employer: readable.employer ? optional(record, cols.at(MA_TEXT_COLUMNS.employer)) : null,
        occupation: readable.occupation
          ? optional(record, cols.at(MA_TEXT_COLUMNS.occupation))
          : null,
      },
      contributor,
      amountCents,
    );
    return {
      kind: 'individual',
      report,
      filerId: report.filerId,
      date,
      amountCents,
      contributorClass: type,
      category: result,
      classified: true,
      contributor,
      counted: readable.count,
    };
  }
  const filed = optional(record, cols.at('Name'));
  const first = optional(record, cols.at(MA_COUNT_COLUMNS.first));
  const personalNameGuarded =
    filed !== null && (looksPersonal(filed) || looksLikePersonName(filed) || first !== null);
  const organisationName = personalNameGuarded ? null : filed;
  return {
    kind: 'named',
    report,
    personalNameGuarded,
    row: {
      filerId: report.filerId,
      reportId: report.reportId,
      date,
      amountCents,
      contributorClass: type,
      organisationName,
      industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
      contributorsCapped: null,
    },
  };
}

export type MaSpendOutcome =
  | { kind: 'row'; row: StateExpenditureRow; report: MaReport; unreadable: boolean }
  /** An expenditure dated outside the window: not a row, but its report's total holds it. */
  | { kind: 'outside'; report: MaReport }
  | { kind: 'drop'; reason: string; date: string | null }
  | { kind: 'skip' };

/**
 * One items row of a wanted report as an expenditure: a row of another record type is skipped; an
 * expenditure type never read, or one on a report that does not carry the period's own payments,
 * is dropped by reason; an expenditure dated outside the window is `outside`. A row whose date or
 * amount cannot be read is yielded marked unreadable (its date empty, or its amount not a number),
 * placed by its report's period end. The purpose text (the filer's clarified purpose, else the
 * description) goes on for the purpose lookup only, the payee's name (the clarified name, else the
 * first and last name) and ZIP code for the payee test only.
 */
export function parseMaSpendItem(
  record: readonly string[],
  cols: Columns,
  window: StateWindow,
  reports: ReadonlyMap<string, MaReport>,
): MaSpendOutcome {
  const report = reports.get(cell(record, cols.at('Report_ID')));
  if (report === undefined) {
    return { kind: 'skip' };
  }
  const type = cell(record, cols.at('Record_Type_ID'));
  const known = Object.hasOwn(MA_PURPOSE_CLASSES, type);
  if (!known && !Object.hasOwn(MA_SPEND_DROPPED, type)) {
    return { kind: 'skip' };
  }
  const date = parseMaDate(cell(record, cols.at('Date')));
  if (!known) {
    return { kind: 'drop', reason: MA_SPEND_DROPPED[type] ?? 'expense_other', date };
  }
  if (!MA_SPEND_REPORT_TYPES.has(report.type)) {
    return { kind: 'drop', reason: 'expense_report_kind', date };
  }
  const placed = date ?? report.to;
  if (placed === null) {
    return { kind: 'drop', reason: 'expense_row_invalid', date };
  }
  if (placed < window.from || placed > window.to) {
    return { kind: 'outside', report };
  }
  const amountCents = centsOf(cell(record, cols.at('Amount')));
  const clarifiedName = optional(record, cols.at('Clarified_Name'));
  const personal = [
    optional(record, cols.at('First_Name')),
    optional(record, cols.at('Name')),
  ].filter((part): part is string => part !== null);
  return {
    kind: 'row',
    report,
    unreadable: date === null || amountCents === null,
    row: {
      filerId: report.filerId,
      reportId: report.reportId,
      date: date ?? '',
      amountCents: amountCents ?? Number.NaN,
      purposeCode: type,
      purposeText:
        optional(record, cols.at('Clarified_Purpose')) ?? optional(record, cols.at('Description')),
      payeeName: clarifiedName ?? (personal.length === 0 ? null : personal.join(' ')),
      payeeEntityCode: null,
      payeeZip: optional(record, cols.at('Zip')),
    },
  };
}

/** What a window's read noted of each report for the spending lines' second source. */
export type SpendNotes = {
  /** Reports that hold an expenditure read as a row. */
  readonly kept: Set<string>;
  /** Reports that hold an expenditure dated outside the window. */
  readonly datedOutside: Set<string>;
};

export function emptySpendNotes(): SpendNotes {
  return { kept: new Set(), datedOutside: new Set() };
}

/**
 * The window's expenditure totals (D-944): per filer, each report of a kind read whose period ends
 * in the window, its expenditures total as filed (not a number when unreadable, so the run offers
 * none). A filer's totals are offered only when they count the same payments as the rows read:
 * no expenditure read lies on a report whose period ends outside the window, and no report summed
 * holds an expenditure dated outside it. Otherwise the filer yields none, counted.
 */
export function maExpenditureTotalsOf(
  reports: ReadonlyMap<string, MaReport>,
  notes: SpendNotes,
  window: StateWindow,
): { totals: StateExpenditureTotal[]; withheld: number } {
  const wanted = new Set(window.filerIds);
  const byFiler = new Map<string, MaReport[]>();
  for (const report of reports.values()) {
    if (!wanted.has(report.filerId) || !MA_SPEND_REPORT_TYPES.has(report.type)) continue;
    const list = byFiler.get(report.filerId) ?? [];
    list.push(report);
    byFiler.set(report.filerId, list);
  }
  const totals: StateExpenditureTotal[] = [];
  let withheld = 0;
  for (const filerId of [...byFiler.keys()].sort(idOrder)) {
    const list = byFiler.get(filerId) ?? [];
    const summed = list.filter((report) => inWindow(report.to, window));
    const mismatched =
      list.some((report) => notes.kept.has(report.reportId) && !inWindow(report.to, window)) ||
      summed.some((report) => notes.datedOutside.has(report.reportId));
    if (mismatched) {
      withheld += 1;
      continue;
    }
    for (const report of summed.sort((a, b) => idOrder(a.reportId, b.reportId))) {
      totals.push({
        filerId,
        reportId: report.reportId,
        periodTo: report.to ?? '',
        totalCents: report.expenditureCents ?? Number.NaN,
      });
    }
  }
  return { totals, withheld };
}

/** Why a filer's report totals are not offered for a window; the first that applies. */
export type SummaryWithheld =
  | 'other_receipts'
  | 'dated_outside'
  | 'report_kind'
  | 'report_outside'
  | 'row_invalid'
  | 'unreadable';

/** What a window's read noted of each report, for the totals check. */
export type ReportNotes = {
  /** Reports that filed a receipt that is not a contribution (including unlisted 2xx types). */
  readonly otherReceipts: Set<string>;
  /** Reports with an unlisted 2xx receipt type in the window. */
  readonly unlistedReceipts: Set<string>;
  /** Reports that hold an invalid receipt item (unreadable date or amount) in the window. */
  readonly invalidItems: Set<string>;
  /** Reports that hold a contribution dated outside the window. */
  readonly datedOutside: Set<string>;
  /** The reports of the contributions kept as rows. */
  readonly kept: Set<string>;
};

export function emptyNotes(): ReportNotes {
  return {
    otherReceipts: new Set(),
    unlistedReceipts: new Set(),
    invalidItems: new Set(),
    datedOutside: new Set(),
    kept: new Set(),
  };
}

function inWindow(date: string | null, window: StateWindow): boolean {
  return date !== null && date >= window.from && date <= window.to;
}

/**
 * The window's report summaries. A filer's summaries are offered only when its reports' receipts
 * totals count the same money as the rows read: every report of a summary kind whose period ends
 * in the window files no receipt but contributions, no unreadable figures or items, and no
 * contribution dated outside the window, and every contribution kept is on such a report. Each
 * such report yields its receipts total (plus in-kind total) and its unitemised receipts as filed.
 * Otherwise the filer yields none, counted by reason.
 */
export function maSummariesOf(
  reports: ReadonlyMap<string, MaReport>,
  notes: ReportNotes,
  window: StateWindow,
): { rows: StateSummaryRow[]; withheld: Record<string, number> } {
  const wanted = new Set(window.filerIds);
  const byFiler = new Map<string, MaReport[]>();
  for (const report of reports.values()) {
    if (!wanted.has(report.filerId)) {
      continue;
    }
    const list = byFiler.get(report.filerId) ?? [];
    list.push(report);
    byFiler.set(report.filerId, list);
  }
  const rows: StateSummaryRow[] = [];
  const withheld: Record<string, number> = {};
  for (const filerId of [...byFiler.keys()].sort(idOrder)) {
    const list = byFiler.get(filerId) ?? [];
    const summaries = list.filter(
      (report) => MA_SUMMARY_REPORT_TYPES.has(report.type) && inWindow(report.to, window),
    );
    const summaryIds = new Set(summaries.map((report) => report.reportId));
    let reason: SummaryWithheld | null = null;
    for (const report of list) {
      if (notes.invalidItems.has(report.reportId)) {
        reason = 'row_invalid';
        break;
      }
      if (notes.unlistedReceipts.has(report.reportId)) {
        reason = 'other_receipts';
        break;
      }
      if (!notes.kept.has(report.reportId) || summaryIds.has(report.reportId)) {
        continue;
      }
      reason = MA_SUMMARY_REPORT_TYPES.has(report.type) ? 'report_outside' : 'report_kind';
      break;
    }
    for (const report of summaries) {
      if (reason !== null) break;
      if (notes.otherReceipts.has(report.reportId)) reason = 'other_receipts';
      else if (notes.datedOutside.has(report.reportId)) reason = 'dated_outside';
      else if (
        report.receiptsCents === null ||
        report.unitemisedUnreadable ||
        report.inKindUnreadable
      ) {
        reason = 'unreadable';
      }
    }
    if (reason !== null) {
      bump(withheld, reason);
      continue;
    }
    for (const report of summaries.sort((a, b) => idOrder(a.reportId, b.reportId))) {
      const to = report.to ?? '';
      const from = report.from !== null && report.from <= to ? report.from : to;
      rows.push({
        filerId,
        reportId: report.reportId,
        periodFrom: from,
        periodTo: to,
        contributionsCents: (report.receiptsCents ?? 0) + (report.inKindCents ?? 0),
        unitemisedCents: report.unitemisedCents,
      });
    }
  }
  return { rows, withheld };
}

/**
 * Filed four-figure reports for the window's filers (DN-230): opening cash (`Start_Balance`),
 * raised (`Receipts_Total`), spent (`Expenditures_Total`), and closing cash (`End_Balance`) with
 * covered period and filing date, excluding superseded amended reports and holding any report
 * whose four figures do not balance (`opening + raised - spent !== closing`).
 */
export function maFiledReportsOf(
  reports: ReadonlyMap<string, MaReport>,
  window: StateWindow,
): {
  readonly raw: StateFiledReport[];
  readonly reports: StateFiledReport[];
  readonly held: HeldFiledReport[];
  readonly superseded: number;
} {
  const wanted = new Set(window.filerIds);
  const raw: StateFiledReport[] = [];
  for (const report of reports.values()) {
    if (!wanted.has(report.filerId)) continue;
    if (!MA_SPEND_REPORT_TYPES.has(report.type) && !MA_SUMMARY_REPORT_TYPES.has(report.type)) {
      continue;
    }
    if (!inWindow(report.to, window) || report.to === null) continue;
    if (report.receiptsCents === null || report.expenditureCents === null) continue;
    const from = report.from !== null && report.from <= report.to ? report.from : report.to;
    raw.push({
      filerId: report.filerId,
      reportId: report.reportId,
      amendsReportId: report.amendsReportId,
      periodFrom: from,
      periodTo: report.to,
      reportDate: report.filed !== '' ? report.filed : report.to,
      openingCashCents: report.startBalanceCents ?? null,
      raisedCents: report.receiptsCents,
      spentCents: report.expenditureCents,
      closingCashCents: report.endBalanceCents ?? null,
      loansIncludedInRaised: true,
      carryForwardIncludedInRaised: false,
      sourceUrl: maOcpfProfile.reportUrl(report.reportId, report.filerId),
    });
  }
  const { valid, held, superseded } = validateFiledReports(raw);
  return { raw, reports: valid, held, superseded };
}

/** The years whose zips hold the window's items: its own, and the next for receipts deposited late, never after `today`. */
export function maWindowYears(window: StateWindow, today: string): number[] {
  const first = Number.parseInt(window.from.slice(0, 4), 10);
  const last = Math.min(
    Number.parseInt(window.to.slice(0, 4), 10) + 1,
    Number.parseInt(today.slice(0, 4), 10),
  );
  const years: number[] = [];
  for (let year = first; year <= last; year += 1) {
    years.push(year);
  }
  return years;
}

/** The years the filer list reads: the year before `today`'s and its own. */
export function maFilerYears(today: string): number[] {
  const year = Number.parseInt(today.slice(0, 4), 10);
  return [year - 1, year];
}

// ---------------------------------------------------------------------------------------------
// Streaming the zips

/** Each line of a tab-separated member split on tabs, header first. */
export async function* tsvRecords(entry: Readable): AsyncIterable<readonly string[]> {
  const lines = createInterface({ input: entry, crlfDelay: Infinity });
  for await (const line of lines) {
    if (line === '') {
      continue;
    }
    yield line.split('\t');
  }
}

type TsvCounts = { malformed: number };

/**
 * The records of one member: `onHeader` sees the header first and returns the column it lacks,
 * or null; a lacking column ends the read with that column. A line whose field count is not the
 * header's (a text field broken over lines) is counted and skipped.
 */
async function readMember(
  entry: Readable,
  counts: TsvCounts,
  onHeader: (header: readonly string[]) => string | null,
  onRecord: (record: readonly string[]) => void,
): Promise<string | null> {
  let width = -1;
  for await (const record of tsvRecords(entry)) {
    if (width < 0) {
      width = record.length;
      const missing = onHeader(record);
      if (missing !== null) {
        entry.destroy();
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
  return null;
}

/**
 * `readZipSequential` over a response body. A body that fails (an idle timeout, a reset) ends the
 * member being read with the same error, so no reader is left waiting on a member that never ends.
 */
export async function readMaZip(
  body: Readable,
  onEntry: (name: string, open: () => Readable) => Promise<ZipEntryAction>,
): Promise<{ entries: number; stopped: boolean }> {
  const reading: { entry: Readable | null } = { entry: null };
  const onError = (error: Error): void => {
    reading.entry?.destroy(error);
  };
  body.on('error', onError);
  try {
    return await readZipSequential(body, (name, open) =>
      onEntry(name, () => {
        reading.entry = open();
        return reading.entry;
      }),
    );
  } finally {
    body.off('error', onError);
  }
}

/** The UTC date of an HTTP date header; null when absent or unreadable. */
function headerDate(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

function refusal(result: Exclude<StreamResult, { kind: 'streamed' }>): Error {
  switch (result.kind) {
    case 'disallowed':
      return new MaSourceRefused(MA_DATASET_ID, result.reason);
    case 'challenge':
      return new MaSourceRefused(MA_DATASET_ID, 'challenge');
    case 'error':
      return new MaFetchFailed(result.reason);
    case 'not_modified':
      return new MaFetchFailed('not_modified');
  }
}

export type MaAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
};

type MaOcpfAdapter = StateMoneyAdapter &
  Required<Pick<StateMoneyAdapter, 'expenditures' | 'expenditureTotals'>> & {
    report(): AdapterReport;
  };

/** What one read of a window gave for its spending lines. */
type SpendRead = {
  readonly rows: StateExpenditureRow[];
  readonly totals: StateExpenditureTotal[];
  rowsServed: boolean;
  totalsServed: boolean;
};

/** A member reader of one zip: it reads the member and returns the column its header lacked, or null. */
type MemberReader = (open: () => Readable) => Promise<string | null>;

function windowKey(window: StateWindow): string {
  return `${window.rule}|${String(window.cycle)}|${window.from}|${window.to}|${window.chamber ?? ''}|${window.filerIds.join(',')}`;
}

/** One fresh `ma-ocpf` adapter: it remembers its header checks, counts and the summaries it read. */
export function makeMaOcpfAdapter(deps: MaAdapterDeps = {}): MaOcpfAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const runClassifier = deps.classifier ?? unclassifiedStateClassifier();
  const tally = new CategoryCentsTally();
  let entry: Promise<SourceEntry | null> | null = null;
  const unrecordedLogged = new Set<string>();
  let today: string | null = null;
  let edition: string | null = null;
  let sourceUrl: string | null = null;
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;
  let filerList: StateFiler[] | null = null;
  /** The summaries a contributions pass read with the items, by window. */
  const summaryCache = new Map<string, StateSummaryRow[]>();
  /** The filed four-figure reports a contributions pass read, by window. */
  const filedReportCache = new Map<string, StateFiledReport[]>();
  /** The expenditures and their totals a contributions pass read with the items, by window. */
  const spendCache = new Map<string, SpendRead>();

  const sourceEntry = (): Promise<SourceEntry | null> => {
    entry ??= loadRegister().then((all) => all.find((item) => item.id === MA_DATASET_ID) ?? null);
    return entry;
  };

  const recordedColumns = async (member: string): Promise<readonly string[] | null> =>
    (await sourceEntry())?.files?.find((file) => file.name === member)?.columns ?? null;

  /** The recorded header check of one member: each column read is in its recorded columns. */
  const checkRecorded = async (
    ctx: RunContext,
    member: string,
    columns: readonly string[],
  ): Promise<void> => {
    const recorded = await recordedColumns(member);
    if (recorded === null) {
      if (!unrecordedLogged.has(member)) {
        unrecordedLogged.add(member);
        ctx.log.info('ma_ocpf_cf.fields_unrecorded', { dataset: MA_DATASET_ID, file: member });
      }
      return;
    }
    const listed = new Set(recorded);
    for (const column of columns) {
      if (!listed.has(column)) {
        throw new MaFieldsChanged(MA_DATASET_ID, column);
      }
    }
  };

  /**
   * One year's zip through the fetcher, reading the named members in the order given and stopping
   * once each was read; nothing is stored. A member met before the one it needs fails the read.
   * The current year's zip answered 404 (not yet published) reads as an empty year.
   */
  const stream = async (
    ctx: RunContext,
    year: number,
    readers: readonly (readonly [string, MemberReader])[],
  ): Promise<{ entries: number; absent: boolean }> => {
    today = ctx.today;
    requests += 1;
    const url = maOcpfCfZipUrl(year);
    const failure: { error: Error | null } = { error: null };
    let next = 0;
    let entries = 0;
    const result = await ctx.fetcher.stream(
      { url, class: 'dataset', maxBytes: MA_ZIP_MAX_BYTES },
      async (body, meta) => {
        if (meta.status < 200 || meta.status > 299) {
          failure.error = new MaFetchFailed(`status ${String(meta.status)}`);
          return 'abort';
        }
        const date = headerDate(meta.lastModified);
        if (date !== null && (edition === null || date > edition)) {
          edition = date;
        }
        if (sourceUrl === null || url > sourceUrl) {
          sourceUrl = url;
        }
        try {
          const outcome = await readMaZip(body, async (name, open) => {
            const at = readers.findIndex(([member]) => member === name);
            if (at < 0) {
              return 'skip';
            }
            if (at !== next) {
              failure.error = new MaOcpfError('member_order');
              return 'stop';
            }
            const missing = await (readers[at]?.[1] ?? (() => Promise.resolve(null)))(open);
            if (missing !== null) {
              failure.error = new MaFieldsChanged(MA_DATASET_ID, missing);
              return 'stop';
            }
            next += 1;
            return next === readers.length ? 'stop' : 'consume';
          });
          entries = outcome.entries;
          return outcome.stopped ? 'abort' : 'done';
        } catch (error) {
          failure.error = error instanceof Error ? error : new MaFetchFailed('consumer');
          return 'abort';
        }
      },
    );
    if (failure.error !== null) {
      throw failure.error;
    }
    if (
      result.kind === 'error' &&
      result.reason === 'http_status' &&
      result.status === 404 &&
      String(year) === ctx.today.slice(0, 4)
    ) {
      ctx.log.info('ma_ocpf_cf.year_absent', { dataset: MA_DATASET_ID, year });
      return { entries: 0, absent: true };
    }
    if (result.kind !== 'streamed') {
      throw refusal(result);
    }
    if (result.status < 200 || result.status > 299) {
      throw new MaFetchFailed(`status ${String(result.status)}`);
    }
    if (next !== readers.length) {
      throw new MaOcpfError('member_missing');
    }
    return { entries, absent: false };
  };

  /** The reports member's reader: every House and Senate report `keep` accepts, into `into`. */
  const reportsReader =
    (counts: TsvCounts, into: Map<string, MaReport>, keep: (report: MaReport) => boolean) =>
    async (open: () => Readable): Promise<string | null> => {
      let cols: Columns | null = null;
      return readMember(
        open(),
        counts,
        (header) => {
          cols = columnsOf(header, MA_REPORT_COLUMNS);
          return cols.missing;
        },
        (record) => {
          if (cols === null) {
            return;
          }
          const outcome = parseMaReport(record, cols);
          if (outcome.kind === 'drop') {
            bump(dropped, outcome.reason);
          } else if (outcome.kind === 'report' && keep(outcome.report)) {
            into.set(outcome.report.reportId, outcome.report);
          }
        },
      );
    };

  const readFilers = async (ctx: RunContext): Promise<StateFiler[]> => {
    if (filerList !== null) {
      return filerList;
    }
    await checkRecorded(ctx, MA_REPORTS_MEMBER, MA_REPORT_COLUMNS);
    const started = performance.now();
    const counts: TsvCounts = { malformed: 0 };
    const reports = new Map<string, MaReport>();
    for (const year of maFilerYears(ctx.today)) {
      await stream(ctx, year, [[MA_REPORTS_MEMBER, reportsReader(counts, reports, () => true)]]);
    }
    bump(dropped, 'malformed_line', counts.malformed);
    const superseded = new Set<string>();
    for (const report of reports.values()) {
      if (report.amendsReportId !== null) {
        superseded.add(report.amendsReportId);
      }
    }
    const active = [...reports.values()].filter((report) => !superseded.has(report.reportId));
    const built = maFilersOf(active);
    filerList = built.filers;
    ctx.log.info('ma_ocpf_cf.filers', {
      dataset: MA_DATASET_ID,
      reports: active.length,
      filers: built.filers.length,
      variants: built.variants,
      seconds: Math.round((performance.now() - started) / 1000),
    });
    return filerList;
  };

  /**
   * The window's items of its filers' reports, the reports' summaries, and the filers'
   * expenditures with their reports' totals, from each year's zip. Years are streamed newest first
   * so an amendment filed in a later year suppresses the original report before its items are read.
   */
  const readWindow = async (
    ctx: RunContext,
    window: StateWindow,
    counting: boolean,
  ): Promise<{
    rows: StateContributionRow[];
    summaries: StateSummaryRow[];
    filedReports: StateFiledReport[];
    spend: SpendRead;
  }> => {
    await checkRecorded(ctx, MA_REPORTS_MEMBER, MA_REPORT_COLUMNS);
    await checkRecorded(ctx, MA_ITEMS_MEMBER, [...MA_ITEM_COLUMNS, ...MA_SPEND_COLUMNS]);
    const recorded = await recordedColumns(MA_ITEMS_MEMBER);
    const wanted = new Set(window.filerIds);
    const classifier = counting ? runClassifier : unclassifiedStateClassifier();
    const started = performance.now();
    const counts: TsvCounts = { malformed: 0 };
    const reports = new Map<string, MaReport>();
    const supersededIds = new Set<string>();
    const notes = emptyNotes();
    const namedByYear: StateContributionRow[][] = [];
    let personalNameGuarded = 0;
    const sums = new IndividualSums(counting ? tally : new CategoryCentsTally(), idOrder);
    const drops: Record<string, number> = {};
    let rows = 0;
    let windowDuplicates = 0;
    const spendNotes = emptySpendNotes();
    const spendRowsByYear: StateExpenditureRow[][] = [];
    const spendDrops: Record<string, number> = {};
    let spendUnreadable = 0;
    for (const year of [...maWindowYears(window, ctx.today)].reverse()) {
      const yearReports = new Map<string, MaReport>();
      const yearNamed: StateContributionRow[] = [];
      const yearSpendRows: StateExpenditureRow[] = [];
      await stream(ctx, year, [
        [
          MA_REPORTS_MEMBER,
          async (open) => {
            const missing = await reportsReader(counts, yearReports, (r) => wanted.has(r.filerId))(
              open,
            );
            for (const report of yearReports.values()) {
              if (report.amendsReportId !== null) {
                supersededIds.add(report.amendsReportId);
              }
            }
            return missing;
          },
        ],
        [
          MA_ITEMS_MEMBER,
          async (open) => {
            let cols: Columns | null = null;
            let reader: MaReader = { classifier, readable: NOTHING_READABLE };
            return readMember(
              open(),
              counts,
              (header) => {
                cols = columnsOf(header, [...MA_ITEM_COLUMNS, ...MA_SPEND_COLUMNS]);
                reader = {
                  classifier,
                  readable: maReadable(
                    header.map((c) => unquote(c)),
                    recorded,
                  ),
                };
                return cols.missing;
              },
              (record) => {
                if (cols === null) {
                  return;
                }
                const reportId = cell(record, cols.at('Report_ID'));
                const report = yearReports.get(reportId);
                if (report !== undefined && supersededIds.has(reportId)) {
                  const type = cell(record, cols.at('Record_Type_ID'));
                  const date = parseMaDate(cell(record, cols.at('Date')));
                  if (
                    Object.hasOwn(CLASSES, type) &&
                    report.type !== MA_LATE_REPORT_TYPE &&
                    (date === null || inWindow(date, window))
                  ) {
                    rows += 1;
                    windowDuplicates += 1;
                    bump(drops, 'superseded_amendment');
                  }
                  if (
                    Object.hasOwn(MA_PURPOSE_CLASSES, type) &&
                    MA_SPEND_REPORT_TYPES.has(report.type) &&
                    (date === null || inWindow(date, window))
                  ) {
                    bump(spendDrops, 'expense_superseded_amendment');
                  }
                  return;
                }
                const spend = parseMaSpendItem(record, cols, window, yearReports);
                switch (spend.kind) {
                  case 'skip':
                    break;
                  case 'outside':
                    spendNotes.datedOutside.add(spend.report.reportId);
                    break;
                  case 'drop':
                    if (spend.date === null || inWindow(spend.date, window)) {
                      bump(spendDrops, spend.reason);
                    }
                    break;
                  case 'row':
                    spendNotes.kept.add(spend.report.reportId);
                    if (spend.unreadable) spendUnreadable += 1;
                    yearSpendRows.push(spend.row);
                    break;
                }
                // Every item is read as a receipt too: an expenditure counts there as `not_receipt`.
                const outcome = parseMaItem(record, cols, window, yearReports, reader);
                switch (outcome.kind) {
                  case 'skip':
                    return;
                  case 'outside':
                    notes.datedOutside.add(outcome.report.reportId);
                    return;
                  case 'other_receipt':
                    notes.otherReceipts.add(outcome.report.reportId);
                    if (
                      outcome.reason === 'receipt_unlisted' &&
                      outcome.report.type !== MA_LATE_REPORT_TYPE &&
                      (inWindow(outcome.date, window) ||
                        (outcome.date === null &&
                          (inWindow(outcome.report.to, window) || outcome.report.to === null)))
                    ) {
                      notes.unlistedReceipts.add(outcome.report.reportId);
                    }
                    if (
                      inWindow(outcome.date, window) ||
                      (outcome.reason === 'receipt_unlisted' &&
                        outcome.date === null &&
                        inWindow(outcome.report.to, window))
                    ) {
                      rows += 1;
                      bump(drops, outcome.reason);
                    }
                    return;
                  case 'drop':
                    if (outcome.reason === 'row_invalid') {
                      rows += 1;
                      bump(drops, outcome.reason);
                      if (
                        outcome.report !== undefined &&
                        outcome.report.type !== MA_LATE_REPORT_TYPE &&
                        (outcome.date !== null ||
                          inWindow(outcome.report.to, window) ||
                          outcome.report.to === null)
                      ) {
                        notes.invalidItems.add(outcome.report.reportId);
                      }
                    } else if (inWindow(outcome.date, window)) {
                      rows += 1;
                      bump(drops, outcome.reason);
                    }
                    return;
                  case 'named':
                    rows += 1;
                    notes.kept.add(outcome.report.reportId);
                    if (outcome.personalNameGuarded) {
                      personalNameGuarded += 1;
                    }
                    yearNamed.push(outcome.row);
                    return;
                  case 'individual':
                    rows += 1;
                    notes.kept.add(outcome.report.reportId);
                    sums.add({
                      filerId: outcome.filerId,
                      contributorClass: outcome.contributorClass,
                      reportId: outcome.report.reportId,
                      date: outcome.date,
                      amountCents: outcome.amountCents,
                      category: outcome.category,
                      classified: outcome.classified,
                      contributor: outcome.contributor,
                      counted: outcome.counted,
                    });
                    return;
                }
              },
            );
          },
        ],
      ]);
      namedByYear.push(yearNamed);
      spendRowsByYear.push(yearSpendRows);
      for (const [id, report] of yearReports) {
        if (!supersededIds.has(id)) {
          reports.set(id, report);
        }
      }
    }
    const named = namedByYear.reverse().flat();
    const spendRows = spendRowsByYear.reverse().flat();
    for (const id of supersededIds) {
      reports.delete(id);
    }
    const summaries = maSummariesOf(reports, notes, window);
    const spendTotals = maExpenditureTotalsOf(reports, spendNotes, window);
    const filed = maFiledReportsOf(reports, window);
    if (counting) {
      rowsRead += rows;
      duplicatesRemoved += windowDuplicates;
      for (const [reason, count] of Object.entries(drops)) {
        bump(dropped, reason, count);
      }
      for (const [reason, count] of Object.entries(spendDrops)) {
        bump(dropped, reason, count);
      }
      bump(dropped, 'malformed_line', counts.malformed);
      bump(dropped, 'organisation_name_personal', personalNameGuarded);
      let unnamed = 0;
      for (const row of named) {
        if (row.organisationName === null) {
          unnamed += 1;
        }
      }
      bump(dropped, 'entity_unnamed', Math.max(0, unnamed - personalNameGuarded));
    }
    ctx.log.info('ma_ocpf_cf.pass', {
      dataset: MA_DATASET_ID,
      cycle: window.cycle,
      reports: reports.size,
      rows_read: rows,
      summaries: summaries.rows.length,
      summaries_withheld: summaries.withheld,
      seconds: Math.round((performance.now() - started) / 1000),
    });
    ctx.log.info('ma_ocpf_cf.expenditures', {
      dataset: MA_DATASET_ID,
      cycle: window.cycle,
      rows_kept: spendRows.length,
      rows_unreadable: spendUnreadable,
      totals: spendTotals.totals.length,
      totals_withheld: spendTotals.withheld,
    });
    return {
      rows: [...named, ...sums.rows()],
      summaries: summaries.rows,
      filedReports: filed.raw,
      spend: {
        rows: spendRows,
        totals: spendTotals.totals,
        rowsServed: false,
        totalsServed: false,
      },
    };
  };

  /** The window's spending read: the one a contributions pass kept, else one more read. */
  const spendingOf = async (ctx: RunContext, window: StateWindow): Promise<SpendRead> => {
    if (window.rule !== 'two_year_dated') {
      throw new MaOcpfError('window_rule_unsupported');
    }
    const key = windowKey(window);
    const cached = spendCache.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const { spend } = await readWindow(ctx, window, false);
    spendCache.set(key, spend);
    return spend;
  };

  /** Forgets a window's spending once both its rows and its totals have been served. */
  const release = (window: StateWindow, read: SpendRead): void => {
    if (read.rowsServed && read.totalsServed) {
      spendCache.delete(windowKey(window));
    }
  };

  const adapter: MaOcpfAdapter = {
    id: 'ma-ocpf',
    state: 'MA',

    async *filers(ctx) {
      yield* await readFilers(ctx);
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new MaOcpfError('window_rule_unsupported');
      }
      const { rows, summaries, filedReports, spend } = await readWindow(ctx, window, true);
      summaryCache.set(windowKey(window), summaries);
      filedReportCache.set(windowKey(window), filedReports);
      spendCache.set(windowKey(window), spend);
      yield* rows;
    },

    async *filedReports(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new MaOcpfError('window_rule_unsupported');
      }
      const key = windowKey(window);
      const cached = filedReportCache.get(key);
      if (cached !== undefined) {
        filedReportCache.delete(key);
        yield* cached;
        return;
      }
      yield* (await readWindow(ctx, window, false)).filedReports;
    },

    async *expenditures(ctx, window) {
      const read = await spendingOf(ctx, window);
      read.rowsServed = true;
      release(window, read);
      yield* read.rows;
    },

    async *expenditureTotals(ctx, window) {
      const read = await spendingOf(ctx, window);
      read.totalsServed = true;
      release(window, read);
      yield* read.totals;
    },

    async *summaries(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new MaOcpfError('window_rule_unsupported');
      }
      const key = windowKey(window);
      const cached = summaryCache.get(key);
      if (cached !== undefined) {
        summaryCache.delete(key);
        yield* cached;
        return;
      }
      yield* (await readWindow(ctx, window, false)).summaries;
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        datasets[MA_DATASET_ID] = {
          edition: edition ?? today,
          downloaded_on: today,
          source_url: sourceUrl ?? maOcpfCfZipUrl(Number.parseInt(today.slice(0, 4), 10)),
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

export const maOcpfEntry: StateAdapterEntry = {
  id: 'ma-ocpf',
  state: 'MA',
  profile: maOcpfProfile,
  create: (classifier) => makeMaOcpfAdapter({ classifier }),
};
