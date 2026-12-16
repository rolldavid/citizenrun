import { fnv1a32 } from '../num/index.ts';
import { FEED_CONSTANTS } from './constants.ts';

// L-feed-log-features: one snapshot in five saves its feature values.

/** True when this snapshot saves its feature values: personalisation on, the flag on, and one in five by a hash of the snapshot id. */
export function shouldLogFeatures(
  snapshotId: string,
  personalize: boolean,
  featuresFlagOn: boolean,
): boolean {
  return (
    personalize &&
    featuresFlagOn &&
    fnv1a32(`features:v1:${snapshotId.toLowerCase()}`) % FEED_CONSTANTS.logFeaturesOneIn === 0
  );
}
