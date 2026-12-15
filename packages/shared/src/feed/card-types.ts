/** The feed's card types, in the order of CardType; the index is never a feature code (L-feature-codes). */
export const CARD_TYPES = [
  'post',
  'repost',
  'office_share',
  'run_against',
  'sleeper_win',
  'issue_spotlight',
  'deadline',
  'new_filing',
  'paid_offices',
  'results',
  'nationwide_story',
  'suggested_follows',
  'set_location',
  'confirm_districts',
] as const; // CardType

export type CardType = (typeof CARD_TYPES)[number];
