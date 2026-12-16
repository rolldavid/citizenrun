import { featureVector, predict, type CompiledGbdt } from '../gbdt.ts';
import { FEED_FEATURE_NAMES, type FeedFeatureName } from './features.ts';

/** The weight of a deep action in the model arm's score. */
export const RANKER_DEEP_WEIGHT = 4; // L-feed-ranker-score
/** The weight of a hide in the model arm's score. */
export const RANKER_HIDE_WEIGHT = 6; // L-feed-ranker-score

/** The features that exist only after placement, which the model cannot see when it scores (C-34). */
const PLACEMENT_ONLY: ReadonlySet<FeedFeatureName> = new Set<FeedFeatureName>([
  'term_d',
  'greedy_rank',
  'position',
  'explore',
  'reason',
]);

/** FEED_FEATURE_NAMES without the five placement-only features, in order: the ranker models' inputs. */
export const FEED_RANKER_INPUTS: readonly FeedFeatureName[] = Object.freeze(
  FEED_FEATURE_NAMES.filter((name) => !PLACEMENT_ONLY.has(name)),
);

export type FeedRanker = { engage: CompiledGbdt; deep: CompiledGbdt; hide: CompiledGbdt };

/** p_engage + 4 × p_deep − 6 × p_hide (L-feed-ranker-score); categorical features arrive as their codes. */
export function rankerScore(
  ranker: FeedRanker,
  features: Readonly<Record<string, number>>,
): number {
  const pEngage = predict(ranker.engage, featureVector(ranker.engage, features));
  const pDeep = predict(ranker.deep, featureVector(ranker.deep, features));
  const pHide = predict(ranker.hide, featureVector(ranker.hide, features));
  return pEngage + RANKER_DEEP_WEIGHT * pDeep - RANKER_HIDE_WEIGHT * pHide;
}
