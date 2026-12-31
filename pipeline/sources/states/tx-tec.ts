// Texas Ethics Commission campaign finance (PIPE-money-state-tx): the `tx-tec` state funding
// adapter. It streams the commission's whole CSV zip through the fetcher without storing it, lists
// the officeholder and speaker accounts of state legislators and statewide officers and every
// specific-purpose committee from `filers.csv`, and reads their contributions from the
// `contribs_##.csv` entries: an organisation's row by its name as filed, an individual's row only
// into an in-memory total per filer, contributor class and category: the name and ZIP code are
// hashed and the employer and occupation classified inside the reading function, then dropped (12b
// invariant 6; D-946). Rows the commission marks information-only are dropped. No row carries a
// per-report link: every Texas row links to the scope's `state_site_url` (D-583). Only the columns
// named below are ever read from a row (INV-75, INV-86).
//
// The same pass reads the filers' own expenditures from the `expend_##.csv` entries and each
// report's own total of political expenditures from `cover.csv` (PIPE-money-state step 4b), so
// spending costs no second download. An expenditure's description goes only to the run's purpose
// lookup; a payee's name is yielded for the run's payee test, which keeps an organisation's name
// and counts an individual's only by a hash of name and ZIP code (A1b).
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { Transform } from 'node:stream';
import { parse } from 'csv-parse';
import type { SpendingPurpose } from '@citizenrun/shared/funding';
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
  safeOrganisationName,
  textColumnReadable,
  unclassifiedStateClassifier,
} from '../../money/state/rows-individuals.ts';
import type {
  AdapterReport,
  CategoryCents,
  Chamber,
  ContributorCategory,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateExpenditureRow,
  StateExpenditureTotal,
  StateFiledReport,
  StateFiler,
  StateMoneyAdapter,
  StateWindow,
} from '../../money/state/types.ts';

export const TX_TEC_ZIP = 'https://prd.tecprd.ethicsefile.com/public/cf/public/TEC_CF_CSV.zip';
export const TX_DATASET_ID = 'tx-tec-cf';
export const SOURCE_IDS = ['tx-tec-cf'] as const;
export const TX_FILERS_ENTRY = 'filers.csv';
export const TX_CONTRIBS_ENTRY = /^contribs_\d+\.csv$/;
/** The file whose recorded header stands for every `contribs_##.csv` entry. */
export const TX_CONTRIBS_RECORDED = 'contribs_01.csv';
export const TX_CHAMBER_OFFICES: Readonly<Record<string, 'house' | 'senate'>> = {
  STATEREP: 'house',
  STATESEN: 'senate',
};
/**
 * The statewide office codes of `filers.csv` (as the capture's `office-codes.json` records them)
 * and the office type each names (STATE_SCOPE_STATEWIDE_TYPES).
 */
export const TX_STATEWIDE_OFFICES: Readonly<Record<string, string>> = {
  GOVERNOR: 'governor',
  LTGOVERNOR: 'statewide-executive-other',
  ATTYGEN: 'attorney-general',
  COMPTROLLER: 'state-treasurer',
  LANDCOMM: 'oil-gas-land-commission',
  AGRICULTUR: 'statewide-executive-other',
  RRCOMM: 'oil-gas-land-commission',
  STATEEDU: 'state-education-board',
  CHIEFJUSTICE_SC: 'state-appellate-judge',
  JUSTICE_SC: 'state-appellate-judge',
  PRESIDINGJUDGE_COCA: 'state-appellate-judge',
  JUDGE_COCA: 'state-appellate-judge',
  CHIEFJUSTICE_COA: 'state-appellate-judge',
  JUSTICE_COA: 'state-appellate-judge',
};
/** Specific office keys that disambiguate Texas statewide offices sharing one office type. */
export const TX_STATEWIDE_OFFICE_KEYS: Readonly<Record<string, string>> = {
  LTGOVERNOR: 'lieutenant-governor',
  AGRICULTUR: 'agriculture-commissioner',
  LANDCOMM: 'land-commissioner',
  RRCOMM: 'railroad-commissioner',
  CHIEFJUSTICE_SC: 'supreme-court',
  JUSTICE_SC: 'supreme-court',
  PRESIDINGJUDGE_COCA: 'court-of-criminal-appeals',
  JUDGE_COCA: 'court-of-criminal-appeals',
  CHIEFJUSTICE_COA: 'court-of-appeals',
  JUSTICE_COA: 'court-of-appeals',
};

/** Officeholder, judicial candidate/officeholder, and speaker accounts. */
export const TX_JOIN_FILER_TYPES: readonly string[] = ['COH', 'JCOH', 'SPK'];
/** Specific-purpose committees (PIPE-money-state step 2). */
export const TX_SPAC_FILER_TYPE = 'SPAC';
/** The zip measured about 1.09 GB. */
export const TX_ZIP_MAX_BYTES = 2_000_000_000;
export const TX_FILER_COLUMNS = [
  'filerIdent',
  'filerTypeCd',
  'filerName',
  'filerHoldOfficeCd',
  'filerHoldOfficeDistrict',
  'ctaSeekOfficeCd',
  'ctaSeekOfficeDistrict',
] as const;
export const TX_CONTRIB_COLUMNS = [
  'filerIdent',
  'reportInfoIdent',
  'contributionDt',
  'contributionAmount',
  'infoOnlyFlag',
  'contributorPersentTypeCd',
  'contributorNameOrganization',
] as const;
/** An individual's name and ZIP code, hashed in memory to count contributors and dropped. */
export const TX_COUNT_COLUMNS = {
  first: 'contributorNameFirst',
  last: 'contributorNameLast',
  zip: 'contributorStreetPostalCode',
} as const;
/** An individual's employer and occupation, read for the classifier only where recorded. */
export const TX_TEXT_COLUMNS = {
  employer: 'contributorEmployer',
  occupation: 'contributorOccupation',
} as const;

/** The expenditure entries: `expend_01.csv` onwards (`expn_t.csv` holds re-reported rows only). */
export const TX_EXPEND_ENTRY = /^expend_\d+\.csv$/;
/** The file whose recorded header stands for every `expend_##.csv` entry. */
export const TX_EXPEND_RECORDED = 'expend_01.csv';
/** The cover sheets with totals (`cover_ss.csv` and `cover_t.csv` carry none). */
export const TX_COVER_ENTRY = 'cover.csv';
/**
 * The columns of an expenditure row the adapter reads. `expendDescr` goes only to the run's
 * purpose lookup; the payee's name and ZIP code go only to the run's payee test (A1b). No other
 * payee column (the street address, city or state) is ever read.
 */
export const TX_EXPEND_COLUMNS = [
  'filerIdent',
  'reportInfoIdent',
  'receivedDt',
  'infoOnlyFlag',
  'schedFormTypeCd',
  'expendDt',
  'expendAmount',
  'expendCatCd',
  'expendDescr',
  'payeePersentTypeCd',
  'payeeNameOrganization',
  'payeeNameFirst',
  'payeeNameLast',
  'payeeStreetPostalCode',
] as const;
/** The cover-sheet columns read for a report's own total of political expenditures. */
export const TX_COVER_COLUMNS = [
  'filerIdent',
  'reportInfoIdent',
  'receivedDt',
  'infoOnlyFlag',
  'periodEndDt',
  'totalExpendAmount',
] as const;
/**
 * The schedules whose rows a cover sheet's "Total political expenditures" counts, with its
 * unitemised amount: political expenditures from political contributions (F1), unpaid incurred
 * obligations (F2), those made by credit card (F4), a legislative caucus's (FL), those from personal
 * funds (G) and payments to the business of a candidate or officeholder (H). Rows of every other
 * schedule (investments, non-political expenditures, the speaker's) and Schedule F1 credit-card bill
 * payments (`CREDITCARD`, whose underlying charges are itemised on Schedule F4) are dropped and
 * counted, so the itemised sum never double-counts credit-card charges and their bill payment.
 */
export const TX_EXPEND_SCHEDULES: readonly string[] = ['F1', 'F2', 'F4', 'FL', 'G', 'H'];
const EXPEND_SCHEDULE_SET: ReadonlySet<string> = new Set(TX_EXPEND_SCHEDULES);
/** Category code for a Schedule F1 payment to a credit-card issuer. */
export const TX_CREDIT_CARD_CATEGORY = 'CREDITCARD';

/** Which optional columns a read may take: the counting columns and the classifier's texts. */
export type TxReadable = {
  readonly count: boolean;
  readonly employer: boolean;
  readonly occupation: boolean;
};

/** The optional columns of a `contribs_##.csv` header the run may read, against the recorded one. */
export function txReadable(
  header: readonly string[],
  recorded: readonly string[] | null,
): TxReadable {
  const present = new Set(header);
  return {
    count:
      countColumnReadable(TX_COUNT_COLUMNS.last, present, recorded) &&
      countColumnReadable(TX_COUNT_COLUMNS.first, present, recorded) &&
      countColumnReadable(TX_COUNT_COLUMNS.zip, present, recorded),
    employer: textColumnReadable(TX_TEXT_COLUMNS.employer, present, recorded),
    occupation: textColumnReadable(TX_TEXT_COLUMNS.occupation, present, recorded),
  };
}

/** What the row parser classifies with: the run's classifier and the columns it may read. */
export type TxReader = { readonly classifier: StateClassifier; readonly readable: TxReadable };

const NOTHING_READABLE: TxReadable = { count: false, employer: false, occupation: false };

const FILER_ID = /^[0-9]{1,12}$/u;
const REPORT_ID = /^[0-9]{1,12}$/u;
const SOURCE_DATE = /^(\d{4})(\d{2})(\d{2})$/u;
const HONORIFICS: ReadonlySet<string> = new Set(['THE HONORABLE', 'HONORABLE', 'HON']);

// ---------------------------------------------------------------------------------------------
// Errors

/** A column the adapter reads is missing from a file's header or from its recorded header. */
export class TxFieldsChanged extends Error {
  override readonly name = 'TxFieldsChanged';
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
export class TxSourceRefused extends Error {
  override readonly name = 'TxSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The request failed (a network error, a timeout, a status that is not 2xx). */
export class TxFetchFailed extends Error {
  override readonly name = 'TxFetchFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`fetch_failed: ${reason}`);
    this.reason = reason;
  }
}

/** The adapter was asked for something it does not do. */
export class TxTecError extends Error {
  override readonly name = 'TxTecError';
  readonly reason: 'window_rule_unsupported' | 'filers_entry_missing';

  constructor(reason: TxTecError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

/** A field that cannot be read; the row is dropped as `row_invalid`. The message holds no value. */
export class TxRowInvalid extends Error {
  override readonly name = 'TxRowInvalid';
  readonly reason = 'row_invalid';

  constructor() {
    super('row_invalid');
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  INDIVIDUAL: 'individual',
  ENTITY: 'organisation',
};

/**
 * The commission's expenditure category codes (`expn_catg.csv`) and the purpose each states, by
 * code only. A code whose label spans more than one purpose (consulting, credit card payments,
 * food, gifts, transportation equipment, other), and `UNKNOWN`, which the export carries on rows
 * filed with no category, place nothing: their rows count under `not_categorised` unless the
 * reviewed purpose map places their text.
 */
export const TX_PURPOSE_CLASSES: Readonly<Record<string, SpendingPurpose>> = {
  ACCOUNT: 'administrative',
  ADVERTISE: 'advertising',
  CONSULT: 'not_categorised',
  CREDITCARD: 'not_categorised',
  DONATIONS: 'donations',
  EVENT: 'events',
  FEES: 'administrative',
  FOOD: 'not_categorised',
  FUNDRAISE: 'fundraising',
  GIFTS: 'not_categorised',
  LEGAL: 'administrative',
  LOAN: 'loan_repayments',
  OTHER: 'not_categorised',
  OVERHEAD: 'administrative',
  POLLING: 'polling',
  PRINTING: 'materials',
  SALARIES: 'administrative',
  TRANSPORT: 'not_categorised',
  TRAVELIN: 'travel',
  TRAVELOUT: 'travel',
  UNKNOWN: 'not_categorised',
};

/** `payeePersentTypeCd`: the layout's two values, an organisation's and a person's. */
export const TX_PAYEE_ENTITY_CLASSES: Readonly<Record<string, 'organisation' | 'individual'>> = {
  ENTITY: 'organisation',
  INDIVIDUAL: 'individual',
};

export const txTecProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'office_full_name', 'full_name'],
  chamberOf(officeText): Chamber | null {
    if (officeText === null) {
      return null;
    }
    const code = officeText.trim().toUpperCase();
    return Object.hasOwn(TX_CHAMBER_OFFICES, code) ? (TX_CHAMBER_OFFICES[code] ?? null) : null;
  },
  statewideOfficeOf(officeText): string | null {
    if (officeText === null) {
      return null;
    }
    const code = officeText.trim().toUpperCase();
    return Object.hasOwn(TX_STATEWIDE_OFFICES, code) ? (TX_STATEWIDE_OFFICES[code] ?? null) : null;
  },
  statewideOfficeKeyOf(officeText): string | null {
    if (officeText === null) {
      return null;
    }
    const code = officeText.trim().toUpperCase();
    return Object.hasOwn(TX_STATEWIDE_OFFICE_KEYS, code)
      ? (TX_STATEWIDE_OFFICE_KEYS[code] ?? null)
      : null;
  },
  termYears: null,
  duplicateRule: 'info_only_flag',
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['TEXAS', 'TEX', 'TX'],
  datasets: [TX_DATASET_ID],
  purposeClasses: TX_PURPOSE_CLASSES,
  payeeEntityClasses: TX_PAYEE_ENTITY_CLASSES,
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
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

const MONTH_DAYS = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

function daysInMonth(year: number, month: number): number {
  if (month === 2 && ((year % 4 === 0 && year % 100 !== 0) || year % 400 === 0)) {
    return 29;
  }
  return MONTH_DAYS[month] ?? 0;
}

/** `YYYYMMDD` as `YYYY-MM-DD`; null for an empty field; any other form, or no such day, throws. */
export function parseSourceDate(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed === '') {
    return null;
  }
  const match = SOURCE_DATE.exec(trimmed);
  if (match === null) {
    throw new TxRowInvalid();
  }
  const year = Number.parseInt(match[1] ?? '', 10);
  const month = Number.parseInt(match[2] ?? '', 10);
  const day = Number.parseInt(match[3] ?? '', 10);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new TxRowInvalid();
  }
  return `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`;
}

/** The filer's name with one trailing honorific in parentheses removed, trimmed. */
export function txCandidateName(filerName: string): string {
  const match = /\(([^()]*)\)\s*$/u.exec(filerName);
  if (match !== null) {
    const content = (match[1] ?? '').toUpperCase().replace(/\./gu, '').trim();
    if (HONORIFICS.has(content)) {
      return filerName.slice(0, match.index).trim();
    }
  }
  return filerName.trim();
}

function field(row: Readonly<Record<string, string>>, column: string): string | undefined {
  return Object.hasOwn(row, column) ? row[column] : undefined;
}

type FilerChoice = { readonly filer: StateFiler; readonly rank: number };

/** True for a House, Senate or statewide office code. */
function joinOffice(office: string): boolean {
  return Object.hasOwn(TX_CHAMBER_OFFICES, office) || Object.hasOwn(TX_STATEWIDE_OFFICES, office);
}

/**
 * The join role of a COH, JCOH, or SPK row: a House, Senate or statewide office held first, then
 * one sought; null for any other office.
 */
function joinRole(
  row: Readonly<Record<string, string>>,
): { office: string; district: string | null; rank: number } | null {
  for (const [officeColumn, districtColumn, rank] of [
    ['filerHoldOfficeCd', 'filerHoldOfficeDistrict', 0],
    ['ctaSeekOfficeCd', 'ctaSeekOfficeDistrict', 1],
  ] as const) {
    const office = (field(row, officeColumn) ?? '').trim();
    if (office !== '' && joinOffice(office)) {
      const district = (field(row, districtColumn) ?? '').trim();
      return { office, district: district === '' ? null : district, rank };
    }
  }
  return null;
}

/**
 * The filers of `filers.csv`: one per `filerIdent`, an officeholder or speaker account of a House
 * or Senate seat or a statewide office (hold office before seek office) before a specific-purpose
 * committee, the first row read on a tie. Every other role is dropped and counted. Ascending
 * `filerId`.
 */
export function parseTxFilerRows(rows: Iterable<Readonly<Record<string, string>>>): {
  filers: StateFiler[];
  dropped: Record<string, number>;
  variants: number;
} {
  const best = new Map<string, FilerChoice>();
  const dropped: Record<string, number> = {};
  let variants = 0;
  for (const row of rows) {
    const type = (field(row, 'filerTypeCd') ?? '').trim();
    let choice: FilerChoice;
    const filerId = (field(row, 'filerIdent') ?? '').trim();
    const filerName = field(row, 'filerName') ?? '';
    if (TX_JOIN_FILER_TYPES.includes(type)) {
      const role = joinRole(row);
      if (role === null) {
        bump(dropped, 'role_other_office');
        continue;
      }
      choice = {
        filer: {
          filerId,
          officeText: role.office,
          district: role.district,
          candidateName: txCandidateName(filerName),
          electionYear: null,
        },
        rank: role.rank,
      };
    } else if (type === TX_SPAC_FILER_TYPE) {
      choice = {
        filer: {
          filerId,
          officeText: null,
          district: null,
          candidateName: filerName,
          electionYear: null,
        },
        rank: 2,
      };
    } else {
      bump(dropped, `role:${type}`);
      continue;
    }
    if (!FILER_ID.test(filerId)) {
      bump(dropped, 'filer_id_invalid');
      continue;
    }
    const known = best.get(filerId);
    if (known === undefined) {
      best.set(filerId, choice);
      continue;
    }
    variants += 1;
    if (choice.rank < known.rank) {
      best.set(filerId, choice);
    }
  }
  const filers = [...best.values()]
    .map((choice) => choice.filer)
    .sort((a, b) => byteOrder(a.filerId, b.filerId));
  return { filers, dropped, variants };
}

export type TxRowOutcome =
  | { kind: 'named'; row: StateContributionRow }
  | {
      kind: 'individual';
      filerId: string;
      reportId: string;
      date: string;
      amountCents: number;
      contributorClass: string;
      category: CategoryResult;
      contributor: ContributorHash | null;
      counted: boolean;
    }
  | { kind: 'drop'; reason: string }
  | { kind: 'skip' };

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

function optional(row: Readonly<Record<string, string>>, column: string): string | null {
  const value = (field(row, column) ?? '').trim();
  return value === '' ? null : value;
}

/**
 * One contribution row: an unwanted filer or a date outside the window is skipped unread; an
 * information-only row is dropped; an organisation's row is named with the classifier's proposal,
 * an individual's is a total's part with no name: its name and ZIP code hashed and its employer and
 * occupation classified here, then dropped; any other class is yielded with no name, so the run
 * reports the code.
 */
export function parseTxContribution(
  row: Readonly<Record<string, string>>,
  window: StateWindow,
  wanted: ReadonlySet<string>,
  reader: TxReader = { classifier: unclassifiedStateClassifier(), readable: NOTHING_READABLE },
): TxRowOutcome {
  const filerIdText = field(row, 'filerIdent');
  if (filerIdText === undefined) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  const filerId = filerIdText.trim();
  if (!wanted.has(filerId)) {
    return { kind: 'skip' };
  }
  const read: Record<string, string> = {};
  for (const column of TX_CONTRIB_COLUMNS) {
    const value = field(row, column);
    if (value === undefined) {
      return { kind: 'drop', reason: 'row_invalid' };
    }
    read[column] = value;
  }
  let date: string | null;
  try {
    date = parseSourceDate(read['contributionDt'] ?? '');
  } catch (error) {
    if (error instanceof TxRowInvalid) {
      return { kind: 'drop', reason: 'row_invalid' };
    }
    throw error;
  }
  if (date === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  if (date < window.from || date > window.to) {
    return { kind: 'skip' };
  }
  if ((read['infoOnlyFlag'] ?? '').trim() === 'Y') {
    return { kind: 'drop', reason: 'info_only' };
  }
  const reportId = (read['reportInfoIdent'] ?? '').trim();
  const amountCents = centsOf(read['contributionAmount'] ?? '');
  if (!REPORT_ID.test(reportId) || amountCents === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  const contributorClass = (read['contributorPersentTypeCd'] ?? '').trim();
  const category = Object.hasOwn(CLASSES, contributorClass) ? CLASSES[contributorClass] : undefined;
  if (category === 'individual') {
    const { classifier, readable } = reader;
    let contributor: ContributorHash | null = null;
    if (readable.count) {
      const name = [optional(row, TX_COUNT_COLUMNS.first), optional(row, TX_COUNT_COLUMNS.last)]
        .filter((part): part is string => part !== null)
        .join(' ');
      contributor = name === '' ? null : classifier.hash(name, optional(row, TX_COUNT_COLUMNS.zip));
    }
    const result = classifier.classify(
      {
        kind: 'individual',
        employer: readable.employer ? optional(row, TX_TEXT_COLUMNS.employer) : null,
        occupation: readable.occupation ? optional(row, TX_TEXT_COLUMNS.occupation) : null,
      },
      contributor,
      amountCents,
    );
    return {
      kind: 'individual',
      filerId,
      reportId,
      date,
      amountCents,
      contributorClass,
      category: result,
      contributor,
      counted: readable.count,
    };
  }
  let organisationName: string | null = null;
  if (category === 'organisation') {
    organisationName = safeOrganisationName(read['contributorNameOrganization'] ?? '');
  }
  return {
    kind: 'named',
    row: {
      filerId,
      reportId,
      date,
      amountCents,
      contributorClass,
      organisationName,
      industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
      contributorsCapped: null,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Expenditures and the cover sheets' totals (PIPE-money-state step 4b)

/** An expenditure or cover row's date that cannot be read: the run withholds the filer's second source. */
const UNREADABLE_DATE = '';

/** The earliest date a row may carry; the export holds malformed years such as 0004. */
const EARLIEST_DATE = '1976-01-01';

/** A row's date, or null when it is empty, malformed, before 1976 or after the run's day. */
function readableDate(text: string, today: string): string | null {
  try {
    const date = parseSourceDate(text);
    return date !== null && date >= EARLIEST_DATE && date <= today ? date : null;
  } catch (error) {
    if (error instanceof TxRowInvalid) {
      return null;
    }
    throw error;
  }
}

/**
 * Where a row falls: by its own date when that can be read; else by the date the commission
 * received its report, and then it is unreadable; else in every window, unreadable. A row is never
 * placed by a guess and never dropped for an unreadable date, so its filer's second source is
 * withheld rather than compared with an itemised sum that lacks it (D-944).
 */
function placeRow(
  ownDate: string,
  receivedDate: string,
  window: StateWindow,
  today: string,
): { inWindow: boolean; date: string | null } {
  const own = readableDate(ownDate, today);
  if (own !== null) {
    return { inWindow: own >= window.from && own <= window.to, date: own };
  }
  const received = readableDate(receivedDate, today);
  if (received !== null) {
    return { inWindow: received >= window.from && received <= window.to, date: null };
  }
  return { inWindow: true, date: null };
}

function readColumns(
  row: Readonly<Record<string, string>>,
  columns: readonly string[],
): Record<string, string> | null {
  const read: Record<string, string> = {};
  for (const column of columns) {
    const value = field(row, column);
    if (value === undefined) {
      return null;
    }
    read[column] = value;
  }
  return read;
}

function nonEmpty(text: string | undefined): string | null {
  const value = (text ?? '').trim();
  return value === '' ? null : value;
}

export type TxExpenditureOutcome =
  | { kind: 'row'; row: StateExpenditureRow; unreadable: boolean }
  | { kind: 'drop'; reason: string }
  | { kind: 'skip' };

/**
 * The payee of an expenditure row as the run's payee test reads it. An `ENTITY` row is named by
 * its organisation name, unless a first name is filed on it: then it is a person's row and yields
 * no entity code, so it can never be named. Every other row yields the person's name and ZIP code,
 * which the run only hashes for its distinct count (A1b).
 */
function txPayee(
  read: Readonly<Record<string, string>>,
): Pick<StateExpenditureRow, 'payeeName' | 'payeeEntityCode' | 'payeeZip'> {
  const code = nonEmpty(read['payeePersentTypeCd']);
  const first = nonEmpty(read['payeeNameFirst']);
  const last = nonEmpty(read['payeeNameLast']);
  const zip = nonEmpty(read['payeeStreetPostalCode']);
  const personal = [first, last].filter((part): part is string => part !== null).join(' ');
  if (
    code !== null &&
    Object.hasOwn(TX_PAYEE_ENTITY_CLASSES, code) &&
    TX_PAYEE_ENTITY_CLASSES[code] === 'organisation'
  ) {
    if (first === null) {
      return {
        payeeName: nonEmpty(read['payeeNameOrganization']),
        payeeEntityCode: code,
        payeeZip: zip,
      };
    }
    return { payeeName: personal, payeeEntityCode: null, payeeZip: zip };
  }
  return { payeeName: personal === '' ? null : personal, payeeEntityCode: code, payeeZip: zip };
}

/**
 * One expenditure row: an unwanted filer or a row outside the window is skipped unread; an
 * information-only row and a row of another schedule are dropped and counted. A row whose date,
 * report or amount cannot be read is yielded marked unreadable (its date empty, or its amount not
 * a number), never dropped, so the run withholds its filer's second source for the window.
 */
export function parseTxExpenditure(
  row: Readonly<Record<string, string>>,
  window: StateWindow,
  wanted: ReadonlySet<string>,
  today: string,
): TxExpenditureOutcome {
  const filerIdText = field(row, 'filerIdent');
  if (filerIdText === undefined) {
    return { kind: 'drop', reason: 'expend_row_invalid' };
  }
  const filerId = filerIdText.trim();
  if (!wanted.has(filerId)) {
    return { kind: 'skip' };
  }
  const read = readColumns(row, TX_EXPEND_COLUMNS);
  if (read === null) {
    return { kind: 'drop', reason: 'expend_row_invalid' };
  }
  const place = placeRow(read['expendDt'] ?? '', read['receivedDt'] ?? '', window, today);
  if (!place.inWindow) {
    return { kind: 'skip' };
  }
  if ((read['infoOnlyFlag'] ?? '').trim() === 'Y') {
    return { kind: 'drop', reason: 'expend_info_only' };
  }
  const schedule = (read['schedFormTypeCd'] ?? '').trim();
  if (!EXPEND_SCHEDULE_SET.has(schedule)) {
    return { kind: 'drop', reason: 'expend_schedule_other' };
  }
  const purposeCode = nonEmpty(read['expendCatCd']);
  if (schedule === 'F1' && purposeCode?.toUpperCase() === TX_CREDIT_CARD_CATEGORY) {
    return { kind: 'drop', reason: 'expend_credit_card_payment' };
  }
  const reportId = (read['reportInfoIdent'] ?? '').trim();
  const amountCents = centsOf(read['expendAmount'] ?? '');
  const unreadable = place.date === null || !REPORT_ID.test(reportId) || amountCents === null;
  return {
    kind: 'row',
    unreadable,
    row: {
      filerId,
      reportId,
      date: place.date ?? UNREADABLE_DATE,
      amountCents: amountCents ?? Number.NaN,
      purposeCode,
      purposeText: nonEmpty(read['expendDescr']),
      ...txPayee(read),
    },
  };
}

export type TxCoverOutcome =
  | { kind: 'total'; total: StateExpenditureTotal; unreadable: boolean; blank: boolean }
  | { kind: 'drop'; reason: string }
  | { kind: 'skip' };

/**
 * One cover sheet: its report's own total of political expenditures, placed by the period's end.
 * A superseded report (information-only) is dropped; a sheet whose period end, report or total
 * cannot be read, or that states no total (`blank`), is marked unreadable, so the filer's second
 * source is withheld for the window rather than summed without that report.
 */
export function parseTxCoverTotal(
  row: Readonly<Record<string, string>>,
  window: StateWindow,
  wanted: ReadonlySet<string>,
  today: string,
): TxCoverOutcome {
  const filerIdText = field(row, 'filerIdent');
  if (filerIdText === undefined) {
    return { kind: 'drop', reason: 'cover_row_invalid' };
  }
  const filerId = filerIdText.trim();
  if (!wanted.has(filerId)) {
    return { kind: 'skip' };
  }
  const read = readColumns(row, TX_COVER_COLUMNS);
  if (read === null) {
    return { kind: 'drop', reason: 'cover_row_invalid' };
  }
  const place = placeRow(read['periodEndDt'] ?? '', read['receivedDt'] ?? '', window, today);
  if (!place.inWindow) {
    return { kind: 'skip' };
  }
  if ((read['infoOnlyFlag'] ?? '').trim() === 'Y') {
    return { kind: 'drop', reason: 'cover_info_only' };
  }
  const reportId = (read['reportInfoIdent'] ?? '').trim();
  const totalText = (read['totalExpendAmount'] ?? '').trim();
  const totalCents = totalText === '' ? null : centsOf(totalText);
  const unreadable = place.date === null || !REPORT_ID.test(reportId) || totalCents === null;
  return {
    kind: 'total',
    unreadable,
    blank: totalText === '',
    total: {
      filerId,
      reportId,
      periodTo: place.date ?? UNREADABLE_DATE,
      totalCents: totalCents ?? Number.NaN,
    },
  };
}

/**
 * Parses a TX TEC `cover.csv` row into a `StateFiledReport` (DN-230):
 * raised (`totalContribAmount`), spent (`totalExpendAmount`), closing cash
 * (`contribsMaintainedAmount`), and debts (`loanBalanceAmount`) with period start/end and report
 * date, skipping superseded `infoOnlyFlag === 'Y'` reports. TX cover sheets do not print an
 * opening cash balance (`openingCashCents: null`) and exclude loans from contributions
 * (`loansIncludedInRaised: false`, `carryForwardIncludedInRaised: false`).
 */
export function parseTxCoverFiledReport(
  row: Readonly<Record<string, string>>,
  window: StateWindow,
  wanted: ReadonlySet<string>,
  today: string,
): StateFiledReport | null {
  const filerId = (field(row, 'filerIdent') ?? '').trim();
  if (filerId === '' || !wanted.has(filerId)) return null;
  if ((field(row, 'infoOnlyFlag') ?? '').trim() === 'Y') return null;
  const periodEnd = readableDate(field(row, 'periodEndDt') ?? '', today);
  if (periodEnd === null || periodEnd < window.from || periodEnd > window.to) return null;
  const reportId = (field(row, 'reportInfoIdent') ?? '').trim();
  if (!REPORT_ID.test(reportId)) return null;
  const raisedText = (field(row, 'totalContribAmount') ?? '').trim();
  const spentText = (field(row, 'totalExpendAmount') ?? '').trim();
  const raisedCents = raisedText === '' ? null : centsOf(raisedText);
  const spentCents = spentText === '' ? null : centsOf(spentText);
  if (raisedCents === null || spentCents === null) return null;
  const periodStartRaw = readableDate(field(row, 'periodStartDt') ?? '', today);
  const periodFrom =
    periodStartRaw !== null && periodStartRaw <= periodEnd ? periodStartRaw : periodEnd;
  const filedRaw =
    readableDate(field(row, 'filedDt') ?? '', today) ??
    readableDate(field(row, 'receivedDt') ?? '', today);
  const closingText = (field(row, 'contribsMaintainedAmount') ?? '').trim();
  const closingCashCents = closingText === '' ? null : centsOf(closingText);
  const loanText = (field(row, 'loanBalanceAmount') ?? '').trim();
  const loanCents = loanText === '' ? null : centsOf(loanText);
  return {
    filerId,
    reportId,
    periodFrom,
    periodTo: periodEnd,
    reportDate: filedRaw ?? periodEnd,
    openingCashCents: null,
    raisedCents,
    spentCents,
    closingCashCents,
    debtsCents: loanCents !== null && loanCents >= 0 ? loanCents : null,
    loansIncludedInRaised: false,
    carryForwardIncludedInRaised: false,
    sourceUrl: null,
  };
}

// ---------------------------------------------------------------------------------------------
// Streaming the zip

/** Latin-1 bytes to text, chunk by chunk. */
function latin1Text(): Transform {
  const decoder = new TextDecoder('latin1');
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      callback(null, decoder.decode(chunk, { stream: true }));
    },
    flush(callback) {
      const tail = decoder.decode();
      callback(null, tail === '' ? undefined : tail);
    },
  });
}

type CsvCounts = { csvErrors: number };

type Columns = { readonly at: (column: string) => number; readonly missing: string | null };

function columnsOf(header: readonly string[], required: readonly string[]): Columns {
  const positions = new Map<string, number>();
  for (let i = 0; i < header.length; i += 1) {
    const name = header[i] ?? '';
    if (!positions.has(name)) {
      positions.set(name, i);
    }
  }
  return {
    at: (column) => positions.get(column) ?? -1,
    missing: required.find((column) => !positions.has(column)) ?? null,
  };
}

function recordOptional(record: readonly string[], index: number): string | null {
  if (index < 0) return null;
  const raw = record[index];
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * The records of one zip entry as raw string arrays. `onHeader` sees the header row first and
 * returns the required column it lacks, or null; a lacking column ends the read with that column.
 * Reading raw arrays avoids building a full keyed object for every skipped row in the archive.
 */
async function readEntryRows(
  entry: Readable,
  counts: CsvCounts,
  onHeader: (header: readonly string[]) => string | null,
  onRecord: (record: readonly string[]) => void,
): Promise<string | null> {
  const parser = parse({
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    skip_records_with_error: true,
    on_skip: () => {
      counts.csvErrors += 1;
      return undefined;
    },
  });
  const piping = pipeline(entry, latin1Text(), parser);
  piping.catch(() => undefined);
  let headerSeen = false;
  let missing: string | null = null;
  for await (const record of parser as AsyncIterable<string[]>) {
    if (!headerSeen) {
      headerSeen = true;
      missing = onHeader(record);
      if (missing !== null) {
        break;
      }
      continue;
    }
    onRecord(record);
  }
  if (missing === null) {
    await piping;
  }
  return missing;
}

/**
 * `readZipSequential` over a response body. A body that fails (an idle timeout, a reset) ends the
 * entry being read with the same error, so no reader is left waiting on an entry that never ends.
 */
export async function readTxZip(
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
      return new TxSourceRefused(TX_DATASET_ID, result.reason);
    case 'challenge':
      return new TxSourceRefused(TX_DATASET_ID, 'challenge');
    case 'error':
      return new TxFetchFailed(result.reason);
    case 'not_modified':
      return new TxFetchFailed('not_modified');
  }
}

export type TxAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
};

type TxTecAdapter = StateMoneyAdapter &
  Required<Pick<StateMoneyAdapter, 'planWindows' | 'expenditures' | 'expenditureTotals'>> & {
    report(): AdapterReport;
  };

type Pass = {
  /** Called once per entry; returns what the reader does with it. */
  readonly onEntry: (name: string, open: () => Readable) => Promise<'consume' | 'skip' | 'stop'>;
};

/** What one pass read of a window's expenditures and cover totals, kept until both are served. */
type SpendingRead = {
  readonly rows: StateExpenditureRow[];
  readonly totals: StateExpenditureTotal[];
  readonly filedReports: StateFiledReport[];
  rowsServed: boolean;
  totalsServed: boolean;
};

/** The counts of one pass's spending reading. */
type SpendingPass = {
  readonly read: SpendingRead;
  /** Cover sheets that state no total, until the pass knows which reports hold a row. */
  readonly blankTotals: StateExpenditureTotal[];
  expendEntries: number;
  coverEntries: number;
  rows: number;
  unreadableRows: number;
  unreadableTotals: number;
  missing: string | null;
};

/** What a multi-window contributions pass buffered for one window until it is yielded. */
type CachedContributions = {
  readonly named: StateContributionRow[];
  readonly individuals: StateContributionRow[];
  readonly rowsRead: number;
  readonly dropped: Record<string, number>;
  readonly duplicatesRemoved: number;
  readonly categoryCents: CategoryCents;
};

/** Per-window accumulator used while streaming one archive pass across a batch of windows. */
type WindowBatchTarget = {
  readonly window: StateWindow;
  readonly key: string;
  readonly spending: SpendingPass;
  readonly named: StateContributionRow[];
  readonly tally: CategoryCentsTally;
  readonly sums: IndividualSums;
  readonly dropped: Record<string, number>;
  rowsRead: number;
  duplicatesRemoved: number;
};

function newSpendingPass(): SpendingPass {
  return {
    read: { rows: [], totals: [], filedReports: [], rowsServed: false, totalsServed: false },
    blankTotals: [],
    expendEntries: 0,
    coverEntries: 0,
    rows: 0,
    unreadableRows: 0,
    unreadableTotals: 0,
    missing: null,
  };
}

function windowKey(window: StateWindow): string {
  return `${window.rule}|${String(window.cycle)}|${window.from}|${window.to}|${window.chamber ?? ''}|${window.filerIds.join(',')}`;
}

function addTallySnapshot(tally: CategoryCentsTally, cents: CategoryCents): void {
  if (cents.rule !== 0) tally.add({ code: null, method: 'rule' }, cents.rule);
  if (cents.model !== 0) tally.add({ code: null, method: 'model' }, cents.model);
  if (cents.none !== 0) tally.add(NO_CATEGORY, cents.none);
}

/** One fresh `tx-tec` adapter: it remembers its header checks, planned windows and counts. */
export function makeTxTecAdapter(deps: TxAdapterDeps = {}): TxTecAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const tally = new CategoryCentsTally();
  let entry: Promise<SourceEntry | null> | null = null;
  const unrecordedLogged = new Set<string>();
  let today: string | null = null;
  let edition: string | null = null;
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;
  /** The windows planned for this run, read together in one pass of the archive. */
  let plannedWindows: StateWindow[] = [];
  /** The contributions a multi-window pass read, served and released one window at a time. */
  const contribCache = new Map<string, CachedContributions>();
  /** The expenditures and cover totals a pass read, by window. */
  const spendCache = new Map<string, SpendingRead>();
  const filedReportCache = new Map<string, StateFiledReport[]>();

  const sourceEntry = (): Promise<SourceEntry | null> => {
    entry ??= loadRegister().then((all) => all.find((item) => item.id === TX_DATASET_ID) ?? null);
    return entry;
  };

  /** The recorded header check of one file: each column read is in its recorded columns. */
  const checkRecorded = async (
    ctx: RunContext,
    fileName: string,
    columns: readonly string[],
  ): Promise<void> => {
    const recorded = (await sourceEntry())?.files?.find((file) => file.name === fileName) ?? null;
    if (recorded === null) {
      if (!unrecordedLogged.has(fileName)) {
        unrecordedLogged.add(fileName);
        ctx.log.info('tx_tec.fields_unrecorded', { dataset: TX_DATASET_ID, file: fileName });
      }
      return;
    }
    const listed = new Set(recorded.columns);
    for (const column of columns) {
      if (!listed.has(column)) {
        throw new TxFieldsChanged(TX_DATASET_ID, column);
      }
    }
  };

  /** One stream of the zip through the fetcher; nothing is stored. */
  const stream = async (ctx: RunContext, pass: Pass): Promise<{ entries: number }> => {
    today = ctx.today;
    requests += 1;
    const failure: { error: Error | null } = { error: null };
    let entries = 0;
    const result = await ctx.fetcher.stream(
      { url: TX_TEC_ZIP, class: 'dataset', maxBytes: TX_ZIP_MAX_BYTES },
      async (body, meta) => {
        if (meta.status < 200 || meta.status > 299) {
          failure.error = new TxFetchFailed(`status ${String(meta.status)}`);
          return 'abort';
        }
        edition ??= headerDate(meta.lastModified);
        try {
          const read = await readTxZip(body, pass.onEntry);
          entries = read.entries;
          return read.stopped ? 'abort' : 'done';
        } catch (error) {
          failure.error = error instanceof Error ? error : new TxFetchFailed('consumer');
          return 'abort';
        }
      },
    );
    if (failure.error !== null) {
      throw failure.error;
    }
    if (result.kind !== 'streamed') {
      throw refusal(result);
    }
    if (result.status < 200 || result.status > 299) {
      throw new TxFetchFailed(`status ${String(result.status)}`);
    }
    return { entries };
  };

  /** The recorded header checks of the expenditure and cover-sheet files. */
  const checkSpendingRecorded = async (ctx: RunContext): Promise<void> => {
    await checkRecorded(ctx, TX_EXPEND_RECORDED, TX_EXPEND_COLUMNS);
    await checkRecorded(ctx, TX_COVER_ENTRY, TX_COVER_COLUMNS);
  };

  /** Builds a lookup from filerId to the batch targets that want that filer. */
  const indexTargets = (
    targets: readonly WindowBatchTarget[],
  ): Map<string, WindowBatchTarget[]> => {
    const byFiler = new Map<string, WindowBatchTarget[]>();
    for (const target of targets) {
      const seen = new Set<string>();
      for (const filerId of target.window.filerIds) {
        if (seen.has(filerId)) continue;
        seen.add(filerId);
        const list = byFiler.get(filerId);
        if (list === undefined) byFiler.set(filerId, [target]);
        else list.push(target);
      }
    }
    return byFiler;
  };

  /**
   * Reads an expenditure entry or the cover sheets into every matching window in the batch; null
   * when the entry is neither, so the pass decides what to do with it.
   */
  const readSpendingEntryBatch = async (
    name: string,
    open: () => Readable,
    targets: readonly WindowBatchTarget[],
    byFiler: ReadonlyMap<string, readonly WindowBatchTarget[]>,
    runToday: string,
    counts: CsvCounts,
  ): Promise<'consume' | 'stop' | null> => {
    if (TX_EXPEND_ENTRY.test(name)) {
      for (const target of targets) {
        target.spending.expendEntries += 1;
      }
      let idxFiler = -1;
      let idxReport = -1;
      let idxReceived = -1;
      let idxInfoOnly = -1;
      let idxSchedule = -1;
      let idxDate = -1;
      let idxAmount = -1;
      let idxCat = -1;
      let idxDescr = -1;
      let idxPayeeType = -1;
      let idxPayeeOrg = -1;
      let idxPayeeFirst = -1;
      let idxPayeeLast = -1;
      let idxPayeeZip = -1;
      let requiredIdx: number[] = [];
      const missing = await readEntryRows(
        open(),
        counts,
        (header) => {
          const cols = columnsOf(header, TX_EXPEND_COLUMNS);
          idxFiler = cols.at('filerIdent');
          idxReport = cols.at('reportInfoIdent');
          idxReceived = cols.at('receivedDt');
          idxInfoOnly = cols.at('infoOnlyFlag');
          idxSchedule = cols.at('schedFormTypeCd');
          idxDate = cols.at('expendDt');
          idxAmount = cols.at('expendAmount');
          idxCat = cols.at('expendCatCd');
          idxDescr = cols.at('expendDescr');
          idxPayeeType = cols.at('payeePersentTypeCd');
          idxPayeeOrg = cols.at('payeeNameOrganization');
          idxPayeeFirst = cols.at('payeeNameFirst');
          idxPayeeLast = cols.at('payeeNameLast');
          idxPayeeZip = cols.at('payeeStreetPostalCode');
          requiredIdx = [
            idxFiler,
            idxReport,
            idxReceived,
            idxInfoOnly,
            idxSchedule,
            idxDate,
            idxAmount,
            idxCat,
            idxDescr,
            idxPayeeType,
            idxPayeeOrg,
            idxPayeeFirst,
            idxPayeeLast,
            idxPayeeZip,
          ];
          return cols.missing;
        },
        (record) => {
          const filerRaw = record[idxFiler];
          if (filerRaw === undefined) {
            for (const target of targets) {
              target.spending.rows += 1;
              bump(dropped, 'expend_row_invalid');
            }
            return;
          }
          const filerId = filerRaw.trim();
          const filerTargets = byFiler.get(filerId);
          if (filerTargets === undefined) {
            return;
          }
          for (let i = 0; i < requiredIdx.length; i += 1) {
            if (record[requiredIdx[i] ?? -1] === undefined) {
              for (const target of filerTargets) {
                target.spending.rows += 1;
                bump(dropped, 'expend_row_invalid');
              }
              return;
            }
          }
          const own = readableDate(record[idxDate] ?? '', runToday);
          const received = own === null ? readableDate(record[idxReceived] ?? '', runToday) : null;
          const placeDate = own;
          const checkDate = own ?? received;
          const matched: WindowBatchTarget[] = [];
          for (const target of filerTargets) {
            if (
              checkDate === null ||
              (checkDate >= target.window.from && checkDate <= target.window.to)
            ) {
              matched.push(target);
            }
          }
          if (matched.length === 0) {
            return;
          }
          if ((record[idxInfoOnly] ?? '').trim() === 'Y') {
            for (const target of matched) {
              target.spending.rows += 1;
              bump(dropped, 'expend_info_only');
            }
            return;
          }
          const schedule = (record[idxSchedule] ?? '').trim();
          if (!EXPEND_SCHEDULE_SET.has(schedule)) {
            for (const target of matched) {
              target.spending.rows += 1;
              bump(dropped, 'expend_schedule_other');
            }
            return;
          }
          const purposeCode = nonEmpty(record[idxCat]);
          if (schedule === 'F1' && purposeCode?.toUpperCase() === TX_CREDIT_CARD_CATEGORY) {
            for (const target of matched) {
              target.spending.rows += 1;
              bump(dropped, 'expend_credit_card_payment');
            }
            return;
          }
          const reportId = (record[idxReport] ?? '').trim();
          const amountCents = centsOf(record[idxAmount] ?? '');
          const unreadable =
            placeDate === null || !REPORT_ID.test(reportId) || amountCents === null;
          const code = nonEmpty(record[idxPayeeType]);
          const first = nonEmpty(record[idxPayeeFirst]);
          const last = nonEmpty(record[idxPayeeLast]);
          const zip = nonEmpty(record[idxPayeeZip]);
          const personal =
            first !== null && last !== null ? `${first} ${last}` : (first ?? last ?? '');
          let payeeName: string | null;
          let payeeEntityCode: string | null;
          if (
            code !== null &&
            Object.hasOwn(TX_PAYEE_ENTITY_CLASSES, code) &&
            TX_PAYEE_ENTITY_CLASSES[code] === 'organisation'
          ) {
            if (first === null) {
              payeeName = nonEmpty(record[idxPayeeOrg]);
              payeeEntityCode = code;
            } else {
              payeeName = personal;
              payeeEntityCode = null;
            }
          } else {
            payeeName = personal === '' ? null : personal;
            payeeEntityCode = code;
          }
          const row: StateExpenditureRow = {
            filerId,
            reportId,
            date: placeDate ?? UNREADABLE_DATE,
            amountCents: amountCents ?? Number.NaN,
            purposeCode,
            purposeText: nonEmpty(record[idxDescr]),
            payeeName,
            payeeEntityCode,
            payeeZip: zip,
          };
          for (const target of matched) {
            target.spending.rows += 1;
            if (unreadable) {
              target.spending.unreadableRows += 1;
            }
            target.spending.read.rows.push(row);
          }
        },
      );
      if (missing !== null) {
        for (const target of targets) {
          target.spending.missing = missing;
        }
        return 'stop';
      }
      return 'consume';
    }
    if (name === TX_COVER_ENTRY) {
      for (const target of targets) {
        target.spending.coverEntries += 1;
      }
      let idxFiler = -1;
      let idxReport = -1;
      let idxReceived = -1;
      let idxInfoOnly = -1;
      let idxPeriodStart = -1;
      let idxPeriodEnd = -1;
      let idxFiled = -1;
      let idxTotalContrib = -1;
      let idxTotal = -1;
      let idxMaintained = -1;
      let idxLoanBalance = -1;
      let requiredIdx: number[] = [];
      const missing = await readEntryRows(
        open(),
        counts,
        (header) => {
          const cols = columnsOf(header, TX_COVER_COLUMNS);
          idxFiler = cols.at('filerIdent');
          idxReport = cols.at('reportInfoIdent');
          idxReceived = cols.at('receivedDt');
          idxInfoOnly = cols.at('infoOnlyFlag');
          idxPeriodStart = cols.at('periodStartDt');
          idxPeriodEnd = cols.at('periodEndDt');
          idxFiled = cols.at('filedDt');
          idxTotalContrib = cols.at('totalContribAmount');
          idxTotal = cols.at('totalExpendAmount');
          idxMaintained = cols.at('contribsMaintainedAmount');
          idxLoanBalance = cols.at('loanBalanceAmount');
          requiredIdx = [idxFiler, idxReport, idxReceived, idxInfoOnly, idxPeriodEnd, idxTotal];
          return cols.missing;
        },
        (record) => {
          const filerRaw = record[idxFiler];
          if (filerRaw === undefined) {
            for (let t = 0; t < targets.length; t += 1) {
              bump(dropped, 'cover_row_invalid');
            }
            return;
          }
          const filerId = filerRaw.trim();
          const filerTargets = byFiler.get(filerId);
          if (filerTargets === undefined) {
            return;
          }
          for (let i = 0; i < requiredIdx.length; i += 1) {
            if (record[requiredIdx[i] ?? -1] === undefined) {
              for (let t = 0; t < filerTargets.length; t += 1) {
                bump(dropped, 'cover_row_invalid');
              }
              return;
            }
          }
          const own = readableDate(record[idxPeriodEnd] ?? '', runToday);
          const received = own === null ? readableDate(record[idxReceived] ?? '', runToday) : null;
          const placeDate = own;
          const checkDate = own ?? received;
          const matched: WindowBatchTarget[] = [];
          for (const target of filerTargets) {
            if (
              checkDate === null ||
              (checkDate >= target.window.from && checkDate <= target.window.to)
            ) {
              matched.push(target);
            }
          }
          if (matched.length === 0) {
            return;
          }
          if ((record[idxInfoOnly] ?? '').trim() === 'Y') {
            for (let t = 0; t < matched.length; t += 1) {
              bump(dropped, 'cover_info_only');
            }
            return;
          }
          const reportId = (record[idxReport] ?? '').trim();
          const totalText = (record[idxTotal] ?? '').trim();
          const blank = totalText === '';
          const totalCents = blank ? null : centsOf(totalText);
          const unreadable = placeDate === null || !REPORT_ID.test(reportId) || totalCents === null;
          const total: StateExpenditureTotal = {
            filerId,
            reportId,
            periodTo: placeDate ?? UNREADABLE_DATE,
            totalCents: totalCents ?? Number.NaN,
          };
          const raisedText = idxTotalContrib >= 0 ? (record[idxTotalContrib] ?? '').trim() : '';
          const raisedCents = raisedText === '' ? null : centsOf(raisedText);
          let filedReport: StateFiledReport | null = null;
          if (
            placeDate !== null &&
            REPORT_ID.test(reportId) &&
            raisedCents !== null &&
            totalCents !== null
          ) {
            const pStart =
              idxPeriodStart >= 0 ? readableDate(record[idxPeriodStart] ?? '', runToday) : null;
            const periodFrom = pStart !== null && pStart <= placeDate ? pStart : placeDate;
            const filedDt =
              (idxFiled >= 0 ? readableDate(record[idxFiled] ?? '', runToday) : null) ??
              readableDate(record[idxReceived] ?? '', runToday) ??
              placeDate;
            const closingText = idxMaintained >= 0 ? (record[idxMaintained] ?? '').trim() : '';
            const closingCashCents = closingText === '' ? null : centsOf(closingText);
            const loanText = idxLoanBalance >= 0 ? (record[idxLoanBalance] ?? '').trim() : '';
            const loanCents = loanText === '' ? null : centsOf(loanText);
            filedReport = {
              filerId,
              reportId,
              periodFrom,
              periodTo: placeDate,
              reportDate: filedDt,
              openingCashCents: null,
              raisedCents,
              spentCents: totalCents,
              closingCashCents,
              debtsCents: loanCents !== null && loanCents >= 0 ? loanCents : null,
              loansIncludedInRaised: false,
              carryForwardIncludedInRaised: false,
              sourceUrl: null,
            };
          }
          for (const target of matched) {
            if (filedReport !== null) {
              target.spending.read.filedReports.push(filedReport);
            }
            if (blank) {
              target.spending.blankTotals.push(total);
            } else {
              if (unreadable) {
                target.spending.unreadableTotals += 1;
              }
              target.spending.read.totals.push(total);
            }
          }
        },
      );
      if (missing !== null) {
        for (const target of targets) {
          target.spending.missing = missing;
        }
        return 'stop';
      }
      return 'consume';
    }
    return null;
  };

  /**
   * Ends a pass's spending reading: a lacking column fails it; otherwise the window's read is kept.
   * A cover sheet that states no total withholds its filer's second source only when its report
   * holds an expenditure row read here (the commission leaves the total empty on reports, such as
   * final and unexpended-contributions reports, that mostly itemise none); otherwise it is dropped
   * and counted, since the itemised sum holds nothing of that report.
   */
  const finishSpending = (
    ctx: RunContext,
    window: StateWindow,
    pass: SpendingPass,
  ): SpendingRead => {
    if (pass.missing !== null) {
      throw new TxFieldsChanged(TX_DATASET_ID, pass.missing);
    }
    const itemised = new Set(pass.read.rows.map((row) => `${row.filerId}|${row.reportId}`));
    for (const total of pass.blankTotals) {
      if (itemised.has(`${total.filerId}|${total.reportId}`)) {
        pass.unreadableTotals += 1;
        pass.read.totals.push(total);
      } else {
        bump(dropped, 'cover_total_blank');
      }
    }
    ctx.log.info('tx_tec.expenditures', {
      dataset: TX_DATASET_ID,
      expenditure_entries: pass.expendEntries,
      cover_entries: pass.coverEntries,
      rows_read: pass.rows,
      rows_kept: pass.read.rows.length,
      rows_unreadable: pass.unreadableRows,
      totals_kept: pass.read.totals.length,
      totals_unreadable: pass.unreadableTotals,
    });
    spendCache.set(windowKey(window), pass.read);
    filedReportCache.set(windowKey(window), pass.read.filedReports);
    return pass.read;
  };

  /** Creates a batch of per-window targets, including all uncached planned windows when applicable. */
  const batchFor = (
    window: StateWindow,
    alreadyCached: (key: string) => boolean,
  ): WindowBatchTarget[] => {
    const requestedKey = windowKey(window);
    const inPlan = plannedWindows.some((item) => windowKey(item) === requestedKey);
    const windows = inPlan
      ? plannedWindows.filter((item) => !alreadyCached(windowKey(item)))
      : [window];
    const batch: WindowBatchTarget[] = [];
    for (const item of windows) {
      if (item.rule !== 'two_year_dated') {
        throw new TxTecError('window_rule_unsupported');
      }
      const windowTally = new CategoryCentsTally();
      batch.push({
        window: item,
        key: windowKey(item),
        spending: newSpendingPass(),
        named: [],
        tally: windowTally,
        sums: new IndividualSums(windowTally),
        dropped: {},
        rowsRead: 0,
        duplicatesRemoved: 0,
      });
    }
    return batch;
  };

  /**
   * The window's expenditures and cover totals: those its contributions pass read, else one pass
   * that reads only the expenditure and cover-sheet entries (batched across planned windows).
   */
  const spendingOf = async (ctx: RunContext, window: StateWindow): Promise<SpendingRead> => {
    if (window.rule !== 'two_year_dated') {
      throw new TxTecError('window_rule_unsupported');
    }
    const key = windowKey(window);
    const cached = spendCache.get(key);
    if (cached !== undefined) {
      return cached;
    }
    await checkSpendingRecorded(ctx);
    const started = performance.now();
    const targets = batchFor(window, (k) => spendCache.has(k));
    const byFiler = indexTargets(targets);
    const counts: CsvCounts = { csvErrors: 0 };
    const { entries } = await stream(ctx, {
      onEntry: async (name, open) =>
        (await readSpendingEntryBatch(name, open, targets, byFiler, ctx.today, counts)) ?? 'skip',
    });
    bump(dropped, 'csv_error', counts.csvErrors);
    ctx.log.info('tx_tec.pass', {
      dataset: TX_DATASET_ID,
      entries,
      contribution_entries: 0,
      rows_read: 0,
      windows: targets.length,
      seconds: Math.round((performance.now() - started) / 1000),
    });
    for (const target of targets) {
      finishSpending(ctx, target.window, target.spending);
    }
    const read = spendCache.get(key);
    if (read === undefined) {
      throw new TxFetchFailed('spending_missing');
    }
    return read;
  };

  /** Forgets a window's read once both its expenditures and its totals have been served. */
  const release = (window: StateWindow, read: SpendingRead): void => {
    if (read.rowsServed && read.totalsServed) {
      spendCache.delete(windowKey(window));
    }
  };

  const readFilers = async (ctx: RunContext): Promise<StateFiler[]> => {
    await checkRecorded(ctx, TX_FILERS_ENTRY, TX_FILER_COLUMNS);
    const started = performance.now();
    const rows: Record<string, string>[] = [];
    const counts: CsvCounts = { csvErrors: 0 };
    const seen: { found: boolean; missing: string | null } = { found: false, missing: null };
    const { entries } = await stream(ctx, {
      onEntry: async (name, open) => {
        if (name !== TX_FILERS_ENTRY) {
          return 'skip';
        }
        seen.found = true;
        let indices: { readonly column: (typeof TX_FILER_COLUMNS)[number]; readonly at: number }[] =
          [];
        seen.missing = await readEntryRows(
          open(),
          counts,
          (header) => {
            const cols = columnsOf(header, TX_FILER_COLUMNS);
            indices = TX_FILER_COLUMNS.map((column) => ({ column, at: cols.at(column) }));
            return cols.missing;
          },
          (record) => {
            const slim: Record<string, string> = {};
            for (const item of indices) {
              const value = record[item.at];
              if (value !== undefined) {
                slim[item.column] = value;
              }
            }
            rows.push(slim);
          },
        );
        return 'stop';
      },
    });
    if (seen.missing !== null) {
      throw new TxFieldsChanged(TX_DATASET_ID, seen.missing);
    }
    if (!seen.found) {
      throw new TxTecError('filers_entry_missing');
    }
    bump(dropped, 'csv_error', counts.csvErrors);
    const parsed = parseTxFilerRows(rows);
    for (const [reason, count] of Object.entries(parsed.dropped)) {
      bump(dropped, reason, count);
    }
    ctx.log.info('tx_tec.pass', {
      dataset: TX_DATASET_ID,
      entries,
      contribution_entries: 0,
      rows_read: rows.length,
      seconds: Math.round((performance.now() - started) / 1000),
    });
    ctx.log.info('tx_tec.filers', {
      filers: parsed.filers.length,
      variants: parsed.variants,
    });
    return parsed.filers;
  };

  /** Applies one window's cached report deltas into the adapter totals and removes it from cache. */
  const takeCachedContributions = (key: string): CachedContributions | undefined => {
    const cached = contribCache.get(key);
    if (cached === undefined) {
      return undefined;
    }
    contribCache.delete(key);
    rowsRead += cached.rowsRead;
    duplicatesRemoved += cached.duplicatesRemoved;
    for (const [reason, count] of Object.entries(cached.dropped)) {
      bump(dropped, reason, count);
    }
    addTallySnapshot(tally, cached.categoryCents);
    return cached;
  };

  const adapter: TxTecAdapter = {
    id: 'tx-tec',
    state: 'TX',

    planWindows(windows) {
      const unique = new Map<string, StateWindow>();
      for (const item of windows) {
        const key = windowKey(item);
        if (!unique.has(key)) {
          unique.set(key, item);
        }
      }
      plannedWindows = [...unique.values()];
    },

    async *filers(ctx) {
      yield* await readFilers(ctx);
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new TxTecError('window_rule_unsupported');
      }
      const key = windowKey(window);
      const cached = takeCachedContributions(key);
      if (cached !== undefined) {
        yield* cached.named;
        yield* cached.individuals;
        return;
      }
      await checkRecorded(ctx, TX_CONTRIBS_RECORDED, TX_CONTRIB_COLUMNS);
      await checkSpendingRecorded(ctx);
      const recordedColumns =
        (await sourceEntry())?.files?.find((file) => file.name === TX_CONTRIBS_RECORDED)?.columns ??
        null;
      const started = performance.now();
      const targets = batchFor(window, (k) => contribCache.has(k));
      const byFiler = indexTargets(targets);
      let minFrom = targets[0]?.window.from ?? window.from;
      let maxTo = targets[0]?.window.to ?? window.to;
      for (const target of targets) {
        if (target.window.from < minFrom) minFrom = target.window.from;
        if (target.window.to > maxTo) maxTo = target.window.to;
      }
      const counts: CsvCounts = { csvErrors: 0 };
      const pass: { consumed: number; missing: string | null } = {
        consumed: 0,
        missing: null,
      };
      const { entries } = await stream(ctx, {
        onEntry: async (name, open) => {
          if (!TX_CONTRIBS_ENTRY.test(name)) {
            return (
              (await readSpendingEntryBatch(name, open, targets, byFiler, ctx.today, counts)) ??
              'skip'
            );
          }
          pass.consumed += 1;
          let idxFiler = -1;
          let idxReport = -1;
          let idxDate = -1;
          let idxAmount = -1;
          let idxInfoOnly = -1;
          let idxType = -1;
          let idxOrg = -1;
          let idxFirst = -1;
          let idxLast = -1;
          let idxZip = -1;
          let idxEmployer = -1;
          let idxOccupation = -1;
          let requiredIdx: number[] = [];
          let readable: TxReadable = NOTHING_READABLE;
          pass.missing = await readEntryRows(
            open(),
            counts,
            (header) => {
              const cols = columnsOf(header, TX_CONTRIB_COLUMNS);
              readable = txReadable(header, recordedColumns);
              idxFiler = cols.at('filerIdent');
              idxReport = cols.at('reportInfoIdent');
              idxDate = cols.at('contributionDt');
              idxAmount = cols.at('contributionAmount');
              idxInfoOnly = cols.at('infoOnlyFlag');
              idxType = cols.at('contributorPersentTypeCd');
              idxOrg = cols.at('contributorNameOrganization');
              idxFirst = cols.at(TX_COUNT_COLUMNS.first);
              idxLast = cols.at(TX_COUNT_COLUMNS.last);
              idxZip = cols.at(TX_COUNT_COLUMNS.zip);
              idxEmployer = cols.at(TX_TEXT_COLUMNS.employer);
              idxOccupation = cols.at(TX_TEXT_COLUMNS.occupation);
              requiredIdx = [idxFiler, idxReport, idxDate, idxAmount, idxInfoOnly, idxType, idxOrg];
              return cols.missing;
            },
            (record) => {
              const filerRaw = record[idxFiler];
              if (filerRaw === undefined) {
                for (const target of targets) {
                  target.rowsRead += 1;
                  bump(target.dropped, 'row_invalid');
                }
                return;
              }
              const filerId = filerRaw.trim();
              const filerTargets = byFiler.get(filerId);
              if (filerTargets === undefined) {
                return;
              }
              for (let i = 0; i < requiredIdx.length; i += 1) {
                if (record[requiredIdx[i] ?? -1] === undefined) {
                  for (const target of filerTargets) {
                    target.rowsRead += 1;
                    bump(target.dropped, 'row_invalid');
                  }
                  return;
                }
              }
              let date: string | null;
              try {
                date = parseSourceDate(record[idxDate] ?? '');
              } catch (error) {
                if (error instanceof TxRowInvalid) {
                  for (const target of filerTargets) {
                    target.rowsRead += 1;
                    bump(target.dropped, 'row_invalid');
                  }
                  return;
                }
                throw error;
              }
              if (date === null) {
                for (const target of filerTargets) {
                  target.rowsRead += 1;
                  bump(target.dropped, 'row_invalid');
                }
                return;
              }
              if (date < minFrom || date > maxTo) {
                return;
              }
              let firstMatch: WindowBatchTarget | null = null;
              let extraMatches: WindowBatchTarget[] | null = null;
              for (const target of filerTargets) {
                if (date >= target.window.from && date <= target.window.to) {
                  if (firstMatch === null) {
                    firstMatch = target;
                  } else {
                    extraMatches ??= [firstMatch];
                    extraMatches.push(target);
                  }
                }
              }
              if (firstMatch === null) {
                return;
              }
              const matched = extraMatches ?? [firstMatch];
              if ((record[idxInfoOnly] ?? '').trim() === 'Y') {
                for (const target of matched) {
                  target.rowsRead += 1;
                  target.duplicatesRemoved += 1;
                  bump(target.dropped, 'info_only');
                }
                return;
              }
              const reportId = (record[idxReport] ?? '').trim();
              const amountCents = centsOf(record[idxAmount] ?? '');
              if (!REPORT_ID.test(reportId) || amountCents === null) {
                for (const target of matched) {
                  target.rowsRead += 1;
                  bump(target.dropped, 'row_invalid');
                }
                return;
              }
              const contributorClass = (record[idxType] ?? '').trim();
              const category = Object.hasOwn(CLASSES, contributorClass)
                ? CLASSES[contributorClass]
                : undefined;
              if (category === 'individual') {
                let contributor: ContributorHash | null = null;
                if (readable.count) {
                  const first = recordOptional(record, idxFirst);
                  const last = recordOptional(record, idxLast);
                  const fullName =
                    first !== null && last !== null ? `${first} ${last}` : (first ?? last ?? '');
                  contributor =
                    fullName === ''
                      ? null
                      : classifier.hash(fullName, recordOptional(record, idxZip));
                }
                const employer = readable.employer ? recordOptional(record, idxEmployer) : null;
                const occupation = readable.occupation
                  ? recordOptional(record, idxOccupation)
                  : null;
                for (const target of matched) {
                  const result = classifier.classify(
                    { kind: 'individual', employer, occupation },
                    contributor,
                    amountCents,
                  );
                  target.rowsRead += 1;
                  target.sums.add({
                    filerId,
                    contributorClass,
                    reportId,
                    date,
                    amountCents,
                    category: result,
                    classified: true,
                    contributor,
                    counted: readable.count,
                  });
                }
                return;
              }
              let organisationName: string | null = null;
              if (category === 'organisation') {
                organisationName = safeOrganisationName(record[idxOrg] ?? '');
              }
              for (const target of matched) {
                target.rowsRead += 1;
                if (organisationName === null && category === 'organisation') {
                  bump(target.dropped, 'entity_unnamed');
                }
                target.named.push({
                  filerId,
                  reportId,
                  date,
                  amountCents,
                  contributorClass,
                  organisationName,
                  industryKey: organisationProposal(classifier, organisationName, amountCents),
                  contributorsCapped: null,
                });
              }
            },
          );
          return pass.missing === null ? 'consume' : 'stop';
        },
      });
      if (pass.missing !== null) {
        throw new TxFieldsChanged(TX_DATASET_ID, pass.missing);
      }
      let totalPassRows = 0;
      for (const target of targets) {
        finishSpending(ctx, target.window, target.spending);
        totalPassRows += target.rowsRead;
        contribCache.set(target.key, {
          named: target.named,
          individuals: target.sums.rows(),
          rowsRead: target.rowsRead,
          dropped: target.dropped,
          duplicatesRemoved: target.duplicatesRemoved,
          categoryCents: target.tally.snapshot(),
        });
      }
      bump(dropped, 'csv_error', counts.csvErrors);
      ctx.log.info('tx_tec.pass', {
        dataset: TX_DATASET_ID,
        entries,
        contribution_entries: pass.consumed,
        rows_read: totalPassRows,
        windows: targets.length,
        seconds: Math.round((performance.now() - started) / 1000),
      });
      const listed = ((await sourceEntry())?.notes ?? '').match(/contribs_\d+\.csv/gu) ?? [];
      const listedCount = new Set(listed).size;
      if (listedCount > 0 && listedCount !== pass.consumed) {
        ctx.log.info('tx_tec.entries_differ', {
          dataset: TX_DATASET_ID,
          recorded: listedCount,
          streamed: pass.consumed,
        });
      }
      const served = takeCachedContributions(key);
      if (served !== undefined) {
        yield* served.named;
        yield* served.individuals;
      }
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

    async *filedReports(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new TxTecError('window_rule_unsupported');
      }
      const key = windowKey(window);
      const cached = filedReportCache.get(key);
      if (cached !== undefined) {
        filedReportCache.delete(key);
        yield* cached;
        return;
      }
      const read = await spendingOf(ctx, window);
      filedReportCache.delete(key);
      yield* read.filedReports;
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        datasets[TX_DATASET_ID] = {
          edition: edition ?? today,
          downloaded_on: today,
          source_url: TX_TEC_ZIP,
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

export const txTecEntry: StateAdapterEntry = {
  id: 'tx-tec',
  state: 'TX',
  profile: txTecProfile,
  create: (classifier) => makeTxTecAdapter({ classifier }),
};
