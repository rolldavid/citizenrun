import type { Db, Tx } from '@citizenrun/db';
import {
  categoryBreakdownsFor,
  donorCategoryScheme,
  entitiesByIds,
  peopleCyclesInScopes,
  personCycles,
  personLinks,
  receiptsThroughLinks,
  spendingLinesOf,
  spendingPayeesOf,
  stateReceiptsThroughLinks,
  unreconciledFilers,
} from '@citizenrun/db/records';
import type {
  CategoryBreakdownRead,
  DonorEntityRow,
  FinanceFilerLinkRow,
  MoneyPersonCycleRow,
  MoneyScopeRow,
  ReceiptRow,
  SpendingLineRead,
  SpendingPayeeRead,
  SpendingReach,
} from '@citizenrun/db/records';
import { civicId, displayPersonName } from '@citizenrun/shared';
import type {
  CampaignCash,
  MoneyGroup,
  MoneyGroupName,
  MoneyHistoryEntry,
  MoneyPeriod,
  MoneySources,
  OwnMoney,
  PersonMoney,
  RenderedLine,
  StateLobbyingLine,
  TotalsCheck,
} from '@citizenrun/shared';
import {
  compareRows,
  coverageLine,
  defaultPeriod,
  groupHeading,
  LIMITS_FOOTER,
  namedGiftsSumShown,
  noneLineHeld,
  OUTSIDE_CHANNELS,
  partFewGivers,
  periodLines,
  shortList,
  showAllQuery,
  stateSummaryLine,
  stateTotalLine,
  TOTALS_AGREEMENTS,
} from '@citizenrun/shared/funding';
import type {
  FewGivers,
  MoneyChanges,
  PeriodInput,
  PlatformTotalInput,
  SourceCredit,
  TotalsAgreement,
} from '@citizenrun/shared/funding';
import { fundingShown, itemUrl, line } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { resolvePerson } from '../people/resolve-person.ts';
import { loadMoneyChanges } from './changes.ts';
import { loadDisputedPeriods, withShownFigures } from './disputed.ts';
import type { DisputedPeriods } from './disputed.ts';
import {
  hasSeveralCampaigns,
  campaignTotalsOf,
  coverageFieldsOf,
  coverageOf,
  giftsOf,
  httpsOrNull,
  outsideWire,
  spendingSpanOf,
  periodSourceUrl,
  smallDonorsOf,
} from './figures.ts';
import { historyOf, readHistoryFacts } from './history.ts';
import { personLobbyingLines } from './lobbying.ts';
import {
  heldRowsOf,
  loadOutsideSpending,
  noneKeysOf,
  outsideCheckedOf,
  shownOutside,
} from './outside.ts';
import type { OutsideSpending, PeriodOutside } from './outside.ts';
import { candidateLetterOf } from './race-outside.ts';
import { applyRaceRule } from './race.ts';
import { shownPassedOn } from './passed-on.ts';
import { buildPeriodRows, stateEntitiesFor } from './rows.ts';
import type { FundingReadContext, PeriodPerson, PeriodReceipt, PeriodRow } from './rows.ts';
import {
  answeredScope,
  logUnknownAgency,
  personMoneyScopes,
  scopeFacts,
  scopeViewsOf,
} from './scopes.ts';
import type { ScopeFacts } from './scopes.ts';
import { schemeOf, sourceLinesOf, sourcesWithheldLine, toMoneySources } from './sources.ts';
import { periodSpendingOf } from './spending.ts';
import type { OwnCommittee } from './spending.ts';
import type { AmountsShown, SchemeEntry } from './sources.ts';

// E-FND-01: the Funding section of one person, from the stored rows minus holds and overrides,
// with the race rule applied again at read time. Writes nothing; the statements per request are a
// fixed number for each period shown, whatever the number of rows.

const FEDERAL = 'federal';
/** The groups of a federal period, in their order; `others` is always present. */
const GROUP_ORDER: readonly MoneyGroupName[] = [
  'campaign',
  'earmarked',
  'others',
  'leadership',
  'jfc',
  'bundled',
];
/** The groups of a state period: `others` always present, then the state's contribution rows. */
const STATE_GROUP_ORDER: readonly MoneyGroupName[] = ['others', 'state'];

/** The person a Funding read names: the survivor of a merge; null for an unknown or roster-only person. */
export async function resolveMoneyPerson(tx: Db | Tx, ref: string): Promise<PeriodPerson | null> {
  const resolved = await resolvePerson(tx, ref);
  if (resolved === null) {
    return null;
  }
  // index: people_pkey
  const [row] = await tx.execute<{ id: string; key: string; name: string; slug: string }>(
    sql`select id, source_key as key, name, slug from people where id = ${resolved.id}::uuid`,
    'objects',
  );
  return row === undefined ? null : { ...row, name: displayPersonName(row.name) };
}

/** The person's federal person-cycles, newest first, with the read-time race rule. */
export async function federalCycles(tx: Db | Tx, personId: string): Promise<MoneyPersonCycleRow[]> {
  return applyRaceRule(tx, await personCycles(tx, personId, FEDERAL));
}

/** The federal periods among a person's person-cycles. */
function federalCyclesOf(cycles: readonly MoneyPersonCycleRow[]): number[] {
  return cycles.flatMap((c) => (c.scope === FEDERAL ? [c.cycle] : []));
}

/** The default and so-far periods of a person's person-cycles (L-money-window). */
export function windowOfCycles(cycles: readonly MoneyPersonCycleRow[]): {
  defaultCycle: number | null;
  soFarCycle: number | null;
} {
  return defaultPeriod(
    cycles.map((c) => ({ cycle: c.cycle, campaignReported: c.campaignReportFiled })),
  );
}

/** What receiptsThroughLinks reads of the given links. */
export function reachOf(links: readonly FinanceFilerLinkRow[]) {
  return links.map((l) => ({
    linkKey: l.sourceKey,
    cycle: l.cycle,
    fecCommitteeId: l.fecCommitteeId,
    fecCandidateId: l.fecCandidateId,
    filerKind: l.filerKind,
  }));
}

/** What stateReceiptsThroughLinks reads of the given links: the state filer links only. */
export function stateReachOf(links: readonly FinanceFilerLinkRow[]) {
  return links.flatMap((l) =>
    l.filerKind === 'state_filer' && l.stateFilerId !== null
      ? [{ linkKey: l.sourceKey, cycle: l.cycle, stateFilerId: l.stateFilerId }]
      : [],
  );
}

/** The money changes of a request: every row, link and giver it may show, and the "none" keys. */
export function loadChangesFor(
  tx: Db | Tx,
  links: readonly FinanceFilerLinkRow[],
  receipts: readonly (ReceiptRow | PeriodReceipt)[],
  noneKeys: readonly string[],
): Promise<MoneyChanges> {
  return loadMoneyChanges(tx, {
    rowKeys: receipts.map((r) => r.key),
    financeLinkKeys: links.map((l) => l.sourceKey),
    entityKeys: receipts.map((r) => r.entityKey),
    entityLinkKeys: [],
    noneKeys,
  });
}

function typeBreakdownOf(stored: unknown): PeriodInput['typeBreakdown'] {
  if (!Array.isArray(stored)) {
    return null;
  }
  const entries: Array<{ fecKind: string; cents: number }> = [];
  for (const entry of stored as unknown[]) {
    if (typeof entry !== 'object' || entry === null) {
      return null;
    }
    const { fec_kind: kind, cents } = entry as { fec_kind?: unknown; cents?: unknown };
    if (typeof kind !== 'string' || typeof cents !== 'number') {
      return null;
    }
    entries.push({ fecKind: kind, cents });
  }
  return entries;
}

/** The date through which the scope's spending files are loaded for a period, from `money_scopes.periods`. */
export function spendingThroughOf(scope: MoneyScopeRow | null, cycle: number): string | null {
  if (scope === null || !Array.isArray(scope.periods)) {
    return null;
  }
  for (const period of scope.periods as unknown[]) {
    if (typeof period !== 'object' || period === null) {
      continue;
    }
    const p = period as { cycle?: unknown; spending_through?: unknown };
    if (p.cycle === cycle) {
      return typeof p.spending_through === 'string' ? p.spending_through : null;
    }
  }
  return null;
}

function spendingThroughFrom(scope: ScopeFacts, cycle: number): string | null {
  return scope.periods.find((p) => p.cycle === cycle)?.spendingThrough ?? null;
}

/** One stored platform_totals entry (12a PlatformTotalsSchema); null for an entry of another shape. */
type StoredPlatformTotal = { entityKey: string; amountCents: number; contributionCount: number };

function platformEntriesOf(stored: unknown): StoredPlatformTotal[] {
  if (!Array.isArray(stored)) {
    return [];
  }
  return (stored as unknown[]).flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) {
      return [];
    }
    const e = entry as {
      entity_key?: unknown;
      amount_cents?: unknown;
      contribution_count?: unknown;
    };
    return typeof e.entity_key === 'string' &&
      typeof e.amount_cents === 'number' &&
      typeof e.contribution_count === 'number'
      ? [
          {
            entityKey: e.entity_key,
            amountCents: e.amount_cents,
            contributionCount: e.contribution_count,
          },
        ]
      : [];
  });
}

/**
 * The platforms named by the covered periods' platform_totals, by entity key: one statement for the
 * whole answer, none when no covered period has an entry (L-35; D-721).
 */
export async function platformEntities(
  tx: Db | Tx,
  covered: readonly MoneyPersonCycleRow[],
): Promise<Map<string, DonorEntityRow>> {
  const keys = covered.flatMap((pc) =>
    platformEntriesOf(pc.platformTotals).map((e) => e.entityKey),
  );
  const entities = await entitiesByIds(
    tx,
    [...new Set(keys)].map((key) => civicId('donor_entities', key)),
  );
  return new Map(entities.map((e) => [e.sourceKey, e]));
}

/** A covered period's platform totals as periodLines reads them, in stored order; a retired platform is left out and logged. */
export function platformTotalsOf(
  ctx: FundingReadContext,
  personKey: string,
  pc: MoneyPersonCycleRow,
  entities: ReadonlyMap<string, DonorEntityRow>,
): PlatformTotalInput[] {
  return platformEntriesOf(pc.platformTotals).flatMap((entry) => {
    const entity = entities.get(entry.entityKey);
    if (entity === undefined) {
      ctx.log.warn('funding.platform_entity_missing', {
        personKey,
        cycle: pc.cycle,
        entityKey: entry.entityKey,
      });
      return [];
    }
    return [
      {
        entityKey: entry.entityKey,
        displayName: entity.displayName,
        nameAsFiled: entity.nameAsFiled,
        amountCents: entry.amountCents,
        contributionCount: entry.contributionCount,
      },
    ];
  });
}

function roleOf(stored: string): MoneyPeriod['role'] {
  return stored === 'candidate' || stored === 'both' ? stored : 'officeholder';
}

/** A period's rows in the published order. */
function sorted(rows: readonly PeriodRow[]): PeriodRow[] {
  return [...rows].sort((a, b) => compareRows(a.order, b.order));
}

function groupsOf(
  personName: string,
  rows: readonly PeriodRow[],
  order: readonly MoneyGroupName[] = GROUP_ORDER,
): MoneyGroup[] {
  return order.flatMap((group): MoneyGroup[] => {
    const inGroup = rows.filter((r) => r.group === group);
    if (inGroup.length === 0 && group !== 'others') {
      return [];
    }
    const byKey = new Map(inGroup.map((r) => [r.row.key, r.row]));
    const short = shortList(
      group,
      inGroup.map((r) => r.order),
    );
    return [
      {
        group,
        heading: groupHeading(group, personName),
        rows: short.flatMap((s) => {
          const row = byKey.get(s.key);
          return row === undefined ? [] : [row];
        }),
        rowCount: inGroup.length,
        showAll: inGroup.length > short.length ? showAllQuery(group) : null,
      },
    ];
  });
}

/** A period's breakdowns by the givers' category, and what is said of each. */
function sourcesOf(
  sources: MoneySources | null,
  /** The sum of the named gifts that the period's own sentence gives; null with no such sentence. */
  saidCents: number | null,
): Pick<MoneyPeriod, 'sources' | 'sourceLines' | 'committeeSourceLines' | 'sourcesWithheld'> {
  return {
    sources,
    sourceLines: sourceLinesOf(sources, 'individuals', { subject: 'campaign', saidCents }),
    committeeSourceLines: sourceLinesOf(sources, 'committees', { subject: 'campaign', saidCents }),
    sourcesWithheld: sourcesWithheldLine(sources),
  };
}

/**
 * What the person gave and lent their own campaign in a period, after the five rule has left out
 * what it leaves out (withShownFigures). A reported zero is said as one, and never as not known. Of a
 * person with several campaigns no zero is given: they may have paid into one that is not on file here.
 */
function ownMoneyOf(name: string, pc: MoneyPersonCycleRow): OwnMoney | null {
  const several = hasSeveralCampaigns(pc);
  const said = (cents: number | null): number | null => (several && cents === 0 ? null : cents);
  const givenCents = said(pc.candidateContributionsCents);
  const lentCents = said(pc.candidateLoansCents);
  if (givenCents === null && lentCents === null) {
    return null;
  }

  return {
    givenCents,
    lentCents,
    line: line(givenCents === 0 && lentCents === 0 ? 'money.own_money_none' : 'money.own_money', {
      name,
    }),
  };
}

/**
 * A period with no figures of its own. With a known reason for no report, `rows` are what others
 * spent, in the `others` group; any other coverage has none.
 */
function emptyPeriod(
  pc: MoneyPersonCycleRow,
  soFar: boolean,
  personName: string,
  scope: ScopeFacts,
  outside: PeriodOutside,
  rows: readonly PeriodRow[],
  /** The first letter of the FEC ids of the period's own office, where it is asked for. */
  letter: string | null = null,
): MoneyPeriod {
  return {
    cycle: pc.cycle,
    soFar,
    heading: soFar ? line('money.so_far', { cycle: pc.cycle }) : null,
    ...coverageFieldsOf(pc, personName),
    role: roleOf(pc.role),
    through: pc.through,
    sourceUrl: periodSourceUrl(pc, scope.stateSiteUrl, letter),
    raised: null,
    noCommitteeMoney: null,
    typeBreakdown: null,
    typeBreakdownRows: [],
    registrantTotal: null,
    individualsTotal: null,
    gifts: null,
    smallDonors: null,
    outside: outsideWire(outside, personName, pc, scope),
    outsideChecked: outsideCheckedOf(
      coverageOf(pc.coverage),
      spendingThroughFrom(scope, pc.cycle),
      outside,
    ),
    platformTotals: [],
    ...sourcesOf(null, null),
    ownMoney: null,
    totals: null,
    severalCampaigns: null,
    summary: null,
    groups: rows.length === 0 ? [] : groupsOf(personName, sorted(rows), ['others']),
    ownSpending: null,
    spending: null,
    totalsCheck: null,
    ieNone: null,
    noneItemUrls: { ie: null, committeeMoney: null },
    noneReportTargets: { ie: null, committeeMoney: null },
  };
}

async function coveredPeriod(
  tx: Db | Tx,
  ctx: FundingReadContext,
  input: {
    person: PeriodPerson;
    pc: MoneyPersonCycleRow;
    soFar: boolean;
    links: readonly FinanceFilerLinkRow[];
    receipts: readonly ReceiptRow[];
    changes: MoneyChanges;
    outside: OutsideSpending;
    disputed: DisputedPeriods;
    fewGivers: FewGivers;
    scope: ScopeFacts;
    noneKeys: ReadonlyMap<string, string>;
    scheme: ReadonlyMap<string, SchemeEntry>;
    platformTotals: readonly PlatformTotalInput[];
    spending: readonly SpendingLineRead[];
    payees: readonly SpendingPayeeRead[];
    /** The first letter of the FEC ids of the period's own office, where it is asked for. */
    letter: string | null;
  },
): Promise<MoneyPeriod> {
  const { person, pc, changes } = input;
  const cycle = pc.cycle;
  const outside = input.outside.of(pc);
  const links = input.links.filter((l) => l.cycle === cycle);
  const built = await buildPeriodRows(tx, ctx, {
    person,
    cycle,
    electionsInCycle: pc.electionsInCycle,
    links,
    receipts: input.receipts,
    changes,
    scope: input.scope,
    stateWindow: null,
  });
  // D-946: the period's breakdowns by the givers' category, under the same visibility.
  const sourceRows = input.disputed.figures(pc)
    ? []
    : await categoryBreakdownsFor(tx, { personId: person.id, scope: FEDERAL, cycle });
  const sources = toMoneySources(
    sourceRows,
    input.scheme,
    ctx.log,
    giftAmountsShown(pc, input.fewGivers),
  );
  const passedOn = shownPassedOn(pc, input.fewGivers, {
    rows: built.rows,
    platforms: input.platformTotals,
    sources: sourceRows,
  });
  const ieKey = input.noneKeys.get(`${String(cycle)}|ie_none`) ?? null;
  const moneyKey = input.noneKeys.get(`${String(cycle)}|no_committee_money`) ?? null;
  const campaignCandidates = new Set(
    links.flatMap((l) =>
      l.linkKind === 'campaign' && l.fecCandidateId !== null ? [l.fecCandidateId] : [],
    ),
  );
  const lines = periodLines(
    {
      cycle,
      soFar: input.soFar,
      coverage: 'covered',
      totalReceiptsCents: pc.totalReceiptsCents,
      committeeMoneyCents: pc.committeeMoneyCents,
      campaignCandidateIds: hasSeveralCampaigns(pc) ? 2 : campaignCandidates.size,
      typeBreakdown: typeBreakdownOf(pc.typeBreakdown),
      lobbyistPacCents: pc.lobbyistPacCents,
      individualItemisedCents: pc.individualItemisedCents,
      individualUnitemisedCents: pc.individualUnitemisedCents,
      spendingThrough: spendingThroughFrom(input.scope, cycle),
      // Every counted row, those under the floor for a line of their own included: the "none" line is
      // never said beside a total (INV-81).
      listedSpendingRows: outside.listedRows,
      heldSpendingRows: heldRowsOf(outside),
      ieLineHeld: ieKey !== null && noneLineHeld(ieKey, changes),
      committeeMoneyLineHeld: moneyKey !== null && noneLineHeld(moneyKey, changes),
      scope: FEDERAL,
      platformTotals: passedOn.platforms,
    },
    person.name,
  );
  const ieShown = lines.ieNone?.template === 'money.ie_none' && ieKey !== null;
  const moneyShown =
    lines.noCommitteeMoney?.template === 'money.no_committee_money' && moneyKey !== null;
  const noneUrl = (key: string): string =>
    itemUrl({
      targetType: 'funding_none',
      targetKey: key,
      personSlug: person.slug,
      committeeFecId: null,
    });
  return {
    cycle,
    soFar: input.soFar,
    heading: lines.heading,
    coverage: 'covered',
    coverageLine: null,
    coverageUrl: null,
    role: roleOf(pc.role),
    through: pc.through,
    sourceUrl: periodSourceUrl(pc, input.scope.stateSiteUrl, input.letter),
    raised: lines.raised,
    noCommitteeMoney: lines.noCommitteeMoney,
    typeBreakdown: lines.typeBreakdown,
    typeBreakdownRows: lines.typeBreakdownRows,
    registrantTotal: lines.registrantTotal,
    individualsTotal: lines.individualsTotal,
    gifts: giftsOf(pc, input.scope.itemisationRuleUrl),
    smallDonors: smallDonorsOf(pc),
    outside: outsideWire(outside, person.name, pc, input.scope),
    outsideChecked: outsideCheckedOf('covered', spendingThroughFrom(input.scope, cycle), outside),
    // L-35: period lines only, as periodLines returns them; never in a group or summed.
    platformTotals: lines.platformTotals,
    ...sourcesOf(sources, lines.individualsTotal === null ? null : pc.individualItemisedCents),
    ownMoney: ownMoneyOf(person.name, pc),
    totals: campaignTotalsOf(pc),
    severalCampaigns: hasSeveralCampaigns(pc),
    summary: null,
    groups: groupsOf(person.name, sorted(passedOn.rows)),
    ...periodSpendingOf(
      { name: person.name, cycle, scope: FEDERAL, committees: ownCommitteesOf(links) },
      input.spending,
      input.payees,
    ),
    // D-944: the totals check is a state period's; a federal period reconciles through its filers.
    totalsCheck: null,
    ieNone: lines.ieNone,
    noneItemUrls: {
      ie: ieShown ? noneUrl(ieKey) : null,
      committeeMoney: moneyShown ? noneUrl(moneyKey) : null,
    },
    noneReportTargets: {
      ie: ieShown ? { targetType: 'funding_none', targetKey: ieKey } : null,
      committeeMoney: moneyShown ? { targetType: 'funding_none', targetKey: moneyKey } : null,
    },
  };
}

/**
 * The own campaign filers of a person's links whose spending lines E-FND-01 reads (D-942 O-O): a
 * federal `P` or `A` campaign committee, or a state campaign filer. Never a leadership PAC or a
 * joint fundraising committee.
 */
export function ownFilersOf(links: readonly FinanceFilerLinkRow[]): SpendingReach[] {
  return links.flatMap((l) => {
    if (
      l.filerKind === 'fec_committee' &&
      l.linkKind === 'campaign' &&
      (l.fecDesignation === 'P' || l.fecDesignation === 'A') &&
      l.fecCommitteeId !== null
    ) {
      return [{ cycle: l.cycle, filerId: l.fecCommitteeId }];
    }
    if (l.filerKind === 'state_filer' && l.stateFilerId !== null) {
      return [{ cycle: l.cycle, filerId: l.stateFilerId }];
    }
    return [];
  });
}

/** The person's own committees among the links of a period, every kind of them. */
function ownCommitteesOf(links: readonly FinanceFilerLinkRow[]): OwnCommittee[] {
  return links.flatMap((l) =>
    l.committeeName === null
      ? []
      : [{ filerId: l.fecCommitteeId ?? l.stateFilerId, name: l.committeeName }],
  );
}

function seatOf(cycles: readonly MoneyPersonCycleRow[]): PersonMoney['seat'] {
  const row = cycles.find((c) => c.seatClass !== null);
  if (row === undefined || row.nextElectionYear === null) {
    return null;
  }
  const senateClass = row.seatClass;
  if (senateClass !== 1 && senateClass !== 2 && senateClass !== 3) {
    return null;
  }
  return {
    senateClass,
    upInCycle: row.seatUpInCycle ?? false,
    nextElectionYear: row.nextElectionYear,
    line: line('money.seat_window', { nextElectionYear: row.nextElectionYear }),
  };
}

function storedAgreement(stored: string | null): TotalsAgreement | null {
  return TOTALS_AGREEMENTS.find((value) => value === stored) ?? null;
}

/**
 * A state period's totals check (L-money-agreement, D-944): the person cycle's stored result and
 * figures, as stored, never recomputed or adjusted; `money.totals_conflict` for a conflict when the
 * agency and the window are known. Null when the person cycle carries no totals check (a bundle
 * older than the totals-check revision).
 */
function totalsCheckOf(
  person: PeriodPerson,
  facts: ScopeFacts,
  pc: MoneyPersonCycleRow,
): TotalsCheck | null {
  const agreement = storedAgreement(pc.totalsAgreement);
  if (agreement === null) {
    return null;
  }
  const rowsCents = pc.totalReceiptsCents;
  // Taken from each other the two sums may leave what a few people gave: then only one is given.
  const parted =
    rowsCents !== null &&
    pc.secondSourceCents !== null &&
    partFewGivers(pc, rowsCents, pc.secondSourceCents);
  const secondSourceCents = parted ? null : pc.secondSourceCents;
  const conflictLine =
    agreement === 'conflict' &&
    facts.agency !== null &&
    pc.windowFrom !== null &&
    pc.windowTo !== null &&
    rowsCents !== null &&
    pc.secondSourceCents !== null
      ? line(parted ? 'money.totals_conflict_small' : 'money.totals_conflict', {
          name: person.name,
          agency: facts.agency,
          rowsCents,
          ...(parted ? {} : { secondSourceCents }),
          from: pc.windowFrom,
          to: pc.windowTo,
        })
      : null;
  return {
    agreement,
    rowsCents,
    secondSourceCents,
    secondSourceUrl: pc.secondSourceUrl,
    line: conflictLine,
  };
}

/**
 * A covered state period (L-money-lines for a state scope): its heading, the `others` group with
 * the state's independent spending, and the `state` group with every listed contribution row. It
 * has no raised, breakdown or "none" line, no platform totals and no seat; the state summary stands
 * in their place.
 */
async function coveredStatePeriod(
  tx: Db | Tx,
  ctx: FundingReadContext,
  input: {
    person: PeriodPerson;
    pc: MoneyPersonCycleRow;
    soFar: boolean;
    links: readonly FinanceFilerLinkRow[];
    receipts: readonly PeriodReceipt[];
    entities: ReadonlyMap<string, DonorEntityRow>;
    sourceRows: readonly CategoryBreakdownRead[];
    changes: MoneyChanges;
    outside: OutsideSpending;
    fewGivers: FewGivers;
    scope: ScopeFacts;
    scheme: ReadonlyMap<string, SchemeEntry>;
    spending: readonly SpendingLineRead[];
    payees: readonly SpendingPayeeRead[];
  },
): Promise<MoneyPeriod> {
  const { person, pc } = input;
  const cycle = pc.cycle;
  const outside = input.outside.of(pc);
  const built = await buildPeriodRows(tx, ctx, {
    person,
    cycle,
    electionsInCycle: null,
    links: input.links,
    receipts: input.receipts,
    stateEntities: input.entities,
    changes: input.changes,
    scope: input.scope,
    stateWindow: spendingSpanOf(pc, input.scope),
  });
  const sources = toMoneySources(
    input.sourceRows,
    input.scheme,
    ctx.log,
    giftAmountsShown(pc, input.fewGivers),
  );
  return {
    cycle,
    soFar: input.soFar,
    heading: input.soFar ? line('money.so_far', { cycle }) : null,
    coverage: 'covered',
    coverageLine: null,
    coverageUrl: null,
    role: roleOf(pc.role),
    through: pc.through,
    sourceUrl: periodSourceUrl(pc, input.scope.stateSiteUrl),
    raised: null,
    noCommitteeMoney: null,
    typeBreakdown: null,
    typeBreakdownRows: [],
    registrantTotal: null,
    individualsTotal: null,
    gifts: giftsOf(pc, input.scope.itemisationRuleUrl),
    smallDonors: smallDonorsOf(pc),
    outside: outsideWire(outside, person.name, pc, input.scope),
    outsideChecked: outsideCheckedOf('covered', spendingThroughFrom(input.scope, cycle), outside),
    platformTotals: [],
    ...sourcesOf(sources, null),
    // A state's file keeps the person's own money in its total and in no figure of its own.
    ownMoney: null,
    totals: campaignTotalsOf(pc),
    severalCampaigns: hasSeveralCampaigns(pc),
    summary: stateSummaryOf(person, input.scope, pc),
    groups: groupsOf(person.name, sorted(built.rows), STATE_GROUP_ORDER),
    ...periodSpendingOf(
      {
        name: person.name,
        cycle,
        scope: input.scope.scope,
        committees: ownCommitteesOf(input.links),
      },
      input.spending,
      input.payees,
    ),
    totalsCheck: totalsCheckOf(person, input.scope, pc),
    ieNone: null,
    noneItemUrls: { ie: null, committeeMoney: null },
    noneReportTargets: { ie: null, committeeMoney: null },
  };
}

/**
 * The sentence of a covered period (L-money-lines): money.state_summary with
 * its shares, or money.state_total where the state files no category to take a share of.
 */
function stateSummaryOf(
  person: PeriodPerson,
  facts: ScopeFacts,
  lead: MoneyPersonCycleRow | undefined,
): RenderedLine | null {
  if (lead === undefined || coverageOf(lead.coverage) !== 'covered') {
    return null;
  }
  const total = {
    personName: person.name,
    agency: facts.agency,
    windowFrom: lead.windowFrom,
    windowTo: lead.windowTo,
    totalReceiptsCents: lead.totalReceiptsCents,
  };
  const summary = stateSummaryLine({
    ...total,
    committeeMoneyCents: lead.committeeMoneyCents,
    individualItemisedCents: lead.individualItemisedCents,
    // As stored: a null breakdown stays null, so no share is made of a category nobody filed.
    typeBreakdown: typeBreakdownOf(lead.typeBreakdown),
  });
  return summary ?? stateTotalLine(total);
}

/**
 * What the campaign of an officeholder had left, for the money scope of the office held: a federal
 * office's or a state office's. Null when no such office is held now, or no cash is on file for it.
 */
async function campaignCashOf(
  tx: Db | Tx,
  person: PeriodPerson,
  scope: string,
): Promise<CampaignCash | null> {
  const office =
    scope === FEDERAL ? sql`t.level = 'federal'` : sql`t.level = 'state' and j.state = ${scope}`;
  // index: officeholders_person, offices_pkey, office_types_pkey, jurisdictions_pkey
  const [row] = await tx.execute<{ cents: number; asOf: string; sourceUrl: string | null }>(
    sql`select oh.cash_on_hand_cents::float8 as cents, oh.cash_as_of::text as "asOf",
               oh.cash_source_url as "sourceUrl"
        from officeholders oh
        join offices o on o.id = oh.office_id
        join office_types t on t.id = o.office_type_id
        join jurisdictions j on j.id = o.jurisdiction_id
        where oh.person_id = ${person.id}::uuid
          and oh.until is null
          and oh.cash_on_hand_cents >= 0
          and oh.cash_as_of is not null
          and ${office}
        order by oh.cash_as_of desc, oh.id
        limit 1`,
    'objects',
  );
  return row === undefined
    ? null
    : {
        cents: row.cents,
        asOf: row.asOf,
        sourceUrl: httpsOrNull(row.sourceUrl),
        line: line('money.cash_on_hand', {
          name: person.name,
          amountCents: row.cents,
          asOf: row.asOf,
        }),
      };
}

type ScopeShape = Pick<PersonMoney, 'scope' | 'scopes' | 'scopeViews' | 'asFiled' | 'stateSiteUrl'>;

function notCovered(
  person: PeriodPerson,
  lobbying: StateLobbyingLine[],
  shape: ScopeShape,
  history: MoneyHistoryEntry[],
): PersonMoney {
  return {
    personId: person.id,
    name: person.name,
    ...shape,
    coverage: 'not_covered',
    coverageLine: coverageLine('not_covered', person.name, null, null),
    coverageUrl: null,
    seat: null,
    defaultCycle: null,
    periods: [],
    history,
    notShown: null,
    stateSummary: null,
    cash: null,
    lobbying,
    footer: LIMITS_FOOTER,
    itemUrl: `/c/${person.slug}/funding`,
  };
}

type Kept = {
  person: PeriodPerson;
  facts: ScopeFacts;
  kept: readonly MoneyPersonCycleRow[];
  soFarCycle: number | null;
  outside: OutsideSpending;
  disputed: DisputedPeriods;
  /** What a period leaves out because too few people gave, read from its stored figures. */
  fewGivers: (pc: MoneyPersonCycleRow) => FewGivers;
};

/**
 * Whether a period's breakdown of the individuals' gifts gives amounts: not where the period leaves
 * theirs out, and not beside another sum of the same gifts that would part a few people's from it.
 * The shares stay: five people or more stand behind each.
 */
function giftAmountsShown(pc: MoneyPersonCycleRow, few: FewGivers): AmountsShown {
  return (sums) => few === 'none' && namedGiftsSumShown(pc, sums);
}

/** The links of the kept periods that have a known reason for no report. */
function linksWithNoReport(
  links: readonly FinanceFilerLinkRow[],
  kept: readonly MoneyPersonCycleRow[],
): FinanceFilerLinkRow[] {
  return links.filter((l) =>
    kept.some((c) => c.cycle === l.cycle && coverageOf(c.coverage) === 'no_report'),
  );
}

/**
 * The first letter of the FEC candidate ids of each period's office, by the office's id, read only
 * for a period of several campaigns: its page is the one of the campaign for that office.
 */
async function officeLettersOf(
  tx: Db | Tx,
  kept: readonly MoneyPersonCycleRow[],
): Promise<Map<string, string | null>> {
  const officeIds = kept.flatMap((pc) =>
    pc.officeId === null || !hasSeveralCampaigns(pc) ? [] : [pc.officeId],
  );
  if (officeIds.length === 0) {
    return new Map();
  }
  // index: offices_pkey
  const rows = await tx.execute<{ id: string; type: string }>(
    sql`select id, office_type_id as type from offices
        where id = any(${sql.param([...new Set(officeIds)])}::uuid[])`,
    'objects',
  );
  return new Map(rows.map(({ id, type }) => [id, candidateLetterOf(FEDERAL, type)]));
}

/** The federal periods, with Form 3L rows and the platform totals. */
async function federalPeriods(
  tx: Db | Tx,
  ctx: FundingReadContext,
  { person, facts, kept, soFarCycle, outside, disputed, fewGivers }: Kept,
): Promise<{ periods: MoneyPeriod[]; notShownCount: number }> {
  const keptCycles = kept.map((c) => c.cycle);
  const covered = kept.filter((c) => coverageOf(c.coverage) === 'covered');
  const coveredCycles = covered.map((c) => c.cycle);
  const links = await personLinks(tx, person.id, FEDERAL, keptCycles);
  const coveredLinks = links.filter((l) => coveredCycles.includes(l.cycle));
  const undisputed = (l: FinanceFilerLinkRow) => !disputed.figures(l);
  const [receipts, spent, unreconciled, schemeRows, platforms, spending] = await Promise.all([
    receiptsThroughLinks(tx, reachOf(coveredLinks)),
    receiptsThroughLinks(tx, reachOf(linksWithNoReport(links, kept)), OUTSIDE_CHANNELS),
    unreconciledFilers(tx, keptCycles),
    coveredCycles.length === 0 ? Promise.resolve([]) : donorCategoryScheme(tx),
    platformEntities(tx, covered),
    spendingLinesOf(tx, FEDERAL, ownFilersOf(coveredLinks.filter(undisputed))),
  ]);
  const scheme = schemeOf(schemeRows);
  const payees = await spendingPayeesOf(
    tx,
    spending.map((l) => l.key),
  );
  const letters = await officeLettersOf(tx, kept);
  const noneKeys = noneKeysOf(person.key, coveredCycles);
  const changes = await loadChangesFor(tx, links, [...receipts, ...spent], [...noneKeys.values()]);
  const spentRows = async (pc: MoneyPersonCycleRow): Promise<PeriodRow[]> => {
    const built = await buildPeriodRows(tx, ctx, {
      person,
      cycle: pc.cycle,
      electionsInCycle: pc.electionsInCycle,
      links: links.filter((l) => l.cycle === pc.cycle),
      receipts: spent,
      changes,
      scope: facts,
      stateWindow: null,
    });
    return built.rows;
  };
  const periods: MoneyPeriod[] = [];
  for (const pc of kept) {
    const coverage = coverageOf(pc.coverage);
    const soFar = pc.cycle === soFarCycle;
    periods.push(
      coverage === 'covered'
        ? await coveredPeriod(tx, ctx, {
            person,
            pc,
            soFar,
            links: coveredLinks,
            receipts,
            changes,
            outside,
            disputed,
            fewGivers: fewGivers(pc),
            scope: facts,
            noneKeys,
            scheme,
            platformTotals: platformTotalsOf(ctx, person.key, pc, platforms),
            spending,
            payees,
            letter: letters.get(pc.officeId ?? '') ?? null,
          })
        : emptyPeriod(
            pc,
            soFar,
            person.name,
            facts,
            shownOutside(outside, pc, coverage),
            coverage === 'no_report' ? await spentRows(pc) : [],
            letters.get(pc.officeId ?? '') ?? null,
          ),
    );
  }
  return { periods, notShownCount: new Set(unreconciled.map((f) => f.entityId)).size };
}

function byCycle<T extends { cycle: number }>(rows: readonly T[]): Map<number, T[]> {
  const groups = new Map<number, T[]>();
  for (const row of rows) {
    const group = groups.get(row.cycle) ?? [];
    group.push(row);
    groups.set(row.cycle, group);
  }
  return groups;
}

/** The periods of a state scope: rows through the person's state filer links of that scope only. */
async function statePeriods(
  tx: Db | Tx,
  ctx: FundingReadContext,
  { person, facts, kept, soFarCycle, outside, disputed, fewGivers }: Kept,
): Promise<MoneyPeriod[]> {
  const coveredCycles = kept
    .filter((c) => coverageOf(c.coverage) === 'covered')
    .map((c) => c.cycle);
  const links = await personLinks(
    tx,
    person.id,
    facts.scope,
    kept.map((c) => c.cycle),
  );
  const coveredLinks = links.filter((l) => coveredCycles.includes(l.cycle));
  const undisputed = (l: FinanceFilerLinkRow) => !disputed.figures(l);
  const [receipts, spent, schemeRows, breakdowns, spending] = await Promise.all([
    stateReceiptsThroughLinks(tx, facts.scope, stateReachOf(coveredLinks)),
    stateReceiptsThroughLinks(
      tx,
      facts.scope,
      stateReachOf(linksWithNoReport(links, kept)),
      OUTSIDE_CHANNELS,
    ),
    coveredCycles.length === 0 ? Promise.resolve([]) : donorCategoryScheme(tx),
    categoryBreakdownsFor(tx, { personId: person.id, scope: facts.scope, cycles: coveredCycles }),
    spendingLinesOf(tx, facts.scope, ownFilersOf(coveredLinks.filter(undisputed))),
  ]);
  const scheme = schemeOf(schemeRows);
  const payees = await spendingPayeesOf(
    tx,
    spending.map((l) => l.key),
  );
  const linksByCycle = byCycle(coveredLinks);
  const receiptsByCycle = byCycle(receipts);
  const sourcesByCycle = byCycle(breakdowns);
  // A state scope prints no "none" (L-money-lines): no "none" key is read.
  const [changes, entities] = await Promise.all([
    loadChangesFor(tx, links, [...receipts, ...spent], []),
    stateEntitiesFor(tx, [...receipts, ...spent]),
  ]);
  const spentRows = async (pc: MoneyPersonCycleRow): Promise<PeriodRow[]> => {
    const built = await buildPeriodRows(tx, ctx, {
      person,
      cycle: pc.cycle,
      electionsInCycle: null,
      links: links.filter((l) => l.cycle === pc.cycle),
      receipts: spent,
      stateEntities: entities,
      changes,
      scope: facts,
      stateWindow: spendingSpanOf(pc, facts),
    });
    return built.rows;
  };
  const periods: MoneyPeriod[] = [];
  for (const pc of kept) {
    const coverage = coverageOf(pc.coverage);
    const soFar = pc.cycle === soFarCycle;
    periods.push(
      coverage === 'covered'
        ? await coveredStatePeriod(tx, ctx, {
            person,
            pc,
            soFar,
            links: linksByCycle.get(pc.cycle) ?? [],
            receipts: receiptsByCycle.get(pc.cycle) ?? [],
            sourceRows: disputed.figures(pc) ? [] : (sourcesByCycle.get(pc.cycle) ?? []),
            fewGivers: fewGivers(pc),
            entities,
            changes,
            outside,
            scope: facts,
            scheme,
            spending,
            payees,
          })
        : emptyPeriod(
            pc,
            soFar,
            person.name,
            facts,
            shownOutside(outside, pc, coverage),
            coverage === 'no_report' ? await spentRows(pc) : [],
          ),
    );
  }
  return periods;
}

/**
 * E-FND-01: a person's Funding in one money scope, or `not_found` (switch off, a scope not loaded,
 * an unknown person, a period outside the window). `credits` stands in for SOURCE_CREDITS in tests.
 */
export async function buildPersonMoney(
  tx: Db | Tx,
  ctx: FundingReadContext,
  personRef: string,
  query: { cycle?: number | undefined; scope?: string | undefined },
  opts: { credits?: readonly SourceCredit[] } = {},
): Promise<PersonMoney | 'not_found'> {
  if (!fundingShown(ctx, FEDERAL)) {
    return 'not_found';
  }
  // The scope is not loaded.
  if (query.scope !== undefined && !fundingShown(ctx, query.scope)) {
    return 'not_found';
  }
  const person = await resolveMoneyPerson(tx, personRef);
  if (person === null) {
    return 'not_found';
  }
  const listed = await personMoneyScopes(tx, ctx, person.id);
  const scopes = listed.length === 0 ? [FEDERAL] : listed;
  const scope = answeredScope(scopes, query.scope ?? null);
  if (!fundingShown(ctx, scope)) {
    return 'not_found';
  }
  // Every shown scope's periods in one read: the answered scope's are the section's window, and all
  // of them are the history.
  const read = { personIds: [person.id], scopes: [...new Set([scope, ...scopes])] };
  const [facts, stored, disputed, lobbying, scopeViews] = await Promise.all([
    scopeFacts(tx, scope, opts.credits),
    peopleCyclesInScopes(tx, read.personIds, read.scopes),
    loadDisputedPeriods(tx, read),
    // The state lobbying lines that stand in this answer (D-942).
    personLobbyingLines(tx, ctx, person, { scope, scopes }),
    scopeViewsOf(tx, scopes, opts.credits),
  ]);
  if (facts === null) {
    return 'not_found';
  }
  logUnknownAgency(ctx.log, facts);
  const shape: ScopeShape = {
    scope,
    scopes,
    scopeViews,
    asFiled: facts.totalsAsFiled,
    stateSiteUrl: facts.stateSiteUrl,
  };
  const ruled = await applyRaceRule(tx, stored);
  const everyCycle = withShownFigures(ruled, disputed);
  const fewGivers = new Map(
    ruled.map((pc) => [`${pc.scope}|${String(pc.cycle)}`, disputed.fewGivers(pc)]),
  );
  const [outside, historyFacts] = await Promise.all([
    loadOutsideSpending(tx, {
      personIds: [person.id],
      scopes: [...new Set(everyCycle.map((c) => c.scope))],
      noneKeys: [...noneKeysOf(person.key, federalCyclesOf(everyCycle)).values()],
      disputed,
    }),
    readHistoryFacts(tx, everyCycle, opts.credits),
  ]);
  const history = historyOf(person, everyCycle, scopeViews, historyFacts, outside);
  const cycles = everyCycle.filter((c) => c.scope === scope);
  if (cycles.length === 0) {
    return notCovered(person, lobbying, shape, history);
  }
  const { defaultCycle, soFarCycle } = windowOfCycles(cycles);
  const kept = query.cycle === undefined ? cycles : cycles.filter((c) => c.cycle === query.cycle);
  if (kept.length === 0) {
    return 'not_found';
  }
  const input: Kept = {
    person,
    facts,
    kept,
    soFarCycle,
    outside,
    disputed,
    fewGivers: (pc) => fewGivers.get(`${pc.scope}|${String(pc.cycle)}`) ?? 'none',
  };
  const defaultRow = cycles.find((c) => c.cycle === defaultCycle);
  // The cash is read through the person's own campaign link, as the figures of the period are. It is
  // of the campaign for the office held, which need not be the one the total is of.
  const cash =
    defaultRow === undefined || disputed.figures(defaultRow) || hasSeveralCampaigns(defaultRow)
      ? null
      : await campaignCashOf(tx, person, scope);
  let periods: MoneyPeriod[];
  let notShownCount = 0;
  if (facts.isState) {
    periods = await statePeriods(tx, ctx, input);
  } else {
    ({ periods, notShownCount } = await federalPeriods(tx, ctx, input));
  }
  const anyCovered = periods.some((p) => p.coverage === 'covered');
  const lead = kept.find((c) => c.cycle === defaultCycle) ?? kept[0];
  const leadFields =
    lead === undefined
      ? {
          coverage: 'not_covered' as const,
          coverageLine: coverageLine('not_covered', person.name, null, null),
          coverageUrl: null,
        }
      : coverageFieldsOf(lead, person.name);
  return {
    personId: person.id,
    name: person.name,
    ...shape,
    ...(anyCovered
      ? { coverage: 'covered' as const, coverageLine: null, coverageUrl: null }
      : leadFields),
    // A state donor has no money_filers row to be unreconciled, and a state period no seat line.
    seat: facts.isState ? null : seatOf(cycles),
    defaultCycle,
    periods,
    history,
    notShown: notShownCount > 0 ? line('money.not_shown', { count: notShownCount }) : null,
    stateSummary: facts.isState ? stateSummaryOf(person, facts, defaultRow) : null,
    cash,
    lobbying,
    footer: LIMITS_FOOTER,
    itemUrl: `/c/${person.slug}/funding`,
  };
}
