import type { FeedItem } from '@citizenrun/shared';

// The data each poster and deadline builder takes, taken from the feed item it draws so it can never
// drift from the item's shape.

type Variant<T extends FeedItem['type']> = Extract<FeedItem, { type: T }>;

/** CARD-sleeper-win: the office, why it is a sleeper, and the result that made it one. */
export type SleeperWinData = Pick<Variant<'sleeper_win'>, 'office' | 'sleeper' | 'result'>;
/** CARD-results: the office and its newest result. */
export type ResultsData = Pick<Variant<'results'>, 'office' | 'result'>;
/** CARD-deadline: the office, the election whose filing closes, and why the item was made. */
export type DeadlineData = Pick<Variant<'deadline'>, 'office' | 'election' | 'trigger' | 'pinned'>;
