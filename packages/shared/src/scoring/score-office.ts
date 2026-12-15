import { localDateTimeIn } from '../time/days-until.ts';
import { filingWindowState } from '../time/filing-window.ts';
import { decidedIn, dominantParty } from './decided-in.ts';
import { ease, easeConfidence, type EaseProofs } from './ease.ts';
import type { EaseInputRow } from './ease-inputs.ts';
import type { EaseWeights } from './ease-weights.ts';
import { effort, type Effort } from './effort.ts';
import { isElectoralOfficeType } from './electoral.ts';
import { entrenched } from './entrenched.ts';
import { pivot, scale, termFactor } from './factors.ts';
import { holdersUpNext, type ScoringHolder } from './holders.ts';
import { rankBase } from './opportunity.ts';
import { targetElection, type ScoringElection } from './target-election.ts';
import { stageResults, votesToWin, type ScoringResult } from './votes.ts';

/** Everything one office is scored from. */
export type OfficeScoringInput = {
  officeTypeId: string;
  partisan: boolean | null;
  placeholder: boolean;
  seats: number;
  bodySize: number | null;
  seatsUpNext: number | null;
  termYears: number | null;
  /** offices.vacant_seats_up_next */
  vacantSeatsUpNext: number | null;
  districtPopulation: number | null;
  jurisdictionPopulation: number | null;
  population18: number | null;
  geometryQuality: 'exact' | 'parent_fallback' | 'county_approx';
  electorateKind: 'public' | 'members' | 'party';
  electorateCount: number | null;
  leanPoints: number | null;
  leanBasis: 'precinct' | 'county' | 'precinct_2020_county_swing' | null;
  signaturesRequired: number | null;
  filingFeeCents: number | null;
  /** From the run-plan template; null until one exists (L-effort). */
  notarizationCents: number | null;
  requiredAdsCents: number | null;
  elections: readonly ScoringElection[];
  /** True when the office's next electing contest set holds a primary that elects outright (D-1016 A3); absent means false. */
  primaryElects?: boolean;
  results: readonly ScoringResult[];
  holders: readonly ScoringHolder[];
  zone: string | null;
  proofs: EaseProofs;
};

/** Every stored score of one office: the columns J-score.offices writes. */
export type OfficeScores = {
  scale: number;
  pivot: number;
  termFactor: number;
  ease: number | null;
  easeInputs: EaseInputRow[] | null;
  easeConfidence: 'high' | 'medium' | 'low' | null;
  entrenched: boolean | null;
  /** Null for an office the electoral college fills (L-score-office). */
  decidedIn: 'primary' | 'general' | null;
  votesToWin: number | null;
  votesLow: number | null;
  votesHigh: number | null;
  votesEstimated: boolean | null;
  effort: Effort | null;
  rankBase: number | null;
  nextElectionId: string | null;
  nextFilingDeadline: string | null;
  scoredElectionId: string | null;
};

/**
 * The President and the Vice President: Impact's factors only. Their votes to win is the electoral
 * figure, never a popular count, so the popular votes model, Ease and everything built on them are
 * null; the next election follows L-target-election, where no track means no deadline (D-943).
 */
function scoreElectoralOffice(
  input: OfficeScoringInput,
  s: number,
  p: number,
  t: number,
  now: Date,
): OfficeScores {
  const { nextFileable } = targetElection(input.elections, 'general', null, input.zone, now);
  return {
    scale: s,
    pivot: p,
    termFactor: t,
    ease: null,
    easeInputs: null,
    easeConfidence: null,
    entrenched: null,
    decidedIn: null,
    votesToWin: null,
    votesLow: null,
    votesHigh: null,
    votesEstimated: null,
    effort: null,
    rankBase: null,
    nextElectionId: nextFileable?.id ?? null,
    nextFilingDeadline: nextFileable?.filingDeadline ?? null,
    scoredElectionId: null,
  };
}

/** Every stored score of one office at `now`; with no election to score, Ease, its inputs, confidence, entrenched, effort, rank_base and votes are null. A placeholder is scored like any office. */
export function scoreOffice(
  input: OfficeScoringInput,
  weights: EaseWeights,
  now: Date,
): OfficeScores {
  const s = scale(input.districtPopulation, input.jurisdictionPopulation);
  const p = pivot(input.officeTypeId, input.bodySize, input.seatsUpNext);
  const t = termFactor(input.termYears);
  if (isElectoralOfficeType(input.officeTypeId)) {
    return scoreElectoralOffice(input, s, p, t, now);
  }
  const primaryElects = input.primaryElects ?? false;
  const decided = decidedIn(input.partisan, input.leanPoints, primaryElects);
  const party = dominantParty(input.partisan, input.leanPoints, primaryElects);
  const { nextFileable, target, filingClosed } = targetElection(
    input.elections,
    decided,
    party,
    input.zone,
    now,
  );
  const votes = votesToWin({
    target,
    results: input.results,
    electorateKind: input.electorateKind,
    electorateCount: input.electorateCount,
    population18: input.population18,
    geometryQuality: input.geometryQuality,
  });
  const scores: OfficeScores = {
    scale: s,
    pivot: p,
    termFactor: t,
    ease: null,
    easeInputs: null,
    easeConfidence: null,
    entrenched: null,
    decidedIn: decided,
    votesToWin: votes.votesToWin,
    votesLow: votes.votesLow,
    votesHigh: votes.votesHigh,
    votesEstimated: votes.votesEstimated,
    effort: null,
    rankBase: null,
    nextElectionId: nextFileable?.id ?? null,
    nextFilingDeadline: nextFileable?.filingDeadline ?? null,
    scoredElectionId: target?.id ?? null,
  };
  // An office with no election to score shows "not known yet" (L-score-office).
  if (target === null) {
    return scores;
  }
  const holders = holdersUpNext(input.holders, input.seats, input.bodySize);
  let window = filingWindowState(
    {
      opensOn: target.filingOpens,
      closesOn: target.filingDeadline,
      closesTime: target.filingDeadlineTime,
      zone: input.zone,
    },
    now,
  );
  if (filingClosed && window.state !== 'closed') {
    window = { state: 'closed', closedDaysAgo: 0 };
  }
  const result = ease(
    {
      votes,
      stageResults: stageResults(input.results, target),
      holdersUpNext: holders,
      vacantSeatsUpNext: input.vacantSeatsUpNext,
      signaturesRequired: input.signaturesRequired,
      filingFeeCents: input.filingFeeCents,
      window,
      proofs: input.proofs,
      lean: { points: input.leanPoints, basis: input.leanBasis },
    },
    weights,
  );
  // ease() does not see decidedIn, so the primary note is set here (L-ease-inputs).
  const leanRow = result.inputs.find((row) => row.key === 'lean');
  if (decided === 'primary' && leanRow !== undefined && leanRow.note === undefined) {
    leanRow.note = 'primary_decides';
  }
  const uncontested = result.inputs.find((row) => row.key === 'uncontested');
  scores.ease = result.ease;
  scores.easeInputs = result.inputs;
  scores.easeConfidence = easeConfidence(votes.source, result.inputs);
  scores.entrenched = entrenched(
    uncontested?.known === true ? uncontested.value : null,
    holders,
    localDateTimeIn(input.zone, now).date,
  );
  scores.effort = effort(
    votes.votesToWin,
    input.filingFeeCents,
    input.notarizationCents,
    input.requiredAdsCents,
  );
  scores.rankBase = rankBase(s, p, t, result.ease);
  return scores;
}
