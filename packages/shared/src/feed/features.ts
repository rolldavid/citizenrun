import { placementOf } from './card-kinds.ts';
import {
  CARD_TYPE_CODES,
  FEATURE_CODES,
  OFFICE_LEVEL_CODES,
  PLATFORM_CODES,
  REASON_CODES,
} from './feature-codes.ts';
import type { PacedItem } from './pace.ts';
import { feedReason } from './reasons.ts';
import type { FeedUser } from './terms.ts';

// L-feed-feature-vector: numbers only, never text or ids. Party, lean, location and the ballot line are never
// features (INV-21).

/** The feed feature names, in the order a feature vector lists them (L-feed-feature-vector). */
export const FEED_FEATURE_NAMES = [
  'term_r',
  'term_i',
  'term_o',
  'term_u',
  'term_f',
  'term_e',
  'term_d',
  'base_score',
  'affinity_issue',
  'affinity_office_type',
  'affinity_card_type',
  'greedy_rank',
  'position',
  'explore',
  'card_type',
  'reason',
  'office_level',
  'item_issue',
  'issue_starred',
  'opportunity',
  'impact',
  'ease',
  'days_to_deadline',
  'age_hours',
  'days_since_change',
  'ranked_likes',
  'ranked_comments',
  'ranked_reposts',
  'media_count',
  'is_video',
  'author_followed',
  'user_issue_count',
  'user_starred_count',
  'user_has_districts',
  'platform',
] as const; // version feed-features-v1

export type FeedFeatureName = (typeof FEED_FEATURE_NAMES)[number];

type FeatureValues = Partial<Record<FeedFeatureName, number>>;

/** 1 for true, 0 for false. */
function flag(value: boolean): number {
  return value ? 1 : 0;
}

/** The user's affinity weight for one key, 0 when the id is null or the key is absent. */
function affinityOf(
  user: FeedUser,
  kind: 'issue' | 'office_type' | 'card_type',
  id: string | null,
): number {
  return id === null ? 0 : (user.affinities.get(`${kind}:${id}`) ?? 0);
}

/** The feature object of one placed item, keys in FEED_FEATURE_NAMES order, a feature with no value omitted. */
export function feedFeatureVector(
  item: PacedItem,
  user: FeedUser,
  platform: 'ios' | 'android' | 'web',
): Record<string, number> {
  const values: FeatureValues = {};
  const set = (name: FeedFeatureName, value: number | null): void => {
    if (value !== null) {
      values[name] = value;
    }
  };
  if (item.terms !== null) {
    set('term_r', item.terms.r);
    set('term_i', item.terms.i);
    set('term_o', item.terms.o);
    set('term_u', item.terms.u);
    set('term_f', item.terms.f);
    set('term_e', item.terms.e);
    set('term_d', item.d);
    set('base_score', item.terms.base);
  }
  if (user.personalize) {
    set('affinity_issue', affinityOf(user, 'issue', item.itemIssue));
    set('affinity_office_type', affinityOf(user, 'office_type', item.officeTypeId));
    set('affinity_card_type', affinityOf(user, 'card_type', item.cardType));
  }
  set('greedy_rank', item.greedyRank);
  set('position', item.position);
  set('explore', flag(item.explore));
  set('card_type', CARD_TYPE_CODES[item.cardType]);
  set('reason', REASON_CODES[feedReason(item)]);
  set('office_level', item.officeLevel === null ? null : OFFICE_LEVEL_CODES[item.officeLevel]);
  if (item.itemIssue !== null) {
    const issueCode = FEATURE_CODES.item_issue.findIndex((id) => id === item.itemIssue);
    set('item_issue', issueCode < 0 ? null : issueCode);
    set(
      'issue_starred',
      flag(user.issues.some((issue) => issue.issueId === item.itemIssue && issue.starred)),
    );
  }
  set('opportunity', item.opportunity);
  set('impact', item.impact);
  set('ease', item.ease);
  set('days_to_deadline', item.daysToDeadline);
  if (placementOf(item.cardType) === 'post') {
    set('age_hours', item.ageHours);
    set('ranked_likes', item.rankedLikes);
    set('ranked_comments', item.rankedComments);
    set('ranked_reposts', item.rankedReposts);
    set('media_count', item.mediaCount);
    set('is_video', item.isVideo === null ? null : flag(item.isVideo));
    set('author_followed', flag(item.authorFollowed));
  } else {
    set('days_since_change', item.daysSinceChange);
  }
  set('user_issue_count', user.issues.length);
  set('user_starred_count', user.issues.filter((issue) => issue.starred).length);
  set('user_has_districts', flag(user.hasDistricts));
  set('platform', PLATFORM_CODES[platform]);

  const vector: Record<string, number> = {};
  for (const name of FEED_FEATURE_NAMES) {
    const value = values[name];
    if (value === undefined) {
      continue;
    }
    if (!Number.isFinite(value)) {
      throw new RangeError(`The feature ${name} is not a finite number.`);
    }
    vector[name] = value;
  }
  return vector;
}
