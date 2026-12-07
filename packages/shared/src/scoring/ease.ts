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

function uncontestedRow(input: EaseInputs, weights: EaseWeights): EaseInputRow {
  const cycles = input.stageResults.slice(0, UNCONTESTED_CYCLES);
  const newest = cycles[0];
  if (
    newest === undefined ||
    cycles.length < UNCONTESTED_CYCLES ||
    cycles.some((r) => r.contested === null)
  ) {
    return unknownRow('uncontested');
  }
  const value = cycles.filter((r) => r.contested === false).length / UNCONTESTED_CYCLES;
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
    return knownRow('open_seat', 1, weights.weights.open_seat * 1, proof);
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

function cashRow(input: EaseInputs, weights: EaseWeights): EaseInputRow {
  let holder: HolderUpNext | null = null;
  let cents = 0;
  for (const h of input.holdersUpNext) {
    if (h.cashOnHandCents !== null && (holder === null || h.cashOnHandCents > cents)) {
      holder = h;
      cents = h.cashOnHandCents;
    }
  }
  if (holder === null) {
    return unknownRow('incumbent_cash');
  }
  const x = Math.min(Math.log10(1 + cents / CENTS_PER_DOLLAR) / weights.cash_log10_cap, 1);
  return knownRow('incumbent_cash', cents, weights.weights.incumbent_cash * x, {
    sourceUrl: holder.cashSourceUrl,
    checkedAt: holder.cashAsOf === null ? null : holder.cashAsOf + MIDNIGHT_UTC,
  });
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

/** Ease 0..100 from the logistic of the weighted inputs, with its eight input rows; a missing input adds nothing and its row is not known. Reads only the weights passed in. */
export function ease(input: EaseInputs, weights: EaseWeights): EaseResult {
  const inputs = [
    votesRow(input, weights),
    uncontestedRow(input, weights),
    openSeatRow(input, weights),
    marginRow(input, weights),
    cashRow(input, weights),
    ballotCostRow(input, weights),
    deadlineRow(input, weights),
    leanRow(input),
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
