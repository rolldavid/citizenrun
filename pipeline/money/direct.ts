// PIPE-money-direct: the `direct`, `via_jfc` and `jfc_transfer` rows of every committee that is not
// raw-read, from the coded `pas2` and `oth` rows, with voids and the recipient's refunds netted.
// Pure: every input is an argument; no clock, environment or network (the build's `now` is passed).
// Statuses, links, raw reads and coverage ends are injected as functions, never imported.
import { moneyRowKey } from '@citizenrun/shared/funding';
import { BMoneyReceiptSchema } from '@citizenrun/shared/kinds';
import type {
  BMoneyReceipt,
  CmRow,
  CommitteeTxnRow,
  CoverageEndFn,
  LinkQueueItem,
} from './types.ts';
import { cycleEnd, cycleStart } from './period.ts';
import { matchCancellations } from './voids.ts';
import type { Cancellation, Contribution } from './voids.ts';

/** A committee's line 23 status for a cycle (PIPE-money-status). */
export type Line23Status =
  | 'reconciled'
  | 'unreconciled'
  | 'complete'
  | 'lagging'
  | 'over_itemised'
  | 'no_report'
  | 'not_yet_due';

export type LinkIndex = {
  /** Through the P, A, D or J links of covered people. */
  recipientKind(
    recipientCommitteeId: string,
    cycle: number,
  ): 'campaign' | 'leadership_pac' | 'jfc' | null;
  /** The joint committees J-linked to the campaign's person. */
  jfcsOfCampaign(campaignCommitteeId: string, cycle: number): readonly string[];
};

export type DirectInputs = {
  cycles: readonly number[];
  loadedCycles: readonly number[];
  /** `pas2` and `oth` of the loaded cycles, de-duplicated by `SUB_ID`. */
  txns: readonly CommitteeTxnRow[];
  /** Keyed `${cycle}|${committeeId}`. */
  cm: ReadonlyMap<string, CmRow>;
  isRawRead(committeeId: string, cycle: number): boolean;
  /** The non-earmark `SB23` rows of a raw-read giver to a joint committee. */
  rawOwnToJfc(giverId: string, jfcId: string, cycle: number): { ownCents: number } | null;
  line23Status(committeeId: string, cycle: number): Line23Status;
  links: LinkIndex;
  /** Committee ids of the payment platforms. */
  platforms: ReadonlySet<string>;
  coverageEnd: CoverageEndFn;
  now: string;
};

export type DirectBuild = {
  rows: BMoneyReceipt[];
  queue: LinkQueueItem[];
  earmarkGivers: string[];
  headersWanted: number[];
  counts: {
    earmarkRowsExcluded: number;
    jfcGiverRows: number;
    platformRows: number;
    noReportGivers: number;
    /** Rows left out of this run because no report behind them has a known end or a dated row. */
    rowsWithoutThrough: number;
  };
};

// ---------------------------------------------------------------------------------------------
// Shared with the spending builder

/** A source row of a money row, for its `through`, `source_files` and `source_url`. */
export type SourceRow = {
  fileNumber: number;
  /** The committee that filed the report holding the row. */
  filer: string;
  reportType: string | null;
  date: string | null;
};

const DATE_YEAR = /^(\d{4})-\d{2}-\d{2}$/;

function yearOf(date: string | null): number | null {
  const match = date === null ? null : DATE_YEAR.exec(date);
  return match?.[1] === undefined ? null : Number(match[1]);
}

function laterOf(a: string | null, b: string | null): string | null {
  if (a === null) {
    return b;
  }
  return b === null || a >= b ? a : b;
}

/**
 * The latest coverage end of the reports the rows came from. A report whose end is not known
 * contributes the latest date of the rows' own lines in it, through which the row is complete,
 * and its file number is returned in `unknown` for a header read (12b 3.1 rule 8).
 */
export function throughOf(
  rows: readonly SourceRow[],
  coverageEnd: CoverageEndFn,
): {
  through: string | null;
  unknown: number[];
  latestUnknownDate: string | null;
  knownEnd: string | null;
} {
  const byFile = new Map<number, { reportType: string | null; latest: string | null }>();
  for (const row of rows) {
    const seen = byFile.get(row.fileNumber);
    if (seen === undefined) {
      byFile.set(row.fileNumber, { reportType: row.reportType, latest: row.date });
    } else {
      seen.reportType = seen.reportType ?? row.reportType;
      seen.latest = laterOf(seen.latest, row.date);
    }
  }
  let through: string | null = null;
  let knownEnd: string | null = null;
  let latestUnknownDate: string | null = null;
  const unknown: number[] = [];
  for (const [fileNumber, report] of [...byFile].sort((a, b) => a[0] - b[0])) {
    const end = coverageEnd(fileNumber, report.reportType, yearOf(report.latest));
    if (end === null) {
      unknown.push(fileNumber);
      through = laterOf(through, report.latest);
      latestUnknownDate = laterOf(latestUnknownDate, report.latest ?? '9999-12-31');
    } else {
      through = laterOf(through, end);
      knownEnd = laterOf(knownEnd, end);
    }
  }
  return { through, unknown, latestUnknownDate, knownEnd };
}

/** The distinct file numbers, ascending, and the highest with the committee that filed it. */
export function filesOf(rows: readonly SourceRow[]): {
  files: number[];
  highest: { fileNumber: number; filer: string } | null;
} {
  const files = [...new Set(rows.map((row) => row.fileNumber))].sort((a, b) => a - b);
  const top = files[files.length - 1];
  const filer = top === undefined ? undefined : rows.find((row) => row.fileNumber === top)?.filer;
  return {
    files,
    highest: top === undefined || filer === undefined ? null : { fileNumber: top, filer },
  };
}

/** The docquery view of one report (proposal 4.3.4). */
export function docqueryUrl(filer: string, fileNumber: number): string {
  return `https://docquery.fec.gov/cgi-bin/forms/${filer}/${String(fileNumber)}/`;
}

/** Byte order, the order every key is compared in. */
export function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * The date a row is matched by: a row with no date is placed at the start of its cycle as a
 * contribution and at the end of its cycle as a cancellation, so it matches only rows it can
 * follow. The date never leaves the matcher.
 */
function matchDate(row: CommitteeTxnRow, as: 'contribution' | 'cancel'): string {
  return row.date ?? (as === 'contribution' ? cycleStart(row.cycle) : cycleEnd(row.cycle));
}

// ---------------------------------------------------------------------------------------------
// The builder

type Channel = 'direct' | 'via_jfc' | 'jfc_transfer';

type Acc = {
  cycle: number;
  channel: Channel;
  recipient: string;
  committee: string;
  via: string | null;
  gross: number;
  voids: number;
  refunds: number;
  voidsUnloaded: number;
  count: number;
  sources: CommitteeTxnRow[];
};

const CONTRIBUTION_TYPES = new Set(['24K', '24Z']);
const GIVING_KINDS = new Set(['campaign', 'leadership_pac']);
const ROW_STATUS: ReadonlySet<Line23Status> = new Set([
  'reconciled',
  'complete',
  'lagging',
  'over_itemised',
  'no_report',
  'not_yet_due',
]);
const DIRECT_STATUS: ReadonlySet<Line23Status> = new Set(['complete', 'lagging', 'over_itemised']);

function accKey(
  cycle: number,
  channel: Channel,
  recipient: string,
  committee: string,
  via: string | null,
): string {
  return `${String(cycle)}|${channel}|${recipient}|${committee}|${via ?? ''}`;
}

function rowId(row: CommitteeTxnRow, index: number): string {
  return `${String(row.fileNumber).padStart(8, '0')}|${String(index).padStart(9, '0')}`;
}

/** Builds the `direct`, `via_jfc` and `jfc_transfer` rows (PIPE-money-direct). */
export function buildDirectRows(inputs: DirectInputs): DirectBuild {
  const { links, txns } = inputs;
  const accs = new Map<string, Acc>();
  const queue: LinkQueueItem[] = [];
  const earmarkGivers = new Set<string>();
  const noReport = new Set<string>();
  const counts = {
    earmarkRowsExcluded: 0,
    jfcGiverRows: 0,
    platformRows: 0,
    noReportGivers: 0,
    rowsWithoutThrough: 0,
  };
  const ids = new Map<CommitteeTxnRow, string>();
  txns.forEach((row, index) => ids.set(row, rowId(row, index)));
  const idOf = (row: CommitteeTxnRow): string => ids.get(row) ?? '';

  const designation = (committeeId: string, cycle: number): string | null =>
    inputs.cm.get(`${String(cycle)}|${committeeId}`)?.designation ?? null;
  const isPlatform = (committeeId: string): boolean =>
    inputs.platforms.has(committeeId) || inputs.platforms.has(`fec:${committeeId}`);
  const acc = (
    cycle: number,
    channel: Channel,
    recipient: string,
    committee: string,
    via: string | null,
  ): Acc => {
    const key = accKey(cycle, channel, recipient, committee, via);
    let found = accs.get(key);
    if (found === undefined) {
      found = {
        cycle,
        channel,
        recipient,
        committee,
        via,
        gross: 0,
        voids: 0,
        refunds: 0,
        voidsUnloaded: 0,
        count: 0,
        sources: [],
      };
      accs.set(key, found);
    }
    return found;
  };

  /** Adds positive rows, then nets the matched voids and refunds (12b 3.1 rule 7). */
  function net(
    channel: Channel,
    via: string | null,
    positives: readonly { row: CommitteeTxnRow; recipient: string; committee: string }[],
    cancels: readonly {
      row: CommitteeTxnRow;
      recipient: string;
      committee: string;
      kind: 'void' | 'refund';
    }[],
  ): void {
    const contributions: Contribution[] = positives.map(({ row, recipient, committee }) => {
      const target = acc(row.cycle, channel, recipient, committee, via);
      target.gross += row.amountCents;
      target.count += 1;
      target.sources.push(row);
      return {
        id: idOf(row),
        recipient,
        cycle: row.cycle,
        date: matchDate(row, 'contribution'),
        amountCents: row.amountCents,
      };
    });
    const cancelOf = new Map<string, (typeof cancels)[number]>();
    const cancellations: Cancellation[] = cancels.map((cancel) => {
      cancelOf.set(idOf(cancel.row), cancel);
      return {
        id: idOf(cancel.row),
        recipient: cancel.recipient,
        cycle: cancel.row.cycle,
        date: matchDate(cancel.row, 'cancel'),
        amountCents: Math.abs(cancel.row.amountCents),
        kind: cancel.kind,
      };
    });
    for (const match of matchCancellations(contributions, cancellations, inputs.loadedCycles)) {
      const cancel = cancelOf.get(match.cancelId);
      if (cancel === undefined) {
        continue;
      }
      const amount = Math.abs(cancel.row.amountCents);
      if (match.outcome === 'void_unloaded') {
        const target = acc(cancel.row.cycle, channel, cancel.recipient, cancel.committee, via);
        target.voidsUnloaded += amount;
        target.sources.push(cancel.row);
        continue;
      }
      const cycle = match.nettedCycle ?? cancel.row.cycle;
      const target = acc(cycle, channel, cancel.recipient, cancel.committee, via);
      target.sources.push(cancel.row);
      if (cancel.kind === 'void') {
        target.voids += amount;
        target.count -= 1;
      } else {
        target.refunds += amount;
      }
    }
  }

  // Steps 1 to 3: direct contributions, the giver's voids and the recipient's 22Z refunds.
  const givers = new Map<
    string,
    {
      positives: { row: CommitteeTxnRow; recipient: string; committee: string }[];
      cancels: {
        row: CommitteeTxnRow;
        recipient: string;
        committee: string;
        kind: 'void' | 'refund';
      }[];
    }
  >();
  const giverOf = (giver: string) => {
    let found = givers.get(giver);
    if (found === undefined) {
      found = { positives: [], cancels: [] };
      givers.set(giver, found);
    }
    return found;
  };
  /** True when the giver's rows of the cycle can be direct rows; counts the J and platform cases. */
  const directGiver = (giver: string, cycle: number, count: boolean): boolean => {
    if (inputs.isRawRead(giver, cycle)) {
      return false;
    }
    if (designation(giver, cycle) === 'J') {
      counts.jfcGiverRows += count ? 1 : 0;
      return false;
    }
    if (isPlatform(giver)) {
      counts.platformRows += count ? 1 : 0;
      return false;
    }
    return true;
  };
  const givingKind = (recipient: string, cycle: number): boolean =>
    GIVING_KINDS.has(links.recipientKind(recipient, cycle) ?? '');

  // A contribution counts toward the period its recipient is linked in. A void or a refund is
  // collected whatever its own period's link says, because it is netted in the period of the
  // contribution it matches; a row whose period has no link is never written (12b 3.1 rule 6).
  for (const row of txns) {
    if (row.memo || row.otherId === null || row.amountCents === 0) {
      continue;
    }
    if (CONTRIBUTION_TYPES.has(row.transactionType)) {
      const giver = row.committeeId;
      const recipient = row.otherId;
      const linked = givingKind(recipient, row.cycle);
      if ((row.amountCents > 0 && !linked) || !directGiver(giver, row.cycle, linked)) {
        continue;
      }
      if (row.earmark) {
        if (linked) {
          counts.earmarkRowsExcluded += 1;
          earmarkGivers.add(giver);
        }
        continue;
      }
      const entry = giverOf(giver);
      if (row.amountCents > 0) {
        entry.positives.push({ row, recipient, committee: giver });
      } else {
        entry.cancels.push({ row, recipient, committee: giver, kind: 'void' });
      }
    } else if (row.transactionType === '22Z' && row.source === 'oth' && row.amountCents > 0) {
      const recipient = row.committeeId;
      const giver = row.otherId;
      if (directGiver(giver, row.cycle, false)) {
        giverOf(giver).cancels.push({ row, recipient, committee: giver, kind: 'refund' });
      }
    }
  }
  for (const [, entry] of [...givers].sort((a, b) => byteOrder(a[0], b[0]))) {
    net('direct', null, entry.positives, entry.cancels);
  }

  // Step 4: via_jfc, from a campaign's 18J memo rows naming a giving committee.
  const ownToJfc = new Map<string, number>();
  for (const row of txns) {
    if (
      CONTRIBUTION_TYPES.has(row.transactionType) &&
      !row.memo &&
      !row.earmark &&
      row.otherId !== null &&
      !inputs.isRawRead(row.committeeId, row.cycle)
    ) {
      const key = `${String(row.cycle)}|${row.committeeId}|${row.otherId}`;
      ownToJfc.set(key, (ownToJfc.get(key) ?? 0) + row.amountCents);
    }
  }
  const ownCents = (giver: string, jfc: string, cycle: number): number =>
    inputs.isRawRead(giver, cycle)
      ? (inputs.rawOwnToJfc(giver, jfc, cycle)?.ownCents ?? 0)
      : (ownToJfc.get(`${String(cycle)}|${giver}|${jfc}`) ?? 0);

  const viaGroups = new Map<
    string,
    { campaign: string; giver: string; cycle: number; rows: CommitteeTxnRow[] }
  >();
  for (const row of txns) {
    if (
      row.transactionType !== '18J' ||
      row.otherId === null ||
      row.earmark ||
      row.amountCents === 0 ||
      links.recipientKind(row.committeeId, row.cycle) !== 'campaign' ||
      isPlatform(row.otherId)
    ) {
      continue;
    }
    const key = `${String(row.cycle)}|${row.committeeId}|${row.otherId}`;
    let group = viaGroups.get(key);
    if (group === undefined) {
      group = { campaign: row.committeeId, giver: row.otherId, cycle: row.cycle, rows: [] };
      viaGroups.set(key, group);
    }
    group.rows.push(row);
  }
  const jfcOwn = new Map<string, number>();
  for (const [, group] of [...viaGroups].sort((a, b) => byteOrder(a[0], b[0]))) {
    const owned = [...new Set(links.jfcsOfCampaign(group.campaign, group.cycle))]
      .sort(byteOrder)
      .map((jfc) => ({ jfc, cents: ownCents(group.giver, jfc, group.cycle) }))
      .filter((own) => own.cents > 0);
    if (owned.length >= 2) {
      queue.push({
        kind: 'via_jfc_ambiguous',
        personKey: null,
        cycle: group.cycle,
        candidateId: null,
        committeeId: group.giver,
        evidence: {
          recipient_committee_id: group.campaign,
          joint_committees: owned.length,
          memo_rows: group.rows.length,
        },
      });
      continue;
    }
    const only = owned[0];
    if (only === undefined) {
      continue;
    }
    jfcOwn.set(accKey(group.cycle, 'via_jfc', group.campaign, group.giver, only.jfc), only.cents);
    net(
      'via_jfc',
      only.jfc,
      group.rows
        .filter((row) => row.amountCents > 0)
        .map((row) => ({ row, recipient: group.campaign, committee: group.giver })),
      group.rows
        .filter((row) => row.amountCents < 0)
        .map((row) => ({
          row,
          recipient: group.campaign,
          committee: group.giver,
          kind: 'void' as const,
        })),
    );
  }

  // Step 5: jfc_transfer, from a campaign's 18G rows from a joint committee J-linked to its person.
  const transfers = new Map<string, { campaign: string; jfc: string; rows: CommitteeTxnRow[] }>();
  for (const row of txns) {
    if (
      row.transactionType !== '18G' ||
      row.source !== 'oth' ||
      row.memo ||
      row.otherId === null ||
      row.amountCents === 0 ||
      links.recipientKind(row.committeeId, row.cycle) !== 'campaign' ||
      !links.jfcsOfCampaign(row.committeeId, row.cycle).includes(row.otherId) ||
      isPlatform(row.otherId)
    ) {
      continue;
    }
    const key = `${row.committeeId}|${row.otherId}`;
    let group = transfers.get(key);
    if (group === undefined) {
      group = { campaign: row.committeeId, jfc: row.otherId, rows: [] };
      transfers.set(key, group);
    }
    group.rows.push(row);
  }
  for (const [, group] of [...transfers].sort((a, b) => byteOrder(a[0], b[0]))) {
    net(
      'jfc_transfer',
      null,
      group.rows
        .filter((row) => row.amountCents > 0)
        .map((row) => ({ row, recipient: group.campaign, committee: group.jfc })),
      group.rows
        .filter((row) => row.amountCents < 0)
        .map((row) => ({
          row,
          recipient: group.campaign,
          committee: group.jfc,
          kind: 'void' as const,
        })),
    );
  }

  // Step 6: the rows.
  const rows: BMoneyReceipt[] = [];
  const headers = new Set<number>();
  const built = new Set(inputs.cycles);
  for (const a of [...accs.values()]) {
    if (!built.has(a.cycle)) {
      continue;
    }
    const amountNet = a.gross - a.voids - a.refunds;
    if (amountNet === 0 && a.voidsUnloaded === 0) {
      continue;
    }
    const recipientKind =
      a.channel === 'direct' ? links.recipientKind(a.recipient, a.cycle) : 'campaign';
    if (recipientKind !== 'campaign' && recipientKind !== 'leadership_pac') {
      continue;
    }
    const status = inputs.line23Status(a.committee, a.cycle);
    if (a.channel === 'direct' && !DIRECT_STATUS.has(status)) {
      if (status === 'no_report' || status === 'not_yet_due') {
        noReport.add(`${String(a.cycle)}|${a.committee}`);
      }
      continue;
    }
    if (!ROW_STATUS.has(status)) {
      continue;
    }
    const sources: SourceRow[] = a.sources.map((row) => ({
      fileNumber: row.fileNumber,
      filer: row.committeeId,
      reportType: row.reportType,
      date: row.date,
    }));
    const { through, unknown } = throughOf(sources, inputs.coverageEnd);
    for (const fileNumber of unknown) {
      headers.add(fileNumber);
    }
    const { files, highest } = filesOf(sources);
    if (through === null || highest === null) {
      counts.rowsWithoutThrough += 1;
      continue;
    }
    const viaName =
      a.via === null
        ? null
        : (inputs.cm.get(`${String(a.cycle)}|${a.via}`)?.name ??
          [...inputs.loadedCycles]
            .sort((x, y) => y - x)
            .map((cycle) => inputs.cm.get(`${String(cycle)}|${a.via ?? ''}`)?.name)
            .find((name) => name !== undefined) ??
          null);
    if (a.channel === 'via_jfc' && viaName === null) {
      continue;
    }
    const builtFrom =
      a.channel === 'direct' && a.sources.some((row) => row.source === 'pas2')
        ? 'bulk_pas2'
        : 'bulk_oth';
    rows.push(
      BMoneyReceiptSchema.parse({
        source_key: moneyRowKey({
          form: 'federal_contribution',
          cycle: a.cycle,
          recipientCommitteeId: a.recipient,
          committeeId: a.committee,
          channel: a.channel,
          jfcCommitteeId: a.via,
        }),
        scope: 'federal',
        cycle: a.cycle,
        channel: a.channel,
        election: null,
        election_year: null,
        position: null,
        entity_key: `fec:${a.committee}`,
        committee_id: a.committee,
        recipient_committee_id: a.recipient,
        candidate_id: null,
        state_filer_id: null,
        recipient_kind: recipientKind,
        via_committee_id: a.via,
        via_committee_name: viaName,
        jfc_own_cents:
          a.via === null
            ? null
            : (jfcOwn.get(accKey(a.cycle, 'via_jfc', a.recipient, a.committee, a.via)) ?? null),
        amount_net_cents: amountNet,
        gross_cents: a.gross,
        voids_cents: a.voids,
        refunds_cents: a.refunds,
        refund_source: a.refunds > 0 ? 'recipient_22z' : null,
        voids_unloaded_cents: a.voidsUnloaded,
        count: a.count,
        count_kind: 'contributions',
        small_group: false,
        built_from: builtFrom,
        earmark_text: false,
        notice_cents: null,
        notices_from: null,
        max_single_cents: null,
        matched_by_name: false,
        through,
        source_files: files,
        source_url: docqueryUrl(highest.filer, highest.fileNumber),
        filer_status: status,
        checked_at: inputs.now,
      }),
    );
  }
  counts.noReportGivers = noReport.size;
  rows.sort((a, b) => byteOrder(a.source_key, b.source_key));
  return {
    rows,
    queue,
    earmarkGivers: [...earmarkGivers].sort(byteOrder),
    headersWanted: [...headers].sort((a, b) => a - b),
    counts,
  };
}
