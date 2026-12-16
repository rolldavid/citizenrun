import { roundHalfAwayFromZero } from '../num/rounding.ts';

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

function isAuto(c: MatchCandidate): boolean {
  return c.sameOffice && c.nameSim >= AUTO_MATCH_MIN && !c.suffixConflict && !c.middleConflict;
}

function queueReasons(c: MatchCandidate): QueueReason[] {
  const reasons: QueueReason[] = [];
  if (c.sameJurisdiction && c.nameSim >= QUEUE_MIN) {
    reasons.push('name_similar_in_jurisdiction');
  }
  if (c.sameLast && c.nicknameHit) {
    reasons.push('nickname_same_last');
  }
  if (c.sameOffice && c.lastSim >= LAST_NAME_QUEUE_MIN && c.sameFirstInitial) {
    reasons.push('same_office_last_similar');
  }
  if (c.sameOffice && c.nameSim >= AUTO_MATCH_MIN && (c.suffixConflict || c.middleConflict)) {
    reasons.push('conflict_on_exact_match');
  }
  return reasons;
}

// Best nameSim first, then personId.
function byScore(a: MatchCandidate, b: MatchCandidate): number {
  if (a.nameSim !== b.nameSim) {
    return b.nameSim - a.nameSim;
  }
  if (a.personId === b.personId) {
    return 0;
  }
  return a.personId < b.personId ? -1 : 1;
}

/** Auto-match, queue for an admin, or create a new person (D-291). */
export function decideFilingMatch(candidates: readonly MatchCandidate[]): MatchDecision {
  const eligible = candidates.filter((c) => !c.notSamePerson);
  const autos = eligible.filter(isAuto);
  const [only] = autos;
  if (autos.length === 1 && only !== undefined) {
    return { decision: 'match', personId: only.personId, confidence: only.nameSim };
  }
  if (autos.length > 1) {
    return {
      decision: 'queue',
      suggested: [...autos]
        .sort(byScore)
        .map((c) => ({ personId: c.personId, score: c.nameSim, reasons: ['ambiguous'] })),
    };
  }
  const queued = eligible
    .map((c) => ({ c, reasons: queueReasons(c) }))
    .filter((q) => q.reasons.length > 0)
    .sort((x, y) => byScore(x.c, y.c));
  if (queued.length > 0) {
    return {
      decision: 'queue',
      suggested: queued.map((q) => ({
        personId: q.c.personId,
        score: q.c.nameSim,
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
