export { boardControl } from './board-control.ts';
export type { BoardControl } from './board-control.ts';
export { decidedIn, dominantParty, PRIMARY_DECIDES_MIN_POINTS } from './decided-in.ts';
export { BALLOT_COST_HALF, cashAdvantageOf, ease, EASE_MAX, easeConfidence } from './ease.ts';
export type {
  BenchmarkRow,
  CashAdvantage,
  CashBenchmark,
  EaseInputs,
  EaseProofs,
  EaseResult,
} from './ease.ts';
export { EASE_INPUT_KEYS, EaseInputRowSchema, EaseInputsSchema } from './ease-inputs.ts';
export type {
  EaseInputKey,
  EaseInputRow,
  EaseNote,
  HolderFactProof,
  HolderUpNextProofs,
} from './ease-inputs.ts';
export {
  clampedWeightKeys,
  EASE_CALIBRATION_MODEL,
  EASE_WEIGHT_KEYS,
  EASE_WEIGHT_SIGNS,
  EaseCalibrationError,
  easeFeatureValues,
  easeWeightsFromModel,
  recomputeEase,
} from './ease-calibration.ts';
export type { EaseCalibrationErrorReason, EaseWeightKey } from './ease-calibration.ts';
export { EASE_WEIGHTS, EASE_WEIGHTS_VERSION_PATTERN, EaseWeightsSchema } from './ease-weights.ts';
export type { EaseWeights } from './ease-weights.ts';
export { effort, EffortSchema } from './effort.ts';
export { ELECTORAL_OFFICE_TYPES, electoralVotesToWin, isElectoralOfficeType } from './electoral.ts';
export type { Effort, EffortAssumption, EffortAssumptionKey } from './effort.ts';
export {
  EFFORT_CENTS_PER_VOTE,
  EFFORT_CONVERSATIONS_PER_HOUR,
  EFFORT_CONVERSATIONS_PER_VOTE,
  EFFORT_FLOOR_CENTS,
  EFFORT_PAPERWORK_HOURS,
} from './effort-constants.ts';
export { entrenched } from './entrenched.ts';
export { ENGAGEMENT_LOG_DIVISOR, ENGAGEMENT_WEIGHTS, engagementTerm } from './engagement.ts';
export type { RankedCounts } from './engagement.ts';
export {
  ONE_SEAT_OFFICE_TYPES,
  pivot,
  scale,
  SINGLE_PERSON_OFFICE_TYPES,
  termFactor,
} from './factors.ts';
export { headlineIssue, headlinePower } from './headline-issue.ts';
export type { IssueRef } from './headline-issue.ts';
export { holdersUpNext } from './holders.ts';
export type { HolderUpNext, ScoringHolder } from './holders.ts';
export { impact, impactForIssue } from './impact.ts';
// UserIssue reaches the package root from the schemas, whose type is the same shape.
export {
  IMPACT_HIGH_ABOVE,
  IMPACT_LOW_BELOW,
  IMPACT_MAX,
  IMPACT_WEIGHT_LOGGED_OUT,
  IMPACT_WEIGHT_OTHER,
  IMPACT_WEIGHT_STARRED,
  PIVOT_MAJORITY,
  PIVOT_OTHER,
  PIVOT_SINGLE,
  PIVOT_THIRD_OR_UNKNOWN,
  SCALE_BASE_POPULATION,
  SCALE_LOG_SPAN,
  SCALE_MIN,
  SCALE_UNKNOWN,
  TERM_BASE_YEARS,
  TERM_MAX,
  TERM_MIN,
  TERM_UNKNOWN,
} from './impact-constants.ts';
export { impactLevel } from './impact-level.ts';
export type { ImpactLevel } from './impact-level.ts';
export { combineLean } from './lean.ts';
export type { CountySwing } from './lean.ts';
export { opportunity, rankBase } from './opportunity.ts';
export { overall, overallBase } from './overall.ts';
export { effectiveHourlyCents, termPayCents } from './pay.ts';
export {
  PAY_FACTOR_MIN,
  PAY_FACTOR_UNKNOWN,
  PAY_REF_DOLLARS,
  payFactor,
  paySort,
} from './pay-rank.ts';
export type { PaySort } from './pay-rank.ts';
export {
  CONFIDENCE_FACTOR,
  RECORD_ACTIVITY_DAYS,
  RECORD_ACTIVITY_MIN,
  relevanceBasis,
} from './relevance-confidence.ts';
export type { RelevanceBasis, RelevancePower } from './relevance-confidence.ts';
export { scoreOffice } from './score-office.ts';
export type { OfficeScores, OfficeScoringInput } from './score-office.ts';
export { targetElection } from './target-election.ts';
export type { ScoringElection, TargetElection } from './target-election.ts';
export {
  TURNOUT_TABLE,
  turnoutRow,
  VOTES_ESTIMATE_HALF_PCT,
  VOTES_HIGH_FRACTION,
  VOTES_LOW_FRACTION,
  VOTES_MARGIN_PCT,
} from './turnout.ts';
export type { ElectionKind, TurnoutClass } from './turnout-class.ts';
export { stageResults, votesToWin } from './votes.ts';
export { compileVotesModels } from './votes-model-compile.ts';
export {
  contestedLast,
  VOTES_MODEL_ALPHAS,
  VOTES_MODEL_CODES,
  VOTES_MODEL_FEATURES,
  VOTES_MODEL_NAMES,
  VotesModelError,
  votesModelEstimate,
  votesModelFeatures,
} from './votes-model.ts';
export type {
  CompiledVotesModels,
  VotesModelContext,
  VotesModelErrorReason,
  VotesModelEstimate,
  VotesModelFeature,
  VotesModelFeatureInput,
  VotesModelSlot,
} from './votes-model.ts';
export type {
  MeasuredTurnout,
  ScoringResult,
  VotesInput,
  VotesOutput,
  VotesTurnout,
} from './votes.ts';
