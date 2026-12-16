import type { Db, Tx } from '@citizenrun/db';
import {
  categoryBreakdownsFor,
  donorCategoryScheme,
  federalScope,
  personCycles,
  personLinks,
  receiptsThroughLinks,
  unreconciledFilers,
} from '@citizenrun/db/records';
import type {
  FinanceFilerLinkRow,
  MoneyPersonCycleRow,
  MoneyScopeRow,
  ReceiptRow,
} from '@citizenrun/db/records';
import { MoneyCoverageSchema } from '@citizenrun/shared';
import type {
  MoneyCoverage,
  MoneyGroup,
  MoneyGroupName,
  MoneyPeriod,
  PersonMoney,
  StateLobbyingLine,
} from '@citizenrun/shared';
import {
  compareRows,
  coverageLine,
  defaultPeriod,
  groupHeading,
  LIMITS_FOOTER,
  noneLineHeld,
  periodLines,
  shortList,
  showAllQuery,
} from '@citizenrun/shared/funding';
import type { MoneyChanges, PeriodInput } from '@citizenrun/shared/funding';
import { fundingNoneKey, fundingShown, itemUrl, line } from '@citizenrun/shared/record';
import type { NoneLine } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { resolvePerson } from '../people/resolve-person.ts';
import { loadMoneyChanges } from './changes.ts';
import { personLobbyingLines } from './lobbying.ts';
import { applyRaceRule } from './race.ts';
import { buildPeriodRows } from './rows.ts';
import type { FundingReadContext, PeriodPerson, PeriodRow } from './rows.ts';
import { schemeOf, toMoneySources } from './sources.ts';
import type { SchemeEntry } from './sources.ts';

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
];
const NONE_LINES: readonly NoneLine[] = ['ie_none', 'no_committee_money'];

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
  return row ?? null;
}

/** A stored coverage as the wire vocabulary; an unknown value reads as not covered. */
export function coverageOf(stored: string): MoneyCoverage {
  const parsed = MoneyCoverageSchema.safeParse(stored);
  return parsed.success ? parsed.data : 'not_covered';
}

/** The person's federal person-cycles, newest first, with the read-time race rule. */
export async function federalCycles(tx: Db | Tx, personId: string): Promise<MoneyPersonCycleRow[]> {
  return applyRaceRule(tx, await personCycles(tx, personId, FEDERAL));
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

/** The `funding_none` keys of the person's periods, both lines each; a key the person's key cannot hold is left out. */
export function noneKeysOf(personKey: string, cycles: readonly number[]): Map<string, string> {
  const keys = new Map<string, string>();
  for (const cycle of cycles) {
    for (const which of NONE_LINES) {
      try {
        keys.set(`${String(cycle)}|${which}`, fundingNoneKey(personKey, FEDERAL, cycle, which));
      } catch {
        // A person key no "none" key can hold: the line has no target and is never held.
      }
    }
  }
  return keys;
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

/** The money changes of a request: every row, link and giver it may show, and the "none" keys. */
export function loadChangesFor(
  tx: Db | Tx,
  links: readonly FinanceFilerLinkRow[],
  receipts: readonly ReceiptRow[],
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

function roleOf(stored: string): MoneyPeriod['role'] {
  return stored === 'candidate' || stored === 'both' ? stored : 'officeholder';
}

function groupsOf(personName: string, rows: readonly PeriodRow[]): MoneyGroup[] {
  return GROUP_ORDER.flatMap((group): MoneyGroup[] => {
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

function emptyPeriod(
  pc: MoneyPersonCycleRow,
  coverage: MoneyCoverage,
  soFar: boolean,
  personName: string,
): MoneyPeriod {
  return {
    cycle: pc.cycle,
    soFar,
    heading: soFar ? line('money.so_far', { cycle: pc.cycle }) : null,
    coverage,
    coverageLine: coverageLine(coverage, personName, pc.cycle),
    role: roleOf(pc.role),
    through: pc.through,
    raised: null,
    noCommitteeMoney: null,
    typeBreakdown: null,
    typeBreakdownRows: [],
    registrantTotal: null,
    individualsTotal: null,
    platformTotals: [],
    sources: null,
    groups: [],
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
    scope: MoneyScopeRow | null;
    noneKeys: ReadonlyMap<string, string>;
    scheme: ReadonlyMap<string, SchemeEntry>;
  },
): Promise<MoneyPeriod> {
  const { person, pc, changes } = input;
  const cycle = pc.cycle;
  const links = input.links.filter((l) => l.cycle === cycle);
  const built = await buildPeriodRows(tx, ctx, {
    person,
    cycle,
    electionsInCycle: pc.electionsInCycle,
    links,
    receipts: input.receipts,
    changes,
  });
  // D-946: the period's breakdowns by the givers' category, under the same visibility.
  const sourceRows = await categoryBreakdownsFor(tx, {
    personId: person.id,
    scope: FEDERAL,
    cycle,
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
      campaignCandidateIds: campaignCandidates.size,
      typeBreakdown: typeBreakdownOf(pc.typeBreakdown),
      lobbyistPacCents: pc.lobbyistPacCents,
      individualItemisedCents: pc.individualItemisedCents,
      individualUnitemisedCents: pc.individualUnitemisedCents,
      spendingThrough: spendingThroughOf(input.scope, cycle),
      listedSpendingRows: built.listedSpendingRows,
      heldSpendingRows: built.heldSpendingRows,
      ieLineHeld: ieKey !== null && noneLineHeld(ieKey, changes),
      committeeMoneyLineHeld: moneyKey !== null && noneLineHeld(moneyKey, changes),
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
    role: roleOf(pc.role),
    through: pc.through,
    raised: lines.raised,
    noCommitteeMoney: lines.noCommitteeMoney,
    typeBreakdown: lines.typeBreakdown,
    typeBreakdownRows: lines.typeBreakdownRows,
    registrantTotal: lines.registrantTotal,
    individualsTotal: lines.individualsTotal,
    platformTotals: [],
    sources: toMoneySources(sourceRows, input.scheme, ctx.log),
    groups: groupsOf(
      person.name,
      [...built.rows].sort((a, b) => compareRows(a.order, b.order)),
    ),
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

function notCovered(person: PeriodPerson, lobbying: StateLobbyingLine[]): PersonMoney {
  return {
    personId: person.id,
    name: person.name,
    scope: FEDERAL,
    scopes: [FEDERAL],
    coverage: 'not_covered',
    coverageLine: coverageLine('not_covered', person.name, null),
    seat: null,
    defaultCycle: null,
    periods: [],
    notShown: null,
    stateSummary: null,
    asFiled: false,
    stateSiteUrl: null,
    lobbying,
    footer: LIMITS_FOOTER,
    itemUrl: `/c/${person.slug}/funding`,
  };
}

/** E-FND-01: a person's Funding, or `not_found` (switch off, a scope not loaded, an unknown person, a period outside the window). */
export async function buildPersonMoney(
  tx: Db | Tx,
  ctx: FundingReadContext,
  personRef: string,
  query: { cycle?: number | undefined; scope?: string | undefined },
): Promise<PersonMoney | 'not_found'> {
  if (!fundingShown(ctx, FEDERAL) || (query.scope !== undefined && query.scope !== FEDERAL)) {
    return 'not_found';
  }
  const person = await resolveMoneyPerson(tx, personRef);
  if (person === null) {
    return 'not_found';
  }
  const [cycles, lobbying] = await Promise.all([
    federalCycles(tx, person.id),
    // The answered scope's lobbying lines: `[]` for `federal` (D-942).
    personLobbyingLines(tx, ctx, person.id, FEDERAL),
  ]);
  if (cycles.length === 0) {
    return notCovered(person, lobbying);
  }
  const { defaultCycle, soFarCycle } = windowOfCycles(cycles);
  const kept = query.cycle === undefined ? cycles : cycles.filter((c) => c.cycle === query.cycle);
  if (kept.length === 0) {
    return 'not_found';
  }
  const keptCycles = kept.map((c) => c.cycle);
  const coveredCycles = kept
    .filter((c) => coverageOf(c.coverage) === 'covered')
    .map((c) => c.cycle);
  const links = await personLinks(tx, person.id, FEDERAL, keptCycles);
  const coveredLinks = links.filter((l) => coveredCycles.includes(l.cycle));
  const [receipts, scope, unreconciled, schemeRows] = await Promise.all([
    receiptsThroughLinks(tx, reachOf(coveredLinks)),
    coveredCycles.length === 0 ? Promise.resolve(null) : federalScope(tx),
    unreconciledFilers(tx, keptCycles),
    coveredCycles.length === 0 ? Promise.resolve([]) : donorCategoryScheme(tx),
  ]);
  const scheme = schemeOf(schemeRows);
  const noneKeys = noneKeysOf(person.key, coveredCycles);
  const changes = await loadChangesFor(tx, links, receipts, [...noneKeys.values()]);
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
            scope,
            noneKeys,
            scheme,
          })
        : emptyPeriod(pc, coverage, soFar, person.name),
    );
  }
  const anyCovered = periods.some((p) => p.coverage === 'covered');
  const lead = kept.find((c) => c.cycle === defaultCycle) ?? kept[0];
  const leadCoverage = lead === undefined ? 'not_covered' : coverageOf(lead.coverage);
  const notShownCount = new Set(unreconciled.map((f) => f.entityId)).size;
  return {
    personId: person.id,
    name: person.name,
    scope: FEDERAL,
    scopes: [FEDERAL],
    coverage: anyCovered ? 'covered' : leadCoverage,
    coverageLine: anyCovered ? null : coverageLine(leadCoverage, person.name, lead?.cycle ?? null),
    seat: seatOf(cycles),
    defaultCycle,
    periods,
    notShown: notShownCount > 0 ? line('money.not_shown', { count: notShownCount }) : null,
    stateSummary: null,
    asFiled: false,
    stateSiteUrl: null,
    lobbying,
    footer: LIMITS_FOOTER,
    itemUrl: `/c/${person.slug}/funding`,
  };
}
