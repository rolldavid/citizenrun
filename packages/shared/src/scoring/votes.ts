import { ceilDiv } from '../num/rounding.ts';
import type { ScoringElection } from './target-election.ts';
import type { ElectionKind, TurnoutClass } from './turnout-class.ts';
import {
  VOTES_ESTIMATE_HALF_PCT,
  VOTES_HIGH_FRACTION,
  VOTES_LOW_FRACTION,
  VOTES_MARGIN_PCT,
  turnoutRow,
} from './turnout.ts';

/** Turnout factors are percentages (L-votes-to-win). */
const PERCENT = 100;
/** The three percentages of an estimate: share, half and margin (L-votes-to-win). */
const ESTIMATE_DENOMINATOR = 1_000_000; // L-votes-to-win

/** One past result of an office (results). */
export type ScoringResult = {
  id: string;
  electionDate: string;
  kind: ElectionKind;
  party: string | null;
  turnoutClass: TurnoutClass;
  totalVotes: number | null;
  winnerVotes: number | null;
  marginVotes: number | null;
  contested: boolean | null;
  certified: boolean;
  sourceUrl: string | null;
  checkedAt: string | null;
};

/** What votes to win is computed from. */
export type VotesInput = {
  target: ScoringElection | null;
  results: readonly ScoringResult[];
  electorateKind: 'public' | 'members' | 'party';
  electorateCount: number | null;
  population18: number | null;
  geometryQuality: 'exact' | 'parent_fallback' | 'county_approx';
};

/** Votes to win with its range, its basis and the result it used. */
export type VotesOutput = {
  votesToWin: number | null;
  votesLow: number | null;
  votesHigh: number | null;
  votesEstimated: boolean | null;
  source: 'results' | 'estimate' | null;
  lastResult: ScoringResult | null;
};

const NOT_KNOWN: VotesOutput = {
  votesToWin: null,
  votesLow: null,
  votesHigh: null,
  votesEstimated: null,
  source: null,
  lastResult: null,
};

function compareResults(a: ScoringResult, b: ScoringResult): number {
  if (a.electionDate !== b.electionDate) {
    return a.electionDate > b.electionDate ? -1 : 1;
  }
  if (a.certified !== b.certified) {
    return a.certified ? -1 : 1;
  }
  if (a.id !== b.id) {
    return a.id < b.id ? -1 : 1;
  }
  return 0;
}

/** The results of the target's stage, newest first, certified first on a date, then by id; a new array, empty when none match. */
export function stageResults(
  results: readonly ScoringResult[],
  target: ScoringElection,
): ScoringResult[] {
  const stage =
    target.kind === 'primary'
      ? results.filter((r) => r.kind === 'primary' && r.party === target.party)
      : results.filter((r) => r.kind === 'general');
  return stage.sort(compareResults);
}

/** Votes needed to win, in whole votes from integer arithmetic; every output null when there is no target or neither a result nor an electorate base above 0 is known. */
export function votesToWin(input: VotesInput): VotesOutput {
  const { target } = input;
  if (target === null) {
    return NOT_KNOWN;
  }
  const next = turnoutRow(target.turnoutClass);
  const lastResult =
    stageResults(input.results, target).find((r) => r.winnerVotes !== null && r.winnerVotes > 0) ??
    null;
  if (lastResult !== null && lastResult.winnerVotes !== null) {
    const last = turnoutRow(lastResult.turnoutClass);
    return {
      votesToWin: ceilDiv(
        lastResult.winnerVotes * next.factorPct * VOTES_MARGIN_PCT,
        last.factorPct * PERCENT,
      ),
      votesLow: null,
      votesHigh: null,
      votesEstimated: false,
      source: 'results',
      lastResult,
    };
  }
  let base: number | null = null;
  if (input.electorateCount !== null) {
    base = input.electorateCount;
  } else if (input.electorateKind === 'public' && input.geometryQuality === 'exact') {
    base = input.population18;
  }
  // A base of 0 gives no estimate: nobody to win votes from is not a count of votes to win.
  if (base === null || base <= 0) {
    return NOT_KNOWN;
  }
  const votes = ceilDiv(
    base * next.sharePct * VOTES_ESTIMATE_HALF_PCT * VOTES_MARGIN_PCT,
    ESTIMATE_DENOMINATOR,
  );
  return {
    votesToWin: votes,
    votesLow: ceilDiv(votes * VOTES_LOW_FRACTION[0], VOTES_LOW_FRACTION[1]),
    votesHigh: ceilDiv(votes * VOTES_HIGH_FRACTION[0], VOTES_HIGH_FRACTION[1]),
    votesEstimated: true,
    source: 'estimate',
    lastResult: null,
  };
}
