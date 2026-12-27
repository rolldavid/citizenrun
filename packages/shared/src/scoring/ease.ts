import { roundHalfAwayFromZero } from '../num/rounding.ts';
import type { FilingWindowState } from '../time/filing-window.ts';
import type { EaseWeights } from './ease-weights.ts';
import type { EaseInputKey, EaseInputRow, EaseNote, HolderUpNextProofs } from './ease-inputs.ts';
import type { HolderUpNext } from './holders.ts';
import type { ScoringResult, VotesOutput } from './votes.ts';

/** Each half of the ballot cost weighs one half (L-ease). */
export const BALLOT_COST_HALF = 0.5; // L-ease
/** Ease runs from 0 to 100 (L-ease). */
export const EASE_MAX = 100; // L-ease

/** The margin is a percentage of the votes cast (L-ease). */
const PERCENT = 100;
const CENTS_PER_DOLLAR = 100;
/** "Nobody ran in the last two cycles" reads the two newest stage results (L-ease). */
const UNCONTESTED_CYCLES = 2;
/** Ease is rounded half up (L-ease). */
const ROUND_HALF = 0.5;
/** The midnight that turns a cash date into an instant (L-ease-inputs). */
const MIDNIGHT_UTC = 'T00:00:00.000Z';
/** A ratio in basis points (L-ease, D-949). */
const BASIS_POINTS = 10_000; // L-ease cash_advantage
/** Votes from results with this many other inputs known give High confidence (L-ease-confidence). */
const CONFIDENCE_HIGH_MIN_OTHERS = 4;
/** The inputs of z besides votes to win (L-ease-confidence). */
const OTHER_INPUTS: ReadonlySet<EaseInputKey> = new Set([
  'uncontested',
  'open_seat',
  'margin_pct',
  'incumbent_cash',
  'ballot_cost',
  'deadline_pressure',
]);

type Proof = { sourceUrl: string | null; checkedAt: string | null } | null;

/** Where each input came from, for ease_inputs. */
export type EaseProofs = {
  /** field_meta.signatures_required */
  signatures: Proof;
  /** field_meta.filing_fee_cents */
  fee: Proof;
  /** The headline track of the target election. */
  deadline: Proof;
  /** districts.field_meta.lean */
  lean: Proof;
  /** districts.field_meta.population_18 */
  population18: { checkedAt: string | null } | null;
  /** offices.field_meta.vacant_seats_up_next */
  vacancy: Proof;
};

/** The holder up next's cash against what winners of the office usually raise (D-949); null when not known or money is not shown. */
export type CashAdvantage = {
  /** The same holder and figure as incumbent_cash: the largest cashOnHandCents among holders up next. */
  cashCents: number;
  cashSourceUrl: string | null;
  /** A date, as officeholders.cash_as_of. */
  cashAsOf: string | null;
  /** money_win_benchmarks.median_receipts_cents of the office's group, above 0. */
  benchmarkCents: number;
  groupLevel: 'state' | 'national';
  /** An ISO instant. */
  benchmarkCheckedAt: string;
};

/** One money_win_benchmarks row of the office's group as Ease reads it (D-949). */
export type BenchmarkRow = {
  /** median_receipts_cents: a median over at least five winners' own totals; null below that. */
  medianReceiptsCents: number | null;
  /** An ISO instant. */
  checkedAt: string;
};

/** What the cash_advantage input is worked out from, besides the holders up next (D-949). */
export type CashBenchmark = {
  /** The group's state row (scope `federal` for us-house and us-senate). */
  state: BenchmarkRow | null;
  /** The group's national row. */
  national: BenchmarkRow | null;
  /** Money is shown for the group's scope (fundingShown: funding_on and a loaded money_scopes row). */
  fundingShown: boolean;
};

/** What Ease is computed from. */
export type EaseInputs = {
  votes: VotesOutput;
  /** Newest first, from stageResults(). */
  stageResults: readonly ScoringResult[];
  /** With the proof of each holder's term_limited and not_running, where it is stored. */
  holdersUpNext: readonly (HolderUpNext & HolderUpNextProofs)[];
  /** offices.vacant_seats_up_next */
  vacantSeatsUpNext: number | null;
  signaturesRequired: number | null;
  filingFeeCents: number | null;
  /** The target election's window; closed when filing is closed. */
  window: FilingWindowState;
  proofs: EaseProofs;
  lean: {
    points: number | null;
    basis: 'precinct' | 'county' | 'precinct_2020_county_swing' | null;
  };
  /** The cash_advantage input (D-949); null when not known. */
  cashAdvantage: CashAdvantage | null;
  /** The source of the measured turnout votes to win used; null for the table share. */
  turnoutProof: Proof;
};

export type EaseResult = { z: number; ease: number; inputs: EaseInputRow[] };

function unknownRow(key: EaseInputKey): EaseInputRow {
  return { key, value: null, known: false, source_url: null, checked_at: null, contribution: 0 };
}

function knownRow(
  key: EaseInputKey,
  value: number,
  contribution: number,
  proof: Proof,
  note: EaseNote | null = null,
): EaseInputRow {
  const row: EaseInputRow = {
    key,
    value,
    known: true,
    source_url: proof?.sourceUrl ?? null,
    checked_at: proof?.checkedAt ?? null,
    // A negative weight times 0 is -0; adding 0 stores it as 0.
    contribution: contribution + 0,
  };
  if (note !== null) {
    row.note = note;
  }
  return row;
}

function votesRow(input: EaseInputs, weights: EaseWeights): EaseInputRow {
  const { votes } = input;
  // Below one vote the logarithm has no finite value, so the row is not known.
  if (votes.votesToWin === null || !(votes.votesToWin >= 1)) {
    return unknownRow('votes_to_win');
  }
  const x = Math.log10(votes.votesToWin) - weights.votes_neutral_log10;
  const contribution = weights.weights.votes_to_win * x;
  if (votes.source === 'estimate') {
    return knownRow(
      'votes_to_win',
      votes.votesToWin,
      contribution,
      { sourceUrl: null, checkedAt: input.proofs.population18?.checkedAt ?? null },
      'votes_estimated',
    );
  }
  const last = votes.lastResult;
  return knownRow('votes_to_win', votes.votesToWin, contribution, {
    sourceUrl: last?.sourceUrl ?? null,
    checkedAt: last?.checkedAt ?? null,
  });
}

/** The results of each of the newest election days, newest first: a board can fill two seats on one day. */
function newestDays(results: readonly ScoringResult[], days: number): ScoringResult[][] {
  const byDay = new Map<string, ScoringResult[]>();
  for (const result of results) {
    byDay.set(result.electionDate, [...(byDay.get(result.electionDate) ?? []), result]);
  }
  return [...byDay.values()].slice(0, days);
}

/** Whether anybody had an opponent in the contests of one day, the certified ones when any is; null when one that would decide it is not known. */
function contestedOn(day: readonly ScoringResult[]): boolean | null {
  const kept = day.some((r) => r.certified) ? day.filter((r) => r.certified) : day;
  if (kept.some((r) => r.contested === true)) {
    return true;
  }
  return kept.every((r) => r.contested === false) ? false : null;
}

function uncontestedRow(input: EaseInputs, weights: EaseWeights): EaseInputRow {
  const cycles = newestDays(input.stageResults, UNCONTESTED_CYCLES).map(contestedOn);
  const newest = input.stageResults[0];
  if (newest === undefined || cycles.length < UNCONTESTED_CYCLES || cycles.includes(null)) {
    return unknownRow('uncontested');
  }
  const value = cycles.filter((contested) => contested === false).length / UNCONTESTED_CYCLES;
  return knownRow('uncontested', value, weights.weights.uncontested * value, {
    sourceUrl: newest.sourceUrl,
    checkedAt: newest.checkedAt,
  });
}

function openSeatRow(input: EaseInputs, weights: EaseWeights): EaseInputRow {
  const holders = input.holdersUpNext;
  const vacant = input.vacantSeatsUpNext !== null && input.vacantSeatsUpNext >= 1;
  if (vacant) {
    return knownRow('open_seat', 1, weights.weights.open_seat * 1, input.proofs.vacancy);
  }
  // The first holder up next, in L-holders-up-next order, whose fact opens the seat gives the proof.
  const opener = holders.find((h) => h.termLimited === true || h.notRunning === true);
  if (opener !== undefined) {
    const proof =
      (opener.termLimited === true ? opener.termLimitedProof : null) ??
      (opener.notRunning === true ? opener.notRunningProof : null) ??
      null;
    return knownRow(
      'open_seat',
      1,
      weights.weights.open_seat * 1,
      proof,
      proof?.derived === true ? 'open_seat_derived' : null,
    );
  }
  if (
    holders.length > 0 &&
    holders.every((h) => h.termLimited === false && h.notRunning === false)
  ) {
    return knownRow('open_seat', 0, weights.weights.open_seat * 0, null);
  }
  return unknownRow('open_seat');
}

function marginRow(input: EaseInputs, weights: EaseWeights): EaseInputRow {
  const result = input.stageResults.find(
    (r) => r.marginVotes !== null && r.totalVotes !== null && r.totalVotes > 0,
  );
  if (result === undefined || result.marginVotes === null || result.totalVotes === null) {
    return unknownRow('margin_pct');
  }
  const m = (PERCENT * result.marginVotes) / result.totalVotes;
  const x = 1 - Math.min(m, weights.margin_cap_pct) / weights.margin_cap_pct;
  return knownRow('margin_pct', m, weights.weights.margin * x, {
    sourceUrl: result.sourceUrl,
    checkedAt: result.checkedAt,
  });
}

/** The holder up next with the largest known cash on hand, the first in order on a tie; null when none is known. */
function cashHolder(
  holders: readonly HolderUpNext[],
): { holder: HolderUpNext; cents: number } | null {
  let found: { holder: HolderUpNext; cents: number } | null = null;
  for (const h of holders) {
    if (h.cashOnHandCents !== null && (found === null || h.cashOnHandCents > found.cents)) {
      found = { holder: h, cents: h.cashOnHandCents };
    }
  }
  return found;
}

function usable(row: BenchmarkRow | null): row is BenchmarkRow & { medianReceiptsCents: number } {
  return row !== null && row.medianReceiptsCents !== null && row.medianReceiptsCents > 0;
}

/** The cash_advantage input (D-949), by one rule for every office: the cash of the holder incumbent_cash reads, against the group's state benchmark, else its national one; null when either is not known or money is not shown. */
export function cashAdvantageOf(
  holdersUpNext: readonly HolderUpNext[],
  benchmark: CashBenchmark | null,
): CashAdvantage | null {
  if (benchmark === null || !benchmark.fundingShown) {
    return null;
  }
  const cash = cashHolder(holdersUpNext);
  if (cash === null) {
    return null;
  }
  let row: (BenchmarkRow & { medianReceiptsCents: number }) | null = null;
  let groupLevel: 'state' | 'national' = 'state';
  if (usable(benchmark.state)) {
    row = benchmark.state;
  } else if (usable(benchmark.national)) {
    row = benchmark.national;
    groupLevel = 'national';
  }
  if (row === null) {
    return null;
  }
  return {
    cashCents: cash.cents,
    cashSourceUrl: cash.holder.cashSourceUrl,
    cashAsOf: cash.holder.cashAsOf,
    benchmarkCents: row.medianReceiptsCents,
    groupLevel,
    benchmarkCheckedAt: row.checkedAt,
  };
}

function cashRow(input: EaseInputs, weights: EaseWeights): EaseInputRow {
  const cash = cashHolder(input.holdersUpNext);
  if (cash === null) {
    return unknownRow('incumbent_cash');
  }
  const { holder, cents } = cash;
  const x = Math.min(Math.log10(1 + cents / CENTS_PER_DOLLAR) / weights.cash_log10_cap, 1);
  return knownRow('incumbent_cash', cents, weights.weights.incumbent_cash * x, {
    sourceUrl: holder.cashSourceUrl,
    checkedAt: holder.cashAsOf === null ? null : holder.cashAsOf + MIDNIGHT_UTC,
  });
}

/** The older of a cash date (at midnight UTC) and the benchmark's instant; null when the cash date is not known. */
function olderOf(cashAsOf: string | null, benchmarkCheckedAt: string): string | null {
  if (cashAsOf === null) {
    return null;
  }
  const cash = cashAsOf + MIDNIGHT_UTC;
  return Date.parse(cash) <= Date.parse(benchmarkCheckedAt) ? cash : benchmarkCheckedAt;
}

function cashAdvantageRow(input: EaseInputs, weights: EaseWeights): EaseInputRow {
  const advantage = input.cashAdvantage;
  if (advantage === null || !(advantage.benchmarkCents > 0) || !(advantage.cashCents >= 0)) {
    return unknownRow('cash_advantage');
  }
  // The contribution is computed from the stored basis points, so the "why" panel and z agree.
  const rBp = roundHalfAwayFromZero(
    (BASIS_POINTS * advantage.cashCents) / advantage.benchmarkCents,
  );
  const cap = weights.cash_advantage_cap;
  const x = Math.min(rBp / BASIS_POINTS, cap) / cap;
  return knownRow(
    'cash_advantage',
    rBp,
    weights.weights.cash_advantage * x,
    {
      sourceUrl: advantage.cashSourceUrl,
      checkedAt: olderOf(advantage.cashAsOf, advantage.benchmarkCheckedAt),
    },
    advantage.groupLevel === 'national' ? 'benchmark_national' : null,
  );
}

function ballotCostRow(input: EaseInputs, weights: EaseWeights): EaseInputRow {
  const signatures = input.signaturesRequired;
  const fee = input.filingFeeCents;
  if (signatures === null && fee === null) {
    return unknownRow('ballot_cost');
  }
  let value = 0;
  if (signatures !== null) {
    value += BALLOT_COST_HALF * Math.min(signatures / weights.signatures_scale, 1);
  }
  if (fee !== null) {
    value += BALLOT_COST_HALF * Math.min(fee / CENTS_PER_DOLLAR / weights.fee_dollars_scale, 1);
  }
  let note: EaseNote | null = null;
  if (signatures === null) {
    note = 'signatures_unknown';
  } else if (fee === null) {
    note = 'fee_unknown';
  }
  return knownRow(
    'ballot_cost',
    value,
    weights.weights.ballot_cost * value,
    signatures !== null ? input.proofs.signatures : input.proofs.fee,
    note,
  );
}

function pressure(days: number, weights: EaseWeights): number {
  if (days < weights.pressure_high_under_days) {
    return weights.pressure_high;
  }
  if (days < weights.pressure_mid_under_days) {
    return weights.pressure_mid;
  }
  return 0;
}

function deadlineRow(input: EaseInputs, weights: EaseWeights): EaseInputRow {
  const { window } = input;
  const weight = weights.weights.deadline_pressure;
  switch (window.state) {
    case 'unknown':
      return unknownRow('deadline_pressure');
    case 'closed':
      return knownRow('deadline_pressure', 0, weight * 0, input.proofs.deadline, 'filing_closed');
    case 'open': {
      const value = pressure(window.daysLeft, weights);
      return knownRow('deadline_pressure', value, weight * value, input.proofs.deadline);
    }
    case 'not_open': {
      const value = pressure(window.closesInDays, weights);
      return knownRow('deadline_pressure', value, weight * value, input.proofs.deadline);
    }
  }
}

function leanRow(input: EaseInputs): EaseInputRow {
  const { points, basis } = input.lean;
  if (points === null) {
    return unknownRow('lean');
  }
  // Lean is not a term of z; the row is listed for the "why" panel (D-323 for the note).
  return knownRow(
    'lean',
    points,
    0,
    input.proofs.lean,
    basis !== 'precinct' ? 'lean_approximate' : null,
  );
}

function turnoutInputRow(input: EaseInputs): EaseInputRow {
  const { turnout } = input.votes;
  if (turnout === null) {
    return unknownRow('turnout');
  }
  let note: EaseNote = 'turnout_table';
  if (turnout.measured) {
    note = turnout.baseKind === 'registered' ? 'turnout_registered' : 'turnout_adults';
  }
  // Turnout is not a term of z (D-943); the row is listed for the "why" panel.
  return knownRow('turnout', turnout.rateBp, 0, turnout.measured ? input.turnoutProof : null, note);
}

/** Ease 0..100 from the logistic of the weighted inputs, with its ten input rows; a missing input adds nothing and its row is not known. Reads only the weights passed in. */
export function ease(input: EaseInputs, weights: EaseWeights): EaseResult {
  const inputs = [
    votesRow(input, weights),
    uncontestedRow(input, weights),
    openSeatRow(input, weights),
    marginRow(input, weights),
    cashRow(input, weights),
    cashAdvantageRow(input, weights),
    ballotCostRow(input, weights),
    deadlineRow(input, weights),
    leanRow(input),
    turnoutInputRow(input),
  ];
  let z = weights.intercept;
  for (const row of inputs) {
    z += row.contribution;
  }
  return { z, ease: Math.floor(EASE_MAX / (1 + Math.exp(-z)) + ROUND_HALF), inputs };
}

/** High with votes from results and 4 or more of the six other inputs of z known, Medium with votes from results, Low when votes are estimated or not known. */
export function easeConfidence(
  votesSource: 'results' | 'estimate' | null,
  inputs: readonly EaseInputRow[],
): 'high' | 'medium' | 'low' {
  if (votesSource !== 'results') {
    return 'low';
  }
  const others = inputs.filter((row) => row.known && OTHER_INPUTS.has(row.key)).length;
  return others >= CONFIDENCE_HIGH_MIN_OTHERS ? 'high' : 'medium';
}
