import type { CardType, FeedItem, PostView, UserSummary } from '@citizenrun/shared';
import { DEADLINE_FIXTURES } from './deadline.fixtures.ts';
import { HEADLINE_FIXTURES } from './headline.fixtures.ts';
import { FEED_RUN_AGAINST_FIXTURES, FIXTURE_OFFICE } from './office.fixtures.ts';
import { POSTER_FIXTURES } from './poster.fixtures.ts';

// CARD-tests: one feed item per card type, and the items a feed can hold that draw nothing or
// something else. Every user, post and id here is invented.

/** The fixed snapshot every fixture item belongs to. */
const SNAPSHOT_ID = '00000000-0000-4000-8000-0000000000f0';
/** An invented id in the form the item keys take. */
function fixtureUuid(number: number): string {
  return `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
}

type Common = Pick<FeedItem, 'id' | 'key' | 'position' | 'snapshotId' | 'reason' | 'explore'>;

/** The keys every item carries: the item at `position` of the fixed snapshot, shown because it is in the viewer's district. */
function common(position: number, key: string): Common {
  return {
    id: `${SNAPSHOT_ID}:${String(position)}`,
    key,
    position,
    snapshotId: SNAPSHOT_ID,
    reason: {
      code: 'district',
      labelKey: 'feed:why.district',
      params: {
        name: null,
        office: null,
        place: FIXTURE_OFFICE.district.name,
        state: null,
        issue: null,
      },
    },
    explore: false,
  };
}

const AUTHOR: UserSummary = {
  id: fixtureUuid(101),
  handle: 'fixture.river',
  name: 'Fixture River',
  avatar: null,
  claimedPerson: null,
  viewer: { following: true },
};

const REPOSTER: UserSummary = {
  ...AUTHOR,
  id: fixtureUuid(102),
  handle: 'fixture.alder',
  name: 'Fixture Alder',
};

/** A live post with no media: a feed draws no canvas for it. */
const POST: PostView = {
  id: fixtureUuid(201),
  kind: 'post',
  author: AUTHOR,
  caption: 'A fixture caption.',
  media: [],
  mediaCount: 0,
  tags: [],
  status: 'live',
  counts: { likes: 0, comments: 0, reposts: 1 },
  createdAt: '2026-11-14T18:00:00Z',
  repostOf: null,
  sharedOffice: null,
  viewer: { liked: false, reposted: false, isAuthor: false },
};

/** A share of the fixture office, by the same author. */
const OFFICE_SHARE: PostView = {
  ...POST,
  id: fixtureUuid(202),
  kind: 'office_share',
  caption: null,
  counts: { likes: 0, comments: 0, reposts: 0 },
  sharedOffice: FIXTURE_OFFICE,
};

const SLEEPER = POSTER_FIXTURES.sleeperUncontested;
const RESULTS = POSTER_FIXTURES.results;
if (SLEEPER.kind !== 'sleeper_win' || RESULTS.kind !== 'results') {
  throw new Error('The poster fixtures changed their kinds.');
}

const DEADLINE = DEADLINE_FIXTURES.twelveDays;
/** The day before the fixtures' instant, in the fixture county. */
const YESTERDAY = '2026-11-14';

/** One feed item per card type, in the order of the card types, then the edge items. */
export const FEED_ITEM_FIXTURES: Readonly<
  Record<
    CardType | 'deadlinePast' | 'officeShareGone' | 'spotlightUnknownIssue' | 'unknownType',
    FeedItem
  >
> = {
  post: { ...common(0, `post:${POST.id}`), type: 'post', post: POST },
  repost: {
    ...common(1, `post:${POST.id}`),
    type: 'repost',
    original: POST,
    reposts: [{ id: fixtureUuid(301), author: REPOSTER, note: null, createdAt: '2026-11-15T01:00:00Z' }],
    repostCount: 1,
  },
  office_share: {
    ...common(2, `share:${OFFICE_SHARE.id}`),
    type: 'office_share',
    post: OFFICE_SHARE,
  },
  // Nobody else ran last time and filing is thirty days off: the one item here with a sticker to draw.
  run_against: {
    ...common(3, `office:${fixtureUuid(1)}`),
    type: 'run_against',
    ...FEED_RUN_AGAINST_FIXTURES.stickerInHolderSlot.data,
  },
  sleeper_win: {
    ...common(4, `result:${fixtureUuid(401)}`),
    type: 'sleeper_win',
    ...SLEEPER.data,
  },
  issue_spotlight: {
    ...common(5, 'spotlight:data-centers-ai'),
    type: 'issue_spotlight',
    ...HEADLINE_FIXTURES.spotlightTitle,
  },
  deadline: { ...common(6, `deadline:${fixtureUuid(501)}`), type: 'deadline', ...DEADLINE },
  new_filing: {
    ...common(7, `candidacy:${fixtureUuid(601)}`),
    type: 'new_filing',
    ...HEADLINE_FIXTURES.newFiling,
  },
  paid_offices: {
    ...common(8, 'paid:state'),
    type: 'paid_offices',
    ...HEADLINE_FIXTURES.paidTitle,
  },
  results: { ...common(9, `result:${fixtureUuid(402)}`), type: 'results', ...RESULTS.data },
  nationwide_story: {
    ...common(10, 'story:utility-commission:2026'),
    type: 'nationwide_story',
    ...HEADLINE_FIXTURES.storyWithFacts,
  },
  suggested_follows: {
    ...common(11, 'suggestions'),
    type: 'suggested_follows',
    suggestions: [
      {
        targetType: 'user',
        reason: 'co_follow',
        reasonLabelKey: 'feed:why.suggestions',
        user: REPOSTER,
      },
    ],
  },
  set_location: { ...common(12, 'set_location'), type: 'set_location' },
  confirm_districts: { ...common(13, 'confirm_districts'), type: 'confirm_districts' },
  // A deadline that passed yesterday, in a snapshot a day old: the item shows the office itself.
  deadlinePast: {
    ...common(14, `deadline:${fixtureUuid(502)}`),
    type: 'deadline',
    ...DEADLINE,
    office: {
      ...DEADLINE.office,
      filingDeadline: { date: YESTERDAY, time: null, timezone: 'America/Los_Angeles' },
    },
    election: {
      ...DEADLINE.election,
      filingDeadline: { date: YESTERDAY, time: null, timezone: 'America/Los_Angeles' },
    },
  },
  // A share whose office has since been retired.
  officeShareGone: {
    ...common(15, `share:${fixtureUuid(203)}`),
    type: 'office_share',
    post: { ...OFFICE_SHARE, id: fixtureUuid(203), sharedOffice: null },
  },
  // A spotlight for an issue this build does not know.
  spotlightUnknownIssue: {
    ...common(16, 'spotlight:fixture-issue'),
    type: 'issue_spotlight',
    ...HEADLINE_FIXTURES.spotlightTitle,
    issueId: 'fixture-issue',
  },
  // Stands for a card type a newer server sends, which this build's types do not hold.
  unknownType: {
    ...common(17, 'set_location'),
    type: 'fixture_future_card',
  } as unknown as FeedItem,
};
