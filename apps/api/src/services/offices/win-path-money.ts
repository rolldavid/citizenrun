import type { Db } from '@citizenrun/db';
import {
  winBenchmarkGroupKey,
  winBenchmarkRows,
  winMoneyScopeSites,
  winPathIndustryRows,
  winPathMoneyRows,
  winPathOffices,
} from '@citizenrun/db/records';
import type {
  WinBenchmarkGroup,
  WinBenchmarkRead,
  WinIndustryRow,
  WinPathPersonCycleRow,
  WinPathSpendingRow,
} from '@citizenrun/db/records';
import { FEC_CANDIDATES_URL, WIN_MONEY_HOLDERS, WIN_MONEY_INDUSTRIES } from '@citizenrun/shared';
import type {
  Level,
  OfficeWinLine,
  WinBenchmark,
  WinMoneyHolder,
  WinMoneyKinds,
  WinMoneyPart,
  WinProof,
} from '@citizenrun/shared';
import {
  applyMoneyChanges,
  defaultPeriod,
  FEC_CANDIDATE_ID,
  isListed,
  shareBp,
  SPENDING_CHANNELS,
  sumLikeRows,
} from '@citizenrun/shared/funding';
import type { MoneyChanges } from '@citizenrun/shared/funding';
import { fundingShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { loadMoneyChanges } from '../funding/changes.ts';
import { coverageOf } from '../funding/person-money.ts';
import { applyRaceRule } from '../funding/race.ts';
import { resolveRecordContext } from '../records/context.ts';

// The money part of "What it takes to win" (D-943) and the money item of the card line (D-948).
// With win-path-record.ts and record-pointers.ts, the only office-service files that read the
// money tables (12c 13.2).

/** A current holder up next of an office (L-holders-up-next), as the win path builders take it. */
export type HolderUpNextRef = {
  personId: string;
  slug: string;
  name: string;
  cashOnHandCents: number | null;
  cashAsOf: string | null;
};

/** What buildWinPathMoney reads about the office. */
export type WinPathMoneyInput = {
  officeId: string;
  state: string;
  officeTypeId: string;
  level: Level;
  holdersUpNext: readonly HolderUpNextRef[];
  publicPage: boolean;
  now: Date;
};

/** What buildWinLineMoney reads about a page of offices. */
export type WinLineMoneyInput = {
  offices: readonly {
    officeId: string;
    state: string;
    officeTypeId: string;
    holder: HolderUpNextRef | null;
  }[];
  publicPage: boolean;
  now: Date;
};

/**
 * The money part of an office's win path: the holders up next (at most WIN_MONEY_HOLDERS, in
 * L-holders-up-next order) with their money by kind, and the office group's win benchmark; not_shown
 * while funding does not show for the office's scope (D-577).
 */
export type BuildWinPathMoney = (deps: Deps, input: WinPathMoneyInput) => Promise<WinMoneyPart>;

/**
 * The money item of each office's win line, for a page of summaries in one batched read (D-948).
 * An office whose item shows is in the map: its item, or null when nothing is known. An office left
 * out of the map shows no item (switched off, held, or no holder up next).
 */
export type BuildWinLineMoney = (
  deps: Deps,
  input: WinLineMoneyInput,
) => Promise<Map<string, OfficeWinLine['money']>>;

const FEDERAL = 'federal';
/** The office types whose money is in the federal scope; every other office reads its state's. */
const FEDERAL_OFFICE_TYPES: ReadonlySet<string> = new Set(['us-house', 'us-senate']);
/** The type breakdown's party kind; a state scope's one entry uses it too. */
const PARTY_KIND = 'party';

type SpendingChannel = (typeof SPENDING_CHANNELS)[number];
type InsideKind = NonNullable<NonNullable<OfficeWinLine['money']>['largestKind']>;
type MoneyItem = NonNullable<OfficeWinLine['money']>;

const NOT_SHOWN: WinMoneyPart = {
  status: 'not_shown',
  holders: [],
  benchmark: null,
  checkUrl: null,
};

/** The money scope of an office: `federal` for the two federal legislative types, else its state. */
export function moneyScopeOfOffice(office: { officeTypeId: string; state: string }): string {
  return FEDERAL_OFFICE_TYPES.has(office.officeTypeId) ? FEDERAL : office.state;
}

/** The benchmark group of an office (PIPE-money-win-benchmarks), read state first, then national. */
function benchmarkGroupOf(office: { officeTypeId: string; state: string }): WinBenchmarkGroup {
  return {
    scope: moneyScopeOfOffice(office),
    officeTypeId: office.officeTypeId,
    state: office.state,
  };
}

/** A stored page link a reader may follow: https only (rule 11). */
function httpsOrNull(url: string | null | undefined): string | null {
  return url !== null && url !== undefined && url.startsWith('https://') ? url : null;
}

/** The stored type breakdown as entries in their stored order; null when not stored or malformed. */
function typeBreakdownOf(stored: unknown): Array<{ fecKind: string; cents: number }> | null {
  if (!Array.isArray(stored)) {
    return null;
  }
  const entries: Array<{ fecKind: string; cents: number }> = [];
  for (const entry of stored as unknown[]) {
    if (typeof entry !== 'object' || entry === null) {
      return null;
    }
    const { fec_kind: kind, cents } = entry as { fec_kind?: unknown; cents?: unknown };
    if (typeof kind !== 'string' || typeof cents !== 'number' || !Number.isSafeInteger(cents)) {
      return null;
    }
    entries.push({ fecKind: kind, cents });
  }
  return entries;
}

/**
 * The default period's row of a person (L-money-window): the newest period the campaign reported
 * on, else the newest period stored, as the Funding section leads with it.
 */
function defaultRowOf(cycles: readonly WinPathPersonCycleRow[]): WinPathPersonCycleRow | null {
  const { defaultCycle } = defaultPeriod(
    cycles.map((row) => ({ cycle: row.cycle, campaignReported: row.campaignReportFiled })),
  );
  return cycles.find((row) => row.cycle === defaultCycle) ?? cycles[0] ?? null;
}

/**
 * The summary's page (the proof of a holder's money): the FEC candidate page of the period for a
 * federal row, by its first well-formed candidate id; the state's search page for a state row.
 */
function summaryUrlOf(
  row: WinPathPersonCycleRow,
  stateSites: ReadonlyMap<string, string>,
): string | null {
  if (row.scope !== FEDERAL) {
    return httpsOrNull(stateSites.get(row.scope));
  }
  const candidate = row.candidateIds.find((id) => FEC_CANDIDATE_ID.test(id));
  return candidate === undefined
    ? null
    : `https://www.fec.gov/data/candidate/${candidate}/?cycle=${String(row.cycle)}`;
}

function proofOf(row: WinPathPersonCycleRow, stateSites: ReadonlyMap<string, string>): WinProof {
  return { sourceUrl: summaryUrlOf(row, stateSites), checkedAt: row.checkedAt.toISOString() };
}

function asSpendingChannel(channel: string): SpendingChannel | null {
  return (SPENDING_CHANNELS as readonly string[]).includes(channel)
    ? (channel as SpendingChannel)
    : null;
}

/**
 * Outside spending of a period, one entry per channel with a listed row, in the channel order: the
 * rows as the holds and overrides in force leave them (a held or hidden row is left out, a
 * corrected one counts at its corrected amount), each channel summed on its own by sumLikeRows and
 * never added to another (L-29).
 */
function outsideOf(
  rows: readonly WinPathSpendingRow[],
  changes: MoneyChanges,
): WinMoneyKinds['outside'] {
  const prepared = rows.flatMap((row) => {
    const channel = asSpendingChannel(row.channel);
    if (channel === null) {
      return [];
    }
    return [
      {
        key: row.key,
        entityKey: row.entityKey,
        financeLinkKey: row.linkKey,
        channel,
        cycle: row.cycle,
        countKind:
          row.countKind === 'contributions' ? ('contributions' as const) : ('none' as const),
        smallGroup: row.smallGroup,
        amountNetCents: row.amountNetCents,
        count: row.count,
        electionsInCycle: null,
        voidsUnloadedCents: null,
      },
    ];
  });
  const shown = applyMoneyChanges(prepared, changes).filter(
    (row) => !row.hidden && !row.held && isListed(row) && row.amountNetCents !== null,
  );
  return SPENDING_CHANNELS.flatMap((channel) => {
    const ofChannel = shown.flatMap((row) =>
      row.channel === channel && row.amountNetCents !== null
        ? [{ channel: row.channel, amountNetCents: row.amountNetCents }]
        : [],
    );
    return ofChannel.length === 0 ? [] : [{ channel, cents: sumLikeRows(ofChannel) }];
  });
}

type IndustryEntry = NonNullable<WinMoneyKinds['industries']>['top'][number];

/** A category's kind when it is one the money part lists; null for `status` or an unknown code. */
function industryKindOf(kind: string | null): IndustryEntry['kind'] | null {
  return kind === 'industry' || kind === 'interest_group' ? kind : null;
}

function isCents(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value >= 0;
}

/**
 * The top industries and interest groups of a period (D-946, settled by D-948): the individuals
 * breakdown, else the committees one, that is not withheld and whose classified share is known; its
 * lines of those two kinds by share descending, then code, at most WIN_MONEY_INDUSTRIES. A group of
 * fewer than five contributors is never stored as a line (D-414 rule 6). Null with no such row.
 */
export function industriesOf(rows: readonly WinIndustryRow[]): WinMoneyKinds['industries'] {
  const usable = (row: WinIndustryRow): boolean =>
    row.withheld === null &&
    isCents(row.baseCents) &&
    row.baseCents > 0 &&
    !row.smallerIncludesNotClassified &&
    isCents(row.notClassifiedCents) &&
    row.notClassifiedCents <= row.baseCents;
  const row =
    rows.find((r) => r.givers === 'individuals' && usable(r)) ??
    rows.find((r) => r.givers === 'committees' && usable(r));
  if (row === undefined || row.baseCents === null || row.notClassifiedCents === null) {
    return null;
  }
  const base = row.baseCents;
  const top = row.lines
    .flatMap((line): IndustryEntry[] => {
      const kind = industryKindOf(line.kind);
      return kind !== null && isCents(line.cents) && line.cents <= base
        ? [{ code: line.code, kind, shareBp: shareBp(line.cents, base) }]
        : [];
    })
    .sort((a, b) => b.shareBp - a.shareBp || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
    .slice(0, WIN_MONEY_INDUSTRIES);
  return {
    top,
    classifiedShareBp: shareBp(base - row.notClassifiedCents, base),
    proof: { sourceUrl: httpsOrNull(row.sourceUrl), checkedAt: row.checkedAt.toISOString() },
  };
}

/** The holder's money by kind in the period (D-943); every channel stands on its own. */
function kindsOf(
  row: WinPathPersonCycleRow,
  outside: WinMoneyKinds['outside'],
  industries: WinMoneyKinds['industries'],
): WinMoneyKinds {
  const breakdown = typeBreakdownOf(row.typeBreakdown);
  const party = breakdown?.filter((entry) => entry.fecKind === PARTY_KIND) ?? null;
  return {
    totalReceiptsCents: row.totalReceiptsCents,
    smallDonorsCents: row.scope === FEDERAL ? row.individualUnitemisedCents : null,
    itemisedIndividualsCents: row.individualItemisedCents,
    committees: breakdown ?? [],
    // The party kind's entries, summed like rows of one kind.
    partyCents: party === null ? null : party.reduce((sum, entry) => sum + entry.cents, 0),
    candidateContributionsCents: row.scope === FEDERAL ? row.candidateContributionsCents : null,
    candidateLoansCents: row.scope === FEDERAL ? row.candidateLoansCents : null,
    outside,
    industries,
  };
}

/** The largest inside kind (outside spending is never a kind); ties go to the earlier kind; null when every kind is 0. */
export function largestKindOf(kinds: WinMoneyKinds): InsideKind | null {
  const committees = kinds.committees
    .filter((entry) => entry.fecKind !== PARTY_KIND)
    .reduce((sum, entry) => sum + Math.max(entry.cents, 0), 0);
  const sums: Array<[InsideKind, number]> = [
    ['small_donors', kinds.smallDonorsCents ?? 0],
    ['individuals', kinds.itemisedIndividualsCents ?? 0],
    ['committees', committees],
    ['party', kinds.partyCents ?? 0],
    ['own', (kinds.candidateContributionsCents ?? 0) + (kinds.candidateLoansCents ?? 0)],
  ];
  let best: InsideKind | null = null;
  let bestCents = 0;
  for (const [kind, cents] of sums) {
    if (cents > bestCents) {
      best = kind;
      bestCents = cents;
    }
  }
  return best;
}

function benchmarkOf(row: WinBenchmarkRead | undefined): WinBenchmark | null {
  if (row === undefined) {
    return null;
  }
  return {
    medianReceiptsCents: row.medianReceiptsCents,
    sample: row.sample,
    cycles: [...row.cycles].sort((a, b) => b - a),
    groupLevel: row.groupLevel === 'national' ? 'national' : 'state',
    checkedAt: row.checkedAt.toISOString(),
  };
}

/** The person-cycles of each person in a scope, after the read-time race rule, newest first. */
async function cyclesByPerson(
  db: Db,
  rows: readonly WinPathPersonCycleRow[],
): Promise<Map<string, WinPathPersonCycleRow[]>> {
  const byPerson = new Map<string, WinPathPersonCycleRow[]>();
  for (const row of await applyRaceRule(db, rows)) {
    const key = `${row.personId}|${row.scope}`;
    byPerson.set(key, [...(byPerson.get(key) ?? []), row]);
  }
  return byPerson;
}

/**
 * The page to check when the part is not known (D-943): the state scope's search page, else the FEC's
 * candidate search for a federal office, else the jurisdiction's website; https only.
 */
async function checkUrlOf(db: Db, officeId: string, scope: string): Promise<string | null> {
  if (scope === FEDERAL) {
    return FEC_CANDIDATES_URL;
  }
  const site = httpsOrNull((await winMoneyScopeSites(db, [scope])).get(scope));
  if (site !== null) {
    return site;
  }
  return httpsOrNull((await winPathOffices(db, [officeId])).get(officeId)?.jurisdictionWebsite);
}

/**
 * Whether money shows for an office: not at all with `funding_on` off (not_shown); with it on, a
 * scope with no loaded period is not known (fundingShown, D-577).
 */
function visibilityOf(ctx: RecordContext, scope: string): 'off' | 'not_loaded' | 'shown' {
  if (!ctx.switches.fundingOn) {
    return 'off';
  }
  return fundingShown(ctx, scope) ? 'shown' : 'not_loaded';
}

/** The money part: the holders up next with their money by kind, and the office group's win benchmark. */
export const buildWinPathMoney: BuildWinPathMoney = async (deps, input) => {
  const { db } = deps;
  // A public page is built exactly as the logged-out read: money depends on no viewer (D-949).
  const ctx = await resolveRecordContext(deps, input.now);
  const scope = moneyScopeOfOffice(input);
  const visibility = visibilityOf(ctx, scope);
  if (visibility === 'off') {
    return NOT_SHOWN;
  }
  if (visibility === 'not_loaded') {
    return {
      status: 'not_known',
      holders: [],
      benchmark: null,
      checkUrl: await checkUrlOf(db, input.officeId, scope),
    };
  }
  const holders = input.holdersUpNext.slice(0, WIN_MONEY_HOLDERS);
  const group = benchmarkGroupOf(input);
  const [rows, benchmarks] = await Promise.all([
    winPathMoneyRows(db, {
      people: holders.map((holder) => ({ personId: holder.personId, scope })),
      spendingChannels: scope === FEDERAL ? SPENDING_CHANNELS : [],
    }),
    winBenchmarkRows(db, [group]),
  ]);
  const byPerson = await cyclesByPerson(db, rows.cycles);
  const periods = holders.flatMap((holder) => {
    const row = defaultRowOf(byPerson.get(`${holder.personId}|${scope}`) ?? []);
    return row === null ? [] : [{ holder, row, covered: coverageOf(row.coverage) === 'covered' }];
  });
  const covered = periods.filter((period) => period.covered);
  const spending = rows.spending.filter((row) =>
    covered.some(
      (period) => period.holder.personId === row.personId && period.row.cycle === row.cycle,
    ),
  );
  const [changes, industryRows, stateSites] = await Promise.all([
    loadMoneyChanges(db, {
      rowKeys: spending.map((row) => row.key),
      financeLinkKeys: spending.map((row) => row.linkKey),
      entityKeys: spending.map((row) => row.entityKey),
      entityLinkKeys: [],
      noneKeys: [],
    }),
    winPathIndustryRows(
      db,
      covered.map((period) => ({
        personId: period.holder.personId,
        scope,
        cycle: period.row.cycle,
      })),
    ),
    scope === FEDERAL || periods.length === 0
      ? Promise.resolve(new Map<string, string>())
      : winMoneyScopeSites(db, [scope]),
  ]);
  const moneyHolders = periods.map(({ holder, row, covered: isCovered }): WinMoneyHolder => {
    const kinds = isCovered
      ? kindsOf(
          row,
          outsideOf(
            spending.filter(
              (spent) => spent.personId === holder.personId && spent.cycle === row.cycle,
            ),
            changes,
          ),
          industriesOf(
            industryRows.filter(
              (industry) => industry.personId === holder.personId && industry.cycle === row.cycle,
            ),
          ),
        )
      : null;
    return {
      personId: holder.personId,
      name: holder.name,
      scope,
      cycle: row.cycle,
      through: row.through,
      coverage: coverageOf(row.coverage),
      kinds,
      cashOnHandCents: holder.cashOnHandCents,
      cashAsOf: holder.cashAsOf,
      fundingHref: `/c/${holder.slug}/funding`,
      proof: proofOf(row, stateSites),
    };
  });
  const known = moneyHolders.some((holder) => holder.kinds !== null);
  return {
    status: known ? 'known' : 'not_known',
    holders: moneyHolders,
    benchmark: benchmarkOf(benchmarks.get(winBenchmarkGroupKey(group))),
    checkUrl: await checkUrlOf(db, input.officeId, scope),
  };
};

/** The money items of a page: each office's featured holder up next, from one batched read. */
export const buildWinLineMoney: BuildWinLineMoney = async (deps, input) => {
  const { db } = deps;
  const items = new Map<string, OfficeWinLine['money']>();
  const offices = input.offices.flatMap((office) =>
    office.holder === null ? [] : [{ ...office, holder: office.holder }],
  );
  // With funding_on off nothing shows, and no money table is read.
  if (offices.length === 0 || !(await flagsOf(deps).isOn('funding_on'))) {
    return items;
  }
  const ctx = await resolveRecordContext(deps, input.now);
  const shown = offices.flatMap((office) => {
    const scope = moneyScopeOfOffice(office);
    const visibility = visibilityOf(ctx, scope);
    if (visibility === 'off') {
      return [];
    }
    if (visibility === 'not_loaded') {
      // A scope with no loaded period: nothing is known.
      items.set(office.officeId, null);
      return [];
    }
    return [{ ...office, scope, group: benchmarkGroupOf(office) }];
  });
  if (shown.length === 0) {
    return items;
  }
  const stateScopes = shown.flatMap((office) => (office.scope === FEDERAL ? [] : [office.scope]));
  const [rows, benchmarks, stateSites] = await Promise.all([
    winPathMoneyRows(db, {
      people: shown.map((office) => ({ personId: office.holder.personId, scope: office.scope })),
      // The card line carries no outside spending: it is never a kind (D-948).
      spendingChannels: [],
    }),
    winBenchmarkRows(
      db,
      shown.map((office) => office.group),
    ),
    winMoneyScopeSites(db, stateScopes),
  ]);
  const byPerson = await cyclesByPerson(db, rows.cycles);
  for (const office of shown) {
    const row = defaultRowOf(byPerson.get(`${office.holder.personId}|${office.scope}`) ?? []);
    items.set(
      office.officeId,
      row === null
        ? null
        : moneyItemOf(
            office.holder,
            row,
            benchmarks.get(winBenchmarkGroupKey(office.group)),
            stateSites,
          ),
    );
  }
  return items;
};

/** One office's money item; null when the period is not covered or has no total. */
function moneyItemOf(
  holder: HolderUpNextRef,
  row: WinPathPersonCycleRow,
  benchmark: WinBenchmarkRead | undefined,
  stateSites: ReadonlyMap<string, string>,
): MoneyItem | null {
  const total = row.totalReceiptsCents;
  if (coverageOf(row.coverage) !== 'covered' || total === null) {
    return null;
  }
  return {
    personId: holder.personId,
    name: holder.name,
    cycle: row.cycle,
    totalReceiptsCents: total,
    largestKind: largestKindOf(kindsOf(row, [], null)),
    benchmarkCents: benchmark?.medianReceiptsCents ?? null,
    proof: proofOf(row, stateSites),
  };
}
