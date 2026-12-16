import { fnv1a32 } from '../num/index.ts';
import { FEED_CONSTANTS } from './constants.ts';

// L-feed-arm: the permanent holdout and the arm of a new snapshot.

/** The three ranker models, by their model_versions.name. */
export const FEED_RANKER_MODELS = ['feed_engage', 'feed_deep', 'feed_hide'] as const; // L-feed-arm

/** True for the permanent holdout: one user in ten by a hash of the lower-cased user id. */
export function isHoldout(userId: string): boolean {
  return fnv1a32(`holdout:v1:${userId.toLowerCase()}`) % FEED_CONSTANTS.holdoutOneIn === 0;
}

/** The arm of a new snapshot and the model version it records: the model arm needs personalisation, no holdout and three active models. */
export function feedArm(
  userId: string,
  personalize: boolean,
  activeRanker: { engage: string; deep: string; hide: string } | null,
): { arm: 'rules' | 'model'; modelVersion: string | null } {
  if (!personalize || activeRanker === null || isHoldout(userId)) {
    return { arm: 'rules', modelVersion: null };
  }
  return {
    arm: 'model',
    modelVersion: `${activeRanker.engage}+${activeRanker.deep}+${activeRanker.hide}`,
  };
}
