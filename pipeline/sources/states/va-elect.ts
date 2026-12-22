// Virginia Department of Elections campaign finance (PIPE-money-state-va): the `va-elect` state
// funding adapter. It reads the monthly report index (`Report.csv`) by its named columns only, so a
// filer's phone, email and address are never read; it turns each candidate campaign committee's
// free-text office and district labels into a chamber and a district by majority and recency, keeps
// the latest amendment of each report period, and reads the Schedule A rows of a window's reports:
// organisations by name, individuals only as in-memory totals per filer, class and category, the
// name and ZIP code hashed and the employer and occupation (where the recorded header names them)
// classified inside the row reader, then dropped (12b invariant 6; D-946). It reads the Schedule D
// expenditures of the same reports (PIPE-money-state step 4b): the item or service paid for goes to
// the run's purpose lookup only, a payee is named only when the schedule flags it as no individual,
// and an individual payee's name and ZIP code go to the run's in-memory count only. Every file is
// streamed through the fetcher and parsed in memory; nothing is stored (INV-75, INV-86).
// A statewide campaign's office label is read as a statewide office by the same majority and
// recency.
import { Transform } from 'node:stream';
import type { Readable } from 'node:stream';
import { parse } from 'csv-parse';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import type { ContributorHash } from '../../money/categories/classify.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  countColumnReadable,
  organisationProposal,
  textColumnReadable,
  unclassifiedStateClassifier,
} from '../../money/state/rows-individuals.ts';
import { STATE_MONEY_FIRST_YEAR } from '../../money/state/scope.ts';
import type {
  AdapterReport,
  Chamber,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateExpenditureRow,
  StateFiler,
  StateMoneyAdapter,
  StateWindow,
} from '../../money/state/types.ts';

export const VA_CF_BASE = 'https://apps.elections.virginia.gov/SBE_CSV/CF/';
export const VA_DATASET_ID = 'va-elect-cf';
export const SOURCE_IDS = ['va-elect-cf'] as const;

const MONTH = /^(\d{4})_(\d{2})$/u;
const REPORT_ID = /^[0-9]{1,12}$/u;
const COMMITTEE_CODE = /^[A-Za-z0-9._:-]{1,64}$/u;

export type VaMonthFile = 'Report.csv' | 'ScheduleA.csv' | 'ScheduleD.csv';

/** One file of a monthly folder. */
export function vaFileUrl(month: string, file: VaMonthFile): string {
  if (!MONTH.test(month)) {
    throw new RangeError('a month folder is YYYY_MM');
  }
  return `${VA_CF_BASE}${month}/${file}`;
}

/** The Department's page of one report; null for a report id that is not 1 to 12 digits. */
export function vaReportUrl(reportId: string): string | null {
  return REPORT_ID.test(reportId)
    ? `https://cfreports.elections.virginia.gov/Report/Index/${reportId}`
    : null;
}

/** Months after a window's end whose folders can still hold its reports. */
export const VA_SCHEDULE_A_TAIL_MONTHS = 3;
/**
 * The regular election years of each chamber and of the statewide offices (governor, lieutenant
 * governor, attorney general): the anchor plus a multiple of the interval.
 */
export const VA_ELECTIONS = {
  house: { anchor: 2025, every: 2 },
  senate: { anchor: 2023, every: 4 },
  statewide: { anchor: 2025, every: 4 },
} as const;
/** The statewide offices' term, in years. */
export const VA_STATEWIDE_TERM_YEARS = 4;

/**
 * The free-text `OfficeSought` spellings of the three statewide offices, as normalised by
 * `vaOfficeKey`, and the office type each names (STATE_SCOPE_STATEWIDE_TYPES).
 */
export const VA_STATEWIDE_SPELLINGS: Readonly<Record<string, string>> = {
  GOVERNOR: 'governor',
  GOV: 'governor',
  'LIEUTENANT GOVERNOR': 'statewide-executive-other',
  'LIEUTENANT GOV': 'statewide-executive-other',
  'LIEUT GOVERNOR': 'statewide-executive-other',
  'LT GOVERNOR': 'statewide-executive-other',
  'LT GOV': 'statewide-executive-other',
  'ATTORNEY GENERAL': 'attorney-general',
  'ATTY GENERAL': 'attorney-general',
  'ATTY GEN': 'attorney-general',
};
export const VA_CANDIDATE_COMMITTEE = 'Candidate Campaign Committee';
/** The only columns of `Report.csv` this adapter reads. */
export const VA_REPORT_COLUMNS = [
  'ReportId',
  'CommitteeCode',
  'CommitteeName',
  'CandidateName',
  'CommitteeType',
  'OfficeSought',
  'District',
  'StartDate',
  'EndDate',
  'AmendmentCount',
] as const;
/** The only columns of `ScheduleA.csv` this adapter reads. */
export const VA_SCHEDULE_A_COLUMNS = [
  'ReportId',
  'IsIndividual',
  'LastOrCompanyName',
  'TransactionDate',
  'Amount',
] as const;
/** An individual's given name and ZIP code: hashed with `LastOrCompanyName` to count contributors. */
export const VA_COUNT_COLUMNS = { first: 'FirstName', zip: 'ZipCode' } as const;
/** An individual's employer and occupation: read for the classifier only where recorded. */
export const VA_TEXT_COLUMNS = {
  employer: 'NameOfEmployer',
  occupation: 'OccupationOrTypeOfBusiness',
} as const;

/** The columns of `ScheduleD.csv` (expenditures) a read needs: the same names as Schedule A's. */
export const VA_SCHEDULE_D_COLUMNS = [
  'ReportId',
  'LastOrCompanyName',
  'TransactionDate',
  'Amount',
] as const;
/**
 * The columns of `ScheduleD.csv` read where its header holds them: the payee's individual flag (its
 * entity code), an individual's given name and ZIP code (the in-memory count only) and the item or
 * service paid for (the purpose lookup only). Without the flag every payee counts as an individual;
 * without the item every row is uncoded and unmapped.
 */
export const VA_SCHEDULE_D_OPTIONAL = {
  entity: 'IsIndividual',
  first: 'FirstName',
  zip: 'ZipCode',
  item: 'ItemOrService',
} as const;

/** Which optional columns of a `ScheduleA.csv` header a read may take. */
export type VaReadable = {
  readonly count: boolean;
  readonly employer: boolean;
  readonly occupation: boolean;
};

/** The optional columns of a `ScheduleA.csv` header the run may read, against the recorded fields. */
export function vaReadable(
  header: readonly string[],
  recorded: readonly string[] | null,
): VaReadable {
  const present = new Set(header);
  return {
    count:
      countColumnReadable(VA_COUNT_COLUMNS.first, present, recorded) &&
      countColumnReadable(VA_COUNT_COLUMNS.zip, present, recorded),
    employer: textColumnReadable(VA_TEXT_COLUMNS.employer, present, recorded),
    occupation: textColumnReadable(VA_TEXT_COLUMNS.occupation, present, recorded),
  };
}

const NOTHING_READABLE: VaReadable = { count: false, employer: false, occupation: false };

/** One monthly file is at most this large. */
const VA_MAX_BYTES = 200_000_000;

const TERM_YEARS: Readonly<Record<Chamber, number>> = { house: 2, senate: 4 };

// ---------------------------------------------------------------------------------------------
// Errors

/** A column this adapter reads is missing from a file's header or from the recorded header. */
export class VaFieldsChanged extends Error {
  override readonly name = 'VaFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

/** The host refused the request (a disallowed answer or a challenge); nothing is retried. */
export class VaSourceRefused extends Error {
  override readonly name = 'VaSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** A month folder before the current month answered 404. */
export class VaFolderMissing extends Error {
  override readonly name = 'VaFolderMissing';
  readonly reason = 'folder_missing';
  readonly month: string;

  constructor(month: string) {
    super(`folder_missing: ${month}`);
    this.month = month;
  }
}

/** A request failed after the fetcher's own retries (a 503 that outlasted them, a timeout). */
export class VaFetchFailed extends Error {
  override readonly name = 'VaFetchFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`fetch_failed: ${reason}`);
    this.reason = reason;
  }
}

/** A window whose rule is not election_cycle_by_chamber. */
export class VaWindowRuleUnsupported extends Error {
  override readonly name = 'VaWindowRuleUnsupported';
  readonly reason = 'window_rule_unsupported';

  constructor(rule: string) {
    super(`window_rule_unsupported: ${rule}`);
  }
}

/** A value that drops its row as row_invalid. */
class RowInvalid extends Error {
  override readonly name = 'RowInvalid';

  constructor() {
    super('row_invalid');
  }
}

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Report ids compared as numbers: the longer is greater, then byte order. */
function reportOrder(a: string, b: string): number {
  return a.length === b.length ? byteOrder(a, b) : a.length - b.length;
}

function calendarDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1) {
    return null;
  }
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > days) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const ISO_HEAD = /^(\d{4})-(\d{2})-(\d{2})$/u;
const US_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u;

/**
 * A source date as YYYY-MM-DD: text whose first ten characters are YYYY-MM-DD, or whose first token
 * is M/D/YYYY or MM/DD/YYYY (a time after a space is ignored). Empty is null; any other form, or an
 * impossible date, throws `row_invalid`.
 */
export function parseSourceDate(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed === '') {
    return null;
  }
  const iso = ISO_HEAD.exec(trimmed.slice(0, 10));
  if (iso !== null) {
    const date = calendarDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    if (date === null) {
      throw new RowInvalid();
    }
    return date;
  }
  const us = US_DATE.exec(trimmed.split(/\s+/u)[0] ?? '');
  if (us !== null) {
    const date = calendarDate(Number(us[3]), Number(us[1]), Number(us[2]));
    if (date === null) {
      throw new RowInvalid();
    }
    return date;
  }
  throw new RowInvalid();
}

/** Trims, removes one leading `$` and every comma between two digits; parseCents reads the result. */
export function cleanAmount(text: string): string {
  let value = text.trim();
  if (value.startsWith('$')) {
    value = value.slice(1);
  }
  return value.replace(/(?<=\d),(?=\d)/gu, '');
}

function monthParts(date: string): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})-\d{2}$/u.exec(date);
  if (match === null) {
    throw new RangeError('a date is YYYY-MM-DD');
  }
  return { year: Number(match[1]), month: Number(match[2]) };
}

/** The month folders from one date to another, both included, ascending (`YYYY_MM`). */
export function monthsBetween(from: string, to: string): string[] {
  const start = monthParts(from);
  const end = monthParts(to);
  const out: string[] = [];
  let { year, month } = start;
  while (year < end.year || (year === end.year && month <= end.month)) {
    out.push(`${String(year)}_${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return out;
}

/** The date `months` months after `date`, the day held to the month's last day. */
function plusMonths(date: string, months: number): string {
  const { year, month } = monthParts(date);
  const day = Number(date.slice(8, 10));
  const index = year * 12 + (month - 1) + months;
  const nextYear = Math.floor(index / 12);
  const nextMonth = (index % 12) + 1;
  const last = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  return calendarDate(nextYear, nextMonth, Math.min(day, last)) ?? date;
}

function monthOf(date: string): string {
  return `${date.slice(0, 4)}_${date.slice(5, 7)}`;
}

/**
 * A free-text office label as the spellings table reads it: upper case, every run of characters
 * other than letters and digits one space, and a trailing `OF VIRGINIA`, `VIRGINIA` or `OF THE
 * COMMONWEALTH` dropped.
 */
export function vaOfficeKey(text: string | null): string {
  return (text ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/gu, ' ')
    .trim()
    .replace(/\s+(OF\s+)?(VIRGINIA|VA|THE\s+COMMONWEALTH)$/u, '');
}

/** The statewide office type a free-text office label names; null for any other office. */
export function vaStatewideOfficeOf(text: string | null): string | null {
  const key = vaOfficeKey(text);
  return Object.hasOwn(VA_STATEWIDE_SPELLINGS, key) ? (VA_STATEWIDE_SPELLINGS[key] ?? null) : null;
}

export type VaOfficeClass = 'house' | 'senate' | 'statewide' | 'other' | 'blank';

/** The office class of a free-text office label; the source's flags are never read. */
export function classifyVaOffice(text: string | null): VaOfficeClass {
  const trimmed = (text ?? '').trim();
  if (trimmed === '') {
    return 'blank';
  }
  if (vaStatewideOfficeOf(trimmed) !== null) {
    return 'statewide';
  }
  if (/house|delegate|^\s*hd\s*$/iu.test(trimmed)) {
    return 'house';
  }
  if (/senat|^\s*sd\s*$/iu.test(trimmed) && !/u\.?s\.?\s|united/iu.test(trimmed)) {
    return 'senate';
  }
  if (
    /council|school|supervisor|sheriff|mayor|treasurer|clerk|attorney|revenue|soil|board|town|governor|general/iu.test(
      trimmed,
    )
  ) {
    return 'other';
  }
  return 'blank';
}

/** The first run of digits of a district label, leading zeros dropped; null when it has none. */
export function vaDistrict(label: string | null): string | null {
  const digits = /\d+/u.exec(label ?? '')?.[0];
  return digits === undefined ? null : digits.replace(/^0+(?=\d)/u, '');
}

export type VaReport = {
  readonly reportId: string;
  readonly committeeCode: string;
  readonly committeeName: string;
  readonly candidateName: string;
  readonly officeSought: string | null;
  readonly district: string | null;
  readonly startDate: string;
  readonly endDate: string;
  readonly amendmentCount: number;
  readonly month: string;
};

function cell(row: Readonly<Record<string, string>>, column: string): string {
  const value = row[column];
  return typeof value === 'string' ? value.trim() : '';
}

function requiredDate(text: string): string {
  const date = parseSourceDate(text);
  if (date === null) {
    throw new RowInvalid();
  }
  return date;
}

/**
 * One `Report.csv` row, read by the columns of VA_REPORT_COLUMNS only. A committee that is not a
 * candidate campaign committee is dropped as `committee_type_other`; an id, date or amendment count
 * that does not parse drops the row as `row_invalid`.
 */
export function parseVaReportRow(
  row: Readonly<Record<string, string>>,
  month: string,
): VaReport | { drop: string } {
  if (cell(row, 'CommitteeType') !== VA_CANDIDATE_COMMITTEE) {
    return { drop: 'committee_type_other' };
  }
  const reportId = cell(row, 'ReportId');
  const committeeCode = cell(row, 'CommitteeCode');
  if (!REPORT_ID.test(reportId) || !COMMITTEE_CODE.test(committeeCode)) {
    return { drop: 'row_invalid' };
  }
  let startDate: string;
  let endDate: string;
  try {
    startDate = requiredDate(cell(row, 'StartDate'));
    endDate = requiredDate(cell(row, 'EndDate'));
  } catch (error) {
    if (error instanceof RowInvalid) {
      return { drop: 'row_invalid' };
    }
    throw error;
  }
  const amendments = cell(row, 'AmendmentCount');
  if (amendments !== '' && !/^\d{1,6}$/u.test(amendments)) {
    return { drop: 'row_invalid' };
  }
  const committeeName = cell(row, 'CommitteeName');
  const candidateName = cell(row, 'CandidateName') || committeeName;
  if (candidateName === '') {
    return { drop: 'row_invalid' };
  }
  const office = cell(row, 'OfficeSought');
  const district = cell(row, 'District');
  return {
    reportId,
    committeeCode,
    committeeName,
    candidateName,
    officeSought: office === '' ? null : office,
    district: district === '' ? null : district,
    startDate,
    endDate,
    amendmentCount: amendments === '' ? 0 : Number(amendments),
    month,
  };
}

/** True when `a` outranks `b` for its period: more amendments, then the greater report id. */
function laterAmendment(a: VaReport, b: VaReport): boolean {
  return a.amendmentCount !== b.amendmentCount
    ? a.amendmentCount > b.amendmentCount
    : reportOrder(a.reportId, b.reportId) > 0;
}

/**
 * Per committee and report period (start and end dates), the report with the most amendments, then
 * the greater report id; the others are superseded. A report id listed twice is one report (its
 * later listing is kept). Input order is kept in both lists.
 */
export function keepLatestAmendments(reports: readonly VaReport[]): {
  kept: VaReport[];
  superseded: VaReport[];
} {
  const byId = new Map<string, VaReport>();
  for (const report of reports) {
    byId.delete(report.reportId);
    byId.set(report.reportId, report);
  }
  const unique = [...byId.values()];
  const best = new Map<string, VaReport>();
  for (const report of unique) {
    const key = JSON.stringify([report.committeeCode, report.startDate, report.endDate]);
    const known = best.get(key);
    if (known === undefined || laterAmendment(report, known)) {
      best.set(key, report);
    }
  }
  const winners = new Set(best.values());
  return {
    kept: unique.filter((report) => winners.has(report)),
    superseded: unique.filter((report) => !winners.has(report)),
  };
}

/**
 * A filer's election year: the greatest regular election year of the chamber or the statewide
 * offices, at most this year and no earlier than STATE_MONEY_FIRST_YEAR (D-1024), whose window
 * holds one of the end dates; null when none does.
 */
export function vaElectionYear(
  group: 'house' | 'senate' | 'statewide',
  endDates: readonly string[],
  today: string,
): number | null {
  const election = VA_ELECTIONS[group];
  const term = group === 'statewide' ? VA_STATEWIDE_TERM_YEARS : TERM_YEARS[group];
  const year = Number(today.slice(0, 4));
  const floor = STATE_MONEY_FIRST_YEAR;
  const offset = (((year - election.anchor) % election.every) + election.every) % election.every;
  for (let y = year - offset; y >= floor; y -= election.every) {
    const from = `${String(y - term + 1)}-01-01`;
    const to = `${String(y)}-12-31`;
    if (endDates.some((date) => date >= from && date <= to)) {
      return y;
    }
  }
  return null;
}

const CLASS_ORDER: readonly VaOfficeClass[] = ['house', 'senate', 'statewide', 'other', 'blank'];

/** The latest report by end date, then report id. */
function latestOf(reports: readonly VaReport[]): VaReport | undefined {
  let best: VaReport | undefined;
  for (const report of reports) {
    if (
      best === undefined ||
      report.endDate > best.endDate ||
      (report.endDate === best.endDate && reportOrder(report.reportId, best.reportId) > 0)
    ) {
      best = report;
    }
  }
  return best;
}

/**
 * The filers of the kept reports: one per committee whose majority office class is house, senate or
 * statewide (ties: house, senate, statewide, other, blank). Its office text is the most frequent
 * label of that class, its district the latest non-blank label's number (none for a statewide
 * office), its name the latest report's. Sorted by filer id.
 */
export function vaFilers(
  kept: readonly VaReport[],
  today: string,
): { filers: StateFiler[]; counts: Record<string, number> } {
  const byCommittee = new Map<string, VaReport[]>();
  for (const report of kept) {
    const list = byCommittee.get(report.committeeCode);
    if (list === undefined) {
      byCommittee.set(report.committeeCode, [report]);
    } else {
      list.push(report);
    }
  }
  const counts: Record<string, number> = { filer_other_office: 0, filer_blank_office: 0 };
  const filers: StateFiler[] = [];
  for (const [committeeCode, reports] of byCommittee) {
    const classes = reports.map((report) => classifyVaOffice(report.officeSought));
    let majority: VaOfficeClass = 'blank';
    let most = -1;
    for (const officeClass of CLASS_ORDER) {
      const n = classes.filter((c) => c === officeClass).length;
      if (n > most) {
        most = n;
        majority = officeClass;
      }
    }
    if (majority === 'other' || majority === 'blank') {
      counts[majority === 'other' ? 'filer_other_office' : 'filer_blank_office'] =
        (counts[majority === 'other' ? 'filer_other_office' : 'filer_blank_office'] ?? 0) + 1;
      continue;
    }
    const labels = new Map<string, number>();
    reports.forEach((report, i) => {
      if (classes[i] === majority && report.officeSought !== null) {
        labels.set(report.officeSought, (labels.get(report.officeSought) ?? 0) + 1);
      }
    });
    const officeText =
      [...labels.entries()].sort((a, b) => b[1] - a[1] || byteOrder(a[0], b[0]))[0]?.[0] ?? null;
    const latest = latestOf(reports);
    const districted =
      majority === 'statewide'
        ? undefined
        : latestOf(reports.filter((report) => report.district !== null));
    filers.push({
      filerId: committeeCode,
      officeText,
      district: vaDistrict(districted?.district ?? null),
      candidateName: latest?.candidateName ?? '',
      electionYear: vaElectionYear(
        majority,
        reports.map((report) => report.endDate),
        today,
      ),
    });
  }
  filers.sort((a, b) => byteOrder(a.filerId, b.filerId));
  return { filers, counts };
}

// ---------------------------------------------------------------------------------------------
// The profile

export const vaElectProfile: StateAdapterProfile = {
  // IsIndividual is True or False only. Virginia files no party or caucus category.
  classes: { True: 'individual', False: 'organisation' },
  tiers: ['chamber_district_family', 'chamber_full_name', 'office_full_name'],
  chamberOf(officeText) {
    const officeClass = classifyVaOffice(officeText);
    return officeClass === 'house' || officeClass === 'senate' ? officeClass : null;
  },
  statewideOfficeOf: (officeText) => vaStatewideOfficeOf(officeText),
  termYears: TERM_YEARS,
  statewideTermYears: VA_STATEWIDE_TERM_YEARS,
  duplicateRule: 'superseded_original',
  reportUrl: (reportId) => vaReportUrl(reportId),
  nameFormat: 'first_last',
  stateNameTokens: ['VIRGINIA', 'VA'],
  datasets: [VA_DATASET_ID],
  // Schedule D files no expenditure code: every row's purpose comes from its item or service
  // through the reviewed map, so no code is listed. Its individual flag is the payee's entity code.
  payeeEntityClasses: { True: 'individual', False: 'organisation' },
};

/** A Schedule D row's report, as the adapter knows it. */
export type VaExpenditureReport = { readonly filerId: string; readonly endDate: string };

/**
 * One `ScheduleD.csv` row as an expenditure of `report`, read by VA_SCHEDULE_D_COLUMNS and the
 * optional columns of VA_SCHEDULE_D_OPTIONAL in `present` only; no address column is read. A row
 * flagged as no individual whose given name is filled is an individual's (its flag is not kept). An
 * empty date takes the report's end date (`date_from_report`); an amount or date that does not
 * parse yields the row with an empty date and no amount, so the run withholds the filer's second
 * source rather than drop it silently (`expenditure_row_invalid`).
 */
export function parseVaExpenditureRow(
  row: Readonly<Record<string, string>>,
  reportId: string,
  report: VaExpenditureReport,
  present: ReadonlySet<string>,
): { row: StateExpenditureRow; note: 'date_from_report' | 'expenditure_row_invalid' | null } {
  const optional = (column: string): string | null => {
    if (!present.has(column)) return null;
    const value = cell(row, column);
    return value === '' ? null : value;
  };
  const last = optional('LastOrCompanyName');
  const first = optional(VA_SCHEDULE_D_OPTIONAL.first);
  let entity = optional(VA_SCHEDULE_D_OPTIONAL.entity);
  if (entity === 'False' && first !== null) {
    entity = null;
  }
  const payeeName =
    entity === 'False'
      ? last
      : [first, last].filter((part): part is string => part !== null).join(' ') || null;
  const base = {
    filerId: report.filerId,
    reportId,
    purposeCode: null,
    purposeText: optional(VA_SCHEDULE_D_OPTIONAL.item),
    payeeName,
    payeeEntityCode: entity,
    payeeZip: entity === 'False' ? null : optional(VA_SCHEDULE_D_OPTIONAL.zip),
  };
  let amountCents: number;
  let date: string | null;
  try {
    amountCents = parseCents(cleanAmount(cell(row, 'Amount')));
    date = parseSourceDate(cell(row, 'TransactionDate'));
  } catch (error) {
    if (error instanceof AmountFormatError || error instanceof RowInvalid) {
      return { row: { ...base, date: '', amountCents: 0 }, note: 'expenditure_row_invalid' };
    }
    throw error;
  }
  if (date === null) {
    return { row: { ...base, date: report.endDate, amountCents }, note: 'date_from_report' };
  }
  return { row: { ...base, date, amountCents }, note: null };
}

// ---------------------------------------------------------------------------------------------
// Reading a monthly file

type CsvRow = Readonly<Record<string, string>>;

/**
 * Parses a CSV body in memory: UTF-8 with the byte-order mark removed and invalid bytes replaced.
 * `onHeader` sees the header once, before the first row (or at the end of a file with no row).
 */
async function readCsv(
  body: Readable,
  onHeader: (columns: readonly string[]) => void,
  onRow: (row: CsvRow) => void,
): Promise<{ rows: number; errors: number }> {
  const decoder = new TextDecoder('utf-8');
  const decode = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      done(null, decoder.decode(chunk, { stream: true }));
    },
    flush(done) {
      done(null, decoder.decode());
    },
  });
  let errors = 0;
  const seen: { header: string[] | null } = { header: null };
  const parser = parse({
    columns: (columns: string[]) => {
      seen.header = columns.map((column) => column.trim());
      return seen.header;
    },
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    skip_records_with_error: true,
    on_skip: () => {
      errors += 1;
      return undefined;
    },
  });
  body.once('error', (error) => decode.destroy(error));
  decode.once('error', (error) => parser.destroy(error));
  body.pipe(decode).pipe(parser);
  let checked = false;
  let rows = 0;
  for await (const record of parser as AsyncIterable<CsvRow>) {
    if (!checked) {
      checked = true;
      onHeader(seen.header ?? []);
    }
    rows += 1;
    onRow(record);
  }
  if (!checked) {
    onHeader(seen.header ?? []);
  }
  return { rows, errors };
}

function checkHeader(header: readonly string[], columns: readonly string[]): void {
  const present = new Set(header);
  for (const column of columns) {
    if (!present.has(column)) {
      throw new VaFieldsChanged(VA_DATASET_ID, column);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The adapter

export type VaAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
};

type KnownReport = {
  readonly filerId: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly month: string;
  readonly superseded: boolean;
};

/** One fresh `va-elect` adapter: it keeps its filers' reports and its counts in memory. */
export function makeVaElectAdapter(
  deps: VaAdapterDeps = {},
): StateMoneyAdapter & { report(): AdapterReport } {
  const sources = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const tally = new CategoryCentsTally();
  let recordedList: readonly string[] | null = null;
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;
  let today: string | null = null;
  let latestMonth: string | null = null;
  let reports: Map<string, KnownReport> | null = null;
  let recorded: Promise<void> | null = null;
  // Each month's Schedule D rows of the listed filers' kept reports, read once per run.
  const expenditureMonths = new Map<string, readonly StateExpenditureRow[]>();

  const bump = (reason: string, by = 1): void => {
    dropped[reason] = (dropped[reason] ?? 0) + by;
  };

  /** ScheduleA.csv's read columns against the dataset's recorded header, once per run. */
  const checkRecorded = (ctx: RunContext): Promise<void> => {
    recorded ??= (async () => {
      const entry = (await sources()).find((source) => source.id === VA_DATASET_ID);
      const fields = entry?.fields ?? null;
      recordedList = fields;
      if (fields === null) {
        ctx.log.info('va_elect.fields_unrecorded', {
          datasetId: VA_DATASET_ID,
          file: 'ScheduleA.csv',
        });
        return;
      }
      checkHeader(fields, VA_SCHEDULE_A_COLUMNS);
    })();
    return recorded;
  };

  /** Streams one monthly file into `onRow`; 'absent' for the current month's 404. */
  const streamMonth = async (
    ctx: RunContext,
    month: string,
    file: VaMonthFile,
    columns: readonly string[],
    onRow: (row: CsvRow) => void,
    onHeader: (header: readonly string[]) => void = () => undefined,
  ): Promise<'read' | 'absent'> => {
    today = ctx.today;
    requests += 1;
    const result = await ctx.fetcher.stream(
      { url: vaFileUrl(month, file), class: 'dataset', maxBytes: VA_MAX_BYTES },
      async (body) => {
        const read = await readCsv(
          body,
          (header) => {
            checkHeader(header, columns);
            onHeader(header);
          },
          onRow,
        );
        rowsRead += read.rows;
        if (read.errors > 0) {
          bump('csv_error', read.errors);
        }
        return 'done';
      },
    );
    switch (result.kind) {
      case 'streamed':
        if (result.status < 200 || result.status > 299) {
          throw new VaFetchFailed(`status ${String(result.status)}`);
        }
        if (latestMonth === null || month > latestMonth) {
          latestMonth = month;
        }
        return 'read';
      case 'disallowed':
        throw new VaSourceRefused(VA_DATASET_ID, result.reason);
      case 'challenge':
        throw new VaSourceRefused(VA_DATASET_ID, 'challenge');
      case 'error':
        if (result.status === 404) {
          if (month === monthOf(ctx.today)) {
            bump('month_absent');
            return 'absent';
          }
          throw new VaFolderMissing(month);
        }
        throw new VaFetchFailed(
          result.status === null ? result.reason : `status ${String(result.status)}`,
        );
      case 'not_modified':
        throw new VaFetchFailed('not_modified');
    }
  };

  const readFilers = async (ctx: RunContext): Promise<StateFiler[]> => {
    const all: VaReport[] = [];
    for (const month of monthsBetween(`${String(STATE_MONEY_FIRST_YEAR)}-01-01`, ctx.today)) {
      await streamMonth(ctx, month, 'Report.csv', VA_REPORT_COLUMNS, (row) => {
        const parsed = parseVaReportRow(row, month);
        if ('drop' in parsed) {
          bump(parsed.drop);
        } else {
          all.push(parsed);
        }
      });
    }
    const { kept, superseded } = keepLatestAmendments(all);
    const { filers, counts } = vaFilers(kept, ctx.today);
    for (const [reason, count] of Object.entries(counts)) {
      if (count > 0) bump(reason, count);
    }
    const listed = new Set(filers.map((filer) => filer.filerId));
    const known = new Map<string, KnownReport>();
    for (const [list, isSuperseded] of [
      [kept, false],
      [superseded, true],
    ] as const) {
      for (const report of list) {
        if (listed.has(report.committeeCode)) {
          known.set(report.reportId, {
            filerId: report.committeeCode,
            startDate: report.startDate,
            endDate: report.endDate,
            month: report.month,
            superseded: isSuperseded,
          });
        }
      }
    }
    reports = known;
    ctx.log.info('va_elect.filers', {
      filers: filers.length,
      reports: all.length,
      superseded: superseded.length,
      filerOtherOffice: counts['filer_other_office'] ?? 0,
      filerBlankOffice: counts['filer_blank_office'] ?? 0,
    });
    return filers;
  };

  const ensureReports = async (ctx: RunContext): Promise<ReadonlyMap<string, KnownReport>> => {
    if (reports === null) {
      await readFilers(ctx);
    }
    return reports ?? new Map<string, KnownReport>();
  };

  /**
   * One month's Schedule D rows of the listed filers' kept reports, read once per run however many
   * windows ask for it; a superseded original's rows are counted and dropped.
   */
  const expenditureMonth = async (
    ctx: RunContext,
    month: string,
    known: ReadonlyMap<string, KnownReport>,
  ): Promise<readonly StateExpenditureRow[]> => {
    const cached = expenditureMonths.get(month);
    if (cached !== undefined) return cached;
    const out: StateExpenditureRow[] = [];
    let present: ReadonlySet<string> = new Set();
    await streamMonth(
      ctx,
      month,
      'ScheduleD.csv',
      VA_SCHEDULE_D_COLUMNS,
      (row) => {
        const reportId = cell(row, 'ReportId');
        const report = known.get(reportId);
        if (report === undefined) return;
        if (report.superseded) {
          bump('superseded_original');
          duplicatesRemoved += 1;
          return;
        }
        const parsed = parseVaExpenditureRow(row, reportId, report, present);
        if (parsed.note !== null) bump(parsed.note);
        out.push(parsed.row);
      },
      (header) => {
        present = new Set(header);
      },
    );
    expenditureMonths.set(month, out);
    return out;
  };

  return {
    id: 'va-elect',
    state: 'VA',

    async *filers(ctx) {
      yield* await readFilers(ctx);
    },

    async *contributions(ctx, window: StateWindow) {
      if (window.rule !== 'election_cycle_by_chamber') {
        throw new VaWindowRuleUnsupported(window.rule);
      }
      today = ctx.today;
      await checkRecorded(ctx);
      const known = await ensureReports(ctx);
      const wanted = new Set(window.filerIds);
      const inWindow = new Map<string, KnownReport>();
      const superseded = new Set<string>();
      for (const [reportId, report] of known) {
        if (!wanted.has(report.filerId)) continue;
        if (report.superseded) {
          superseded.add(reportId);
        } else if (report.endDate >= window.from && report.endDate <= window.to) {
          inWindow.set(reportId, report);
        }
      }
      if (inWindow.size === 0) {
        return;
      }
      const tail = plusMonths(window.to, VA_SCHEDULE_A_TAIL_MONTHS);
      const last = tail < ctx.today ? tail : ctx.today;
      const named: StateContributionRow[] = [];
      const sums = new IndividualSums(tally, reportOrder);
      let readable = NOTHING_READABLE;
      const optional = (row: CsvRow, column: string): string | null => {
        const value = cell(row, column);
        return value === '' ? null : value;
      };
      for (const month of monthsBetween(window.from, last)) {
        await streamMonth(
          ctx,
          month,
          'ScheduleA.csv',
          VA_SCHEDULE_A_COLUMNS,
          (row) => {
            const reportId = cell(row, 'ReportId');
            const report = inWindow.get(reportId);
            if (report === undefined) {
              if (superseded.has(reportId)) {
                bump('superseded_original');
                duplicatesRemoved += 1;
              }
              return;
            }
            let amountCents: number;
            let date: string | null;
            try {
              amountCents = parseCents(cleanAmount(cell(row, 'Amount')));
              date = parseSourceDate(cell(row, 'TransactionDate'));
            } catch (error) {
              if (error instanceof AmountFormatError || error instanceof RowInvalid) {
                bump('row_invalid');
                return;
              }
              throw error;
            }
            if (date === null) {
              date = report.endDate;
              bump('date_from_report');
            }
            const contributorClass = cell(row, 'IsIndividual');
            if (contributorClass === 'True') {
              let contributor: ContributorHash | null = null;
              if (readable.count) {
                const name = [
                  optional(row, VA_COUNT_COLUMNS.first),
                  optional(row, 'LastOrCompanyName'),
                ]
                  .filter((part): part is string => part !== null)
                  .join(' ');
                contributor =
                  name === '' ? null : classifier.hash(name, optional(row, VA_COUNT_COLUMNS.zip));
              }
              const category = classifier.classify(
                {
                  kind: 'individual',
                  employer: readable.employer ? optional(row, VA_TEXT_COLUMNS.employer) : null,
                  occupation: readable.occupation
                    ? optional(row, VA_TEXT_COLUMNS.occupation)
                    : null,
                },
                contributor,
                amountCents,
              );
              sums.add({
                filerId: report.filerId,
                contributorClass,
                reportId,
                date,
                amountCents,
                category,
                classified: true,
                contributor,
                counted: readable.count,
              });
              return;
            }
            let organisationName: string | null = null;
            if (contributorClass === 'False') {
              const name = cell(row, 'LastOrCompanyName');
              organisationName = name === '' ? null : name;
              if (organisationName === null) {
                bump('organisation_unnamed');
              }
            }
            named.push({
              filerId: report.filerId,
              reportId,
              date,
              amountCents,
              contributorClass,
              organisationName,
              industryKey: organisationProposal(classifier, organisationName, amountCents),
              contributorsCapped: null,
            });
          },
          (header) => {
            readable = vaReadable(header, recordedList);
          },
        );
      }
      yield* named;
      yield* sums.rows();
    },

    async *expenditures(ctx, window: StateWindow) {
      if (window.rule !== 'election_cycle_by_chamber') {
        throw new VaWindowRuleUnsupported(window.rule);
      }
      today = ctx.today;
      const known = await ensureReports(ctx);
      const wanted = new Set(window.filerIds);
      const overlapping = new Map<string, KnownReport>();
      for (const [reportId, report] of known) {
        if (!wanted.has(report.filerId) || report.superseded) continue;
        const overlaps =
          report.startDate <= report.endDate
            ? report.startDate <= window.to && report.endDate >= window.from
            : report.endDate >= window.from && report.endDate <= window.to;
        if (overlaps) {
          overlapping.set(reportId, report);
        }
      }
      if (overlapping.size === 0) {
        return;
      }
      const tail = plusMonths(window.to, VA_SCHEDULE_A_TAIL_MONTHS);
      const last = tail < ctx.today ? tail : ctx.today;
      const months = new Set(monthsBetween(window.from, last));
      for (const report of overlapping.values()) {
        months.add(report.month);
      }
      for (const month of [...months].sort(byteOrder)) {
        for (const row of await expenditureMonth(ctx, month, known)) {
          const report = overlapping.get(row.reportId);
          if (report === undefined) continue;
          if (row.date === '') {
            if (report.endDate >= window.from && report.endDate <= window.to) {
              yield row;
            }
            continue;
          }
          if (row.date >= window.from && row.date <= window.to) {
            yield row;
          }
        }
      }
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        datasets[VA_DATASET_ID] = {
          edition: latestMonth === null ? today : `${latestMonth.replace('_', '-')}-01`,
          downloaded_on: today,
          source_url: VA_CF_BASE,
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
}

export const vaElectEntry: StateAdapterEntry = {
  id: 'va-elect',
  state: 'VA',
  profile: vaElectProfile,
  create: (classifier) => makeVaElectAdapter({ classifier }),
};
