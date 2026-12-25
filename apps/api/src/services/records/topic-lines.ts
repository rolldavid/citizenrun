import type { Db, Tx } from '@citizenrun/db';
import {
  activeHoldsFor,
  activeOverridesFor,
  federalScope,
  filersFor,
  moneyScopeRow,
  personCycles,
  personLinks,
  personScopes,
  receiptsThroughLinks,
  stateReceiptsThroughLinks,
} from '@citizenrun/db/records';
import type {
  FinanceFilerLinkRow,
  MoneyFilerRow,
  MoneyPersonCycleRow,
  ReceiptRow,
  TargetRef,
} from '@citizenrun/db/records';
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
import { recordShownForScope, topicLineKey, topicLinesShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { applyRaceRule } from '../funding/race.ts';
import { asFilerStatus } from '../funding/rows.ts';

// The topic lines of a person (E-REC-01 step 7, L-money-topic-line): every topic with a listed
// committee gets its line, or none does (INV-78). The lines read one money scope: federal for a
// person with a federal person-cycle, else the person's state scope; one rule for every scope. A line names committees only; it never carries an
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
  // A placement of a giver of the lines' money scope.
  source_key: string;
  issue_id: string;
  entity_id: string;
  entity_key: string;
  fec_committee_id: string | null;
  name: string;
};

const FEDERAL = 'federal';
const STATE_CODE = /^[A-Z]{2}$/;
const CAMPAIGN_DESIGNATIONS: ReadonlySet<string> = new Set(['P', 'A']);
const TOPIC_CHANNELS: readonly MoneyChannel[] = ['direct', 'earmarked_through'];
/** A state donor's own contribution to the campaign is the state form of `direct`; state spending never qualifies. */
const STATE_TOPIC_CHANNELS: readonly MoneyChannel[] = ['state_direct'];

/** Every listed placement of every issue whose giver belongs to the money scope, with its key and name. */
async function listedPlacements(tx: Db | Tx, scope: string): Promise<PlacementDbRow[]> {
  // index: entity_topic_links_issue, donor_entities_pkey
  return tx.execute<PlacementDbRow>(
    sql`select l.source_key, l.issue_id, e.id as entity_id, e.source_key as entity_key,
               e.fec_committee_id, coalesce(e.display_name, e.name_as_filed) as name
        from entity_topic_links l
        join donor_entities e on e.id = l.entity_id
        where l.status = 'listed' and e.scope = ${scope}`,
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
 * The money scope a person's topic lines read: 'federal' with a federal person-cycle; else the
 * record scope when it is a state code with a person-cycle in that money scope; else null.
 */
export async function topicLineMoneyScope(
  tx: Db | Tx,
  ctx: RecordContext,
  person: { id: string; recordScope: string },
): Promise<string | null> {
  if (!ctx.switches.fundingOn) {
    return null;
  }
  const scopes = await personScopes(tx, person.id);
  if (scopes.includes(FEDERAL)) {
    return FEDERAL;
  }
  return STATE_CODE.test(person.recordScope) && scopes.includes(person.recordScope)
    ? person.recordScope
    : null;
}

type TopicRow = {
  key: string;
  entityKey: string;
  financeLinkKey: string;
  channel: MoneyChannel;
  recipientKind: RecipientKind;
  cycle: number;
  countKind: 'contributions' | 'none';
  smallGroup: boolean;
  amountNetCents: number | null;
  count: number | null;
  electionsInCycle: number | null;
};

type ListedFacts = {
  status: ReadonlyMap<number, FilerStatus>;
  end: ReadonlyMap<number, string | null>;
};

/** The rows a line may read: from a listed giver, of a qualifying recipient kind. */
function keptRows(
  receipts: readonly ReceiptRow[],
  listedKeys: ReadonlySet<string>,
  electionsInCycle: (cycle: number) => number | null,
): TopicRow[] {
  return receipts.flatMap((row) => {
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
        electionsInCycle: electionsInCycle(row.cycle),
      },
    ];
  });
}

/** The holds and overrides in force on the lines' targets, then one line per issue (INV-78). */
async function linesByIssue(
  tx: Db | Tx,
  ctx: TopicLineContext,
  input: {
    person: { key: string };
    issues: readonly string[];
    placements: readonly PlacementDbRow[];
    links: readonly FinanceFilerLinkRow[];
    kept: readonly TopicRow[];
    factsOf: (entityId: string) => ListedFacts | undefined;
    racePending: boolean;
    noReport: boolean;
    window: readonly number[];
    loadedCycles: readonly number[];
    campaignLinkEveryCycle: boolean;
    idsChecked: boolean;
    fallbackThrough: string | null;
    isState: boolean;
  },
): Promise<Map<string, TopicMoneyLine>> {
  const { person, issues, placements, links, kept } = input;
  const lines = new Map<string, TopicMoneyLine>();
  const listedKeys = new Set(placements.map((placement) => placement.entity_key));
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

  let idsUnchecked = false;
  for (const issueId of issues) {
    const issuePlacements = placements.filter((placement) => placement.issue_id === issueId);
    const listed = issuePlacements.map((placement) => {
      const facts = input.factsOf(placement.entity_id);
      return {
        entityKey: placement.entity_key,
        // A state donor has no FEC id; its names follow the entity key.
        fecId: input.isState ? null : placement.fec_committee_id,
        name: placement.name,
        placementHeld: placementHidden(placement.source_key, changes),
        statusByCycle: facts?.status ?? new Map<number, FilerStatus>(),
        coverageEndByCycle: facts?.end ?? new Map<number, string | null>(),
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
      racePending: input.racePending,
      noReport: input.noReport,
      window: input.window,
      loadedCycles: input.loadedCycles,
      campaignLinkEveryCycle: input.campaignLinkEveryCycle,
      idsCheckedThisBuild: input.idsChecked,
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
      fallbackThrough: input.fallbackThrough,
    });
    if (
      topicLine.status === 'under_review' &&
      !input.idsChecked &&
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
  return lines;
}

/** The federal scope's lines. */
async function federalLines(
  tx: Db | Tx,
  ctx: TopicLineContext,
  person: { id: string; key: string },
  cycles: readonly MoneyPersonCycleRow[],
  placements: readonly PlacementDbRow[],
  issues: readonly string[],
): Promise<Map<string, TopicMoneyLine>> {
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
  const links = await personLinks(tx, person.id, FEDERAL, topicWin);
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
  const kept = keptRows(
    receipts,
    listedKeys,
    (cycle) => cycleRows.get(cycle)?.electionsInCycle ?? null,
  );
  const scope = await federalScope(tx);
  return linesByIssue(tx, ctx, {
    person,
    issues,
    placements,
    links,
    kept,
    factsOf: (entityId) => facts.get(entityId),
    racePending: cycleRows.get(topicNewest)?.coverage === 'race_pending',
    noReport: topicWin.some((cycle) => cycleRows.get(cycle)?.coverage === 'no_report'),
    window: topicWin,
    loadedCycles: ctx.moneyScopes.get(FEDERAL)?.loadedCycles ?? [],
    campaignLinkEveryCycle: topicWin.every((cycle) =>
      links.some(
        (link) =>
          link.cycle === cycle &&
          link.linkKind === 'campaign' &&
          link.fecDesignation !== null &&
          CAMPAIGN_DESIGNATIONS.has(link.fecDesignation),
      ),
    ),
    idsChecked: topicWin.every((cycle) => cycleRows.get(cycle)?.candidateIdsChecked === true),
    fallbackThrough: scope === null ? null : summaryThrough(scope.periods, topicNewest),
    isState: false,
  });
}

/**
 * A state scope's lines (L-money-topic-line, a state scope's line): the state's own listed donors;
 * each counts `complete` in every window period the scope has loaded, through that period's
 * summary date, since a state file is read whole for the window and a donor has no filer status.
 */
async function stateLines(
  tx: Db | Tx,
  ctx: TopicLineContext,
  person: { id: string; key: string },
  moneyScope: string,
  cycles: readonly MoneyPersonCycleRow[],
  placements: readonly PlacementDbRow[],
  issues: readonly string[],
): Promise<Map<string, TopicMoneyLine>> {
  const window = [...new Set(cycles.map((row) => row.cycle))].sort((a, b) => a - b);
  const newest = Math.max(...window);
  const cycleRows = new Map(cycles.map((row) => [row.cycle, row]));
  const loadedCycles = ctx.moneyScopes.get(moneyScope)?.loadedCycles ?? [];
  const [links, scopeRow] = await Promise.all([
    personLinks(tx, person.id, moneyScope, window),
    moneyScopeRow(tx, moneyScope),
  ]);
  const receipts = await stateReceiptsThroughLinks(
    tx,
    moneyScope,
    links.flatMap((link) =>
      link.filerKind === 'state_filer' && link.stateFilerId !== null
        ? [{ linkKey: link.sourceKey, cycle: link.cycle, stateFilerId: link.stateFilerId }]
        : [],
    ),
    STATE_TOPIC_CHANNELS,
  );
  const listedKeys = new Set(placements.map((placement) => placement.entity_key));
  const kept = keptRows(receipts, listedKeys, () => null);
  const status = new Map<number, FilerStatus>();
  const end = new Map<number, string | null>();
  for (const cycle of window) {
    if (loadedCycles.includes(cycle)) {
      status.set(cycle, 'complete');
      end.set(cycle, scopeRow === null ? null : summaryThrough(scopeRow.periods, cycle));
    }
  }
  const facts: ListedFacts = { status, end };
  return linesByIssue(tx, ctx, {
    person,
    issues,
    placements,
    links,
    kept,
    factsOf: () => facts,
    racePending: cycleRows.get(newest)?.coverage === 'race_pending',
    noReport: cycles.some((row) => row.coverage === 'no_report'),
    window,
    loadedCycles,
    campaignLinkEveryCycle: window.every((cycle) =>
      links.some(
        (link) =>
          link.cycle === cycle && link.filerKind === 'state_filer' && link.linkKind === 'campaign',
      ),
    ),
    idsChecked: window.every((cycle) => cycleRows.get(cycle)?.candidateIdsChecked === true),
    fallbackThrough: scopeRow === null ? null : summaryThrough(scopeRow.periods, newest),
    isState: true,
  });
}

/**
 * The person's topic lines by issue, and the issues with at least one listed giver, which join the
 * topic list. While topic lines do not show for the person, or the person's lines read no money
 * scope, both are empty and every topic carries NOT_LIVE_LINE.
 */
export async function topicLinesFor(
  tx: Db | Tx,
  ctx: TopicLineContext,
  person: { id: string; key: string; recordScope: string | null },
): Promise<{ lines: Map<string, TopicMoneyLine>; issuesWithListed: Set<string> }> {
  const empty = { lines: new Map<string, TopicMoneyLine>(), issuesWithListed: new Set<string>() };
  const { recordScope } = person;
  if (
    !ctx.switches.fundingOn ||
    !ctx.switches.topicLinesOn ||
    recordScope === null ||
    !recordShownForScope(ctx, recordScope)
  ) {
    return empty;
  }
  const moneyScope = await topicLineMoneyScope(tx, ctx, { id: person.id, recordScope });
  if (moneyScope === null || !topicLinesShown(ctx, recordScope, moneyScope)) {
    return empty;
  }
  // A "none" is never printed without a searched window: no person-cycle, no line (L-42).
  const stored = await personCycles(tx, person.id, moneyScope);
  if (stored.length === 0) {
    return empty;
  }
  const cycles = await applyRaceRule(tx, stored);
  const placements = await listedPlacements(tx, moneyScope);
  const issuesWithListed = new Set(placements.map((placement) => placement.issue_id));
  if (placements.length === 0) {
    return { lines: new Map(), issuesWithListed };
  }
  const issues = [...issuesWithListed];
  const lines =
    moneyScope === FEDERAL
      ? await federalLines(tx, ctx, person, cycles, placements, issues)
      : await stateLines(tx, ctx, person, moneyScope, cycles, placements, issues);
  return { lines, issuesWithListed };
}
