// Pennsylvania Department of State campaign finance (PIPE-money-state): the `pa-dos` state funding
// adapter. It streams the Department's "Full Campaign Finance Report Export", one zip a year of
// comma-separated files, through the fetcher without storing it. The filer file lists one row per
// report filed (its filer, year, report cycle, office and district); the filers whose reports name a
// seat in the House or the Senate, or one of the statewide offices of PA_STATEWIDE_OFFICES, are the
// campaigns read. The contributions file gives each
// report's itemised contributions with the report form's section: Schedule I Parts A and C
// (contributions received from political committees) are organisations, named as filed; Parts B and
// D (all other contributions) are individuals, summed in memory per filer, class and category: the
// name and ZIP code are hashed and the employer and occupation classified inside the reading
// function, then dropped (12b invariant 6; D-946). Schedule II (in-kind contributions) is not read.
// A later report of a filer for the same year and report cycle supersedes the earlier one (for a
// special election's cycle, the one bringing forward the same balance). The filer file's own
// totals are not the reports' contributions lines, so the adapter has no second source (D-944).
// No row carries a per-report link: every Pennsylvania row links to the scope's
// `state_site_url` (D-583). Only the columns named below are ever read from a row (INV-75, INV-86).
//
// The same pass reads the filers' own expenditures from each year's expense file (PIPE-money-state
// step 4b), so spending costs no second download. The file carries no expenditure code and no
// payee entity type, and the filer file states no expenditure total: every row's purpose comes
// from its description through the run's reviewed purpose map, every payee counts as an individual
// (counted by a hash of name and ZIP code, never named, A1b), and no second source is offered.
import { Transform, pipeline } from 'node:stream';
import type { Readable, TransformCallback } from 'node:stream';
import { parse } from 'csv-parse';
import { IsoDateSchema } from '@citizenrun/shared';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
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
import { STATE_MONEY_FIRST_YEAR } from '../../money/state/scope.ts';
import type {
  AdapterReport,
  Chamber,
  ContributorCategory,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateExpenditureRow,
  StateFiler,
  StateMoneyAdapter,
  StateWindow,
} from '../../money/state/types.ts';

export const PA_DATASET_ID = 'pa-dos-cf';
export const SOURCE_IDS = ['pa-dos-cf'] as const;
/** One zip a year; `{yyyy}` is the year of the reports it holds. */
export const PA_ZIP_TEMPLATE =
  'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/campaign-finance/campaign-finance-data/{yyyy}.zip';
/** The 2026 export measured 24,056,029 bytes on 2026-12-20. */
export const PA_ZIP_MAX_BYTES = 200_000_000;

/** The zip of one year's reports. */
export function paZipUrl(year: number): string {
  return PA_ZIP_TEMPLATE.replace('{yyyy}', String(year));
}

/** The contributions member of one year's zip, by its file name (the zip may hold it in a folder). */
export function paContribMember(year: number): string {
  return `contrib_${String(year)}.txt`;
}

/** The filer member of one year's zip: one row per report filed. */
export function paFilerMember(year: number): string {
  return `filer_${String(year)}.txt`;
}

/** The expenditures member of one year's zip: the report form's Schedule III, one row per payment. */
export function paExpenseMember(year: number): string {
  return `expense_${String(year)}.txt`;
}

/** The recorded file names of the three members, any year. */
const RECORDED_CONTRIB = /^contrib_\d{4}\.txt$/u;
const RECORDED_FILER = /^filer_\d{4}\.txt$/u;
const RECORDED_EXPENSE = /^expense_\d{4}\.txt$/u;

/** The filer file's office codes of the two chambers. */
export const PA_CHAMBER_OFFICES: Readonly<Record<string, Chamber>> = {
  STH: 'house',
  STS: 'senate',
};
/**
 * The filer file's office codes of the statewide offices, as the Department's office code table
 * names them, each with the office type the Pennsylvania templates give the office
 * (STATE_SCOPE_STATEWIDE_TYPES): the Governor, the Lieutenant Governor, the Attorney General, the
 * Auditor General, the State Treasurer, and the justices and judges of the Supreme, Superior and
 * Commonwealth Courts. A judge of the Courts of Common Pleas or of a municipal or traffic court
 * sits on a trial court, and Philadelphia's offices are a city's: none is listed.
 */
export const PA_STATEWIDE_OFFICES: Readonly<Record<string, string>> = {
  GOV: 'governor',
  LTG: 'statewide-executive-other',
  ATT: 'attorney-general',
  AUD: 'statewide-executive-other',
  TRE: 'state-treasurer',
  SPM: 'state-appellate-judge',
  SPR: 'state-appellate-judge',
  CCJ: 'state-appellate-judge',
};
/** The report cycles of the Department's reporting calendar, Cycle 1 to Cycle 7: one report a year each. */
export const PA_REGULAR_CYCLES: readonly string[] = ['1', '2', '3', '4', '5', '6', '7'];
/** The report form's Schedule II, Parts F and G: in-kind contributions, which are not read. */
export const PA_IN_KIND_SECTIONS: readonly string[] = ['IIF', 'IIG'];

export const PA_CONTRIB_COLUMNS = [
  'CampaignFinanceID',
  'FilerID',
  'Section',
  'CONTRIBUTOR',
  'CONTDATE1',
  'CONTAMT1',
  'CONTDATE2',
  'CONTAMT2',
  'CONTDATE3',
  'CONTAMT3',
] as const;
/** The up to three dates and amounts of one contributor's line, each one contribution. */
export const PA_DATE_PAIRS: readonly (readonly [string, string])[] = [
  ['CONTDATE1', 'CONTAMT1'],
  ['CONTDATE2', 'CONTAMT2'],
  ['CONTDATE3', 'CONTAMT3'],
];
/**
 * The columns of an expense row the adapter reads. `EXPDESC` goes only to the run's purpose lookup;
 * the payee's name and ZIP code go only to the run's payee test (A1b). The payee's street address,
 * city and state are never read.
 */
export const PA_EXPENSE_COLUMNS = [
  'CampaignFinanceID',
  'FILERID',
  'EXPNAME',
  'ZIPCODE',
  'EXPDATE',
  'EXPAMT',
  'EXPDESC',
] as const;
/** An individual's name and ZIP code, hashed in memory to count contributors and dropped. */
export const PA_COUNT_COLUMNS = { name: 'CONTRIBUTOR', zip: 'ZIPCODE' } as const;
/** An individual's employer and occupation, read for the classifier only where recorded. */
export const PA_TEXT_COLUMNS = { employer: 'ENAME', occupation: 'OCCUPATION' } as const;
export const PA_FILER_COLUMNS = [
  'CampaignfinanceID',
  'FILERID',
  'EYEAR',
  'SubmittedDate',
  'CYCLE',
  'FILERNAME',
  'OFFICE',
  'DISTRICT',
  'BEGINNING',
] as const;

/** Which optional columns a read may take: the counting columns and the classifier's texts. */
export type PaReadable = {
  readonly count: boolean;
  readonly employer: boolean;
  readonly occupation: boolean;
};

const NOTHING_READABLE: PaReadable = { count: false, employer: false, occupation: false };

/** The optional columns of the contributions header the run may read, against the recorded one. */
export function paReadable(
  header: readonly string[],
  recorded: readonly string[] | null,
): PaReadable {
  const present = new Set(header);
  return {
    count:
      countColumnReadable(PA_COUNT_COLUMNS.name, present, recorded) &&
      countColumnReadable(PA_COUNT_COLUMNS.zip, present, recorded),
    employer: textColumnReadable(PA_TEXT_COLUMNS.employer, present, recorded),
    occupation: textColumnReadable(PA_TEXT_COLUMNS.occupation, present, recorded),
  };
}

const REPORT_ID = /^[0-9]{1,12}$/u;
const FILER_ID = /^[0-9A-Za-z]{1,16}$/u;
const YEAR = /^[0-9]{4}$/u;
const SOURCE_DATE = /^([0-9]{4})([0-9]{2})([0-9]{2})$/u;
const ZERO = /^0*(?:\.0*)?$/u;

// ---------------------------------------------------------------------------------------------
// Errors

/** A column the adapter reads is missing from a file's header or from its recorded header. */
export class PaFieldsChanged extends Error {
  override readonly name = 'PaFieldsChanged';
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
export class PaSourceRefused extends Error {
  override readonly name = 'PaSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The request failed (a network error, a timeout, a status that is not 2xx). */
export class PaFetchFailed extends Error {
  override readonly name = 'PaFetchFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`fetch_failed: ${reason}`);
    this.reason = reason;
  }
}

/** The adapter was asked for something it does not do, or a year's export lacks a file. */
export class PaDosError extends Error {
  override readonly name = 'PaDosError';
  readonly reason: 'window_rule_unsupported' | 'member_missing' | 'year_missing';

  constructor(reason: PaDosError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

/**
 * The contributions file's `Section`, the part of the report form a contribution is itemised in
 * (INV-76): Schedule I Parts A and C, contributions received from political committees, are
 * organisations; Parts B and D, all other contributions (the form's instructions call Part D's
 * contributors individuals), are individuals. A row that files no section is `unclassified`: its
 * dollars count in the total only and are never named.
 */
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  IA: 'organisation',
  IB: 'individual',
  IC: 'organisation',
  ID: 'individual',
  '': 'unclassified',
};

export const paDosProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'chamber_full_name', 'full_name'],
  chamberOf(officeText): Chamber | null {
    if (officeText === null) {
      return null;
    }
    const code = officeText.trim().toUpperCase();
    return Object.hasOwn(PA_CHAMBER_OFFICES, code) ? (PA_CHAMBER_OFFICES[code] ?? null) : null;
  },
  statewideOfficeOf(officeText): string | null {
    if (officeText === null) {
      return null;
    }
    const code = officeText.trim().toUpperCase();
    return Object.hasOwn(PA_STATEWIDE_OFFICES, code) ? (PA_STATEWIDE_OFFICES[code] ?? null) : null;
  },
  termYears: null,
  duplicateRule: 'superseded_original',
  reportUrl: () => null,
  // The filer file writes a candidate "LAST, FIRST" or "FIRST LAST"; the comma form reads both.
  nameFormat: 'last_first',
  stateNameTokens: ['PENNSYLVANIA', 'PENNA', 'PENN', 'PA'],
  datasets: [PA_DATASET_ID],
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

/** Trims, removes one leading `$` and every comma between two digits; `parseCents` reads the rest. */
export function cleanAmount(text: string): string {
  const trimmed = text.trim();
  const unsigned = trimmed.startsWith('$') ? trimmed.slice(1) : trimmed;
  return unsigned.replace(/(?<=\d),(?=\d)/gu, '');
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

/** The file's `YYYYMMDD` as `YYYY-MM-DD`; null for an empty field or one that is not a real date. */
export function parsePaDate(text: string): string | null {
  const match = SOURCE_DATE.exec(text.trim());
  if (match === null) {
    return null;
  }
  const iso = `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`;
  return IsoDateSchema.safeParse(iso).success && realDate(iso) ? iso : null;
}

/** True when `YYYY-MM-DD` names a day of the calendar (no 30 February). */
function realDate(iso: string): boolean {
  const at = new Date(`${iso}T00:00:00.000Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === iso;
}

/** A submitted date as filed (`YYYY-MM-DD`); null when it is not one. */
function submittedDate(text: string): string | null {
  const value = text.trim();
  return IsoDateSchema.safeParse(value).success && realDate(value) ? value : null;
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

/** One row of the filer file: a report and its filer's name, office and district as filed. */
export type PaReport = {
  readonly reportId: string;
  readonly filerId: string;
  readonly year: number;
  readonly cycle: string;
  readonly submitted: string | null;
  readonly name: string | null;
  readonly office: string | null;
  readonly district: string | null;
  /** The amount brought forward from the last report, in cents; null when unreadable. */
  readonly opening: number | null;
};

export type ReportOutcome = { kind: 'report'; report: PaReport } | { kind: 'drop'; reason: string };

/** One filer row: a report, or a drop when its ids or year are unreadable. */
export function parsePaReport(record: readonly string[], cols: Columns): ReportOutcome {
  const reportId = cell(record, cols.at('CampaignfinanceID'));
  const filerId = cell(record, cols.at('FILERID'));
  const year = cell(record, cols.at('EYEAR'));
  if (!REPORT_ID.test(reportId) || !FILER_ID.test(filerId) || !YEAR.test(year)) {
    return { kind: 'drop', reason: 'report_invalid' };
  }
  return {
    kind: 'report',
    report: {
      reportId,
      filerId,
      year: Number.parseInt(year, 10),
      cycle: cell(record, cols.at('CYCLE')),
      submitted: submittedDate(cell(record, cols.at('SubmittedDate'))),
      name: optional(record, cols.at('FILERNAME')),
      office: optional(record, cols.at('OFFICE'))?.toUpperCase() ?? null,
      district: optional(record, cols.at('DISTRICT')),
      opening: centsOf(cell(record, cols.at('BEGINNING'))),
    },
  };
}

/** A report of the index: its filer and whether no later report of the same slot supersedes it. */
export type PaIndexed = { readonly filerId: string; readonly latest: boolean };

/**
 * The slot a report fills: one per filer, year and calendar cycle, where the later filed supersedes
 * the earlier (the export mostly holds a report's latest version only). A special election's cycle
 * can be filed for more than one election in a year, so its slot is also its amount brought
 * forward: two reports of one period bring forward the same balance.
 */
export function reportSlot(report: PaReport): string {
  const base = `${report.filerId}|${String(report.year)}|${report.cycle}`;
  return PA_REGULAR_CYCLES.includes(report.cycle)
    ? base
    : `${base}|${report.opening === null ? '' : String(report.opening)}`;
}

/** True when report `a` was filed after `b`: a later submitted date, then a greater report id. */
function filedAfter(a: PaReport, b: PaReport): boolean {
  const as = a.submitted ?? '';
  const bs = b.submitted ?? '';
  if (as !== bs) {
    return as > bs;
  }
  return idOrder(a.reportId, b.reportId) > 0;
}

/** Each report by id, marked latest when no later report of its slot supersedes it. */
export function reportIndex(reports: readonly PaReport[]): Map<string, PaIndexed> {
  const newest = new Map<string, PaReport>();
  for (const report of reports) {
    const slot = reportSlot(report);
    const seen = newest.get(slot);
    if (seen === undefined || filedAfter(report, seen)) {
      newest.set(slot, report);
    }
  }
  const index = new Map<string, PaIndexed>();
  for (const report of reports) {
    index.set(report.reportId, {
      filerId: report.filerId,
      latest: newest.get(reportSlot(report)) === report,
    });
  }
  return index;
}

/** True when report `a` is newer than `b`: a later year, then a later filing. */
function newerReport(a: PaReport, b: PaReport): boolean {
  return a.year !== b.year ? a.year > b.year : filedAfter(a, b);
}

/** True when a filer file's office code names a House or Senate seat or a statewide office. */
export function paSeatOffice(office: string | null): boolean {
  return (
    office !== null &&
    (Object.hasOwn(PA_CHAMBER_OFFICES, office) || Object.hasOwn(PA_STATEWIDE_OFFICES, office))
  );
}

/**
 * The filers whose reports name a House or Senate seat or a statewide office: one per FILERID, its
 * office and district those of its newest report that names one, named by the filer name its
 * reports carry most (the newest on a tie). Ascending `filerId`.
 */
export function paFilersOf(reports: Iterable<PaReport>): {
  filers: StateFiler[];
  variants: number;
} {
  const byFiler = new Map<string, PaReport[]>();
  for (const report of reports) {
    const list = byFiler.get(report.filerId) ?? [];
    list.push(report);
    byFiler.set(report.filerId, list);
  }
  const filers: StateFiler[] = [];
  let variants = 0;
  for (const [filerId, list] of byFiler) {
    let seat: PaReport | null = null;
    let newest: { report: PaReport; name: string } | null = null;
    const names = new Map<string, number>();
    for (const report of list) {
      if (paSeatOffice(report.office)) {
        if (seat === null || newerReport(report, seat)) seat = report;
      }
      if (report.name !== null) {
        names.set(report.name, (names.get(report.name) ?? 0) + 1);
        if (newest === null || newerReport(report, newest.report)) {
          newest = { report, name: report.name };
        }
      }
    }
    if (seat === null || newest === null) {
      continue;
    }
    variants += names.size - 1;
    let name = newest.name;
    let most = names.get(name) ?? 0;
    for (const [candidate, count] of [...names].sort(([a], [b]) => byteOrder(a, b))) {
      if (count > most) {
        name = candidate;
        most = count;
      }
    }
    filers.push({
      filerId,
      officeText: seat.office,
      district: seat.district,
      candidateName: name,
      electionYear: null,
    });
  }
  filers.sort((a, b) => byteOrder(a.filerId, b.filerId));
  return { filers, variants };
}

/** What the row parser classifies with: the run's classifier and the columns it may read. */
export type PaReader = { readonly classifier: StateClassifier; readonly readable: PaReadable };

export type PaPartOutcome =
  | { kind: 'named'; row: StateContributionRow }
  | {
      kind: 'individual';
      filerId: string;
      reportId: string;
      date: string;
      amountCents: number;
      contributorClass: string;
      category: CategoryResult;
      /** False for an unclassified row: summed with no category and never classified. */
      classified: boolean;
      contributor: ContributorHash | null;
      counted: boolean;
    }
  | { kind: 'superseded' }
  | { kind: 'drop'; reason: string };

/** The wanted reports of a read: each report id's filer and whether it is its slot's latest. */
export type PaWanted = {
  readonly reports: ReadonlyMap<string, PaIndexed>;
  readonly filerIds: ReadonlySet<string>;
};

/**
 * One contributions row of a wanted filer, as one outcome per contribution on its line: a
 * contribution dated outside the window adds nothing; in the window, a report a later report
 * supersedes adds nothing, an in-kind contribution is dropped, an organisation's row is named with
 * the classifier's proposal, an individual's is a total's part with no name (its name and ZIP code
 * hashed and its employer and occupation classified here, then dropped), a row that files no section
 * is a total's part with no category, and any other section is yielded with no name so the run
 * reports the code. A row of a filer the read does not want gives nothing.
 */
export function parsePaContribution(
  record: readonly string[],
  cols: Columns,
  window: StateWindow,
  wanted: PaWanted,
  reader: PaReader = { classifier: unclassifiedStateClassifier(), readable: NOTHING_READABLE },
): PaPartOutcome[] {
  const reportId = cell(record, cols.at('CampaignFinanceID'));
  const report = wanted.reports.get(reportId);
  if (report === undefined) {
    return wanted.filerIds.has(cell(record, cols.at('FilerID')))
      ? [{ kind: 'drop', reason: 'report_unknown' }]
      : [];
  }
  if (!wanted.filerIds.has(report.filerId)) {
    return [];
  }
  const section = cell(record, cols.at('Section')).toUpperCase();
  const category = Object.hasOwn(CLASSES, section) ? CLASSES[section] : undefined;
  const outcomes: PaPartOutcome[] = [];
  let individual: {
    contributor: ContributorHash | null;
    employer: string | null;
    occupation: string | null;
  } | null = null;
  for (const [dateColumn, amountColumn] of PA_DATE_PAIRS) {
    const dateText = cell(record, cols.at(dateColumn));
    const amountText = cell(record, cols.at(amountColumn));
    if (ZERO.test(dateText) && ZERO.test(amountText)) {
      continue;
    }
    const date = parsePaDate(dateText);
    const amountCents = centsOf(amountText);
    if (date === null || amountCents === null) {
      outcomes.push({ kind: 'drop', reason: 'row_invalid' });
      continue;
    }
    if (date < window.from || date > window.to) {
      continue;
    }
    if (!report.latest) {
      outcomes.push({ kind: 'superseded' });
      continue;
    }
    if (PA_IN_KIND_SECTIONS.includes(section)) {
      outcomes.push({ kind: 'drop', reason: 'in_kind' });
      continue;
    }
    if (category === 'unclassified') {
      outcomes.push({
        kind: 'individual',
        filerId: report.filerId,
        reportId,
        date,
        amountCents,
        contributorClass: section,
        category: NO_CATEGORY,
        classified: false,
        contributor: null,
        counted: false,
      });
      continue;
    }
    if (category === 'individual') {
      const { classifier, readable } = reader;
      individual ??= {
        contributor: readable.count
          ? (() => {
              const name = optional(record, cols.at(PA_COUNT_COLUMNS.name));
              return name === null
                ? null
                : classifier.hash(name, optional(record, cols.at(PA_COUNT_COLUMNS.zip)));
            })()
          : null,
        employer: readable.employer ? optional(record, cols.at(PA_TEXT_COLUMNS.employer)) : null,
        occupation: readable.occupation
          ? optional(record, cols.at(PA_TEXT_COLUMNS.occupation))
          : null,
      };
      const result = classifier.classify(
        { kind: 'individual', employer: individual.employer, occupation: individual.occupation },
        individual.contributor,
        amountCents,
      );
      outcomes.push({
        kind: 'individual',
        filerId: report.filerId,
        reportId,
        date,
        amountCents,
        contributorClass: section,
        category: result,
        classified: true,
        contributor: individual.contributor,
        counted: readable.count,
      });
      continue;
    }
    const organisationName =
      category === 'organisation' || category === 'party_caucus'
        ? optional(record, cols.at('CONTRIBUTOR'))
        : null;
    outcomes.push({
      kind: 'named',
      row: {
        filerId: report.filerId,
        reportId,
        date,
        amountCents,
        contributorClass: section,
        organisationName,
        industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
        contributorsCapped: null,
      },
    });
  }
  return outcomes;
}

/** An expense row's date that cannot be read: the run counts the row unreadable. */
const UNREADABLE_DATE = '';

export type PaExpenseOutcome =
  | { kind: 'row'; row: StateExpenditureRow; unreadable: boolean }
  | { kind: 'superseded' }
  | { kind: 'drop'; reason: string }
  | { kind: 'skip' };

/**
 * One expense row of a wanted filer: a payment dated outside the window adds nothing; in the
 * window, a report a later report supersedes adds nothing; a row whose date or amount cannot be
 * read is yielded marked unreadable (its date empty, or its amount not a number), never dropped,
 * so the run withholds its filer's second source rather than compare a sum that lacks it. The
 * description is passed on for the purpose lookup only, and the payee's name and ZIP code for the
 * payee test only. A row of a report the filer file does not list is dropped and counted.
 */
export function parsePaExpense(
  record: readonly string[],
  cols: Columns,
  window: StateWindow,
  wanted: PaWanted,
): PaExpenseOutcome {
  const reportId = cell(record, cols.at('CampaignFinanceID'));
  const report = wanted.reports.get(reportId);
  if (report === undefined) {
    return wanted.filerIds.has(cell(record, cols.at('FILERID')))
      ? { kind: 'drop', reason: 'expense_report_unknown' }
      : { kind: 'skip' };
  }
  if (!wanted.filerIds.has(report.filerId)) {
    return { kind: 'skip' };
  }
  const date = parsePaDate(cell(record, cols.at('EXPDATE')));
  if (date !== null && (date < window.from || date > window.to)) {
    return { kind: 'skip' };
  }
  if (!report.latest) {
    return { kind: 'superseded' };
  }
  const amountCents = centsOf(cell(record, cols.at('EXPAMT')));
  return {
    kind: 'row',
    unreadable: date === null || amountCents === null,
    row: {
      filerId: report.filerId,
      reportId,
      date: date ?? UNREADABLE_DATE,
      amountCents: amountCents ?? Number.NaN,
      purposeCode: null,
      purposeText: optional(record, cols.at('EXPDESC')),
      payeeName: optional(record, cols.at('EXPNAME')),
      payeeEntityCode: null,
      payeeZip: optional(record, cols.at('ZIPCODE')),
    },
  };
}

/**
 * The calendar years a two-year window covers, oldest first, never after `today`'s year: a year
 * not yet begun has no file to read (its 404 would read as a missing year).
 */
export function windowYears(window: StateWindow, today: string): number[] {
  const first = Number.parseInt(window.from.slice(0, 4), 10);
  const last = Math.min(
    Number.parseInt(window.to.slice(0, 4), 10),
    Number.parseInt(today.slice(0, 4), 10),
  );
  const years: number[] = [];
  for (let year = first; year <= last; year += 1) years.push(year);
  return years;
}

/** The years whose filer files list the filers: from the first money year to `today`'s year. */
export function filerYears(today: string): number[] {
  const last = Number.parseInt(today.slice(0, 4), 10);
  const years: number[] = [];
  for (let year = STATE_MONEY_FIRST_YEAR; year <= last; year += 1) years.push(year);
  return years;
}

// ---------------------------------------------------------------------------------------------
// Streaming the zip

/** UTF-8 with the byte-order mark removed and invalid bytes replaced. */
class Utf8Decode extends Transform {
  private readonly decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: false });

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    done(null, this.decoder.decode(chunk, { stream: true }));
  }

  override _flush(done: TransformCallback): void {
    done(null, this.decoder.decode());
  }
}

/** Counts of the lines the reader could not take. */
export type CsvCounts = { malformed: number; csvErrors: number };

/**
 * The records of one member: `onHeader` sees the header first and returns the column it lacks, or
 * null; a lacking column ends the read with that column. A record whose field count is not the
 * header's is counted and skipped, as is one the parser cannot read.
 */
export async function readPaCsv(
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
  const records = pipeline(body, new Utf8Decode(), parser, () => undefined);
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
  return null;
}

/**
 * `readZipSequential` over a response body. A body that fails (an idle timeout, a reset) ends the
 * member being read with the same error, so no reader is left waiting on a member that never ends.
 */
export async function readPaZip(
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

/** A member's file name without the folder the zip holds it in. */
export function memberFile(name: string): string {
  return name.slice(name.lastIndexOf('/') + 1);
}

/** The UTC date of an HTTP date header; null when absent or unreadable. */
function headerDate(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

export type PaAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
  /** The years whose filer files list the filers; `filerYears` when absent. */
  readonly years?: (today: string) => readonly number[];
};

type PaDosAdapter = StateMoneyAdapter &
  Required<Pick<StateMoneyAdapter, 'expenditures'>> & { report(): AdapterReport };

function windowKey(window: StateWindow): string {
  return `${window.rule}|${String(window.cycle)}|${window.from}|${window.to}|${window.chamber ?? ''}|${window.filerIds.join(',')}`;
}

/** What the reads of a window's expense members kept, and their counts. */
type ExpenseRead = { rows: StateExpenditureRow[]; read: number; unreadable: number };

/** A member reader of one pass: it reads the member and returns the column its header lacked, or null. */
type MemberReader = (open: () => Readable) => Promise<string | null>;

/** One year's filer file, read once per adapter. */
type PaYear = { readonly reports: readonly PaReport[]; readonly index: Map<string, PaIndexed> };

/** One fresh `pa-dos` adapter: it remembers each year's reports, header checks and counts. */
export function makePaDosAdapter(deps: PaAdapterDeps = {}): PaDosAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const yearsOf = deps.years ?? filerYears;
  const tally = new CategoryCentsTally();
  let entry: Promise<SourceEntry | null> | null = null;
  const unrecordedLogged = new Set<string>();
  let today: string | null = null;
  /** The newest year read and its zip's edition. */
  let newest: { year: number; edition: string | null } | null = null;
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;
  const years = new Map<number, PaYear>();
  let filerList: StateFiler[] | null = null;
  /** The expenditures a contributions pass read with the receipts, by window. */
  const spendCache = new Map<string, StateExpenditureRow[]>();

  const sourceEntry = (): Promise<SourceEntry | null> => {
    entry ??= loadRegister().then((all) => all.find((item) => item.id === PA_DATASET_ID) ?? null);
    return entry;
  };

  const recordedColumns = async (pattern: RegExp): Promise<readonly string[] | null> =>
    (await sourceEntry())?.files?.find((file) => pattern.test(file.name))?.columns ?? null;

  /** The recorded header check of one file: each column read is in its recorded columns. */
  const checkRecorded = async (
    ctx: RunContext,
    pattern: RegExp,
    label: string,
    columns: readonly string[],
  ): Promise<void> => {
    const recorded = await recordedColumns(pattern);
    if (recorded === null) {
      if (!unrecordedLogged.has(label)) {
        unrecordedLogged.add(label);
        ctx.log.info('pa_dos.fields_unrecorded', { dataset: PA_DATASET_ID, file: label });
      }
      return;
    }
    const listed = new Set(recorded);
    for (const column of columns) {
      if (!listed.has(column)) {
        throw new PaFieldsChanged(PA_DATASET_ID, column);
      }
    }
  };

  /**
   * One stream of a year's zip through the fetcher, reading the named members and stopping once each
   * was read; nothing is stored. 'absent' when the current year's zip answers 404 (it may not be
   * published yet); a 404 for an earlier year throws.
   */
  const stream = async (
    ctx: RunContext,
    year: number,
    readers: ReadonlyMap<string, MemberReader>,
  ): Promise<'read' | 'absent'> => {
    today = ctx.today;
    requests += 1;
    const failure: { error: Error | null } = { error: null };
    const read = new Set<string>();
    let edition: string | null = null;
    const result = await ctx.fetcher.stream(
      { url: paZipUrl(year), class: 'dataset', maxBytes: PA_ZIP_MAX_BYTES },
      async (body, meta) => {
        if (meta.status < 200 || meta.status > 299) {
          failure.error = new PaFetchFailed(`status ${String(meta.status)}`);
          return 'abort';
        }
        edition = headerDate(meta.lastModified);
        try {
          const outcome = await readPaZip(body, async (name, open) => {
            const reader = readers.get(memberFile(name));
            if (reader === undefined) {
              return 'skip';
            }
            const missing = await reader(open);
            if (missing !== null) {
              failure.error = new PaFieldsChanged(PA_DATASET_ID, missing);
              return 'stop';
            }
            read.add(memberFile(name));
            return read.size === readers.size ? 'stop' : 'consume';
          });
          return outcome.stopped ? 'abort' : 'done';
        } catch (error) {
          failure.error = error instanceof Error ? error : new PaFetchFailed('consumer');
          return 'abort';
        }
      },
    );
    if (failure.error !== null) {
      throw failure.error;
    }
    switch (result.kind) {
      case 'streamed':
        break;
      case 'disallowed':
        throw new PaSourceRefused(PA_DATASET_ID, result.reason);
      case 'challenge':
        throw new PaSourceRefused(PA_DATASET_ID, 'challenge');
      case 'error':
        if (result.status === 404) {
          if (String(year) === ctx.today.slice(0, 4)) {
            bump(dropped, 'year_absent');
            return 'absent';
          }
          throw new PaDosError('year_missing');
        }
        throw new PaFetchFailed(
          result.status === null ? result.reason : `status ${String(result.status)}`,
        );
      case 'not_modified':
        throw new PaFetchFailed('not_modified');
    }
    if (result.status < 200 || result.status > 299) {
      throw new PaFetchFailed(`status ${String(result.status)}`);
    }
    if (read.size !== readers.size) {
      throw new PaDosError('member_missing');
    }
    if (newest === null || year >= newest.year) {
      newest = { year, edition };
    }
    return 'read';
  };

  /** One year's filer file, read once: every report, and the index of each report's slot. */
  const readYear = async (ctx: RunContext, year: number): Promise<PaYear> => {
    const known = years.get(year);
    if (known !== undefined) {
      return known;
    }
    await checkRecorded(ctx, RECORDED_FILER, 'filer', PA_FILER_COLUMNS);
    const started = performance.now();
    const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
    const reports: PaReport[] = [];
    let rows = 0;
    const outcome = await stream(
      ctx,
      year,
      new Map<string, MemberReader>([
        [
          paFilerMember(year),
          async (open) => {
            let cols: Columns | null = null;
            return readPaCsv(
              open(),
              counts,
              (header) => {
                cols = columnsOf(header, PA_FILER_COLUMNS);
                return cols.missing;
              },
              (record) => {
                if (cols === null) {
                  return;
                }
                rows += 1;
                const parsed = parsePaReport(record, cols);
                if (parsed.kind === 'drop') {
                  bump(dropped, parsed.reason);
                } else {
                  reports.push(parsed.report);
                }
              },
            );
          },
        ],
      ]),
    );
    bump(dropped, 'malformed_line', counts.malformed);
    bump(dropped, 'csv_error', counts.csvErrors);
    const data: PaYear = { reports, index: reportIndex(reports) };
    years.set(year, data);
    ctx.log.info('pa_dos.pass', {
      dataset: PA_DATASET_ID,
      year,
      member: 'filer',
      absent: outcome === 'absent',
      rows_read: rows,
      seconds: Math.round((performance.now() - started) / 1000),
    });
    return data;
  };

  const readFilers = async (ctx: RunContext): Promise<StateFiler[]> => {
    if (filerList !== null) {
      return filerList;
    }
    const all: PaReport[] = [];
    for (const year of yearsOf(ctx.today)) {
      all.push(...(await readYear(ctx, year)).reports);
    }
    const built = paFilersOf(all);
    filerList = built.filers;
    ctx.log.info('pa_dos.filers', {
      filers: built.filers.length,
      reports: all.length,
      variants: built.variants,
    });
    return filerList;
  };

  /** The reader of a year's expense member, into `into`; a lacking column ends it. */
  const expenseReader =
    (window: StateWindow, wanted: PaWanted, counts: CsvCounts, into: ExpenseRead): MemberReader =>
    async (open) => {
      let cols: Columns | null = null;
      return readPaCsv(
        open(),
        counts,
        (header) => {
          cols = columnsOf(header, PA_EXPENSE_COLUMNS);
          return cols.missing;
        },
        (record) => {
          if (cols === null) {
            return;
          }
          const outcome = parsePaExpense(record, cols, window, wanted);
          if (outcome.kind === 'skip') {
            return;
          }
          into.read += 1;
          switch (outcome.kind) {
            case 'superseded':
              bump(dropped, 'expense_superseded');
              break;
            case 'drop':
              bump(dropped, outcome.reason);
              break;
            case 'row':
              if (outcome.unreadable) into.unreadable += 1;
              into.rows.push(outcome.row);
              break;
          }
        },
      );
    };

  /** The wanted reports of a year's index: those of the window's filers. */
  const wantedOf = (
    index: ReadonlyMap<string, PaIndexed>,
    filerIds: ReadonlySet<string>,
  ): PaWanted => {
    const reports = new Map<string, PaIndexed>();
    for (const [reportId, report] of index) {
      if (filerIds.has(report.filerId)) reports.set(reportId, report);
    }
    return { reports, filerIds };
  };

  const logExpenses = (ctx: RunContext, window: StateWindow, read: ExpenseRead): void => {
    ctx.log.info('pa_dos.expenditures', {
      dataset: PA_DATASET_ID,
      cycle: window.cycle,
      rows_read: read.read,
      rows_kept: read.rows.length,
      rows_unreadable: read.unreadable,
    });
  };

  /**
   * The window's expenditures alone, when no contributions pass read them: one more pass per year
   * that reads only the expense member (counted in `requests`).
   */
  const readExpenses = async (
    ctx: RunContext,
    window: StateWindow,
  ): Promise<StateExpenditureRow[]> => {
    await checkRecorded(ctx, RECORDED_EXPENSE, 'expense', PA_EXPENSE_COLUMNS);
    const filerIds = new Set(window.filerIds);
    const read: ExpenseRead = { rows: [], read: 0, unreadable: 0 };
    for (const year of windowYears(window, ctx.today)) {
      const { index } = await readYear(ctx, year);
      const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
      await stream(
        ctx,
        year,
        new Map<string, MemberReader>([
          [paExpenseMember(year), expenseReader(window, wantedOf(index, filerIds), counts, read)],
        ]),
      );
      bump(dropped, 'malformed_line', counts.malformed);
      bump(dropped, 'csv_error', counts.csvErrors);
    }
    logExpenses(ctx, window, read);
    return read.rows;
  };

  /** The contributions of the window's filers, year by year, with every individual summed. */
  const readWindow = async (
    ctx: RunContext,
    window: StateWindow,
  ): Promise<{ named: StateContributionRow[]; individuals: StateContributionRow[] }> => {
    await checkRecorded(ctx, RECORDED_FILER, 'filer', PA_FILER_COLUMNS);
    await checkRecorded(ctx, RECORDED_CONTRIB, 'contrib', PA_CONTRIB_COLUMNS);
    await checkRecorded(ctx, RECORDED_EXPENSE, 'expense', PA_EXPENSE_COLUMNS);
    const recorded = await recordedColumns(RECORDED_CONTRIB);
    const filerIds = new Set(window.filerIds);
    const named: StateContributionRow[] = [];
    const sums = new IndividualSums(tally, idOrder);
    const expenses: ExpenseRead = { rows: [], read: 0, unreadable: 0 };
    for (const year of windowYears(window, ctx.today)) {
      const { index } = await readYear(ctx, year);
      const wanted = wantedOf(index, filerIds);
      const started = performance.now();
      const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
      let rows = 0;
      const outcome = await stream(
        ctx,
        year,
        new Map<string, MemberReader>([
          [
            paContribMember(year),
            async (open) => {
              let cols: Columns | null = null;
              let reader: PaReader = { classifier, readable: NOTHING_READABLE };
              return readPaCsv(
                open(),
                counts,
                (header) => {
                  cols = columnsOf(header, PA_CONTRIB_COLUMNS);
                  reader = { classifier, readable: paReadable(header, recorded) };
                  return cols.missing;
                },
                (record) => {
                  if (cols === null) {
                    return;
                  }
                  const parts = parsePaContribution(record, cols, window, wanted, reader);
                  if (parts.length > 0) {
                    rows += 1;
                  }
                  for (const part of parts) {
                    switch (part.kind) {
                      case 'superseded':
                        duplicatesRemoved += 1;
                        bump(dropped, 'superseded_amendment');
                        break;
                      case 'drop':
                        bump(dropped, part.reason);
                        break;
                      case 'named':
                        if (
                          part.row.organisationName === null &&
                          CLASSES[part.row.contributorClass] === 'organisation'
                        ) {
                          bump(dropped, 'entity_unnamed');
                        }
                        named.push(part.row);
                        break;
                      case 'individual':
                        sums.add({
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
                        break;
                    }
                  }
                },
              );
            },
          ],
          [paExpenseMember(year), expenseReader(window, wanted, counts, expenses)],
        ]),
      );
      bump(dropped, 'malformed_line', counts.malformed);
      bump(dropped, 'csv_error', counts.csvErrors);
      rowsRead += rows;
      ctx.log.info('pa_dos.pass', {
        dataset: PA_DATASET_ID,
        year,
        member: 'contrib',
        absent: outcome === 'absent',
        rows_read: rows,
        seconds: Math.round((performance.now() - started) / 1000),
      });
    }
    logExpenses(ctx, window, expenses);
    spendCache.set(windowKey(window), expenses.rows);
    return { named, individuals: sums.rows() };
  };

  const adapter: PaDosAdapter = {
    id: 'pa-dos',
    state: 'PA',

    async *filers(ctx) {
      yield* await readFilers(ctx);
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new PaDosError('window_rule_unsupported');
      }
      const { named, individuals } = await readWindow(ctx, window);
      yield* named;
      yield* individuals;
    },

    async *expenditures(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new PaDosError('window_rule_unsupported');
      }
      const key = windowKey(window);
      const cached = spendCache.get(key);
      if (cached !== undefined) {
        spendCache.delete(key);
        yield* cached;
        return;
      }
      yield* await readExpenses(ctx, window);
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null && newest !== null) {
        datasets[PA_DATASET_ID] = {
          edition: newest.edition ?? today,
          downloaded_on: today,
          source_url: paZipUrl(newest.year),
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

export const paDosEntry: StateAdapterEntry = {
  id: 'pa-dos',
  state: 'PA',
  profile: paDosProfile,
  create: (classifier) => makePaDosAdapter({ classifier }),
};
