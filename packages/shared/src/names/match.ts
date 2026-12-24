import type { LinearModelFile } from '../model-file.ts';
import { roundHalfAwayFromZero } from '../num/rounding.ts';
import { matcherProbability } from './matcher-model.ts';

// L-filing-match-decision: the launch rules of D-291, over the candidates of the filing's
// jurisdiction (L-filing-match-pool). Pure: every similarity is computed by the caller.

export type MatchCandidate = {
  personId: string;
  /** The person has a candidacy for an election of the filing's office, or an officeholders row on it. */
  sameOffice: boolean;
  /** Always true inside the pool. */
  sameJurisdiction: boolean;
  /** similarity(people.name_key, the filing's name key). */
  nameSim: number;
  /** similarity of the two last-name keys. */
  lastSim: number;
  /** similarity of the two first-name keys. */
  firstSim: number;
  /** The two last-name keys are equal. */
  sameLast: boolean;
  sameFirstInitial: boolean;
  nicknameHit: boolean;
  suffixConflict: boolean;
  middleConflict: boolean;
  /** A person_aliases row whose key equals the filing raw name's key. */
  aliasHit: boolean;
  /** Both parties known: equal or not; else null. */
  partyMatch: boolean | null;
  /** A person_merges 'split' row ties this person to the filing's name. */
  notSamePerson: boolean;
};

export type QueueReason =
  | 'name_similar_in_jurisdiction'
  | 'nickname_same_last'
  | 'same_office_last_similar'
  | 'conflict_on_exact_match'
  | 'ambiguous';

export type MatchDecision =
  | { decision: 'match'; personId: string; confidence: number }
  | { decision: 'queue'; suggested: { personId: string; score: number; reasons: QueueReason[] }[] }
  | { decision: 'new' };

export const AUTO_MATCH_MIN = 0.92; // L-filing-match-decision
export const QUEUE_MIN = 0.6; // L-filing-match-decision
export const LAST_NAME_QUEUE_MIN = 0.8; // L-filing-match-decision

const NAME_SIM_DIGITS = 4; // L-filing-match-decision

/** The nine values stored in unmatched_filings.features when an admin decides (D-291). */
export type MatchFeatures = {
  name_sim: number;
  same_office: boolean;
  same_place: boolean;
  alias_hit: boolean;
  party_match: boolean | null;
  last_sim: number;
  first_sim: number;
  nickname_hit: boolean;
  suffix_conflict: boolean;
};

/** A candidate with the number the two thresholds read: nameSim, or the matcher's probability. */
type Scored = { c: MatchCandidate; score: number };

function passesAuto({ c, score }: Scored): boolean {
  return c.sameOffice && score >= AUTO_MATCH_MIN && !c.suffixConflict && !c.middleConflict;
}

function queueReasons({ c, score }: Scored): QueueReason[] {
  const reasons: QueueReason[] = [];
  // An exact name in the same place is always looked at, whatever the matcher makes of it.
  if (c.sameJurisdiction && (score >= QUEUE_MIN || c.nameSim >= 1)) {
    reasons.push('name_similar_in_jurisdiction');
  }
  if (c.sameLast && c.nicknameHit) {
    reasons.push('nickname_same_last');
  }
  if (c.sameOffice && c.lastSim >= LAST_NAME_QUEUE_MIN && c.sameFirstInitial) {
    reasons.push('same_office_last_similar');
  }
  // A conflict on an otherwise exact name: always the name similarity, never the probability.
  if (c.sameOffice && c.nameSim >= AUTO_MATCH_MIN && (c.suffixConflict || c.middleConflict)) {
    reasons.push('conflict_on_exact_match');
  }
  return reasons;
}

// Best score first, then personId.
function byScore(a: Scored, b: Scored): number {
  if (a.score !== b.score) {
    return b.score - a.score;
  }
  if (a.c.personId === b.c.personId) {
    return 0;
  }
  return a.c.personId < b.c.personId ? -1 : 1;
}

/** Auto-match, queue for an admin, or create a new person (D-291); with a filing matcher, p replaces nameSim in the two thresholds (L-matcher-model). */
export function decideFilingMatch(
  candidates: readonly MatchCandidate[],
  matcher?: LinearModelFile | null,
): MatchDecision {
  const model = matcher ?? null;
  const eligible = candidates
    .filter((c) => !c.notSamePerson)
    .map((c): Scored => ({ c, score: model === null ? c.nameSim : matcherProbability(model, c) }));
  // The model has no nickname input, so with a model a nickname hit only ever queues (D-635).
  const autos = eligible.filter((s) => passesAuto(s) && (model === null || !s.c.nicknameHit));
  const [only] = autos;
  if (autos.length === 1 && only !== undefined) {
    return { decision: 'match', personId: only.c.personId, confidence: only.score };
  }
  if (autos.length > 1) {
    return {
      decision: 'queue',
      suggested: [...autos]
        .sort(byScore)
        .map((s) => ({ personId: s.c.personId, score: s.score, reasons: ['ambiguous'] })),
    };
  }
  const queued = eligible
    .map((s) => ({ ...s, reasons: queueReasons(s) }))
    .filter((q) => q.reasons.length > 0)
    .sort(byScore);
  if (queued.length > 0) {
    return {
      decision: 'queue',
      suggested: queued.map((q) => ({
        personId: q.c.personId,
        score: q.score,
        reasons: q.reasons,
      })),
    };
  }
  return { decision: 'new' };
}

/** The nine features of a candidate, the three similarities rounded to 4 decimals (D-493). */
export function matchFeatures(c: MatchCandidate): MatchFeatures {
  return {
    name_sim: roundHalfAwayFromZero(c.nameSim, NAME_SIM_DIGITS),
    same_office: c.sameOffice,
    same_place: c.sameJurisdiction,
    alias_hit: c.aliasHit,
    party_match: c.partyMatch,
    last_sim: roundHalfAwayFromZero(c.lastSim, NAME_SIM_DIGITS),
    first_sim: roundHalfAwayFromZero(c.firstSim, NAME_SIM_DIGITS),
    nickname_hit: c.nicknameHit,
    suffix_conflict: c.suffixConflict,
  };
}
