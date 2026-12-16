import type { Db, Tx } from '@citizenrun/db';
import { comparisonsFor, entitiesByIds, filersFor, filingsFor } from '@citizenrun/db/records';
import type {
  ComparisonRow,
  DonorEntityRow,
  FilingRow,
  FinanceFilerLinkRow,
  MoneyFilerRow,
  ReceiptRow,
  StateReceiptRow,
} from '@citizenrun/db/records';
import {
  ElectionCodeSchema,
  FilerStatusSchema,
  MoneyChannelSchema,
  RecipientKindSchema,
} from '@citizenrun/shared';
import type {
  ElectionCode,
  FilerStatus,
  Logger,
  MoneyChannel,
  MoneyGroupName,
  MoneyRow,
  RecipientKind,
} from '@citizenrun/shared';
import {
  applyMoneyChanges,
  form3lFacts,
  groupOf,
  hasRowLine,
  invalidLinkParts,
  isListed,
  isMulticandidate,
  isSpendingChannel,
  rowLineMissing,
  rowLines,
  rowLinks,
  rowRecipientKind,
  ROW_FLOOR_CENTS,
  SMALL_GROUP_MIN,
} from '@citizenrun/shared/funding';
import type {
  FilingRef,
  MoneyChanges,
  MoneyRowInput,
  RowContext,
  ShortListRow,
} from '@citizenrun/shared/funding';
import { itemUrl } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { stateScopeOf } from './scopes.ts';
import type { ScopeFacts } from './scopes.ts';

// The rows of one period of a person's Funding: the stored rows found through the person's finance
// links (D-582 item 1), minus holds and overrides, each with its lines and receipt links. Every
// lookup beside the rows is one statement for the whole period, whatever the number of rows. A
// state period's rows come through the person's state filer links only and read no filer,
// comparison or filing (a state row has none).

/** The record context of a request, with its logger. */
export type FundingReadContext = RecordContext & { log: Logger };

/** The person whose period is built. */
export type PeriodPerson = { id: string; key: string; name: string; slug: string };

/** One listed row of a period: the row as sent, its group and what its order and short list read. */
export type PeriodRow = { row: MoneyRow; group: MoneyGroupName; order: ShortListRow };

/** A row the period reads: a federal row, or a state row with its state columns. */
export type PeriodReceipt = ReceiptRow | StateReceiptRow;

type BuiltFrom = MoneyRowInput['builtFrom'];
const FEDERAL_BUILT_FROM: readonly BuiltFrom[] = [
  'raw_filing',
  'bulk_pas2',
  'bulk_oth',
  'ie_file',
  'comm_cost_file',
  'ec_file',
  'raw_form3l',
];
const STATE_BUILT_FROM: readonly BuiltFrom[] = ['state_file'];
const POSITIONS = ['support', 'oppose'] as const;
const BULK_STATUSES = ['complete', 'lagging', 'over_itemised'] as const;
type BulkStatus = (typeof BULK_STATUSES)[number];

function oneOf<T extends string>(value: string | null, values: readonly T[]): value is T {
  return value !== null && (values as readonly string[]).includes(value);
}

function asChannel(value: string): MoneyChannel | null {
  return oneOf(value, MoneyChannelSchema.options) ? value : null;
}

function asRecipientKind(value: string | null): RecipientKind | null {
  return oneOf(value, RecipientKindSchema.options) ? value : null;
}

function asElection(value: string | null): ElectionCode | null {
  return oneOf(value, ElectionCodeSchema.options) ? value : null;
}

/** A stored filer status as the wire vocabulary, or null for a value the API does not know. */
export function asFilerStatus(value: string | null): FilerStatus | null {
  return oneOf(value, FilerStatusSchema.options) ? value : null;
}

/** The committee as a row shows it: the approved display name, else the name as filed (L-39 page flag). */
export function committeeOf(entity: DonorEntityRow): MoneyRowInput['committee'] {
  return {
    key: entity.sourceKey,
    fecId: entity.fecCommitteeId,
    name: entity.displayName ?? entity.nameAsFiled,
    nameAsFiled: entity.nameAsFiled,
    fecKind: entity.fecCommitteeType,
    designation: entity.fecDesignation,
    hasPage: entity.isMajor === true && entity.retiredAt === null,
  };
}

/** The person's principal campaign committee of the period: the `P` campaign link, else the lowest campaign committee id. */
export function principalCommittee(
  links: readonly FinanceFilerLinkRow[],
): { fecId: string; name: string } | null {
  const campaign = links
    .filter((l) => l.linkKind === 'campaign' && l.fecCommitteeId !== null)
    .sort((a, b) => ((a.fecCommitteeId ?? '') < (b.fecCommitteeId ?? '') ? -1 : 1));
  const chosen = campaign.find((l) => l.fecDesignation === 'P') ?? campaign[0];
  if (chosen?.fecCommitteeId == null) {
    return null;
  }
  return { fecId: chosen.fecCommitteeId, name: chosen.committeeName ?? chosen.fecCommitteeId };
}

function comparisonKey(entityId: string, cycle: number, channel: string, group: string): string {
  return `${entityId}|${String(cycle)}|${channel}|${group}`;
}

type Lookups = {
  entities: ReadonlyMap<string, DonorEntityRow>;
  filers: Map<string, MoneyFilerRow>;
  comparisons: Map<string, ComparisonRow>;
  filings: Map<number, FilingRow>;
};

async function loadLookups(
  tx: Db | Tx,
  cycle: number,
  receipts: readonly PeriodReceipt[],
  linkByKey: ReadonlyMap<string, FinanceFilerLinkRow>,
  isState: boolean,
  stateEntities?: ReadonlyMap<string, DonorEntityRow>,
): Promise<Lookups> {
  if (isState) {
    return {
      entities: stateEntities ?? (await stateEntitiesFor(tx, receipts)),
      filers: new Map(),
      comparisons: new Map(),
      filings: new Map(),
    };
  }
  const entityIds = [...new Set(receipts.map((r) => r.entityId))];
  const fileNumbers = [...new Set(receipts.flatMap((r) => r.sourceFiles ?? []))];
  const comparisonKeys = new Map<
    string,
    { entityId: string; cycle: number; channel: string; campaignGroup: string }
  >();
  for (const r of receipts) {
    const group = linkByKey.get(r.linkKey)?.campaignGroup ?? null;
    if (r.channel === 'earmarked_through' && r.recipientKind === 'campaign' && group !== null) {
      const key = { entityId: r.entityId, cycle, channel: r.channel, campaignGroup: group };
      comparisonKeys.set(comparisonKey(r.entityId, cycle, r.channel, group), key);
    }
    const channel = asChannel(r.channel);
    if (channel !== null && isSpendingChannel(channel)) {
      const key = { entityId: r.entityId, cycle, channel, campaignGroup: 'all' };
      comparisonKeys.set(comparisonKey(r.entityId, cycle, channel, 'all'), key);
    }
  }
  const [entities, filers, comparisons, filings] = await Promise.all([
    entitiesByIds(tx, entityIds),
    filersFor(tx, entityIds, [cycle]),
    comparisonsFor(tx, [...comparisonKeys.values()]),
    filingsFor(tx, fileNumbers),
  ]);
  return {
    entities: new Map(entities.map((e) => [e.id, e])),
    filers: new Map(filers.map((f) => [f.entityId, f])),
    comparisons: new Map(
      comparisons.map((c) => [comparisonKey(c.entityId, c.cycle, c.channel, c.campaignGroup), c]),
    ),
    filings: new Map(filings.map((f) => [f.fileNumber, f])),
  };
}

/** State donors for all the requested periods, including the single period of a rows page. */
export async function stateEntitiesFor(tx: Db | Tx, receipts: readonly PeriodReceipt[]) {
  const entities = await entitiesByIds(
    tx,
    receipts.map((r) => r.entityId),
  );
  return new Map(entities.map((e) => [e.id, e]));
}

type Prepared = MoneyRowInput & { entityId: string; noticeCents: number | null };

function isStateRow(r: PeriodReceipt): r is StateReceiptRow {
  return 'stateFilerId' in r;
}

/** The stored row as the money logic reads it; null for a row the period never shows. */
function prepare(
  ctx: FundingReadContext,
  r: PeriodReceipt,
  entity: DonorEntityRow,
  link: FinanceFilerLinkRow | undefined,
  links: readonly FinanceFilerLinkRow[],
  electionsInCycle: number | null,
  isState: boolean,
): Prepared | null {
  const channel = asChannel(r.channel);
  const filerStatus = asFilerStatus(r.filerStatus);
  const builtFrom = isState ? STATE_BUILT_FROM : FEDERAL_BUILT_FROM;
  const stateChannel = channel === 'state_direct' || channel === 'state_ie';
  if (
    channel === null ||
    filerStatus === null ||
    !oneOf(r.builtFrom, builtFrom) ||
    stateChannel !== isState ||
    isStateRow(r) !== isState
  ) {
    return null;
  }
  const spending = isSpendingChannel(channel);
  let recipientCommittee: MoneyRowInput['recipientCommittee'] = null;
  let position: MoneyRowInput['position'] = null;
  let sourceUrl: string | null = null;
  if (isStateRow(r)) {
    // A state row's recipient is the state campaign account of the link it was found through.
    if (link?.stateFilerId == null || link.committeeName === null) {
      return null;
    }
    recipientCommittee = { fecId: link.stateFilerId, name: link.committeeName };
    position = oneOf(r.position, POSITIONS) ? r.position : null;
    sourceUrl = r.sourceUrl;
  } else if (!spending && r.recipientCommitteeId !== null) {
    const named =
      link?.fecCommitteeId === r.recipientCommitteeId
        ? link
        : links.find((l) => l.fecCommitteeId === r.recipientCommitteeId);
    recipientCommittee = {
      fecId: r.recipientCommitteeId,
      name: named?.committeeName ?? r.recipientCommitteeId,
    };
  }
  let smallGroup = r.smallGroup;
  let amountNetCents = r.amountNetCents;
  let count = r.count;
  let countKind: MoneyRowInput['countKind'] =
    r.countKind === 'contributions' ? 'contributions' : 'none';
  // The five rule counts individuals: a committee's own contributions are never a small group.
  if (channel === 'earmarked_through' && !smallGroup && count !== null && count < SMALL_GROUP_MIN) {
    ctx.log.warn('funding.small_group_mismatch', { key: r.key });
    smallGroup = true;
  }
  if (smallGroup) {
    amountNetCents = null;
    count = null;
    countKind = 'none';
  }
  return {
    key: r.key,
    entityKey: r.entityKey,
    financeLinkKey: r.linkKey,
    channel,
    recipientKind: asRecipientKind(r.recipientKind),
    cycle: r.cycle,
    election: asElection(r.election),
    electionYear: r.electionYear,
    committee: committeeOf(entity),
    recipientCommittee,
    viaCommitteeName: r.viaCommitteeName,
    candidateFecId: r.candidateId,
    amountNetCents,
    count,
    countKind,
    smallGroup,
    voidsUnloadedCents: r.voidsUnloadedCents,
    refundsCents: r.refundsCents,
    refundSource:
      r.refundSource === 'giver_line16' || r.refundSource === 'recipient_22z'
        ? r.refundSource
        : null,
    builtFrom: r.builtFrom,
    sourceFiles: r.sourceFiles,
    through: r.through,
    filerStatus,
    electionsInCycle,
    position,
    sourceUrl,
    entityId: r.entityId,
    noticeCents: r.noticeCents,
  };
}

function spenderOf(
  filer: MoneyFilerRow | undefined,
  all: ComparisonRow | undefined,
): RowContext['spender'] {
  if (filer === undefined && all === undefined) {
    return null;
  }
  return {
    status: asFilerStatus(filer?.spendStatus ?? null),
    totalCents: all?.spenderTotalCents ?? null,
    candidateCount: all?.spenderCandidateCount ?? null,
    through: all?.spenderThrough ?? null,
    noticeCents: filer?.ieNoticeCents ?? null,
    noticesSince: filer?.iePeriodicThrough ?? null,
  };
}

function bulkFilerOf(filer: MoneyFilerRow | undefined): RowContext['bulkFiler'] {
  if (filer?.itemisedFrom !== 'bulk' || !oneOf<BulkStatus>(filer.line23Status, BULK_STATUSES)) {
    return null;
  }
  return {
    status: filer.line23Status,
    summaryCents: filer.line23SummaryCents,
    itemisedCents: filer.line23ItemisedCents,
    summaryThrough: filer.line23SummaryThrough,
  };
}

/** The filings a row cites, each named by the committee that filed it, else its FEC id as written. */
function filesOf(r: Prepared, lookups: Lookups): { files: FilingRef[]; missing: string[] } {
  const files: FilingRef[] = [];
  const missing: string[] = [];
  for (const fileNumber of r.sourceFiles ?? []) {
    const filing = lookups.filings.get(fileNumber);
    if (filing === undefined) {
      missing.push(`file:${String(fileNumber)}`);
      continue;
    }
    let filerName = filing.filerEntityName ?? filing.filerCommitteeId;
    if (filing.filerCommitteeId === r.committee.fecId) {
      filerName = r.committee.name;
    } else if (filing.filerCommitteeId === r.recipientCommittee?.fecId) {
      filerName = r.recipientCommittee.name;
    }
    files.push({
      fileNumber,
      filerFecId: filing.filerCommitteeId,
      filerName,
      reportName: filing.reportName ?? filing.form,
      coverageFrom: filing.coverageFrom,
      coverageThrough: filing.coverageThrough,
    });
  }
  return { files, missing };
}

/**
 * The listed rows of one period, built in this order: the lookups, each row's input with the
 * stricter small-group rule, the holds and overrides, then each kept row's lines, links and shape.
 */
export async function buildPeriodRows(
  tx: Db | Tx,
  ctx: FundingReadContext,
  input: {
    person: PeriodPerson;
    cycle: number;
    electionsInCycle: number | null;
    links: readonly FinanceFilerLinkRow[];
    receipts: readonly PeriodReceipt[];
    changes: MoneyChanges;
    /** The period's money scope. */
    scope: ScopeFacts;
    /** A state period's person-cycle window_from and window_to; null for federal. */
    stateWindow: { from: string; to: string } | null;
    stateEntities?: ReadonlyMap<string, DonorEntityRow>;
  },
): Promise<{ rows: PeriodRow[]; listedSpendingRows: number; heldSpendingRows: number }> {
  const { person, cycle, links, changes } = input;
  const isState = input.scope.isState;
  const stateScope = stateScopeOf(input.scope);
  const receipts = input.receipts.filter((r) => r.cycle === cycle);
  if (receipts.length === 0) {
    return { rows: [], listedSpendingRows: 0, heldSpendingRows: 0 };
  }
  const linkByKey = new Map(links.map((l) => [l.sourceKey, l]));
  const lookups = await loadLookups(tx, cycle, receipts, linkByKey, isState, input.stateEntities);
  const prepared = receipts.flatMap((r) => {
    const entity = lookups.entities.get(r.entityId);
    const row =
      entity === undefined
        ? null
        : prepare(ctx, r, entity, linkByKey.get(r.linkKey), links, input.electionsInCycle, isState);
    return row === null ? [] : [row];
  });
  const principal = principalCommittee(links);
  const rows: PeriodRow[] = [];
  let listedSpendingRows = 0;
  let heldSpendingRows = 0;
  for (const r of applyMoneyChanges(prepared, changes)) {
    if (r.hidden || !isListed(r) || !hasRowLine(r)) {
      continue;
    }
    const spending = isSpendingChannel(r.channel);
    const recipientCommittee = spending ? principal : r.recipientCommittee;
    if (recipientCommittee === null) {
      ctx.log.warn('funding.no_campaign_committee', { key: r.key });
      continue;
    }
    const filer = lookups.filers.get(r.entityId);
    const link = linkByKey.get(r.financeLinkKey);
    const campaignGroup = link?.campaignGroup ?? null;
    const rowContext: RowContext = {
      personName: person.name,
      isMulticandidate: isMulticandidate(r.committee.fecKind),
      campaignGroup,
      comparison: null,
      spender: null,
      bulkFiler: bulkFilerOf(filer),
      held: r.held,
      stateWindow: isState ? input.stateWindow : null,
    };
    const { files, missing } = filesOf(r, lookups);
    if (r.channel === 'bundled_3l') {
      // L-money-lines: the period and threshold come from the row's Form 3L filings, all of them.
      rowContext.form3l = missing.length === 0 ? form3lFacts(files) : null;
    }
    const lacking = rowLineMissing(r, rowContext);
    if (lacking !== null) {
      ctx.log.warn('funding.row_line_missing', { key: r.key, reason: lacking });
      continue;
    }
    if (r.channel === 'earmarked_through' && campaignGroup !== null) {
      const c = lookups.comparisons.get(comparisonKey(r.entityId, cycle, r.channel, campaignGroup));
      rowContext.comparison =
        c === undefined ? null : { campaigns: c.campaignsCount ?? 0, medianCents: c.medianCents };
    }
    if (spending) {
      const all = lookups.comparisons.get(comparisonKey(r.entityId, cycle, r.channel, 'all'));
      rowContext.spender = spenderOf(filer, all);
    }
    const lines = rowLines(r, rowContext);
    let receiptLinks: MoneyRow['links'] = [];
    if (!r.held) {
      receiptLinks = rowLinks(r, {
        files,
        candidateFecId: r.candidateFecId,
        itemisedThrough: filer?.itemisedThrough ?? null,
        builtFromNotices: r.noticeCents !== null && r.noticeCents > 0,
        personName: person.name,
        stateScope,
      });
      const invalid = [
        ...missing,
        ...invalidLinkParts(r, { files, candidateFecId: r.candidateFecId, stateScope }),
      ];
      if (invalid.length > 0) {
        ctx.log.warn('funding.link_invalid', { key: r.key, parts: invalid.join(',') });
      }
    }
    const recipientKind = rowRecipientKind(r.channel, r.recipientKind);
    const amount = r.amountNetCents;
    const underFloor = amount !== null && amount > 0 && amount < ROW_FLOOR_CENTS;
    const row: MoneyRow = {
      key: r.key,
      reportTarget: { targetType: 'money_row', targetKey: r.key },
      channel: r.channel,
      recipientKind,
      recipientCommittee,
      committee: r.committee,
      cycle: r.cycle,
      election: spending ? r.election : null,
      amountCents: r.held || r.smallGroup || underFloor ? null : amount,
      count: r.held || r.smallGroup || r.countKind !== 'contributions' ? null : r.count,
      smallGroup: r.smallGroup,
      underFloor,
      line: lines.line,
      sideLine: lines.sideLine,
      notes: lines.notes,
      filerStatus: r.filerStatus,
      filerAsOf: lines.filerAsOf,
      through: r.through,
      links: receiptLinks,
      underReview: r.held,
      // From the method of the link the row was found through, never from the scope's code.
      matchedByName: link?.method === 'name_match',
      itemUrl: itemUrl({
        targetType: 'money_row',
        targetKey: r.key,
        personSlug: person.slug,
        committeeFecId: null,
      }),
    };
    rows.push({
      row,
      group: groupOf(r.channel, recipientKind),
      order: {
        channel: r.channel,
        committeeFecId: r.committee.fecId,
        election: r.election,
        key: r.key,
        // L-money-row-order: state rows follow the reviewed donor name.
        donorName: isState ? r.committee.name : null,
        recipientKind,
        amountNetCents: amount,
        smallGroup: r.smallGroup,
      },
    });
    if (spending) {
      if (r.held) {
        heldSpendingRows += 1;
      } else {
        listedSpendingRows += 1;
      }
    }
  }
  return { rows, listedSpendingRows, heldSpendingRows };
}
