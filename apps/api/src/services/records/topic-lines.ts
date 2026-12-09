import type { Db, Tx } from '@citizenrun/db';
import {
  activeHoldsFor,
  activeOverridesFor,
  federalScope,
  filersFor,
  personCycles,
  personLinks,
  receiptsThroughLinks,
} from '@citizenrun/db/records';
import type { MoneyFilerRow, TargetRef } from '@citizenrun/db/records';
import { MoneyChannelSchema, RecipientKindSchema } from '@citizenrun/shared';
import type {
  FilerStatus,
  Logger,
  MoneyChannel,
  RecipientKind,
  TopicMoneyLine,
} from '@citizenrun/shared';
import {
  applyMoneyChanges,
  buildMoneyChanges,
  placementHidden,
  rowRecipientKind,
  topicMoneyLine,
  topicWindow,
} from '@citizenrun/shared/funding';
import { topicLineKey, topicLinesShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { applyRaceRule } from '../funding/race.ts';
import { asFilerStatus } from '../funding/rows.ts';

// The topic lines of a person (E-REC-01 step 7, L-money-topic-line): every topic with a listed
// committee gets its line, or none does (INV-78). A line names committees only; it never carries an
// amount, a count or a median (INV-77). A fixed number of statements whatever the number of topics
// and committees (00 section 6.10).

/** The line of a topic while topic lines do not show for the person: the client draws nothing. */
export const NOT_LIVE_LINE: TopicMoneyLine = {
  status: 'not_live',
  committees: [],
  window: null,
  through: null,
  checked: null,
  unchecked: null,
  uncheckedCommittees: [],
};

/** The record context of a request, with its logger. */
export type TopicLineContext = RecordContext & { log: Logger };

type PlacementDbRow = {
  source_key: string;
  issue_id: string;
  entity_id: string;
  entity_key: string;
  fec_committee_id: string | null;
  name: string;
};

const FEDERAL = 'federal';
const CAMPAIGN_DESIGNATIONS: ReadonlySet<string> = new Set(['P', 'A']);
const TOPIC_CHANNELS: readonly MoneyChannel[] = ['direct', 'earmarked_through'];

/** Every listed placement of every issue, with its committee's key and name. */
async function listedPlacements(tx: Db | Tx): Promise<PlacementDbRow[]> {
  // index: entity_topic_links_issue, donor_entities_pkey
  return tx.execute<PlacementDbRow>(
    sql`select l.source_key, l.issue_id, e.id as entity_id, e.source_key as entity_key,
               e.fec_committee_id, coalesce(e.display_name, e.name_as_filed) as name
        from entity_topic_links l
        join donor_entities e on e.id = l.entity_id
        where l.status = 'listed'`,
    'objects',
  );
}

/** The summary through-date of one period of the federal scope, or null. */
function summaryThrough(periods: unknown, cycle: number): string | null {
  if (!Array.isArray(periods)) {
    return null;
  }
  for (const period of periods as unknown[]) {
    if (typeof period !== 'object' || period === null) {
      continue;
    }
    const { cycle: periodCycle, summary_through: through } = period as Record<string, unknown>;
    if (Number(periodCycle) === cycle && typeof through === 'string') {
      return through;
    }
  }
  return null;
}

/** A stored channel and recipient kind in their vocabularies; null for a row the line never reads. */
function campaignRow(
  channel: string,
  recipientKind: string | null,
): { channel: MoneyChannel; recipientKind: RecipientKind } | null {
  const parsedChannel = MoneyChannelSchema.safeParse(channel);
  if (!parsedChannel.success) {
    return null;
  }
  const parsedKind = recipientKind === null ? null : RecipientKindSchema.safeParse(recipientKind);
  if (parsedKind !== null && !parsedKind.success) {
    return null;
  }
  try {
    const kind = rowRecipientKind(parsedChannel.data, parsedKind?.data ?? null);
    return { channel: parsedChannel.data, recipientKind: kind };
  } catch {
    // A contribution row with no recipient kind broke its gate; it qualifies for nothing.
    return null;
  }
}

/** One map per listed committee: its filer status and coverage end by period. */
function filerFacts(
  filers: readonly MoneyFilerRow[],
): Map<string, { status: Map<number, FilerStatus>; end: Map<number, string | null> }> {
  const facts = new Map<
    string,
    { status: Map<number, FilerStatus>; end: Map<number, string | null> }
  >();
  for (const filer of filers) {
    const entry = facts.get(filer.entityId) ?? { status: new Map(), end: new Map() };
    const status = asFilerStatus(filer.line23Status);
    if (status !== null) {
      entry.status.set(filer.cycle, status);
    }
    entry.end.set(filer.cycle, filer.line23SummaryThrough);
    facts.set(filer.entityId, entry);
  }
  return facts;
}

/**
 * The person's topic lines by issue, and the issues with at least one listed committee, which join
 * the topic list. While topic lines do not show for the person, or the person has no federal
 * person-cycle, both are empty and every topic carries NOT_LIVE_LINE.
 */
export async function topicLinesFor(
  tx: Db | Tx,
  ctx: TopicLineContext,
  person: { id: string; key: string; recordScope: string },
): Promise<{ lines: Map<string, TopicMoneyLine>; issuesWithListed: Set<string> }> {
  const lines = new Map<string, TopicMoneyLine>();
  const issuesWithListed = new Set<string>();
  if (!topicLinesShown(ctx, person.recordScope, FEDERAL)) {
    return { lines, issuesWithListed };
  }
  // A "none" is never printed without a searched window: no federal person-cycle, no line (L-42).
  const stored = await personCycles(tx, person.id, FEDERAL);
  if (stored.length === 0) {
    return { lines, issuesWithListed };
  }
  const cycles = await applyRaceRule(tx, stored);
  const placements = await listedPlacements(tx);
  placements.forEach((placement) => issuesWithListed.add(placement.issue_id));
  if (placements.length === 0) {
    return { lines, issuesWithListed };
  }
  const window = [...new Set(cycles.map((row) => row.cycle))].sort((a, b) => a - b);
  const newest = Math.max(...window);
  const entityIds = [...new Set(placements.map((placement) => placement.entity_id))];
  // The period before the newest is read too: the topic window may end there.
  const filers = await filersFor(tx, entityIds, [...window, newest - 2]);
  const facts = filerFacts(filers);
  const newestNotYetDue = entityIds.some(
    (id) => facts.get(id)?.status.get(newest) === 'not_yet_due',
  );
  const topicWin = topicWindow(window, newestNotYetDue);
  const topicNewest = Math.max(...topicWin);
  const cycleRows = new Map(cycles.map((row) => [row.cycle, row]));
  const racePending = cycleRows.get(topicNewest)?.coverage === 'race_pending';
  const idsChecked = topicWin.every((cycle) => cycleRows.get(cycle)?.candidateIdsChecked === true);

  const links = await personLinks(tx, person.id, FEDERAL, topicWin);
  const campaignLinkEveryCycle = topicWin.every((cycle) =>
    links.some(
      (link) =>
        link.cycle === cycle &&
        link.linkKind === 'campaign' &&
        link.fecDesignation !== null &&
        CAMPAIGN_DESIGNATIONS.has(link.fecDesignation),
    ),
  );
  const receipts = await receiptsThroughLinks(
    tx,
    links.map((link) => ({
      linkKey: link.sourceKey,
      cycle: link.cycle,
      fecCommitteeId: link.fecCommitteeId,
      fecCandidateId: link.fecCandidateId,
      filerKind: link.filerKind,
    })),
    TOPIC_CHANNELS,
  );
  const listedKeys = new Set(placements.map((placement) => placement.entity_key));
  const kept = receipts.flatMap((row) => {
    if (!listedKeys.has(row.entityKey)) {
      return [];
    }
    const parsed = campaignRow(row.channel, row.recipientKind);
    if (parsed?.recipientKind !== 'campaign') {
      return [];
    }
    return [
      {
        key: row.key,
        entityKey: row.entityKey,
        financeLinkKey: row.linkKey,
        channel: parsed.channel,
        recipientKind: parsed.recipientKind,
        cycle: row.cycle,
        countKind:
          row.countKind === 'contributions' ? ('contributions' as const) : ('none' as const),
        smallGroup: row.smallGroup,
        amountNetCents: row.amountNetCents,
        count: row.count,
        electionsInCycle: cycleRows.get(row.cycle)?.electionsInCycle ?? null,
      },
    ];
  });

  const issues = [...issuesWithListed];
  const targets: TargetRef[] = [
    ...issues.map((issueId) => ({
      targetType: 'topic_line',
      targetKey: topicLineKey(person.key, issueId),
    })),
    ...links.map((link) => ({ targetType: 'finance_link', targetKey: link.sourceKey })),
    ...placements.map((placement) => ({
      targetType: 'entity_topic_link',
      targetKey: placement.source_key,
    })),
    ...kept.map((row) => ({ targetType: 'money_row', targetKey: row.key })),
    ...[...listedKeys].map((key) => ({ targetType: 'entity_platform', targetKey: key })),
  ];
  const changes = buildMoneyChanges(
    await activeHoldsFor(tx, targets),
    await activeOverridesFor(tx, targets),
  );
  const shownRows = applyMoneyChanges(kept, changes).filter((row) => !row.hidden);
  const financeLinkHeld = links.some((link) => changes.heldFinanceLinks.has(link.sourceKey));
  const scope = await federalScope(tx);
  const fallbackThrough = scope === null ? null : summaryThrough(scope.periods, topicNewest);
  const loadedCycles = ctx.moneyScopes.get(FEDERAL)?.loadedCycles ?? [];

  let idsUnchecked = false;
  for (const issueId of issues) {
    const issuePlacements = placements.filter((placement) => placement.issue_id === issueId);
    const listed = issuePlacements.map((placement) => {
      const filer = facts.get(placement.entity_id);
      return {
        entityKey: placement.entity_key,
        fecId: placement.fec_committee_id,
        name: placement.name,
        placementHeld: placementHidden(placement.source_key, changes),
        statusByCycle: filer?.status ?? new Map<number, FilerStatus>(),
        coverageEndByCycle: filer?.end ?? new Map<number, string | null>(),
        // No table stores a committee's termination: false keeps the earliest coverage end.
        terminated: false,
      };
    });
    const issueKeys = new Set(listed.map((committee) => committee.entityKey));
    const key = topicLineKey(person.key, issueId);
    const topicLineHeld = changes.heldTopicLines.has(key);
    const topicLineOverride = changes.topicLineOverrides.has(key);
    const topicLine = topicMoneyLine({
      shown: true,
      topicLineHeld,
      financeLinkHeld,
      topicLineOverride,
      racePending,
      window: topicWin,
      loadedCycles,
      campaignLinkEveryCycle,
      idsCheckedThisBuild: idsChecked,
      listed,
      rows: shownRows
        .filter((row) => issueKeys.has(row.entityKey))
        .map((row) => ({
          entityKey: row.entityKey,
          channel: row.channel,
          recipientKind: row.recipientKind,
          cycle: row.cycle,
          amountNetCents: row.amountNetCents,
          smallGroup: row.smallGroup,
          held: row.held,
        })),
      fallbackThrough,
    });
    if (
      topicLine.status === 'under_review' &&
      !idsChecked &&
      !topicLineHeld &&
      !topicLineOverride &&
      !financeLinkHeld
    ) {
      idsUnchecked = true;
    }
    lines.set(issueId, topicLine);
  }
  if (idsUnchecked) {
    ctx.log.error('funding.ids_unchecked', { personKey: person.key });
  }
  return { lines, issuesWithListed };
}
