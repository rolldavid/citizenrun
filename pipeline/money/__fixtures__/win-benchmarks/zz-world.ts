// The fixture world of the win benchmark tests: made-up offices in the fixture state ZZ and YY,
// `bioguide:Z9999nn` people, and round totals. No real person, office or result.
import { BElectionSchema, BResultSchema } from '@citizenrun/shared';
import type { BElection, BResult } from '@citizenrun/shared';
import { BMoneyPersonCycleSchema } from '@citizenrun/shared/kinds';
import { personCycleKey } from '@citizenrun/shared/funding';
import type { BMoneyPersonCycle } from '../../types.ts';
import type {
  WinBenchmarkInput,
  WinBenchmarkOffice,
  WinnerCandidacy,
  WinnerHolder,
} from '../../win-benchmarks.ts';

export const CHECKED_AT = '2026-12-01T12:00:00.000Z';

/** The general election day of each even year the fixtures use. */
export const GENERAL_DAY: Readonly<Record<number, string>> = {
  2020: '2020-11-03',
  2022: '2022-11-08',
  2024: '2024-11-05',
};

/** A fixture person key: `bioguide:Z9999nn`. */
export function person(n: number): string {
  return `bioguide:Z9999${String(n).padStart(2, '0')}`;
}

/** A House office of `state`'s district `n`. */
export function houseOffice(state: string, n: number): string {
  return `${state.toLowerCase()}-us-house-${String(n).padStart(2, '0')}`;
}

export function senateOffice(state: string, seat: number): string {
  return `${state.toLowerCase()}-us-senate-${String(seat)}`;
}

export function election(officeKey: string, date: string): BElection {
  return BElectionSchema.parse({
    source_key: `${officeKey}|${date}|general|`,
    office_key: officeKey,
    election_date: date,
    kind: 'general',
    party: null,
    turnout_class: 'presidential_general',
    deadline_conflict: null,
    elects_outright: null,
    field_meta: {},
  });
}

export function result(e: BElection, overrides: Partial<BResult> = {}): BResult {
  return BResultSchema.parse({
    source_key: `${e.source_key}result`,
    office_key: e.office_key,
    election_key: e.source_key,
    election_date: e.election_date,
    kind: 'general',
    party: null,
    turnout_class: 'presidential_general',
    total_votes: 1000,
    winner_votes: 600,
    margin_votes: 200,
    contested: true,
    candidates: [
      { name: 'FIXTURE WINNER', party: null, votes: 600, winner: true },
      { name: 'FIXTURE RUNNER', party: null, votes: 400, winner: false },
    ],
    certified: true,
    source_url: 'https://www.example.gov/results',
    checked_at: CHECKED_AT,
    ...overrides,
  });
}

/** A covered federal person cycle with `totalCents` of total receipts. */
export function personCycle(
  personKey: string,
  cycle: number,
  totalCents: number | null,
  overrides: Partial<BMoneyPersonCycle> = {},
): BMoneyPersonCycle {
  return BMoneyPersonCycleSchema.parse({
    source_key: personCycleKey({ personKey, scope: 'federal', cycle }),
    person_key: personKey,
    scope: 'federal',
    cycle,
    office_key: null,
    election_key: null,
    role: 'officeholder',
    seat_class: null,
    seat_up_in_cycle: null,
    next_election_year: null,
    window_first_cycle: cycle,
    window_from: null,
    window_to: null,
    linked_committees: [],
    candidate_ids: [],
    candidate_ids_checked: true,
    campaign_report_filed: true,
    elections_in_cycle: null,
    total_receipts_cents: totalCents,
    committee_money_cents: null,
    type_breakdown: null,
    lobbyist_pac_cents: null,
    individual_itemised_cents: null,
    individual_unitemised_cents: null,
    form3l_lobbyist_count: null,
    form3l_lobbyist_cents: null,
    platform_totals: [],
    coverage: 'covered',
    through: null,
    checked_at: CHECKED_AT,
    ...overrides,
  });
}

/** One winner of a general: the office, the year, the person, the total and how the winner is known. */
export type WinnerSpec = {
  readonly office: string;
  readonly year: number;
  readonly person: string;
  readonly totalCents: number | null;
  /** `candidacy` (default): a won candidacy; `holder`: a holder `sinceDays` after the election. */
  readonly by?: 'candidacy' | 'holder' | 'none';
  readonly sinceDays?: number;
  readonly coverage?: BMoneyPersonCycle['coverage'];
};

function plusDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** The input of winBenchmarks for `winners`, with `offices` naming each office's type and state. */
export function worldOf(
  winners: readonly WinnerSpec[],
  offices: ReadonlyMap<string, WinBenchmarkOffice>,
): WinBenchmarkInput {
  const elections: BElection[] = [];
  const results: BResult[] = [];
  const candidacies: WinnerCandidacy[] = [];
  const holders: WinnerHolder[] = [];
  const personCycles: BMoneyPersonCycle[] = [];
  for (const w of winners) {
    const date = GENERAL_DAY[w.year] ?? `${String(w.year)}-11-05`;
    const e = election(w.office, date);
    elections.push(e);
    results.push(result(e));
    const by = w.by ?? 'candidacy';
    if (by === 'candidacy') {
      candidacies.push({ electionKey: e.source_key, personKey: w.person, status: 'won' });
    } else if (by === 'holder') {
      holders.push({
        officeKey: w.office,
        personKey: w.person,
        since: plusDays(date, w.sinceDays ?? 60),
        until: null,
      });
    }
    personCycles.push(
      personCycle(w.person, w.year, w.totalCents, w.coverage === undefined ? {} : { coverage: w.coverage }),
    );
  }
  return { elections, results, candidacies, holders, personCycles, offices, checkedAt: CHECKED_AT };
}

/** The offices map of House districts and Senate seats in fixture states. */
export function officesOf(
  house: readonly { state: string; districts: number }[],
  senate: readonly string[] = [],
): Map<string, WinBenchmarkOffice> {
  const out = new Map<string, WinBenchmarkOffice>();
  for (const { state, districts } of house) {
    for (let n = 1; n <= districts; n += 1) {
      out.set(houseOffice(state, n), { officeTypeId: 'us-house', state, level: 'federal' });
    }
  }
  for (const state of senate) {
    for (const seat of [1, 2]) {
      out.set(senateOffice(state, seat), { officeTypeId: 'us-senate', state, level: 'federal' });
    }
  }
  return out;
}

/** Thousand dollars in cents. */
export const thousand = (n: number): number => n * 1000 * 100;
