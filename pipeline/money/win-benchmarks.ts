// PIPE-money-win-benchmarks (D-943): what winners of an office type usually raise, per state or
// nationally, from the winners' own campaign summaries (the person cycles' total receipts, never
// a sum of receipt rows). A benchmark is a fact about many campaigns: it names no person, ranks
// no one and compares no two people (L-49). The report holds person keys and counts only.
import type { BElection, BResult } from '@citizenrun/shared';
import {
  BMoneyWinBenchmarkSchema,
  winBenchmarkKey,
  winBenchmarkMedianCents,
} from '@citizenrun/shared/kinds';
import type { BMoneyWinBenchmark } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { cycleOfDate } from './period.ts';
import type { BMoneyPersonCycle } from './types.ts';

/** The least number of winners a benchmark's median rests on. */
export const WIN_BENCHMARK_MIN_SAMPLE = 5; // D-943

/**
 * A holder whose `since` falls within this many days after a general election won it; a holder who
 * held the seat on election day and still held it this many days later, once the new term had
 * started, was re-elected at it.
 */
export const WINNER_SINCE_DAYS = 120;

const DAY_MS = 24 * 60 * 60 * 1000;

/** A candidacy of an election; only a `won` one names a winner. */
export type WinnerCandidacy = {
  readonly electionKey: string;
  readonly personKey: string;
  readonly status: string;
};

/** An officeholder row of an office, current or past. */
export type WinnerHolder = {
  readonly officeKey: string;
  readonly personKey: string;
  readonly since: string | null;
  /** The last day held; null for a current holder. */
  readonly until: string | null;
};

export type WinBenchmarkOffice = {
  readonly officeTypeId: string;
  readonly state: string;
  readonly level: BMoneyWinBenchmark['level'];
};

/** The fields of an election and of a result the step reads (a BElection and a BResult have them). */
export type WinnerElection = Pick<
  BElection,
  'source_key' | 'office_key' | 'election_date' | 'kind'
>;
export type WinnerResult = Pick<
  BResult,
  'office_key' | 'election_key' | 'election_date' | 'kind' | 'certified' | 'candidates'
>;

export type WinBenchmarkInput = {
  elections: readonly WinnerElection[];
  results: readonly WinnerResult[];
  candidacies: readonly WinnerCandidacy[];
  holders: readonly WinnerHolder[];
  personCycles: readonly BMoneyPersonCycle[];
  offices: ReadonlyMap<string, WinBenchmarkOffice>;
  checkedAt: string;
};

const Count = z.int().min(0);
const Key = z.string().min(1).max(300);

/** One group of the report: the row it gave (null when no winner was counted) and why winners were skipped. */
export const WinBenchmarkGroupReportSchema = z.strictObject({
  group: Key, // <scope>|<office_type_id>|<state or US>
  source_key: Key.nullable(),
  sample: Count,
  cycles: z.array(z.int()).max(2),
  winner_unknown: Count,
  money_missing: Count,
  winners: z.array(Key), // person keys, never names
});

/** A difference between the summary's own money and the raw filings (D-944); kept as the summary states it. */
export const OwnMoneyConflictSchema = z.strictObject({
  person_cycle: Key,
  column: z.enum(['candidate_contributions_cents', 'candidate_loans_cents']),
  summary_cents: z.int(),
  raw_cents: z.int(),
});

/** `report_win_benchmarks`, copied to the bundle's reports as `win-benchmarks.json`. */
export const WinBenchmarkReportSchema = z.strictObject({
  version: z.literal(1),
  checked_at: z.string().min(1).max(40),
  counts: z.strictObject({
    rows: Count,
    groups_under_floor: Count,
    elections: Count,
    winner_unknown: Count,
    money_missing: Count,
  }),
  groups: z.array(WinBenchmarkGroupReportSchema),
  // PIPE-money-raw reads neither own-money column, so no raw figure is compared yet.
  own_money_conflicts: z.array(OwnMoneyConflictSchema),
});
export type WinBenchmarkReport = z.infer<typeof WinBenchmarkReportSchema>;

/** The file and the report the money build writes. */
export const WIN_BENCHMARKS_FILE = 'money_win_benchmarks';
export const WIN_BENCHMARKS_REPORT_FILE = 'report_win_benchmarks';

type Counted = {
  readonly personCycleKey: string;
  readonly personKey: string;
  readonly cycle: number;
  readonly cents: number;
};

type Group = {
  readonly scope: string;
  readonly officeTypeId: string;
  readonly state: string | null;
  readonly level: BMoneyWinBenchmark['level'];
  readonly counted: Map<string, Counted>;
  winnerUnknown: number;
  moneyMissing: number;
};

const byteOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function groupKeyOf(scope: string, officeTypeId: string, state: string | null): string {
  return `${scope}|${officeTypeId}|${state ?? 'US'}`;
}

function daysAfter(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS;
}

/** A federal office's scope is `federal`; every other office's is its state. */
function scopeOf(office: WinBenchmarkOffice): string {
  return office.level === 'federal' ? 'federal' : office.state;
}

/** `us-house` groups by state; every other federal type is one national group; a state scope groups by its state. */
function groupStateOf(office: WinBenchmarkOffice): string | null {
  if (office.level !== 'federal') {
    return office.state;
  }
  return office.officeTypeId === 'us-house' ? office.state : null;
}

/** The certified general results of each election, by election key and by office, date and kind. */
function certifiedWinners(results: readonly WinnerResult[]): {
  byElection: Set<string>;
  byContest: Set<string>;
} {
  const byElection = new Set<string>();
  const byContest = new Set<string>();
  for (const result of results) {
    if (!result.certified || result.kind !== 'general') {
      continue;
    }
    // A listed field with no winner is not decided (a runoff or a tie).
    if (result.candidates !== null && !result.candidates.some((c) => c.winner)) {
      continue;
    }
    if (result.election_key !== null) {
      byElection.add(result.election_key);
    }
    byContest.add(`${result.office_key}|${result.election_date}`);
  }
  return { byElection, byContest };
}

/**
 * The winners of an election: each person with a `won` candidacy for it; else the holder of the
 * office whose `since` is within WINNER_SINCE_DAYS after the election (the earliest such); else the
 * incumbent re-elected at it, who held the seat before the election and still held it
 * WINNER_SINCE_DAYS after it, once the new term had started (a current holder by the build's
 * day). A lame duck who left when the new term began is never one; with none, no winner.
 */
function winnersOf(
  election: WinnerElection,
  wonBy: ReadonlyMap<string, readonly string[]>,
  holdersBy: ReadonlyMap<string, readonly WinnerHolder[]>,
  today: string,
): string[] {
  const won = wonBy.get(election.source_key);
  if (won !== undefined && won.length > 0) {
    return [...new Set(won)].sort(byteOrder);
  }
  const holders = holdersBy.get(election.office_key) ?? [];
  const byStart = (a: WinnerHolder, b: WinnerHolder): number =>
    byteOrder(a.since ?? '', b.since ?? '') || byteOrder(a.personKey, b.personKey);
  const after = holders
    .filter((holder) => {
      if (holder.since === null) {
        return false;
      }
      const days = daysAfter(election.election_date, holder.since);
      return days >= 0 && days <= WINNER_SINCE_DAYS;
    })
    .sort(byStart);
  const first = after[0];
  if (first !== undefined) {
    return [first.personKey];
  }
  const across = holders
    .filter((holder) => {
      if (holder.since === null || holder.since >= election.election_date) {
        return false;
      }
      // The last day the row shows the seat held: its `until`, or the build's day for a current holder.
      const lastHeld = holder.until ?? today;
      return daysAfter(election.election_date, lastHeld) >= WINNER_SINCE_DAYS;
    })
    .sort(byStart);
  // One incumbent across the election names the winner; two overlapping rows name none.
  const people = [...new Set(across.map((holder) => holder.personKey))];
  return people.length === 1 && people[0] !== undefined ? [people[0]] : [];
}

/** The person cycle of a winner in the scope and the cycle the election falls in. */
function personCycleOf(
  cycles: ReadonlyMap<string, readonly BMoneyPersonCycle[]>,
  personKey: string,
  scope: string,
  date: string,
): BMoneyPersonCycle | undefined {
  const rows = cycles.get(`${personKey}|${scope}`) ?? [];
  if (scope === 'federal') {
    const cycle = cycleOfDate(date);
    return rows.find((row) => row.cycle === cycle);
  }
  // A state period is dated: the one whose window holds the election day.
  return rows.find(
    (row) =>
      row.window_from !== null &&
      row.window_to !== null &&
      row.window_from <= date &&
      date <= row.window_to,
  );
}

/** The two newest cycles with a counted winner, newest first, and the winners of those cycles. */
function newestTwo(counted: Iterable<Counted>): { cycles: number[]; winners: Counted[] } {
  const all = [...counted];
  const cycles = [...new Set(all.map((winner) => winner.cycle))].sort((a, b) => b - a).slice(0, 2);
  return {
    cycles,
    winners: all
      .filter((winner) => cycles.includes(winner.cycle))
      .sort((a, b) => byteOrder(a.personCycleKey, b.personCycleKey)),
  };
}

function benchmarkRow(group: Group, groupLevel: 'state' | 'national', checkedAt: string) {
  const { cycles, winners } = newestTwo(group.counted.values());
  const newest = cycles[0];
  if (newest === undefined) {
    return null;
  }
  const row: BMoneyWinBenchmark = BMoneyWinBenchmarkSchema.parse({
    source_key: winBenchmarkKey({
      scope: group.scope,
      officeTypeId: group.officeTypeId,
      state: group.state,
      newestCycle: newest,
    }),
    scope: group.scope,
    office_type_id: group.officeTypeId,
    state: group.state,
    level: group.level,
    cycles,
    sample: winners.length,
    median_receipts_cents: winBenchmarkMedianCents(winners.map((winner) => winner.cents)),
    group_level: groupLevel,
    winner_person_cycles: winners.map((winner) => winner.personCycleKey),
    checked_at: checkedAt,
  });
  return { row, winners };
}

/**
 * PIPE-money-win-benchmarks steps 1 to 6: the winners of each certified general election, their
 * person cycles' total receipts, one row per group over its two newest cycles with a median from
 * WIN_BENCHMARK_MIN_SAMPLE winners, and a national `us-house` row when a state group is under it.
 */
export function winBenchmarks(input: WinBenchmarkInput): {
  rows: BMoneyWinBenchmark[];
  report: WinBenchmarkReport;
} {
  const { byElection, byContest } = certifiedWinners(input.results);
  const wonBy = new Map<string, string[]>();
  for (const candidacy of input.candidacies) {
    if (candidacy.status === 'won') {
      wonBy.set(candidacy.electionKey, [
        ...(wonBy.get(candidacy.electionKey) ?? []),
        candidacy.personKey,
      ]);
    }
  }
  const holdersBy = new Map<string, WinnerHolder[]>();
  for (const holder of input.holders) {
    holdersBy.set(holder.officeKey, [...(holdersBy.get(holder.officeKey) ?? []), holder]);
  }
  const cyclesBy = new Map<string, BMoneyPersonCycle[]>();
  for (const row of input.personCycles) {
    const key = `${row.person_key}|${row.scope}`;
    cyclesBy.set(key, [...(cyclesBy.get(key) ?? []), row]);
  }

  const groups = new Map<string, Group>();
  const groupOf = (office: WinBenchmarkOffice, scope: string): Group => {
    const state = groupStateOf(office);
    const key = groupKeyOf(scope, office.officeTypeId, state);
    let group = groups.get(key);
    if (group === undefined) {
      group = {
        scope,
        officeTypeId: office.officeTypeId,
        state,
        level: office.level,
        counted: new Map(),
        winnerUnknown: 0,
        moneyMissing: 0,
      };
      groups.set(key, group);
    }
    return group;
  };

  let elections = 0;
  for (const election of [...input.elections].sort((a, b) =>
    byteOrder(a.source_key, b.source_key),
  )) {
    const office = input.offices.get(election.office_key);
    if (
      office === undefined ||
      election.kind !== 'general' ||
      !(
        byElection.has(election.source_key) ||
        byContest.has(`${election.office_key}|${election.election_date}`)
      )
    ) {
      continue;
    }
    elections += 1;
    const scope = scopeOf(office);
    const group = groupOf(office, scope);
    const winners = winnersOf(election, wonBy, holdersBy, input.checkedAt.slice(0, 10));
    if (winners.length === 0) {
      group.winnerUnknown += 1;
      continue;
    }
    for (const personKey of winners) {
      const cycle = personCycleOf(cyclesBy, personKey, scope, election.election_date);
      if (
        cycle === undefined ||
        cycle.coverage !== 'covered' ||
        cycle.total_receipts_cents === null
      ) {
        group.moneyMissing += 1;
        continue;
      }
      group.counted.set(cycle.source_key, {
        personCycleKey: cycle.source_key,
        personKey,
        cycle: cycle.cycle,
        cents: cycle.total_receipts_cents,
      });
    }
  }

  const rows: BMoneyWinBenchmark[] = [];
  const reported: WinBenchmarkReport['groups'] = [];
  const report = (key: string, group: Group, built: ReturnType<typeof benchmarkRow>) => {
    reported.push({
      group: key,
      source_key: built?.row.source_key ?? null,
      sample: built?.row.sample ?? 0,
      cycles: built?.row.cycles ?? [],
      winner_unknown: group.winnerUnknown,
      money_missing: group.moneyMissing,
      winners: [...new Set((built?.winners ?? []).map((winner) => winner.personKey))].sort(
        byteOrder,
      ),
    });
  };

  let houseUnder = false;
  const national: Group = {
    scope: 'federal',
    officeTypeId: 'us-house',
    state: null,
    level: 'federal',
    counted: new Map(),
    winnerUnknown: 0,
    moneyMissing: 0,
  };
  for (const [key, group] of [...groups].sort(([a], [b]) => byteOrder(a, b))) {
    const built = benchmarkRow(group, group.state === null ? 'national' : 'state', input.checkedAt);
    if (built !== null) {
      rows.push(built.row);
    }
    report(key, group, built);
    if (group.scope === 'federal' && group.officeTypeId === 'us-house' && group.state !== null) {
      houseUnder ||= (built?.row.sample ?? 0) < WIN_BENCHMARK_MIN_SAMPLE;
      for (const [cycleKey, winner] of group.counted) {
        national.counted.set(cycleKey, winner);
      }
      national.winnerUnknown += group.winnerUnknown;
      national.moneyMissing += group.moneyMissing;
    }
  }
  // A state `us-house` group under the floor is also written at national level; readers fall back to it.
  if (houseUnder) {
    const key = groupKeyOf('federal', 'us-house', null);
    const built = benchmarkRow(national, 'national', input.checkedAt);
    if (built !== null) {
      rows.push(built.row);
    }
    report(key, national, built);
  }

  rows.sort((a, b) => byteOrder(a.source_key, b.source_key));
  const parsed = WinBenchmarkReportSchema.parse({
    version: 1,
    checked_at: input.checkedAt,
    counts: {
      rows: rows.length,
      groups_under_floor: rows.filter((row) => row.median_receipts_cents === null).length,
      elections,
      winner_unknown: [...groups.values()].reduce((sum, group) => sum + group.winnerUnknown, 0),
      money_missing: [...groups.values()].reduce((sum, group) => sum + group.moneyMissing, 0),
    },
    groups: reported.sort((a, b) => byteOrder(a.group, b.group)),
    own_money_conflicts: [],
  });
  return { rows, report: parsed };
}

/**
 * A benchmark recomputed over the person cycles a bundle carries (after the overrides left some
 * out): the winners whose cycle is gone, not covered or has no total are dropped, and the sample
 * and median recomputed. The cycles and the key stay as the build wrote them.
 */
export function refreshWinBenchmark(
  row: BMoneyWinBenchmark,
  personCycles: ReadonlyMap<string, BMoneyPersonCycle>,
): BMoneyWinBenchmark {
  const kept = row.winner_person_cycles.filter((key) => {
    const cycle = personCycles.get(key);
    return cycle?.coverage === 'covered' && cycle.total_receipts_cents !== null;
  });
  const totals = kept.map((key) => personCycles.get(key)?.total_receipts_cents ?? 0);
  return BMoneyWinBenchmarkSchema.parse({
    ...row,
    sample: kept.length,
    median_receipts_cents: winBenchmarkMedianCents(totals),
    winner_person_cycles: kept,
  });
}

/** The person cycles of rows, by source key. */
export function personCyclesByKey(
  rows: readonly BMoneyPersonCycle[],
): Map<string, BMoneyPersonCycle> {
  return new Map(rows.map((row) => [row.source_key, row]));
}
