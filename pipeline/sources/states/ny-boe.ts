// New York State Board of Elections campaign finance (PIPE-money-state): the `ny-boe` state funding
// adapter, reading the Board's own copies on data.ny.gov through SoQL. The filer list (`7x2g-h32p`)
// gives the state candidates and their authorised committees; the disclosure rows (`e9ss-239a`)
// give every report's receipts under the filer that filed them. Organisations' contributions are
// read by name; every individual's money is read as server-side sums per contributor, report and
// class, the name and ZIP code hashed and the employer and occupation classified inside the parser
// and dropped (12b invariant 6; D-946). No address, phone or email is ever requested, and no
// response is stored: every request is streamed through the fetcher and parsed in memory (INV-75).
//
// The filers' own expenditures (PIPE-money-state step 4b) are the payment schedules' rows: F
// (expenditures and payments, with the Board's purpose code as filed), H (transfers out) and J
// (loan repayments). A row's explanation goes only to the run's purpose lookup; the payee's name
// and ZIP code only to the run's payee test, which counts every New York payee as an individual,
// since the payment schedules file no payee type (A1b). Unitemised payments, the detail items of a
// reimbursement (which itemise a reimbursement row already read) and a report's superseded
// original are dropped and counted. The Board publishes no report summary, so no expenditure total
// is offered (D-944).
import type { Readable } from 'node:stream';
import type { SpendingPurpose } from '@citizenrun/shared/funding';
import { loadSources } from '../../lib/data-files.ts';
import type { StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import { cycleOfYear } from '../../money/period.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
  organisationProposal,
  safeOrganisationName,
  textColumnReadable,
  unclassifiedStateClassifier,
} from '../../money/state/rows-individuals.ts';
import type { IndividualPart } from '../../money/state/rows-individuals.ts';
import { STATE_MONEY_FIRST_YEAR, windowDates } from '../../money/state/scope.ts';
import { matchCandidateCommittees } from '../../money/state/join.ts';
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

export const NY_CF_DATASET = 'ny-boe-cf';
export const NY_FILERS_DATASET = 'ny-boe-cf-filers';
export const SOURCE_IDS = [NY_CF_DATASET, NY_FILERS_DATASET] as const;

export const NY_CF_ID = 'e9ss-239a';
export const NY_FILERS_ID = '7x2g-h32p';
export type NyDatasetId = typeof NY_CF_ID | typeof NY_FILERS_ID;

export const NY_BOE_CF = 'https://data.ny.gov/resource/e9ss-239a.json';
export const NY_BOE_CF_FILERS = 'https://data.ny.gov/resource/7x2g-h32p.json';
export const NY_BOE_METADATA = (datasetId: NyDatasetId): string =>
  `https://data.ny.gov/api/views/${datasetId}.json`;

/** SoQL `$limit` per request. */
export const SOCRATA_PAGE_ROWS = 50_000;
/** Filer ids per `$where ... in(...)` of the contribution queries. */
export const FILER_ID_CHUNK = 50;
/** Filer ids per activity query of the filer list. */
export const ACTIVITY_CHUNK = 250;
export const NY_RESPONSE_MAX_BYTES = 64 * 1024 * 1024;

const FILER_ID = /^[0-9]{1,9}$/u;
const YEAR = /^[0-9]{4}$/u;
const FILING_ABBREV = /^[A-Z0-9]{1,4}$/u;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;

// ---------------------------------------------------------------------------------------------
// The filer list: which filers are a state legislative or statewide campaign's

/** The filer list's level of the Board's state filers. */
export const NY_STATE_FILER_TYPE = 'State';
/** A candidate's own filer record: the one that names the office and district. */
export const NY_CANDIDATE_COMPLIANCE = 'CANDIDATE';
/** A committee's filer record: the committee files the reports, with no office or district. */
export const NY_COMMITTEE_COMPLIANCE = 'COMMITTEE';
/** The filer list's office texts of the Senate and the Assembly. */
export const NY_OFFICES: Readonly<Record<string, Chamber>> = {
  'STATE SENATOR': 'senate',
  'MEMBER OF ASSEMBLY': 'house',
};
const NY_OFFICE_TEXTS = ['State Senator', 'Member of Assembly'] as const;
/**
 * The filer list's office texts of the statewide offices, as filed, each with the office type the
 * New York templates give the office (STATE_SCOPE_STATEWIDE_TYPES): the governor, the lieutenant
 * governor, the attorney general and the comptroller.
 */
export const NY_STATEWIDE_OFFICE_TEXTS: Readonly<Record<string, string>> = {
  Governor: 'governor',
  'Lt. Governor': 'statewide-executive-other',
  'Attorney General': 'attorney-general',
  'State Comptroller': 'state-treasurer',
};
const NY_STATEWIDE_OFFICES: ReadonlyMap<string, string> = new Map(
  Object.entries(NY_STATEWIDE_OFFICE_TEXTS).map(([text, type]) => [text.toUpperCase(), type]),
);
/** Every office text whose candidates' own records the filer list query asks for. */
export const NY_LISTED_OFFICE_TEXTS: readonly string[] = [
  ...NY_OFFICE_TEXTS,
  ...Object.keys(NY_STATEWIDE_OFFICE_TEXTS),
];
/** The committee types that receive a single candidate's money. */
export const NY_CANDIDATE_COMMITTEE_TYPES = [
  'Authorized Single Candidate Committee',
  'Public Campaign Finance Committee',
] as const;

// ---------------------------------------------------------------------------------------------
// The contributor classes, by schedule and filed contributor type (R3: the filed code only)

/** The schedules of contributions received: A, B and C monetary, D in kind. */
export const NY_CONTRIBUTION_SCHEDULES = ['A', 'B', 'C', 'D'] as const;

/**
 * Receipt schedules that are not contributions, each counted by its reason and never yielded:
 * other receipts (interest and the like), transfers in, loans, loans forgiven, refunds, the
 * attribution memo of an LLC's or partnership's gift, and public matching funds.
 */
export const NY_NOT_CONTRIBUTION: Readonly<Record<string, string>> = {
  E: 'other_receipt',
  G: 'transfer_in',
  I: 'loan',
  K: 'loan_forgiven',
  L: 'refund',
  M: 'refund',
  O: 'attribution_memo',
  S: 'public_funds',
};

/** Contributor types the filer files as an organisation, on every schedule. */
export const NY_ORGANISATION_TYPES = [
  'Partnership including LLPs',
  'Corporation',
  'Committee',
  'Political Action Committee (PAC)',
  'Political Committee',
  'Union',
  'Association',
  'Professional/Limited Liability Company (PLLC/LLC)',
  'Other',
] as const;

/** Contributor types the filer files as a person's money, on every schedule. */
export const NY_INDIVIDUAL_TYPES = [
  'Individual',
  'Candidate Family Member',
  'Sole Proprietorship',
] as const;

/** The candidate's own money. */
export const NY_SELF_TYPES = ['Candidate/Candidate Spouse'] as const;

/** A blank type and `Unitemized` take the schedule's own class. */
export const NY_UNITEMIZED = 'Unitemized';
const SCHEDULE_CLASS: Readonly<Record<string, ContributorCategory>> = {
  A: 'individual',
  B: 'organisation',
  C: 'organisation',
  D: 'individual',
};

/** `<schedule>|<cntrbr_type_desc>`, an empty part for a missing type. */
export function nyClassOf(schedule: string, type: string | null): string {
  return `${schedule}|${type ?? ''}`;
}

function buildClasses(): Record<string, ContributorCategory> {
  const out: Record<string, ContributorCategory> = {};
  for (const schedule of NY_CONTRIBUTION_SCHEDULES) {
    for (const type of NY_ORGANISATION_TYPES) out[nyClassOf(schedule, type)] = 'organisation';
    for (const type of NY_INDIVIDUAL_TYPES) out[nyClassOf(schedule, type)] = 'individual';
    for (const type of NY_SELF_TYPES) out[nyClassOf(schedule, type)] = 'self';
    const own = SCHEDULE_CLASS[schedule] ?? 'individual';
    out[nyClassOf(schedule, null)] = own;
    out[nyClassOf(schedule, NY_UNITEMIZED)] = own;
  }
  return out;
}

const CLASSES: Readonly<Record<string, ContributorCategory>> = buildClasses();

// ---------------------------------------------------------------------------------------------
// The columns each query names. Nothing else is ever requested.

/** The filer list query. */
export const FILER_SELECT = [
  'filer_id',
  'filer_name',
  'compliance_type_desc',
  'filer_type_desc',
  'committee_type_desc',
  'filer_status',
  'office_desc',
  'district',
] as const;

/** The per-filer count of contribution rows since the state money floor. */
export const ACTIVITY_SELECT = ['filer_id', 'count(filer_id) AS row_count'] as const;

/** The per-report count of receipt rows, for the amendment rule and the dropped counts. */
export const REPORT_GROUP = [
  'filer_id',
  'election_year',
  'election_type',
  'report_type',
  'filing_abbrev',
  'r_amend',
  'filing_sched_abbrev',
] as const;
export const REPORT_SELECT = [...REPORT_GROUP, 'count(filer_id) AS row_count'] as const;

/** The named organisational query. */
export const ORG_SELECT = [
  'filer_id',
  'election_year',
  'election_type',
  'report_type',
  'filing_abbrev',
  'r_amend',
  'filing_sched_abbrev',
  'cntrbr_type_desc',
  'flng_ent_name',
  'org_amt',
  'sched_date',
] as const;

/** The individuals' query groups by contributor: the name and ZIP code are hashed in memory and dropped. */
export const SUM_GROUP = [
  'filer_id',
  'election_year',
  'election_type',
  'report_type',
  'filing_abbrev',
  'r_amend',
  'filing_sched_abbrev',
  'cntrbr_type_desc',
  'flng_ent_first_name',
  'flng_ent_last_name',
  'flng_ent_name',
  'flng_ent_zip',
] as const;
const SUM_AGGREGATES = [
  'sum(org_amt) AS amount_sum',
  'count(filer_id) AS row_count',
  'max(sched_date) AS last_date',
] as const;
/** The individuals' query with no employer or occupation column. */
export const SUM_SELECT = [...SUM_GROUP, ...SUM_AGGREGATES] as const;

/**
 * An individual's employer and occupation: grouped by and passed to the classifier only when the
 * dataset's recorded field list names the column (PIPE-money-categories); never in a row.
 */
export const NY_TEXT_COLUMNS = {
  employer: 'employer',
  occupation: 'emp_occupation',
} as const;

/** The text columns a run reads: each null when the recorded fields do not name it. */
export type NyTextColumns = {
  readonly employer: string | null;
  readonly occupation: string | null;
};

const NO_TEXT_COLUMNS: NyTextColumns = { employer: null, occupation: null };

/** The individuals' query's group columns, with the text columns the run reads. */
export function sumGroupColumns(text: NyTextColumns): string[] {
  return [
    ...SUM_GROUP,
    ...(text.employer === null ? [] : [text.employer]),
    ...(text.occupation === null ? [] : [text.occupation]),
  ];
}

/** The individuals' query's select list. */
export function sumSelect(text: NyTextColumns): string[] {
  return [...sumGroupColumns(text), ...SUM_AGGREGATES];
}

// ---------------------------------------------------------------------------------------------
// The payment schedules (PIPE-money-state step 4b)

/** The schedules of the filer's own payments: F expenditures and payments, H transfers out, J loan repayments. */
export const NY_SPENDING_SCHEDULES = ['F', 'H', 'J'] as const;
/** The schedule whose rows carry the Board's purpose code. */
const NY_PURPOSE_SCHEDULE = 'F';
/** The purpose code of a reimbursement's detail lines, which itemise a reimbursement row already read. */
export const NY_REIMBURSEMENT_DETAIL = 'Reimbursement Detail Item';

/** A spending row's code: `F|<purpose_code_desc>` for schedule F, the schedule letter for H and J. */
export function nyPurposeCodeOf(schedule: string, purposeCode: string | null): string {
  return schedule === NY_PURPOSE_SCHEDULE ? `${schedule}|${purposeCode ?? ''}` : schedule;
}

/**
 * The Board's purpose codes (`purpose_code_desc`, as the payment schedule files them) and the
 * purpose each states, by code only (FEC categories by their own descriptions). A code whose
 * label spans more than one purpose, or none of them (consultants, meals, reimbursements, credit
 * card payments, constituent services, email, interest, other), places nothing: its rows count
 * under `not_categorised` unless the reviewed purpose map places their explanation. Transfers out
 * and loan repayments are their schedules' own purposes.
 */
export const NY_PURPOSE_CLASSES: Readonly<Record<string, SpendingPurpose>> = {
  'F|': 'not_categorised',
  'F|Bank Fees': 'administrative',
  'F|Billboard': 'advertising',
  'F|Bookkeeping': 'administrative',
  'F|Campaign Consultant': 'not_categorised',
  'F|Campaign Literature': 'materials',
  'F|Campaign Mailings': 'materials',
  "F|Campaign Workers' Salaries": 'administrative',
  'F|Car Rental Payment Etc.': 'travel',
  'F|Cell Phone': 'administrative',
  'F|Constituent Services': 'not_categorised',
  'F|Credit Card Payment': 'not_categorised',
  'F|Email': 'not_categorised',
  'F|Fundraising': 'fundraising',
  'F|Gas': 'travel',
  'F|Interest Expenses': 'not_categorised',
  'F|Lawn Signs': 'materials',
  'F|Legacy Contribution Refund: Must Provide Explanation': 'refunds',
  'F|Lodging': 'travel',
  'F|Mailings': 'materials',
  'F|Meals': 'not_categorised',
  'F|Meeting': 'not_categorised',
  'F|Mileage': 'travel',
  'F|Non-Political Donations': 'donations',
  'F|Office': 'administrative',
  'F|Office Rent': 'administrative',
  'F|Online Ads': 'advertising',
  'F|Other': 'not_categorised',
  'F|Other: Must Provide Explanation': 'not_categorised',
  'F|Parking': 'travel',
  'F|Payroll': 'administrative',
  'F|Petition Expenses': 'administrative',
  'F|PIDA': 'not_categorised',
  'F|Political Contributions': 'contributions',
  'F|PollingCosts': 'polling',
  'F|Postage': 'administrative',
  'F|Print Ads': 'advertising',
  'F|Professional Services': 'administrative',
  'F|Radio Ads': 'advertising',
  'F|Reimbursement': 'not_categorised',
  'F|Taxi Uber Etc.': 'travel',
  'F|Television Ads': 'advertising',
  'F|Tolls': 'travel',
  'F|Transportation': 'travel',
  'F|Utilities': 'administrative',
  'F|Voter Reg Materials or Services': 'not_categorised',
  'F|Wages': 'administrative',
  H: 'transfers',
  J: 'loan_repayments',
};

/** The per-report count of payment rows, for the amendment rule. */
export const SPENDING_REPORT_SELECT = REPORT_SELECT;

/**
 * The payment rows' query. The explanation goes only to the purpose lookup; the payee's name and
 * ZIP code only to the payee test. No address, city or state is requested.
 */
export const SPENDING_SELECT = [
  'filer_id',
  'election_year',
  'election_type',
  'report_type',
  'filing_abbrev',
  'r_amend',
  'filing_sched_abbrev',
  'r_itemized',
  'purpose_code_desc',
  'trans_explntn',
  'flng_ent_name',
  'flng_ent_first_name',
  'flng_ent_last_name',
  'flng_ent_zip',
  'org_amt',
  'sched_date',
] as const;

/** Columns a query filters on without selecting them. */
const CF_WHERE_COLUMNS = ['sched_date', 'filing_sched_abbrev', 'cntrbr_type_desc'] as const;
const FILER_WHERE_COLUMNS = [
  'filer_type_desc',
  'compliance_type_desc',
  'office_desc',
  'committee_type_desc',
] as const;

/** The dataset column a select item reads: `sum(org_amt) AS amount_sum` reads `org_amt`. */
function columnOf(item: string): string {
  const inner = /^[a-z_]+\(([a-z_]+)\)/u.exec(item);
  return inner?.[1] ?? item.split(' ')[0] ?? item;
}

/** Every column of each dataset this adapter names in a query (the employer and occupation only when read). */
export const NY_COLUMNS: Readonly<Record<NyDatasetId, readonly string[]>> = {
  [NY_CF_ID]: [
    ...new Set(
      [
        ...ACTIVITY_SELECT,
        ...REPORT_SELECT,
        ...ORG_SELECT,
        ...SUM_SELECT,
        ...SPENDING_SELECT,
        ...CF_WHERE_COLUMNS,
      ].map(columnOf),
    ),
  ],
  [NY_FILERS_ID]: [...new Set([...FILER_SELECT, ...FILER_WHERE_COLUMNS].map(columnOf))],
};

// ---------------------------------------------------------------------------------------------
// Errors

/** A column this adapter selects is missing from the dataset's metadata or its recorded fields. */
export class NyFieldsChanged extends Error {
  override readonly name = 'NyFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

export type NyBoeFailure =
  | 'window_rule_unsupported'
  | 'response_too_large'
  | 'response_invalid'
  | 'request_failed'
  | 'amount_format'
  | 'filer_id_invalid';

/** The adapter cannot go on; the run fails the state. The message names the reason, never a value. */
export class NyBoeError extends Error {
  override readonly name = 'NyBoeError';

  readonly reason: NyBoeFailure;

  constructor(reason: NyBoeFailure, detail = '') {
    super(detail === '' ? reason : `${reason}: ${detail}`);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

/**
 * Candidate records name the office and district while authorised committees file the gifts
 * without naming an office. `readFilers` propagates office and district onto committees that carry
 * an unambiguous unique candidate's full name (first + last), enabling exact seat + full-name
 * matching (`chamber_district_family` / `office_full_name`) while unmatched committees fall back to
 * `full_name` and wait for review.
 */
export const nyBoeProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'full_name'],
  chamberOf(officeText) {
    return officeText === null ? null : (NY_OFFICES[officeText.trim().toUpperCase()] ?? null);
  },
  statewideOfficeOf(officeText) {
    return officeText === null
      ? null
      : (NY_STATEWIDE_OFFICES.get(officeText.trim().toUpperCase()) ?? null);
  },
  termYears: null,
  duplicateRule: 'superseded_original',
  // The Board's per-report pages sit behind a challenge: every row links to state_site_url (D-583 item 5).
  reportUrl() {
    return null;
  },
  nameFormat: 'first_last',
  stateNameTokens: ['NEW YORK', 'NYS', 'NY'],
  datasets: [NY_CF_DATASET, NY_FILERS_DATASET],
  purposeClasses: NY_PURPOSE_CLASSES,
  // No payeeEntityClasses: expenditure schedules file no payee entity type, so payees stay unclassified.
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

/** `<base>?<params>`, every value encoded by URLSearchParams. */
export function buildSoqlUrl(base: string, params: Readonly<Record<string, string>>): string {
  return `${base}?${new URLSearchParams(params).toString()}`;
}

/** A SoQL list of filer ids, each checked first (the disclosure dataset's filer_id is a number). */
function filerList(ids: readonly string[]): string {
  for (const id of ids) {
    if (!FILER_ID.test(id)) {
      throw new NyBoeError('filer_id_invalid');
    }
  }
  return ids.join(',');
}

function quoted(values: readonly string[]): string {
  return values.map((value) => `'${value.replace(/'/gu, "''")}'`).join(',');
}

/** A YYYY-MM-DD date as a SoQL floating timestamp literal, checked first. */
function dateLiteral(date: string, end: boolean): string {
  if (!ISO_DATE.test(date)) {
    throw new NyBoeError('response_invalid', 'window date');
  }
  return `'${date}T${end ? '23:59:59.999' : '00:00:00.000'}'`;
}

/** The SoQL condition of a window's dates on the row's own date. */
export function windowWhere(window: Pick<StateWindow, 'from' | 'to'>): string {
  return `sched_date between ${dateLiteral(window.from, false)} and ${dateLiteral(window.to, true)}`;
}

/** The first day of the state money floor's first two-year period. */
export const NY_FLOOR_DATE = windowDates(
  'two_year_dated',
  cycleOfYear(STATE_MONEY_FIRST_YEAR),
  null,
  null,
).from;

const CONTRIBUTION_WHERE = `filing_sched_abbrev in(${quoted(NY_CONTRIBUTION_SCHEDULES)})`;
const SCHEDULE_OWN = `(cntrbr_type_desc IS NULL OR cntrbr_type_desc=${quoted([NY_UNITEMIZED])})`;
const ORGANISATION_SCHEDULES = NY_CONTRIBUTION_SCHEDULES.filter(
  (schedule) => SCHEDULE_CLASS[schedule] === 'organisation',
);
const INDIVIDUAL_SCHEDULES = NY_CONTRIBUTION_SCHEDULES.filter(
  (schedule) => SCHEDULE_CLASS[schedule] !== 'organisation',
);

/** The rows the profile names as organisations': an organisation type, or a schedule of organisations with no own type. */
export const NY_ORGANISATION_WHERE = `(cntrbr_type_desc in(${quoted(NY_ORGANISATION_TYPES)}) OR (filing_sched_abbrev in(${quoted(ORGANISATION_SCHEDULES)}) AND ${SCHEDULE_OWN}))`;

/** Every other contribution row: never read by name. A type the profile does not know is read here and fails the run's class check. */
export const NY_INDIVIDUAL_WHERE = `((filing_sched_abbrev in(${quoted(INDIVIDUAL_SCHEDULES)}) AND ${SCHEDULE_OWN}) OR (cntrbr_type_desc IS NOT NULL AND cntrbr_type_desc not in(${quoted([...NY_ORGANISATION_TYPES, NY_UNITEMIZED])})))`;

function text(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function asRecord(row: unknown): Record<string, unknown> | null {
  return typeof row === 'object' && row !== null && !Array.isArray(row)
    ? (row as Record<string, unknown>)
    : null;
}

/** The first ten characters of a floating timestamp, when they are a real calendar date. */
function dateOf(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const head = value.slice(0, 10);
  const match = ISO_DATE.exec(head);
  if (match === null) {
    return null;
  }
  const year = Number.parseInt(match[1] ?? '', 10);
  const month = Number.parseInt(match[2] ?? '', 10);
  const day = Number.parseInt(match[3] ?? '', 10);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return month >= 1 && month <= 12 && day >= 1 && day <= days ? head : null;
}

/** A decimal string with at most two decimals once trailing zeros are removed; null otherwise. */
function centsOf(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  const match = /^([+-]?\d+)(?:\.(\d*))?$/u.exec(value.trim());
  if (match === null) {
    return null;
  }
  const fraction = (match[2] ?? '').replace(/0+$/u, '');
  if (fraction.length > 2) {
    return null;
  }
  try {
    return parseCents(fraction === '' ? (match[1] ?? '') : `${match[1] ?? ''}.${fraction}`);
  } catch (error) {
    if (error instanceof AmountFormatError) {
      return null;
    }
    throw error;
  }
}

/** A server sum's cents; a figure that is not whole cents fails the run (amount_format). */
function sumCents(value: string): number {
  const cents = centsOf(value);
  if (cents === null) {
    throw new NyBoeError('amount_format');
  }
  return cents;
}

/**
 * The report a row belongs to: `<filer>-<election year>-<election type>-<report type>-<filing>`
 * when `election_type` or `report_type` is present, else `<filer>-<election year>-<filing>`; null
 * when a required part is unreadable.
 */
export function nyReportId(
  filerId: string,
  electionYear: string | null,
  filingAbbrev: string | null,
  electionType: string | null = null,
  reportType: string | null = null,
): string | null {
  if (
    !FILER_ID.test(filerId) ||
    electionYear === null ||
    !YEAR.test(electionYear) ||
    filingAbbrev === null ||
    !FILING_ABBREV.test(filingAbbrev)
  ) {
    return null;
  }
  return electionType !== null || reportType !== null
    ? `${filerId}-${electionYear}-${electionType ?? ''}-${reportType ?? ''}-${filingAbbrev}`
    : `${filerId}-${electionYear}-${filingAbbrev}`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

function rowCount(row: Record<string, unknown>): number {
  const count = text(row, 'row_count');
  return count !== null && /^[0-9]{1,12}$/u.test(count) ? Number(count) : 0;
}

// ---------------------------------------------------------------------------------------------
// Parsers

/**
 * The filer list's rows as filers: a candidate's own record with its office and district, a
 * committee's with neither (the list ties no committee to an office). A filer id listed twice is
 * one filer under its first name; a row with no valid id or name is dropped and counted.
 */
export function parseFilerRows(rows: readonly unknown[]): {
  filers: StateFiler[];
  variants: number;
  dropped: number;
} {
  const byId = new Map<string, StateFiler>();
  let variants = 0;
  let dropped = 0;
  for (const raw of rows) {
    const row = asRecord(raw);
    const filerId = row === null ? null : text(row, 'filer_id');
    const candidateName = row === null ? null : text(row, 'filer_name');
    if (row === null || filerId === null || !FILER_ID.test(filerId) || candidateName === null) {
      dropped += 1;
      continue;
    }
    if (byId.has(filerId)) {
      variants += 1;
      continue;
    }
    const candidate = text(row, 'compliance_type_desc') === NY_CANDIDATE_COMPLIANCE;
    byId.set(filerId, {
      filerId,
      officeText: candidate ? text(row, 'office_desc') : null,
      district: candidate ? text(row, 'district') : null,
      candidateName,
      electionYear: null,
      filerKind: candidate ? 'candidate' : 'committee',
      filerStatus: text(row, 'filer_status'),
    });
  }
  const filers = [...byId.values()].sort((a, b) => byteOrder(a.filerId, b.filerId));
  return { filers, variants, dropped };
}

/** The filer ids with at least one contribution row since the floor, from the activity counts. */
export function parseActivity(rows: readonly unknown[]): Set<string> {
  const out = new Set<string>();
  for (const raw of rows) {
    const row = asRecord(raw);
    const filerId = row === null ? null : text(row, 'filer_id');
    if (row !== null && filerId !== null && FILER_ID.test(filerId) && rowCount(row) > 0) {
      out.add(filerId);
    }
  }
  return out;
}

/** What the per-report counts give: the superseded originals and the rows that are not contributions. */
export type ReportFacts = {
  /** `<reportId>` whose rows with r_amend N are an original its amendment replaces. */
  readonly superseded: ReadonlySet<string>;
  /** Receipt rows that are not contributions, by reason. */
  readonly notContributions: Readonly<Record<string, number>>;
  /** Contribution rows of the superseded originals. */
  readonly supersededRows: number;
};

/**
 * The amendment rule: a report filed again keeps only its amendment's rows. A report key with
 * contribution rows under both r_amend Y and N has its N rows superseded; the file usually holds
 * only a report's latest version, which this leaves unchanged.
 */
export function parseReportCounts(rows: readonly unknown[]): ReportFacts {
  const flags = new Map<string, { y: number; n: number }>();
  const notContributions: Record<string, number> = {};
  for (const raw of rows) {
    const row = asRecord(raw);
    if (row === null) continue;
    const schedule = text(row, 'filing_sched_abbrev');
    const count = rowCount(row);
    if (schedule === null) continue;
    const reason = NY_NOT_CONTRIBUTION[schedule];
    if (reason !== undefined) {
      bump(notContributions, reason, count);
      continue;
    }
    if (!(NY_CONTRIBUTION_SCHEDULES as readonly string[]).includes(schedule)) continue;
    const reportId = nyReportId(
      text(row, 'filer_id') ?? '',
      text(row, 'election_year'),
      text(row, 'filing_abbrev'),
      text(row, 'election_type'),
      text(row, 'report_type'),
    );
    if (reportId === null) continue;
    const flag = flags.get(reportId) ?? { y: 0, n: 0 };
    if (text(row, 'r_amend') === 'Y') flag.y += count;
    else flag.n += count;
    flags.set(reportId, flag);
  }
  const superseded = new Set<string>();
  let supersededRows = 0;
  for (const [reportId, flag] of flags) {
    if (flag.y > 0 && flag.n > 0) {
      superseded.add(reportId);
      supersededRows += flag.n;
    }
  }
  return { superseded, notContributions, supersededRows };
}

/**
 * The payment schedules' amendment rule: a report with payment rows under both r_amend Y and N
 * keeps only its amendment's rows; the reports whose N rows an amendment supersedes.
 */
export function parseSpendingReportCounts(rows: readonly unknown[]): Set<string> {
  const flags = new Map<string, { y: number; n: number }>();
  for (const raw of rows) {
    const row = asRecord(raw);
    if (row === null) continue;
    const schedule = text(row, 'filing_sched_abbrev');
    if (schedule === null || !(NY_SPENDING_SCHEDULES as readonly string[]).includes(schedule)) {
      continue;
    }
    const reportId = nyReportId(
      text(row, 'filer_id') ?? '',
      text(row, 'election_year'),
      text(row, 'filing_abbrev'),
      text(row, 'election_type'),
      text(row, 'report_type'),
    );
    if (reportId === null) continue;
    const flag = flags.get(reportId) ?? { y: 0, n: 0 };
    if (text(row, 'r_amend') === 'Y') flag.y += rowCount(row);
    else flag.n += rowCount(row);
    flags.set(reportId, flag);
  }
  const superseded = new Set<string>();
  for (const [reportId, flag] of flags) {
    if (flag.y > 0 && flag.n > 0) superseded.add(reportId);
  }
  return superseded;
}

/** A payee's name as the payee test reads it: the first and last name, else the filed whole name. */
function payeeName(row: Record<string, unknown>): string | null {
  return contributorName(row);
}

/**
 * One page of payment rows: each row of a payment schedule as an expenditure with its code, its
 * explanation (for the purpose lookup only) and its payee's name and ZIP code (for the payee test
 * only). A row whose date or amount cannot be read is yielded marked unreadable (its date empty,
 * or its amount not a number), never dropped. Unitemised rows, a reimbursement's detail items, a
 * superseded original's rows and rows with no readable filer or report are dropped and counted.
 */
export function parseExpenditurePage(
  rows: readonly unknown[],
  superseded: ReadonlySet<string> = new Set(),
): { rows: StateExpenditureRow[]; dropped: Record<string, number>; unreadable: number } {
  const out: StateExpenditureRow[] = [];
  const dropped: Record<string, number> = {};
  let unreadable = 0;
  for (const raw of rows) {
    const row = asRecord(raw);
    const filerId = row === null ? null : text(row, 'filer_id');
    const schedule = row === null ? null : text(row, 'filing_sched_abbrev');
    if (
      row === null ||
      filerId === null ||
      !FILER_ID.test(filerId) ||
      schedule === null ||
      !(NY_SPENDING_SCHEDULES as readonly string[]).includes(schedule)
    ) {
      bump(dropped, 'expense_row_invalid');
      continue;
    }
    const reportId = nyReportId(
      filerId,
      text(row, 'election_year'),
      text(row, 'filing_abbrev'),
      text(row, 'election_type'),
      text(row, 'report_type'),
    );
    if (reportId === null) {
      bump(dropped, 'expense_row_invalid');
      continue;
    }
    if (text(row, 'r_amend') !== 'Y' && superseded.has(reportId)) {
      bump(dropped, 'expense_superseded');
      continue;
    }
    if (text(row, 'r_itemized') === 'N') {
      bump(dropped, 'expense_unitemised');
      continue;
    }
    const purposeCode = text(row, 'purpose_code_desc');
    if (schedule === NY_PURPOSE_SCHEDULE && purposeCode === NY_REIMBURSEMENT_DETAIL) {
      bump(dropped, 'reimbursement_detail');
      continue;
    }
    const date = dateOf(text(row, 'sched_date'));
    const amountCents = centsOf(text(row, 'org_amt'));
    if (date === null || amountCents === null) unreadable += 1;
    out.push({
      filerId,
      reportId,
      date: date ?? '',
      amountCents: amountCents ?? Number.NaN,
      purposeCode: nyPurposeCodeOf(schedule, purposeCode),
      purposeText: text(row, 'trans_explntn'),
      payeeName: payeeName(row),
      payeeEntityCode: null,
      payeeZip: text(row, 'flng_ent_zip'),
    });
  }
  return { rows: out, dropped, unreadable };
}

/** What a parser needs to classify an individual inside it: the run's classifier and the text columns read. */
export type NyIndividualReader = {
  readonly classifier: StateClassifier;
  readonly text: NyTextColumns;
  /** The report ids whose original rows an amendment replaces. */
  readonly superseded: ReadonlySet<string>;
};

function defaultReader(): NyIndividualReader {
  return {
    classifier: unclassifiedStateClassifier(),
    text: NO_TEXT_COLUMNS,
    superseded: new Set(),
  };
}

/** The contributor's name as hashed: the first and last name, else the filed whole name. */
function contributorName(row: Record<string, unknown>): string | null {
  const parts = [text(row, 'flng_ent_first_name'), text(row, 'flng_ent_last_name')].filter(
    (part): part is string => part !== null,
  );
  return parts.length > 0 ? parts.join(' ') : text(row, 'flng_ent_name');
}

type RowKey = {
  readonly filerId: string;
  readonly reportId: string;
  readonly contributorClass: string;
};

/** The filer, report and class of a contribution row, or the reason it is dropped. */
function rowKey(
  row: Record<string, unknown>,
  superseded: ReadonlySet<string>,
): RowKey | { readonly drop: string } {
  const filerId = text(row, 'filer_id');
  const schedule = text(row, 'filing_sched_abbrev');
  if (filerId === null || !FILER_ID.test(filerId) || schedule === null) {
    return { drop: 'row_invalid' };
  }
  if (!(NY_CONTRIBUTION_SCHEDULES as readonly string[]).includes(schedule)) {
    return { drop: NY_NOT_CONTRIBUTION[schedule] ?? 'not_contribution' };
  }
  const reportId = nyReportId(
    filerId,
    text(row, 'election_year'),
    text(row, 'filing_abbrev'),
    text(row, 'election_type'),
    text(row, 'report_type'),
  );
  if (reportId === null) {
    return { drop: 'row_invalid' };
  }
  if (text(row, 'r_amend') !== 'Y' && superseded.has(reportId)) {
    return { drop: 'superseded_original' };
  }
  return {
    filerId,
    reportId,
    contributorClass: nyClassOf(schedule, text(row, 'cntrbr_type_desc')),
  };
}

/**
 * An individual's or the candidate's own money as a part of a total: the name and ZIP code hashed,
 * the employer and occupation (where read) classified, every text dropped here.
 */
function individualPart(
  row: Record<string, unknown>,
  reader: NyIndividualReader,
  fields: RowKey & { date: string; amountCents: number },
): IndividualPart {
  const { classifier } = reader;
  const name = contributorName(row);
  const contributor = name === null ? null : classifier.hash(name, text(row, 'flng_ent_zip'));
  const classified = CLASSES[fields.contributorClass] !== 'self';
  const category = classified
    ? classifier.classify(
        {
          kind: 'individual',
          employer: reader.text.employer === null ? null : text(row, reader.text.employer),
          occupation: reader.text.occupation === null ? null : text(row, reader.text.occupation),
        },
        contributor,
        fields.amountCents,
      )
    : NO_CATEGORY;
  return { ...fields, category, classified, contributor, counted: true };
}

function isOrganisationClass(contributorClass: string): boolean {
  const category = CLASSES[contributorClass];
  return category === 'organisation' || category === 'party_caucus';
}

/**
 * One page of full contribution rows. Only the listed fields are read; an organisation's row
 * yields its filed name and the classifier's proposal, any other row becomes a part of a total in
 * memory and yields no name. Superseded originals and rows that are not contributions are dropped
 * and counted.
 */
export function parseContributionPage(
  rows: readonly unknown[],
  reader: NyIndividualReader = defaultReader(),
): {
  named: StateContributionRow[];
  individuals: IndividualPart[];
  dropped: Record<string, number>;
} {
  const named: StateContributionRow[] = [];
  const individuals: IndividualPart[] = [];
  const dropped: Record<string, number> = {};
  for (const raw of rows) {
    const row = asRecord(raw);
    const key = row === null ? { drop: 'row_invalid' } : rowKey(row, reader.superseded);
    if (row === null || 'drop' in key) {
      bump(dropped, 'drop' in key ? key.drop : 'row_invalid');
      continue;
    }
    const amountCents = centsOf(text(row, 'org_amt'));
    const date = dateOf(text(row, 'sched_date'));
    if (amountCents === null || date === null) {
      bump(dropped, 'row_invalid');
      continue;
    }
    if (isOrganisationClass(key.contributorClass)) {
      const organisationName = safeOrganisationName(text(row, 'flng_ent_name'));
      named.push({
        ...key,
        date,
        amountCents,
        organisationName,
        industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
        contributorsCapped: null,
      });
      continue;
    }
    individuals.push(individualPart(row, reader, { ...key, date, amountCents }));
  }
  return { named, individuals, dropped };
}

/**
 * The individuals' server sums, one part per contributor group: the name and ZIP code hashed, the
 * employer and occupation (where read) classified, and nothing of them kept. A sum that is not
 * whole cents throws amount_format.
 */
export function parseIndividualSums(
  rows: readonly unknown[],
  reader: NyIndividualReader = defaultReader(),
): {
  parts: IndividualPart[];
  dropped: Record<string, number>;
  superseded: number;
} {
  const parts: IndividualPart[] = [];
  const dropped: Record<string, number> = {};
  let superseded = 0;
  for (const raw of rows) {
    const row = asRecord(raw);
    const key = row === null ? { drop: 'row_invalid' } : rowKey(row, reader.superseded);
    const count = row === null ? 1 : Math.max(rowCount(row), 1);
    if (row === null || 'drop' in key) {
      const reason = 'drop' in key ? key.drop : 'row_invalid';
      bump(dropped, reason, count);
      if (reason === 'superseded_original') superseded += count;
      continue;
    }
    const sum = text(row, 'amount_sum');
    const date = dateOf(text(row, 'last_date'));
    if (sum === null || date === null) {
      bump(dropped, 'row_invalid', count);
      continue;
    }
    parts.push(individualPart(row, reader, { ...key, date, amountCents: sumCents(sum) }));
  }
  return { parts, dropped, superseded };
}

// ---------------------------------------------------------------------------------------------
// Fetching

/** The UTC date of an HTTP date header; null when absent or unreadable. */
function headerDate(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

async function readCapped(body: Readable): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of body) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    bytes += buffer.length;
    if (bytes > NY_RESPONSE_MAX_BYTES) {
      body.destroy();
      return null;
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function refused(result: Exclude<StreamResult, { kind: 'streamed' }>): NyBoeError {
  const why =
    result.kind === 'disallowed'
      ? result.reason
      : result.kind === 'error'
        ? result.reason
        : result.kind;
  return new NyBoeError(
    result.kind === 'error' && result.reason === 'too_large'
      ? 'response_too_large'
      : 'request_failed',
    why,
  );
}

/** Streams one request and parses its JSON; nothing is cached or written. */
export async function streamJson(
  ctx: RunContext,
  url: string,
): Promise<{ json: unknown; lastModified: string | null }> {
  const got: { json: unknown; lastModified: string | null; tooLarge: boolean; bad: boolean } = {
    json: undefined,
    lastModified: null,
    tooLarge: false,
    bad: false,
  };
  const result = await ctx.fetcher.stream({ url, class: 'api' }, async (body, meta) => {
    got.lastModified = meta.lastModified;
    const bytes = await readCapped(body);
    if (bytes === null) {
      got.tooLarge = true;
      return 'abort';
    }
    try {
      got.json = JSON.parse(bytes.toString('utf8')) as unknown;
    } catch {
      got.bad = true;
    }
    return 'done';
  });
  if (got.tooLarge) {
    throw new NyBoeError('response_too_large');
  }
  if (result.kind !== 'streamed') {
    throw refused(result);
  }
  if (result.status < 200 || result.status > 299) {
    throw new NyBoeError('request_failed', `status ${String(result.status)}`);
  }
  if (got.bad || got.json === undefined) {
    throw new NyBoeError('response_invalid', 'not JSON');
  }
  return { json: got.json, lastModified: got.lastModified };
}

/** The recorded `fields` list of a dataset, or null when its entry has none. */
export type RecordedFields = Readonly<Record<string, readonly string[] | null>>;

async function recordedFieldsFromRegister(): Promise<RecordedFields> {
  const sources = await loadSources();
  const out: Record<string, readonly string[] | null> = {};
  for (const id of SOURCE_IDS) {
    out[id] = sources.find((entry) => entry.id === id)?.fields ?? null;
  }
  return out;
}

export type NyBoeAdapterOptions = {
  /** The `fields` lists of data/sources.yaml; read from the register when absent. */
  readonly recordedFields?: () => Promise<RecordedFields>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
};

type NyBoeAdapter = StateMoneyAdapter &
  Required<Pick<StateMoneyAdapter, 'expenditures'>> & { report(): AdapterReport };

const SPENDING_WHERE = `filing_sched_abbrev in(${quoted(NY_SPENDING_SCHEDULES)})`;

/** One fresh `ny-boe` adapter: it remembers its field check and its counts. */
export function createNyBoeAdapter(options: NyBoeAdapterOptions = {}): NyBoeAdapter {
  const loadFields = options.recordedFields ?? recordedFieldsFromRegister;
  const classifier = options.classifier ?? unclassifiedStateClassifier();
  const tally = new CategoryCentsTally();
  let textColumns: NyTextColumns = NO_TEXT_COLUMNS;
  let fieldsChecked: Promise<void> | null = null;
  let today: string | null = null;
  const editions: Record<string, string | null | undefined> = {};
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;

  const addDropped = (counts: Readonly<Record<string, number>>): void => {
    for (const [reason, count] of Object.entries(counts)) bump(dropped, reason, count);
  };

  const request = async (ctx: RunContext, url: string, dataset: string | null) => {
    today = ctx.today;
    requests += 1;
    const answer = await streamJson(ctx, url);
    if (dataset !== null && editions[dataset] === undefined) {
      editions[dataset] = headerDate(answer.lastModified);
    }
    return answer.json;
  };

  /** 08's field check: every column named is in the metadata and in the recorded field list. */
  const checkFields = async (ctx: RunContext): Promise<void> => {
    const recorded = await loadFields();
    for (const [datasetId, dataset] of [
      [NY_FILERS_ID, NY_FILERS_DATASET],
      [NY_CF_ID, NY_CF_DATASET],
    ] as const) {
      const json = asRecord(await request(ctx, NY_BOE_METADATA(datasetId), null));
      const columns = json?.['columns'];
      if (!Array.isArray(columns)) {
        throw new NyBoeError('response_invalid', `${datasetId} metadata`);
      }
      const present = new Set(
        columns
          .map((column) => asRecord(column)?.['fieldName'])
          .filter((name): name is string => typeof name === 'string'),
      );
      const listed = recorded[dataset] ?? null;
      if (listed === null) {
        bump(dropped, 'fields_unrecorded');
      }
      const listedSet = listed === null ? null : new Set(listed);
      for (const column of NY_COLUMNS[datasetId]) {
        if (!present.has(column) || (listedSet !== null && !listedSet.has(column))) {
          throw new NyFieldsChanged(datasetId, column);
        }
      }
      if (datasetId === NY_CF_ID) {
        const readable = (column: string): string | null =>
          textColumnReadable(column, present, listed) ? column : null;
        textColumns = {
          employer: readable(NY_TEXT_COLUMNS.employer),
          occupation: readable(NY_TEXT_COLUMNS.occupation),
        };
        ctx.log.info('ny_boe.text_columns', {
          employer: textColumns.employer !== null,
          occupation: textColumns.occupation !== null,
        });
      }
    }
  };

  const ensureFields = (ctx: RunContext): Promise<void> => {
    fieldsChecked ??= checkFields(ctx);
    return fieldsChecked;
  };

  /** Every page of a query: a page of exactly SOCRATA_PAGE_ROWS rows asks for the next. */
  async function* pages(
    ctx: RunContext,
    base: string,
    params: Readonly<Record<string, string>>,
    dataset: string,
  ): AsyncIterable<unknown[]> {
    for (let offset = 0; ; offset += SOCRATA_PAGE_ROWS) {
      const json = await request(
        ctx,
        buildSoqlUrl(base, {
          ...params,
          $limit: String(SOCRATA_PAGE_ROWS),
          $offset: String(offset),
        }),
        dataset,
      );
      if (!Array.isArray(json)) {
        throw new NyBoeError('response_invalid', 'not a row set');
      }
      rowsRead += json.length;
      yield json;
      if (json.length < SOCRATA_PAGE_ROWS) {
        return;
      }
    }
  }

  async function all(
    ctx: RunContext,
    base: string,
    params: Readonly<Record<string, string>>,
    dataset: string,
  ): Promise<unknown[]> {
    const out: unknown[] = [];
    for await (const page of pages(ctx, base, params, dataset)) {
      for (const row of page) out.push(row);
    }
    return out;
  }

  /**
   * The state legislative and statewide candidates' own records and every state candidate
   * committee, each kept only when it filed a contribution since the state money floor (D-1024).
   */
  const readFilers = async (ctx: RunContext): Promise<StateFiler[]> => {
    await ensureFields(ctx);
    const listed = parseFilerRows(
      await all(
        ctx,
        NY_BOE_CF_FILERS,
        {
          $select: FILER_SELECT.join(','),
          $where: `filer_type_desc=${quoted([NY_STATE_FILER_TYPE])} AND ((compliance_type_desc=${quoted([NY_CANDIDATE_COMPLIANCE])} AND office_desc in(${quoted(NY_LISTED_OFFICE_TEXTS)})) OR (compliance_type_desc=${quoted([NY_COMMITTEE_COMPLIANCE])} AND committee_type_desc in(${quoted(NY_CANDIDATE_COMMITTEE_TYPES)})))`,
          $order: 'filer_id',
        },
        NY_FILERS_DATASET,
      ),
    );
    if (listed.dropped > 0) bump(dropped, 'filer_invalid', listed.dropped);
    const active = new Set<string>();
    const ids = listed.filers.map((filer) => filer.filerId);
    for (let at = 0; at < ids.length; at += ACTIVITY_CHUNK) {
      const chunk = filerList(ids.slice(at, at + ACTIVITY_CHUNK));
      const rows = await all(
        ctx,
        NY_BOE_CF,
        {
          $select: ACTIVITY_SELECT.join(','),
          $where: `filer_id in(${chunk}) AND ${CONTRIBUTION_WHERE} AND sched_date >= ${dateLiteral(NY_FLOOR_DATE, false)}`,
          $group: 'filer_id',
          $order: 'filer_id',
        },
        NY_CF_DATASET,
      );
      for (const id of parseActivity(rows)) active.add(id);
    }
    const resolved = matchCandidateCommittees(listed.filers, active, nyBoeProfile.nameFormat);
    const { filers } = resolved;
    bump(dropped, 'filer_inactive', listed.filers.length - filers.length);
    ctx.log.info('ny_boe.filers', {
      listed: listed.filers.length,
      filers: filers.length,
      variants: listed.variants,
      dropped: listed.dropped,
      candidate_committee_matched: resolved.matched,
      candidate_committee_ambiguous: resolved.rejectedAmbiguous,
    });
    return filers;
  };

  const datedWindow = (window: StateWindow): void => {
    if (window.rule !== 'two_year_dated') {
      throw new NyBoeError('window_rule_unsupported');
    }
  };

  const adapter: NyBoeAdapter = {
    id: 'ny-boe',
    state: 'NY',

    async *filers(ctx) {
      yield* await readFilers(ctx);
    },

    async *contributions(ctx, window) {
      datedWindow(window);
      await ensureFields(ctx);
      const dates = windowWhere(window);
      for (let at = 0; at < window.filerIds.length; at += FILER_ID_CHUNK) {
        const ids = filerList(window.filerIds.slice(at, at + FILER_ID_CHUNK));
        const facts = parseReportCounts(
          await all(
            ctx,
            NY_BOE_CF,
            {
              $select: REPORT_SELECT.join(','),
              $where: `filer_id in(${ids}) AND filing_sched_abbrev in(${quoted([...NY_CONTRIBUTION_SCHEDULES, ...Object.keys(NY_NOT_CONTRIBUTION)])}) AND ${dates}`,
              $group: REPORT_GROUP.join(','),
              $order: REPORT_GROUP.join(','),
            },
            NY_CF_DATASET,
          ),
        );
        addDropped(facts.notContributions);
        const reader: NyIndividualReader = {
          classifier,
          text: textColumns,
          superseded: facts.superseded,
        };
        const named: StateContributionRow[] = [];
        const sums = new IndividualSums(tally, byteOrder);
        for await (const page of pages(
          ctx,
          NY_BOE_CF,
          {
            $select: ORG_SELECT.join(','),
            $where: `filer_id in(${ids}) AND ${CONTRIBUTION_WHERE} AND ${dates} AND ${NY_ORGANISATION_WHERE}`,
            $order: ':id',
          },
          NY_CF_DATASET,
        )) {
          const parsed = parseContributionPage(page, reader);
          duplicatesRemoved += parsed.dropped['superseded_original'] ?? 0;
          addDropped(parsed.dropped);
          for (const row of parsed.named) named.push(row);
          for (const part of parsed.individuals) sums.add(part);
        }
        const group = sumGroupColumns(textColumns);
        for await (const page of pages(
          ctx,
          NY_BOE_CF,
          {
            $select: sumSelect(textColumns).join(','),
            $where: `filer_id in(${ids}) AND ${CONTRIBUTION_WHERE} AND ${dates} AND ${NY_INDIVIDUAL_WHERE}`,
            $group: group.join(','),
            $order: group.join(','),
          },
          NY_CF_DATASET,
        )) {
          const parsed = parseIndividualSums(page, reader);
          duplicatesRemoved += parsed.superseded;
          addDropped(parsed.dropped);
          for (const part of parsed.parts) sums.add(part);
        }
        yield* named;
        yield* sums.rows();
      }
    },

    async *expenditures(ctx, window) {
      datedWindow(window);
      await ensureFields(ctx);
      const dates = windowWhere(window);
      let read = 0;
      let kept = 0;
      let unreadable = 0;
      for (let at = 0; at < window.filerIds.length; at += FILER_ID_CHUNK) {
        const ids = filerList(window.filerIds.slice(at, at + FILER_ID_CHUNK));
        const superseded = parseSpendingReportCounts(
          await all(
            ctx,
            NY_BOE_CF,
            {
              $select: SPENDING_REPORT_SELECT.join(','),
              $where: `filer_id in(${ids}) AND ${SPENDING_WHERE} AND ${dates}`,
              $group: REPORT_GROUP.join(','),
              $order: REPORT_GROUP.join(','),
            },
            NY_CF_DATASET,
          ),
        );
        for await (const page of pages(
          ctx,
          NY_BOE_CF,
          {
            $select: SPENDING_SELECT.join(','),
            $where: `filer_id in(${ids}) AND ${SPENDING_WHERE} AND ${dates}`,
            $order: ':id',
          },
          NY_CF_DATASET,
        )) {
          const parsed = parseExpenditurePage(page, superseded);
          read += page.length;
          kept += parsed.rows.length;
          unreadable += parsed.unreadable;
          duplicatesRemoved += parsed.dropped['expense_superseded'] ?? 0;
          addDropped(parsed.dropped);
          yield* parsed.rows;
        }
      }
      ctx.log.info('ny_boe.expenditures', {
        dataset: NY_CF_DATASET,
        cycle: window.cycle,
        rows_read: read,
        rows_kept: kept,
        rows_unreadable: unreadable,
      });
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        for (const [dataset, url] of [
          [NY_CF_DATASET, NY_BOE_CF],
          [NY_FILERS_DATASET, NY_BOE_CF_FILERS],
        ] as const) {
          const edition = editions[dataset];
          if (edition === undefined) {
            continue;
          }
          datasets[dataset] = { edition: edition ?? today, downloaded_on: today, source_url: url };
        }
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

export const nyBoeEntry: StateAdapterEntry = {
  id: 'ny-boe',
  state: 'NY',
  profile: nyBoeProfile,
  create: (classifier) => createNyBoeAdapter({ classifier }),
};
