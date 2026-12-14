import { ISSUE_IDS } from '../design/issues.ts';
import type { CardType } from './card-types.ts';
import type { OfficeLevel } from './candidate.ts';
import type { FeedReason } from './reasons.ts';

// L-feature-codes: fixed integer codes for categorical features. A new value is appended; an existing
// code never changes, because trained model files depend on it.

export const CARD_TYPE_CODES = {
  post: 0,
  repost: 1,
  office_share: 2,
  run_against: 3,
  sleeper_win: 4,
  deadline: 5,
  new_filing: 6,
  results: 7,
  nationwide_story: 8,
  issue_spotlight: 9,
  paid_offices: 10,
  suggested_follows: 11,
  set_location: 12,
  confirm_districts: 13,
} as const satisfies Record<CardType, number>;

export const REASON_CODES = {
  follow: 0,
  district: 1,
  state: 2,
  issue: 3,
  deadline: 4,
  popular: 5,
  explore: 6,
} as const satisfies Record<FeedReason, number>;

export const OFFICE_LEVEL_CODES = {
  local: 0,
  county: 1,
  state: 2,
  federal: 3,
  special: 4,
} as const satisfies Record<OfficeLevel, number>;

export const PLATFORM_CODES = {
  ios: 0,
  android: 1,
  web: 2,
} as const satisfies Record<'ios' | 'android' | 'web', number>;

/** The keys of a code table, ordered by their code. */
function inCodeOrder<K extends string>(codes: Readonly<Record<K, number>>): readonly K[] {
  const keys = Object.keys(codes) as K[]; // Object.keys loses the key type of the table
  return keys.sort((a, b) => codes[a] - codes[b]);
}

/** Each categorical feature's values in code order, the form `categories` takes in a model file. */
export const FEATURE_CODES = {
  card_type: inCodeOrder(CARD_TYPE_CODES),
  reason: inCodeOrder(REASON_CODES),
  office_level: inCodeOrder(OFFICE_LEVEL_CODES),
  // issues.sort - 1 (L-feature-codes)
  item_issue: ISSUE_IDS,
  platform: inCodeOrder(PLATFORM_CODES),
} as const;
