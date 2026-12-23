import type { OfficeLevel } from '../feed/candidate.ts';
import { OFFICE_LEVEL_CODES } from '../feed/feature-codes.ts';
import { fnv1a32 } from '../num/fnv1a32.ts';
import { startsWithQuestionWord } from './normalize.ts';

// L-search-rerank: the inputs of the learned re-rank, computed the same way by the training export
// and by search, and the order it serves.

/** The re-rank model's name in `model_versions`. */
export const SEARCH_RERANK_MODEL = 'search_rerank';

/** The model's inputs, in the order its file lists them. */
export const SEARCH_RERANK_FEATURES = [
  'rules_rank',
  'office_level',
  'power_match',
  'power_relevance',
  'log10_population',
  'best_power_score',
  'result_count',
  'question',
] as const;
export type SearchRerankFeature = (typeof SEARCH_RERANK_FEATURES)[number];

/** The offices of each exported search that carry features. */
export const SEARCH_RERANK_EXPORT_OFFICES = 20; // L-search-rerank
/** One search in this many keeps the rules order. */
export const SEARCH_RERANK_HOLDOUT_EVERY = 5; // L-search-rerank

export type SearchRerankOffice = {
  level: OfficeLevel;
  /** The largest relevance over the logged powers; null when the office holds none of them. */
  powerRelevance: number | null;
  districtPopulation: number | null;
  jurisdictionPopulation: number | null;
};

export type SearchRerankQuery = {
  /** The query as normalizeQuery returns it, or as `search_log` stores it. */
  normalized: string;
  /** The powers as searchLogRow writes them to `power_scores`. */
  loggedPowers: readonly { powerId: string; score: number }[];
  /** The `result_count` the rules order logs. */
  officeCount: number;
};

/**
 * The feature object of one office hit, keys in SEARCH_RERANK_FEATURES order; `rulesRank` is
 * 0-based. An unknown or zero population leaves `log10_population` out; an office holding none of
 * the logged powers has `power_match` and `power_relevance` 0.
 */
export function searchRerankFeatures(
  office: SearchRerankOffice,
  rulesRank: number,
  query: SearchRerankQuery,
): Record<string, number> {
  // A district population of 0 is a known value and does not fall back to the jurisdiction's.
  const population = office.districtPopulation ?? office.jurisdictionPopulation;
  return {
    rules_rank: rulesRank,
    office_level: OFFICE_LEVEL_CODES[office.level],
    power_match: office.powerRelevance === null ? 0 : 1,
    power_relevance: office.powerRelevance ?? 0,
    ...(population === null || population === 0
      ? {}
      : { log10_population: Math.log10(population) }),
    best_power_score:
      query.loggedPowers.length === 0
        ? 0
        : Math.max(...query.loggedPowers.map((power) => power.score)),
    result_count: query.officeCount,
    question: startsWithQuestionWord(query.normalized) ? 1 : 0,
  };
}

/** True for the one search in five that keeps the rules order and is logged, by query and UTC date. */
export function isRerankHoldout(normalized: string, now: Date): boolean {
  const day = now.toISOString().slice(0, 10);
  return fnv1a32(`search-rerank:v1:${normalized}:${day}`) % SEARCH_RERANK_HOLDOUT_EVERY === 0;
}

/**
 * One branch's office ids, given in rules order, in served order: the viewer's district offices
 * first, then by score descending with an unscored office last in its group, ties in rules order.
 */
export function rerankBranch(
  officeIds: readonly string[],
  scores: ReadonlyMap<string, number>,
  districtOfficeIds: ReadonlySet<string>,
): string[] {
  return officeIds
    .map((id, i) => ({
      id,
      i,
      outside: districtOfficeIds.has(id) ? 0 : 1,
      score: scores.get(id),
    }))
    .sort((a, b) => {
      if (a.outside !== b.outside) {
        return a.outside - b.outside;
      }
      if (a.score === undefined || b.score === undefined) {
        const unscored = (a.score === undefined ? 1 : 0) - (b.score === undefined ? 1 : 0);
        return unscored === 0 ? a.i - b.i : unscored;
      }
      return a.score === b.score ? a.i - b.i : b.score - a.score;
    })
    .map((entry) => entry.id);
}
