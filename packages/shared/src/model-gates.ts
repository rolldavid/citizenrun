import { STATE_CODES } from './constants/geo.ts';
import { matcherFloorMet } from './names/matcher-floor.ts';
import type { MatcherFloor } from './names/matcher-floor.ts';

/** The gate report keys of E-ADM-58, in metric order 33 to 37. */
export const MODEL_GATE_KEYS = [
  'gate_feed_ranker_data',
  'gate_feed_ranker_arms',
  'gate_votes_model',
  'gate_ease_cycle',
  'gate_filing_matcher',
] as const;
export type ModelGateKey = (typeof MODEL_GATE_KEYS)[number];

/** Logged impressions with features the feed ranker needs. */
export const FEED_GATE_IMPRESSIONS = 200_000; // TEST-ml-gates, ML-train-feed
/** Distinct users of those rows in the last 7 days. */
export const FEED_GATE_WEEKLY_USERS = 1_000; // TEST-ml-gates, ML-train-feed
/** J-ml.export's window, in days. */
export const FEED_GATE_WINDOW_DAYS = 180; // TEST-ml-gates, J-ml.export
/** An impression counts within this many days of its snapshot. */
export const FEED_GATE_LABEL_DAYS = 7; // TEST-ml-gates, J-ml.export
/** The comparison window, and the days all three feed models must be active. */
export const FEED_ARMS_DAYS = 14; // TEST-ml-gates, D-625
/** The three feed models whose activation the arms gate counts from. */
export const FEED_GATE_MODELS = ['feed_engage', 'feed_deep', 'feed_hide'] as const; // L-feed-arm
/** The votes-to-win model whose stored gate decides the votes gate. */
export const VOTES_GATE_MODEL = 'votes_share'; // TEST-ml-gates, L-votes-model
/** The range models that must exist with the same version. */
export const VOTES_GATE_RANGE_MODELS = ['votes_share_q10', 'votes_share_q90'] as const; // L-votes-model
/** The first general election day a full Ease cycle can end on. */
export const EASE_CYCLE_FIRST_GENERAL = '2028-11-07'; // TEST-ml-gates, D-636
/** The territories outside the Ease cycle's jurisdictions. */
export const EASE_CYCLE_TERRITORIES = ['AS', 'GU', 'MP', 'PR', 'VI'] as const; // D-636

const territories: readonly string[] = EASE_CYCLE_TERRITORIES;

/** The 50 states and DC: STATE_CODES without the five territories, in STATE_CODES order. */
export const EASE_CYCLE_STATE_CODES: readonly string[] = STATE_CODES.filter(
  (code) => !territories.includes(code),
);
/** Jurisdictions with certified general results a full cycle needs. */
export const EASE_CYCLE_JURISDICTIONS = 51; // TEST-ml-gates, D-636
/** Decided elections the Ease calibration needs. */
export const EASE_GATE_MIN_ROWS = 20; // MIN_ROWS['ease'] of ML-train-params
/** Admin filing decisions the matcher needs. */
export const MATCHER_GATE_DECISIONS = 500; // TEST-ml-gates, ML-train-matcher

/** One feed arm's counts over the comparison window. */
export type ArmCounts = { sessions: number; impressions: number; deep: number; hides: number };

/** The feed ranker's data gate, ML-train-feed's `data_gate`. */
export function feedDataGatePasses(impressions: number, weeklyUsers: number): boolean {
  return impressions >= FEED_GATE_IMPRESSIONS && weeklyUsers >= FEED_GATE_WEEKLY_USERS;
}

/**
 * The feed arms gate (D-625): all three models active for FEED_ARMS_DAYS, both arms with
 * sessions, more deep actions per session on the model arm and no more hides per session.
 * Ratios are compared by integer cross-multiplication, so equal ratios compare exactly.
 */
export function feedArmsGatePasses(input: {
  daysActive: number;
  rules: ArmCounts;
  model: ArmCounts;
}): boolean {
  const { daysActive, rules, model } = input;
  if (!(daysActive >= FEED_ARMS_DAYS)) return false;
  if (!(rules.sessions > 0) || !(model.sessions > 0)) return false;
  if (!(model.deep * rules.sessions > rules.deep * model.sessions)) return false;
  return model.hides * rules.sessions <= rules.hides * model.sessions;
}

/** The votes gate: the model beats the turnout table and both range models are registered. */
export function votesGatePasses(input: {
  beatsTable: boolean | null;
  quantilesRegistered: boolean;
}): boolean {
  return input.beatsTable === true && input.quantilesRegistered;
}

/** The Ease gate (D-636): the cycle has ended, 51 jurisdictions certified, enough decided elections. */
export function easeGatePasses(input: {
  cycleReached: boolean;
  jurisdictionsCertified: number;
  decidedElections: number;
}): boolean {
  return (
    input.cycleReached &&
    input.jurisdictionsCertified >= EASE_CYCLE_JURISDICTIONS &&
    input.decidedElections >= EASE_GATE_MIN_ROWS
  );
}

/**
 * The filing matcher's gate: ML-train-matcher's `decisions_gate`, and the replay floor of the newest
 * registered matcher. `floor` is null while none is registered: the decisions alone decide then.
 */
export function matcherGatePasses(decisions: number, floor: MatcherFloor | null): boolean {
  return decisions >= MATCHER_GATE_DECISIONS && (floor === null || matcherFloorMet(floor));
}
