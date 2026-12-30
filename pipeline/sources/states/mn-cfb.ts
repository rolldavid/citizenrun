// Minnesota Campaign Finance and Public Disclosure Board (PIPE-money-state): the `mn-cfb` state
// funding adapter. The Board's data downloads page links one comma-separated file of every
// itemised contribution over $200 received by a candidate's principal campaign committee since
// 2015; the adapter takes that link from the page on each run (its download number is the page's
// own) and streams the file through the fetcher without storing it. The file names each
// recipient committee as the Board registers it, "<candidate> <office> Committee", which gives the
// filer's chamber or statewide office and candidate; it names no district, no election year and
// no report. An organisation's or party unit's row keeps its name as filed; an individual's row
// (a lobbyist's too) becomes part of an in-memory total per filer, contributor class and
// category: the name and ZIP code are hashed and the employer classified inside the reading
// function, then dropped (12b invariant 6; D-946). The Board publishes no report summary file,
// so the adapter has no `summaries` and every person cycle reads `no_second_source` (D-944). No
// row carries a per-report link: every Minnesota row links to the scope's `state_site_url`
// (D-583). Only the columns named below are ever read from a row (INV-75, INV-86).
//
// The same page links the Board's file of itemised general expenditures and contributions made by
// candidates' committees (PIPE-money-state step 4b), read once per run with every window's rows
// kept in memory. Its expenditure type is the only code the file carries; a payment's purpose
// text goes only to the run's purpose lookup, and its vendor's name and ZIP code only to the run's
// payee test, which counts every Minnesota payee as an individual since the file types no vendor
// (A1b). The Board publishes no report summary, so no expenditure total is offered (D-944).
import { Readable, Transform, pipeline } from 'node:stream';
import type { TransformCallback } from 'node:stream';
import { load } from 'cheerio';
import { parse } from 'csv-parse';
import { IsoDateSchema } from '@citizenrun/shared';
import type { SpendingPurpose } from '@citizenrun/shared/funding';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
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

export const MN_DATASET_ID = 'mn-cfb-cf';
export const SOURCE_IDS = ['mn-cfb-cf'] as const;
/** The data downloads page whose table links the file; the link's download number is the page's own. */
export const MN_DOWNLOADS_PAGE =
  'https://cfb.mn.gov/reports-and-data/self-help/data-downloads/campaign-finance/';
/** The only host a download link may point to. */
export const MN_DOWNLOADS_HOST = 'cfb.mn.gov';
/** The only path a download link may point to. */
export const MN_DOWNLOADS_PATH = '/reports-and-data/self-help/data-downloads/campaign-finance/';
const DOWNLOAD_ID = /^-?[0-9]+$/u;
/** The page's heading over the table of contributions received. */
export const MN_DOWNLOADS_SECTION = 'Itemized contributions received of over $200';
/** The first cell of the table row whose link is the candidates' file. */
export const MN_DOWNLOADS_ROW = 'Candidates';
/** The page's heading over the table of expenditures and contributions made. */
export const MN_EXPENDITURES_SECTION =
  'Itemized general expenditures and contributions made of over $200';
/** The page measured 39,144 bytes on 2026-12-20. */
export const MN_PAGE_MAX_BYTES = 2_000_000;
/** The file measured 43,407,624 bytes on 2026-12-20. */
export const MN_CSV_MAX_BYTES = 500_000_000;
/**
 * The Board prepares the file before it answers, and on 2026-12-20 two of five requests waited
 * past the fetcher's header timeout: a timeout before any answer is asked again once.
 */
export const MN_TIMEOUT_RETRIES = 1;
/** Extended pre-answer headers timeout for slow cfb.mn.gov CSV preparation. */
export const MN_HEADERS_TIMEOUT_MS = 60_000;

/** The recipient type of a candidate's principal campaign committee. */
export const MN_CANDIDATE_RECIPIENT_TYPES: readonly string[] = ['PCC'];
/** The office word of a recipient committee's registered name, for the two chambers. */
export const MN_CHAMBER_OFFICES: Readonly<Record<string, Chamber>> = {
  House: 'house',
  Senate: 'senate',
};
/**
 * The office words of a recipient committee's registered name for the statewide offices, each
 * with the office type the Minnesota templates give the office (STATE_SCOPE_STATEWIDE_TYPES): the
 * governor (whose committee the lieutenant governor shares), the attorney general, the secretary
 * of state, the state auditor, and the justices and judges of the Supreme Court and the Court of
 * Appeals. A district court judge's committee ("Dist Court") names a trial court, no statewide
 * office.
 */
export const MN_STATEWIDE_OFFICES: Readonly<Record<string, string>> = {
  Gov: 'governor',
  'Atty Gen': 'attorney-general',
  'Sec of State': 'secretary-of-state',
  'State Aud': 'statewide-executive-other',
  'Sup Court': 'state-appellate-judge',
  'App Court': 'state-appellate-judge',
};
/** The receipt type of a contribution; every other receipt type is dropped and counted. */
export const MN_CONTRIBUTION_RECEIPT_TYPES: readonly string[] = ['Contribution'];
/** The receipt types that are not contributions, by the reason each is dropped. */
export const MN_NOT_CONTRIBUTION: Readonly<Record<string, string>> = {
  'Loan Payable': 'loan',
  'Loan Receivable': 'loan',
  Miscellaneous: 'miscellaneous',
  'Miscellaneous Income': 'miscellaneous_income',
  MiscellaneousIncome: 'miscellaneous_income',
};

/** Every column the adapter reads from every row. */
export const MN_CONTRIBUTION_COLUMNS = [
  'Recipient reg num',
  'Recipient',
  'Recipient type',
  'Amount',
  'Receipt date',
  'Year',
  'Contributor',
  'Contrib type',
  'Receipt type',
] as const;
/**
 * The columns of an expenditure row the adapter reads. `Purpose` goes only to the run's purpose
 * lookup; the vendor's name and ZIP code only to the run's payee test (A1b). The vendor's city and
 * state, and the in-kind and affected committee descriptions, are never read.
 */
export const MN_EXPENDITURE_COLUMNS = [
  'Committee reg num',
  'Entity type',
  'Vendor name',
  'Vendor zip',
  'Amount',
  'Date',
  'Purpose',
  'Year',
  'Type',
] as const;

/**
 * The file's expenditure types (`Type`, as filed) and the purpose each states, by code only: a
 * contribution made is a contribution; every other type covers payments of any purpose, so its
 * rows count under `not_categorised` unless the reviewed purpose map places their purpose text.
 */
export const MN_PURPOSE_CLASSES: Readonly<Record<string, SpendingPurpose>> = {
  'Ballot Question Expenditure': 'not_categorised',
  'Campaign Expenditure': 'not_categorised',
  Contribution: 'contributions',
  'Non-Campaign Disbursement': 'not_categorised',
  'Other Disbursement': 'not_categorised',
};

/** An individual's name and ZIP code, hashed in memory to count contributors and dropped. */
export const MN_COUNT_COLUMNS = {
  name: 'Contributor',
  zip: 'Contrib zip',
} as const;
/** An individual's employer, read for the classifier only where recorded; the file has no occupation. */
export const MN_TEXT_COLUMNS = {
  employer: 'Contrib Employer name',
} as const;

const REG_NUM = /^[0-9]{1,10}$/u;
const YEAR = /^[0-9]{4}$/u;
const SOURCE_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/u;
/** The office words, the longest first, as one alternation of a regular expression. */
const OFFICE_WORDS = [...Object.keys(MN_CHAMBER_OFFICES), ...Object.keys(MN_STATEWIDE_OFFICES)]
  .sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0))
  .map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&').replace(/ /gu, '\\s+'))
  .join('|');
const SEAT_COMMITTEE = new RegExp(`^(.*\\S)\\s+(${OFFICE_WORDS})\\s+Committee$`, 'u');

/** Which optional columns a read may take: the counting columns and the employer. */
export type MnReadable = { readonly count: boolean; readonly employer: boolean };

const NOTHING_READABLE: MnReadable = { count: false, employer: false };

/** The optional columns of the header the run may read, against the recorded field list. */
export function mnReadable(
  header: readonly string[],
  recorded: readonly string[] | null,
): MnReadable {
  const present = new Set(header);
  return {
    count:
      countColumnReadable(MN_COUNT_COLUMNS.name, present, recorded) &&
      countColumnReadable(MN_COUNT_COLUMNS.zip, present, recorded),
    employer: textColumnReadable(MN_TEXT_COLUMNS.employer, present, recorded),
  };
}

// ---------------------------------------------------------------------------------------------
// Errors

/** A column the adapter reads is missing from the file's header or from its recorded field list. */
export class MnFieldsChanged extends Error {
  override readonly name = 'MnFieldsChanged';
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
export class MnSourceRefused extends Error {
  override readonly name = 'MnSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The request failed (a network error, a timeout, a status that is not 2xx). */
export class MnFetchFailed extends Error {
  override readonly name = 'MnFetchFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`fetch_failed: ${reason}`);
    this.reason = reason;
  }
}

/** The adapter was asked for something it does not do, or the page no longer links the file. */
export class MnCfbError extends Error {
  override readonly name = 'MnCfbError';
  readonly reason: 'window_rule_unsupported' | 'download_link_missing';

  constructor(reason: MnCfbError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

/**
 * The contributor types as filed (INV-76): individuals and registered lobbyists, who are
 * individuals and never named; the candidate's own money; political committees and funds, other
 * candidates' committees, other contributors and committees registered with a county as
 * organisations; party units. A row that files no type is `unclassified`: its dollars count in
 * the total only and are never named.
 */
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  Individual: 'individual',
  Lobbyist: 'individual',
  Self: 'self',
  'Political Committee/Fund': 'organisation',
  'Candidate Committee': 'organisation',
  Other: 'organisation',
  'Registered with Hennepin County': 'organisation',
  'Party Unit': 'party_caucus',
  '': 'unclassified',
};

function classOf(code: string): ContributorCategory | undefined {
  return Object.hasOwn(CLASSES, code) ? CLASSES[code] : undefined;
}

export const mnCfbProfile: StateAdapterProfile = {
  classes: CLASSES,
  // The file names no district, so the district tier never applies.
  tiers: ['chamber_full_name', 'full_name'],
  chamberOf(officeText): Chamber | null {
    if (officeText === null) {
      return null;
    }
    const word = officeText.trim();
    const key = Object.keys(MN_CHAMBER_OFFICES).find(
      (office) => office.toUpperCase() === word.toUpperCase(),
    );
    return key === undefined ? null : (MN_CHAMBER_OFFICES[key] ?? null);
  },
  statewideOfficeOf(officeText): string | null {
    if (officeText === null) {
      return null;
    }
    const words = officeText.trim().replace(/\s+/gu, ' ').toUpperCase();
    const key = Object.keys(MN_STATEWIDE_OFFICES).find((office) => office.toUpperCase() === words);
    return key === undefined ? null : (MN_STATEWIDE_OFFICES[key] ?? null);
  },
  termYears: null,
  // The file lists each report's rows as last filed and names no report or amendment.
  duplicateRule: 'none',
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['MINNESOTA', 'MINN', 'MN'],
  datasets: [MN_DATASET_ID],
  purposeClasses: MN_PURPOSE_CLASSES,
  // No payeeEntityClasses: expenditures.csv files no vendor entity type, so payees stay unclassified.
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
 * Trims, removes one leading `$`, every comma between two digits and the zeros the file pads its
 * four decimal places with beyond the second; `parseCents` reads the rest, so a fraction of a
 * cent stays unreadable.
 */
export function cleanAmount(text: string): string {
  const trimmed = text.trim();
  const unsigned = trimmed.startsWith('$') ? trimmed.slice(1) : trimmed;
  return unsigned.replace(/(?<=\d),(?=\d)/gu, '').replace(/(\.\d{2})0+$/u, '$1');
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

/** The file's `YYYY-MM-DD` (a time after it is ignored); null for an empty field or a date that is not real. */
export function parseMnDate(text: string): string | null {
  const match = SOURCE_DATE.exec(text.trim());
  if (match === null) {
    return null;
  }
  const iso = `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`;
  if (!IsoDateSchema.safeParse(iso).success) {
    return null;
  }
  // A day the month does not have (2024-02-30) is not a date.
  const day = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === iso ? iso : null;
}

/**
 * A recipient committee's registered name read as a chamber or statewide seat: the office words
 * and the candidate.
 */
export function mnRecipientSeat(
  name: string,
): { readonly officeText: string; readonly candidateName: string } | null {
  const match = SEAT_COMMITTEE.exec(name.trim().replace(/\s+/gu, ' '));
  if (match === null) {
    return null;
  }
  return { officeText: match[2] ?? '', candidateName: (match[1] ?? '').trim() };
}

/**
 * The link of the candidates' file under a section of the downloads page (the contributions
 * received unless another is named); null when the page has none on the Board's host.
 */
export function extractMnDownloadLink(
  html: string,
  pageUrl: string,
  section: string = MN_DOWNLOADS_SECTION,
): string | null {
  const $ = load(html);
  const heading = $('h1, h2, h3')
    .filter((_, element) => $(element).text().replace(/\s+/gu, ' ').trim() === section)
    .first();
  if (heading.length === 0) {
    return null;
  }
  const table = heading.nextAll('table').first();
  const row = table
    .find('tr')
    .filter((_, element) => $(element).find('td').first().text().trim() === MN_DOWNLOADS_ROW)
    .first();
  const href = row.find('a.csvFile').first().attr('href');
  if (href === undefined || href.trim() === '') {
    return null;
  }
  let url: URL;
  try {
    url = new URL(href.trim(), pageUrl);
  } catch {
    return null;
  }
  if (
    url.protocol !== 'https:' ||
    url.host !== MN_DOWNLOADS_HOST ||
    url.pathname !== MN_DOWNLOADS_PATH
  ) {
    return null;
  }
  const params = [...url.searchParams.entries()];
  const download = params.length === 1 && params[0]?.[0] === 'download' ? params[0][1] : '';
  return DOWNLOAD_ID.test(download) ? url.href : null;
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

export type MnExpenditureOutcome =
  | { kind: 'row'; row: StateExpenditureRow; unreadable: boolean }
  | { kind: 'drop'; reason: string }
  | { kind: 'skip' };

/**
 * One expenditure row of a candidate's committee: another entity's row is skipped; a row with no
 * readable registration number is dropped. The row's report is its year as filed, since the file
 * names no report. A row whose date or amount cannot be read is yielded marked unreadable (its
 * date empty, or its amount not a number), never dropped. The purpose text goes on for the
 * purpose lookup only, the vendor's name and ZIP code for the payee test only.
 */
export function parseMnExpenditure(record: readonly string[], cols: Columns): MnExpenditureOutcome {
  if (!MN_CANDIDATE_RECIPIENT_TYPES.includes(cell(record, cols.at('Entity type')))) {
    return { kind: 'skip' };
  }
  const filerId = cell(record, cols.at('Committee reg num'));
  if (!REG_NUM.test(filerId)) {
    return { kind: 'drop', reason: 'expense_row_invalid' };
  }
  const date = parseMnDate(cell(record, cols.at('Date')));
  const amountCents = centsOf(cell(record, cols.at('Amount')));
  const year = cell(record, cols.at('Year'));
  return {
    kind: 'row',
    unreadable: date === null || amountCents === null,
    row: {
      filerId,
      reportId: YEAR.test(year) ? year : '',
      date: date ?? '',
      amountCents: amountCents ?? Number.NaN,
      purposeCode: optional(record, cols.at('Type')),
      purposeText: optional(record, cols.at('Purpose')),
      payeeName: optional(record, cols.at('Vendor name')),
      payeeEntityCode: null,
      payeeZip: optional(record, cols.at('Vendor zip')),
    },
  };
}

/**
 * Whether an expenditure row falls in a window: by its own date; a row whose date cannot be read
 * by its filed year, inside the window's years.
 */
export function mnExpenditureInWindow(row: StateExpenditureRow, window: StateWindow): boolean {
  if (row.date !== '') {
    return row.date >= window.from && row.date <= window.to;
  }
  return (
    row.reportId !== '' &&
    row.reportId >= window.from.slice(0, 4) &&
    row.reportId <= window.to.slice(0, 4)
  );
}

/** One row's recipient, when it is a candidate's committee with a readable registration number. */
export type MnRecipient = {
  readonly filerId: string;
  readonly name: string;
  readonly date: string | null;
};

export function parseMnRecipient(record: readonly string[], cols: Columns): MnRecipient | null {
  const filerId = cell(record, cols.at('Recipient reg num'));
  const name = cell(record, cols.at('Recipient')).replace(/\s+/gu, ' ');
  if (
    !REG_NUM.test(filerId) ||
    name === '' ||
    !MN_CANDIDATE_RECIPIENT_TYPES.includes(cell(record, cols.at('Recipient type')))
  ) {
    return null;
  }
  return { filerId, name, date: parseMnDate(cell(record, cols.at('Receipt date'))) };
}

/** Each recipient's names as filed: rows and latest receipt date per name. */
export type RecipientNames = Map<string, Map<string, { rows: number; latest: string }>>;

export function addRecipient(names: RecipientNames, recipient: MnRecipient): void {
  const byName =
    names.get(recipient.filerId) ?? new Map<string, { rows: number; latest: string }>();
  const seen = byName.get(recipient.name) ?? { rows: 0, latest: '' };
  seen.rows += 1;
  if (recipient.date !== null && recipient.date > seen.latest) {
    seen.latest = recipient.date;
  }
  byName.set(recipient.name, seen);
  names.set(recipient.filerId, byName);
}

/**
 * The chamber and statewide filers: per registration number the name with most rows (on a tie the
 * one with the latest receipt, then the first in byte order), listed when that name is a House,
 * Senate or statewide office committee's. Ascending `filerId`; `variants` counts the other names
 * of the listed filers.
 */
export function mnFilersOf(names: RecipientNames): { filers: StateFiler[]; variants: number } {
  const filers: StateFiler[] = [];
  let variants = 0;
  for (const [filerId, byName] of names) {
    let chosen: { name: string; rows: number; latest: string } | null = null;
    for (const [name, seen] of [...byName].sort(([a], [b]) => byteOrder(a, b))) {
      if (
        chosen === null ||
        seen.rows > chosen.rows ||
        (seen.rows === chosen.rows && seen.latest > chosen.latest)
      ) {
        chosen = { name, rows: seen.rows, latest: seen.latest };
      }
    }
    const seat = chosen === null ? null : mnRecipientSeat(chosen.name);
    if (
      seat === null ||
      (mnCfbProfile.chamberOf(seat.officeText) === null &&
        (mnCfbProfile.statewideOfficeOf?.(seat.officeText) ?? null) === null)
    ) {
      continue;
    }
    variants += byName.size - 1;
    filers.push({
      filerId,
      officeText: seat.officeText,
      district: null,
      candidateName: seat.candidateName,
      electionYear: null,
    });
  }
  filers.sort((a, b) => idOrder(a.filerId, b.filerId));
  return { filers, variants };
}

/** What the row parser classifies with: the run's classifier and the columns it may read. */
export type MnReader = { readonly classifier: StateClassifier; readonly readable: MnReadable };

export type MnRowOutcome =
  | { kind: 'named'; row: StateContributionRow }
  | {
      kind: 'individual';
      filerId: string;
      reportId: string;
      date: string;
      amountCents: number;
      contributorClass: string;
      category: CategoryResult;
      /** False for the candidate's own money and an unclassified row: summed with no category. */
      classified: boolean;
      contributor: ContributorHash | null;
      counted: boolean;
    }
  | { kind: 'drop'; reason: string }
  | { kind: 'outside' }
  | { kind: 'skip' };

/**
 * One row: a row of a filer the window does not want, or dated outside the window, is skipped; a
 * row whose date, amount or year is unreadable is dropped, and so is a receipt that is not a
 * contribution (a loan, miscellaneous income), each by its reason. The row's report is its year as
 * filed, since the file names no report. An organisation's or party unit's row is named with the
 * classifier's proposal; an individual's or lobbyist's is a total's part with no name: its name and
 * ZIP code hashed and its employer classified here, then dropped; the candidate's own money is
 * hashed and never classified; a row that files no type is a total's part with no category; any
 * other type is yielded with no name, so the run reports the code.
 */
export function parseMnRow(
  record: readonly string[],
  cols: Columns,
  window: StateWindow,
  wanted: ReadonlySet<string>,
  reader: MnReader = { classifier: unclassifiedStateClassifier(), readable: NOTHING_READABLE },
): MnRowOutcome {
  const filerId = cell(record, cols.at('Recipient reg num'));
  if (!wanted.has(filerId)) {
    return { kind: 'skip' };
  }
  const date = parseMnDate(cell(record, cols.at('Receipt date')));
  if (date === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  if (date < window.from || date > window.to) {
    return { kind: 'outside' };
  }
  const receiptType = cell(record, cols.at('Receipt type'));
  if (!MN_CONTRIBUTION_RECEIPT_TYPES.includes(receiptType)) {
    return {
      kind: 'drop',
      reason: Object.hasOwn(MN_NOT_CONTRIBUTION, receiptType)
        ? (MN_NOT_CONTRIBUTION[receiptType] ?? 'receipt_type_other')
        : 'receipt_type_other',
    };
  }
  const amountCents = centsOf(cell(record, cols.at('Amount')));
  const reportId = cell(record, cols.at('Year'));
  if (amountCents === null || !YEAR.test(reportId)) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  const contributorClass = cell(record, cols.at('Contrib type'));
  const category = classOf(contributorClass);
  if (category === 'unclassified') {
    return {
      kind: 'individual',
      filerId,
      reportId,
      date,
      amountCents,
      contributorClass,
      category: NO_CATEGORY,
      classified: false,
      contributor: null,
      counted: false,
    };
  }
  if (category === 'individual' || category === 'self') {
    const { classifier, readable } = reader;
    let contributor: ContributorHash | null = null;
    if (readable.count) {
      const name = optional(record, cols.at(MN_COUNT_COLUMNS.name));
      contributor =
        name === null
          ? null
          : classifier.hash(name, optional(record, cols.at(MN_COUNT_COLUMNS.zip)));
    }
    const classified = category === 'individual';
    const result = classified
      ? classifier.classify(
          {
            kind: 'individual',
            employer: readable.employer
              ? optional(record, cols.at(MN_TEXT_COLUMNS.employer))
              : null,
            occupation: null,
          },
          contributor,
          amountCents,
        )
      : NO_CATEGORY;
    return {
      kind: 'individual',
      filerId,
      reportId,
      date,
      amountCents,
      contributorClass,
      category: result,
      classified,
      contributor,
      counted: readable.count,
    };
  }
  let organisationName: string | null = null;
  if (category === 'organisation' || category === 'party_caucus') {
    organisationName = safeOrganisationName(optional(record, cols.at('Contributor')));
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
// Streaming the file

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
 * The records of the file: `onHeader` sees the header first and returns the column it lacks, or
 * null; a lacking column ends the read with that column. A record whose field count is not the
 * header's is counted and skipped, as is one the parser cannot read (the file holds stray quotes,
 * which are read as text).
 */
export async function readMnCsv(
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
  return width < 0 ? onHeader([]) : null;
}

function refusal(result: Exclude<StreamResult, { kind: 'streamed' }>): Error {
  switch (result.kind) {
    case 'disallowed':
      return new MnSourceRefused(MN_DATASET_ID, result.reason);
    case 'challenge':
      return new MnSourceRefused(MN_DATASET_ID, 'challenge');
    case 'error':
      return new MnFetchFailed(result.reason);
    case 'not_modified':
      return new MnFetchFailed('not_modified');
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

export type MnAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
};

type MnCfbAdapter = StateMoneyAdapter &
  Required<Pick<StateMoneyAdapter, 'expenditures'>> & { report(): AdapterReport };

/** One fresh `mn-cfb` adapter: it remembers the file's link, its filers, header checks and counts. */
export function makeMnCfbAdapter(deps: MnAdapterDeps = {}): MnCfbAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const tally = new CategoryCentsTally();
  let entry: Promise<SourceEntry | null> | null = null;
  let unrecordedLogged = false;
  let today: string | null = null;
  let edition: string | null = null;
  let link: string | null = null;
  let page: string | null = null;
  let csvBuffer: Buffer | null = null;
  /** Every candidate committee's expenditure rows, read once per run. */
  let spendRows: Promise<StateExpenditureRow[]> | null = null;
  const dropped: Record<string, number> = {};
  const matchedRows = new Set<number>();
  const outsideRows = new Set<number>();
  let rowsRead = 0;
  let requests = 0;
  let filers: StateFiler[] | null = null;

  const sourceEntry = (): Promise<SourceEntry | null> => {
    entry ??= loadRegister().then((all) => all.find((item) => item.id === MN_DATASET_ID) ?? null);
    return entry;
  };

  /** The recorded field check: each column read is in the register's recorded field list. */
  const recordedFields = async (ctx: RunContext): Promise<readonly string[] | null> => {
    const recorded = (await sourceEntry())?.fields ?? null;
    if (recorded === null) {
      if (!unrecordedLogged) {
        unrecordedLogged = true;
        ctx.log.info('mn_cfb.fields_unrecorded', { dataset: MN_DATASET_ID });
      }
      return null;
    }
    const listed = new Set(recorded);
    for (const column of MN_CONTRIBUTION_COLUMNS) {
      if (!listed.has(column)) {
        throw new MnFieldsChanged(MN_DATASET_ID, column);
      }
    }
    return recorded;
  };

  /**
   * One request through the fetcher's `stream`; a refusal or a failed status throws. A timeout
   * before the answer began (the Board prepares the file before it sends a byte) is asked again,
   * at most MN_TIMEOUT_RETRIES times: no row was read, so nothing is counted twice.
   */
  const stream = async (
    ctx: RunContext,
    url: string,
    maxBytes: number,
    consume: (body: Readable, meta: StreamMeta) => Promise<Error | null>,
  ): Promise<void> => {
    today = ctx.today;
    const failure: { error: Error | null; answered: boolean } = { error: null, answered: false };
    let result: StreamResult | null = null;
    for (let attempt = 0; attempt <= MN_TIMEOUT_RETRIES; attempt += 1) {
      requests += 1;
      result = await ctx.fetcher.stream(
        { url, class: 'dataset', maxBytes, headersTimeoutMs: MN_HEADERS_TIMEOUT_MS },
        async (body, meta) => {
          failure.answered = true;
          if (meta.status < 200 || meta.status > 299) {
            body.destroy();
            failure.error = new MnFetchFailed(`status ${String(meta.status)}`);
            return 'abort';
          }
          try {
            failure.error = await consume(body, meta);
          } catch (error) {
            failure.error = error instanceof Error ? error : new MnFetchFailed('consumer');
          }
          return failure.error === null ? 'done' : 'abort';
        },
      );
      if (failure.answered || result.kind !== 'error' || result.reason !== 'timeout') {
        break;
      }
      ctx.log.info('mn_cfb.timeout_retry', { dataset: MN_DATASET_ID, attempt: attempt + 1 });
    }
    if (failure.error !== null) {
      throw failure.error;
    }
    if (result === null) {
      throw new MnFetchFailed('no_request');
    }
    if (result.kind !== 'streamed') {
      throw refusal(result);
    }
    if (result.status < 200 || result.status > 299) {
      throw new MnFetchFailed(`status ${String(result.status)}`);
    }
  };

  /** The downloads page, once per adapter. */
  const downloadsPage = async (ctx: RunContext): Promise<string> => {
    if (page !== null) {
      return page;
    }
    const chunks: Buffer[] = [];
    await stream(ctx, MN_DOWNLOADS_PAGE, MN_PAGE_MAX_BYTES, async (body) => {
      for await (const chunk of body) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
      }
      return null;
    });
    page = Buffer.concat(chunks).toString('utf8');
    return page;
  };

  /** The file's link from the downloads page, once per adapter. */
  const fileLink = async (ctx: RunContext): Promise<string> => {
    if (link !== null) {
      return link;
    }
    const found = extractMnDownloadLink(await downloadsPage(ctx), MN_DOWNLOADS_PAGE);
    if (found === null) {
      throw new MnCfbError('download_link_missing');
    }
    link = found;
    return found;
  };

  /**
   * Every candidate committee's expenditure rows, in one stream of the expenditures file per run
   * (the filers' rows when the filers are known); nothing is stored but the rows read.
   */
  const readExpenditures = async (ctx: RunContext): Promise<StateExpenditureRow[]> => {
    const url = extractMnDownloadLink(
      await downloadsPage(ctx),
      MN_DOWNLOADS_PAGE,
      MN_EXPENDITURES_SECTION,
    );
    if (url === null) {
      throw new MnCfbError('download_link_missing');
    }
    const known = filers === null ? null : new Set(filers.map((filer) => filer.filerId));
    const started = performance.now();
    const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
    const rows: StateExpenditureRow[] = [];
    let read = 0;
    let unreadable = 0;
    await stream(ctx, url, MN_CSV_MAX_BYTES, async (body) => {
      let cols: Columns | null = null;
      const missing = await readMnCsv(
        body,
        counts,
        (header) => {
          cols = columnsOf(header, MN_EXPENDITURE_COLUMNS);
          return cols.missing;
        },
        (record) => {
          if (cols === null) {
            return;
          }
          const outcome = parseMnExpenditure(record, cols);
          if (outcome.kind === 'skip') {
            return;
          }
          if (outcome.kind === 'drop') {
            bump(dropped, outcome.reason);
            return;
          }
          if (known !== null && !known.has(outcome.row.filerId)) {
            return;
          }
          read += 1;
          if (outcome.unreadable) unreadable += 1;
          rows.push(outcome.row);
        },
      );
      return missing === null ? null : new MnFieldsChanged(MN_DATASET_ID, missing);
    });
    bump(dropped, 'malformed_line', counts.malformed);
    bump(dropped, 'csv_error', counts.csvErrors);
    ctx.log.info('mn_cfb.expenditures', {
      dataset: MN_DATASET_ID,
      rows_kept: read,
      rows_unreadable: unreadable,
      seconds: Math.round((performance.now() - started) / 1000),
    });
    return rows;
  };

  /** One pass over the file, downloaded once per run and replayed in memory for each window. */
  const readFile = async (
    ctx: RunContext,
    recorded: readonly string[] | null,
    onRecord: (record: readonly string[], cols: Columns, reader: MnReader) => void,
  ): Promise<void> => {
    const counts: CsvCounts = { malformed: 0, csvErrors: 0 };
    const parseStream = async (source: Readable): Promise<string | null> => {
      let cols: Columns | null = null;
      let reader: MnReader = { classifier, readable: NOTHING_READABLE };
      return readMnCsv(
        source,
        counts,
        (header) => {
          cols = columnsOf(header, MN_CONTRIBUTION_COLUMNS);
          reader = { classifier, readable: mnReadable(header, recorded) };
          return cols.missing;
        },
        (record) => {
          if (cols !== null) {
            onRecord(record, cols, reader);
          }
        },
      );
    };
    if (csvBuffer !== null) {
      const missing = await parseStream(Readable.from([csvBuffer]));
      if (missing !== null) {
        throw new MnFieldsChanged(MN_DATASET_ID, missing);
      }
      bump(dropped, 'malformed_line', counts.malformed);
      bump(dropped, 'csv_error', counts.csvErrors);
      return;
    }
    const url = await fileLink(ctx);
    const chunks: Buffer[] = [];
    await stream(ctx, url, MN_CSV_MAX_BYTES, async (body, meta) => {
      edition ??= headerDate(meta.lastModified);
      chunks.length = 0;
      const capture = new Transform({
        transform(
          chunk: Buffer | Uint8Array,
          _encoding: BufferEncoding,
          callback: TransformCallback,
        ) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          callback(null, chunk);
        },
      });
      body.on('error', (error) => capture.destroy(error));
      body.pipe(capture);
      const missing = await parseStream(capture);
      if (missing !== null) {
        return new MnFieldsChanged(MN_DATASET_ID, missing);
      }
      return null;
    });
    csvBuffer = Buffer.concat(chunks);
    bump(dropped, 'malformed_line', counts.malformed);
    bump(dropped, 'csv_error', counts.csvErrors);
  };

  const readFilers = async (ctx: RunContext): Promise<StateFiler[]> => {
    if (filers !== null) {
      return filers;
    }
    const recorded = await recordedFields(ctx);
    const started = performance.now();
    const names: RecipientNames = new Map();
    let rows = 0;
    await readFile(ctx, recorded, (record, cols) => {
      rows += 1;
      const recipient = parseMnRecipient(record, cols);
      if (recipient !== null) {
        addRecipient(names, recipient);
      }
    });
    const built = mnFilersOf(names);
    filers = built.filers;
    ctx.log.info('mn_cfb.pass', {
      dataset: MN_DATASET_ID,
      rows_read: rows,
      seconds: Math.round((performance.now() - started) / 1000),
    });
    ctx.log.info('mn_cfb.filers', {
      filers: built.filers.length,
      recipients: names.size,
      variants: built.variants,
    });
    return filers;
  };

  /** The window's rows: organisations' as filed, individuals' as totals. */
  const readWindow = async (
    ctx: RunContext,
    window: StateWindow,
  ): Promise<{ named: StateContributionRow[]; individuals: StateContributionRow[] }> => {
    const recorded = await recordedFields(ctx);
    const wanted = new Set(window.filerIds);
    const started = performance.now();
    const named: StateContributionRow[] = [];
    const sums = new IndividualSums(tally, byteOrder);
    let rows = 0;
    let recordIndex = 0;
    await readFile(ctx, recorded, (record, cols, reader) => {
      recordIndex += 1;
      const outcome = parseMnRow(record, cols, window, wanted, reader);
      if (outcome.kind === 'skip') {
        return;
      }
      if (outcome.kind === 'outside') {
        outsideRows.add(recordIndex);
        return;
      }
      matchedRows.add(recordIndex);
      rows += 1;
      switch (outcome.kind) {
        case 'drop':
          bump(dropped, outcome.reason);
          break;
        case 'named': {
          const category = classOf(outcome.row.contributorClass);
          if (
            outcome.row.organisationName === null &&
            (category === 'organisation' || category === 'party_caucus')
          ) {
            bump(dropped, 'entity_unnamed');
          }
          named.push(outcome.row);
          break;
        }
        case 'individual':
          sums.add({
            filerId: outcome.filerId,
            contributorClass: outcome.contributorClass,
            reportId: outcome.reportId,
            date: outcome.date,
            amountCents: outcome.amountCents,
            category: outcome.category,
            classified: outcome.classified,
            contributor: outcome.contributor,
            counted: outcome.counted,
          });
          break;
      }
    });
    rowsRead += rows;
    ctx.log.info('mn_cfb.pass', {
      dataset: MN_DATASET_ID,
      rows_read: rows,
      cycle: window.cycle,
      seconds: Math.round((performance.now() - started) / 1000),
    });
    return { named, individuals: sums.rows() };
  };

  const adapter: MnCfbAdapter = {
    id: 'mn-cfb',
    state: 'MN',

    async *filers(ctx) {
      yield* await readFilers(ctx);
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new MnCfbError('window_rule_unsupported');
      }
      const { named, individuals } = await readWindow(ctx, window);
      yield* named;
      yield* individuals;
    },

    async *expenditures(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new MnCfbError('window_rule_unsupported');
      }
      spendRows ??= readExpenditures(ctx);
      const wanted = new Set(window.filerIds);
      for (const row of await spendRows) {
        if (wanted.has(row.filerId) && mnExpenditureInWindow(row, window)) {
          yield row;
        }
      }
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null && link !== null) {
        datasets[MN_DATASET_ID] = {
          edition: edition ?? today,
          downloaded_on: today,
          source_url: link,
        };
      }
      let outsideCount = 0;
      for (const idx of outsideRows) {
        if (!matchedRows.has(idx)) {
          outsideCount += 1;
        }
      }
      const allDropped = outsideCount > 0 ? { ...dropped, outside_window: outsideCount } : dropped;
      return {
        datasets,
        rowsRead,
        requests,
        duplicatesRemoved: 0,
        rowsDropped: Object.entries(allDropped)
          .filter(([, count]) => count > 0)
          .sort(([a], [b]) => byteOrder(a, b))
          .map(([reason, count]) => ({ reason, count })),
        categoryCents: tally.snapshot(),
      };
    },
  };
  return adapter;
}

export const mnCfbEntry: StateAdapterEntry = {
  id: 'mn-cfb',
  state: 'MN',
  profile: mnCfbProfile,
  create: (classifier) => makeMnCfbAdapter({ classifier }),
};
