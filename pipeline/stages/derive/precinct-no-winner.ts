// Precinct committee "No one won this seat" classification and Stage 10 derivation for PA, WA,
// and OR. When an official election file shows zero candidates ran or no write-in reached the
// statutory vote threshold (10 votes in PA, 3 votes in OR, 1+ filed/elected winner in WA), records
// `state: 'no_winner'` with the official vote date and "No one won this seat" — NEVER marking the
// seat "vacant" because the party committee or chair may have appointed someone since the vote.
import { formatNoWinnerSeatLine, NO_WINNER_SEAT_TEXT } from '@citizenrun/shared';
import type { BOffice, BOfficeholder, BResult } from '@citizenrun/shared';
import { SeatStateRowSchema, byteOrder, isCurrentHolder } from './output.ts';
import type { SeatStateRow } from './output.ts';

export type PrecinctNoWinnerState = 'PA' | 'WA' | 'OR';

export const PRECINCT_NO_WINNER_STATES: ReadonlySet<string> = new Set<PrecinctNoWinnerState>([
  'PA',
  'WA',
  'OR',
]);

/**
 * Statutory minimum write-in votes required to win a precinct-committee seat without a ballot
 * candidate:
 * - PA: 10 votes (25 P.S. § 3155 / Election Code § 1405)
 * - OR: 3 votes (ORS 248.015(5))
 * - WA: 1 vote (official filing list / canvass winner; RCW 29A.80.051)
 */
export const PRECINCT_WRITE_IN_THRESHOLDS: Readonly<Record<PrecinctNoWinnerState, number>> = {
  PA: 10,
  OR: 3,
  WA: 1,
};

export type PrecinctBallotEntry = {
  readonly name: string;
  readonly votes: number;
  readonly writeIn?: boolean;
  readonly winner?: boolean;
};

export type PrecinctContestInput = {
  readonly state: PrecinctNoWinnerState;
  readonly officeKey: string;
  readonly seatLabel?: string | null;
  readonly seats: number;
  readonly voteDate: string;
  readonly sourceUrl: string | null;
  readonly checkedAt: string;
  readonly entries: readonly PrecinctBallotEntry[];
};

export type PrecinctWinnerOutcome = {
  readonly officeKey: string;
  readonly seatLabel: string | null;
  readonly name: string;
  readonly votes: number;
  readonly writeIn: boolean;
  readonly voteDate: string;
};

export type PrecinctNoWinnerReason =
  'no_candidates_ran' | 'write_in_below_threshold' | 'unfilled_seats';

export type PrecinctNoWinnerOutcome = {
  readonly officeKey: string;
  readonly seatLabel: string | null;
  readonly voteDate: string;
  readonly text: typeof NO_WINNER_SEAT_TEXT;
  readonly quote: string;
  readonly reason: PrecinctNoWinnerReason;
  readonly unfilledSeats: number;
  readonly seatState: SeatStateRow;
};

const WRITE_IN_NAME_RE = /^(?:write[\s-]?ins?(?:\s+totals?)?|scattered|overvotes|undervotes)$/iu;

function isWriteInEntry(entry: PrecinctBallotEntry): boolean {
  return entry.writeIn === true || WRITE_IN_NAME_RE.test(entry.name.trim());
}

/**
 * Classifies one PA, WA, or OR precinct-committee contest from an official election summary.
 * - Ballot candidates with > 0 votes (or marked `winner: true`) win up to `seats`.
 * - Named write-in candidates win ONLY when their vote total meets or exceeds the state's
 *   statutory threshold (10 in PA, 3 in OR, 1 in WA) and is not a generic aggregate write-in row.
 * - Remaining seats where nobody ran or no write-in crossed the threshold emit
 *   `"No one won this seat"` with `state: 'no_winner'`, `effective_on: voteDate`, and
 *   `vacant_as_of: null` (never `"vacant"`).
 */
export function classifyPrecinctCommitteeContest(input: PrecinctContestInput): {
  readonly winners: readonly PrecinctWinnerOutcome[];
  readonly noWinner: PrecinctNoWinnerOutcome | null;
} {
  const threshold = PRECINCT_WRITE_IN_THRESHOLDS[input.state];
  const seatLabel = input.seatLabel ?? null;

  const eligible: { readonly entry: PrecinctBallotEntry; readonly writeIn: boolean }[] = [];
  let sawBelowThresholdWriteIn = false;

  for (const entry of input.entries) {
    const trimmed = entry.name.trim();
    const aggregateWriteIn = WRITE_IN_NAME_RE.test(trimmed);
    const writeIn = isWriteInEntry(entry);
    if (aggregateWriteIn) {
      if (entry.votes > 0 && entry.votes < threshold) sawBelowThresholdWriteIn = true;
      continue;
    }
    if (writeIn) {
      if (entry.votes >= threshold) {
        eligible.push({ entry, writeIn: true });
      } else if (entry.votes > 0) {
        sawBelowThresholdWriteIn = true;
      }
      continue;
    }
    if (entry.votes > 0 || entry.winner === true) {
      eligible.push({ entry, writeIn: false });
    }
  }

  eligible.sort((a, b) => b.entry.votes - a.entry.votes || byteOrder(a.entry.name, b.entry.name));

  // Respect strict cutoff ties: if candidates tie across the final seat boundary, do not guess.
  let chosen = eligible.slice(0, input.seats);
  if (eligible.length > input.seats) {
    const cutoff = eligible[input.seats - 1];
    const next = eligible[input.seats];
    if (cutoff !== undefined && next !== undefined && cutoff.entry.votes === next.entry.votes) {
      chosen = chosen.filter((item) => item.entry.votes > cutoff.entry.votes);
    }
  }

  const winners: PrecinctWinnerOutcome[] = chosen.map(({ entry, writeIn }) => ({
    officeKey: input.officeKey,
    seatLabel,
    name: entry.name.trim(),
    votes: entry.votes,
    writeIn,
    voteDate: input.voteDate,
  }));

  const unfilledSeats = Math.max(0, input.seats - winners.length);
  if (unfilledSeats === 0) {
    return { winners, noWinner: null };
  }

  const reason: PrecinctNoWinnerReason =
    winners.length > 0
      ? 'unfilled_seats'
      : sawBelowThresholdWriteIn
        ? 'write_in_below_threshold'
        : 'no_candidates_ran';

  const quote = formatNoWinnerSeatLine(input.voteDate);
  const seatState = SeatStateRowSchema.parse({
    office_key: input.officeKey,
    seat_label: seatLabel,
    state: 'no_winner',
    effective_on: input.voteDate,
    vacant_as_of: null,
    vacant_until: null,
    vacant_seats_count: null,
    person_key: null,
    person_name: null,
    source: 'precinct-election-summary',
    basis: `precinct_committee_${reason}`,
    source_url: input.sourceUrl,
    quote,
    checked_at: input.checkedAt,
  });

  return {
    winners,
    noWinner: {
      officeKey: input.officeKey,
      seatLabel,
      voteDate: input.voteDate,
      text: NO_WINNER_SEAT_TEXT,
      quote,
      reason,
      unfilledSeats,
      seatState,
    },
  };
}

/**
 * Evaluates a complete batch of PA, WA, or OR precinct-committee contests from an official county
 * election summary (e.g., Jefferson County PA 76-seat summary) and summarizes winners alongside
 * `"No one won this seat"` outcomes (never marking any seat `"vacant"`).
 */
export function evaluatePrecinctCommitteeElectionSummary(
  contests: readonly PrecinctContestInput[],
): {
  readonly winners: readonly PrecinctWinnerOutcome[];
  readonly noWinnerOutcomes: readonly PrecinctNoWinnerOutcome[];
  readonly seatStates: readonly SeatStateRow[];
  readonly summary: {
    readonly totalContests: number;
    readonly totalSeats: number;
    readonly seatsWon: number;
    readonly writeInWinners: number;
    readonly seatsNoWinner: number;
    readonly noCandidatesRan: number;
    readonly writeInBelowThreshold: number;
  };
} {
  const winners: PrecinctWinnerOutcome[] = [];
  const noWinnerOutcomes: PrecinctNoWinnerOutcome[] = [];
  const seatStates: SeatStateRow[] = [];
  let totalSeats = 0;
  let seatsNoWinner = 0;
  let noCandidatesRan = 0;
  let writeInBelowThreshold = 0;

  for (const contest of contests) {
    totalSeats += contest.seats;
    const res = classifyPrecinctCommitteeContest(contest);
    winners.push(...res.winners);
    if (res.noWinner !== null) {
      noWinnerOutcomes.push(res.noWinner);
      seatStates.push(res.noWinner.seatState);
      seatsNoWinner += res.noWinner.unfilledSeats;
      if (res.noWinner.reason === 'no_candidates_ran') noCandidatesRan += 1;
      if (res.noWinner.reason === 'write_in_below_threshold') writeInBelowThreshold += 1;
    }
  }

  seatStates.sort(
    (a, b) =>
      byteOrder(a.office_key, b.office_key) ||
      byteOrder(a.seat_label ?? '', b.seat_label ?? '') ||
      byteOrder(a.effective_on ?? '', b.effective_on ?? ''),
  );

  return {
    winners,
    noWinnerOutcomes,
    seatStates,
    summary: {
      totalContests: contests.length,
      totalSeats,
      seatsWon: winners.length,
      writeInWinners: winners.filter((w) => w.writeIn).length,
      seatsNoWinner,
      noCandidatesRan,
      writeInBelowThreshold,
    },
  };
}

/**
 * Stage 10 derivation pass for PA, WA, and OR `party-precinct-committee` offices:
 * For each office with no sitting holder (sourced or derived) whose newest certified election
 * result shows zero candidates ran or no write-in crossed the statutory threshold, emits a
 * `no_winner` seat state row with the official vote date and `"No one won this seat"`.
 * Never marks any seat `"vacant"` and never overrides a seat that already has a sitting holder.
 */
export function derivePrecinctCommitteeNoWinnerSeats(input: {
  readonly state: string;
  readonly today: string;
  readonly offices: readonly BOffice[];
  readonly results: readonly BResult[];
  readonly currentHolders: readonly BOfficeholder[];
  readonly resultsCheckedAt: string;
}): { readonly seatStates: readonly SeatStateRow[]; readonly count: number } {
  const st = input.state.toUpperCase();
  if (!PRECINCT_NO_WINNER_STATES.has(st)) {
    return { seatStates: [], count: 0 };
  }
  const stateCode = st as PrecinctNoWinnerState;
  const threshold = PRECINCT_WRITE_IN_THRESHOLDS[stateCode];

  const officesWithCurrentHolder = new Set<string>();
  for (const holder of input.currentHolders) {
    if (isCurrentHolder(holder, input.today)) {
      officesWithCurrentHolder.add(holder.office_key);
    }
  }

  const resultsByOffice = new Map<string, BResult[]>();
  for (const result of input.results) {
    if (!result.certified || result.election_date > input.today) continue;
    const list = resultsByOffice.get(result.office_key) ?? [];
    list.push(result);
    resultsByOffice.set(result.office_key, list);
  }

  const seatStates: SeatStateRow[] = [];
  for (const office of input.offices) {
    if (office.office_type_id !== 'party-precinct-committee') continue;
    if (officesWithCurrentHolder.has(office.slug)) continue;
    const officeResults = resultsByOffice.get(office.slug);
    if (officeResults === undefined || officeResults.length === 0) continue;

    const [newest] = [...officeResults].sort((a, b) =>
      b.election_date.localeCompare(a.election_date),
    );
    if (newest === undefined) continue;
    const candidates = newest.candidates ?? [];

    // If any certified winner exists, this seat had a winner.
    if (candidates.some((c) => c.winner)) continue;

    // Check whether any candidate appears to be a named write-in crossing the statutory threshold.
    const entries: PrecinctBallotEntry[] = candidates.map((c) => ({
      name: c.name,
      votes: c.votes,
      writeIn: WRITE_IN_NAME_RE.test(c.name.trim()) || /\bwrite[\s-]?in\b/iu.test(c.name),
      winner: c.winner,
    }));
    const hasQualifyingWinner = entries.some((e) =>
      isWriteInEntry(e)
        ? !WRITE_IN_NAME_RE.test(e.name.trim()) && e.votes >= threshold
        : e.votes > 0,
    );
    if (hasQualifyingWinner) continue;

    const classification = classifyPrecinctCommitteeContest({
      state: stateCode,
      officeKey: office.slug,
      seats: office.seats,
      voteDate: newest.election_date,
      sourceUrl: newest.source_url,
      checkedAt: newest.checked_at ?? input.resultsCheckedAt,
      entries,
    });
    if (classification.noWinner !== null) {
      seatStates.push({
        ...classification.noWinner.seatState,
        source: 's10-derive',
      });
    }
  }

  seatStates.sort(
    (a, b) =>
      byteOrder(a.office_key, b.office_key) ||
      byteOrder(a.effective_on ?? '', b.effective_on ?? ''),
  );
  return { seatStates, count: seatStates.length };
}
