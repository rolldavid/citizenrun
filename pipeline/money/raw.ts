// PIPE-money-raw: the selected committees' own F3X filings, read from the posted files, checked to
// the cent against their own line 23, split into own and earmarked rows, counted, netted for voids
// and refunds, and written as text-free rows (stage `s07-money-raw`, scope `US`). Transaction ids
// leave this module only for `funding-private/txn/` (INV-75, INV-86).
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import {
  INDIVIDUAL_LIMIT_CENTS_BY_CYCLE,
  isSmallGroup,
  moneyRowKey,
} from '@citizenrun/shared/funding';
import { BMoneyReceiptSchema, CycleSchema, FecCommitteeIdSchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { FundingFiles } from '../lib/data-files.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { repoRoot } from '../lib/paths.ts';
import { readStageMeta, runStage } from '../lib/runner.ts';
import type { RunContext, StageModule, StageOutput, StageResult } from '../lib/runner.ts';
import { listF3xFilings } from '../sources/fec/openfec.ts';
import { readFilingHeader } from '../sources/fec-raw/header.ts';
import type { FilingHeader } from '../sources/fec-raw/header.ts';
import { loadFecMapping } from '../sources/fec-raw/mapping.ts';
import type { FecMapping } from '../sources/fec-raw/mapping.ts';
import { readFiling } from '../sources/fec-raw/reader.ts';
import type { FecRow, FilingRead } from '../sources/fec-raw/reader.ts';
import { loadFilingHeaders, writeFilingHeader } from './coverage.ts';
import { carryNoticeFiles } from './fec-notices.ts';
import { readStageRows } from './inputs.ts';
import { cycleOfDate, cycleStart } from './period.ts';
import { PrivateTxnLineSchema } from './platforms.ts';
import { deletePostedFilings, fetchPostedFiling } from './posted.ts';
import { carryOwnSpendingFiles } from './raw-own-spending.ts';
import type { PostedFilingRequest } from './posted.ts';
import { line23FromRaw } from './status.ts';
import { RawCheckLineSchema, RawCommitteeOutcomeSchema } from './types.ts';
import type {
  BMoneyReceipt,
  ConduitBasis,
  FilingLogEntry,
  RawCheckLine,
  RawCommitteeOutcome,
  RawFilingCheck,
} from './types.ts';
import { matchCancellations } from './voids.ts';
import type { Cancellation, Contribution } from './voids.ts';

export const RAW_STAGE = 's07-money-raw' as const;
const SCOPE = 'US';

/**
 * A backfill starts no new committee, listing or fetch once its process has run 5 hours 30 minutes
 * (PIPE-money-raw rule 13). The workflow sends SIGTERM at 345 minutes, so the output and the place
 * are written in the 15 minutes between.
 */
export const BACKFILL_LIMIT_MS = 19_800_000;

/** After a SIGTERM, a backfill has this long to write its output and place before the process exits. */
export const TERM_GRACE_MS = 240_000;

/** One-row conduits: at least this share, in percent, of earmark rows at or under the limit. */
const ONE_ROW_SHARE_PERCENT = 95;

export type RawReadInputs = {
  /**
   * The committees to read. `topicListed`: on a topic list with a line 23 status other than
   * `complete` for the cycle (PIPE-money-raw rule 1 from 15); such a committee is read exactly as
   * a selected conduit, with `basis` empty when it is not one.
   */
  readonly selection: readonly {
    committeeId: string;
    cycle: number;
    basis: ConduitBasis[];
    topicListed: boolean;
  }[];
  readonly loadedCycles: readonly number[];
  /** Committee id → the FILE_NUMs of its own pas2 and oth rows (the keyless list). */
  readonly bulkFileNumbers: ReadonlyMap<string, readonly number[]>;
  readonly filingsLog: readonly FilingLogEntry[];
  /** Committee id → its name as filed in `cm`, for the batch counts' recipient test. */
  readonly recipientNames: ReadonlyMap<string, string>;
  readonly recipientLinks: (
    recipientCommitteeId: string,
    cycle: number,
  ) => { recipientKind: 'campaign' | 'leadership_pac' | 'jfc' } | null;
  readonly electionsInCycle: (recipientCommitteeId: string, cycle: number) => number | null;
  readonly tolerances: FundingFiles['tolerances'];
};

export type RawReadOptions = {
  readonly committee: string | null;
  readonly backfill: boolean;
  /** Milliseconds since the process started; a backfill stops at `BACKFILL_LIMIT_MS`. */
  readonly elapsedMs: () => number;
  /** Aborted when the process is asked to stop (SIGTERM): the run stops as at its time limit. */
  readonly signal?: AbortSignal;
};

/** A filing read whole by the reader, for `rowsFromReads`. */
export type RawRead = {
  committeeId: string;
  cycle: number;
  fileNumber: number;
  bytes: Uint8Array;
  read: Extract<FilingRead, { kind: 'ok' }>;
};

/**
 * A private line (rule 12): the transaction ids behind an earmarked row in one filing, and the date
 * and amount of each positive earmark row of that filing to that recipient, in the filing's row
 * order, which PIPE-money-platforms matches against.
 */
export type RawTxnLine = {
  rowKey: string;
  fileNumber: number;
  transactionIds: string[];
  earmarks: { date: string; amount_cents: number }[];
};

// ---------------------------------------------------------------------------------------------
// Pure rules

function byFileNumber(a: FilingHeader, b: FilingHeader): number {
  return a.fileNumber - b.fileNumber;
}

/** Per coverage period (from, through), the filing with the highest file number (rule 4). */
export function selectLatestAmendments(filings: readonly FilingHeader[]): FilingHeader[] {
  const latest = new Map<string, FilingHeader>();
  for (const filing of filings) {
    if (filing.coverageFrom === null || filing.coverageThrough === null) {
      continue;
    }
    const key = `${filing.coverageFrom}|${filing.coverageThrough}`;
    const held = latest.get(key);
    if (held === undefined || filing.fileNumber > held.fileNumber) {
      latest.set(key, filing);
    }
  }
  return [...latest.values()].sort(
    (a, b) =>
      (a.coverageFrom ?? '').localeCompare(b.coverageFrom ?? '') ||
      (a.coverageThrough ?? '').localeCompare(b.coverageThrough ?? '') ||
      byFileNumber(a, b),
  );
}

function nextDay(date: string): string {
  const ms = Date.parse(`${date}T00:00:00.000Z`) + 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * The run of filings that covers the cycle without a gap from its first day, in coverage order: a
 * filing whose coverage begins more than one day after the run's end breaks it, and the run's end
 * is `gapAfter`. A set whose first filing does not begin on or before the cycle's first day keeps
 * nothing, with `gapAfter` null (rule 5).
 */
export function contiguousRun(
  filings: readonly FilingHeader[],
  cycle: number,
): { kept: FilingHeader[]; gapAfter: string | null } {
  const ordered = filings
    .filter((filing) => filing.coverageFrom !== null && filing.coverageThrough !== null)
    .sort(
      (a, b) =>
        (a.coverageFrom ?? '').localeCompare(b.coverageFrom ?? '') ||
        (a.coverageThrough ?? '').localeCompare(b.coverageThrough ?? '') ||
        byFileNumber(a, b),
    );
  const first = ordered[0];
  if (first === undefined || (first.coverageFrom ?? '') > cycleStart(cycle)) {
    return { kept: [], gapAfter: null };
  }
  const kept: FilingHeader[] = [first];
  let end = first.coverageThrough ?? '';
  for (const filing of ordered.slice(1)) {
    if ((filing.coverageFrom ?? '') > nextDay(end)) {
      return { kept, gapAfter: end };
    }
    kept.push(filing);
    if ((filing.coverageThrough ?? '') > end) {
      end = filing.coverageThrough ?? end;
    }
  }
  return { kept, gapAfter: null };
}

/**
 * True when at least 95% of the earmark amounts are at or under the individual limit per election
 * of the cycle (a conduit that writes one row per contribution), false when fewer are (it reports
 * in batches), null when the cycle has no limit in the table (rule 8).
 */
export function writesOneRowPerContribution(
  earmarkAmountsCents: readonly number[],
  cycle: number,
): boolean | null {
  const limit = INDIVIDUAL_LIMIT_CENTS_BY_CYCLE[cycle];
  if (limit === undefined) {
    return null;
  }
  const atOrUnder = earmarkAmountsCents.filter((cents) => cents <= limit).length;
  return atOrUnder * 100 >= earmarkAmountsCents.length * ONE_ROW_SHARE_PERCENT;
}

type Channel = 'direct' | 'earmarked_through';

type Sb23 = Extract<FecRow, { type: 'SB23' }>;
type Sa16 = Extract<FecRow, { type: 'SA16' }>;

/** One pair's sums in one cycle: a giving committee, a recipient and a channel. */
type PairTotals = {
  cycle: number;
  recipient: string;
  channel: Channel;
  gross: number;
  voids: number;
  refunds: number;
  voidsUnloaded: number;
  contributions: number;
  cancelled: number;
  files: Set<number>;
  /** File number → transaction ids behind the pair (earmarked pairs only). */
  txn: Map<number, Set<string>>;
  /** File number → the date and amount of each positive earmark row, in row order. */
  earmarks: Map<number, { date: string; amount_cents: number }[]>;
};

function pairKey(cycle: number, recipient: string, channel: Channel): string {
  return `${String(cycle)}|${recipient}|${channel}`;
}

type Indexed = {
  id: string;
  fileNumber: number;
  cycle: number;
  transactionId: string | null;
};

function committeeUrl(committeeId: string, cycle: number): string {
  return `https://www.fec.gov/data/committee/${committeeId}/?cycle=${String(cycle)}`;
}

function filingUrl(committeeId: string, fileNumber: number): string {
  return `https://docquery.fec.gov/cgi-bin/forms/${committeeId}/${String(fileNumber)}/`;
}

/** The SA11AI receipts of a batch filing that name each recipient, by recipient; null when unreadable. */
function batchCounts(
  read: RawRead,
  mapping: FecMapping,
  recipients: readonly string[],
  names: ReadonlyMap<string, string>,
): Map<string, number> | null {
  const recipientNames = new Map(recipients.map((id) => [id, names.get(id) ?? ''] as const));
  const again = readFiling(read.bytes, mapping, {
    fileNumber: read.fileNumber,
    lines: ['SA11AI'],
    recipientNames,
  });
  if (again.kind !== 'ok') {
    return null;
  }
  const counts = new Map<string, number>();
  for (const row of again.rows) {
    if (row.type === 'SA11AI' && !row.memo && row.earmarkText && row.namesRecipient !== null) {
      counts.set(row.namesRecipient, (counts.get(row.namesRecipient) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Items 6 to 11 of PIPE-money-raw on filings already read and checked: the own and earmark split,
 * counts, recipients, voids and refunds, the rows and the private transaction lines. Pure: it
 * makes no request and writes nothing; a batch conduit's filings are parsed again from `bytes`.
 */
export function rowsFromReads(
  reads: readonly RawRead[],
  mapping: FecMapping,
  inputs: RawReadInputs,
  now: string,
): { rows: BMoneyReceipt[]; txn: RawTxnLine[] } {
  const rows: BMoneyReceipt[] = [];
  const txn: RawTxnLine[] = [];
  const committees = [...new Set(reads.map((read) => read.committeeId))].sort();
  for (const committeeId of committees) {
    const own = reads
      .filter((read) => read.committeeId === committeeId)
      .sort((a, b) => a.fileNumber - b.fileNumber);
    const built = committeeRows(committeeId, own, mapping, inputs, now);
    // A conduit committee files hundreds of thousands of rows; spreading them as call arguments
    // overflows the stack, so they are appended one by one.
    for (const row of built.rows) rows.push(row);
    for (const row of built.txn) txn.push(row);
  }
  rows.sort((a, b) => a.source_key.localeCompare(b.source_key));
  txn.sort((a, b) => a.rowKey.localeCompare(b.rowKey) || a.fileNumber - b.fileNumber);
  return { rows, txn };
}

function committeeRows(
  committeeId: string,
  reads: readonly RawRead[],
  mapping: FecMapping,
  inputs: RawReadInputs,
  now: string,
): { rows: BMoneyReceipt[]; txn: RawTxnLine[] } {
  const cycles = [...new Set(reads.map((read) => read.cycle))].sort((a, b) => a - b);
  const through = new Map<number, string>();
  const contributions: ContributionRow[] = [];
  const cancels: (Cancellation & Indexed & { channel: Channel })[] = [];
  const earmarkAmounts = new Map<number, number[]>();

  for (const read of reads) {
    const end = read.read.header.coverageThrough;
    if (end !== null && end > (through.get(read.cycle) ?? '')) {
      through.set(read.cycle, end);
    }
    const fallbackDate = end ?? cycleStart(read.cycle);
    read.read.rows.forEach((row, index) => {
      const id = `${String(read.fileNumber)}:${String(index).padStart(7, '0')}`;
      if (row.type === 'SB23') {
        sb23Row(row, id, read, fallbackDate, contributions, cancels, earmarkAmounts);
      } else if (row.type === 'SA16') {
        sa16Row(row, id, read, fallbackDate, cancels);
      }
    });
  }

  const oneRow = new Map<number, boolean | null>(
    cycles.map((cycle) => [
      cycle,
      writesOneRowPerContribution(earmarkAmounts.get(cycle) ?? [], cycle),
    ]),
  );

  // Batch conduits count their own itemised receipts that name the recipient.
  const named = new Map<string, number>();
  const unreadable = new Set<number>();
  for (const read of reads) {
    if (oneRow.get(read.cycle) !== false) {
      continue;
    }
    const recipients = [
      ...new Set(
        contributions
          .filter((c) => c.fileNumber === read.fileNumber && c.channel === 'earmarked_through')
          .map((c) => c.recipient.split('|')[0] ?? ''),
      ),
    ];
    if (recipients.length === 0) {
      continue;
    }
    const counts = batchCounts(read, mapping, recipients, inputs.recipientNames);
    if (counts === null) {
      unreadable.add(read.cycle);
      continue;
    }
    for (const [recipient, n] of counts) {
      const key = pairKey(read.cycle, recipient, 'earmarked_through');
      named.set(key, (named.get(key) ?? 0) + n);
    }
  }

  const matches = matchCancellations(contributions, cancels, inputs.loadedCycles);
  const contributionById = new Map(contributions.map((c) => [c.id, c]));
  const cancelById = new Map(cancels.map((c) => [c.id, c]));
  const pairs = new Map<string, PairTotals>();
  const pairOf = (cycle: number, recipient: string, channel: Channel): PairTotals => {
    const key = pairKey(cycle, recipient, channel);
    let pair = pairs.get(key);
    if (pair === undefined) {
      pair = {
        cycle,
        recipient,
        channel,
        gross: 0,
        voids: 0,
        refunds: 0,
        voidsUnloaded: 0,
        contributions: 0,
        cancelled: 0,
        files: new Set(),
        txn: new Map(),
        earmarks: new Map(),
      };
      pairs.set(key, pair);
    }
    return pair;
  };
  const noteTxn = (pair: PairTotals, row: Indexed): void => {
    if (pair.channel !== 'earmarked_through') {
      return;
    }
    const ids = pair.txn.get(row.fileNumber) ?? new Set<string>();
    if (row.transactionId !== null) {
      ids.add(row.transactionId);
    }
    pair.txn.set(row.fileNumber, ids);
  };

  for (const c of contributions) {
    const pair = pairOf(c.cycle, c.recipient.split('|')[0] ?? '', c.channel);
    pair.gross += c.cents;
    pair.contributions += 1;
    pair.files.add(c.fileNumber);
    noteTxn(pair, c);
    if (pair.channel === 'earmarked_through' && c.rowDate !== null) {
      // The row's own date only: a row filed with none has no date to match on.
      const list = pair.earmarks.get(c.fileNumber) ?? [];
      list.push({ date: c.rowDate, amount_cents: c.cents });
      pair.earmarks.set(c.fileNumber, list);
    }
  }
  for (const match of matches) {
    const cancel = cancelById.get(match.cancelId);
    if (cancel === undefined) {
      continue;
    }
    const recipient = cancel.recipient.split('|')[0] ?? '';
    const matched =
      match.contributionId === null ? undefined : contributionById.get(match.contributionId);
    if (match.outcome === 'void_unloaded') {
      const pair = pairOf(cancel.cycle, recipient, cancel.channel);
      pair.voidsUnloaded += cancel.amountCents;
      pair.files.add(cancel.fileNumber);
      noteTxn(pair, cancel);
      continue;
    }
    const cycle = match.nettedCycle ?? cancel.cycle;
    const pair = pairOf(cycle, recipient, cancel.channel);
    if (cancel.kind === 'void') {
      pair.voids += cancel.amountCents;
    } else {
      pair.refunds += cancel.amountCents;
    }
    if (matched !== undefined) {
      pair.cancelled += 1;
    }
    pair.files.add(cancel.fileNumber);
    noteTxn(pair, cancel);
  }

  const rows: BMoneyReceipt[] = [];
  const txn: RawTxnLine[] = [];
  const ordered = [...pairs.values()].sort(
    (a, b) =>
      a.cycle - b.cycle ||
      a.recipient.localeCompare(b.recipient) ||
      a.channel.localeCompare(b.channel),
  );
  for (const pair of ordered) {
    const link = inputs.recipientLinks(pair.recipient, pair.cycle);
    const left = pair.contributions - pair.cancelled;
    if (link === null || (left <= 0 && pair.voidsUnloaded === 0)) {
      // A recipient no link covers counts in the committee's totals and gets no person row.
      continue;
    }
    const earmarked = pair.channel === 'earmarked_through';
    const net = pair.gross - pair.voids - pair.refunds;
    let count: number | null;
    if (!earmarked) {
      count = Math.max(left, 0);
    } else if (oneRow.get(pair.cycle) === true) {
      count = Math.max(left, 0);
    } else if (oneRow.get(pair.cycle) === false && !unreadable.has(pair.cycle)) {
      const n = named.get(pairKey(pair.cycle, pair.recipient, pair.channel)) ?? 0;
      count = n > 0 ? n : null;
    } else {
      count = null;
    }
    const countKind = count === null ? 'none' : 'contributions';
    const small =
      earmarked &&
      isSmallGroup({
        countKind,
        count,
        amountNetCents: net,
        cycle: pair.cycle,
        electionsInCycle: inputs.electionsInCycle(pair.recipient, pair.cycle),
      });
    const files = [...pair.files].sort((a, b) => a - b);
    const latest = files[files.length - 1] ?? 0;
    const rowKey = moneyRowKey({
      form: 'federal_contribution',
      cycle: pair.cycle,
      recipientCommitteeId: pair.recipient,
      committeeId,
      channel: pair.channel,
      jfcCommitteeId: null,
    });
    const row: BMoneyReceipt = {
      source_key: rowKey,
      scope: 'federal',
      cycle: pair.cycle,
      channel: pair.channel,
      election: null,
      election_year: null,
      position: null,
      entity_key: `fec:${committeeId}`,
      committee_id: committeeId,
      recipient_committee_id: pair.recipient,
      candidate_id: null,
      state_filer_id: null,
      recipient_kind: link.recipientKind,
      via_committee_id: null,
      via_committee_name: null,
      jfc_own_cents: null,
      amount_net_cents: small ? null : net,
      gross_cents: small ? null : pair.gross,
      voids_cents: small ? null : pair.voids,
      refunds_cents: small ? null : pair.refunds,
      refund_source: !small && pair.refunds > 0 ? 'giver_line16' : null,
      voids_unloaded_cents: small ? null : pair.voidsUnloaded,
      count: small ? null : count,
      count_kind: small ? 'none' : countKind,
      small_group: small,
      built_from: 'raw_filing',
      earmark_text: earmarked,
      notice_cents: null,
      notices_from: null,
      max_single_cents: null,
      matched_by_name: false,
      through: through.get(pair.cycle) ?? cycleStart(pair.cycle),
      source_files: small ? null : files,
      source_url: small ? committeeUrl(committeeId, pair.cycle) : filingUrl(committeeId, latest),
      filer_status: 'reconciled',
      checked_at: now,
    };
    rows.push(BMoneyReceiptSchema.parse(row));
    if (earmarked) {
      for (const [fileNumber, ids] of [...pair.txn].sort((a, b) => a[0] - b[0])) {
        txn.push({
          rowKey,
          fileNumber,
          transactionIds: [...ids].sort(),
          earmarks: pair.earmarks.get(fileNumber) ?? [],
        });
      }
    }
  }
  return { rows, txn };
}

/** A positive contribution row, with the date the row itself carries (null when it has none). */
type ContributionRow = Contribution &
  Indexed & { channel: Channel; cents: number; rowDate: string | null };

function sb23Row(
  row: Sb23,
  id: string,
  read: RawRead,
  fallbackDate: string,
  contributions: ContributionRow[],
  cancels: (Cancellation & Indexed & { channel: Channel })[],
  earmarkAmounts: Map<number, number[]>,
): void {
  if (row.memo) {
    return;
  }
  const channel: Channel = row.earmarkText ? 'earmarked_through' : 'direct';
  if (row.earmarkText && row.cents > 0) {
    const amounts = earmarkAmounts.get(read.cycle) ?? [];
    amounts.push(row.cents);
    earmarkAmounts.set(read.cycle, amounts);
  }
  if (row.recipientCommitteeId === null || row.cents === 0) {
    return;
  }
  const base = {
    id,
    recipient: `${row.recipientCommitteeId}|${channel}`,
    cycle: read.cycle,
    date: row.date ?? fallbackDate,
    fileNumber: read.fileNumber,
    transactionId: row.transactionId,
    channel,
  };
  if (row.cents > 0) {
    contributions.push({ ...base, amountCents: row.cents, cents: row.cents, rowDate: row.date });
  } else {
    cancels.push({ ...base, amountCents: -row.cents, kind: 'void' });
  }
}

function sa16Row(
  row: Sa16,
  id: string,
  read: RawRead,
  fallbackDate: string,
  cancels: (Cancellation & Indexed & { channel: Channel })[],
): void {
  // A refund the recipient committee made of the filer's own contribution (line 16).
  if (row.memo || row.refundingCommitteeId === null || row.cents <= 0) {
    return;
  }
  cancels.push({
    id,
    recipient: `${row.refundingCommitteeId}|direct`,
    cycle: read.cycle,
    date: row.date ?? fallbackDate,
    amountCents: row.cents,
    kind: 'refund',
    fileNumber: read.fileNumber,
    transactionId: null,
    channel: 'direct',
  });
}

// ---------------------------------------------------------------------------------------------
// State and report files

const CommitteeIds = z.array(FecCommitteeIdSchema).max(100_000);

/** `pipeline-state/funding/raw-progress.json`: where the backfill stands. */
export const RawProgressSchema = z.strictObject({
  version: z.literal(1),
  updated_at: IsoInstantSchema,
  sessions: z
    .array(
      z.strictObject({
        started_at: IsoInstantSchema,
        stopped_at: IsoInstantSchema,
        fetched: z.int().min(0),
        reason: z.enum(['complete', 'time_limit', 'daily_cap']),
      }),
    )
    .max(10_000),
  cycles: z.record(
    z.string().regex(/^\d{4}$/),
    z.strictObject({ done: CommitteeIds, pending: CommitteeIds }),
  ),
});
export type RawProgress = z.infer<typeof RawProgressSchema>;

const FileNumber = z.int().min(1).max(99_999_999);

/** `stage-out/s07-money-raw/US/run-report.json`: counts and ids only. */
export const RawRunReportSchema = z.strictObject({
  version: z.literal(1),
  run_id: z.string().min(1).max(64),
  generated_at: IsoInstantSchema,
  mode: z.enum(['weekly', 'backfill', 'committee']),
  stopped: z.enum(['time_limit', 'daily_cap']).nullable(),
  counts: z.strictObject({
    committees_selected: z.int().min(0),
    committee_cycles_read: z.int().min(0),
    reconciled: z.int().min(0),
    unreconciled: z.int().min(0),
    reader_error: z.int().min(0),
    unfetched: z.int().min(0),
    no_filings: z.int().min(0),
    not_reached: z.int().min(0),
    filings_fetched: z.int().min(0),
    filings_stored: z.int().min(0),
    filings_read: z.int().min(0),
    rows: z.int().min(0),
    topic_listed: z.int().min(0),
  }),
  filing_list: z.record(FecCommitteeIdSchema, z.enum(['api', 'bulk_and_log'])),
  lookups_skipped: z.boolean(),
  raw_unfetched: z.array(
    z.strictObject({
      committee_id: FecCommitteeIdSchema,
      file_number: FileNumber,
      reason: z.enum(['refused', 'unavailable', 'deferred']),
    }),
  ),
  faults: z.array(
    z.strictObject({
      committee_id: FecCommitteeIdSchema,
      cycle: CycleSchema.nullable(),
      file_number: FileNumber.nullable(),
      reason: z.string().min(1).max(40),
      line: z.int().min(1).nullable(),
    }),
  ),
  gaps: z.array(
    z.strictObject({
      committee_id: FecCommitteeIdSchema,
      cycle: CycleSchema,
      kind: z.enum(['gap', 'missing_start']),
      gap_after: IsoDateSchema.nullable(),
    }),
  ),
  unreconciled: z.array(z.strictObject({ committee_id: FecCommitteeIdSchema, cycle: CycleSchema })),
});
export type RawRunReport = z.infer<typeof RawRunReportSchema>;

/**
 * `pipeline-state/funding/raw-backfill/<committee>.json`: one committee a backfill has read, written
 * as soon as it is read so that a run stopped from outside loses only the committee in flight. Its
 * transaction ids are already under `funding-private/txn/`, and it holds none. The next backfill
 * takes it as read; the run that writes it to the stage output deletes it with its raw objects.
 */
export const RawBackfillEntrySchema = z.strictObject({
  version: z.literal(1),
  run_id: z.string().min(1).max(64),
  read_at: IsoInstantSchema,
  committee_id: FecCommitteeIdSchema,
  filing_list: z.enum(['api', 'bulk_and_log']),
  cycles: z
    .array(
      z.strictObject({
        cycle: CycleSchema,
        outcome: RawCommitteeOutcomeSchema,
        line: RawCheckLineSchema.nullable(),
        rows: z.array(BMoneyReceiptSchema).max(500_000),
      }),
    )
    .max(20),
  /** The raw objects read for it, deleted once its rows are in the stage output. */
  file_numbers: z.array(FileNumber).max(100_000),
  raw_unfetched: RawRunReportSchema.shape.raw_unfetched,
  faults: RawRunReportSchema.shape.faults,
  gaps: RawRunReportSchema.shape.gaps,
  unreconciled: RawRunReportSchema.shape.unreconciled,
});
export type RawBackfillEntry = z.infer<typeof RawBackfillEntrySchema>;

/** The stage files of one cycle; the runner's file names hold no hyphen. */
export function rawRowsFile(cycle: number): string {
  return `rows_${String(cycle)}`;
}

export function rawChecksFile(cycle: number): string {
  return `checks_${String(cycle)}`;
}

export const RAW_RUN_REPORT = 'run-report.json';

/** The rows of the newest complete output's file, or [] when there is none. */
async function previousRows<T>(ctx: RunContext, file: string, schema: z.ZodType<T>): Promise<T[]> {
  const meta = await readStageMeta(ctx.bucket, RAW_STAGE, SCOPE);
  if (meta === null || !meta.files.some((entry) => entry.name === file)) {
    return [];
  }
  const out: T[] = [];
  try {
    for await (const row of readStageRows(ctx, RAW_STAGE, SCOPE, file, schema)) {
      out.push(row);
    }
  } catch (error) {
    ctx.log.warn('money.raw_previous_unreadable', {
      file,
      errorClass: error instanceof Error ? error.name : 'UnknownError',
    });
    return [];
  }
  return out;
}

async function readProgress(ctx: RunContext): Promise<RawProgress | null> {
  try {
    return await ctx.bucket.getJson(
      bucketKeys.fundingStateKey('raw-progress.json'),
      RawProgressSchema,
    );
  } catch (error) {
    if (error instanceof BucketJsonError) {
      ctx.log.warn('money.raw_progress_invalid', {});
      return null;
    }
    throw error;
  }
}

/** The backfill journal: each readable entry by committee, and the key of every entry found. */
async function readJournal(
  ctx: RunContext,
): Promise<{ entries: Map<string, RawBackfillEntry>; keys: string[] }> {
  const entries = new Map<string, RawBackfillEntry>();
  const keys: string[] = [];
  let invalid = 0;
  for await (const info of ctx.bucket.list(bucketKeys.rawBackfillPrefix())) {
    keys.push(info.key);
    try {
      const entry = await ctx.bucket.getJson(info.key, RawBackfillEntrySchema);
      if (entry !== null && info.key === bucketKeys.rawBackfillEntry(entry.committee_id)) {
        entries.set(entry.committee_id, entry);
      }
    } catch (error) {
      if (!(error instanceof BucketJsonError)) {
        throw error;
      }
      // An unreadable entry is read again as a committee and replaced.
      invalid += 1;
    }
  }
  if (invalid > 0) {
    ctx.log.warn('money.raw_journal_invalid', { entries: invalid });
  }
  return { entries, keys };
}

/**
 * The backfill's answer to SIGTERM (the workflow's `timeout`): the run stops as at its time limit,
 * writes its output and its place, and returns. Should it still be running `graceMs` later (a
 * request in flight), the process exits; the committees read until then are in the journal.
 */
export function stopOnSigterm(
  log: Logger,
  opts: {
    graceMs?: number;
    exit?: (code: number) => void;
    target?: Pick<NodeJS.EventEmitter, 'on' | 'off'>;
  } = {},
): { signal: AbortSignal; dispose: () => void } {
  const graceMs = opts.graceMs ?? TERM_GRACE_MS;
  const target = opts.target ?? process;
  const exit =
    opts.exit ??
    ((code: number) => {
      process.exit(code);
    });
  const controller = new AbortController();
  const onTerm = (): void => {
    if (controller.signal.aborted) {
      return;
    }
    log.warn('money.raw_stop_requested', { signal: 'SIGTERM', graceMs });
    controller.abort();
    // The timer keeps no process alive; it ends one that is still running at the deadline.
    setTimeout(() => {
      log.warn('money.raw_stop_forced', { graceMs });
      exit(143);
    }, graceMs).unref();
  };
  target.on('SIGTERM', onTerm);
  return {
    signal: controller.signal,
    dispose: () => {
      target.off('SIGTERM', onTerm);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The stage

type Candidate = { fileNumber: number; filedOn: string | null };

type CycleOutcome = {
  outcome: RawCommitteeOutcome;
  line: RawCheckLine | null;
  rows: BMoneyReceipt[];
};

type Work = { committeeId: string; cycles: number[] };

const F3X = /^F3X/;

function toleranceFor(
  tolerances: FundingFiles['tolerances'],
  committeeId: string,
  cycle: number,
): number | null {
  return (
    tolerances.find((entry) => entry.entity === `fec:${committeeId}` && entry.cycle === cycle)
      ?.tolerance_bp ?? null
  );
}

function cycleOrNull(date: string | null): number | null {
  if (date === null) {
    return null;
  }
  try {
    return cycleOfDate(date);
  } catch {
    return null;
  }
}

/** The F3X check of one read filing (rule 6). */
function filingCheck(
  header: FilingHeader,
  read: Extract<FilingRead, { kind: 'ok' }>,
): RawFilingCheck {
  let ownCents = 0;
  let earmarkCents = 0;
  let rows = 0;
  for (const row of read.rows) {
    if (row.type === 'SB23' && !row.memo) {
      rows += 1;
      if (row.earmarkText) {
        earmarkCents += row.cents;
      } else {
        ownCents += row.cents;
      }
    }
  }
  const line23 = read.checks.find((check) => check.line === '23');
  const line16 = read.checks.find((check) => check.line === '16');
  const form = header.form === 'F3XA' || header.form === 'F3XT' ? header.form : 'F3XN';
  return {
    fileNumber: header.fileNumber,
    form,
    coverageFrom: header.coverageFrom ?? '',
    coverageThrough: header.coverageThrough ?? '',
    amends: header.amendsFileNumber,
    line23Cents: line23?.summaryCents ?? 0,
    rowsCents: line23?.rowsCents ?? 0,
    rows,
    ownCents,
    earmarkCents,
    line16Cents: line16?.summaryCents ?? null,
    line16RowsCents: line16?.rowsCents ?? null,
  };
}

/**
 * The cycles read during a regular raw-filing run on `today`: the current two-year cycle, plus
 * the closed prior even-year cycle during January through April of an odd-numbered year so
 * post-election and year-end federal reports (due January 31) and their amendments are read.
 */
export function rawReadCycles(today: string): ReadonlySet<number> {
  const current = cycleOfDate(today);
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  if (Number.isInteger(year) && year % 2 === 1 && month >= 1 && month <= 4) {
    return new Set([current, current - 2]);
  }
  return new Set([current]);
}

/** The work list, in the order the run reads it: resume pending work first, favoring current filings within each group. */
function workList(
  ctx: RunContext,
  inputs: RawReadInputs,
  opts: RawReadOptions,
  progress: RawProgress | null,
  readBefore: (committeeId: string, cycle: number) => boolean,
): Work[] {
  const loaded = new Set(inputs.loadedCycles);
  const wanted = new Map<string, Set<number>>();
  const add = (committeeId: string, cycle: number): void => {
    const cycles = wanted.get(committeeId) ?? new Set<number>();
    cycles.add(cycle);
    wanted.set(committeeId, cycles);
  };
  const current = cycleOfDate(ctx.today);
  const activeCycles = rawReadCycles(ctx.today);
  for (const entry of inputs.selection) {
    if (!loaded.has(entry.cycle)) {
      continue;
    }
    if (opts.committee !== null) {
      if (entry.committeeId === opts.committee) {
        add(entry.committeeId, entry.cycle);
      }
    } else if (opts.backfill) {
      if (!readBefore(entry.committeeId, entry.cycle)) {
        add(entry.committeeId, entry.cycle);
      }
    } else if (activeCycles.has(entry.cycle)) {
      add(entry.committeeId, entry.cycle);
    }
  }
  if (opts.committee !== null && !wanted.has(opts.committee)) {
    for (const cycle of inputs.loadedCycles) {
      add(opts.committee, cycle);
    }
  }
  const pendingFirst = new Set(
    Object.values(progress?.cycles ?? {}).flatMap((cycle) => cycle.pending),
  );
  return [...wanted.entries()]
    .map(([committeeId, cycles]) => ({ committeeId, cycles: [...cycles].sort((a, b) => a - b) }))
    .sort(
      (a, b) =>
        Number(!pendingFirst.has(a.committeeId)) - Number(!pendingFirst.has(b.committeeId)) ||
        Number(b.cycles.includes(current)) - Number(a.cycles.includes(current)) ||
        a.committeeId.localeCompare(b.committeeId),
    );
}

type RunState = {
  stopped: 'time_limit' | 'daily_cap' | null;
  fetched: number;
  stored: number;
  read: number;
  rateLimited: { rateLimited: boolean };
  report: Omit<RawRunReport, 'counts' | 'version' | 'run_id' | 'generated_at' | 'mode' | 'stopped'>;
  /** Raw objects of committees whose outputs this run writes; deleted after the stage output. */
  toDelete: Pick<PostedFilingRequest, 'committeeId' | 'fileNumber'>[];
  /** Private lines not yet written: a run that keeps no journal writes them with its output. */
  txn: RawTxnLine[];
};

/** True once the run must start nothing more: asked to stop, or a backfill past its time limit. */
function mustStop(opts: RawReadOptions): boolean {
  return opts.signal?.aborted === true || (opts.backfill && opts.elapsedMs() > BACKFILL_LIMIT_MS);
}

/** The filing list of one committee for its cycles (rule 2); null when the run stopped first. */
async function filingList(
  ctx: RunContext,
  inputs: RawReadInputs,
  opts: RawReadOptions,
  work: Work,
  state: RunState,
): Promise<{ list: 'api' | 'bulk_and_log'; candidates: Candidate[] } | null> {
  const key = ctx.env.FEC_API_KEY;
  if (key !== null && !state.rateLimited.rateLimited) {
    const found: Candidate[] = [];
    let complete = true;
    for (const cycle of work.cycles) {
      // Each listing is paced OpenFEC requests; a stopped run asks for none.
      if (mustStop(opts)) {
        state.stopped = 'time_limit';
        return null;
      }
      const listed = await listF3xFilings(ctx, key, work.committeeId, cycle, state.rateLimited);
      if (listed === null) {
        complete = false;
        break;
      }
      for (const filing of listed) {
        if (F3X.test(filing.formType.toUpperCase())) {
          found.push({ fileNumber: filing.fileNumber, filedOn: filing.receiptDate });
        }
      }
    }
    if (complete) {
      return { list: 'api', candidates: dedupe(found) };
    }
  }
  state.report.lookups_skipped = true;
  const wanted = new Set(work.cycles);
  const logged = inputs.filingsLog.filter(
    (entry) => entry.committeeId === work.committeeId && F3X.test(entry.form.toUpperCase()),
  );
  const byNumber = new Map(logged.map((entry) => [entry.fileNumber, entry]));
  const found: Candidate[] = [];
  for (const entry of logged) {
    const cycle = cycleOrNull(entry.coverageThrough);
    if (cycle === null || wanted.has(cycle)) {
      found.push({ fileNumber: entry.fileNumber, filedOn: entry.filedOn });
    }
  }
  const bulk = (inputs.bulkFileNumbers.get(work.committeeId) ?? []).filter((n) => !byNumber.has(n));
  // A cached header tells a bulk file number's cycle without a request.
  const cached = await loadFilingHeaders(ctx, bulk);
  for (const fileNumber of bulk) {
    const cycle = cycleOrNull(cached.get(fileNumber)?.coverageThrough ?? null);
    if (cycle === null || wanted.has(cycle)) {
      found.push({ fileNumber, filedOn: null });
    }
  }
  return { list: 'bulk_and_log', candidates: dedupe(found) };
}

function dedupe(found: readonly Candidate[]): Candidate[] {
  const out = new Map<number, Candidate>();
  for (const candidate of found) {
    const held = out.get(candidate.fileNumber);
    if (held === undefined || (held.filedOn === null && candidate.filedOn !== null)) {
      out.set(candidate.fileNumber, candidate);
    }
  }
  return [...out.values()].sort((a, b) => a.fileNumber - b.fileNumber);
}

/** What reading one committee gave, before it joins the run's output (and a backfill's journal). */
type CommitteeRead = {
  perCycle: Map<number, CycleOutcome>;
  list: 'api' | 'bulk_and_log';
  /** The file numbers whose raw objects it read. */
  fileNumbers: number[];
  unfetched: RawRunReport['raw_unfetched'];
  faults: RawRunReport['faults'];
  gaps: RawRunReport['gaps'];
  unreconciled: RawRunReport['unreconciled'];
  txn: RawTxnLine[];
};

type CommitteeResult = { kind: 'not_reached' } | { kind: 'done'; read: CommitteeRead };

async function readCommittee(
  ctx: RunContext,
  mapping: FecMapping,
  inputs: RawReadInputs,
  opts: RawReadOptions,
  work: Work,
  state: RunState,
): Promise<CommitteeResult> {
  const { committeeId } = work;
  const listed = await filingList(ctx, inputs, opts, work, state);
  if (listed === null) {
    return { kind: 'not_reached' };
  }
  const read: CommitteeRead = {
    perCycle: new Map(),
    list: listed.list,
    fileNumbers: [],
    unfetched: [],
    faults: [],
    gaps: [],
    unreconciled: [],
    txn: [],
  };
  const logCycle = new Map(
    inputs.filingsLog
      .filter((entry) => entry.committeeId === committeeId)
      .map((entry) => [entry.fileNumber, cycleOrNull(entry.coverageThrough)] as const),
  );
  const headers: FilingHeader[] = [];
  const bytesOf = new Map<number, Uint8Array>();
  const unfetchedCycles = new Set<number | null>();
  let readerFault: { reason: string; line: number | null; fileNumber: number } | null = null;

  for (const candidate of listed.candidates) {
    // A stopped run starts no fetch; the objects already fetched stay for the next run.
    if (mustStop(opts)) {
      state.stopped = 'time_limit';
      return { kind: 'not_reached' };
    }
    const req: PostedFilingRequest = {
      committeeId,
      fileNumber: candidate.fileNumber,
      filedOn: candidate.filedOn,
    };
    const result = await fetchPostedFiling(ctx, req);
    if (result.kind === 'deferred') {
      state.stopped = 'daily_cap';
      return { kind: 'not_reached' };
    }
    if (result.kind !== 'ok') {
      read.unfetched.push({
        committee_id: committeeId,
        file_number: candidate.fileNumber,
        reason: result.kind,
      });
      unfetchedCycles.add(logCycle.get(candidate.fileNumber) ?? null);
      continue;
    }
    read.fileNumbers.push(candidate.fileNumber);
    if (result.via === 'stored') {
      state.stored += 1;
    } else {
      state.fetched += 1;
    }
    const header = readFilingHeader(result.bytes, mapping);
    if ('error' in header) {
      readerFault ??= { reason: header.error, line: 1, fileNumber: candidate.fileNumber };
      continue;
    }
    if (!F3X.test(header.form)) {
      continue;
    }
    await writeFilingHeader(ctx, {
      fileNumber: candidate.fileNumber,
      committeeId,
      form: header.form,
      reportCode: header.reportType,
      coverageFrom: header.coverageFrom,
      coverageThrough: header.coverageThrough,
      amends: header.amendsFileNumber,
      readAt: ctx.now.toISOString(),
    });
    const cycle = cycleOrNull(header.coverageThrough);
    if (cycle === null || !work.cycles.includes(cycle)) {
      continue;
    }
    headers.push({ ...header, fileNumber: candidate.fileNumber });
    bytesOf.set(candidate.fileNumber, result.bytes);
  }

  // Reading and checking makes no request, so it runs to the end once the fetches are in.
  const perCycle = read.perCycle;
  const reconciledReads: RawRead[] = [];
  for (const cycle of work.cycles) {
    if (readerFault !== null) {
      perCycle.set(cycle, { outcome: 'reader_error', line: null, rows: [] });
      continue;
    }
    if (unfetchedCycles.has(cycle) || unfetchedCycles.has(null)) {
      perCycle.set(cycle, { outcome: 'unfetched', line: null, rows: [] });
      continue;
    }
    const ofCycle = headers.filter((header) => cycleOrNull(header.coverageThrough) === cycle);
    const latest = selectLatestAmendments(ofCycle);
    const run = contiguousRun(latest, cycle);
    if (latest.length > 0 && run.kept.length === 0) {
      read.gaps.push({
        committee_id: committeeId,
        cycle,
        kind: 'missing_start',
        gap_after: null,
      });
    } else if (run.gapAfter !== null) {
      read.gaps.push({
        committee_id: committeeId,
        cycle,
        kind: 'gap',
        gap_after: run.gapAfter,
      });
    }
    const checks: RawFilingCheck[] = [];
    const reads: RawRead[] = [];
    for (const header of run.kept) {
      const bytes = bytesOf.get(header.fileNumber) ?? new Uint8Array();
      const one = readFiling(bytes, mapping, {
        fileNumber: header.fileNumber,
        lines: ['SB23', 'SA16'],
      });
      state.read += 1;
      if (one.kind === 'error') {
        readerFault = { reason: one.reason, line: one.line, fileNumber: header.fileNumber };
        break;
      }
      checks.push(filingCheck(header, one));
      reads.push({ committeeId, cycle, fileNumber: header.fileNumber, bytes, read: one });
    }
    if (readerFault !== null) {
      // A reader error stops this committee for the run.
      for (const each of work.cycles) {
        perCycle.set(each, { outcome: 'reader_error', line: null, rows: [] });
      }
      reconciledReads.length = 0;
      break;
    }
    const outcome: RawCommitteeOutcome =
      checks.length === 0
        ? 'no_filings'
        : line23FromRaw(checks, toleranceFor(inputs.tolerances, committeeId, cycle));
    const sum = (pick: (check: RawFilingCheck) => number | null): number =>
      checks.reduce((total, check) => total + (pick(check) ?? 0), 0);
    perCycle.set(cycle, {
      outcome,
      rows: [],
      line: {
        committeeId,
        cycle,
        outcome,
        checks,
        through: run.kept[run.kept.length - 1]?.coverageThrough ?? null,
        gapAfter: run.gapAfter,
        fileNumbers: run.kept.map((header) => header.fileNumber).sort((a, b) => a - b),
        ownCents: checks.length === 0 ? null : sum((check) => check.ownCents),
        earmarkCents: checks.length === 0 ? null : sum((check) => check.earmarkCents),
        line16Cents: checks.length === 0 ? null : sum((check) => check.line16Cents),
      },
    });
    if (outcome === 'reconciled') {
      reads.forEach((each) => reconciledReads.push(each));
    } else if (outcome === 'unreconciled') {
      read.unreconciled.push({ committee_id: committeeId, cycle });
    }
  }
  if (readerFault !== null) {
    read.faults.push({
      committee_id: committeeId,
      cycle: null,
      file_number: readerFault.fileNumber,
      reason: readerFault.reason,
      line: readerFault.line,
    });
    ctx.log.warn('money.raw_reader_fault', {
      committeeId,
      fileNumber: readerFault.fileNumber,
      reason: readerFault.reason,
      line: readerFault.line,
    });
    return { kind: 'done', read };
  }
  const built = rowsFromReads(reconciledReads, mapping, inputs, ctx.now.toISOString());
  for (const row of built.rows) {
    perCycle.get(row.cycle)?.rows.push(row);
  }
  read.txn = built.txn;
  return { kind: 'done', read };
}

/** Writes private lines (rule 12): one file per cycle, recipient and giving committee. */
async function writeTxnLines(ctx: RunContext, lines: readonly RawTxnLine[]): Promise<void> {
  const files = new Map<
    string,
    { cycle: number; recipient: string; committee: string; lines: RawTxnLine[] }
  >();
  for (const line of lines) {
    const parts = /^fec:(\d{4}):(C\d{8}):(C\d{8}):/.exec(line.rowKey);
    if (parts === null) {
      continue;
    }
    const [, cycleText = '', recipient = '', committee = ''] = parts;
    const key = `${cycleText}|${recipient}|${committee}`;
    const file = files.get(key) ?? { cycle: Number(cycleText), recipient, committee, lines: [] };
    file.lines.push(line);
    files.set(key, file);
  }
  for (const file of [...files.values()].sort((a, b) =>
    `${String(a.cycle)}${a.recipient}${a.committee}`.localeCompare(
      `${String(b.cycle)}${b.recipient}${b.committee}`,
    ),
  )) {
    const parsed = file.lines.map((line) =>
      PrivateTxnLineSchema.parse({
        row_key: line.rowKey,
        file_number: line.fileNumber,
        transaction_ids: line.transactionIds,
        earmarks: line.earmarks,
      }),
    );
    await ctx.bucket.putBytes(
      bucketKeys.txnKey(file.cycle, file.recipient, file.committee),
      encodeNdjsonGz(parsed),
      'application/gzip',
    );
  }
}

/** A committee's read as its journal entry; its private lines are written beside it. */
function journalEntry(ctx: RunContext, work: Work, read: CommitteeRead): RawBackfillEntry {
  return {
    version: 1,
    run_id: ctx.runId,
    read_at: ctx.now.toISOString(),
    committee_id: work.committeeId,
    filing_list: read.list,
    cycles: [...read.perCycle.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([cycle, value]) => ({
        cycle,
        outcome: value.outcome,
        line: value.line,
        rows: value.rows,
      })),
    file_numbers: [...new Set(read.fileNumbers)].sort((a, b) => a - b),
    raw_unfetched: read.unfetched,
    faults: read.faults,
    gaps: read.gaps,
    unreconciled: read.unreconciled,
  };
}

/** A journal entry as the read of `work`; null when it lacks one of the work's cycles. */
function resumedRead(entry: RawBackfillEntry, work: Work): CommitteeRead | null {
  const wanted = new Set(work.cycles);
  const perCycle = new Map<number, CycleOutcome>();
  for (const each of entry.cycles) {
    if (wanted.has(each.cycle)) {
      perCycle.set(each.cycle, { outcome: each.outcome, line: each.line, rows: each.rows });
    }
  }
  if (perCycle.size !== wanted.size) {
    return null;
  }
  return {
    perCycle,
    list: entry.filing_list,
    fileNumbers: entry.file_numbers,
    unfetched: entry.raw_unfetched,
    faults: entry.faults,
    gaps: entry.gaps.filter((gap) => wanted.has(gap.cycle)),
    unreconciled: entry.unreconciled.filter((each) => wanted.has(each.cycle)),
    txn: [],
  };
}

const JOURNAL_COMMITTEE = /\/(C\d{8})\.json$/;

/** The outcomes that replace a committee's previous lines; the others keep them (rule 2, rule 6). */
const REPLACING: ReadonlySet<RawCommitteeOutcome> = new Set([
  'reconciled',
  'unreconciled',
  'no_filings',
]);

/** What the run leaves for after its stage output is committed. */
type RunEnd = {
  /** The backfill's place, written once the output it describes is committed. */
  progress: (() => Promise<void>) | null;
  /** Journal entries whose committees the output now holds, and the raw objects they read. */
  journalKeys: string[];
  journalRaw: Pick<PostedFilingRequest, 'committeeId' | 'fileNumber'>[];
};

/**
 * PIPE-money-raw for the selected committees: their own F3X filings fetched once each as posted
 * files, the latest amendment per period kept, the contiguous run from the cycle's first day read
 * and checked to the cent, and rows written for every committee that reconciles. The stage output
 * is written with the runner's semantics, `_meta.json` last; a backfill's place, the raw objects
 * and its journal entries follow it, in that order.
 */
export async function readRawForCommittees(
  ctx: RunContext,
  inputs: RawReadInputs,
  opts: RawReadOptions,
): Promise<StageResult> {
  const mapping = loadFecMapping(repoRoot());
  const startedAt = ctx.now.toISOString();
  const state: RunState = {
    stopped: null,
    fetched: 0,
    stored: 0,
    read: 0,
    rateLimited: { rateLimited: false },
    report: {
      filing_list: {},
      lookups_skipped: false,
      raw_unfetched: [],
      faults: [],
      gaps: [],
      unreconciled: [],
    },
    toDelete: [],
    txn: [],
  };
  const end: RunEnd = { progress: null, journalKeys: [], journalRaw: [] };
  const box: { result: StageResult | null; failure: unknown } = { result: null, failure: null };

  const module: StageModule = {
    id: RAW_STAGE,
    milestone: 14,
    blockingChecks: [],
    states: () => Promise.resolve([SCOPE]),
    async run(_ctx, _state, stageOpts) {
      try {
        box.result = await runRaw(ctx, mapping, inputs, opts, state, stageOpts.out, startedAt, end);
        return box.result;
      } catch (error) {
        box.failure = error;
        throw error;
      }
    },
  };
  const outcome = await runStage(module, ctx, [SCOPE], { dryRun: ctx.bucket.dryRun });
  if (box.failure instanceof Error) {
    throw box.failure;
  }
  if (box.failure !== null) {
    throw new Error('the raw stage failed');
  }
  if (outcome.exitCode === 0) {
    await end.progress?.();
    if (!ctx.bucket.dryRun) {
      await deletePostedFilings(ctx, [...state.toDelete, ...end.journalRaw]);
      if (end.journalKeys.length > 0) {
        await ctx.bucket.delete(end.journalKeys);
      }
    }
  }
  if (box.result === null) {
    throw new Error('the raw stage returned no result');
  }
  return box.result;
}

async function runRaw(
  ctx: RunContext,
  mapping: FecMapping,
  inputs: RawReadInputs,
  opts: RawReadOptions,
  state: RunState,
  out: StageOutput,
  startedAt: string,
  end: RunEnd,
): Promise<StageResult> {
  const cycles = [...new Set(inputs.loadedCycles)].sort((a, b) => a - b);
  const previous = new Map<number, { rows: BMoneyReceipt[]; checks: RawCheckLine[] }>();
  for (const cycle of cycles) {
    previous.set(cycle, {
      rows: await previousRows(ctx, rawRowsFile(cycle), BMoneyReceiptSchema),
      checks: await previousRows(ctx, rawChecksFile(cycle), RawCheckLineSchema),
    });
  }
  const progress = await readProgress(ctx);
  // A weekly read can satisfy a later backfill. Use the same cycle-specific evidence for
  // scheduling and the checkpoint, even if the run stops before its first request.
  const reached = new Map<number, Set<string>>();
  for (const cycle of cycles) {
    const done = new Set(progress?.cycles[String(cycle)]?.done ?? []);
    const selected = new Set(
      inputs.selection.filter((entry) => entry.cycle === cycle).map((entry) => entry.committeeId),
    );
    for (const line of previous.get(cycle)?.checks ?? []) {
      if (line.cycle === cycle && selected.has(line.committeeId) && REPLACING.has(line.outcome)) {
        done.add(line.committeeId);
      }
    }
    reached.set(cycle, done);
  }
  const work = workList(
    ctx,
    inputs,
    opts,
    progress,
    (id, cycle) => reached.get(cycle)?.has(id) === true,
  );
  const topicListed = new Set(
    inputs.selection.filter((entry) => entry.topicListed).map((entry) => entry.committeeId),
  );
  const mode = opts.committee !== null ? 'committee' : opts.backfill ? 'backfill' : 'weekly';
  // A backfill writes each committee to the journal as it is read, and takes the entries an
  // earlier run left as read.
  const journal =
    mode === 'backfill'
      ? await readJournal(ctx)
      : { entries: new Map<string, RawBackfillEntry>(), keys: [] };

  const newLines = new Map<number, Map<string, CycleOutcome>>(cycles.map((c) => [c, new Map()]));
  const counts = {
    reconciled: 0,
    unreconciled: 0,
    reader_error: 0,
    unfetched: 0,
    no_filings: 0,
    not_reached: 0,
  };
  const taken = new Set<string>();
  let resumed = 0;
  for (const item of work) {
    const kept = journal.entries.get(item.committeeId);
    let read = kept === undefined ? null : resumedRead(kept, item);
    if (read !== null) {
      resumed += 1;
    } else {
      // The time limit and a stop request are checked before every committee: a stopped run
      // starts no listing and no fetch for the rest of the work list.
      if (state.stopped === null && mustStop(opts)) {
        state.stopped = 'time_limit';
      }
      if (state.stopped !== null) {
        counts.not_reached += item.cycles.length;
        continue;
      }
      const done = await readCommittee(ctx, mapping, inputs, opts, item, state);
      if (done.kind === 'not_reached') {
        counts.not_reached += item.cycles.length;
        continue;
      }
      read = done.read;
      if (mode === 'backfill') {
        // Private lines first, then the entry: a run stopped from outside keeps this committee.
        await writeTxnLines(ctx, read.txn);
        await ctx.bucket.putJson(
          bucketKeys.rawBackfillEntry(item.committeeId),
          journalEntry(ctx, item, read),
          RawBackfillEntrySchema,
        );
      } else {
        for (const line of read.txn) state.txn.push(line);
      }
    }
    taken.add(item.committeeId);
    state.report.filing_list[item.committeeId] = read.list;
    for (const each of read.unfetched) state.report.raw_unfetched.push(each);
    for (const each of read.faults) state.report.faults.push(each);
    for (const each of read.gaps) state.report.gaps.push(each);
    for (const each of read.unreconciled) state.report.unreconciled.push(each);
    for (const fileNumber of read.fileNumbers) {
      state.toDelete.push({ committeeId: item.committeeId, fileNumber });
    }
    for (const [cycle, cycleOutcome] of read.perCycle) {
      newLines.get(cycle)?.set(item.committeeId, cycleOutcome);
      counts[cycleOutcome.outcome] += 1;
      if (cycleOutcome.outcome !== 'unfetched') {
        reached.get(cycle)?.add(item.committeeId);
      }
    }
  }

  // Private lines first: the transaction ids behind each earmarked row.
  await writeTxnLines(ctx, state.txn);

  const files: { name: string; rows: number; sha256: string }[] = [];
  let rowCount = 0;
  for (const cycle of cycles) {
    const fresh = newLines.get(cycle) ?? new Map<string, CycleOutcome>();
    const before = previous.get(cycle) ?? { rows: [], checks: [] };
    const replaced = new Set(
      [...fresh.entries()]
        .filter(([committeeId, value]) => {
          if (REPLACING.has(value.outcome)) {
            return true;
          }
          // A failed committee with no earlier line gets a line naming the failure.
          return !before.checks.some((line) => line.committeeId === committeeId);
        })
        .map(([committeeId]) => committeeId),
    );
    const rows = [
      ...before.rows.filter((row) => row.committee_id === null || !replaced.has(row.committee_id)),
      ...[...fresh.entries()].filter(([id]) => replaced.has(id)).flatMap(([, value]) => value.rows),
    ].sort((a, b) => a.source_key.localeCompare(b.source_key));
    const checks = [
      ...before.checks.filter((line) => !replaced.has(line.committeeId)),
      ...[...fresh.entries()]
        .filter(([id]) => replaced.has(id))
        .map(
          ([committeeId, value]) =>
            value.line ?? {
              committeeId,
              cycle,
              outcome: value.outcome,
              checks: [],
              through: null,
              gapAfter: null,
              fileNumbers: [],
              ownCents: null,
              earmarkCents: null,
              line16Cents: null,
            },
        ),
    ].sort((a, b) => a.committeeId.localeCompare(b.committeeId));
    rowCount += rows.filter(
      (row) => row.committee_id !== null && replaced.has(row.committee_id),
    ).length;
    files.push(
      await out.writeRows(
        rawRowsFile(cycle),
        rows.map((row) => BMoneyReceiptSchema.parse(row)),
      ),
    );
    files.push(
      await out.writeRows(
        rawChecksFile(cycle),
        checks.map((line) => RawCheckLineSchema.parse(line)),
      ),
    );
  }
  // The own-spending files are `money-raw --own-spending`'s and the notice files `money-raw
  // --notices`'; this run keeps them as they are.
  for (const file of await carryOwnSpendingFiles(ctx, out)) {
    files.push(file);
  }
  for (const file of await carryNoticeFiles(ctx, out)) {
    files.push(file);
  }

  const report: RawRunReport = {
    version: 1,
    run_id: ctx.runId,
    generated_at: ctx.now.toISOString(),
    mode,
    stopped: state.stopped,
    counts: {
      committees_selected: work.length,
      committee_cycles_read:
        counts.reconciled + counts.unreconciled + counts.no_filings + counts.reader_error,
      ...counts,
      filings_fetched: state.fetched,
      filings_stored: state.stored,
      filings_read: state.read,
      rows: rowCount,
      topic_listed: work.filter((item) => topicListed.has(item.committeeId)).length,
    },
    ...state.report,
  };
  await ctx.bucket.putJson(
    bucketKeys.stageOut(RAW_STAGE, SCOPE, RAW_RUN_REPORT),
    report,
    RawRunReportSchema,
  );

  if (opts.backfill) {
    const stoppedAt = new Date(Date.parse(startedAt) + Math.max(0, opts.elapsedMs())).toISOString();
    end.progress = () =>
      writeProgress(ctx, progress, inputs, work, reached, state, startedAt, stoppedAt);
  }
  if (mode === 'backfill') {
    // Once the output is committed, an entry goes when its committee is in it: taken by this
    // run, or out of the work list because an earlier output holds it. An entry for a committee
    // still to read stays.
    const inWork = new Set(work.map((item) => item.committeeId));
    const keys = new Set([...taken].map((id) => bucketKeys.rawBackfillEntry(id)));
    for (const key of journal.keys) {
      const id = JOURNAL_COMMITTEE.exec(key)?.[1];
      if (id !== undefined && inWork.has(id) && !taken.has(id)) {
        continue;
      }
      keys.add(key);
      // A taken committee's raw objects are already in the run's list.
      if (id !== undefined && !taken.has(id)) {
        for (const fileNumber of journal.entries.get(id)?.file_numbers ?? []) {
          end.journalRaw.push({ committeeId: id, fileNumber });
        }
      }
    }
    end.journalKeys = [...keys].sort();
  }
  ctx.log.info('money.raw_done', {
    committees: work.length,
    reconciled: counts.reconciled,
    unreconciled: counts.unreconciled,
    readerErrors: counts.reader_error,
    unfetched: state.report.raw_unfetched.length,
    notReached: counts.not_reached,
    fetched: state.fetched,
    resumed,
    stopped: state.stopped,
  });
  return {
    files,
    checks: [
      {
        name: 'raw_reader_faults',
        passed: state.report.faults.length === 0,
        detail: `${String(state.report.faults.length)} committees stopped by a reader fault`,
      },
      {
        name: 'raw_unreconciled',
        passed: true,
        detail: `${String(state.report.unreconciled.length)} committee cycles unreconciled`,
      },
    ],
    datasets: {},
  };
}

async function writeProgress(
  ctx: RunContext,
  progress: RawProgress | null,
  inputs: RawReadInputs,
  work: readonly Work[],
  reached: ReadonlyMap<number, ReadonlySet<string>>,
  state: RunState,
  startedAt: string,
  stoppedAt: string,
): Promise<void> {
  const loaded = new Set(inputs.loadedCycles);
  const cycles: RawProgress['cycles'] = {};
  for (const cycle of [...loaded].sort((a, b) => a - b)) {
    const key = String(cycle);
    const done = reached.get(cycle) ?? new Set<string>();
    const selected = new Set(
      inputs.selection.filter((entry) => entry.cycle === cycle).map((entry) => entry.committeeId),
    );
    for (const item of work) {
      if (item.cycles.includes(cycle)) {
        selected.add(item.committeeId);
      }
    }
    const pending = [...selected].filter((id) => !done.has(id));
    cycles[key] = { done: [...done].sort(), pending: pending.sort() };
  }
  const value: RawProgress = {
    version: 1,
    updated_at: ctx.now.toISOString(),
    sessions: [
      ...(progress?.sessions ?? []),
      {
        started_at: startedAt,
        stopped_at: stoppedAt,
        fetched: state.fetched,
        reason: state.stopped ?? 'complete',
      },
    ],
    cycles,
  };
  await ctx.bucket.putJson(
    bucketKeys.fundingStateKey('raw-progress.json'),
    value,
    RawProgressSchema,
  );
}
