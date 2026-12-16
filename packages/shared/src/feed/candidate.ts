import type { CarouselScope, SuggestionReason } from '../schemas/feed.ts';
import type { CardType } from './card-types.ts';

// L-feed-candidate: what the endpoint builds from the source rows and hands to the feed build.

/** The candidate source a feed candidate came from (L-feed-sources). */
export type FeedSourceId =
  | 'follow_posts'
  | 'tagged_posts'
  | 'issue_posts'
  | 'office_cards'
  | 'deadline_cards'
  | 'new_filing_cards'
  | 'spotlights'
  | 'rule_cards'
  | 'suggestions'
  | 'notice';

export type OfficeLevel = 'local' | 'county' | 'state' | 'federal' | 'special';

export type PinRelation = 'declared' | 'bookmarked' | 'followed';

/** One suggested target: suggestions.target_type, target_id and reason; the reason is never stored. */
export type SuggestionTarget = {
  type: 'user' | 'person' | 'office';
  id: string;
  reason: SuggestionReason | null;
};

/** What a candidate's reason can name (L-feed-reasons). */
export type ReasonRefs = {
  // What gave R = 1.0 or 0.8 (L-feed-sources).
  follow: { type: 'user' | 'person' | 'office'; id: string } | null;
  // The district id (offices.district_id) of the subject office when it is one of the viewer's districts.
  district: string | null;
  // The viewer's state, a two-letter code, when the item's R is 0.4.
  state: string | null;
};

/** One feed candidate, with every input the terms, pacing, reasons and stored item read. */
export type FeedCandidate = {
  key: string; // item_key
  cardType: CardType;
  source: FeedSourceId;
  r: number; // one of FEED_CONSTANTS.relationship (L-feed-sources)
  issueIds: readonly string[]; // the item's issues, for I
  itemIssue: string | null; // the item's one issue, for D, the issue window and affinity
  officeTypeId: string | null;
  officeLevel: OfficeLevel | null;
  officeIds: readonly string[]; // office-once subjects (L-feed-card-kinds)
  impact: number | null; // the viewer's Impact for the subject office (L-impact-sql)
  ease: number | null; // offices.ease
  opportunity: number | null; // L-opportunity from the two above
  daysToDeadline: number | null; // L-filing-window-state of offices.next_filing_deadline: daysLeft when 'open', else null
  ageHours: number | null; // posts: hours since created_at (of the newest merged repost for a collapsed repost)
  daysSinceChange: number | null; // cards: days since the subject's change time (L-feed-sources)
  rankedLikes: number | null; // posts (D-408)
  rankedComments: number | null; // posts (D-408)
  rankedReposts: number | null; // posts (D-408)
  mediaCount: number | null; // posts
  isVideo: boolean | null; // posts
  authorFollowed: boolean; // the viewer follows the post's author (or the claimed user of a followed person)
  fromFollow: boolean; // a post from a followed account (R = 1.0): eligible for the first follow slots
  pin: { relation: PinRelation; daysLeft: number } | null;
  // The ids the stored item needs (L-feed-snapshot-item). A field the card type does not use is null or [].
  postId: string | null; // post, office_share: the post; repost: the original (posts.repost_of)
  repostIds: readonly string[]; // repost: repost post ids, newest first, at most 10 (L-feed-collapse); else []
  officeId: string | null; // run_against, sleeper_win, deadline, new_filing, results: the subject office
  personId: string | null; // run_against: the featured person (L-feed-sources); else null
  electionId: string | null; // deadline: offices.next_election_id
  candidacyId: string | null; // new_filing
  resultId: string | null; // sleeper_win: the stage result that made it a sleeper; results: the result
  sleeper: 'uncontested' | 'close' | null; // sleeper_win
  trigger: 'closing' | 'opened' | null; // deadline
  scope: CarouselScope | null; // issue_spotlight, paid_offices
  electionYear: number | null; // nationwide_story
  states: readonly string[]; // nationwide_story: two-letter codes, sorted by code
  storyOfficeIds: readonly string[]; // nationwide_story: up to 5 offices, one per state (L-feed-sources)
  targets: readonly SuggestionTarget[]; // suggested_follows: 1 to 3, best first
  reasonRefs: ReasonRefs; // read by L-feed-reasons for reason_ref
};
