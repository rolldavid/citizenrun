import { localDateTimeIn } from '../time/days-until.ts';
import { filingWindowState } from '../time/filing-window.ts';
import { decidedIn, dominantParty } from './decided-in.ts';
import {
  cashAdvantageOf,
  ease,
  easeConfidence,
  type CashBenchmark,
  type EaseProofs,
} from './ease.ts';
import { EASE_INPUT_KEYS, type EaseInputRow } from './ease-inputs.ts';
import type { EaseWeights } from './ease-weights.ts';
import { effort, type Effort } from './effort.ts';
import { isElectoralOfficeType } from './electoral.ts';
import { entrenched } from './entrenched.ts';
import { pivot, scale, termFactor } from './factors.ts';
import { holdersUpNext, type ScoringHolder } from './holders.ts';
import { rankBase } from './opportunity.ts';
import { overallBase } from './overall.ts';
import { effectiveHourlyCents, termPayCents } from './pay.ts';
import { payFactor, paySort } from './pay-rank.ts';
import {
  CONFIDENCE_FACTOR,
  relevanceBasis,
  type RelevanceBasis,
  type RelevancePower,
} from './relevance-confidence.ts';
import { targetElection, type ScoringElection } from './target-election.ts';
import { stageResults, votesToWin, type MeasuredTurnout, type ScoringResult } from './votes.ts';
import type { CompiledVotesModels } from './votes-model.ts';

/** Everything one office is scored from. */
export type OfficeScoringInput = {
  officeTypeId: string;
  partisan: boolean | null;
  placeholder: boolean;
  seats: number;
  /** offices.seats_known: false when `seats` states nothing (D-1111). */
  seatsKnown: boolean;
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
  /** districts.registered_voters of the office's district (D-943); absent reads as null. */
  registeredVoters?: number | null | undefined;
  /** The measured turnout of the target's class (L-votes-to-win rule 6a); absent reads as null. */
  measuredTurnout?: MeasuredTurnout | null | undefined;
  /** offices.pay_annual_cents; absent reads as null. */
  payAnnualCents?: number | null | undefined;
  /** offices.pay_kind; absent reads as null. */
  payKind?: string | null | undefined;
  /** offices.pay_max_annual_cents, the statutory "up to" yearly maximum; absent reads as null. */
  payMaxAnnualCents?: number | null | undefined;
  /** offices.hours_per_week; absent reads as null. */
  hoursPerWeek?: number | null | undefined;
  /** The office's powers with their quotes and issues (L-relevance-confidence); absent reads as none. */
  powers?: readonly RelevancePower[] | undefined;
  /** offices.record_activity, the body-level roll-call count; absent reads as null. */
  recordActivity?: number | null | undefined;
  /** The office group's benchmarks and whether money is shown for its scope, for cash_advantage (D-949); absent reads as null (not known). */
  cashBenchmark?: CashBenchmark | null | undefined;
  /** offices.state, an input of L-votes-model. */
  state: string;
  /** J-score.offices' active votes models (L-votes-model); null uses the table. */
  votesModels: CompiledVotesModels | null;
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
  /** True when the office's only coming elections are retention elections (L-target-election rule 1a). */
  retentionOnly: boolean;
  /** The pay the pay sort and the combined rank use (L-pay-rank). */
  paySortCents: number | null;
  paySortBasis: 'annual' | 'up_to' | null;
  /** L-pay-derived of pay_annual_cents, never of an "up to" figure. */
  termPayCents: number | null;
  effectiveHourlyCents: number | null;
  payFactor: number;
  relevanceBasis: RelevanceBasis;
  confidenceFactor: number;
  /** rank_base × pay factor × confidence factor; null when rank_base is null (L-overall). */
  overallBase: number | null;
};

/** Pay, relevance and the combined rank's office part (L-score-office step 8), for every office. */
type RankPart = Pick<
  OfficeScores,
  | 'paySortCents'
  | 'paySortBasis'
  | 'termPayCents'
  | 'effectiveHourlyCents'
  | 'payFactor'
  | 'relevanceBasis'
  | 'confidenceFactor'
>;

function rankPart(input: OfficeScoringInput): RankPart {
  const payAnnualCents = input.payAnnualCents ?? null;
  const pay = paySort(payAnnualCents, input.payKind ?? null, input.payMaxAnnualCents ?? null);
  const basis = relevanceBasis(input.powers ?? [], input.recordActivity ?? null);
  return {
    paySortCents: pay.cents,
    paySortBasis: pay.basis,
    termPayCents: termPayCents(payAnnualCents, input.termYears),
    effectiveHourlyCents: effectiveHourlyCents(payAnnualCents, input.hoursPerWeek ?? null),
    payFactor: payFactor(pay),
    relevanceBasis: basis,
    confidenceFactor: CONFIDENCE_FACTOR[basis],
  };
}

/** The closing day an office is listed, sorted and announced by: none while its sources differ. */
function sureDeadline(next: ScoringElection | null): string | null {
  return next === null || next.closingDisputed === true ? null : next.filingDeadline;
}

/** The stored rows of an office whose only coming elections are retention elections: every row not known, votes to win noting why (L-target-election rule 1a). */
function retentionOnlyRows(): EaseInputRow[] {
  return EASE_INPUT_KEYS.map((key) => {
    const row: EaseInputRow = {
      key,
      value: null,
      known: false,
      source_url: null,
      checked_at: null,
      contribution: 0,
    };
    if (key === 'votes_to_win') {
      row.note = 'retention_only';
    }
    return row;
  });
}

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
  const { nextFileable, retentionOnly } = targetElection(
    input.elections,
    'general',
    null,
    input.zone,
    now,
  );
  return {
    ...rankPart(input),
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
    nextFilingDeadline: sureDeadline(nextFileable),
    scoredElectionId: null,
    retentionOnly,
    overallBase: null,
  };
}

/** Every stored score of one office at `now`; with no election to score, Ease, its inputs (all rows not known for a retention-only office), confidence, entrenched, effort, rank_base, overall_base and votes are null. Pay and relevance confidence are computed for every office. A placeholder is scored like any office. */
export function scoreOffice(
  input: OfficeScoringInput,
  weights: EaseWeights,
  now: Date,
): OfficeScores {
  const s = scale(input.districtPopulation, input.jurisdictionPopulation);
  const knownSeats = input.seatsKnown ? input.seats : null;
  const p = pivot(input.officeTypeId, input.bodySize, input.seatsUpNext, knownSeats);
  const t = termFactor(input.termYears);
  if (isElectoralOfficeType(input.officeTypeId)) {
    return scoreElectoralOffice(input, s, p, t, now);
  }
  const primaryElects = input.primaryElects ?? false;
  const decided = decidedIn(input.partisan, input.leanPoints, primaryElects);
  const party = dominantParty(input.partisan, input.leanPoints, primaryElects);
  const { nextFileable, target, filingClosed, retentionOnly } = targetElection(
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
    registeredVoters: input.registeredVoters ?? null,
    measuredTurnout: input.measuredTurnout ?? null,
    votesModel:
      input.votesModels === null
        ? null
        : { models: input.votesModels, officeTypeId: input.officeTypeId, state: input.state },
  });
  const scores: OfficeScores = {
    ...rankPart(input),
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
    nextFilingDeadline: sureDeadline(nextFileable),
    scoredElectionId: target?.id ?? null,
    retentionOnly,
    overallBase: null,
  };
  // An office with no election to score shows "not known yet" (L-score-office).
  if (target === null) {
    if (retentionOnly) {
      scores.easeInputs = retentionOnlyRows();
    }
    return scores;
  }
  const holders = holdersUpNext(input.holders, input.seats, input.bodySize, input.seatsKnown);
  const measured = input.measuredTurnout ?? null;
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
      cashAdvantage: cashAdvantageOf(holders, input.cashBenchmark ?? null),
      turnoutProof:
        votes.turnout?.measured === true && measured !== null
          ? { sourceUrl: measured.sourceUrl, checkedAt: measured.checkedAt }
          : null,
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
  scores.overallBase = overallBase(scores.rankBase, scores.payFactor, scores.confidenceFactor);
  return scores;
}
