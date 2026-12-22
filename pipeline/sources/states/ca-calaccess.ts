// California Secretary of State campaign finance (PIPE-money-state): the `ca-calaccess` state
// funding adapter. It streams the CAL-ACCESS raw data export (one zip of tab-separated tables)
// through the fetcher without storing it. The campaign disclosure covers list the Assembly and
// Senate candidates' committees, the statewide candidates' committees, and the Form 460 filings
// each filed (the cover's office fields name the seat, never the committee's name); the receipts
// table gives each filing's Schedule A rows: an organisation's row by its name as filed, an
// individual's row only into an in-memory total per filer, contributor class and category: the
// name and ZIP code are hashed and the employer and
// occupation classified inside the reading function, then dropped (12b invariant 6; D-946). A
// transfer in from another committee is not a contribution and is dropped. Each filing is read at
// its latest amendment only. The summary table gives each report's own contributions line, the
// second source of the totals check (D-944); a filer with a transfer in offers none, since line 1
// counts the transfer and the rows do not. No row carries a per-report link: every California row
// links to the scope's `state_site_url` (D-583). Only the columns named below are ever read from a
// row (INV-75, INV-86).
//
// The same stream reads the filers' own expenditures (PIPE-money-state step 4b): each filing's
// Schedule E payments in the expenditures table, by the expenditure code the Form 460 lists, at the
// filing's latest amendment, memo entries dropped. Schedule E has no date column, so a payment
// filed without a date is dated by its statement's period end. A payment's description goes only
// to the run's purpose lookup; a payee's name and ZIP code go only to the run's payee test, which
// keeps an organisation's name (by the payee's entity code as filed) and counts an individual only
// by a hash (A1b). Form 460 line 6, payments made (Schedule E line 4), is the second source.
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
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
import type {
  AdapterReport,
  Chamber,
  ContributorCategory,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateExpenditureRow,
  StateExpenditureTotal,
  StateFiler,
  StateMoneyAdapter,
  StateSummaryRow,
  StateWindow,
} from '../../money/state/types.ts';

export const CA_CALACCESS_ZIP = 'https://campaignfinance.cdn.sos.ca.gov/dbwebexport.zip';
export const CA_DATASET_ID = 'ca-calaccess-cf';
export const SOURCE_IDS = ['ca-calaccess-cf'] as const;
/** The campaign disclosure covers: one row per filing and amendment. */
export const CA_COVER_MEMBER = 'CalAccess/DATA/CVR_CAMPAIGN_DISCLOSURE_CD.TSV';
/** The receipts: one row per schedule line, keyed by filing and amendment. */
export const CA_RECEIPTS_MEMBER = 'CalAccess/DATA/RCPT_CD.TSV';
/** The summary pages: one row per summary line, keyed by filing and amendment. */
export const CA_SUMMARY_MEMBER = 'CalAccess/DATA/SMRY_CD.TSV';
/** The expenditures: one row per schedule line, keyed by filing and amendment. */
export const CA_EXPENSE_MEMBER = 'CalAccess/DATA/EXPN_CD.TSV';
/** The export measured 1,612,168,355 bytes on 2026-12-20. */
export const CA_ZIP_MAX_BYTES = 3_000_000_000;

/** The cover form whose filings are read: the Form 460 recipient committee campaign statement. */
export const CA_COVER_FORM = 'F460';
/** The cover entity codes of a candidate's own campaign: candidate or officeholder, controlled committee. */
export const CA_CANDIDATE_ENTITIES: readonly string[] = ['CAO', 'CTL'];
/** The cover office codes of the two chambers. */
export const CA_CHAMBER_OFFICES: Readonly<Record<string, Chamber>> = {
  ASM: 'house',
  SEN: 'senate',
};
/**
 * The cover office codes of the statewide offices, each with the office type the California
 * templates give the office (STATE_SCOPE_STATEWIDE_TYPES): the governor, the lieutenant governor,
 * the attorney general, the secretary of state, the controller and the treasurer, the insurance
 * commissioner, the Board of Equalization's districted seats (modelled as another statewide
 * executive), the Superintendent of Public Instruction, the Supreme Court and the Courts of Appeal.
 * Any other code (a county, city, school or trial court office, a retirement board) names no
 * statewide office.
 */
export const CA_STATEWIDE_OFFICES: Readonly<Record<string, string>> = {
  GOV: 'governor',
  LTG: 'statewide-executive-other',
  ATT: 'attorney-general',
  SOS: 'secretary-of-state',
  CON: 'state-treasurer',
  TRE: 'state-treasurer',
  INS: 'insurance-commissioner',
  BOE: 'statewide-executive-other',
  SUP: 'state-education-board',
  SPM: 'state-appellate-judge',
  APP: 'state-appellate-judge',
};

/** True when a cover office code names a chamber or a statewide office the adapter lists. */
export function caListedOffice(code: string): boolean {
  return Object.hasOwn(CA_CHAMBER_OFFICES, code) || Object.hasOwn(CA_STATEWIDE_OFFICES, code);
}
/** The receipts schedule read: Form 460 Schedule A, monetary contributions received. */
export const CA_RECEIPT_SCHEDULE = 'A';
/** The summary line of the second source: Form 460 line 1, monetary contributions (Schedule A line 3). */
export const CA_SUMMARY_CONTRIBUTIONS = { form: 'F460', line: '1' } as const;
/** The summary line of the contributions not itemised: Schedule A line 2 (line 1 less it is the itemised sum). */
export const CA_SUMMARY_UNITEMISED: { readonly form: string; readonly line: string } | null = {
  form: 'A',
  line: '2',
};

export const CA_COVER_COLUMNS = [
  'FILING_ID',
  'AMEND_ID',
  'FORM_TYPE',
  'FILER_ID',
  'ENTITY_CD',
  'FILER_NAML',
  'FILER_NAMF',
  'CAND_NAML',
  'CAND_NAMF',
  'CAND_NAMS',
  'OFFICE_CD',
  'DIST_NO',
  'FROM_DATE',
  'THRU_DATE',
] as const;
export const CA_RECEIPT_COLUMNS = [
  'FILING_ID',
  'AMEND_ID',
  'FORM_TYPE',
  'ENTITY_CD',
  'CTRIB_NAML',
  'AMOUNT',
  'RCPT_DATE',
  'MEMO_CODE',
  'TRAN_TYPE',
] as const;
/**
 * The receipts' transaction type of a transfer in (`TRAN_TYPE` X): money moved in from another
 * committee, such as the candidate's own earlier one, and counted where it was first given; not a
 * contribution, so it is dropped (PIPE-money-state). Form 460 line 1 still counts it.
 */
export const CA_TRANSFER_TYPE = 'X';
/** An individual's name and ZIP code, hashed in memory to count contributors and dropped. */
export const CA_COUNT_COLUMNS = {
  first: 'CTRIB_NAMF',
  last: 'CTRIB_NAML',
  zip: 'CTRIB_ZIP4',
} as const;
/** An individual's employer and occupation, read for the classifier only where recorded. */
export const CA_TEXT_COLUMNS = {
  employer: 'CTRIB_EMP',
  occupation: 'CTRIB_OCC',
} as const;
/** The expenditures schedule read: Form 460 Schedule E, payments made. */
export const CA_EXPENSE_SCHEDULE = 'E';
/** The summary line of the spending lines' second source: Form 460 line 6, payments made (Schedule E line 4). */
export const CA_SUMMARY_PAYMENTS = { form: 'F460', line: '6' } as const;
/**
 * The columns of an expenditures row the adapter reads. `EXPN_DSCR` goes only to the run's purpose
 * lookup; the payee's names and ZIP code only to the run's payee test (A1b). The payee's city and
 * state, and the agent's, treasurer's and candidate's columns, are never read.
 */
export const CA_EXPENSE_COLUMNS = [
  'FILING_ID',
  'AMEND_ID',
  'FORM_TYPE',
  'ENTITY_CD',
  'PAYEE_NAML',
  'PAYEE_NAMF',
  'PAYEE_ZIP4',
  'EXPN_DATE',
  'AMOUNT',
  'EXPN_CODE',
  'EXPN_DSCR',
  'MEMO_CODE',
] as const;

/**
 * The expenditure codes Form 460 Schedule E lists (the export's documentation, CAL format 2.01) and
 * the purpose each states, by code only (FEC categories by their own descriptions: postage, ballot
 * access fees, petition drives, legal and accounting among administrative costs; phone banks and
 * candidate appearances among campaign events). A code whose label spans more than one purpose, or
 * none of them (consultants, independent expenditures, member communications, voter registration,
 * information technology), places nothing: its rows count under `not_categorised` unless the
 * reviewed purpose map places their description. Any other code, `MON` among them, is not
 * Schedule E's, and the run counts it.
 */
export const CA_PURPOSE_CLASSES: Readonly<Record<string, SpendingPurpose>> = {
  CMP: 'materials',
  CNS: 'not_categorised',
  CTB: 'contributions',
  CVC: 'donations',
  FIL: 'administrative',
  FND: 'fundraising',
  IND: 'not_categorised',
  LEG: 'administrative',
  LIT: 'materials',
  MBR: 'not_categorised',
  MTG: 'events',
  OFC: 'administrative',
  PET: 'administrative',
  PHO: 'events',
  POL: 'polling',
  POS: 'administrative',
  PRO: 'administrative',
  PRT: 'advertising',
  RAD: 'advertising',
  RFD: 'refunds',
  SAL: 'administrative',
  TEL: 'advertising',
  TRC: 'travel',
  TRS: 'travel',
  TSF: 'transfers',
  VOT: 'not_categorised',
  WEB: 'not_categorised',
};

/**
 * The payee entity codes of the expenditures table (CAL format 2.01): committees, recipient
 * committees, small contributor committees, political parties and others (a business or an
 * organisation) are organisations; an individual is a person. Any other code counts as an
 * individual.
 */
export const CA_PAYEE_ENTITY_CLASSES: Readonly<Record<string, 'organisation' | 'individual'>> = {
  COM: 'organisation',
  IND: 'individual',
  OTH: 'organisation',
  PTY: 'organisation',
  RCP: 'organisation',
  SCC: 'organisation',
};

export const CA_SUMMARY_COLUMNS = [
  'FILING_ID',
  'AMEND_ID',
  'LINE_ITEM',
  'FORM_TYPE',
  'AMOUNT_A',
] as const;

/** Which optional columns a read may take: the counting columns and the classifier's texts. */
export type CaReadable = {
  readonly count: boolean;
  readonly employer: boolean;
  readonly occupation: boolean;
};

const NOTHING_READABLE: CaReadable = { count: false, employer: false, occupation: false };

/** The optional columns of the receipts header the run may read, against the recorded one. */
export function caReadable(
  header: readonly string[],
  recorded: readonly string[] | null,
): CaReadable {
  const present = new Set(header);
  return {
    count:
      countColumnReadable(CA_COUNT_COLUMNS.last, present, recorded) &&
      countColumnReadable(CA_COUNT_COLUMNS.first, present, recorded) &&
      countColumnReadable(CA_COUNT_COLUMNS.zip, present, recorded),
    employer: textColumnReadable(CA_TEXT_COLUMNS.employer, present, recorded),
    occupation: textColumnReadable(CA_TEXT_COLUMNS.occupation, present, recorded),
  };
}

const FILING_ID = /^[0-9]{1,12}$/u;
const AMEND_ID = /^[0-9]{1,4}$/u;
const SOURCE_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: \d{1,2}:\d{2}:\d{2} [AP]M)?$/u;

// ---------------------------------------------------------------------------------------------
// Errors

/** A column the adapter reads is missing from a table's header or from its recorded header. */
export class CaFieldsChanged extends Error {
  override readonly name = 'CaFieldsChanged';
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
export class CaSourceRefused extends Error {
  override readonly name = 'CaSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The request failed (a network error, a timeout, a status that is not 2xx). */
export class CaFetchFailed extends Error {
  override readonly name = 'CaFetchFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`fetch_failed: ${reason}`);
    this.reason = reason;
  }
}

/** The adapter was asked for something it does not do, or the export lacks a table. */
export class CaCalaccessError extends Error {
  override readonly name = 'CaCalaccessError';
  readonly reason: 'window_rule_unsupported' | 'member_missing';

  constructor(reason: CaCalaccessError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

/**
 * The receipts' contributor entity codes as filed (INV-76): individuals; committees, small contributor
 * committees and other entities as organisations; party committees. A row that files no code is
 * `unclassified`: its dollars count in the total only and are never named.
 */
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  IND: 'individual',
  COM: 'organisation',
  RCP: 'organisation',
  SCC: 'organisation',
  OTH: 'organisation',
  PTY: 'party_caucus',
  '': 'unclassified',
};

export const caCalaccessProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'chamber_full_name', 'full_name'],
  chamberOf(officeText): Chamber | null {
    if (officeText === null) {
      return null;
    }
    const code = officeText.trim().toUpperCase();
    return Object.hasOwn(CA_CHAMBER_OFFICES, code) ? (CA_CHAMBER_OFFICES[code] ?? null) : null;
  },
  statewideOfficeOf(officeText): string | null {
    if (officeText === null) {
      return null;
    }
    const code = officeText.trim().toUpperCase();
    return Object.hasOwn(CA_STATEWIDE_OFFICES, code) ? (CA_STATEWIDE_OFFICES[code] ?? null) : null;
  },
  termYears: null,
  duplicateRule: 'superseded_original',
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['CALIFORNIA', 'CALIF', 'CAL', 'CA'],
  datasets: [CA_DATASET_ID],
  purposeClasses: CA_PURPOSE_CLASSES,
  payeeEntityClasses: CA_PAYEE_ENTITY_CLASSES,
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

/** The export's `M/D/YYYY h:mm:ss AM` as `YYYY-MM-DD`; null for an empty field or one that is not a real date. */
export function parseCaDate(text: string): string | null {
  const match = SOURCE_DATE.exec(text.trim());
  if (match === null) {
    return null;
  }
  const iso = `${match[3] ?? ''}-${(match[1] ?? '').padStart(2, '0')}-${(match[2] ?? '').padStart(2, '0')}`;
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

/** A table's column positions; the first named column the header lacks, or null. */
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

/**
 * One cover row's facts, when it is a chamber or statewide candidate's Form 460; the name is the
 * candidate's as filed.
 */
export type CaCover = {
  readonly filingId: string;
  readonly amend: number;
  readonly filerId: string;
  readonly officeText: string;
  readonly district: string | null;
  readonly candidateName: string;
  readonly from: string | null;
  readonly thru: string | null;
};

/** A Form 460 filing at its latest amendment: its listed cover, or null when that amendment is not one. */
type Amended = { readonly amend: number; readonly cover: CaCover | null };

export type CoverOutcome =
  | { kind: 'cover'; cover: CaCover }
  | { kind: 'other'; filingId: string; amend: number }
  | { kind: 'skip' }
  | { kind: 'drop'; reason: string };

/**
 * One cover row: a form other than the Form 460 is skipped; a row whose filing or amendment id is
 * unreadable is dropped; a Form 460 cover of a candidate's own committee for an Assembly or Senate
 * seat or a statewide office is a cover, named by the cover's candidate columns (the filer's own
 * name only when the candidate files as the filer), never by the committee's name; any other Form
 * 460 is `other`.
 */
export function parseCaCover(record: readonly string[], cols: Columns): CoverOutcome {
  if (cell(record, cols.at('FORM_TYPE')).toUpperCase() !== CA_COVER_FORM) {
    return { kind: 'skip' };
  }
  const filingId = cell(record, cols.at('FILING_ID'));
  const amendText = cell(record, cols.at('AMEND_ID'));
  if (!FILING_ID.test(filingId) || !AMEND_ID.test(amendText)) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  const amend = Number.parseInt(amendText, 10);
  const entity = cell(record, cols.at('ENTITY_CD')).toUpperCase();
  const office = cell(record, cols.at('OFFICE_CD')).toUpperCase();
  const filerId = cell(record, cols.at('FILER_ID'));
  if (!CA_CANDIDATE_ENTITIES.includes(entity) || !caListedOffice(office)) {
    return { kind: 'other', filingId, amend };
  }
  let name = joinNameColumns({
    first: optional(record, cols.at('CAND_NAMF')),
    middle: null,
    last: optional(record, cols.at('CAND_NAML')),
    suffix: optional(record, cols.at('CAND_NAMS')),
  });
  if (name === null && entity === 'CAO') {
    name = joinNameColumns({
      first: optional(record, cols.at('FILER_NAMF')),
      middle: null,
      last: optional(record, cols.at('FILER_NAML')),
      suffix: null,
    });
  }
  if (name === null || !FILING_ID.test(filerId)) {
    return { kind: 'drop', reason: name === null ? 'cover_unnamed' : 'filer_id_invalid' };
  }
  return {
    kind: 'cover',
    cover: {
      filingId,
      amend,
      filerId,
      officeText: office,
      district: optional(record, cols.at('DIST_NO')),
      candidateName: name,
      from: parseCaDate(cell(record, cols.at('FROM_DATE'))),
      thru: parseCaDate(cell(record, cols.at('THRU_DATE'))),
    },
  };
}

/** Each Form 460 filing's latest amendment, its listed cover or null, from the cover outcomes in file order. */
export function latestCovers(outcomes: Iterable<CoverOutcome>): Map<string, Amended> {
  const filings = new Map<string, Amended>();
  for (const outcome of outcomes) {
    let filingId: string;
    let next: Amended;
    if (outcome.kind === 'cover') {
      filingId = outcome.cover.filingId;
      next = { amend: outcome.cover.amend, cover: outcome.cover };
    } else if (outcome.kind === 'other') {
      filingId = outcome.filingId;
      next = { amend: outcome.amend, cover: null };
    } else {
      continue;
    }
    const seen = filings.get(filingId);
    if (seen === undefined || next.amend > seen.amend) {
      filings.set(filingId, next);
    }
  }
  return filings;
}

/** One filing of the index: its filer, latest amendment and covered period. */
export type CaFiling = {
  readonly filerId: string;
  readonly amend: number;
  readonly from: string | null;
  readonly thru: string | null;
};

/** True when cover `a` is newer than `b`: a later period end, then a greater filing id. */
function newerCover(a: CaCover, b: CaCover): boolean {
  const at = a.thru ?? '';
  const bt = b.thru ?? '';
  if (at !== bt) {
    return at > bt;
  }
  return idOrder(a.filingId, b.filingId) > 0;
}

/**
 * The filers and the filings index of the latest covers: one filer per FILER_ID whose seat is its
 * newest filing's office and district, named by the candidate name its filings carry most (the
 * newest on a tie). Ascending `filerId`.
 */
export function caFilersOf(filings: ReadonlyMap<string, Amended>): {
  filers: StateFiler[];
  index: Map<string, CaFiling>;
  variants: number;
} {
  const byFiler = new Map<string, CaCover[]>();
  const index = new Map<string, CaFiling>();
  for (const [filingId, filing] of filings) {
    const cover = filing.cover;
    if (cover === null) {
      continue;
    }
    index.set(filingId, {
      filerId: cover.filerId,
      amend: filing.amend,
      from: cover.from,
      thru: cover.thru,
    });
    const list = byFiler.get(cover.filerId) ?? [];
    list.push(cover);
    byFiler.set(cover.filerId, list);
  }
  const filers: StateFiler[] = [];
  let variants = 0;
  for (const [filerId, covers] of byFiler) {
    let newest = covers[0];
    for (const cover of covers) {
      if (newest === undefined || newerCover(cover, newest)) {
        newest = cover;
      }
    }
    if (newest === undefined) {
      continue;
    }
    const names = new Map<string, number>();
    for (const cover of covers) {
      names.set(cover.candidateName, (names.get(cover.candidateName) ?? 0) + 1);
    }
    variants += names.size - 1;
    let name = newest.candidateName;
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
      district: newest.district,
      candidateName: name,
      electionYear: null,
    });
  }
  filers.sort((a, b) => idOrder(a.filerId, b.filerId));
  return { filers, index, variants };
}

/** What the row parser classifies with: the run's classifier and the columns it may read. */
export type CaReader = { readonly classifier: StateClassifier; readonly readable: CaReadable };

export type CaRowOutcome =
  | {
      kind: 'named';
      filingId: string;
      amend: number;
      row: StateContributionRow;
      /** True when the filed name looked like a person's or an address and was withheld. */
      nameWithheld: boolean;
    }
  | {
      kind: 'individual';
      filingId: string;
      amend: number;
      filerId: string;
      date: string;
      amountCents: number;
      contributorClass: string;
      category: CategoryResult;
      /** False for an unclassified row: summed with no category and never classified. */
      classified: boolean;
      contributor: ContributorHash | null;
      counted: boolean;
    }
  | { kind: 'drop'; filingId: string; amend: number; reason: string }
  | { kind: 'invalid' }
  | { kind: 'skip' };

/** True for a Schedule A row that is not a memo entry and files the transfer type. */
function isTransfer(record: readonly string[], cols: Columns): boolean {
  return (
    cell(record, cols.at('FORM_TYPE')).toUpperCase() === CA_RECEIPT_SCHEDULE &&
    cell(record, cols.at('MEMO_CODE')) === '' &&
    cell(record, cols.at('TRAN_TYPE')).toUpperCase() === CA_TRANSFER_TYPE
  );
}

/** A transfer in on a wanted filing, whatever its date: Form 460 line 1 counts it, the rows do not. */
export type CaTransfer = {
  readonly filingId: string;
  readonly amend: number;
  /** True when the row is dated in the window, so the window's read dropped it. */
  readonly inWindow: boolean;
};

/** The transfer in a receipts row of a wanted filing records, or null for any other row. */
export function caTransferOf(
  record: readonly string[],
  cols: Columns,
  window: StateWindow,
  filings: ReadonlyMap<string, CaFiling>,
): CaTransfer | null {
  const filingId = cell(record, cols.at('FILING_ID'));
  if (!filings.has(filingId) || !isTransfer(record, cols)) {
    return null;
  }
  const amendText = cell(record, cols.at('AMEND_ID'));
  if (!AMEND_ID.test(amendText)) {
    return null;
  }
  const date = parseCaDate(cell(record, cols.at('RCPT_DATE')));
  return {
    filingId,
    amend: Number.parseInt(amendText, 10),
    inWindow: date !== null && date >= window.from && date <= window.to,
  };
}

/**
 * The organisation's name a non-individual row files in its last-name column, or null when that
 * column holds an address, a phone number or an email (`looksPersonal`) or the row also fills the
 * first-name column, which only a person's name does: such a name is never yielded or classified.
 */
function organisationNameOf(
  record: readonly string[],
  cols: Columns,
): { name: string | null; withheld: boolean } {
  const filed = optional(record, cols.at('CTRIB_NAML'));
  if (filed === null) {
    return { name: null, withheld: false };
  }
  if (looksPersonal(filed) || optional(record, cols.at(CA_COUNT_COLUMNS.first)) !== null) {
    return { name: null, withheld: true };
  }
  return { name: filed, withheld: false };
}

/**
 * One receipts row of a wanted filing: a row dated outside the window is skipped; in the window,
 * another schedule's row, a memo entry and a transfer in are dropped; an organisation's or party's
 * row is named with the classifier's proposal, the name taken from the last-name column, which
 * holds a non-individual contributor's name (withheld, unclassified, when it looks like a person's
 * name or an address); an individual's is a total's part with no name: its name and ZIP code hashed
 * and its employer and occupation classified here, then dropped; a row that files no class is a
 * total's part with no category; any other class is yielded with no name, so the run reports the
 * code. The amendment rule is applied by the caller.
 */
export function parseCaReceipt(
  record: readonly string[],
  cols: Columns,
  window: StateWindow,
  filings: ReadonlyMap<string, CaFiling>,
  reader: CaReader = { classifier: unclassifiedStateClassifier(), readable: NOTHING_READABLE },
): CaRowOutcome {
  const filingId = cell(record, cols.at('FILING_ID'));
  const filing = filings.get(filingId);
  if (filing === undefined) {
    return { kind: 'skip' };
  }
  const amendText = cell(record, cols.at('AMEND_ID'));
  if (!AMEND_ID.test(amendText)) {
    return { kind: 'invalid' };
  }
  const amend = Number.parseInt(amendText, 10);
  const date = parseCaDate(cell(record, cols.at('RCPT_DATE')));
  if (date === null) {
    return { kind: 'drop', filingId, amend, reason: 'row_invalid' };
  }
  if (date < window.from || date > window.to) {
    return { kind: 'skip' };
  }
  if (cell(record, cols.at('FORM_TYPE')).toUpperCase() !== CA_RECEIPT_SCHEDULE) {
    return { kind: 'drop', filingId, amend, reason: 'schedule_other' };
  }
  if (cell(record, cols.at('MEMO_CODE')) !== '') {
    return { kind: 'drop', filingId, amend, reason: 'memo' };
  }
  if (isTransfer(record, cols)) {
    return { kind: 'drop', filingId, amend, reason: 'transfer' };
  }
  const amountCents = centsOf(cell(record, cols.at('AMOUNT')));
  if (amountCents === null) {
    return { kind: 'drop', filingId, amend, reason: 'row_invalid' };
  }
  const contributorClass = cell(record, cols.at('ENTITY_CD'));
  const category = Object.hasOwn(CLASSES, contributorClass) ? CLASSES[contributorClass] : undefined;
  if (category === 'unclassified') {
    return {
      kind: 'individual',
      filingId,
      amend,
      filerId: filing.filerId,
      date,
      amountCents,
      contributorClass,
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
        optional(record, cols.at(CA_COUNT_COLUMNS.first)),
        optional(record, cols.at(CA_COUNT_COLUMNS.last)),
      ]
        .filter((part): part is string => part !== null)
        .join(' ');
      contributor =
        name === '' ? null : classifier.hash(name, optional(record, cols.at(CA_COUNT_COLUMNS.zip)));
    }
    const result = classifier.classify(
      {
        kind: 'individual',
        employer: readable.employer ? optional(record, cols.at(CA_TEXT_COLUMNS.employer)) : null,
        occupation: readable.occupation
          ? optional(record, cols.at(CA_TEXT_COLUMNS.occupation))
          : null,
      },
      contributor,
      amountCents,
    );
    return {
      kind: 'individual',
      filingId,
      amend,
      filerId: filing.filerId,
      date,
      amountCents,
      contributorClass,
      category: result,
      classified: true,
      contributor,
      counted: readable.count,
    };
  }
  let organisationName: string | null = null;
  let nameWithheld = false;
  if (category === 'organisation' || category === 'party_caucus') {
    const filed = organisationNameOf(record, cols);
    organisationName = filed.name;
    nameWithheld = filed.withheld;
  }
  return {
    kind: 'named',
    filingId,
    amend,
    nameWithheld,
    row: {
      filerId: filing.filerId,
      reportId: filingId,
      date,
      amountCents,
      contributorClass,
      organisationName,
      industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
      contributorsCapped: null,
    },
  };
}

/** One summary line of a wanted filing, or null for a line the adapter does not read. */
export type CaSummaryLine = {
  readonly filingId: string;
  readonly amend: number;
  readonly kind: 'contributions' | 'unitemised';
  readonly cents: number | null;
};

export function parseCaSummary(
  record: readonly string[],
  cols: Columns,
  filings: ReadonlyMap<string, CaFiling>,
): CaSummaryLine | null {
  const filingId = cell(record, cols.at('FILING_ID'));
  if (!filings.has(filingId)) {
    return null;
  }
  const form = cell(record, cols.at('FORM_TYPE')).toUpperCase();
  const line = cell(record, cols.at('LINE_ITEM'));
  let kind: CaSummaryLine['kind'];
  if (form === CA_SUMMARY_CONTRIBUTIONS.form && line === CA_SUMMARY_CONTRIBUTIONS.line) {
    kind = 'contributions';
  } else if (
    CA_SUMMARY_UNITEMISED !== null &&
    form === CA_SUMMARY_UNITEMISED.form &&
    line === CA_SUMMARY_UNITEMISED.line
  ) {
    kind = 'unitemised';
  } else {
    return null;
  }
  const amendText = cell(record, cols.at('AMEND_ID'));
  if (!AMEND_ID.test(amendText)) {
    return null;
  }
  return {
    filingId,
    amend: Number.parseInt(amendText, 10),
    kind,
    cents: centsOf(cell(record, cols.at('AMOUNT_A'))),
  };
}

/** Why a filer's summaries were not offered for a window, with the filers withheld for each. */
export type CaSummariesWithheld = Readonly<Record<string, number>>;

/**
 * The filers whose summaries a window withholds (D-944): a filer with a transfer in on a filing at
 * its latest amendment, the transfer dated in the window or its filing's period ending in it.
 * Form 460 line 1 counts the transfer and the rows do not, so the two would not count the same
 * money.
 */
function transferFilers(
  transfers: readonly CaTransfer[],
  filings: ReadonlyMap<string, CaFiling>,
  window: StateWindow,
  latest: (filingId: string) => number,
): Set<string> {
  const out = new Set<string>();
  for (const transfer of transfers) {
    const filing = filings.get(transfer.filingId);
    if (filing === undefined || transfer.amend < latest(transfer.filingId)) {
      continue;
    }
    const endsIn = filing.thru !== null && filing.thru >= window.from && filing.thru <= window.to;
    if (transfer.inWindow || endsIn) {
      out.add(filing.filerId);
    }
  }
  return out;
}

/**
 * The window's report summaries: per filing of the index whose period ends in the window, at the
 * filing's latest amendment (the greatest of the cover's and every line's), the contributions
 * line and, when the filing states one, its unitemised line. A filing with no readable
 * contributions line at that amendment yields nothing. A filer with a transfer in that the rows
 * dropped (`transferFilers`) yields none, counted under `transfer`. Ascending report id.
 */
export function caSummariesOf(
  lines: readonly CaSummaryLine[],
  filings: ReadonlyMap<string, CaFiling>,
  window: StateWindow,
  latest: (filingId: string) => number,
  transfers: readonly CaTransfer[] = [],
): { rows: StateSummaryRow[]; withheld: CaSummariesWithheld } {
  const at = new Map<string, { contributions: number | null; unitemised: number | null }>();
  for (const line of lines) {
    if (line.amend !== latest(line.filingId) || line.cents === null) {
      continue;
    }
    const entry = at.get(line.filingId) ?? { contributions: null, unitemised: null };
    if (line.kind === 'contributions') {
      entry.contributions = line.cents;
    } else {
      entry.unitemised = line.cents;
    }
    at.set(line.filingId, entry);
  }
  const wanted = new Set(window.filerIds);
  const withheldFilers = transferFilers(transfers, filings, window, latest);
  const rows: StateSummaryRow[] = [];
  for (const [filingId, entry] of [...at].sort(([a], [b]) => idOrder(a, b))) {
    const filing = filings.get(filingId);
    if (
      filing === undefined ||
      entry.contributions === null ||
      !wanted.has(filing.filerId) ||
      withheldFilers.has(filing.filerId) ||
      filing.from === null ||
      filing.thru === null ||
      filing.thru < window.from ||
      filing.thru > window.to ||
      filing.from > filing.thru
    ) {
      continue;
    }
    rows.push({
      filerId: filing.filerId,
      reportId: filingId,
      periodFrom: filing.from,
      periodTo: filing.thru,
      contributionsCents: entry.contributions,
      unitemisedCents: entry.unitemised,
    });
  }
  const withheld = [...withheldFilers].filter((filerId) => wanted.has(filerId)).length;
  return { rows, withheld: withheld === 0 ? {} : { transfer: withheld } };
}

// ---------------------------------------------------------------------------------------------
// Expenditures and the payments line (PIPE-money-state step 4b)

export type CaExpenseOutcome =
  | {
      kind: 'row';
      filingId: string;
      amend: number;
      row: StateExpenditureRow;
      /** True when the row's date or amount cannot be read. */
      unreadable: boolean;
    }
  | { kind: 'drop'; filingId: string; amend: number; reason: string }
  | { kind: 'invalid' }
  | { kind: 'skip' };

/**
 * The payee of an expenditures row as the run's payee test reads it. A row whose entity code is an
 * organisation's is named by its last-name column, unless a first name is filed on it: then it is
 * a person's row and yields no entity code, so it can never be named. Every other row yields the
 * person's name and ZIP code, which the run only hashes for its distinct count (A1b).
 */
function caPayee(
  record: readonly string[],
  cols: Columns,
): Pick<StateExpenditureRow, 'payeeName' | 'payeeEntityCode' | 'payeeZip'> {
  const code = optional(record, cols.at('ENTITY_CD'));
  const first = optional(record, cols.at('PAYEE_NAMF'));
  const last = optional(record, cols.at('PAYEE_NAML'));
  const zip = optional(record, cols.at('PAYEE_ZIP4'));
  const personal = [first, last].filter((part): part is string => part !== null).join(' ');
  const organisation =
    code !== null &&
    Object.hasOwn(CA_PAYEE_ENTITY_CLASSES, code) &&
    CA_PAYEE_ENTITY_CLASSES[code] === 'organisation';
  if (organisation && first === null) {
    return { payeeName: last, payeeEntityCode: code, payeeZip: zip };
  }
  return {
    payeeName: personal === '' ? null : personal,
    payeeEntityCode: organisation ? null : code,
    payeeZip: zip,
  };
}

/**
 * One expenditures row of a wanted filing: another schedule's row and a memo entry are dropped; a
 * Schedule E payment is a row with its code, its description (for the purpose lookup only) and its
 * payee (for the payee test only), dated as filed or, when filed without a date, by its filing's
 * period end. A row whose date or amount still cannot be read is yielded marked unreadable (its
 * date empty, or its amount not a number). The amendment rule and the window are applied by the
 * caller.
 */
export function parseCaExpense(
  record: readonly string[],
  cols: Columns,
  filings: ReadonlyMap<string, CaFiling>,
): CaExpenseOutcome {
  const filingId = cell(record, cols.at('FILING_ID'));
  const filing = filings.get(filingId);
  if (filing === undefined) {
    return { kind: 'skip' };
  }
  const amendText = cell(record, cols.at('AMEND_ID'));
  if (!AMEND_ID.test(amendText)) {
    return { kind: 'invalid' };
  }
  const amend = Number.parseInt(amendText, 10);
  if (cell(record, cols.at('FORM_TYPE')).toUpperCase() !== CA_EXPENSE_SCHEDULE) {
    return { kind: 'drop', filingId, amend, reason: 'expense_schedule_other' };
  }
  if (cell(record, cols.at('MEMO_CODE')) !== '') {
    return { kind: 'drop', filingId, amend, reason: 'expense_memo' };
  }
  const dateText = cell(record, cols.at('EXPN_DATE'));
  const date = dateText === '' ? filing.thru : parseCaDate(dateText);
  const amountCents = centsOf(cell(record, cols.at('AMOUNT')));
  return {
    kind: 'row',
    filingId,
    amend,
    unreadable: date === null || amountCents === null,
    row: {
      filerId: filing.filerId,
      reportId: filingId,
      date: date ?? '',
      amountCents: amountCents ?? Number.NaN,
      purposeCode: optional(record, cols.at('EXPN_CODE')),
      purposeText: optional(record, cols.at('EXPN_DSCR')),
      ...caPayee(record, cols),
    },
  };
}

/** One filing's Form 460 payments line (line 6), or null for any other summary line. */
export type CaPaymentsLine = {
  readonly filingId: string;
  readonly amend: number;
  readonly cents: number | null;
};

export function parseCaPaymentsLine(
  record: readonly string[],
  cols: Columns,
  filings: ReadonlyMap<string, CaFiling>,
): CaPaymentsLine | null {
  const filingId = cell(record, cols.at('FILING_ID'));
  if (
    !filings.has(filingId) ||
    cell(record, cols.at('FORM_TYPE')).toUpperCase() !== CA_SUMMARY_PAYMENTS.form ||
    cell(record, cols.at('LINE_ITEM')) !== CA_SUMMARY_PAYMENTS.line
  ) {
    return null;
  }
  const amendText = cell(record, cols.at('AMEND_ID'));
  if (!AMEND_ID.test(amendText)) {
    return null;
  }
  return {
    filingId,
    amend: Number.parseInt(amendText, 10),
    cents: centsOf(cell(record, cols.at('AMOUNT_A'))),
  };
}

/** A window's expenditures and their filings' payments lines, with the reasons rows were left out. */
export type CaSpending = {
  readonly rows: StateExpenditureRow[];
  readonly totals: StateExpenditureTotal[];
  readonly dropped: Record<string, number>;
  readonly superseded: number;
  readonly unreadable: number;
  /** Filers whose payments lines were not offered, since they would not count the rows read. */
  readonly withheld: number;
};

function inWindowDate(date: string | null, window: StateWindow): boolean {
  return date !== null && date >= window.from && date <= window.to;
}

/**
 * The window's spending from a stream's expenditures and payments lines: each filing's rows at its
 * latest amendment (every other amendment's counted as superseded), dated in the window; and per
 * filer, each filing ending in the window with its payments line at the latest amendment (not a
 * number when the line is missing or unreadable on a filing whose rows were read, so the run offers
 * none). A filer's lines are offered only when they count the same payments as the rows read: no
 * row read lies on a filing ending outside the window, and no filing summed holds a row dated
 * outside it.
 */
export function caSpendingOf(
  outcomes: readonly Exclude<CaExpenseOutcome, { kind: 'invalid' } | { kind: 'skip' }>[],
  lines: readonly CaPaymentsLine[],
  filings: ReadonlyMap<string, CaFiling>,
  window: StateWindow,
  latest: (filingId: string) => number,
): CaSpending {
  const rows: StateExpenditureRow[] = [];
  const dropped: Record<string, number> = {};
  let superseded = 0;
  let unreadable = 0;
  const kept = new Set<string>();
  const datedOutside = new Set<string>();
  for (const outcome of outcomes) {
    if (outcome.amend < latest(outcome.filingId)) {
      superseded += 1;
      continue;
    }
    if (outcome.kind === 'drop') {
      bump(dropped, outcome.reason);
      continue;
    }
    if (outcome.row.date !== '' && !inWindowDate(outcome.row.date, window)) {
      datedOutside.add(outcome.filingId);
      continue;
    }
    if (outcome.unreadable) unreadable += 1;
    kept.add(outcome.filingId);
    rows.push(outcome.row);
  }
  const payments = new Map<string, number | null>();
  for (const line of lines) {
    if (line.amend === latest(line.filingId)) {
      payments.set(line.filingId, line.cents);
    }
  }
  const wanted = new Set(window.filerIds);
  const byFiler = new Map<string, string[]>();
  for (const [filingId, filing] of filings) {
    if (!wanted.has(filing.filerId)) continue;
    const list = byFiler.get(filing.filerId) ?? [];
    list.push(filingId);
    byFiler.set(filing.filerId, list);
  }
  const totals: StateExpenditureTotal[] = [];
  let withheld = 0;
  for (const filerId of [...byFiler.keys()].sort(idOrder)) {
    const list = (byFiler.get(filerId) ?? []).sort(idOrder);
    const summed = list.filter((id) => inWindowDate(filings.get(id)?.thru ?? null, window));
    const mismatched =
      list.some((id) => kept.has(id) && !inWindowDate(filings.get(id)?.thru ?? null, window)) ||
      summed.some((id) => datedOutside.has(id));
    if (mismatched) {
      withheld += 1;
      continue;
    }
    for (const filingId of summed) {
      const line = payments.get(filingId);
      if (line === undefined && !kept.has(filingId)) continue;
      totals.push({
        filerId,
        reportId: filingId,
        periodTo: filings.get(filingId)?.thru ?? '',
        totalCents: line ?? Number.NaN,
      });
    }
  }
  return { rows, totals, dropped, superseded, unreadable, withheld };
}

// ---------------------------------------------------------------------------------------------
// Streaming the zip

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
export async function readCaZip(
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
      return new CaSourceRefused(CA_DATASET_ID, result.reason);
    case 'challenge':
      return new CaSourceRefused(CA_DATASET_ID, 'challenge');
    case 'error':
      return new CaFetchFailed(result.reason);
    case 'not_modified':
      return new CaFetchFailed('not_modified');
  }
}

export type CaAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
};

type CaCalaccessAdapter = StateMoneyAdapter &
  Required<Pick<StateMoneyAdapter, 'expenditures' | 'expenditureTotals'>> & {
    report(): AdapterReport;
  };

/** What one stream gave of a window's spending, kept until both its rows and totals are served. */
type SpendRead = {
  readonly rows: StateExpenditureRow[];
  readonly totals: StateExpenditureTotal[];
  rowsServed: boolean;
  totalsServed: boolean;
};

/** A member reader of one pass: it reads the member and returns the column its header lacked, or null. */
type MemberReader = (open: () => Readable) => Promise<string | null>;

/** A buffered receipts outcome of a wanted filing, decided once the filing's latest amendment is known. */
type Pending = Exclude<CaRowOutcome, { kind: 'invalid' } | { kind: 'skip' }>;

function windowKey(window: StateWindow): string {
  return `${window.rule}|${String(window.cycle)}|${window.from}|${window.to}|${window.chamber ?? ''}|${window.filerIds.join(',')}`;
}

/** One fresh `ca-calaccess` adapter: it remembers its filings index, header checks and counts. */
export function makeCaCalaccessAdapter(deps: CaAdapterDeps = {}): CaCalaccessAdapter {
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
  let covers: { filers: StateFiler[]; index: Map<string, CaFiling> } | null = null;
  /** The summaries a contributions pass read with the receipts, by window. */
  const summaryCache = new Map<string, StateSummaryRow[]>();
  /** The expenditures and payments lines a contributions pass read with the receipts, by window. */
  const spendCache = new Map<string, SpendRead>();

  const sourceEntry = (): Promise<SourceEntry | null> => {
    entry ??= loadRegister().then((all) => all.find((item) => item.id === CA_DATASET_ID) ?? null);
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
        ctx.log.info('ca_calaccess.fields_unrecorded', { dataset: CA_DATASET_ID, file: member });
      }
      return;
    }
    const listed = new Set(recorded);
    for (const column of columns) {
      if (!listed.has(column)) {
        throw new CaFieldsChanged(CA_DATASET_ID, column);
      }
    }
  };

  /**
   * One stream of the zip through the fetcher, reading the named members in whatever order the
   * zip holds them and stopping once each was read; nothing is stored.
   */
  const stream = async (
    ctx: RunContext,
    readers: ReadonlyMap<string, MemberReader>,
  ): Promise<{ entries: number }> => {
    today = ctx.today;
    requests += 1;
    const failure: { error: Error | null } = { error: null };
    const read = new Set<string>();
    let entries = 0;
    const result = await ctx.fetcher.stream(
      { url: CA_CALACCESS_ZIP, class: 'dataset', maxBytes: CA_ZIP_MAX_BYTES },
      async (body, meta) => {
        if (meta.status < 200 || meta.status > 299) {
          failure.error = new CaFetchFailed(`status ${String(meta.status)}`);
          return 'abort';
        }
        edition ??= headerDate(meta.lastModified);
        try {
          const outcome = await readCaZip(body, async (name, open) => {
            const reader = readers.get(name);
            if (reader === undefined) {
              return 'skip';
            }
            const missing = await reader(open);
            if (missing !== null) {
              failure.error = new CaFieldsChanged(CA_DATASET_ID, missing);
              return 'stop';
            }
            read.add(name);
            return read.size === readers.size ? 'stop' : 'consume';
          });
          entries = outcome.entries;
          return outcome.stopped ? 'abort' : 'done';
        } catch (error) {
          failure.error = error instanceof Error ? error : new CaFetchFailed('consumer');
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
      throw new CaFetchFailed(`status ${String(result.status)}`);
    }
    if (read.size !== readers.size) {
      throw new CaCalaccessError('member_missing');
    }
    return { entries };
  };

  const readCovers = async (
    ctx: RunContext,
  ): Promise<{ filers: StateFiler[]; index: Map<string, CaFiling> }> => {
    if (covers !== null) {
      return covers;
    }
    await checkRecorded(ctx, CA_COVER_MEMBER, CA_COVER_COLUMNS);
    const started = performance.now();
    const counts: TsvCounts = { malformed: 0 };
    const outcomes: CoverOutcome[] = [];
    let rows = 0;
    const { entries } = await stream(
      ctx,
      new Map<string, MemberReader>([
        [
          CA_COVER_MEMBER,
          async (open) => {
            let cols: Columns | null = null;
            return readMember(
              open(),
              counts,
              (header) => {
                cols = columnsOf(header, CA_COVER_COLUMNS);
                return cols.missing;
              },
              (record) => {
                if (cols === null) {
                  return;
                }
                rows += 1;
                const outcome = parseCaCover(record, cols);
                if (outcome.kind === 'drop') {
                  bump(dropped, outcome.reason);
                } else if (outcome.kind !== 'skip') {
                  outcomes.push(outcome);
                }
              },
            );
          },
        ],
      ]),
    );
    bump(dropped, 'malformed_line', counts.malformed);
    const built = caFilersOf(latestCovers(outcomes));
    covers = { filers: built.filers, index: built.index };
    ctx.log.info('ca_calaccess.pass', {
      dataset: CA_DATASET_ID,
      entries,
      members: 1,
      rows_read: rows,
      seconds: Math.round((performance.now() - started) / 1000),
    });
    ctx.log.info('ca_calaccess.filers', {
      filers: built.filers.length,
      filings: built.index.size,
      variants: built.variants,
    });
    return covers;
  };

  /** The reader of the expenditures member: each wanted filing's rows, and the amendments seen. */
  const expenseReader =
    (
      filings: ReadonlyMap<string, CaFiling>,
      counts: TsvCounts,
      into: Exclude<CaExpenseOutcome, { kind: 'invalid' } | { kind: 'skip' }>[],
      see: (filingId: string, amend: number) => void,
    ): MemberReader =>
    async (open) => {
      let cols: Columns | null = null;
      return readMember(
        open(),
        counts,
        (header) => {
          cols = columnsOf(header, CA_EXPENSE_COLUMNS);
          return cols.missing;
        },
        (record) => {
          if (cols === null) {
            return;
          }
          const outcome = parseCaExpense(record, cols, filings);
          if (outcome.kind === 'skip') {
            return;
          }
          if (outcome.kind === 'invalid') {
            bump(dropped, 'expense_row_invalid');
            return;
          }
          see(outcome.filingId, outcome.amend);
          into.push(outcome);
        },
      );
    };

  /** Ends a stream's spending read: its counts reported and the window's read kept for serving. */
  const keepSpending = (ctx: RunContext, window: StateWindow, spending: CaSpending): SpendRead => {
    for (const [reason, count] of Object.entries(spending.dropped)) {
      bump(dropped, reason, count);
    }
    bump(dropped, 'expense_superseded', spending.superseded);
    ctx.log.info('ca_calaccess.expenditures', {
      dataset: CA_DATASET_ID,
      cycle: window.cycle,
      rows_kept: spending.rows.length,
      rows_unreadable: spending.unreadable,
      totals: spending.totals.length,
      totals_withheld: spending.withheld,
    });
    const read: SpendRead = {
      rows: spending.rows,
      totals: spending.totals,
      rowsServed: false,
      totalsServed: false,
    };
    spendCache.set(windowKey(window), read);
    return read;
  };

  /** The receipts of the window's filings, and their summaries in the same stream. */
  const readWindow = async (
    ctx: RunContext,
    window: StateWindow,
  ): Promise<{ named: StateContributionRow[]; individuals: StateContributionRow[] }> => {
    const { index } = await readCovers(ctx);
    await checkRecorded(ctx, CA_RECEIPTS_MEMBER, CA_RECEIPT_COLUMNS);
    await checkRecorded(ctx, CA_SUMMARY_MEMBER, CA_SUMMARY_COLUMNS);
    await checkRecorded(ctx, CA_EXPENSE_MEMBER, CA_EXPENSE_COLUMNS);
    const recorded = await recordedColumns(CA_RECEIPTS_MEMBER);
    const wanted = new Set(window.filerIds);
    const filings = new Map<string, CaFiling>();
    for (const [filingId, filing] of index) {
      if (wanted.has(filing.filerId)) {
        filings.set(filingId, filing);
      }
    }
    const started = performance.now();
    const counts: TsvCounts = { malformed: 0 };
    const pending: Pending[] = [];
    const lines: CaSummaryLine[] = [];
    const transfers: CaTransfer[] = [];
    const seenAmend = new Map<string, number>();
    const see = (filingId: string, amend: number): void => {
      if (amend > (seenAmend.get(filingId) ?? -1)) {
        seenAmend.set(filingId, amend);
      }
    };
    const expenses: Exclude<CaExpenseOutcome, { kind: 'invalid' } | { kind: 'skip' }>[] = [];
    const payments: CaPaymentsLine[] = [];
    const spendAmend = new Map<string, number>();
    const seeSpend = (filingId: string, amend: number): void => {
      if (amend > (spendAmend.get(filingId) ?? -1)) {
        spendAmend.set(filingId, amend);
      }
    };
    let rows = 0;
    const { entries } = await stream(
      ctx,
      new Map<string, MemberReader>([
        [CA_EXPENSE_MEMBER, expenseReader(filings, counts, expenses, seeSpend)],
        [
          CA_RECEIPTS_MEMBER,
          async (open) => {
            let cols: Columns | null = null;
            let reader: CaReader = { classifier, readable: NOTHING_READABLE };
            return readMember(
              open(),
              counts,
              (header) => {
                cols = columnsOf(header, CA_RECEIPT_COLUMNS);
                reader = {
                  classifier,
                  readable: caReadable(
                    header.map((c) => c.trim()),
                    recorded,
                  ),
                };
                return cols.missing;
              },
              (record) => {
                if (cols === null) {
                  return;
                }
                const transfer = caTransferOf(record, cols, window, filings);
                if (transfer !== null) {
                  transfers.push(transfer);
                }
                const outcome = parseCaReceipt(record, cols, window, filings, reader);
                if (outcome.kind === 'skip') {
                  return;
                }
                rows += 1;
                if (outcome.kind === 'invalid') {
                  bump(dropped, 'row_invalid');
                  return;
                }
                see(outcome.filingId, outcome.amend);
                pending.push(outcome);
              },
            );
          },
        ],
        [
          CA_SUMMARY_MEMBER,
          async (open) => {
            let cols: Columns | null = null;
            return readMember(
              open(),
              counts,
              (header) => {
                cols = columnsOf(header, CA_SUMMARY_COLUMNS);
                return cols.missing;
              },
              (record) => {
                if (cols === null) {
                  return;
                }
                const line = parseCaSummary(record, cols, filings);
                if (line !== null) {
                  see(line.filingId, line.amend);
                  lines.push(line);
                }
                const paid = parseCaPaymentsLine(record, cols, filings);
                if (paid !== null) {
                  seeSpend(paid.filingId, paid.amend);
                  payments.push(paid);
                }
              },
            );
          },
        ],
      ]),
    );
    bump(dropped, 'malformed_line', counts.malformed);
    const latest = (filingId: string): number =>
      Math.max(filings.get(filingId)?.amend ?? -1, seenAmend.get(filingId) ?? -1);
    keepSpending(
      ctx,
      window,
      caSpendingOf(expenses, payments, filings, window, (filingId) =>
        Math.max(filings.get(filingId)?.amend ?? -1, spendAmend.get(filingId) ?? -1),
      ),
    );
    const named: StateContributionRow[] = [];
    const sums = new IndividualSums(tally, idOrder);
    for (const outcome of pending) {
      if (outcome.amend < latest(outcome.filingId)) {
        duplicatesRemoved += 1;
        bump(dropped, 'superseded_amendment');
        continue;
      }
      switch (outcome.kind) {
        case 'drop':
          bump(dropped, outcome.reason);
          break;
        case 'named':
          if (outcome.nameWithheld) {
            bump(dropped, 'organisation_name_personal');
          } else if (
            outcome.row.organisationName === null &&
            (CLASSES[outcome.row.contributorClass] === 'organisation' ||
              CLASSES[outcome.row.contributorClass] === 'party_caucus')
          ) {
            bump(dropped, 'entity_unnamed');
          }
          named.push(outcome.row);
          break;
        case 'individual':
          sums.add({
            filerId: outcome.filerId,
            contributorClass: outcome.contributorClass,
            reportId: outcome.filingId,
            date: outcome.date,
            amountCents: outcome.amountCents,
            category: outcome.category,
            classified: outcome.classified,
            contributor: outcome.contributor,
            counted: outcome.counted,
          });
          break;
      }
    }
    rowsRead += rows;
    const summaries = caSummariesOf(lines, filings, window, latest, transfers);
    summaryCache.set(windowKey(window), summaries.rows);
    ctx.log.info('ca_calaccess.pass', {
      dataset: CA_DATASET_ID,
      entries,
      members: 2,
      rows_read: rows,
      summary_lines: lines.length,
      summaries_withheld: summaries.withheld,
      seconds: Math.round((performance.now() - started) / 1000),
    });
    return { named, individuals: sums.rows() };
  };

  /**
   * The window's summaries alone, when no contributions pass read them: the summary lines, and the
   * receipts only for their transfers in, which withhold a filer's summaries.
   */
  const readSummaries = async (
    ctx: RunContext,
    window: StateWindow,
  ): Promise<StateSummaryRow[]> => {
    const { index } = await readCovers(ctx);
    await checkRecorded(ctx, CA_RECEIPTS_MEMBER, CA_RECEIPT_COLUMNS);
    await checkRecorded(ctx, CA_SUMMARY_MEMBER, CA_SUMMARY_COLUMNS);
    const wanted = new Set(window.filerIds);
    const filings = new Map<string, CaFiling>();
    for (const [filingId, filing] of index) {
      if (wanted.has(filing.filerId)) {
        filings.set(filingId, filing);
      }
    }
    const counts: TsvCounts = { malformed: 0 };
    const lines: CaSummaryLine[] = [];
    const transfers: CaTransfer[] = [];
    await stream(
      ctx,
      new Map<string, MemberReader>([
        [
          CA_RECEIPTS_MEMBER,
          async (open) => {
            let cols: Columns | null = null;
            return readMember(
              open(),
              counts,
              (header) => {
                cols = columnsOf(header, CA_RECEIPT_COLUMNS);
                return cols.missing;
              },
              (record) => {
                if (cols === null) {
                  return;
                }
                const transfer = caTransferOf(record, cols, window, filings);
                if (transfer !== null) {
                  transfers.push(transfer);
                }
              },
            );
          },
        ],
        [
          CA_SUMMARY_MEMBER,
          async (open) => {
            let cols: Columns | null = null;
            return readMember(
              open(),
              counts,
              (header) => {
                cols = columnsOf(header, CA_SUMMARY_COLUMNS);
                return cols.missing;
              },
              (record) => {
                if (cols === null) {
                  return;
                }
                const line = parseCaSummary(record, cols, filings);
                if (line !== null) {
                  lines.push(line);
                }
              },
            );
          },
        ],
      ]),
    );
    bump(dropped, 'malformed_line', counts.malformed);
    const seen = new Map<string, number>();
    for (const line of lines) {
      seen.set(line.filingId, Math.max(seen.get(line.filingId) ?? -1, line.amend));
    }
    const summaries = caSummariesOf(
      lines,
      filings,
      window,
      (filingId) => Math.max(filings.get(filingId)?.amend ?? -1, seen.get(filingId) ?? -1),
      transfers,
    );
    ctx.log.info('ca_calaccess.summaries', {
      dataset: CA_DATASET_ID,
      summaries: summaries.rows.length,
      summaries_withheld: summaries.withheld,
    });
    return summaries.rows;
  };

  /**
   * The window's expenditures and payments lines alone, when no contributions pass read them: one
   * more stream of the expenditures and summary members.
   */
  const readSpending = async (ctx: RunContext, window: StateWindow): Promise<SpendRead> => {
    const { index } = await readCovers(ctx);
    await checkRecorded(ctx, CA_SUMMARY_MEMBER, CA_SUMMARY_COLUMNS);
    await checkRecorded(ctx, CA_EXPENSE_MEMBER, CA_EXPENSE_COLUMNS);
    const wanted = new Set(window.filerIds);
    const filings = new Map<string, CaFiling>();
    for (const [filingId, filing] of index) {
      if (wanted.has(filing.filerId)) {
        filings.set(filingId, filing);
      }
    }
    const counts: TsvCounts = { malformed: 0 };
    const expenses: Exclude<CaExpenseOutcome, { kind: 'invalid' } | { kind: 'skip' }>[] = [];
    const payments: CaPaymentsLine[] = [];
    const spendAmend = new Map<string, number>();
    const seeSpend = (filingId: string, amend: number): void => {
      if (amend > (spendAmend.get(filingId) ?? -1)) {
        spendAmend.set(filingId, amend);
      }
    };
    await stream(
      ctx,
      new Map<string, MemberReader>([
        [CA_EXPENSE_MEMBER, expenseReader(filings, counts, expenses, seeSpend)],
        [
          CA_SUMMARY_MEMBER,
          async (open) => {
            let cols: Columns | null = null;
            return readMember(
              open(),
              counts,
              (header) => {
                cols = columnsOf(header, CA_SUMMARY_COLUMNS);
                return cols.missing;
              },
              (record) => {
                if (cols === null) {
                  return;
                }
                const paid = parseCaPaymentsLine(record, cols, filings);
                if (paid !== null) {
                  seeSpend(paid.filingId, paid.amend);
                  payments.push(paid);
                }
              },
            );
          },
        ],
      ]),
    );
    bump(dropped, 'malformed_line', counts.malformed);
    return keepSpending(
      ctx,
      window,
      caSpendingOf(expenses, payments, filings, window, (filingId) =>
        Math.max(filings.get(filingId)?.amend ?? -1, spendAmend.get(filingId) ?? -1),
      ),
    );
  };

  /** The window's spending read: the one a contributions pass kept, else one more stream. */
  const spendingOf = async (ctx: RunContext, window: StateWindow): Promise<SpendRead> => {
    if (window.rule !== 'two_year_dated') {
      throw new CaCalaccessError('window_rule_unsupported');
    }
    return spendCache.get(windowKey(window)) ?? (await readSpending(ctx, window));
  };

  /** Forgets a window's spending once both its rows and its totals have been served. */
  const release = (window: StateWindow, read: SpendRead): void => {
    if (read.rowsServed && read.totalsServed) {
      spendCache.delete(windowKey(window));
    }
  };

  const adapter: CaCalaccessAdapter = {
    id: 'ca-calaccess',
    state: 'CA',

    async *filers(ctx) {
      yield* (await readCovers(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new CaCalaccessError('window_rule_unsupported');
      }
      const { named, individuals } = await readWindow(ctx, window);
      yield* named;
      yield* individuals;
    },

    async *summaries(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new CaCalaccessError('window_rule_unsupported');
      }
      const key = windowKey(window);
      const cached = summaryCache.get(key);
      if (cached !== undefined) {
        summaryCache.delete(key);
        yield* cached;
        return;
      }
      yield* await readSummaries(ctx, window);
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

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        datasets[CA_DATASET_ID] = {
          edition: edition ?? today,
          downloaded_on: today,
          source_url: CA_CALACCESS_ZIP,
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

export const caCalaccessEntry: StateAdapterEntry = {
  id: 'ca-calaccess',
  state: 'CA',
  profile: caCalaccessProfile,
  create: (classifier) => makeCaCalaccessAdapter({ classifier }),
};
