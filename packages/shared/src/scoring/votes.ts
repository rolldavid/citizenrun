import { isGeneralVoterElectorate } from '../bundle/electorate.ts';
import type { TemplateElectorate, WireElectorate } from '../bundle/electorate.ts';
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
import {
  contestedLast,
  votesModelEstimate,
  votesModelFeatures,
  type VotesModelContext,
} from './votes-model.ts';

/** Turnout factors are percentages (L-votes-to-win). */
const PERCENT = 100;
/** The three percentages of an estimate: share, half and margin (L-votes-to-win). */
const ESTIMATE_DENOMINATOR = 1_000_000; // L-votes-to-win
/** A measured rate in basis points, half and margin as percentages (L-votes-to-win rule 6a). */
const MEASURED_DENOMINATOR = 100_000_000; // L-votes-to-win rule 6a
/** Basis points in one percent: the table share as a rate (L-votes-to-win rule 6a). */
const BASIS_POINTS_PER_PERCENT = 100; // L-votes-to-win rule 6a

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
  /** As it is on file, for the order of a day's contests alone. */
  contested: boolean | null;
  /** Whether there was an opponent, as the scores read it (scoredContested). */
  hadOpponent: boolean | null;
  certified: boolean;
  sourceUrl: string | null;
  checkedAt: string | null;
};

/** The newest measured turnout of a turnout class, within the last two elections of that class (L-votes-to-win, D-943). */
export type MeasuredTurnout = {
  turnoutClass: TurnoutClass;
  /** Votes cast over the base, in whole basis points. */
  rateBp: number;
  baseKind: 'registered' | 'adults';
  electionDate: string;
  sourceUrl: string | null;
  /** An ISO instant. */
  checkedAt: string | null;
};

/** The turnout rate an estimate used: measured (rule 6a) or the table share (rule 6). */
export type VotesTurnout = {
  rateBp: number;
  baseKind: 'registered' | 'adults';
  measured: boolean;
};

/** What votes to win is computed from. */
export type VotesInput = {
  target: ScoringElection | null;
  results: readonly ScoringResult[];
  electorateKind: WireElectorate | TemplateElectorate;
  electorateCount: number | null;
  population18: number | null;
  geometryQuality: 'exact' | 'parent_fallback' | 'county_approx';
  /** districts.registered_voters of the office's district; absent reads as null. */
  registeredVoters?: number | null | undefined;
  /** The measured turnout of the target's turnout class; absent reads as null. */
  measuredTurnout?: MeasuredTurnout | null | undefined;
  /** The active votes models with the office's type and state (L-votes-model); null uses the table. */
  votesModel: VotesModelContext | null;
};

/** Votes to win with its range, its basis and the result it used. */
export type VotesOutput = {
  votesToWin: number | null;
  votesLow: number | null;
  votesHigh: number | null;
  votesEstimated: boolean | null;
  source: 'results' | 'estimate' | null;
  lastResult: ScoringResult | null;
  /** The rate an estimate used; null with results, with the votes models (rule 8) or when votes to win is not known. */
  turnout: VotesTurnout | null;
};

const NOT_KNOWN: VotesOutput = {
  votesToWin: null,
  votesLow: null,
  votesHigh: null,
  votesEstimated: null,
  source: null,
  lastResult: null,
  turnout: null,
};

function estimate(votes: number, turnout: VotesTurnout): VotesOutput {
  return {
    votesToWin: votes,
    votesLow: ceilDiv(votes * VOTES_LOW_FRACTION[0], VOTES_LOW_FRACTION[1]),
    votesHigh: ceilDiv(votes * VOTES_HIGH_FRACTION[0], VOTES_HIGH_FRACTION[1]),
    votesEstimated: true,
    source: 'estimate',
    lastResult: null,
    turnout,
  };
}

/** The base of a measured rate (rule 6a): the district's registered voters for a registered rate, rule 5's base for an adult rate; null when rule 6a does not apply. */
function measuredBase(input: VotesInput, adultBase: number | null): number | null {
  const measured = input.measuredTurnout ?? null;
  if (measured === null) {
    return null;
  }
  if (measured.baseKind === 'adults') {
    return adultBase;
  }
  // A registered-voter count is the electorate of a public office only; a co-op's, limited
  // district's, or party's electorate keeps rule 5.
  if (!isGeneralVoterElectorate(input.electorateKind) || input.electorateCount !== null) {
    return null;
  }
  return input.registeredVoters ?? null;
}

function compareResults(a: ScoringResult, b: ScoringResult): number {
  if (a.electionDate !== b.electionDate) {
    return a.electionDate > b.electionDate ? -1 : 1;
  }
  if (a.certified !== b.certified) {
    return a.certified ? -1 : 1;
  }
  // Two seats of one day, each with a contest of its own: the closest speaks for the day.
  if ((a.contested === false) !== (b.contested === false)) {
    return a.contested === false ? 1 : -1;
  }
  if (a.marginVotes !== b.marginVotes) {
    return (a.marginVotes ?? Infinity) < (b.marginVotes ?? Infinity) ? -1 : 1;
  }
  if (a.id !== b.id) {
    return a.id < b.id ? -1 : 1;
  }
  return 0;
}

/** The results of the target's stage, newest first, certified first on a date, then the closest contest of its seats, then by id; a new array, empty when none match. */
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

/** Votes needed to win, in whole votes from integer arithmetic: from the last result, else from a measured turnout of the target's class (rule 6a), else from the table share; every output null when there is no target or neither a result nor a base above 0 is known. */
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
      turnout: null,
    };
  }
  let base: number | null = null;
  if (input.electorateCount !== null) {
    base = input.electorateCount;
  } else if (isGeneralVoterElectorate(input.electorateKind) && input.geometryQuality === 'exact') {
    base = input.population18;
  }
  const measured = input.measuredTurnout ?? null;
  if (measured !== null && measured.turnoutClass === target.turnoutClass) {
    const measuredOn = measuredBase(input, base);
    if (measuredOn !== null && measuredOn > 0) {
      return estimate(
        ceilDiv(
          measuredOn * measured.rateBp * VOTES_ESTIMATE_HALF_PCT * VOTES_MARGIN_PCT,
          MEASURED_DENOMINATOR,
        ),
        { rateBp: measured.rateBp, baseKind: measured.baseKind, measured: true },
      );
    }
  }
  // A base of 0 gives no estimate: nobody to win votes from is not a count of votes to win.
  if (base === null || base <= 0) {
    return NOT_KNOWN;
  }
  // Rule 8: the active votes models replace the table share (L-votes-model, D-289).
  if (input.votesModel !== null) {
    const features = votesModelFeatures({
      officeTypeId: input.votesModel.officeTypeId,
      state: input.votesModel.state,
      // The target's class, so a dominant party's primary uses the primary's (rule 7).
      turnoutClass: target.turnoutClass,
      base,
      // Every result of the office, of every kind, as the trainer reads its export lines.
      contestedLast: contestedLast(input.results, target.electionDate),
    });
    const e = votesModelEstimate(input.votesModel.models, base, features);
    return {
      votesToWin: e.votesToWin,
      votesLow: e.votesLow,
      votesHigh: e.votesHigh,
      votesEstimated: true,
      source: 'estimate',
      lastResult: null,
      turnout: null,
    };
  }
  return estimate(
    ceilDiv(
      base * next.sharePct * VOTES_ESTIMATE_HALF_PCT * VOTES_MARGIN_PCT,
      ESTIMATE_DENOMINATOR,
    ),
    { rateBp: next.sharePct * BASIS_POINTS_PER_PERCENT, baseKind: 'adults', measured: false },
  );
}
