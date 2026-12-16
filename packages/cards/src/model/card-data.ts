import type { FeedItem } from '@citizenrun/shared';

// The data each card's builder takes, taken from the feed item it draws so it can never drift from
// the item's shape.

type Variant<T extends FeedItem['type']> = Extract<FeedItem, { type: T }>;

/** CARD-sleeper-win: the office, why it is a sleeper, and the result that made it one. */
export type SleeperWinData = Pick<Variant<'sleeper_win'>, 'office' | 'sleeper' | 'result'>;
/** CARD-results: the office and its newest result. */
export type ResultsData = Pick<Variant<'results'>, 'office' | 'result'>;
/** CARD-deadline: the office, the election whose filing closes, and why the item was made. */
export type DeadlineData = Pick<Variant<'deadline'>, 'office' | 'election' | 'trigger' | 'pinned'>;
/** CARD-issue-spotlight: the issue, where its offices are, and the offices of the carousel. */
export type IssueSpotlightData = Pick<Variant<'issue_spotlight'>, 'issueId' | 'scope' | 'offices'>;
/** CARD-paid-offices: where the offices are, the pay they all reach, and the offices of the carousel. */
export type PaidOfficesData = Pick<Variant<'paid_offices'>, 'scope' | 'thresholdCents' | 'offices'>;
/** CARD-new-filing: the office, the candidacy filed for it, and how many have filed for that election. */
export type NewFilingData = Pick<Variant<'new_filing'>, 'office' | 'candidacy' | 'filedCount'>;
/** CARD-nationwide-story: an office type on the ballot in several states, with one office per state. */
export type NationwideStoryData = Pick<
  Variant<'nationwide_story'>,
  'officeType' | 'electionYear' | 'states' | 'offices' | 'seatsUp' | 'unfiledSeats'
>;
