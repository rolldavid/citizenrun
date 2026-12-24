// Louisiana Board of Ethics campaign finance (PIPE-money-state-la): the `la-ethics` state funding
// adapter. It streams the four-year `Contributions_<range>.csv` files without storing them, keeps
// only candidates' reports, gives a filer an office and district only from the covered-office
// people whose names agree with it and only when they all hold one seat (D-592): a legislative seat,
// or a statewide office with no district. It counts exact repeated rows once (PC12B-33), and links
// each row to its filed report. An individual's name is
// held only inside the repeat key's hash and, with the ZIP code, inside the contributor
// classifier's keyed hash, both made while the row is read (12b invariant 6; D-946); no address,
// city, description or employer column is ever read (INV-75, INV-86). It reads the Board's
// expenditure files of the same four-year ranges (PIPE-money-state step 4b) for the name-matched
// filers only, counting exact repeats across reports once as for contributions: the description goes
// to the run's purpose lookup only, and since the file types no payee every payee counts as an
// individual, its name and ZIP code used only for the in-memory count (A1b). The file states no
// report totals, so there is no second source (`totals_as_filed`).
import { createHash } from 'node:crypto';
import { Transform, pipeline } from 'node:stream';
import type { Readable, TransformCallback } from 'node:stream';
import { parse } from 'csv-parse';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import { loadNicknamePairs, loadStatePersons } from '../../money/state/inputs.ts';
import type { StatePerson } from '../../money/state/inputs.ts';
import { filerNameVariants, givenNameRule } from '../../money/state/join.ts';
import { dropRepeatsAcrossReports } from '../../money/state/rows.ts';
import { STATE_MONEY_FIRST_YEAR } from '../../money/state/scope.ts';
import { nameTokens } from '../../money/inputs.ts';
import type { CategoryResult, ContributorHash } from '../../money/categories/classify.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
  countColumnReadable,
  organisationProposal,
  safeOrganisationName,
  unclassifiedStateClassifier,
} from '../../money/state/rows-individuals.ts';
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
} from '../../money/state/types.ts';

export const LA_FILE_BASE =
  'https://www.ethics.la.gov/Pub/CampFinan/DataDownload/ContributionReports/';
export const LA_DATASET_ID = 'la-ethics-cf';
export const SOURCE_IDS = ['la-ethics-cf', 'la-ethics-expenditures'] as const;
/** The Board's expenditure files: `Expenditures_<a>_to_<a+3>.csv`, the ranges of the contribution files. */
export const LA_EXPENDITURE_BASE =
  'https://www.ethics.la.gov/Pub/CampFinan/DataDownload/ExpenditureReports/';
export const LA_EXPENDITURE_DATASET_ID = 'la-ethics-expenditures';
/** Contributions_2020_to_2023.csv, as measured. */
export const LA_FILE_RANGE_ANCHOR = 2020;
export const LA_FILE_RANGE_YEARS = 4;
/** The report codes of candidates' filers. */
export const LA_CANDIDATE_REPORT_CODES: readonly string[] = ['F102', 'F103'];
/** Both chambers are elected together every four years. */
export const LA_ELECTIONS = { anchor: 2023, every: 4 } as const;
export const LA_OFFICE_TEXT = { house: 'state-house', senate: 'state-senate' } as const;
/**
 * The statewide office types elected with the governor every four years (the `la_gubernatorial`
 * schedules of data/templates/la.yaml), whose four-year windows are their campaigns. A statewide
 * filer's office text is its office type. The Public Service Commission and the Supreme Court are
 * elected on the congressional schedule, so a four-year window ending in a gubernatorial year is not
 * their campaign: a filer placed only by such an office is not listed.
 */
export const LA_STATEWIDE_OFFICE_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'attorney-general',
  'state-treasurer',
  'insurance-commissioner',
  'state-education-board',
];
/** The statewide term the profile gives its statewide windows. */
export const LA_STATEWIDE_TERM_YEARS = 4;
/** Every column the adapter reads; no other column of a row is ever read. */
export const LA_COLUMNS = [
  'ReportCode',
  'FilerNumber',
  'FilerLastName',
  'FilerFirstName',
  'ReportNumber',
  'ContributorTypeCode',
  'ContributorName',
  'ContributionDate',
  'ContributionAmt',
] as const;
export const LA_FILE_MAX_BYTES = 500_000_000;
/**
 * An individual's ZIP code, hashed with `ContributorName` to count contributors and dropped. The
 * file has no employer or occupation column, so the classifier gets no text for an individual.
 */
export const LA_COUNT_COLUMNS = { zip: 'ContributorZip' } as const;
/**
 * Every column of an expenditure file the adapter reads; no other column (the recipient's address,
 * city and state, the beneficiary) is ever read. `ExpenditureDescription` goes to the run's purpose
 * lookup only; `RecipientName` to the repeat key's hash and the run's in-memory count only.
 */
export const LA_EXPENDITURE_COLUMNS = [
  'ReportCode',
  'FilerNumber',
  'ReportNumber',
  'RecipientName',
  'ExpenditureDescription',
  'ExpenditureDate',
  'ExpenditureAmt',
] as const;
/** A recipient's ZIP code, read where the header and the register hold it, for the count only. */
export const LA_EXPENDITURE_COUNT_COLUMNS = { zip: 'RecipientZip' } as const;

const REPORT_PAGE = 'https://www.ethics.la.gov/CampaignFinanceSearch/ShowEForm.aspx?ReportID=';
const FILER_NUMBER = /^[0-9]{1,12}$/u;
const REPORT_NUMBER = /^(?:LA-)?([0-9]{1,12})$/u;
const US_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: .*)?$/u;
const ISO_PREFIX = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/u;
/** The classes whose rows are only ever totals, never named. */
const UNNAMED_CLASSES: ReadonlySet<string> = new Set([
  'IND',
  'CAN',
  'CHR',
  'TRE',
  'PRE',
  'DTR',
  'BEN',
  'OFF',
  'ANO',
]);

// ---------------------------------------------------------------------------------------------
// Errors

/** A column the adapter reads is missing from the file's header or from the recorded fields. */
export class LaFieldsChanged extends Error {
  override readonly name = 'LaFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

/** The host refused the request (a robots disallow or a challenge); nothing is retried (D-087). */
export class LaSourceRefused extends Error {
  override readonly name = 'LaSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** A past range file answered 404. */
export class LaFileMissing extends Error {
  override readonly name = 'LaFileMissing';
  readonly fileName: string;

  constructor(fileName: string) {
    super(`file_missing: ${fileName}`);
    this.fileName = fileName;
  }
}

/** The state's stage 2 output is missing, so no filer can be given a seat. */
export class LaRosterMissing extends Error {
  override readonly name = 'LaRosterMissing';

  constructor() {
    super('roster_missing: s02-known');
  }
}

/** A request that failed for any other reason (a network error, a size cap, a status). */
export class LaFetchFailed extends Error {
  override readonly name = 'LaFetchFailed';
  readonly fileName: string;
  readonly reason: string;

  constructor(fileName: string, reason: string) {
    super(`fetch_failed: ${fileName} ${reason}`);
    this.fileName = fileName;
    this.reason = reason;
  }
}

/** A window whose rule this adapter does not read. */
export class LaWindowRuleUnsupported extends Error {
  override readonly name = 'LaWindowRuleUnsupported';
  readonly reason = 'window_rule_unsupported';

  constructor(rule: string) {
    super(`window_rule_unsupported: ${rule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function yearOf(date: string): number {
  return Number.parseInt(date.slice(0, 4), 10);
}

/** `Contributions_<a>_to_<a+3>.csv`, `a` the first year of the four-year range holding `year`. */
export function laFileName(year: number): string {
  const start =
    LA_FILE_RANGE_ANCHOR +
    LA_FILE_RANGE_YEARS * Math.floor((year - LA_FILE_RANGE_ANCHOR) / LA_FILE_RANGE_YEARS);
  return `Contributions_${String(start)}_to_${String(start + LA_FILE_RANGE_YEARS - 1)}.csv`;
}

/**
 * The range files a filer list reads, oldest first: every range from the one holding the state
 * money floor (D-1024) to the one holding `today`. The Board's ranges begin in
 * LA_FILE_RANGE_ANCHOR, so no range before it is asked for.
 */
export function laFilerFileNames(today: string): string[] {
  const current = yearOf(today);
  const names: string[] = [];
  for (
    let year = Math.max(STATE_MONEY_FIRST_YEAR, LA_FILE_RANGE_ANCHOR);
    year <= current;
    year += 1
  ) {
    const name = laFileName(year);
    if (!names.includes(name)) {
      names.push(name);
    }
  }
  return names;
}

/** `Expenditures_<a>_to_<a+3>.csv`, the expenditure file of the range holding `year`. */
export function laExpenditureFileName(year: number): string {
  return laFileName(year).replace(/^Contributions_/u, 'Expenditures_');
}

/** The first year of a range file's name. */
function rangeStartOf(name: string): number {
  return Number.parseInt(/^(?:Contributions|Expenditures)_(\d{4})_/u.exec(name)?.[1] ?? '0', 10);
}

/** The board's page of one filed report; null for a report number of any other form. */
export function laReportUrl(reportNumber: string): string | null {
  const match = REPORT_NUMBER.exec(reportNumber);
  return match === null ? null : `${REPORT_PAGE}${match[1] ?? ''}`;
}

/** Trimmed, one leading `$` removed, and every comma between two digits removed. */
export function cleanAmount(text: string): string {
  const trimmed = text.trim();
  const unsigned = trimmed.startsWith('$') ? trimmed.slice(1) : trimmed;
  return unsigned.replace(/(?<=\d),(?=\d)/gu, '');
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

/** MM/DD/YYYY or M/D/YYYY (a time after a space ignored), or a YYYY-MM-DD prefix; else null. */
export function parseSourceDate(text: string): string | null {
  const value = text.trim();
  const us = US_DATE.exec(value);
  if (us !== null) {
    return calendarDate(Number(us[3]), Number(us[1]), Number(us[2]));
  }
  const iso = ISO_PREFIX.exec(value);
  if (iso !== null) {
    return calendarDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  return null;
}

/** SHA-256 hex over the four values joined by U+0000; the name never leaves this call. */
export function laRepeatKey(
  filerId: string,
  contributorName: string,
  date: string,
  amountCents: number,
): string {
  return createHash('sha256')
    .update([filerId, contributorName, date, String(amountCents)].join('\u0000'))
    .digest('hex');
}

/**
 * The election that ends a filer's latest campaign: the greatest regular election year `Y`, at most
 * this year and no earlier than STATE_MONEY_FIRST_YEAR (D-1024), such that the filer has a row
 * dated in `Y - 3` to `Y`; null when there is none.
 */
export function laElectionYear(rowYears: ReadonlySet<number>, today: string): number | null {
  const current = yearOf(today);
  const offset =
    (((current - LA_ELECTIONS.anchor) % LA_ELECTIONS.every) + LA_ELECTIONS.every) %
    LA_ELECTIONS.every;
  for (let year = current - offset; year >= STATE_MONEY_FIRST_YEAR; year -= LA_ELECTIONS.every) {
    for (let at = year - LA_ELECTIONS.every + 1; at <= year; at += 1) {
      if (rowYears.has(at)) {
        return year;
      }
    }
  }
  return null;
}

export type LaSeat = { readonly chamber: Chamber; readonly district: number };

const CHAMBER_ORDER: Readonly<Record<Chamber, number>> = { house: 0, senate: 1 };

/** A filer's name as the join reads it: its variants and their whole tokens. */
function filerNameOf(filer: { last: string; first: string }): {
  variants: ReturnType<typeof filerNameVariants>;
  tokens: ReadonlySet<string>;
} {
  const variants = filerNameVariants(`${filer.last}, ${filer.first}`, 'last_first');
  return { variants, tokens: new Set(variants.flatMap((variant) => variant.tokens)) };
}

/**
 * Every token of the person's family name is a whole token of the filer's name, and the given name
 * agrees exactly or by a listed nickname.
 */
function nameAgrees(
  person: StatePerson,
  name: ReturnType<typeof filerNameOf>,
  pairs: ReadonlySet<string>,
): boolean {
  const family = nameTokens(person.lastName ?? '');
  return (
    family.length > 0 &&
    family.every((token) => name.tokens.has(token)) &&
    givenNameRule(person.firstName, name.variants, pairs) !== 'none'
  );
}

/**
 * The distinct seats of the covered-office people whose names agree with a filer: every token of
 * the person's family name is a whole token of the filer's name, and the given name agrees exactly
 * or by a listed nickname. A family name alone never agrees; a person with no district places no
 * filer. In (chamber, district) order.
 */
export function seatsAgreeingWith(
  filer: { last: string; first: string },
  roster: readonly StatePerson[],
  pairs: ReadonlySet<string>,
): LaSeat[] {
  const name = filerNameOf(filer);
  const seats = new Map<string, LaSeat>();
  for (const person of roster) {
    if (person.district === null || person.chamber === null) {
      continue;
    }
    if (!nameAgrees(person, name, pairs)) {
      continue;
    }
    seats.set(`${person.chamber}|${String(person.district)}`, {
      chamber: person.chamber,
      district: person.district,
    });
  }
  return [...seats.values()].sort(
    (a, b) => CHAMBER_ORDER[a.chamber] - CHAMBER_ORDER[b.chamber] || a.district - b.district,
  );
}

/**
 * The distinct office types of the statewide people (no chamber) whose names agree with a filer, by
 * the same name rule as seatsAgreeingWith; a statewide office has no district. In byte order.
 */
export function statewideOfficesAgreeingWith(
  filer: { last: string; first: string },
  roster: readonly StatePerson[],
  pairs: ReadonlySet<string>,
): string[] {
  const name = filerNameOf(filer);
  const offices = new Set<string>();
  for (const person of roster) {
    if (person.chamber !== null || person.officeTypeId === undefined) {
      continue;
    }
    if (nameAgrees(person, name, pairs)) {
      offices.add(person.officeTypeId);
    }
  }
  return [...offices].sort(byteOrder);
}

// ---------------------------------------------------------------------------------------------
// The profile

const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  IND: 'individual',
  CAN: 'self',
  CHR: 'individual',
  TRE: 'individual',
  PRE: 'individual',
  DTR: 'individual',
  BEN: 'individual',
  OFF: 'individual',
  ANO: 'individual',
  LEG: 'organisation',
  BUS: 'organisation',
  PAC: 'organisation',
  ORG: 'organisation',
  OTH: 'organisation',
  COM: 'organisation',
  PCM: 'organisation',
  FIN: 'organisation',
  'R/E': 'organisation',
  SCM: 'organisation',
};

const CHAMBERS: Readonly<Record<string, Chamber>> = {
  [LA_OFFICE_TEXT.house]: 'house',
  [LA_OFFICE_TEXT.senate]: 'senate',
};

export const laEthicsProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['name_office_district_unique'],
  chamberOf(officeText) {
    return officeText === null ? null : (CHAMBERS[officeText] ?? null);
  },
  termYears: { house: 4, senate: 4 },
  statewideOfficeOf(officeText) {
    return officeText !== null && LA_STATEWIDE_OFFICE_TYPES.includes(officeText)
      ? officeText
      : null;
  },
  statewideTermYears: LA_STATEWIDE_TERM_YEARS,
  duplicateRule: 'exact_repeat_other_report',
  reportUrl(reportId) {
    return laReportUrl(reportId);
  },
  nameFormat: 'last_first',
  stateNameTokens: ['LOUISIANA', 'LA'],
  datasets: [LA_DATASET_ID, LA_EXPENDITURE_DATASET_ID],
  // The expenditure file carries no expenditure code and no payee entity code: every row's purpose
  // comes from its description through the reviewed map, and every payee counts as an individual,
  // so neither purposeClasses nor payeeEntityClasses is set.
};

// ---------------------------------------------------------------------------------------------
// Reading a file

/** UTF-8 with the byte-order mark removed and invalid bytes replaced. */
class Utf8Decode extends Transform {
  private readonly decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: false });

  constructor() {
    super({ readableObjectMode: false });
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    done(null, this.decoder.decode(chunk, { stream: true }));
  }

  override _flush(done: TransformCallback): void {
    done(null, this.decoder.decode());
  }
}

type CsvRecord = Record<string, string | undefined>;

/** Streams a CSV body into records; `onHeader` sees the header before the first record. */
async function readCsv(
  body: Readable,
  onHeader: (header: readonly string[]) => void,
  onRecord: (record: CsvRecord) => void,
  onSkip: () => void,
): Promise<void> {
  const seen: { header: string[] | null } = { header: null };
  let checked = false;
  const parser = parse({
    columns: (names: string[]) => {
      seen.header = names;
      return names;
    },
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    skip_records_with_error: true,
    on_skip: () => {
      onSkip();
      return undefined;
    },
  });
  const records = pipeline(body, new Utf8Decode(), parser, () => undefined);
  for await (const record of records as AsyncIterable<CsvRecord>) {
    if (!checked) {
      checked = true;
      onHeader(seen.header ?? []);
    }
    onRecord(record);
  }
  if (!checked && seen.header !== null) {
    onHeader(seen.header);
  }
}

// ---------------------------------------------------------------------------------------------
// The adapter

type KeptRow = StateContributionRow & {
  readonly repeatKey: string;
  /** An individual's row: the classifier's answer, decided while reading the row. */
  readonly category: CategoryResult;
  /** An individual's or the candidate's own row: the keyed hash of name and ZIP code. */
  readonly contributor: ContributorHash | null;
  readonly counted: boolean;
};

/** An expenditure row of a listed filer; `repeatKey` is null for a row with no readable date or amount. */
type KeptExpenditure = StateExpenditureRow & { readonly repeatKey: string | null };

type FilerState = {
  readonly last: string;
  readonly first: string;
  /** Null when the filer is not listed (no covered office agrees with it). */
  readonly listed: { officeText: string | null; district: string | null } | null;
  readonly years: Set<number>;
};

export type LaAdapterDeps = {
  readonly loadRoster?: (
    ctx: RunContext,
    state: string,
  ) => Promise<{ persons: StatePerson[]; missing: readonly string[] }>;
  readonly loadPairs?: (ctx: RunContext) => Promise<{ pairs: ReadonlySet<string>; found: boolean }>;
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
};

const LA_STATE = 'LA';

function trimmed(record: CsvRecord, column: string): string {
  return (record[column] ?? '').trim();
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

/** The UTC date of an HTTP date header; null when absent or unreadable. */
function headerDate(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

/** One fresh `la-ethics` adapter; its rows and repeat keys are dropped with the instance. */
export function makeLaEthicsAdapter(
  deps: LaAdapterDeps = {},
): StateMoneyAdapter & { report(): AdapterReport } {
  // The statewide people too: the adapter lists statewide campaigns (A1).
  const loadRoster =
    deps.loadRoster ??
    ((ctx: RunContext, state: string) => loadStatePersons(ctx, state, { statewide: true }));
  const loadPairs = deps.loadPairs ?? loadNicknamePairs;
  const sources = deps.sources ?? loadSources;
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const tally = new CategoryCentsTally();
  let counting = false;

  let roster: { persons: readonly StatePerson[]; pairs: ReadonlySet<string> } | null = null;
  const recorded = new Map<string, readonly string[] | null>();
  const filerStates = new Map<string, FilerState>();
  const kept: KeptRow[] = [];
  const filesTried = new Set<string>();
  type Newest = { name: string; start: number; lastModified: string | null };
  let newest: Newest | null = null;
  // The expenditure files, each read once per run however many windows ask for it.
  const expenditureFilesTried = new Set<string>();
  const keptExpenditures: KeptExpenditure[] = [];
  let newestExpenditures: Newest | null = null;
  let countingPayees = false;
  let today: string | null = null;
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;

  const bump = (reason: string, by = 1): void => {
    dropped[reason] = (dropped[reason] ?? 0) + by;
  };

  const ensureRoster = async (ctx: RunContext) => {
    if (roster !== null) {
      return roster;
    }
    const loaded = await loadRoster(ctx, LA_STATE);
    if (loaded.missing.includes('s02-known')) {
      throw new LaRosterMissing();
    }
    const { pairs } = await loadPairs(ctx);
    roster = { persons: loaded.persons, pairs };
    return roster;
  };

  const recordedFields = async (
    ctx: RunContext,
    datasetId: string,
  ): Promise<readonly string[] | null> => {
    const known = recorded.get(datasetId);
    if (known !== undefined) {
      return known;
    }
    const entry = (await sources()).find((source) => source.id === datasetId);
    const fields = entry?.fields ?? null;
    recorded.set(datasetId, fields);
    if (fields === null) {
      ctx.log.info('la_ethics.fields_unrecorded', { dataset: datasetId });
    }
    return fields;
  };

  const checkHeader = (header: readonly string[], fields: readonly string[] | null): void => {
    const present = new Set(header);
    const listed = fields === null ? null : new Set(fields);
    for (const column of LA_COLUMNS) {
      if (!present.has(column) || (listed !== null && !listed.has(column))) {
        throw new LaFieldsChanged(LA_DATASET_ID, column);
      }
    }
    counting = countColumnReadable(LA_COUNT_COLUMNS.zip, present, fields);
  };

  const checkExpenditureHeader = (
    header: readonly string[],
    fields: readonly string[] | null,
  ): void => {
    const present = new Set(header);
    const listed = fields === null ? null : new Set(fields);
    for (const column of LA_EXPENDITURE_COLUMNS) {
      if (!present.has(column) || (listed !== null && !listed.has(column))) {
        throw new LaFieldsChanged(LA_EXPENDITURE_DATASET_ID, column);
      }
    }
    countingPayees = countColumnReadable(LA_EXPENDITURE_COUNT_COLUMNS.zip, present, fields);
  };

  const filerOf = (
    filerId: string,
    record: CsvRecord,
    known: { persons: readonly StatePerson[]; pairs: ReadonlySet<string> },
  ): FilerState => {
    const found = filerStates.get(filerId);
    if (found !== undefined) {
      return found;
    }
    const last = trimmed(record, 'FilerLastName');
    const first = trimmed(record, 'FilerFirstName');
    const seats = seatsAgreeingWith({ last, first }, known.persons, known.pairs);
    const offices = statewideOfficesAgreeingWith({ last, first }, known.persons, known.pairs);
    let listed: FilerState['listed'] = null;
    const [seat] = seats;
    const [office] = offices;
    if (seats.length + offices.length > 1) {
      listed = { officeText: null, district: null };
      bump('filer_seat_ambiguous');
    } else if (seat !== undefined) {
      listed = { officeText: LA_OFFICE_TEXT[seat.chamber], district: String(seat.district) };
    } else if (office !== undefined && LA_STATEWIDE_OFFICE_TYPES.includes(office)) {
      listed = { officeText: office, district: null };
    } else if (office !== undefined) {
      bump('filer_statewide_off_cycle');
    } else {
      bump('filer_no_covered_office');
    }
    const state: FilerState = { last, first, listed, years: new Set() };
    filerStates.set(filerId, state);
    return state;
  };

  const readRecord = (
    record: CsvRecord,
    known: { persons: readonly StatePerson[]; pairs: ReadonlySet<string> },
  ): void => {
    rowsRead += 1;
    const code = trimmed(record, 'ReportCode');
    if (!LA_CANDIDATE_REPORT_CODES.includes(code)) {
      bump(`report_code:${code}`);
      return;
    }
    const filerId = trimmed(record, 'FilerNumber');
    if (!FILER_NUMBER.test(filerId)) {
      bump('row_invalid');
      return;
    }
    const filer = filerOf(filerId, record, known);
    if (filer.listed === null) {
      return;
    }
    const date = parseSourceDate(record['ContributionDate'] ?? '');
    const amountCents = centsOf(record['ContributionAmt'] ?? '');
    const reportId = trimmed(record, 'ReportNumber');
    if (date === null || amountCents === null || reportId === '') {
      bump('row_invalid');
      return;
    }
    const contributorClass = trimmed(record, 'ContributorTypeCode');
    const contributorName = trimmed(record, 'ContributorName');
    const named =
      Object.hasOwn(CLASSES, contributorClass) && !UNNAMED_CLASSES.has(contributorClass);
    const repeatKey = laRepeatKey(filerId, contributorName, date, amountCents);
    if (UNNAMED_CLASSES.has(contributorClass)) {
      // The name and ZIP code are hashed and the row classified here; neither is kept.
      const zip = trimmed(record, LA_COUNT_COLUMNS.zip);
      const countable = counting && contributorClass !== 'ANO';
      const contributor =
        countable && contributorName !== ''
          ? classifier.hash(contributorName, zip === '' ? null : zip)
          : null;
      kept.push({
        filerId,
        reportId,
        date,
        amountCents,
        contributorClass,
        organisationName: null,
        industryKey: null,
        contributorsCapped: null,
        repeatKey,
        category:
          CLASSES[contributorClass] === 'individual'
            ? classifier.classify(
                { kind: 'individual', employer: null, occupation: null },
                contributor,
                amountCents,
              )
            : NO_CATEGORY,
        contributor,
        counted: countable,
      });
      filer.years.add(yearOf(date));
      return;
    }
    const organisationName = named ? safeOrganisationName(contributorName) : null;
    kept.push({
      filerId,
      reportId,
      date,
      amountCents,
      contributorClass,
      organisationName,
      industryKey: organisationProposal(classifier, organisationName, amountCents),
      contributorsCapped: null,
      repeatKey,
      category: NO_CATEGORY,
      contributor: null,
      counted: false,
    });
    filer.years.add(yearOf(date));
  };

  /**
   * One expenditure row of a candidate's report. A filer the contribution files did not place is
   * not kept (rows of the name-matched filers only). The description, the recipient's name and ZIP
   * code are held for the run's purpose lookup and in-memory count only; the name also enters the
   * repeat key's hash. A row with no readable date or amount, or no report number, is kept with an
   * empty date and no amount, so the run counts it and builds no figure from it.
   */
  const readExpenditureRecord = (record: CsvRecord): void => {
    rowsRead += 1;
    const code = trimmed(record, 'ReportCode');
    if (!LA_CANDIDATE_REPORT_CODES.includes(code)) {
      bump(`expenditure_report_code:${code}`);
      return;
    }
    const filerId = trimmed(record, 'FilerNumber');
    if (!FILER_NUMBER.test(filerId)) {
      bump('expenditure_row_invalid');
      return;
    }
    if ((filerStates.get(filerId)?.listed ?? null) === null) {
      bump('expenditure_filer_not_listed');
      return;
    }
    const reportId = trimmed(record, 'ReportNumber');
    const purposeText = trimmed(record, 'ExpenditureDescription');
    const payeeName = trimmed(record, 'RecipientName');
    const payeeZip = countingPayees ? trimmed(record, LA_EXPENDITURE_COUNT_COLUMNS.zip) : '';
    const row = {
      filerId,
      reportId,
      purposeCode: null,
      purposeText: purposeText === '' ? null : purposeText,
      payeeName: payeeName === '' ? null : payeeName,
      payeeEntityCode: null,
      payeeZip: payeeZip === '' ? null : payeeZip,
    };
    const date = parseSourceDate(record['ExpenditureDate'] ?? '');
    const amountCents = centsOf(record['ExpenditureAmt'] ?? '');
    if (date === null || amountCents === null || reportId === '') {
      bump('expenditure_row_invalid');
      keptExpenditures.push({ ...row, date: '', amountCents: 0, repeatKey: null });
      return;
    }
    keptExpenditures.push({
      ...row,
      date,
      amountCents,
      repeatKey: laRepeatKey(filerId, payeeName, date, amountCents),
    });
  };

  /**
   * One stream of one range file through the fetcher. A refused or failed request throws; a range
   * file that answers 404 in the first year of its range is absent (`'absent'`), any other 404 is
   * LaFileMissing.
   */
  const streamRange = async (
    ctx: RunContext,
    range: { readonly base: string; readonly name: string; readonly datasetId: string },
    onHeader: (header: readonly string[]) => void,
    onRecord: (record: CsvRecord) => void,
  ): Promise<{ lastModified: string | null } | 'absent'> => {
    requests += 1;
    const got: { lastModified: string | null } = { lastModified: null };
    const result: StreamResult = await ctx.fetcher.stream(
      { url: range.base + range.name, class: 'dataset', maxBytes: LA_FILE_MAX_BYTES },
      async (body, meta) => {
        if (meta.status < 200 || meta.status > 299) {
          body.destroy();
          return 'abort';
        }
        got.lastModified = meta.lastModified;
        await readCsv(body, onHeader, onRecord, () => {
          bump('csv_error');
        });
        return 'done';
      },
    );
    const status =
      result.kind === 'streamed' || result.kind === 'error' || result.kind === 'challenge'
        ? result.status
        : null;
    if (result.kind === 'disallowed' || result.kind === 'challenge') {
      throw new LaSourceRefused(
        range.datasetId,
        result.kind === 'disallowed' ? result.reason : 'challenge',
      );
    }
    if (status === 404) {
      if (rangeStartOf(range.name) === yearOf(ctx.today)) {
        return 'absent';
      }
      throw new LaFileMissing(range.name);
    }
    if (result.kind === 'error') {
      throw new LaFetchFailed(range.name, result.reason);
    }
    if (result.kind !== 'streamed' || result.status < 200 || result.status > 299) {
      throw new LaFetchFailed(
        range.name,
        result.kind === 'streamed' ? `status ${String(result.status)}` : result.kind,
      );
    }
    return got;
  };

  const newer = (current: Newest | null, name: string, lastModified: string | null): Newest => {
    const start = rangeStartOf(name);
    return current === null || start > current.start ? { name, start, lastModified } : current;
  };

  /** One contribution range file, read once per run. */
  const readFile = async (ctx: RunContext, name: string): Promise<void> => {
    if (filesTried.has(name)) {
      return;
    }
    filesTried.add(name);
    today = ctx.today;
    const known = await ensureRoster(ctx);
    const fields = await recordedFields(ctx, LA_DATASET_ID);
    const before = rowsRead;
    const got = await streamRange(
      ctx,
      { base: LA_FILE_BASE, name, datasetId: LA_DATASET_ID },
      (header) => {
        checkHeader(header, fields);
      },
      (record) => {
        readRecord(record, known);
      },
    );
    if (got === 'absent') {
      bump('file_absent');
      return;
    }
    newest = newer(newest, name, got.lastModified);
    ctx.log.info('la_ethics.pass', { file: name, rows: rowsRead - before });
  };

  /** One expenditure range file, read once per run, after the contribution files placed the filers. */
  const readExpenditureFile = async (ctx: RunContext, name: string): Promise<void> => {
    if (expenditureFilesTried.has(name)) {
      return;
    }
    expenditureFilesTried.add(name);
    today = ctx.today;
    const fields = await recordedFields(ctx, LA_EXPENDITURE_DATASET_ID);
    const before = rowsRead;
    const got = await streamRange(
      ctx,
      { base: LA_EXPENDITURE_BASE, name, datasetId: LA_EXPENDITURE_DATASET_ID },
      (header) => {
        checkExpenditureHeader(header, fields);
      },
      readExpenditureRecord,
    );
    if (got === 'absent') {
      bump('expenditure_file_absent');
      return;
    }
    newestExpenditures = newer(newestExpenditures, name, got.lastModified);
    ctx.log.info('la_ethics.expenditure_pass', { file: name, rows: rowsRead - before });
  };

  const adapter: StateMoneyAdapter & { report(): AdapterReport } = {
    id: 'la-ethics',
    state: LA_STATE,

    async *filers(ctx) {
      await ensureRoster(ctx);
      for (const name of laFilerFileNames(ctx.today)) {
        await readFile(ctx, name);
      }
      const listed: StateFiler[] = [];
      for (const [filerId, filer] of filerStates) {
        if (filer.listed === null) {
          continue;
        }
        listed.push({
          filerId,
          officeText: filer.listed.officeText,
          district: filer.listed.district,
          candidateName: `${filer.last}, ${filer.first}`,
          electionYear: laElectionYear(filer.years, ctx.today),
        });
      }
      listed.sort((a, b) => byteOrder(a.filerId, b.filerId));
      yield* listed;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'election_cycle_by_chamber') {
        throw new LaWindowRuleUnsupported(window.rule);
      }
      const names = new Set<string>();
      for (let year = yearOf(window.from); year <= yearOf(window.to); year += 1) {
        names.add(laFileName(year));
      }
      for (const name of [...names].sort(byteOrder)) {
        await readFile(ctx, name);
      }
      const wanted = new Set(window.filerIds);
      const inWindow = kept.filter(
        (row) => wanted.has(row.filerId) && row.date >= window.from && row.date <= window.to,
      );
      const before = inWindow.reduce((sum, row) => sum + row.amountCents, 0);
      const { kept: rows, dropped: repeats } = dropRepeatsAcrossReports(
        inWindow,
        (row) => row.repeatKey,
        (row) => row.reportId,
      );
      const after = rows.reduce((sum, row) => sum + row.amountCents, 0);
      duplicatesRemoved += repeats;
      if (repeats > 0) {
        bump('exact_repeat_other_report', repeats);
      }
      ctx.log.info('la_ethics.repeats', {
        rows: repeats,
        cents: repeats >= 5 ? before - after : null,
      });

      const sums = new IndividualSums(tally);
      for (const row of rows) {
        if (!UNNAMED_CLASSES.has(row.contributorClass)) {
          yield {
            filerId: row.filerId,
            reportId: row.reportId,
            date: row.date,
            amountCents: row.amountCents,
            contributorClass: row.contributorClass,
            organisationName: row.organisationName,
            industryKey: row.industryKey,
            contributorsCapped: null,
          };
          continue;
        }
        sums.add({
          filerId: row.filerId,
          contributorClass: row.contributorClass,
          reportId: row.reportId,
          date: row.date,
          amountCents: row.amountCents,
          category: row.category,
          classified: CLASSES[row.contributorClass] === 'individual',
          contributor: row.contributor,
          counted: row.counted,
        });
      }
      yield* sums.rows();
    },

    async *expenditures(ctx, window) {
      if (window.rule !== 'election_cycle_by_chamber') {
        throw new LaWindowRuleUnsupported(window.rule);
      }
      // The contribution files place the filers; after filers() they are read and cost no request.
      for (const name of laFilerFileNames(ctx.today)) {
        await readFile(ctx, name);
      }
      // A range file is asked for only up to this year's range.
      const names = new Set<string>();
      const last = Math.min(yearOf(window.to), yearOf(ctx.today));
      for (let year = yearOf(window.from); year <= last; year += 1) {
        names.add(laExpenditureFileName(year));
      }
      for (const name of [...names].sort(byteOrder)) {
        await readExpenditureFile(ctx, name);
      }
      const wanted = new Set(window.filerIds);
      const unreadable: KeptExpenditure[] = [];
      const dated: KeptExpenditure[] = [];
      for (const row of keptExpenditures) {
        if (!wanted.has(row.filerId)) {
          continue;
        }
        if (row.repeatKey === null) {
          unreadable.push(row);
        } else if (row.date >= window.from && row.date <= window.to) {
          dated.push(row);
        }
      }
      const { kept: rows, dropped: repeats } = dropRepeatsAcrossReports(
        dated,
        (row) => row.repeatKey ?? '',
        (row) => row.reportId,
      );
      duplicatesRemoved += repeats;
      if (repeats > 0) {
        bump('expenditure_exact_repeat_other_report', repeats);
      }
      ctx.log.info('la_ethics.expenditure_repeats', { rows: repeats });
      for (const row of [...unreadable, ...rows]) {
        yield {
          filerId: row.filerId,
          reportId: row.reportId,
          date: row.date,
          amountCents: row.amountCents,
          purposeCode: row.purposeCode,
          purposeText: row.purposeText,
          payeeName: row.payeeName,
          payeeEntityCode: row.payeeEntityCode,
          payeeZip: row.payeeZip,
        };
      }
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null && newest !== null) {
        datasets[LA_DATASET_ID] = {
          edition: headerDate(newest.lastModified) ?? today,
          downloaded_on: today,
          source_url: LA_FILE_BASE + newest.name,
        };
      }
      if (today !== null && newestExpenditures !== null) {
        datasets[LA_EXPENDITURE_DATASET_ID] = {
          edition: headerDate(newestExpenditures.lastModified) ?? today,
          downloaded_on: today,
          source_url: LA_EXPENDITURE_BASE + newestExpenditures.name,
        };
      }
      return {
        datasets,
        rowsRead,
        requests,
        duplicatesRemoved,
        rowsDropped: Object.entries(dropped)
          .sort(([a], [b]) => byteOrder(a, b))
          .map(([reason, count]) => ({ reason, count })),
        categoryCents: tally.snapshot(),
      };
    },
  };
  return adapter;
}

export const laEthicsEntry: StateAdapterEntry = {
  id: 'la-ethics',
  state: LA_STATE,
  profile: laEthicsProfile,
  create: (classifier) => makeLaEthicsAdapter({ classifier }),
};
