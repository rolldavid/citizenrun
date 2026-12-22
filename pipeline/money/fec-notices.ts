// FEC Form 6 (48-hour contribution notices) and Form 24 (24- and 48-hour independent-expenditure
// notices), read from the posted `.fec` files of the e-filing feed so that late contributions and
// independent expenditures are known on the day they are filed. A notice is counted only until the
// filer's next periodic report covers its date: from then on that report holds the same money.
//
// Form 6 itemises each contribution on an F65 line. Only the transaction id, the contributor's
// entity type, a giving committee's FEC id, the date and the amount are kept; every name, address,
// employer and occupation is dropped with its line (D-084, INV-75). Form 24 itemises on SE lines
// and becomes the same text-free notice rows the independent-expenditure file gives. A posted
// filing is held under `raw/fec-filings/` only while it is parsed (INV-86).
//
// `money-raw --notices` (D-945: daily for new electronic filings) keeps the three notice files in
// the raw output (`stage-out/s07-money-raw/US`), every other file of which it carries over; the
// weekly and backfill raw runs carry the notice files over in turn.
import { IsoDateSchema } from '@citizenrun/shared';
import { CycleSchema, FecCandidateIdSchema, FecCommitteeIdSchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext, StageId, StageModule, StageOutput } from '../lib/runner.ts';
import { StageOutputMissingError, readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import { readFilingsFeed } from '../sources/fec/rss.ts';
import type { FeedFiling } from '../sources/fec/rss.ts';
import { toCents, toIsoDate } from '../sources/fec-raw/amounts.ts';
import { amendmentOf, parseHdr } from '../sources/fec-raw/header.ts';
import { splitFields, splitLines } from '../sources/fec-raw/lines.ts';
import { fieldsFor, loadFecMapping } from '../sources/fec-raw/mapping.ts';
import type { FecMapping } from '../sources/fec-raw/mapping.ts';
import { positionOf } from './bulk-format.ts';
import { cycleOfDate } from './period.ts';
import { deletePostedFilings, fetchPostedFiling } from './posted.ts';
import { IeNoticeRowSchema } from './types.ts';
import type { FilingLogEntry, IeNoticeRow } from './types.ts';

// ---------------------------------------------------------------------------------------------
// Shapes

const FileNumber = z.int().min(1).max(99_999_999);
const Cents = z.int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const Code = z.string().min(1).max(20);

/** The entity types a Form 6 line may carry; any other value is read as null, never guessed. */
export const ENTITY_TYPES = ['CAN', 'CCM', 'COM', 'IND', 'ORG', 'PAC', 'PTY'] as const;
const ENTITY_TYPE_SET: ReadonlySet<string> = new Set(ENTITY_TYPES);
/** Entity types of a giving committee, whose FEC id is kept. A person's id is never kept. */
const COMMITTEE_ENTITY_TYPES: ReadonlySet<string> = new Set(['CCM', 'COM', 'PAC', 'PTY']);
const COMMITTEE_ID = /^C\d{8}$/;

/** One contribution of a Form 6 notice: ids, codes, the date and the amount, no text. */
export const ContributionNoticeRowSchema = z.strictObject({
  cycle: CycleSchema,
  committeeId: FecCommitteeIdSchema,
  candidateId: FecCandidateIdSchema.nullable(),
  entityType: z.enum(ENTITY_TYPES).nullable(),
  contributorCommitteeId: FecCommitteeIdSchema.nullable(),
  amountCents: Cents,
  date: IsoDateSchema,
  fileNumber: FileNumber,
  amendment: Code.nullable(),
  previousFileNumber: FileNumber.nullable(),
  transactionId: z.string().min(1).max(40).nullable(),
});
export type ContributionNoticeRow = z.infer<typeof ContributionNoticeRowSchema>;

/** What a run did with one notice filing of the feed. `unavailable` is tried again on the next run. */
export const NoticeFilingEntrySchema = z.strictObject({
  committeeId: FecCommitteeIdSchema,
  fileNumber: FileNumber,
  form: z.enum(['F6', 'F24']),
  amendment: z.enum(['N', 'A', 'T']),
  amendsFileNumber: FileNumber.nullable(),
  reportType: z.enum(['24', '48']).nullable(),
  filedOn: IsoDateSchema.nullable(),
  status: z.enum(['read', 'parse_error', 'filer_mismatch', 'unavailable']),
  reason: z.string().min(1).max(40).nullable(),
  rows: z.int().min(0),
});
export type NoticeFilingEntry = z.infer<typeof NoticeFilingEntrySchema>;

/** The notices held so far: every filing tried, and the rows of the filings read. */
export type NoticeOutput = {
  readonly filings: readonly NoticeFilingEntry[];
  readonly contributions: readonly ContributionNoticeRow[];
  readonly expenditures: readonly IeNoticeRow[];
};

/** The output files of the notices, by their names without `.ndjson.gz`. */
export const NOTICE_FILES = {
  filings: 'fec_notice_filings',
  contributions: 'fec_f6_notices',
  expenditures: 'fec_f24_notices',
} as const;

export const EMPTY_NOTICES: NoticeOutput = Object.freeze({
  filings: [],
  contributions: [],
  expenditures: [],
});

// ---------------------------------------------------------------------------------------------
// The feed

const F6_FORM = /^F6[NA]?$/;
const F24_FORM = /^F24[NA]?$/;

/** The notice form of a form code (`F6`, `F6N`, `F6A`, `F24`, `F24N`, `F24A`), else null. */
export function noticeFormOf(code: string): 'F6' | 'F24' | null {
  const form = code.trim().toUpperCase();
  if (F6_FORM.test(form)) return 'F6';
  if (F24_FORM.test(form)) return 'F24';
  return null;
}

/** The feed's Form 6 and Form 24 filings of committees, one per file number, oldest first. */
export function noticeFilingsOf(feed: readonly FeedFiling[]): FeedFiling[] {
  const byNumber = new Map<number, FeedFiling>();
  for (const filing of feed) {
    if (
      noticeFormOf(filing.formType) !== null &&
      FecCommitteeIdSchema.safeParse(filing.committeeId).success &&
      !byNumber.has(filing.fileNumber)
    ) {
      byNumber.set(filing.fileNumber, filing);
    }
  }
  return [...byNumber.values()].sort((a, b) => a.fileNumber - b.fileNumber);
}

// ---------------------------------------------------------------------------------------------
// The reader (pure)

export type NoticeSkips = {
  /** SE memo lines: the itemisation of a parent row, never counted twice. */
  memo: number;
  /** A line with neither its own date nor a filing date to give it a cycle. */
  undated: number;
  /** An SE line naming no valid candidate id. */
  noCandidate: number;
  /** An SE line whose side is not S or O. */
  badPosition: number;
  /** An SE line without the transaction id every notice row is keyed by. */
  noTransactionId: number;
};

export type NoticeFilingRead =
  | {
      readonly kind: 'ok';
      readonly form: 'F6' | 'F24';
      readonly filerCommitteeId: string;
      readonly amendment: 'N' | 'A' | 'T';
      readonly amendsFileNumber: number | null;
      readonly reportType: '24' | '48' | null;
      readonly candidateId: string | null;
      readonly contributions: readonly ContributionNoticeRow[];
      readonly expenditures: readonly IeNoticeRow[];
      readonly skipped: NoticeSkips;
    }
  | {
      readonly kind: 'error';
      readonly reason:
        | 'version_unsupported'
        | 'malformed_line'
        | 'mapping_missing'
        | 'amount_format'
        | 'not_a_notice';
      readonly line: number | null;
    };

type ReadError = Extract<NoticeFilingRead, { kind: 'error' }>;

class NoticeLineError extends Error {
  readonly reason: ReadError['reason'];
  readonly line: number;

  constructor(reason: ReadError['reason'], line: number) {
    super(reason);
    this.reason = reason;
    this.line = line;
  }
}

/** One line's fields by the mapping's names; a field the mapping lacks is `mapping_missing`. */
function lineReader(
  fields: readonly string[],
  names: readonly string[],
  n: number,
): {
  text: (name: string) => string | null;
  cents: (name: string) => number;
  date: (name: string) => string | null;
} {
  const raw = (name: string): string => {
    const at = names.indexOf(name);
    if (at < 0) throw new NoticeLineError('mapping_missing', n);
    return fields[at] ?? '';
  };
  return {
    text: (name) => {
      const value = raw(name).trim();
      return value === '' ? null : value;
    },
    cents: (name) => {
      const value = toCents(raw(name).trim());
      if (!value.ok) throw new NoticeLineError('amount_format', n);
      return value.cents;
    },
    date: (name) => {
      const value = raw(name).trim();
      if (value === '') return null;
      const iso = toIsoDate(value);
      if (iso === null) throw new NoticeLineError('malformed_line', n);
      return iso;
    },
  };
}

function reportTypeOf(value: string | null): '24' | '48' | null {
  return value === '24' || value === '48' ? value : null;
}

/** A value that fits its field, else null: an id is never cut short into another id. */
function fitted(value: string | null, max: number): string | null {
  return value !== null && value.length <= max ? value : null;
}

function candidateIdOrNull(value: string | null): string | null {
  const id = value?.toUpperCase() ?? null;
  return id !== null && FecCandidateIdSchema.safeParse(id).success ? id : null;
}

function readNotice(
  bytes: Uint8Array,
  mapping: FecMapping,
  opts: { fileNumber: number; filedOn: string | null },
): NoticeFilingRead {
  const lines = splitLines(bytes);
  const hdrLine = lines[0];
  if (hdrLine === undefined) {
    return { kind: 'error', reason: 'malformed_line', line: 1 };
  }
  const hdr = parseHdr(splitFields(hdrLine.text), mapping);
  if ('error' in hdr) {
    return { kind: 'error', reason: hdr.error, line: hdrLine.n };
  }
  const formLine = lines[1];
  if (formLine === undefined) {
    return { kind: 'error', reason: 'malformed_line', line: null };
  }
  const formFields = splitFields(formLine.text);
  const formCode = (formFields[0] ?? '').trim().toUpperCase();
  const form = noticeFormOf(formCode);
  if (form === null) {
    return { kind: 'error', reason: 'not_a_notice', line: formLine.n };
  }
  const formNames = fieldsFor(mapping, formCode, hdr.version);
  if (formNames === null) {
    return { kind: 'error', reason: 'mapping_missing', line: formLine.n };
  }
  const formRead = lineReader(formFields, formNames, formLine.n);
  const filer = formRead.text('filer_committee_id_number')?.toUpperCase() ?? null;
  if (filer === null || !COMMITTEE_ID.test(filer)) {
    return { kind: 'error', reason: 'malformed_line', line: formLine.n };
  }
  const amendment = amendmentOf(formCode);
  const reportType = form === 'F24' ? reportTypeOf(formRead.text('report_type')) : '48';
  const candidateId =
    form === 'F6' ? candidateIdOrNull(formRead.text('candidate_id_number')) : null;
  const previousFileNumber = hdr.amendsFileNumber;

  const skipped: NoticeSkips = {
    memo: 0,
    undated: 0,
    noCandidate: 0,
    badPosition: 0,
    noTransactionId: 0,
  };
  const contributions: ContributionNoticeRow[] = [];
  const expenditures: IeNoticeRow[] = [];
  const itemType = form === 'F6' ? 'F65' : 'SE';
  for (const line of lines.slice(2)) {
    const fields = splitFields(line.text);
    const recordType = (fields[0] ?? '').trim().toUpperCase();
    if (recordType !== itemType) {
      // Text records and any other schedule are not notice items.
      continue;
    }
    const names = fieldsFor(mapping, recordType, hdr.version);
    if (names === null) {
      throw new NoticeLineError('mapping_missing', line.n);
    }
    const item = lineReader(fields, names, line.n);
    if (form === 'F6') {
      const amountCents = item.cents('contribution_amount');
      const date = item.date('contribution_date');
      if (date === null) {
        skipped.undated += 1;
        continue;
      }
      const code = item.text('entity_type')?.toUpperCase() ?? null;
      const entityType =
        code !== null && ENTITY_TYPE_SET.has(code)
          ? (code as ContributionNoticeRow['entityType'])
          : null;
      const giver = item.text('contributor_fec_id')?.toUpperCase() ?? null;
      contributions.push(
        ContributionNoticeRowSchema.parse({
          cycle: cycleOfDate(date),
          committeeId: filer,
          candidateId,
          entityType,
          contributorCommitteeId:
            entityType !== null &&
            COMMITTEE_ENTITY_TYPES.has(entityType) &&
            giver !== null &&
            COMMITTEE_ID.test(giver)
              ? giver
              : null,
          amountCents,
          date,
          fileNumber: opts.fileNumber,
          amendment,
          previousFileNumber,
          transactionId: fitted(item.text('transaction_id'), 40),
        }),
      );
      continue;
    }
    if (item.text('memo_code')?.toUpperCase() === 'X') {
      skipped.memo += 1;
      continue;
    }
    const amountCents = item.cents('expenditure_amount');
    const expenditureDate = item.date('disbursement_date');
    const disseminationDate = item.date('dissemination_date');
    const dated = disseminationDate ?? expenditureDate ?? opts.filedOn;
    if (dated === null) {
      skipped.undated += 1;
      continue;
    }
    const candidate = candidateIdOrNull(item.text('candidate_id_number'));
    if (candidate === null) {
      skipped.noCandidate += 1;
      continue;
    }
    const side = positionOf(item.text('support_oppose_code') ?? undefined);
    if (side === null) {
      skipped.badPosition += 1;
      continue;
    }
    const transactionId = item.text('transaction_id_number');
    if (transactionId === null || transactionId.length > 40) {
      skipped.noTransactionId += 1;
      continue;
    }
    expenditures.push(
      IeNoticeRowSchema.parse({
        cycle: cycleOfDate(dated),
        candidateId: candidate,
        spenderId: filer,
        position: side,
        amountCents,
        expenditureDate,
        disseminationDate,
        fileNumber: opts.fileNumber,
        amendment,
        transactionId,
        previousFileNumber,
        electionCode: fitted(item.text('election_code'), 20),
      }),
    );
  }
  return {
    kind: 'ok',
    form,
    filerCommitteeId: filer,
    amendment,
    amendsFileNumber: previousFileNumber,
    reportType,
    candidateId,
    contributions,
    expenditures,
    skipped,
  };
}

/**
 * Reads one Form 6 or Form 24 filing: the HDR line, the form line, then each F65 (Form 6) or SE
 * (Form 24) line. Amounts become cents by string arithmetic and a bad amount fails the filing
 * (`amount_format`), never a guessed value. Pure: no I/O, no clock.
 */
export function parseNoticeFiling(
  bytes: Uint8Array,
  mapping: FecMapping,
  opts: { fileNumber: number; filedOn?: string | null },
): NoticeFilingRead {
  try {
    return readNotice(bytes, mapping, {
      fileNumber: opts.fileNumber,
      filedOn: opts.filedOn ?? null,
    });
  } catch (error) {
    if (error instanceof NoticeLineError) {
      return { kind: 'error', reason: error.reason, line: error.line };
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------
// Amendments and the periodic reports

type NoticeLike = {
  fileNumber: number;
  previousFileNumber: number | null;
  transactionId: string | null;
};

/**
 * The rows of the latest version of each notice: a filing that a held amendment names as the one
 * it amends is replaced whole, and each (filer, transaction id) is kept once, at its highest file
 * number. `filerOf` names the filing committee of a row.
 */
export function latestNotices<T extends NoticeLike>(
  rows: readonly T[],
  filerOf: (row: T) => string,
): { rows: T[]; superseded: number } {
  const amended = new Set<number>();
  for (const row of rows) {
    if (row.previousFileNumber !== null && row.previousFileNumber !== row.fileNumber) {
      amended.add(row.previousFileNumber);
    }
  }
  const current = rows.filter((row) => !amended.has(row.fileNumber));
  const best = new Map<string, number>();
  for (const row of current) {
    if (row.transactionId !== null) {
      const key = `${filerOf(row)}|${row.transactionId}`;
      best.set(key, Math.max(best.get(key) ?? 0, row.fileNumber));
    }
  }
  const kept = current.filter(
    (row) =>
      row.transactionId === null ||
      best.get(`${filerOf(row)}|${row.transactionId}`) === row.fileNumber,
  );
  return { rows: kept, superseded: rows.length - kept.length };
}

/** The periodic reports whose coverage ends a notice's life: Forms 3, 3P and 3X with any suffix. */
const PERIODIC_FORM = /^F3(?:X|P)?[NAT]?$/;

export function isPeriodicForm(form: string): boolean {
  return PERIODIC_FORM.test(form.trim().toUpperCase());
}

/** A committee's cut-off: the latest coverage end of its periodic reports, unless it is not known. */
export type PeriodicCutoff = { readonly through: string | null; readonly known: boolean };

/**
 * Each committee's cut-off from the filings log. A periodic report without a coverage end that was
 * filed after the latest known end, or on no known date, may be the latest one: the cut-off is
 * then not known, and that committee's notices wait rather than risk being counted twice.
 */
export function periodicCutoffs(log: readonly FilingLogEntry[]): Map<string, PeriodicCutoff> {
  const ends = new Map<string, { through: string | null; unknownFiledOn: (string | null)[] }>();
  for (const entry of log) {
    if (!isPeriodicForm(entry.form)) continue;
    const held = ends.get(entry.committeeId) ?? { through: null, unknownFiledOn: [] };
    if (entry.coverageThrough === null) {
      held.unknownFiledOn.push(entry.filedOn);
    } else if (held.through === null || entry.coverageThrough > held.through) {
      held.through = entry.coverageThrough;
    }
    ends.set(entry.committeeId, held);
  }
  const cutoffs = new Map<string, PeriodicCutoff>();
  for (const [committeeId, held] of ends) {
    const known = held.unknownFiledOn.every(
      (filedOn) => filedOn !== null && held.through !== null && filedOn <= held.through,
    );
    cutoffs.set(committeeId, { through: held.through, known });
  }
  return cutoffs;
}

export type CountedDrops = {
  /** Replaced by a later amendment or a later filing of the same transaction. */
  superseded: number;
  /** Dated on or before the filer's latest periodic coverage end. */
  beforeCutoff: number;
  /** The filer's cut-off is not known yet. */
  cutoffUnknown: number;
  /** The transaction id is already in the filer's periodic rows. */
  inPeriodic: number;
};

function countAfterCutoff<T extends NoticeLike>(
  rows: readonly T[],
  opts: {
    filerOf: (row: T) => string;
    dateOf: (row: T) => string | null;
    cutoffs: ReadonlyMap<string, PeriodicCutoff>;
    periodicTransactionIds?: ReadonlyMap<string, ReadonlySet<string>>;
  },
): { rows: T[]; dropped: CountedDrops } {
  const latest = latestNotices(rows, opts.filerOf);
  const dropped: CountedDrops = {
    superseded: latest.superseded,
    beforeCutoff: 0,
    cutoffUnknown: 0,
    inPeriodic: 0,
  };
  const kept: T[] = [];
  for (const row of latest.rows) {
    const filer = opts.filerOf(row);
    if (
      row.transactionId !== null &&
      opts.periodicTransactionIds?.get(filer)?.has(row.transactionId) === true
    ) {
      dropped.inPeriodic += 1;
      continue;
    }
    const cut = opts.cutoffs.get(filer);
    if (cut !== undefined) {
      if (!cut.known) {
        dropped.cutoffUnknown += 1;
        continue;
      }
      const date = opts.dateOf(row);
      if (cut.through !== null && (date === null || date <= cut.through)) {
        dropped.beforeCutoff += 1;
        continue;
      }
    }
    kept.push(row);
  }
  return { rows: kept, dropped };
}

/**
 * The Form 6 contributions still to count: the latest version of each, minus those the recipient's
 * periodic reports already hold, by transaction id or by a coverage end on or after the date.
 */
export function countedContributionNotices(
  rows: readonly ContributionNoticeRow[],
  opts: {
    cutoffs: ReadonlyMap<string, PeriodicCutoff>;
    periodicTransactionIds?: ReadonlyMap<string, ReadonlySet<string>>;
  },
): { rows: ContributionNoticeRow[]; dropped: CountedDrops } {
  return countAfterCutoff(rows, {
    filerOf: (row) => row.committeeId,
    dateOf: (row) => row.date,
    ...opts,
  });
}

/**
 * The Form 24 expenditures still to count, by the same rule over the spender's periodic reports.
 * The date of a notice is its dissemination date, else its expenditure date.
 */
export function countedIeNotices(
  rows: readonly IeNoticeRow[],
  opts: {
    cutoffs: ReadonlyMap<string, PeriodicCutoff>;
    periodicTransactionIds?: ReadonlyMap<string, ReadonlySet<string>>;
  },
): { rows: IeNoticeRow[]; dropped: CountedDrops } {
  return countAfterCutoff(rows, {
    filerOf: (row) => row.spenderId,
    dateOf: (row) => row.disseminationDate ?? row.expenditureDate,
    ...opts,
  });
}

// ---------------------------------------------------------------------------------------------
// Reconciliation to the cent

export type CentMismatch = {
  readonly committeeId: string;
  readonly fileNumber: number | null;
  readonly transactionId: string;
  readonly noticeCents: number;
  readonly reportedCents: number;
  readonly differenceCents: number;
};

export type CentReconciliation = {
  readonly matched: number;
  readonly mismatches: readonly CentMismatch[];
  readonly noticeOnly: number;
  readonly reportedOnly: number;
  readonly noticeCents: number;
  readonly matchedCents: number;
};

type CentRow = {
  committeeId: string;
  fileNumber: number | null;
  transactionId: string | null;
  amountCents: number;
};

/**
 * Compares two sources of the same transactions, keyed by `keyOf`, to the cent: a key held by both
 * with different sums is a mismatch, never averaged or rounded. Rows without a transaction id are
 * not compared.
 */
function reconcile(
  notices: readonly CentRow[],
  reported: readonly CentRow[],
  keyOf: (row: CentRow) => string,
): CentReconciliation {
  const sum = (rows: readonly CentRow[]): Map<string, { row: CentRow; cents: number }> => {
    const out = new Map<string, { row: CentRow; cents: number }>();
    for (const row of rows) {
      if (row.transactionId === null) continue;
      const key = keyOf(row);
      const held = out.get(key);
      out.set(key, { row: held?.row ?? row, cents: (held?.cents ?? 0) + row.amountCents });
    }
    return out;
  };
  const noticeBy = sum(notices);
  const reportedBy = sum(reported);
  let matched = 0;
  let noticeOnly = 0;
  let noticeCents = 0;
  let matchedCents = 0;
  const mismatches: CentMismatch[] = [];
  for (const [key, notice] of noticeBy) {
    noticeCents += notice.cents;
    const other = reportedBy.get(key);
    if (other === undefined) {
      noticeOnly += 1;
      continue;
    }
    if (other.cents === notice.cents) {
      matched += 1;
      matchedCents += notice.cents;
      continue;
    }
    mismatches.push({
      committeeId: notice.row.committeeId,
      fileNumber: notice.row.fileNumber,
      transactionId: notice.row.transactionId ?? '',
      noticeCents: notice.cents,
      reportedCents: other.cents,
      differenceCents: notice.cents - other.cents,
    });
  }
  let reportedOnly = 0;
  for (const key of reportedBy.keys()) {
    if (!noticeBy.has(key)) reportedOnly += 1;
  }
  mismatches.sort(
    (a, b) =>
      (a.fileNumber ?? 0) - (b.fileNumber ?? 0) ||
      (a.transactionId < b.transactionId ? -1 : a.transactionId > b.transactionId ? 1 : 0),
  );
  return { matched, mismatches, noticeOnly, reportedOnly, noticeCents, matchedCents };
}

/**
 * Form 24 rows read from the posted filings against the independent-expenditure file's rows of the
 * same filings, by (spender, file number, transaction id): each must agree to the cent.
 */
export function reconcileIeWithBulk(
  efiled: readonly IeNoticeRow[],
  bulk: readonly IeNoticeRow[],
): CentReconciliation {
  const asCents = (row: IeNoticeRow): CentRow => ({
    committeeId: row.spenderId,
    fileNumber: row.fileNumber,
    transactionId: row.transactionId,
    amountCents: row.amountCents,
  });
  return reconcile(efiled.map(asCents), bulk.map(asCents), (row) =>
    [row.committeeId, String(row.fileNumber), row.transactionId ?? ''].join('|'),
  );
}

/**
 * Form 6 contributions against the same contributions itemised on the recipient's periodic
 * reports, by (committee, transaction id): each must agree to the cent.
 */
export function reconcileContributionNotices(
  notices: readonly ContributionNoticeRow[],
  periodic: readonly { committeeId: string; transactionId: string | null; amountCents: number }[],
): CentReconciliation {
  return reconcile(
    notices.map((row) => ({
      committeeId: row.committeeId,
      fileNumber: row.fileNumber,
      transactionId: row.transactionId,
      amountCents: row.amountCents,
    })),
    periodic.map((row) => ({ ...row, fileNumber: null })),
    (row) => `${row.committeeId}|${row.transactionId ?? ''}`,
  );
}

/**
 * The independent-expenditure file's notices with the posted Form 24 notices it does not hold yet.
 * Once the file holds a filing, its rows are that filing's rows; a posted filing it does not hold
 * is added whole, so the day's notices count before the file is rebuilt.
 */
export function mergeIeNotices(
  bulk: readonly IeNoticeRow[],
  efiled: readonly IeNoticeRow[],
): { rows: IeNoticeRow[]; added: number; heldByFile: number } {
  const inFile = new Set(bulk.map((row) => `${row.spenderId}|${String(row.fileNumber)}`));
  const rows = [...bulk];
  let added = 0;
  let heldByFile = 0;
  for (const row of efiled) {
    if (inFile.has(`${row.spenderId}|${String(row.fileNumber)}`)) {
      heldByFile += 1;
      continue;
    }
    rows.push(row);
    added += 1;
  }
  return { rows, added, heldByFile };
}

// ---------------------------------------------------------------------------------------------
// The daily read

/** Posted filings fetched in one run at most; the rest wait for the next run while in the feed. */
export const DEFAULT_MAX_NOTICE_FILINGS = 300;

export type NoticeRunCounts = {
  inFeed: number;
  alreadyRead: number;
  read: number;
  parseErrors: number;
  filerMismatches: number;
  unavailable: number;
  pending: number;
  contributions: number;
  expenditures: number;
  skipped: NoticeSkips;
};

export type NoticeRunResult = {
  readonly output: NoticeOutput;
  readonly counts: NoticeRunCounts;
  /** Why the run stopped before the end of the feed's notices; null when it reached the end. */
  readonly stoppedBy: 'refused' | 'deferred' | 'limit' | 'signal' | null;
};

function byFileNumber<T extends { fileNumber: number }>(a: T, b: T): number {
  return a.fileNumber - b.fileNumber;
}

function rowOrder(
  a: { fileNumber: number; transactionId: string | null },
  b: { fileNumber: number; transactionId: string | null },
): number {
  const ta = a.transactionId ?? '';
  const tb = b.transactionId ?? '';
  return a.fileNumber - b.fileNumber || (ta < tb ? -1 : ta > tb ? 1 : 0);
}

/**
 * Reads the notice filings of `feed` not read before: each posted file through `fetchPostedFiling`
 * (stored raw object, posted file, then the day's e-filing zip), parsed, and its raw object deleted
 * at once. A refusal or the day's cap stops the run and leaves the rest for the next run; a filing
 * that cannot be fetched is recorded `unavailable` and tried again while the feed lists it.
 */
export async function readDailyNotices(
  ctx: RunContext,
  input: {
    readonly mapping: FecMapping;
    readonly feed: readonly FeedFiling[];
    readonly previous: NoticeOutput;
    readonly maxFilings?: number;
    readonly signal?: AbortSignal;
  },
): Promise<NoticeRunResult> {
  const entries = new Map<number, NoticeFilingEntry>(
    input.previous.filings.map((entry) => [entry.fileNumber, entry]),
  );
  const contributions = new Map<number, ContributionNoticeRow[]>();
  for (const row of input.previous.contributions) {
    contributions.set(row.fileNumber, [...(contributions.get(row.fileNumber) ?? []), row]);
  }
  const expenditures = new Map<number, IeNoticeRow[]>();
  for (const row of input.previous.expenditures) {
    expenditures.set(row.fileNumber, [...(expenditures.get(row.fileNumber) ?? []), row]);
  }
  const notices = noticeFilingsOf(input.feed);
  const todo = notices.filter((filing) => {
    const held = entries.get(filing.fileNumber);
    return held === undefined || held.status === 'unavailable';
  });
  const counts: NoticeRunCounts = {
    inFeed: notices.length,
    alreadyRead: notices.length - todo.length,
    read: 0,
    parseErrors: 0,
    filerMismatches: 0,
    unavailable: 0,
    pending: 0,
    contributions: 0,
    expenditures: 0,
    skipped: { memo: 0, undated: 0, noCandidate: 0, badPosition: 0, noTransactionId: 0 },
  };
  const limit = input.maxFilings ?? DEFAULT_MAX_NOTICE_FILINGS;
  let stoppedBy: NoticeRunResult['stoppedBy'] = null;
  let fetched = 0;
  for (const filing of todo) {
    if (input.signal?.aborted === true) {
      stoppedBy = 'signal';
      break;
    }
    if (fetched >= limit) {
      stoppedBy = 'limit';
      break;
    }
    const form = noticeFormOf(filing.formType) ?? 'F24';
    const req = {
      committeeId: filing.committeeId,
      fileNumber: filing.fileNumber,
      filedOn: filing.filedOn,
    };
    const got = await fetchPostedFiling(ctx, req);
    if (got.kind === 'refused' || got.kind === 'deferred') {
      stoppedBy = got.kind;
      break;
    }
    fetched += 1;
    const base = {
      committeeId: filing.committeeId,
      fileNumber: filing.fileNumber,
      form,
      amendment: amendmentOf(filing.formType),
      amendsFileNumber: null,
      reportType: null,
      filedOn: filing.filedOn,
    } as const;
    if (got.kind === 'unavailable') {
      counts.unavailable += 1;
      entries.set(
        filing.fileNumber,
        NoticeFilingEntrySchema.parse({
          ...base,
          status: 'unavailable',
          reason: got.reason,
          rows: 0,
        }),
      );
      continue;
    }
    let read: NoticeFilingRead;
    try {
      read = parseNoticeFiling(got.bytes, input.mapping, {
        fileNumber: filing.fileNumber,
        filedOn: filing.filedOn,
      });
    } finally {
      // The posted file names contributors: it never outlives its parse (INV-86).
      await deletePostedFilings(ctx, [req]);
    }
    if (read.kind === 'error') {
      counts.parseErrors += 1;
      ctx.log.warn('money.notice_parse_error', {
        committeeId: filing.committeeId,
        fileNumber: filing.fileNumber,
        reason: read.reason,
        line: read.line,
      });
      entries.set(
        filing.fileNumber,
        NoticeFilingEntrySchema.parse({
          ...base,
          status: 'parse_error',
          reason: read.reason,
          rows: 0,
        }),
      );
      continue;
    }
    if (read.filerCommitteeId !== filing.committeeId) {
      counts.filerMismatches += 1;
      entries.set(
        filing.fileNumber,
        NoticeFilingEntrySchema.parse({
          ...base,
          status: 'filer_mismatch',
          reason: 'filer_mismatch',
          rows: 0,
        }),
      );
      continue;
    }
    counts.read += 1;
    for (const key of Object.keys(counts.skipped) as (keyof NoticeSkips)[]) {
      counts.skipped[key] += read.skipped[key];
    }
    contributions.set(filing.fileNumber, [...read.contributions]);
    expenditures.set(filing.fileNumber, [...read.expenditures]);
    entries.set(
      filing.fileNumber,
      NoticeFilingEntrySchema.parse({
        ...base,
        form: read.form,
        amendment: read.amendment,
        amendsFileNumber: read.amendsFileNumber,
        reportType: read.reportType,
        status: 'read',
        reason: null,
        rows: read.contributions.length + read.expenditures.length,
      }),
    );
  }
  counts.pending = todo.length - fetched;
  const output: NoticeOutput = {
    filings: [...entries.values()].sort(byFileNumber),
    contributions: [...contributions.values()].flat().sort(rowOrder),
    expenditures: [...expenditures.values()].flat().sort(rowOrder),
  };
  counts.contributions = output.contributions.length;
  counts.expenditures = output.expenditures.length;
  ctx.log.info('money.notices_read', {
    inFeed: counts.inFeed,
    read: counts.read,
    parseErrors: counts.parseErrors,
    unavailable: counts.unavailable,
    pending: counts.pending,
    stoppedBy,
  });
  return { output, counts, stoppedBy };
}

// ---------------------------------------------------------------------------------------------
// Output

async function collectRows<T>(rows: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const row of rows) out.push(row);
  return out;
}

/** The notices a stage wrote last, or none when it has written no notice files yet. */
export async function readPreviousNotices(
  ctx: RunContext,
  stage: StageId,
  scope: string,
): Promise<NoticeOutput> {
  try {
    return {
      filings: await collectRows(
        readStageRows(ctx.bucket, stage, scope, NOTICE_FILES.filings, NoticeFilingEntrySchema),
      ),
      contributions: await collectRows(
        readStageRows(
          ctx.bucket,
          stage,
          scope,
          NOTICE_FILES.contributions,
          ContributionNoticeRowSchema,
        ),
      ),
      expenditures: await collectRows(
        readStageRows(ctx.bucket, stage, scope, NOTICE_FILES.expenditures, IeNoticeRowSchema),
      ),
    };
  } catch (error) {
    if (error instanceof StageOutputMissingError) return EMPTY_NOTICES;
    throw error;
  }
}

/** Writes the three notice files through the runner's writer, every row checked first. */
export async function writeNoticeOutput(
  out: StageOutput,
  output: NoticeOutput,
): Promise<{ name: string; rows: number; sha256: string }[]> {
  return [
    await out.writeRows(
      NOTICE_FILES.filings,
      output.filings.map((row) => NoticeFilingEntrySchema.parse(row)),
    ),
    await out.writeRows(
      NOTICE_FILES.contributions,
      output.contributions.map((row) => ContributionNoticeRowSchema.parse(row)),
    ),
    await out.writeRows(
      NOTICE_FILES.expenditures,
      output.expenditures.map((row) => IeNoticeRowSchema.parse(row)),
    ),
  ];
}

/** The checks a run reports: no posted notice failed to parse, and none named another filer. */
export function noticeChecks(
  counts: NoticeRunCounts,
): { name: string; passed: boolean; detail: string }[] {
  return [
    {
      name: 'fec_notices_parse',
      passed: counts.parseErrors === 0,
      detail: `${String(counts.read)} read, ${String(counts.parseErrors)} failed to parse`,
    },
    {
      name: 'fec_notices_filer',
      passed: counts.filerMismatches === 0,
      detail: `${String(counts.filerMismatches)} filings name another filer than the feed`,
    },
  ];
}

/**
 * One daily run: the stage's last notices, the e-filing feed read once, the new notice filings
 * read, and the three files written through `out` (skipped on a dry run).
 */
export async function runDailyNotices(
  ctx: RunContext,
  input: {
    readonly stage: StageId;
    readonly scope: string;
    readonly mapping: FecMapping;
    readonly out: StageOutput;
    readonly dryRun: boolean;
    readonly maxFilings?: number;
    readonly signal?: AbortSignal;
  },
): Promise<{
  files: { name: string; rows: number; sha256: string }[];
  checks: { name: string; passed: boolean; detail: string }[];
  result: NoticeRunResult;
}> {
  const previous = await readPreviousNotices(ctx, input.stage, input.scope);
  const feed = await readFilingsFeed(ctx);
  const result = await readDailyNotices(ctx, {
    mapping: input.mapping,
    feed: feed.filings,
    previous,
    ...(input.maxFilings === undefined ? {} : { maxFilings: input.maxFilings }),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  const files = input.dryRun ? [] : await writeNoticeOutput(input.out, result.output);
  return { files, checks: noticeChecks(result.counts), result };
}

// ---------------------------------------------------------------------------------------------
// `money-raw --notices`: the notices in the raw output

/** The stage and scope that hold the notice files: the raw output, beside its other files. */
export const NOTICES_STAGE = 's07-money-raw' as const satisfies StageId;
export const NOTICES_SCOPE = 'US';

const NOTICE_FILE_NAMES: ReadonlySet<string> = new Set(Object.values(NOTICE_FILES));
const LooseRowSchema = z.record(z.string(), z.unknown());

/** Copies the previous raw output's files that `keep` names, row for row, into `out`. */
async function copyRawFiles(
  ctx: RunContext,
  out: StageOutput,
  keep: (name: string) => boolean,
): Promise<{ name: string; rows: number; sha256: string }[]> {
  const meta = await readStageMeta(ctx.bucket, NOTICES_STAGE, NOTICES_SCOPE);
  const written: { name: string; rows: number; sha256: string }[] = [];
  for (const file of meta?.files ?? []) {
    if (!keep(file.name)) continue;
    written.push(
      await out.writeRows(
        file.name,
        readStageRows(ctx.bucket, NOTICES_STAGE, NOTICES_SCOPE, file.name, LooseRowSchema),
      ),
    );
  }
  return written;
}

/**
 * The weekly and backfill raw runs keep the previous output's notice files, which only
 * `money-raw --notices` rewrites.
 */
export function carryNoticeFiles(
  ctx: RunContext,
  out: StageOutput,
): Promise<{ name: string; rows: number; sha256: string }[]> {
  return copyRawFiles(ctx, out, (name) => NOTICE_FILE_NAMES.has(name));
}

/**
 * `money-raw --notices`: the feed's new Form 6 and Form 24 filings read into the raw output's three
 * notice files, every other NDJSON file of the raw output carried over unchanged (a JSON report is
 * the run's own and is not). A feed that cannot be read fails the run, and the last output stays.
 * Returns the stage's exit code.
 */
export async function runNoticesRaw(
  ctx: RunContext,
  opts: { readonly mapping?: FecMapping; readonly maxFilings?: number } = {},
): Promise<number> {
  const mapping = opts.mapping ?? loadFecMapping(repoRoot());
  const module: StageModule = {
    id: NOTICES_STAGE,
    milestone: 14,
    blockingChecks: [],
    states: () => Promise.resolve([NOTICES_SCOPE]),
    async run(runCtx, scope, stageOpts) {
      const carried = await copyRawFiles(
        runCtx,
        stageOpts.out,
        (name) => !NOTICE_FILE_NAMES.has(name) && !name.endsWith('.json'),
      );
      const ran = await runDailyNotices(runCtx, {
        stage: NOTICES_STAGE,
        scope,
        mapping,
        out: stageOpts.out,
        dryRun: stageOpts.dryRun,
        ...(opts.maxFilings === undefined ? {} : { maxFilings: opts.maxFilings }),
      });
      return { files: [...carried, ...ran.files], checks: ran.checks, datasets: {} };
    },
  };
  const { exitCode } = await runStage(module, ctx, [NOTICES_SCOPE], {
    dryRun: ctx.bucket.dryRun,
  });
  return exitCode;
}
