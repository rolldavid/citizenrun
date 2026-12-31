// North Carolina State Board of Elections campaign finance (PIPE-money-state-nc): the `nc-sbe-cf`
// state funding adapter. The board publishes no bulk file, so the transaction search is exported
// through its own search form in the form session (D-325 class b), one export per window and
// office (the two chambers, then each Council of State office), and each committee's candidate is
// read from the board's committee page once and cached. The export carries no office column, so a
// committee's office is the one its export searched.
// The clearance runs before any session opens: the source's terms must be recorded and free of a
// conflict, and robots.txt is read and recorded for each path (D-982). No agency is contacted
// (D-415 row 5). An individual's row is never named: its name column is not read, and its money
// leaves the adapter only as one total per filer and class (INV-75). The expenditure side of the same
// search is exported once per window and chamber in the same way (PIPE-money-state step 4b): a
// row's purpose text goes to the run's purpose lookup only, and the export files no payee entity,
// so every payee is an individual whose name and ZIP code go to the run's in-memory count only. The
// export's bytes are parsed in memory and never stored (INV-86).
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import { IsoDateSchema } from '@citizenrun/shared';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import { FormExportError, openFormSession, pacing } from '../../lib/fetch/form-export.ts';
import type { FormSession, FormStep } from '../../lib/fetch/form-export.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import type { CategoryResult, ContributorHash } from '../../money/categories/classify.ts';
import { cycleOfDate } from '../../money/period.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
  countColumnReadable,
  organisationProposal,
  safeOrganisationName,
  textColumnReadable,
  unclassifiedStateClassifier,
} from '../../money/state/rows-individuals.ts';
import { validateFiledReports } from '../../money/state/filed-reports.ts';
import { datedCyclesSince, validateNoReportMark } from '../../money/state/scope.ts';
import type {
  AdapterReport,
  Chamber,
  ContributorCategory,
  HeldFiledReport,
  HeldNoReportMark,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateExpenditureRow,
  StateFiledReport,
  StateFiler,
  StateMoneyAdapter,
  StateNoReportRegisterMark,
  StateWindow,
} from '../../money/state/types.ts';

export const NC_DATASET_ID = 'nc-sbe-cf';
export const SOURCE_IDS = ['nc-sbe-cf'] as const;
export const NC_SEARCH_PAGE = 'https://cf.ncsbe.gov/CFTxnLkup/AdvancedSearch';
/** The search form's export target, for the report and the fixtures' sidecars. */
export const NC_EXPORT_URL = 'https://cf.ncsbe.gov/CFTxnLkup/Export';

const NC_ORIGIN = 'https://cf.ncsbe.gov';
const NC_STATE = 'NC';

/** The board's committee search by organisation name, as a visitor opens it. */
export function ncLookupUrl(committeeName: string): string {
  return `${NC_ORIGIN}/CFOrgLkup/CommitteeGeneralResult?name=${encodeURIComponent(committeeName)}&useOrgName=True&useCandName=False&useInHouseName=False&useAcronym=False`;
}

/** The filer's document page: the committee's reports, by its id and the board's group id. */
export function ncFilerPageUrl(sboeId: string, orgGroupId: number): string {
  return `${NC_ORIGIN}/CFOrgLkup/DocumentGeneralResult/?SID=${encodeURIComponent(sboeId)}&OGID=${String(orgGroupId)}`;
}

export const NC_OFFICE_CHECKBOX = { house: '#chkOffice_NSHS', senate: '#chkOffice_NCSN' } as const;
/** The search's two sides: every receipt type, or every expenditure type. */
export const NC_SIDE_CHECKBOX = {
  receipts: '#chkReceiptAll',
  expenditures: '#chkExpenditureAll',
} as const;
export type NcSide = keyof typeof NC_SIDE_CHECKBOX;
/** The search page's own labels of the two offices. */
export const NC_OFFICE_TEXT = { house: 'N.C. House', senate: 'N.C. Senate' } as const;

/** A Council of State office as the search page lists it: its office code, its label, its type. */
export type NcStatewideOffice = {
  /** The page's office code, padded as the page pads it. */
  readonly code: string;
  /** The page's label of the office. */
  readonly text: string;
  /** The office_type_id the office is, among STATE_SCOPE_STATEWIDE_TYPES. */
  readonly officeTypeId: string;
};

/**
 * The ten Council of State offices (N.C. Const. art. III, secs. 2(1) and 7(1)) as the search page's
 * office checkboxes list them, read on 2026-12-20. The page pads a three-letter code with a space,
 * in the checkbox's id as in its value.
 */
export const NC_STATEWIDE_OFFICES: readonly NcStatewideOffice[] = [
  { code: 'GOV ', text: 'Governor', officeTypeId: 'governor' },
  { code: 'LTGV', text: 'Lieutenant Governor', officeTypeId: 'statewide-executive-other' },
  { code: 'SECS', text: 'Secretary of State', officeTypeId: 'secretary-of-state' },
  { code: 'SAUD', text: 'State Auditor', officeTypeId: 'statewide-executive-other' },
  { code: 'STRS', text: 'State Treasurer', officeTypeId: 'state-treasurer' },
  {
    code: 'SUPI',
    text: 'Superintendent of Public Instruction',
    officeTypeId: 'statewide-executive-other',
  },
  { code: 'ATGN', text: 'Attorney General', officeTypeId: 'attorney-general' },
  { code: 'COA ', text: 'Commissioner of Agriculture', officeTypeId: 'statewide-executive-other' },
  { code: 'COL ', text: 'Commissioner of Labor', officeTypeId: 'labor-commissioner' },
  { code: 'COI ', text: 'Commissioner of Insurance', officeTypeId: 'insurance-commissioner' },
];

/** The search page's checkbox of a Council of State office, by its id as the page writes it. */
export function ncStatewideCheckbox(office: NcStatewideOffice): string {
  return `[id="chkOffice_${office.code}"]`;
}

/** What one export searches: a chamber, or a Council of State office. */
export type NcExportOffice = Chamber | NcStatewideOffice;

/** The exports of one window, in order: the House, the Senate, then the Council of State. */
export const NC_EXPORT_OFFICES: readonly NcExportOffice[] = [
  'house',
  'senate',
  ...NC_STATEWIDE_OFFICES,
];

/** The office text a filer of the office's export carries: the search page's label. */
export function ncOfficeText(office: NcExportOffice): string {
  return typeof office === 'string' ? NC_OFFICE_TEXT[office] : office.text;
}

/** Committee ids, candidates' names and the board's group ids only: public facts. */
export const NC_COMMITTEE_CACHE_KEY = 'pipeline-state/funding/nc-sbe-cf-committees.json';
export const NC_COMMITTEE_REFRESH_DAYS = 90;
export const NC_EXPORT_MAX_BYTES = 200_000_000;
export const NC_LOOKUP_MAX_BYTES = 5_000_000;
export const NC_EXPORT_VISIBLE_TIMEOUT_MS = 120_000;
export const NC_DOWNLOAD_TIMEOUT_MS = 300_000;

/** The export's columns this adapter reads, each by the first of its names the header holds. */
export const NC_COLUMNS = {
  name: ['Name'],
  type: ['Transction Type', 'Transaction Type'],
  committeeName: ['Committee Name'],
  committeeId: ['Committee SBoE ID'],
  report: ['Report Name'],
  date: ['Date Occured', 'Date Occurred'],
  amount: ['Amount'],
} as const;

type NcColumn = keyof typeof NC_COLUMNS;

/** Transaction types that are not contributions: dropped by type. */
export const NC_NOT_CONTRIBUTION: readonly string[] = [
  'Outstanding Loan',
  'Loan',
  'Forgiven Loan',
  'Refund',
  'Interest',
];

/** The paths whose robots.txt reading the policy line records. */
export const NC_POLICY_PATHS = [
  '/CFTxnLkup/AdvancedSearch',
  '/CFTxnLkup/Results',
  '/CFTxnLkup/Export',
  '/CFOrgLkup/CommitteeGeneralResult',
] as const;

const COMMITTEE_ID = /^[A-Za-z0-9._:-]{1,64}$/u;
const AMENDMENT_SUFFIX = ' (Amendment)';

export const NcCommitteeCacheSchema: z.ZodType<
  Record<string, { cand_name: string | null; org_group_id: number | null; checked_on: string }>
> = z.record(
  z.string().regex(COMMITTEE_ID),
  z.strictObject({
    cand_name: z.string().min(1).max(300).nullable(),
    org_group_id: z.int().positive().nullable(),
    checked_on: IsoDateSchema,
  }),
);

type CommitteeCache = z.infer<typeof NcCommitteeCacheSchema>;

// ---------------------------------------------------------------------------------------------
// Errors

/** A column or a control of the source is not where the adapter reads it. */
export class NcFieldsChanged extends Error {
  override readonly name = 'NcFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

/** The host refused the session: nothing is retried from another network or agent (D-087). */
export class NcSourceRefused extends Error {
  override readonly name = 'NcSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The source's register entry does not clear it for a scripted read; no request was made. */
export class NcSourceNotCleared extends Error {
  override readonly name = 'NcSourceNotCleared';
  readonly reason: 'forbidden' | 'terms_not_recorded' | 'terms_conflict' | 'robots_disallowed';

  constructor(reason: 'forbidden' | 'terms_not_recorded' | 'terms_conflict' | 'robots_disallowed') {
    super(`source_not_cleared: ${reason}`);
    this.reason = reason;
  }
}

/** An export ended without bytes for a reason other than a refusal or a missing control. */
export class NcExportFailed extends Error {
  override readonly name = 'NcExportFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`export_failed: ${reason}`);
    this.reason = reason;
  }
}

/** The run asked for a window this adapter does not read. */
export class NcWindowUnsupported extends Error {
  override readonly name = 'NcWindowUnsupported';
  readonly reason = 'window_rule_unsupported';

  constructor(rule: string) {
    super(`window_rule_unsupported: ${rule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  Individual: 'individual',
  General: 'individual',
  'Contrib to Reimburse': 'individual',
  'Party Comm': 'party_caucus',
  'Non-Party Comm': 'organisation',
  'Outside Source': 'organisation',
  Nonprofit: 'organisation',
};

const CHAMBERS: Readonly<Record<string, Chamber>> = {
  'N.C. HOUSE': 'house',
  'N.C. SENATE': 'senate',
};

const STATEWIDE_TYPES: ReadonlyMap<string, string> = new Map(
  NC_STATEWIDE_OFFICES.map((office) => [office.text.toUpperCase(), office.officeTypeId]),
);

const NC_STATEWIDE_OFFICE_KEYS: Readonly<Record<string, string>> = {
  'LIEUTENANT GOVERNOR': 'lieutenant-governor',
  'STATE AUDITOR': 'auditor',
  'SUPERINTENDENT OF PUBLIC INSTRUCTION': 'superintendent-of-public-instruction',
  'COMMISSIONER OF AGRICULTURE': 'agriculture-commissioner',
};

const REPORT_ID_GROUP = /^([1-9][0-9]{0,11})\|/u;

/** A transaction type's category; undefined for a type the profile does not list. */
function categoryOf(type: string): ContributorCategory | undefined {
  return Object.hasOwn(CLASSES, type) ? CLASSES[type] : undefined;
}

export const ncSbeCfProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_full_name', 'office_full_name'],
  chamberOf(officeText) {
    return officeText === null ? null : (CHAMBERS[officeText.trim().toUpperCase()] ?? null);
  },
  termYears: null,
  statewideOfficeOf(officeText) {
    return officeText === null
      ? null
      : (STATEWIDE_TYPES.get(officeText.trim().toUpperCase()) ?? null);
  },
  statewideOfficeKeyOf(officeText) {
    if (officeText === null) return null;
    const text = officeText.trim().toUpperCase();
    return Object.hasOwn(NC_STATEWIDE_OFFICE_KEYS, text)
      ? (NC_STATEWIDE_OFFICE_KEYS[text] ?? null)
      : null;
  },
  duplicateRule: 'superseded_original',
  reportUrl(reportId, filerId) {
    const match = REPORT_ID_GROUP.exec(reportId);
    return match === null ? null : ncFilerPageUrl(filerId, Number(match[1]));
  },
  nameFormat: 'first_last',
  stateNameTokens: ['NORTH', 'CAROLINA', 'NC'],
  datasets: [NC_DATASET_ID],
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

/** The report id a row carries: the board's group id, when known, before a `|`. */
export function ncReportId(orgGroupId: number | null, reportName: string): string {
  return `${String(orgGroupId ?? 0)}|${reportName}`;
}

/** Trimmed, one leading `$` removed, and every comma between two digits removed. */
export function cleanAmount(text: string): string {
  return text
    .trim()
    .replace(/^\$/u, '')
    .replace(/(?<=\d),(?=\d)/gu, '');
}

function isoDay(year: number, month: number, day: number): string | null {
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1) {
    return null;
  }
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > days) {
    return null;
  }
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** `MM/DD/YYYY` or `M/D/YYYY` (a time after a space ignored), or a `YYYY-MM-DD` prefix. */
export function parseSourceDate(text: string): string | null {
  const value = text.trim();
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: .*)?$/u.exec(value);
  if (us !== null) {
    return isoDay(Number(us[3]), Number(us[1]), Number(us[2]));
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?![0-9])/u.exec(value);
  if (iso !== null) {
    return isoDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  return null;
}

/** `YYYY-MM-DD` as the search form's `MM/DD/YYYY`. */
function formDate(iso: string): string {
  return `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
}

/**
 * The search: all receipts (or all expenditures), candidate committees, all parties, the chamber's
 * office and the window.
 * A Council of State office is searched in a chamber's place the same way.
 */
export function formStepsFor(
  window: { from: string; to: string },
  office: NcExportOffice,
  today: string,
  side: NcSide = 'receipts',
): FormStep[] {
  const end = window.to < today ? window.to : today;
  return [
    { kind: 'check', selector: NC_SIDE_CHECKBOX[side] },
    { kind: 'check', selector: '#chkCommittee_CNC' },
    { kind: 'check', selector: '#chkPartyAll' },
    {
      kind: 'check',
      selector:
        typeof office === 'string' ? NC_OFFICE_CHECKBOX[office] : ncStatewideCheckbox(office),
    },
    { kind: 'fill', selector: '#Filter_StartDate', value: formDate(window.from) },
    { kind: 'fill', selector: '#Filter_EndDate', value: formDate(end) },
    { kind: 'click', selector: '#btnSearch', waitForUrl: /\/CFTxnLkup\/Results/u },
  ];
}

export type NcRow = {
  readonly filerId: string;
  readonly reportName: string;
  readonly date: string;
  readonly amountCents: number;
  readonly contributorClass: string;
  readonly organisationName: string | null;
  /** An organisation's row: the classifier's proposal; null on an individual's row. */
  readonly industryKey: string | null;
  /** An individual's row: the classifier's answer, decided inside the parser. */
  readonly category: CategoryResult;
  /** An individual's keyed hash of name and ZIP code; null on any other row or with no name. */
  readonly contributor: ContributorHash | null;
  /** True when the export gave the columns the hash is made from. */
  readonly counted: boolean;
};

/** An individual's ZIP code: hashed with `Name` to count contributors. */
export const NC_COUNT_COLUMNS = { zip: 'Zip Code' } as const;
/** An individual's employer and occupation: read for the classifier only where recorded. */
export const NC_TEXT_COLUMNS = {
  employer: "Employer's Name/Specific Field",
  occupation: 'Profession/Job Title',
} as const;

/** What the export parser classifies with: the run's classifier and the recorded header. */
export type NcReader = {
  readonly classifier: StateClassifier;
  readonly recorded: readonly string[] | null;
};

/** Each logical column's header name: the first of its names the header holds. */
function resolveColumns(header: readonly string[]): Record<NcColumn, string> {
  const present = new Set(header);
  const out = {} as Record<NcColumn, string>;
  for (const key of Object.keys(NC_COLUMNS) as NcColumn[]) {
    const names: readonly string[] = NC_COLUMNS[key];
    const found = names.find((name) => present.has(name));
    if (found === undefined) {
      throw new NcFieldsChanged(NC_DATASET_ID, names[0] ?? key);
    }
    out[key] = found;
  }
  return out;
}

/** The header names this adapter reads from an export with `header`. */
export function ncColumnsRead(header: readonly string[]): string[] {
  return Object.values(resolveColumns(header));
}

/**
 * One export as rows. Only the columns of NC_COLUMNS are read, and on an individual's row the name
 * and ZIP code, hashed here, and the profession and employer where the recorded header names them,
 * classified here; each is dropped before the row is kept (12b invariant 6; D-946). No address or
 * purpose column is read. `committees` maps each committee id to its name as filed.
 */
export function parseNcExport(
  bytes: Uint8Array,
  reader: NcReader = { classifier: unclassifiedStateClassifier(), recorded: null },
): {
  header: string[];
  rows: NcRow[];
  committees: ReadonlyMap<string, string>;
  dropped: Record<string, number>;
} {
  const text = new TextDecoder('utf-8').decode(bytes);
  let header: string[] = [];
  const dropped: Record<string, number> = {};
  const records = parse<Record<string, string | undefined>>(text, {
    columns: (names: string[]) => {
      header = names.map((name) => name.trim());
      return header;
    },
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    skip_records_with_error: true,
    on_skip: () => {
      bump(dropped, 'csv_error');
      return undefined;
    },
  });
  const col = resolveColumns(header);
  const present = new Set(header);
  const { classifier } = reader;
  const counting = countColumnReadable(NC_COUNT_COLUMNS.zip, present, reader.recorded);
  const employerRead = textColumnReadable(NC_TEXT_COLUMNS.employer, present, reader.recorded);
  const occupationRead = textColumnReadable(NC_TEXT_COLUMNS.occupation, present, reader.recorded);
  const optional = (record: Record<string, string | undefined>, column: string): string | null => {
    const value = (record[column] ?? '').trim();
    return value === '' ? null : value;
  };
  const rows: NcRow[] = [];
  const committees = new Map<string, string>();
  for (const record of records) {
    const filerId = (record[col.committeeId] ?? '').trim();
    if (!COMMITTEE_ID.test(filerId)) {
      bump(dropped, 'row_invalid');
      continue;
    }
    if (!committees.has(filerId)) {
      committees.set(filerId, (record[col.committeeName] ?? '').trim());
    }
    const type = (record[col.type] ?? '').trim();
    if (NC_NOT_CONTRIBUTION.includes(type)) {
      bump(dropped, `not_contribution:${type}`);
      continue;
    }
    const date = parseSourceDate(record[col.date] ?? '');
    const reportName = (record[col.report] ?? '').trim();
    let amountCents: number | null;
    try {
      amountCents = parseCents(cleanAmount(record[col.amount] ?? ''));
    } catch (error) {
      if (!(error instanceof AmountFormatError)) {
        throw error;
      }
      amountCents = null;
    }
    if (date === null || amountCents === null || reportName === '') {
      bump(dropped, 'row_invalid');
      continue;
    }
    const category = categoryOf(type);
    if (category === 'individual') {
      const name = optional(record, col.name);
      const contributor =
        counting && name !== null
          ? classifier.hash(name, optional(record, NC_COUNT_COLUMNS.zip))
          : null;
      const result = classifier.classify(
        {
          kind: 'individual',
          employer: employerRead ? optional(record, NC_TEXT_COLUMNS.employer) : null,
          occupation: occupationRead ? optional(record, NC_TEXT_COLUMNS.occupation) : null,
        },
        contributor,
        amountCents,
      );
      rows.push({
        filerId,
        reportName,
        date,
        amountCents,
        contributorClass: type,
        organisationName: null,
        industryKey: null,
        category: result,
        contributor,
        counted: counting,
      });
      continue;
    }
    let organisationName: string | null = null;
    if (category === 'organisation' || category === 'party_caucus') {
      organisationName = safeOrganisationName(optional(record, col.name));
    }
    rows.push({
      filerId,
      reportName,
      date,
      amountCents,
      contributorClass: type,
      organisationName,
      industryKey: organisationProposal(classifier, organisationName, amountCents),
      category: NO_CATEGORY,
      contributor: null,
      counted: false,
    });
  }
  return { header, rows, committees, dropped };
}

/**
 * An original report's rows are dropped when the same committee filed an amendment of that
 * report (a name ending ` (Amendment)`); without an amendment both stay.
 */
export function dropSupersededOriginals<T extends Pick<NcRow, 'filerId' | 'reportName'>>(
  rows: readonly T[],
): {
  kept: T[];
  dropped: number;
} {
  const amended = new Set<string>();
  for (const row of rows) {
    if (row.reportName.endsWith(AMENDMENT_SUFFIX)) {
      const base = row.reportName.slice(0, -AMENDMENT_SUFFIX.length);
      amended.add(JSON.stringify([row.filerId, base]));
    }
  }
  const kept: T[] = [];
  let dropped = 0;
  for (const row of rows) {
    if (
      !row.reportName.endsWith(AMENDMENT_SUFFIX) &&
      amended.has(JSON.stringify([row.filerId, row.reportName]))
    ) {
      dropped += 1;
      continue;
    }
    kept.push(row);
  }
  return { kept, dropped };
}

/** The expenditure export's columns read where its header holds them, beside NC_COLUMNS. */
export const NC_EXPENDITURE_COLUMNS = { purpose: 'Purpose', zip: 'Zip Code' } as const;

/** One expenditure of an export; `date` and `amountCents` are null when they do not parse. */
export type NcExpenditure = {
  readonly filerId: string;
  readonly reportName: string;
  readonly date: string | null;
  readonly amountCents: number | null;
  readonly payeeName: string | null;
  readonly payeeZip: string | null;
  readonly purposeText: string | null;
};

/**
 * One expenditure export as rows. The columns of NC_COLUMNS are read, the payee's name and ZIP code
 * for the run's in-memory count only and the purpose text for its purpose lookup only; no address,
 * profession, employer or committee address column is read. A row whose committee id or report
 * name does not read is dropped (`row_invalid`); one whose date or amount does not parse is kept
 * with them null, so the run withholds its filer's second source.
 */
export function parseNcExpenditures(bytes: Uint8Array): {
  header: string[];
  rows: NcExpenditure[];
  dropped: Record<string, number>;
} {
  const text = new TextDecoder('utf-8').decode(bytes);
  let header: string[] = [];
  const dropped: Record<string, number> = {};
  const records = parse<Record<string, string | undefined>>(text, {
    columns: (names: string[]) => {
      header = names.map((name) => name.trim());
      return header;
    },
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    skip_records_with_error: true,
    on_skip: () => {
      bump(dropped, 'csv_error');
      return undefined;
    },
  });
  const col = resolveColumns(header);
  const present = new Set(header);
  const optional = (record: Record<string, string | undefined>, column: string): string | null => {
    if (!present.has(column)) return null;
    const value = (record[column] ?? '').trim();
    return value === '' ? null : value;
  };
  const rows: NcExpenditure[] = [];
  for (const record of records) {
    const filerId = (record[col.committeeId] ?? '').trim();
    const reportName = (record[col.report] ?? '').trim();
    if (!COMMITTEE_ID.test(filerId) || reportName === '') {
      bump(dropped, 'row_invalid');
      continue;
    }
    let amountCents: number | null;
    try {
      amountCents = parseCents(cleanAmount(record[col.amount] ?? ''));
    } catch (error) {
      if (!(error instanceof AmountFormatError)) {
        throw error;
      }
      amountCents = null;
    }
    rows.push({
      filerId,
      reportName,
      date: parseSourceDate(record[col.date] ?? ''),
      amountCents,
      payeeName: optional(record, col.name),
      payeeZip: optional(record, NC_EXPENDITURE_COLUMNS.zip),
      purposeText: optional(record, NC_EXPENDITURE_COLUMNS.purpose),
    });
  }
  return { header, rows, dropped };
}

/** The JSON object that starts at `start` (a `{`), read by counting braces outside strings. */
function objectAt(text: string, start: number): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

/**
 * The committee's candidate and group id from the board's committee page, read from the data the
 * page embeds for a visitor (never from the grid's own JSON endpoint): the entry of `Data` whose
 * `SBoEID` is the id. Null when the page holds no data, the data does not parse, or no entry has
 * the id.
 */
export function parseCommitteeLookup(
  html: string,
  sboeId: string,
): { candName: string | null; orgGroupId: number | null } | null {
  const marker = /"data"\s*:\s*\{\s*"Data"\s*:/u.exec(html);
  if (marker === null) {
    return null;
  }
  const start = html.indexOf('{', marker.index + '"data"'.length);
  const json = start < 0 ? null : objectAt(html, start);
  if (json === null) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  const data =
    typeof parsed === 'object' && parsed !== null ? (parsed as { Data?: unknown }).Data : null;
  if (!Array.isArray(data)) {
    return null;
  }
  for (const item of data as unknown[]) {
    if (typeof item !== 'object' || item === null) {
      continue;
    }
    const entry = item as Record<string, unknown>;
    if (typeof entry['SBoEID'] !== 'string' || entry['SBoEID'].trim() !== sboeId) {
      continue;
    }
    const cand = typeof entry['CandName'] === 'string' ? entry['CandName'].trim() : '';
    const group = entry['OrgGroupID'];
    const orgGroupId =
      typeof group === 'number' && Number.isSafeInteger(group) && group > 0 ? group : null;
    return { candName: cand === '' ? null : cand, orgGroupId };
  }
  return null;
}

/** Whole days from `from` to `to`, both `YYYY-MM-DD`. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

// ---------------------------------------------------------------------------------------------
// The clearance

type RobotsReader = Pick<PipelineFetcher, 'robotsFor'>;

function robotsReaderOf(fetcher: RunContext['fetcher']): RobotsReader | null {
  return typeof (fetcher as Partial<PipelineFetcher>).robotsFor === 'function'
    ? (fetcher as unknown as RobotsReader)
    : null;
}

function pipelineFetcherOf(fetcher: RunContext['fetcher']): PipelineFetcher {
  const candidate = fetcher as Partial<PipelineFetcher>;
  if (
    typeof candidate.robotsFor !== 'function' ||
    typeof candidate.acquireHostSlot !== 'function' ||
    typeof candidate.reportChallenge !== 'function'
  ) {
    throw new NcExportFailed('fetcher_without_browser_policy');
  }
  return fetcher as PipelineFetcher;
}

/**
 * The register's clearance of `nc-sbe-cf`, before any session opens (D-415 row 5): a forbidden or
 * link-only entry, terms or robots.txt not recorded, a recorded terms conflict or a recorded
 * robots disallow refuse it without a request. Then robots.txt is read for each policy path and
 * logged with the terms fields; a challenge in its place refuses the source, and a disallow is
 * recorded and refuses nothing (D-982).
 */
export async function ncClearance(
  ctx: RunContext,
  sources: () => Promise<readonly SourceEntry[]>,
): Promise<SourceEntry> {
  const entry = (await sources()).find((source) => source.id === NC_DATASET_ID);
  if (entry === undefined) {
    throw new NcSourceNotCleared('terms_not_recorded');
  }
  if (entry.forbidden || entry.link_only === true) {
    throw new NcSourceNotCleared('forbidden');
  }
  if (entry.terms_read_on === null || entry.robots_checked_on === null) {
    throw new NcSourceNotCleared('terms_not_recorded');
  }
  const notes = (entry.notes ?? '').toLowerCase();
  if (notes.includes('terms conflict')) {
    throw new NcSourceNotCleared('terms_conflict');
  }
  if (notes.includes('robots disallows')) {
    throw new NcSourceNotCleared('robots_disallowed');
  }
  const reader = robotsReaderOf(ctx.fetcher);
  if (reader === null) {
    throw new NcExportFailed('fetcher_without_browser_policy');
  }
  const robots: Record<string, string> = {};
  for (const path of NC_POLICY_PATHS) {
    const { verdict, decision } = await reader.robotsFor(`${NC_ORIGIN}${path}`);
    if (verdict.kind === 'challenge') {
      throw new NcSourceRefused(NC_DATASET_ID, 'challenge');
    }
    robots[path] = verdict.kind === 'unavailable' ? 'unavailable' : decision;
  }
  ctx.log.info('nc_sbe_cf.policy', {
    datasetId: NC_DATASET_ID,
    terms_url: entry.terms_url,
    terms_read_on: entry.terms_read_on,
    robots_checked_on: entry.robots_checked_on,
    robots,
  });
  return entry;
}

// ---------------------------------------------------------------------------------------------
// The adapter

export type NcAdapterDeps = {
  readonly openSession?: (ctx: RunContext) => Promise<FormSession>;
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
};

/** A form session's failure as the adapter's own error. */
function adapterError(error: unknown): unknown {
  if (!(error instanceof FormExportError)) {
    return error;
  }
  switch (error.reason) {
    case 'disallowed':
    case 'challenge':
      return new NcSourceRefused(NC_DATASET_ID, error.reason);
    case 'control_missing':
      return new NcFieldsChanged(NC_DATASET_ID, error.selector ?? 'control');
    case 'sign_in_form':
    case 'timeout':
    case 'too_large':
    case 'http_status':
      return new NcExportFailed(error.reason);
  }
}

type OfficeExport = {
  /** The office text of the export's office (ncOfficeText). */
  readonly office: string;
  readonly rows: readonly NcRow[];
  readonly committees: ReadonlyMap<string, string>;
};

/** The office texts in export order: a committee in two exports takes the first on a tie. */
const OFFICE_ORDER: readonly string[] = NC_EXPORT_OFFICES.map(ncOfficeText);
const CHAMBER_ORDER: readonly Chamber[] = ['house', 'senate'];
const NAMED: ReadonlySet<ContributorCategory | undefined> = new Set<
  ContributorCategory | undefined
>(['organisation', 'party_caucus', undefined]);

/**
 * Resolves each committee to one chosen office across a set of office exports: the office with the
 * most contribution rows (tie-breaking by `OFFICE_ORDER`), counting committees appearing in more
 * than one office export.
 */
function chooseCommitteeOffices(
  parts: readonly OfficeExport[],
  dropped: Record<string, number>,
): { officeOf: Map<string, string>; names: Map<string, string> } {
  const names = new Map<string, string>();
  const seenIn = new Map<string, Set<string>>();
  const counts = new Map<string, Map<string, number>>();
  for (const part of parts) {
    for (const [id, name] of part.committees) {
      if (!names.has(id)) {
        names.set(id, name);
      }
      seenIn.set(id, (seenIn.get(id) ?? new Set<string>()).add(part.office));
    }
    for (const row of part.rows) {
      const count = counts.get(row.filerId) ?? new Map<string, number>();
      count.set(part.office, (count.get(part.office) ?? 0) + 1);
      counts.set(row.filerId, count);
    }
  }
  const officeOf = new Map<string, string>();
  for (const [id, offices] of seenIn) {
    const ordered = OFFICE_ORDER.filter((office) => offices.has(office));
    if (ordered.length > 1) {
      const chambers = ordered.every((office) => ncSbeCfProfile.chamberOf(office) !== null);
      bump(dropped, chambers ? 'committee_two_chambers' : 'committee_two_offices');
    }
    const count = counts.get(id) ?? new Map<string, number>();
    let chosen = ordered[0] ?? NC_OFFICE_TEXT.house;
    for (const office of ordered) {
      if ((count.get(office) ?? 0) > (count.get(chosen) ?? 0)) {
        chosen = office;
      }
    }
    officeOf.set(id, chosen);
  }
  return { officeOf, names };
}

export function makeNcSbeCfAdapter(
  deps: NcAdapterDeps = {},
): StateMoneyAdapter & { report(): AdapterReport } {
  const sources = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const tally = new CategoryCentsTally();
  const openSession =
    deps.openSession ??
    ((ctx: RunContext) => openFormSession(pipelineFetcherOf(ctx.fetcher), ctx.log));
  const exported = new Map<string, OfficeExport[]>();
  let chosenOffices: Map<string, string> | null = null;
  let groupIds: Map<string, number | null> | null = null;
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;
  let today: string | null = null;
  let headerLogged = false;

  /** The columns read must be in the entry's recorded header; with none recorded, it is logged. */
  const checkHeader = (ctx: RunContext, entry: SourceEntry, header: readonly string[]): void => {
    const read = ncColumnsRead(header);
    if (entry.fields !== undefined) {
      const recorded = new Set(entry.fields);
      const missing = read.find((column) => !recorded.has(column));
      if (missing !== undefined) {
        throw new NcFieldsChanged(NC_DATASET_ID, missing);
      }
      return;
    }
    if (!headerLogged) {
      headerLogged = true;
      ctx.log.info('nc_sbe_cf.fields_unrecorded', { datasetId: NC_DATASET_ID });
      ctx.log.info('nc_sbe_cf.header', { datasetId: NC_DATASET_ID, columns: [...header] });
    }
  };

  /** One export of the search's side for a window and office. */
  const exportBytes = async (
    ctx: RunContext,
    session: FormSession,
    window: { from: string; to: string },
    office: NcExportOffice,
    side: NcSide,
  ): Promise<Uint8Array> => {
    try {
      const { bytes } = await session.exportAfterForm({
        pageUrl: NC_SEARCH_PAGE,
        state: NC_STATE,
        steps: formStepsFor(window, office, ctx.today, side),
        exportSelector: '#btnExportResults',
        exportVisibleTimeoutMs: NC_EXPORT_VISIBLE_TIMEOUT_MS,
        downloadTimeoutMs: NC_DOWNLOAD_TIMEOUT_MS,
        maxBytes: NC_EXPORT_MAX_BYTES,
      });
      return bytes;
    } catch (error) {
      throw adapterError(error);
    }
  };

  /** One export per office of NC_EXPORT_OFFICES for a window, superseded originals dropped. */
  const exportWindow = async (
    ctx: RunContext,
    session: FormSession,
    entry: SourceEntry,
    window: { from: string; to: string },
  ): Promise<OfficeExport[]> => {
    const out: OfficeExport[] = [];
    for (const office of NC_EXPORT_OFFICES) {
      const bytes = await exportBytes(ctx, session, window, office, 'receipts');
      const parsed = parseNcExport(bytes, { classifier, recorded: entry.fields ?? null });
      checkHeader(ctx, entry, parsed.header);
      for (const [reason, count] of Object.entries(parsed.dropped)) {
        bump(dropped, reason, count);
        rowsRead += count;
      }
      rowsRead += parsed.rows.length;
      const { kept, dropped: superseded } = dropSupersededOriginals(parsed.rows);
      duplicatesRemoved += superseded;
      out.push({ office: ncOfficeText(office), rows: kept, committees: parsed.committees });
    }
    exported.set(`${window.from}|${window.to}`, out);
    ctx.log.info('nc_sbe_cf.exports', {
      datasetId: NC_DATASET_ID,
      exports: out.length,
      rows: out.map((part) => ({ office: part.office, rows: part.rows.length })),
    });
    return out;
  };

  /** Runs `work` in one session, logs its pacing and closes it. */
  const withSession = async <T>(
    ctx: RunContext,
    work: (session: FormSession) => Promise<T>,
  ): Promise<T> => {
    const session = await openSession(ctx);
    try {
      return await work(session);
    } finally {
      const log = session.requestLog();
      requests += log.length;
      ctx.log.info('nc_sbe_cf.pacing', { datasetId: NC_DATASET_ID, hosts: pacing(log) });
      await session.close();
    }
  };

  const readCache = async (ctx: RunContext): Promise<CommitteeCache> =>
    (await ctx.bucket.getJson(NC_COMMITTEE_CACHE_KEY, NcCommitteeCacheSchema)) ?? {};

  const rememberGroupIds = (cache: CommitteeCache): void => {
    groupIds = new Map(Object.entries(cache).map(([id, value]) => [id, value.org_group_id]));
  };

  return {
    id: 'nc-sbe-cf',
    state: NC_STATE,

    async *filers(ctx) {
      today = ctx.today;
      const entry = await ncClearance(ctx, sources);
      // Every two-year period since the state money floor (D-1024), one export each, so each
      // window's contributions read the export its filers came from.
      const windows = datedCyclesSince(cycleOfDate(ctx.today)).map((cycle) => ({
        from: `${String(cycle - 1)}-01-01`,
        to: `${String(cycle)}-12-31`,
      }));
      const filers = await withSession(ctx, async (session) => {
        const parts: OfficeExport[] = [];
        for (const window of windows) {
          parts.push(...(await exportWindow(ctx, session, entry, window)));
        }
        const { officeOf, names } = chooseCommitteeOffices(parts, dropped);
        chosenOffices = officeOf;
        const ids = [...officeOf.keys()].sort(byteOrder);

        const cache: CommitteeCache = { ...(await readCache(ctx)) };
        let looked = 0;
        for (const id of ids) {
          const known = cache[id];
          if (
            known !== undefined &&
            daysBetween(known.checked_on, ctx.today) < NC_COMMITTEE_REFRESH_DAYS
          ) {
            continue;
          }
          const name = names.get(id) ?? '';
          let found: { candName: string | null; orgGroupId: number | null } | null = null;
          if (name !== '') {
            let page: { html: string };
            try {
              page = await session.readDocument({
                url: ncLookupUrl(name),
                state: NC_STATE,
                maxBytes: NC_LOOKUP_MAX_BYTES,
              });
            } catch (error) {
              throw adapterError(error);
            }
            found = parseCommitteeLookup(page.html, id);
          }
          if (found === null) {
            bump(dropped, 'lookup_miss');
          }
          cache[id] = {
            cand_name: found?.candName ?? null,
            org_group_id: found?.orgGroupId ?? null,
            checked_on: ctx.today,
          };
          looked += 1;
        }
        if (looked > 0) {
          const ordered: CommitteeCache = {};
          for (const id of Object.keys(cache).sort(byteOrder)) {
            const value = cache[id];
            if (value !== undefined) {
              ordered[id] = value;
            }
          }
          await ctx.bucket.putJson(NC_COMMITTEE_CACHE_KEY, ordered, NcCommitteeCacheSchema);
        }
        rememberGroupIds(cache);

        return ids.map((id): StateFiler => {
          const candName = cache[id]?.cand_name ?? null;
          if (candName === null) {
            bump(dropped, 'candidate_name_from_committee');
          }
          return {
            filerId: id,
            officeText: officeOf.get(id) ?? NC_OFFICE_TEXT.house,
            district: null,
            candidateName: candName ?? names.get(id) ?? '',
            electionYear: null,
          };
        });
      });
      for (const filer of filers) {
        yield filer;
      }
    },

    async *contributions(ctx, window: StateWindow) {
      if (window.rule !== 'two_year_dated') {
        throw new NcWindowUnsupported(window.rule);
      }
      today ??= ctx.today;
      const entry = await ncClearance(ctx, sources);
      let parts = exported.get(`${window.from}|${window.to}`);
      if (parts === undefined) {
        parts = await withSession(ctx, (session) => exportWindow(ctx, session, entry, window));
      }
      const officeOf = chosenOffices ?? chooseCommitteeOffices(parts, dropped).officeOf;
      if (groupIds === null) {
        rememberGroupIds(await readCache(ctx));
      }
      const groups = groupIds ?? new Map<string, number | null>();
      const wanted = new Set(window.filerIds);
      const reportIdOf = (row: NcRow): string =>
        ncReportId(groups.get(row.filerId) ?? null, row.reportName);

      const sums = new IndividualSums(tally);
      for (const part of parts) {
        for (const row of part.rows) {
          if (!wanted.has(row.filerId) || row.date < window.from || row.date > window.to) {
            continue;
          }
          const chosen = officeOf.get(row.filerId);
          if (chosen !== undefined && chosen !== part.office) {
            bump(dropped, 'duplicate_office_export');
            continue;
          }
          const reportId = reportIdOf(row);
          if (NAMED.has(categoryOf(row.contributorClass))) {
            yield {
              filerId: row.filerId,
              reportId,
              date: row.date,
              amountCents: row.amountCents,
              contributorClass: row.contributorClass,
              organisationName: row.organisationName,
              industryKey: row.industryKey,
              contributorsCapped: null,
            } satisfies StateContributionRow;
            continue;
          }
          sums.add({
            filerId: row.filerId,
            contributorClass: row.contributorClass,
            reportId,
            date: row.date,
            amountCents: row.amountCents,
            category: row.category,
            classified: true,
            contributor: row.contributor,
            counted: row.counted,
          });
        }
      }
      yield* sums.rows();
    },

    async *expenditures(ctx, window: StateWindow) {
      if (window.rule !== 'two_year_dated') {
        throw new NcWindowUnsupported(window.rule);
      }
      today ??= ctx.today;
      const entry = await ncClearance(ctx, sources);
      const chamberParts = await withSession(ctx, async (session) => {
        const out: { office: string; rows: NcExpenditure[] }[] = [];
        const counts: { chamber: Chamber; rows: number }[] = [];
        for (const chamber of CHAMBER_ORDER) {
          const bytes = await exportBytes(ctx, session, window, chamber, 'expenditures');
          const parsed = parseNcExpenditures(bytes);
          checkHeader(ctx, entry, parsed.header);
          for (const [reason, count] of Object.entries(parsed.dropped)) {
            bump(dropped, reason, count);
            rowsRead += count;
          }
          rowsRead += parsed.rows.length;
          const { kept, dropped: superseded } = dropSupersededOriginals(parsed.rows);
          duplicatesRemoved += superseded;
          out.push({ office: ncOfficeText(chamber), rows: kept });
          counts.push({ chamber, rows: kept.length });
        }
        ctx.log.info('nc_sbe_cf.exports', {
          datasetId: NC_DATASET_ID,
          side: 'expenditures',
          exports: counts.length,
          rows: counts,
        });
        return out;
      });
      // Resolve committees that appear in both chamber expenditure exports to one chamber only.
      const expCounts = new Map<string, Map<string, number>>();
      for (const part of chamberParts) {
        for (const row of part.rows) {
          const count = expCounts.get(row.filerId) ?? new Map<string, number>();
          count.set(part.office, (count.get(part.office) ?? 0) + 1);
          expCounts.set(row.filerId, count);
        }
      }
      const chamberOffices = new Set<string>(CHAMBER_ORDER.map(ncOfficeText));
      const expOfficeOf = new Map<string, string>();
      for (const [id, count] of expCounts) {
        const prior = chosenOffices?.get(id);
        if (prior !== undefined && chamberOffices.has(prior) && count.has(prior)) {
          expOfficeOf.set(id, prior);
          continue;
        }
        let chosen: string = NC_OFFICE_TEXT.house;
        let most = -1;
        for (const chamber of CHAMBER_ORDER) {
          const office = ncOfficeText(chamber);
          const n = count.get(office) ?? 0;
          if (n > most) {
            most = n;
            chosen = office;
          }
        }
        expOfficeOf.set(id, chosen);
      }
      if (groupIds === null) {
        rememberGroupIds(await readCache(ctx));
      }
      const groups = groupIds ?? new Map<string, number | null>();
      const wanted = new Set(window.filerIds);
      for (const part of chamberParts) {
        for (const row of part.rows) {
          if (!wanted.has(row.filerId)) continue;
          const chosen = expOfficeOf.get(row.filerId);
          if (chosen !== undefined && chosen !== part.office) {
            bump(dropped, 'duplicate_office_export');
            continue;
          }
          const reportId = ncReportId(groups.get(row.filerId) ?? null, row.reportName);
          const payee = {
            purposeCode: null,
            purposeText: row.purposeText,
            payeeName: row.payeeName,
            payeeEntityCode: null,
            payeeZip: row.payeeZip,
          };
          if (row.date === null || row.amountCents === null) {
            bump(dropped, 'expenditure_row_invalid');
            yield { filerId: row.filerId, reportId, date: '', amountCents: 0, ...payee };
            continue;
          }
          if (row.date < window.from || row.date > window.to) continue;
          yield {
            filerId: row.filerId,
            reportId,
            date: row.date,
            amountCents: row.amountCents,
            ...payee,
          } satisfies StateExpenditureRow;
        }
      }
    },

    report(): AdapterReport {
      return {
        datasets:
          today === null
            ? {}
            : {
                [NC_DATASET_ID]: {
                  edition: today,
                  downloaded_on: today,
                  source_url: NC_EXPORT_URL,
                },
              },
        rowsRead,
        requests,
        duplicatesRemoved,
        rowsDropped: Object.entries(dropped)
          .map(([reason, count]) => ({ reason, count }))
          .sort((a, b) => byteOrder(a.reason, b.reason)),
        categoryCents: tally.snapshot(),
      };
    },
  };
}

export const ncSbeCfEntry: StateAdapterEntry = {
  id: 'nc-sbe-cf',
  state: NC_STATE,
  profile: ncSbeCfProfile,
  create: (classifier) => makeNcSbeCfAdapter({ classifier }),
};

// ---------------------------------------------------------------------------------------------
// CFDocLkup filed reports (DN-232) and Certificate of Threshold marks (DN-231)
// Works standalone without requiring a reviewed donor table.

export const NC_DOC_LKUP_BASE = 'https://cf.ncsbe.gov/CFDocLkup';
/** Statutory North Carolina threshold certification ceiling in cents ($1,000, G.S. 163-278.10A; DN-231). */
export const NC_THRESHOLD_CERT_CENTS = 100_000;
export const NC_DOC_MAX_BYTES = 16 * 1024 * 1024;

export function ncDocListUrl(opts: {
  readonly reportYear: number;
  readonly reportKind: string;
}): string {
  const params = new URLSearchParams({
    year: String(opts.reportYear),
    reportType: opts.reportKind,
  });
  return `${NC_DOC_LKUP_BASE}/ReportList?${params.toString()}`;
}

export function ncDocSummaryUrl(documentId: string): string {
  return `${NC_DOC_LKUP_BASE}/DocumentResult/?DID=${encodeURIComponent(documentId)}`;
}

export type NcDocListEntry = {
  readonly sboeId: string;
  readonly committeeName: string;
  readonly reportYear: number;
  readonly reportKind: string;
  readonly isAmended: boolean;
  readonly dateReceived: string;
  readonly periodFrom: string | null;
  readonly periodTo: string | null;
  readonly documentId: string;
  readonly summaryUrl: string;
  readonly isThresholdCert: boolean;
  readonly officeText: string | null;
  readonly district: string | null;
};

function ncStripTags(html: string): string {
  return html
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&quot;/giu, '"')
    .replace(/&#39;/giu, "'")
    .replace(/\s+/gu, ' ')
    .trim();
}

function ncDocCell(
  row: Readonly<Record<string, string | number | boolean | null | undefined>>,
  ...keys: readonly string[]
): string {
  for (const key of keys) {
    if (Object.hasOwn(row, key)) {
      const value = row[key];
      if (value !== null && value !== undefined) {
        const text = String(value).trim();
        if (text !== '') return text;
      }
    }
  }
  return '';
}

function ncMoneyCents(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const negParen = /^\(\s*\$?\s*([0-9,]+(?:\.\d{1,2})?)\s*\)$/u.exec(trimmed);
  const normalized =
    negParen?.[1] !== undefined ? `-${negParen[1].replaceAll(',', '')}` : cleanAmount(trimmed);
  try {
    return parseCents(normalized);
  } catch (error) {
    if (error instanceof AmountFormatError) return null;
    throw error;
  }
}

export function isNcThresholdCertificate(reportKind: string): boolean {
  const norm = reportKind.replace(/\s+/gu, ' ').trim().toUpperCase();
  return (
    norm.includes('CERTIFICATE OF THRESHOLD') ||
    norm.includes('THRESHOLD CERTIFICATION') ||
    norm.includes('UNDER THRESHOLD') ||
    norm.includes('CRO-3600')
  );
}

function parseNcHtmlTable(html: string): Array<Record<string, string>> {
  const rows: Array<Record<string, string>> = [];
  const trMatches = html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/giu);
  let headers: string[] | null = null;
  for (const tr of trMatches) {
    const body = tr[1] ?? '';
    const thCells = [...body.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/giu)].map((m) =>
      ncStripTags(m[1] ?? ''),
    );
    if (thCells.length > 0 && headers === null) {
      headers = thCells;
      continue;
    }
    const tdCells = [...body.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/giu)].map((m) =>
      ncStripTags(m[1] ?? ''),
    );
    if (tdCells.length === 0) continue;
    if (headers !== null && headers.length > 0) {
      const record: Record<string, string> = {};
      headers.forEach((h, i) => {
        if (h !== '') record[h] = tdCells[i] ?? '';
      });
      const didMatch = /DID=([A-Za-z0-9_-]+)/iu.exec(body);
      if (didMatch?.[1] !== undefined && record['Document ID'] === undefined) {
        record['Document ID'] = didMatch[1];
      }
      rows.push(record);
    }
  }
  return rows;
}

/**
 * Parses an NC SBE `CFDocLkup` report list (HTML table or structured rows) for a report kind and
 * year (DN-232). Deduplicates superseded originals when an amended report (`Amended = Y`) exists
 * for the same committee and report kind/period, keeping the newest received version.
 */
export function parseNcDocList(
  input: string | readonly Readonly<Record<string, string | number | boolean | null | undefined>>[],
  opts: { readonly defaultYear?: number; readonly defaultReportKind?: string } = {},
): {
  readonly entries: NcDocListEntry[];
  readonly superseded: number;
} {
  const rows = typeof input === 'string' ? parseNcHtmlTable(input) : input;
  const raw: NcDocListEntry[] = [];
  for (const row of rows) {
    const sboeId = ncDocCell(row, 'SBoE ID', 'Committee SBoE ID', 'SBOE ID', 'sboeId', 'SID');
    const committeeName = ncDocCell(row, 'Committee Name', 'Committee', 'Name', 'committeeName');
    const reportKind =
      ncDocCell(row, 'Report Type', 'Report Name', 'Document Type', 'reportKind') ||
      opts.defaultReportKind ||
      '';
    const docId = ncDocCell(row, 'Document ID', 'DID', 'Report ID', 'documentId');
    if (sboeId === '' || committeeName === '' || reportKind === '' || docId === '') continue;

    const yearText = ncDocCell(row, 'Report Year', 'Year', 'Election Year', 'reportYear');
    const reportYear = /^\d{4}$/u.test(yearText)
      ? Number.parseInt(yearText, 10)
      : (opts.defaultYear ?? 0);
    if (reportYear < 1976 || reportYear > 2100) continue;

    const amendedRaw = ncDocCell(row, 'Amended', 'Is Amended', 'isAmended').toUpperCase();
    const isAmended =
      amendedRaw === 'Y' ||
      amendedRaw === 'YES' ||
      amendedRaw === 'TRUE' ||
      reportKind.toUpperCase().includes('AMEND');

    const dateReceived =
      parseSourceDate(
        ncDocCell(row, 'Date Received', 'Received Date', 'Filed Date', 'dateReceived'),
      ) ?? '';
    const periodFrom = parseSourceDate(ncDocCell(row, 'Period Start', 'Start Date', 'periodFrom'));
    const periodTo = parseSourceDate(ncDocCell(row, 'Period End', 'End Date', 'periodTo'));
    const summaryUrlRaw = ncDocCell(row, 'Summary URL', 'URL', 'summaryUrl');
    const summaryUrl = summaryUrlRaw.startsWith('https://')
      ? summaryUrlRaw
      : ncDocSummaryUrl(docId);

    raw.push({
      sboeId,
      committeeName,
      reportYear,
      reportKind: reportKind.replace(/\s*\(Amendment\)\s*$/iu, '').trim(),
      isAmended,
      dateReceived,
      periodFrom,
      periodTo,
      documentId: docId,
      summaryUrl,
      isThresholdCert: isNcThresholdCertificate(reportKind),
      officeText: ncDocCell(row, 'Office', 'Office Sought', 'office') || null,
      district: ncDocCell(row, 'District', 'County', 'Jurisdiction', 'district') || null,
    });
  }

  // Deduplicate superseded original reports for the same committee + year + report kind.
  const latestByKey = new Map<string, NcDocListEntry>();
  let superseded = 0;
  for (const entry of raw) {
    const key = `${entry.sboeId}|${String(entry.reportYear)}|${entry.reportKind.toUpperCase()}`;
    const existing = latestByKey.get(key);
    if (existing === undefined) {
      latestByKey.set(key, entry);
      continue;
    }
    superseded += 1;
    const entryNewer =
      (entry.isAmended && !existing.isAmended) ||
      (entry.isAmended === existing.isAmended &&
        (entry.dateReceived > existing.dateReceived ||
          (entry.dateReceived === existing.dateReceived &&
            byteOrder(entry.documentId, existing.documentId) > 0)));
    if (entryNewer) {
      latestByKey.set(key, entry);
    }
  }

  const entries = [...latestByKey.values()].sort(
    (a, b) => byteOrder(a.sboeId, b.sboeId) || byteOrder(a.documentId, b.documentId),
  );
  return { entries, superseded };
}

function extractLabeledAmount(html: string, patterns: readonly RegExp[]): number | null {
  for (const pattern of patterns) {
    const match = pattern.exec(html);
    if (match?.[1] !== undefined) {
      const cents = ncMoneyCents(match[1]);
      if (cents !== null) return cents;
    }
  }
  return null;
}

function extractLabeledDate(html: string, patterns: readonly RegExp[]): string | null {
  for (const pattern of patterns) {
    const match = pattern.exec(html);
    if (match?.[1] !== undefined) {
      const parsed = parseSourceDate(match[1]);
      if (parsed !== null) return parsed;
    }
  }
  return null;
}

/**
 * Parses an NC SBE `CFDocLkup` filed report summary page into a four-figure `StateFiledReport`
 * (DN-232): Cash on Hand at Start, Total Receipts, Total Expenditures, and Cash on Hand at End,
 * with covered period and report date. Loans stand inside receipts (`loansIncludedInRaised: true`);
 * opening cash is separate (`carryForwardIncludedInRaised: false`).
 */
export function parseNcReportSummary(html: string, meta: NcDocListEntry): StateFiledReport | null {
  const flat = ncStripTags(html);
  const AMT = String.raw`(\(?-?\$?\s*[0-9,]+(?:\.\d{1,2})?\)?)`;

  const openingCashCents = extractLabeledAmount(flat, [
    new RegExp(`Cash on Hand at Start(?:\\s+of\\s+Period)?[:\\s]+${AMT}`, 'iu'),
    new RegExp(`Beginning Cash(?:\\s+Balance)?[:\\s]+${AMT}`, 'iu'),
    new RegExp(`Opening Balance[:\\s]+${AMT}`, 'iu'),
  ]);
  const raisedCents = extractLabeledAmount(flat, [
    new RegExp(`Total Receipts(?:\\s+for\\s+Period)?[:\\s]+${AMT}`, 'iu'),
    new RegExp(`Total Contributions(?:\\s+and\\s+Receipts)?[:\\s]+${AMT}`, 'iu'),
  ]);
  const spentCents = extractLabeledAmount(flat, [
    new RegExp(`Total Expenditures(?:\\s+for\\s+Period)?[:\\s]+${AMT}`, 'iu'),
    new RegExp(`Total Disbursements[:\\s]+${AMT}`, 'iu'),
  ]);
  const closingCashCents = extractLabeledAmount(flat, [
    new RegExp(`Cash on Hand at End(?:\\s+of\\s+Period)?[:\\s]+${AMT}`, 'iu'),
    new RegExp(`Ending Cash(?:\\s+Balance)?[:\\s]+${AMT}`, 'iu'),
    new RegExp(`Closing Balance[:\\s]+${AMT}`, 'iu'),
  ]);

  if (raisedCents === null || spentCents === null) return null;

  const periodRange =
    /Period(?:\s+Covered)?[:\s]+(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})\s*(?:to|through|-|–)\s*(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})/iu.exec(
      flat,
    );
  const periodFrom =
    meta.periodFrom ??
    (periodRange?.[1] !== undefined ? parseSourceDate(periodRange[1]) : null) ??
    extractLabeledDate(flat, [/Period\s+Start[:\s]+(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})/iu]);
  const periodTo =
    meta.periodTo ??
    (periodRange?.[2] !== undefined ? parseSourceDate(periodRange[2]) : null) ??
    extractLabeledDate(flat, [/Period\s+End[:\s]+(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})/iu]);

  const effectiveTo = periodTo ?? (meta.dateReceived !== '' ? meta.dateReceived : null);
  if (effectiveTo === null) return null;
  const effectiveFrom = periodFrom !== null && periodFrom <= effectiveTo ? periodFrom : effectiveTo;
  const reportDate = meta.dateReceived !== '' ? meta.dateReceived : effectiveTo;

  return {
    filerId: meta.sboeId,
    reportId: meta.documentId,
    isAmendment: meta.isAmended,
    reportName: meta.reportKind,
    periodFrom: effectiveFrom,
    periodTo: effectiveTo,
    reportDate,
    openingCashCents,
    raisedCents,
    spentCents,
    closingCashCents,
    loansIncludedInRaised: true,
    carryForwardIncludedInRaised: false,
    sourceUrl: meta.summaryUrl,
  };
}

/**
 * Parses North Carolina `Certificate of Threshold` (CRO-3600) rows from `CFDocLkup` into
 * per-person `no_report` register marks (DN-231, G.S. 163-278.10A, $1,000 threshold).
 */
export function parseNcThresholdCertificates(
  input: string | readonly Readonly<Record<string, string | number | boolean | null | undefined>>[],
  opts: { readonly asOfDate: string; readonly defaultYear?: number } = { asOfDate: '' },
): {
  readonly marks: StateNoReportRegisterMark[];
  readonly held: HeldNoReportMark[];
  readonly nonCertificate: number;
} {
  const { entries } = parseNcDocList(
    input,
    opts.defaultYear !== undefined ? { defaultYear: opts.defaultYear } : {},
  );
  const marks: StateNoReportRegisterMark[] = [];
  const held: HeldNoReportMark[] = [];
  let nonCertificate = 0;

  for (const entry of entries) {
    if (!entry.isThresholdCert) {
      nonCertificate += 1;
      continue;
    }
    const mark: StateNoReportRegisterMark = {
      state: 'NC',
      kind: 'nc_sbe_threshold_cert',
      filerId: entry.sboeId,
      candidateName: entry.committeeName,
      officeText: entry.officeText,
      district: entry.district,
      cycle: entry.reportYear,
      reason: 'declared_under',
      thresholdCents: NC_THRESHOLD_CERT_CENTS,
      sourceUrl: entry.summaryUrl,
      markDate: entry.dateReceived !== '' ? entry.dateReceived : opts.asOfDate,
      printedMark: entry.reportKind,
      precedence: 'person_register',
    };
    const verdict = validateNoReportMark(mark);
    if (verdict.ok) {
      marks.push(verdict.mark);
    } else {
      held.push(verdict.held);
    }
  }
  return { marks, held, nonCertificate };
}

async function fetchNcHtml(ctx: RunContext, url: string): Promise<string | null> {
  let body = '';
  const result = await ctx.fetcher.stream({ url, class: 'adapter' }, async (stream) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      bytes += buf.length;
      if (bytes > NC_DOC_MAX_BYTES) {
        stream.destroy();
        return 'abort';
      }
      chunks.push(buf);
    }
    body = Buffer.concat(chunks).toString('utf8');
    return 'done';
  });
  return result.kind === 'streamed' && result.status >= 200 && result.status <= 299 ? body : null;
}

/**
 * Standalone NC SBE `CFDocLkup` filed-report reader (DN-232): reads report lists by report kind,
 * fetches each non-superseded report's summary page, validates four-figure balances (holding any
 * imbalanced report), and extracts `Certificate of Threshold` no-report marks — without requiring
 * a reviewed donor table to run!
 */
export async function readNcFiledReports(
  ctx: RunContext,
  opts: {
    readonly reportYear: number;
    readonly reportKinds: readonly string[];
    readonly listUrls?: Readonly<Record<string, string>>;
  },
): Promise<{
  readonly reports: StateFiledReport[];
  readonly held: HeldFiledReport[];
  readonly superseded: number;
  readonly thresholdMarks: StateNoReportRegisterMark[];
}> {
  const rawReports: StateFiledReport[] = [];
  const thresholdMarks: StateNoReportRegisterMark[] = [];
  let superseded = 0;

  for (const kind of opts.reportKinds) {
    const url =
      opts.listUrls?.[kind] ?? ncDocListUrl({ reportYear: opts.reportYear, reportKind: kind });
    const listHtml = await fetchNcHtml(ctx, url);
    if (listHtml === null) continue;
    const parsedList = parseNcDocList(listHtml, {
      defaultYear: opts.reportYear,
      defaultReportKind: kind,
    });
    superseded += parsedList.superseded;

    for (const entry of parsedList.entries) {
      if (entry.isThresholdCert) {
        const mark: StateNoReportRegisterMark = {
          state: 'NC',
          kind: 'nc_sbe_threshold_cert',
          filerId: entry.sboeId,
          candidateName: entry.committeeName,
          officeText: entry.officeText,
          district: entry.district,
          cycle: entry.reportYear,
          reason: 'declared_under',
          thresholdCents: NC_THRESHOLD_CERT_CENTS,
          sourceUrl: entry.summaryUrl,
          markDate: entry.dateReceived !== '' ? entry.dateReceived : ctx.today,
          printedMark: entry.reportKind,
          precedence: 'person_register',
        };
        const verdict = validateNoReportMark(mark);
        if (verdict.ok) thresholdMarks.push(verdict.mark);
        continue;
      }
      const summaryHtml = await fetchNcHtml(ctx, entry.summaryUrl);
      if (summaryHtml === null) continue;
      const summary = parseNcReportSummary(summaryHtml, entry);
      if (summary !== null) {
        rawReports.push(summary);
      }
    }
  }

  const validated = validateFiledReports(rawReports);
  return {
    reports: validated.valid,
    held: validated.held,
    superseded: superseded + validated.superseded,
    thresholdMarks,
  };
}
