import type {
  CandidacyView,
  ElectionView,
  FeedItem,
  FeedReasonView,
  OfficeSummary,
  PersonSummary,
  PostView,
  ResultView,
  SuggestionView,
  SharedThing,
  UserSummary,
} from '@citizenrun/shared';

import type { PostUploadViewModel, RepostFlow } from '@/features/post';
import {
  fixtureSharePost,
  sharedHeld,
  sharedMoney,
  sharedPerson,
  sharedVote,
} from '@/ui/present/shared-thing.fixtures';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { FIXTURE_USER_ID, noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_NUMBERS, LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';
import {
  FIXTURE_AMES_ID,
  FIXTURE_BELL_ID,
  FIXTURE_DIAZ_ID,
  fixtureBlockFlow,
  fixturePhotoMedia,
  fixturePost,
  fixtureReportFlow,
  fixtureShareMenu,
  fixtureUser,
  fixtureVideoMedia,
} from '@/lib/view-models/__fixtures__/social';

import type { FeedToggles } from '../data/use-feed-toggles';

import { createHomeBinders } from './home-binders';
import { buildHomeItems, suggestionEntriesFor } from './home.build';
import type { HomeBinders } from './home.build';
import type { HomeData, HomeItem, HomeViewModel } from './home.types';

// SCR-home's states. Every office, place and person here is invented: offices of Fixture County in
// the state ZZ, people named Fixture Person, users named test_. The screens render them at
// 2026-11-15T17:00:00.000Z, so day counts stay fixed. Items are built by the screen's own builder
// and binders, with every callback a no-op, so a fixture draws what the screen will.

type Ready = Extract<HomeViewModel, { status: 'ready' }>;
type Variant<T extends FeedItem['type']> = Extract<FeedItem, { type: T }>;
type Device = Extract<HomeItem, { kind: 'prompt' }>['device'];

/** An invented id in the fixtures' own range. */
function fid(number: number): string {
  return `01890000-0000-7000-8000-${String(600_000 + number).padStart(12, '0')}`;
}

const SNAPSHOT_ID = fid(0);
const VIEWER_ID = FIXTURE_USER_ID;
const NO_BLOCKS: ReadonlySet<string> = new Set();

// Reasons, as the server words them (L-reason-label).

function reasonOf(
  code: FeedReasonView['code'],
  labelKey: string,
  params: Partial<FeedReasonView['params']> = {},
): FeedReasonView {
  return {
    code,
    labelKey,
    params: { name: null, office: null, place: null, state: null, issue: null, ...params },
  };
}

const DISTRICT = reasonOf('district', 'feed:why.district', { place: 'Fixture County' });
const POPULAR = reasonOf('popular', 'feed:why.popular');
const SUGGESTIONS_REASON = reasonOf('popular', 'feed:why.suggestions');
const SET_LOCATION_REASON = reasonOf('popular', 'feed:why.setLocation');
const ISSUE = reasonOf('issue', 'feed:why.issue', { issue: 'property taxes' });

function followsUser(name: string): FeedReasonView {
  return reasonOf('follow', 'feed:why.followUser', { name });
}

function deadlineReason(office: OfficeSummary): FeedReasonView {
  return reasonOf('deadline', 'feed:why.deadline', { office: office.title });
}

/** The keys every item shares; the place in the snapshot is set by `placed`. */
function common(key: string, reason: FeedReasonView) {
  return {
    id: `${SNAPSHOT_ID}:0`,
    key,
    position: 0,
    snapshotId: SNAPSHOT_ID,
    reason,
    explore: false,
  };
}

/** The items in snapshot order, each with its own position and id. */
function placed(items: readonly FeedItem[]): FeedItem[] {
  return items.map((item, position) => ({
    ...item,
    id: `${SNAPSHOT_ID}:${String(position)}`,
    position,
  }));
}

// Offices of Fixture County, with Ease and Impact known so the meters show.

function office(
  number: number,
  title: string,
  officeTypeId: string,
  overrides: Partial<OfficeSummary> = {},
): OfficeSummary {
  return fixtureOfficeSummary({
    id: fid(number),
    slug: `zz-fixture-county-${title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/-$/, '')}`,
    title,
    officeTypeId,
    ease: 58,
    easeConfidence: 'medium',
    impact: 66,
    ...overrides,
  });
}

const TREASURER = office(1, 'County Treasurer', 'county-treasurer', { ease: 64, impact: 72 });
const CLERK = office(2, 'County Clerk', 'county-clerk', {
  filingDeadline: { date: '2026-11-24', time: null, timezone: 'America/New_York' },
});
const SHERIFF = office(3, 'Sheriff', 'sheriff', { ease: 31, impact: 54 });
const COMMISSION = office(4, 'County Commission, District 2', 'county-commission');
const ASSESSOR = office(5, 'County Assessor', 'county-assessor', { ease: 47, impact: 61 });
const WATER = office(6, 'Water District Board, Seat 1', 'water-district-board', {
  ease: 81,
  impact: 40,
});
const COUNCIL = office(7, 'City Council, Ward 3', 'city-council', { ease: 52, impact: 77 });
const SCHOOL = office(8, 'School Board, Seat 4', 'school-board', { ease: 70, impact: 83 });
const SOIL = office(
  9,
  'Soil and Water Conservation District Supervisor',
  'soil-water-conservation-board',
  {
    ease: 88,
    impact: 35,
  },
);
const COLLEGE = office(10, 'Community College Board, Seat 2', 'community-college-board');
const UTILITY = office(11, 'Public Utility Commission', 'utility-commission', {
  ease: 22,
  impact: 69,
});
const COMMISSION_4 = office(12, 'County Commission, District 4', 'county-commission', {
  ease: 61,
  impact: 58,
});
const SHERIFF_2 = office(13, 'Sheriff, Second Seat', 'sheriff', { ease: 44, impact: 50 });
const CLERK_2 = office(14, 'Clerk of Court', 'county-clerk', { ease: 55, impact: 47 });
const ASSESSOR_2 = office(15, 'Deputy County Assessor', 'county-assessor', {
  filingDeadline: { date: '2026-11-20', time: '17:00', timezone: 'America/New_York' },
});
const SCHOOL_2 = office(16, 'School Board, Seat 6', 'school-board', { ease: 67, impact: 80 });

const ALL_UNKNOWN = office(17, 'County Surveyor', 'county-assessor', {
  payAnnualCents: null,
  payAmountCents: null,
  payKind: null,
  votesToWin: null,
  votesLow: null,
  votesHigh: null,
  filingDeadline: null,
  filingFeeCents: null,
  costToRunCents: null,
  ease: null,
  easeConfidence: null,
  impact: null,
  nextElection: null,
  filingStatus: 'dates_not_known',
  fieldMeta: {},
});

/** The right column's offices: five deadlines within 45 days of the fixtures' time. */
const DEADLINE_OFFICES: readonly OfficeSummary[] = [
  { office: ASSESSOR_2, date: '2026-11-20' },
  { office: CLERK, date: '2026-11-24' },
  { office: COMMISSION, date: '2026-12-01' },
  { office: WATER, date: '2026-12-09' },
  { office: SCHOOL, date: '2026-12-18' },
].map(({ office: summary, date }) => ({
  ...summary,
  filingStatus: 'open',
  filingDeadline: { date, time: null, timezone: 'America/New_York' },
}));

// People and users.

function person(number: number, overrides: Partial<PersonSummary> = {}): PersonSummary {
  return {
    id: fid(200 + number),
    slug: `fixture-person-${String(number)}`,
    name: `Fixture Person ${String(number)}`,
    party: null,
    partyLabel: {
      kind: 'unknown',
      key: null,
      name: null,
      lines: [],
      sourceUrl: null,
      asOf: null,
      stale: false,
      conflict: false,
    },
    photo: null,
    photoCredit: null,
    claimed: false,
    rosterOnly: false,
    retiredAt: null,
    viewer: { following: false },
    ...overrides,
  };
}

const AMES = fixtureUser({ id: FIXTURE_AMES_ID, viewer: { following: true } });
const BELL = fixtureUser({
  id: FIXTURE_BELL_ID,
  handle: 'test_bell',
  name: 'Bell Fixture',
  avatar: null,
});
const DIAZ = fixtureUser({ id: FIXTURE_DIAZ_ID, handle: 'test_diaz', name: 'Diaz Fixture' });
const EVANS = fixtureUser({
  id: fid(301),
  handle: 'test_evans',
  name: 'Evans Fixture',
  avatar: null,
});
const FORD = fixtureUser({ id: fid(302), handle: 'test_ford', name: 'Ford Fixture' });
const GRAY = fixtureUser({ id: fid(303), handle: 'test_gray', name: 'Gray Fixture', avatar: null });
const VIEWER: UserSummary = {
  id: VIEWER_ID,
  handle: 'test_fixture',
  name: 'Fixture Person',
  avatar: null,
  claimedPerson: null,
  viewer: { following: false },
};

// Posts.

const PHOTO_POST = fixturePost({
  id: fid(101),
  author: AMES,
  media: [fixturePhotoMedia(0), fixturePhotoMedia(1), fixturePhotoMedia(2)],
  mediaCount: 3,
  counts: { likes: 24, comments: 5, reposts: 1 },
});
const TAGGING_POST = fixturePost({
  id: fid(102),
  author: BELL,
  caption: 'A fixture caption that tags the viewer, about the county budget hearing.',
  media: [fixturePhotoMedia(1)],
  tags: [
    {
      targetType: 'user',
      id: VIEWER_ID,
      label: 'test_fixture',
      slug: null,
      handle: 'test_fixture',
    },
  ],
});
const REPOSTED_POST = fixturePost({
  id: fid(103),
  author: DIAZ,
  caption: 'A fixture caption on a post three people reposted.',
  media: [fixturePhotoMedia(3)],
  counts: { likes: 41, comments: 9, reposts: 3 },
});
const SHARE_POST = fixturePost({
  id: fid(104),
  kind: 'office_share',
  author: EVANS,
  caption: 'A fixture note on why this seat matters.',
  media: [],
  mediaCount: 0,
  sharedOffice: COUNCIL,
});
const VIDEO_POST = fixturePost({
  id: fid(105),
  author: FORD,
  caption: 'A fixture caption under a short clip.',
  media: [fixtureVideoMedia()],
});
const REPOSTED_POST_2 = fixturePost({
  id: fid(106),
  author: GRAY,
  caption: 'A fixture caption on another reposted post.',
  media: [fixturePhotoMedia(2)],
  counts: { likes: 17, comments: 2, reposts: 3 },
});
const SHARE_POST_2 = fixturePost({
  id: fid(107),
  kind: 'office_share',
  author: DIAZ,
  caption: 'A fixture note: filing is open and nobody has filed yet.',
  media: [],
  mediaCount: 0,
  sharedOffice: UTILITY,
});

// Results, elections and candidacies.

function result(number: number, overrides: Partial<ResultView> = {}): ResultView {
  return {
    id: fid(400 + number),
    electionDate: '2024-11-05',
    kind: 'general',
    party: null,
    seat: null,
    turnoutClass: 'presidential_general',
    totalVotes: 4150,
    turnoutPct: null,
    winnerVotes: 2340,
    marginVotes: 530,
    contested: true,
    candidates: null,
    certified: true,
    sourceUrl: 'https://example.test/fixture-county/results-2024',
    checkedAt: '2026-11-09T15:00:00.000Z',
    retention: null,
    ...overrides,
  };
}

function electionOf(number: number, summary: OfficeSummary, deadline: string): ElectionView {
  return {
    id: fid(500 + number),
    officeId: summary.id,
    electionDate: '2027-04-06',
    electionDateMeta: null,
    kind: 'general',
    party: null,
    turnoutClass: 'spring_local',
    filingOpens: '2026-10-01',
    filingDeadline: { date: deadline, time: null, timezone: 'America/New_York' },
    petitionDue: null,
    deadlineBasis: 'scraped',
    deadlineConflict: null,
    filingStatus: 'open',
    tracks: [],
    candidatesCount: 1,
  };
}

function candidacyOf(number: number, summary: OfficeSummary, who: PersonSummary): CandidacyView {
  return {
    id: fid(600 + number),
    person: who,
    office: {
      id: summary.id,
      slug: summary.slug,
      title: summary.title,
      state: summary.state,
      jurisdictionName: summary.jurisdiction.name,
      retiredAt: null,
    },
    electionId: fid(500 + number),
    electionDate: '2027-04-06',
    electionKind: 'general',
    electionParty: null,
    party: null,
    partyLabel: who.partyLabel,
    status: 'filed',
    statusHistory: [
      {
        status: 'filed',
        on: '2026-11-12',
        dayKnown: true,
        sourceUrl: 'https://example.test/fixture-county/filings',
      },
    ],
    filedOn: '2026-11-12',
    sourceUrl: 'https://example.test/fixture-county/filings',
    campaignLinks: [],
  };
}

// Feed items, one factory per card type.

function postItem(post: PostView, reason: FeedReasonView): Variant<'post'> {
  return { ...common(`post:${post.id}`, reason), type: 'post', post };
}

function shareItem(
  number: number,
  shared: SharedThing,
  author: UserSummary,
  caption: string | null,
): Variant<'share'> {
  const post = fixtureSharePost(fid(number), shared, { author, caption });
  return {
    ...common(`share:${post.id}`, followsUser(author.name ?? author.handle)),
    type: 'share',
    post,
  };
}

function repostItem(
  number: number,
  original: PostView,
  reposters: readonly UserSummary[],
): Variant<'repost'> {
  return {
    ...common(`post:${original.id}`, followsUser(reposters[0]?.name ?? '')),
    type: 'repost',
    original,
    reposts: reposters.map((author, index) => ({
      id: fid(700 + number * 10 + index),
      author,
      note: null,
      createdAt: '2026-11-14T12:00:00.000Z',
    })),
    repostCount: reposters.length,
  };
}

function officeShareItem(post: PostView): Variant<'office_share'> {
  return {
    ...common(`share:${post.id}`, followsUser(post.author.name ?? post.author.handle)),
    type: 'office_share',
    post,
  };
}

function runAgainstItem(
  summary: OfficeSummary,
  reason: FeedReasonView,
  featuredPerson: PersonSummary | null,
  lastResult: ResultView | null,
): Variant<'run_against'> {
  return {
    ...common(`office:${summary.id}`, reason),
    type: 'run_against',
    office: summary,
    featuredPerson,
    lastResult,
  };
}

function sleeperWinItem(summary: OfficeSummary, outcome: ResultView): Variant<'sleeper_win'> {
  return {
    ...common(`office:${summary.id}`, DISTRICT),
    type: 'sleeper_win',
    office: summary,
    sleeper: 'uncontested',
    result: outcome,
  };
}

function resultsItem(summary: OfficeSummary, outcome: ResultView): Variant<'results'> {
  return {
    ...common(`result:${outcome.id}`, DISTRICT),
    type: 'results',
    office: summary,
    result: outcome,
  };
}

function deadlineItem(
  number: number,
  summary: OfficeSummary,
  deadline: string,
): Variant<'deadline'> {
  const election = electionOf(number, summary, deadline);
  return {
    ...common(`deadline:${election.id}`, deadlineReason(summary)),
    type: 'deadline',
    office: summary,
    election,
    trigger: 'closing',
    pinned: true,
  };
}

function newFilingItem(
  number: number,
  summary: OfficeSummary,
  who: PersonSummary,
): Variant<'new_filing'> {
  const candidacy = candidacyOf(number, summary, who);
  return {
    ...common(`candidacy:${candidacy.id}`, DISTRICT),
    type: 'new_filing',
    office: summary,
    candidacy,
    filedCount: 2,
  };
}

function issueSpotlightItem(issueId: string, offices: OfficeSummary[]): Variant<'issue_spotlight'> {
  return {
    ...common(`spotlight:${issueId}`, ISSUE),
    type: 'issue_spotlight',
    issueId,
    scope: 'districts',
    offices,
  };
}

function paidOfficesItem(
  scope: 'districts' | 'nation',
  offices: OfficeSummary[],
): Variant<'paid_offices'> {
  return {
    ...common(`paid:${scope}`, scope === 'nation' ? POPULAR : DISTRICT),
    type: 'paid_offices',
    scope,
    thresholdCents: 2_000_000,
    offices,
  };
}

function nationwideStoryItem(offices: OfficeSummary[]): Variant<'nationwide_story'> {
  return {
    ...common('story:school-board:2027', POPULAR),
    type: 'nationwide_story',
    officeType: {
      id: 'school-board',
      name: 'School Board',
      level: 'local',
      illustration: 'school-board',
      electorate: 'public',
    },
    electionYear: 2027,
    states: ['ZZ'],
    offices,
    seatsUp: 412,
    unfiledSeats: 96,
  };
}

function suggestedFollowsItem(suggestions: SuggestionView[]): Variant<'suggested_follows'> {
  return { ...common('suggestions', SUGGESTIONS_REASON), type: 'suggested_follows', suggestions };
}

function setLocationItem(): Variant<'set_location'> {
  return { ...common('set_location', SET_LOCATION_REASON), type: 'set_location' };
}

function confirmDistrictsItem(): Variant<'confirm_districts'> {
  return { ...common('confirm_districts', SET_LOCATION_REASON), type: 'confirm_districts' };
}

function userSuggestion(
  user: UserSummary,
  reason: Extract<SuggestionView, { targetType: 'user' }>['reason'],
): SuggestionView {
  return { targetType: 'user', reason, reasonLabelKey: `feed:suggestion.${reason}`, user };
}

function personSuggestion(
  who: PersonSummary,
  reason: Extract<SuggestionView, { targetType: 'person' }>['reason'],
): SuggestionView {
  return { targetType: 'person', reason, reasonLabelKey: `feed:suggestion.${reason}`, person: who };
}

function officeSuggestionView(summary: OfficeSummary): SuggestionView {
  return {
    targetType: 'office',
    reason: 'similar_office',
    reasonLabelKey: 'feed:suggestion.similarOffice',
    office: summary,
  };
}

// The repost dialog, closed.
const REPOST_CLOSED: RepostFlow = {
  target: null,
  status: 'idle',
  errorCode: null,
  notice: null,
  onOpen: noop,
  onConfirm: noop,
  onClose: noop,
};

/** The share menu, open with these items and extra items, every callback a no-op. */
function openShareMenu(
  items: HomeData['shareMenu']['items'],
  extraIds: readonly HomeData['shareMenu']['extraItems'][number]['id'][],
): HomeData['shareMenu'] {
  return {
    open: true,
    items,
    extraItems: extraIds.map((id) => ({ id, onSelect: noop })),
    notice: null,
    onSelect: noop,
    onClose: noop,
  };
}

// The binders with every effect a no-op.

const NOOP_TOGGLES: FeedToggles = {
  toggleOfficeFollow: noop,
  toggleOfficeBookmark: noop,
  toggleLike: noop,
  toggleUserFollow: noop,
  togglePersonFollow: noop,
  markRunning: noop,
};

const DEVICE_IDLE: Device = { supported: true, status: 'idle', failure: null };

function bindersFor(device: Device = DEVICE_IDLE): HomeBinders {
  return createHomeBinders({
    viewerId: VIEWER_ID,
    toggles: NOOP_TOGGLES,
    record: noop,
    open: noop,
    navigate: noop,
    runOffice: noop,
    share: noop,
    openRepost: noop,
    undoRepost: noop,
    openWhy: noop,
    hide: noop,
    report: fixtureReportFlow(),
    block: fixtureBlockFlow(),
    removeTag: noop,
    askDelete: noop,
    prompt: { device, onUseDevice: noop },
  });
}

const BINDERS = bindersFor();

// The feeds.

const RUN_AGAINST = runAgainstItem(TREASURER, DISTRICT, person(1), result(1));
const TAGGING = postItem(TAGGING_POST, followsUser('Bell Fixture'));

const FEED_ITEMS: readonly FeedItem[] = [
  postItem(PHOTO_POST, followsUser('Ames Fixture')),
  RUN_AGAINST,
  TAGGING,
  // The one card of this feed that shows who holds the office.
  deadlineItem(1, { ...CLERK, featuredOfficeholder: person(5) }, '2026-11-24'),
  issueSpotlightItem('property-taxes', [COMMISSION, ASSESSOR, WATER, SCHOOL]),
  sleeperWinItem(
    SHERIFF,
    result(2, { totalVotes: 3900, winnerVotes: 3900, marginVotes: null, contested: false }),
  ),
  repostItem(1, REPOSTED_POST, [EVANS, FORD, GRAY]),
  officeShareItem(SHARE_POST),
  newFilingItem(1, SOIL, person(3)),
];

const ASIDE_SUGGESTIONS = suggestionEntriesFor(
  [
    userSuggestion(BELL, 'co_follow'),
    userSuggestion(EVANS, 'posts_in_district'),
    personSuggestion(person(2), 'candidate_in_district'),
  ],
  NO_BLOCKS,
  BINDERS,
  null,
);

const ASIDE: NonNullable<HomeData['aside']> = {
  deadlines: DEADLINE_OFFICES.map((each) => ({ office: each, href: `/office/${each.slug}` })),
  suggestions: ASIDE_SUGGESTIONS,
  showGetAppCard: false,
};

function itemsOf(feed: readonly FeedItem[], binders: HomeBinders = BINDERS): HomeItem[] {
  return buildHomeItems(placed(feed), VIEWER_ID, NO_BLOCKS, binders);
}

function dataOf(feed: readonly FeedItem[], binders: HomeBinders = BINDERS): HomeData {
  return {
    kind: 'feed',
    items: itemsOf(feed, binders),
    listStatus: 'ready',
    endOfFeed: false,
    snapshotId: SNAPSHOT_ID,
    staleSnapshot: false,
    viewerIssueIds: ['property-taxes', 'schools'],
    unreadMessages: 0,
    messagesHref: '/messages',
    muted: true,
    why: null,
    aside: ASIDE,
    report: fixtureReportFlow(),
    block: fixtureBlockFlow(),
    shareItemId: null,
    shareMenu: fixtureShareMenu(),
    onRefresh: noop,
    onEndReached: noop,
    onRetryMore: noop,
    onVisibleChange: noop,
    onToggleMute: noop,
    onCloseWhy: noop,
    upload: null,
    postedSeq: 0,
    ownNewPosts: [],
    toast: null,
    openMenuItemId: null,
    deletePost: null,
    onOpenMenu: noop,
    onCloseMenu: noop,
    onConfirmDelete: noop,
    onCancelDelete: noop,
    onLoadNewer: noop,
    onOpenItem: noop,
    repostFlow: REPOST_CLOSED,
  };
}

function ready(data: HomeData): Ready {
  return { status: 'ready', data, refreshing: false, stale: false };
}

const FEED_DATA = dataOf(FEED_ITEMS);

/** homeFeed's data with some members changed. */
function feedWith(changes: Partial<HomeData>): Ready {
  return ready({ ...FEED_DATA, ...changes });
}

/** The named kind first, then homeFeed's items. */
function kindFirst(first: FeedItem): Ready {
  return ready(dataOf([first, ...FEED_ITEMS]));
}

/** The item id of the item at `position` of a feed built by `placed`. */
function itemIdAt(position: number): string {
  return `${SNAPSHOT_ID}:${String(position)}`;
}

// The viewer's own post, made in this session.

function ownPost(status: PostView['status']): PostView {
  return fixturePost({
    id: fid(110),
    author: VIEWER,
    status,
    media: [fixturePhotoMedia(0)],
    counts: { likes: 0, comments: 0, reposts: 0 },
    viewer: { liked: false, reposted: false, isAuthor: true },
  });
}

function withOwnPost(status: PostView['status']): Ready {
  return feedWith({ ownNewPosts: [BINDERS.post(ownPost(status), null)] });
}

function withUpload(upload: PostUploadViewModel): Ready {
  return feedWith({ upload });
}

const NO_LOCATION_ITEMS: readonly FeedItem[] = [
  setLocationItem(),
  nationwideStoryItem([SCHOOL, SCHOOL_2, COLLEGE]),
  paidOfficesItem('nation', [UTILITY, TREASURER, SHERIFF]),
  runAgainstItem(COMMISSION_4, POPULAR, null, null),
];

/** An office of Fixture County, in Wren County of the invented reference set. */
function inWrenCounty(summary: OfficeSummary): OfficeSummary {
  return {
    ...summary,
    jurisdiction: { ...summary.jurisdiction, name: 'Wren County' },
    district: { ...summary.district, name: 'Wren County' },
  };
}

const IN_WREN_COUNTY = reasonOf('district', 'feed:why.district', { place: 'Wren County' });

// The count, the range and the deadline `officeReady` shows for the same office.
const WREN_TREASURER: OfficeSummary = {
  ...inWrenCounty(TREASURER),
  filingDeadline: { date: '2026-11-27', time: '17:00', timezone: 'America/New_York' },
  votesToWin: 2100,
  votesLow: 1050,
  votesHigh: 3150,
  votesEstimated: true,
};

const STORE_ITEMS: readonly FeedItem[] = [
  runAgainstItem(
    WREN_TREASURER,
    IN_WREN_COUNTY,
    person(12, { slug: 'carol-wynn', name: 'Carol Wynn' }),
    result(1),
  ),
  deadlineItem(1, inWrenCounty(CLERK), '2026-11-24'),
  issueSpotlightItem('property-taxes', [COMMISSION, ASSESSOR, WATER, SCHOOL].map(inWrenCounty)),
  {
    ...newFilingItem(
      1,
      inWrenCounty(SOIL),
      person(13, { slug: 'dana-okafor', name: 'Dana Okafor' }),
    ),
    reason: IN_WREN_COUNTY,
  },
];

const OWN_FIRST_POST = fixturePost({
  ...PHOTO_POST,
  author: VIEWER,
  viewer: { liked: false, reposted: false, isAuthor: true },
});

// The states.

export const homeLoading = { status: 'loading' } satisfies HomeViewModel;

export const homeFeed = ready(FEED_DATA) satisfies HomeViewModel;

// DS-store-assets: homeFeed led by its cards, in Wren County, without the posts whose photos and
// avatars are test patterns, and with the treasurer's votes to win known.
export const homeFeedStore = ready(dataOf(STORE_ITEMS)) satisfies HomeViewModel;

export const homeNoLocation = ready({
  ...dataOf(NO_LOCATION_ITEMS),
  aside: { ...ASIDE, deadlines: [] },
}) satisfies HomeViewModel;

export const homeNoFollows = ready(
  dataOf([
    runAgainstItem(TREASURER, DISTRICT, person(1), result(1)),
    deadlineItem(1, CLERK, '2026-11-24'),
    suggestedFollowsItem([
      userSuggestion(EVANS, 'declared_in_district'),
      personSuggestion(person(2), 'candidate_in_district'),
      personSuggestion(person(4), 'candidate_on_issue'),
    ]),
    issueSpotlightItem('property-taxes', [COMMISSION, ASSESSOR, WATER, SCHOOL]),
    sleeperWinItem(
      SHERIFF,
      result(2, { totalVotes: 3900, winnerVotes: 3900, marginVotes: null, contested: false }),
    ),
  ]),
) satisfies HomeViewModel;

export const homeConfirmDistricts = kindFirst(confirmDistrictsItem()) satisfies HomeViewModel;

export const homeEnd = ready({
  ...dataOf(FEED_ITEMS.slice(0, 3)),
  listStatus: 'end',
  endOfFeed: true,
}) satisfies HomeViewModel;

export const homeLoadingMore = ready({
  ...dataOf(FEED_ITEMS.slice(0, 2)),
  listStatus: 'loadingMore',
}) satisfies HomeViewModel;

export const homeMoreFailed = ready({
  ...dataOf(FEED_ITEMS.slice(0, 2)),
  listStatus: 'moreFailed',
}) satisfies HomeViewModel;

export const homeOffline = { ...homeFeed, stale: true } satisfies HomeViewModel;

export const homeOfflineEmpty = { status: 'offline', onRetry: noop } satisfies HomeViewModel;

export const homeError = {
  status: 'error',
  code: 'internal',
  onRetry: noop,
} satisfies HomeViewModel;

/** What the people one follows shared: a vote, a period's money, a person, and a vote being checked. */
export const homeShares = ready(
  dataOf([
    shareItem(120, sharedVote, BELL, 'This is the bridge on my way to work.'),
    shareItem(121, sharedMoney, DIAZ, null),
    shareItem(122, sharedPerson, EVANS, 'She answers every letter.'),
    shareItem(123, sharedHeld, FORD, null),
    ...FEED_ITEMS,
  ]),
) satisfies HomeViewModel;

export const homePostStates = withOwnPost('processing') satisfies HomeViewModel;

export const homeAllUnknown = kindFirst(
  runAgainstItem(ALL_UNKNOWN, DISTRICT, null, null),
) satisfies HomeViewModel;

// homeFeed with every name, place, handle, caption and figure at its longest.

/** A figure at its longest where the office has one; a value not known stays not known. */
function longFigure(value: number | null, long: number): number | null {
  return value === null ? null : long;
}

/** The office with every name and figure a card draws of it at its longest. */
function longOffice(office: OfficeSummary): OfficeSummary {
  return {
    ...office,
    title: LONG_TEXT.officeTitle,
    jurisdiction: { ...office.jurisdiction, name: LONG_TEXT.placeName },
    district: { ...office.district, name: LONG_TEXT.placeName },
    payAnnualCents: longFigure(office.payAnnualCents, LONG_NUMBERS.moneyCents),
    payAmountCents: longFigure(office.payAmountCents, LONG_NUMBERS.moneyCents),
    payMaxCents: longFigure(office.payMaxCents, LONG_NUMBERS.moneyCents),
    payMaxAnnualCents: longFigure(office.payMaxAnnualCents, LONG_NUMBERS.moneyCents),
    paySort: {
      ...office.paySort,
      cents: longFigure(office.paySort.cents, LONG_NUMBERS.moneyCents),
    },
    filingFeeCents: longFigure(office.filingFeeCents, LONG_NUMBERS.moneyCents),
    costToRunCents: longFigure(office.costToRunCents, LONG_NUMBERS.moneyCents),
    votesToWin: longFigure(office.votesToWin, LONG_NUMBERS.votes),
    votesLow: longFigure(office.votesLow, LONG_NUMBERS.votes),
    votesHigh: longFigure(office.votesHigh, LONG_NUMBERS.votes),
  };
}

/** The user with a name and a handle at their limits. */
function longUser(user: UserSummary): UserSummary {
  return { ...user, name: LONG_TEXT.personName, handle: LONG_TEXT.handle };
}

/** The post with its author, caption and counts at their longest. */
function longPost(value: PostView): PostView {
  return {
    ...value,
    author: longUser(value.author),
    caption: LONG_TEXT.caption,
    counts: {
      likes: LONG_NUMBERS.count,
      comments: LONG_NUMBERS.count,
      reposts: LONG_NUMBERS.count,
    },
    tags: value.tags.map((tag) => ({
      ...tag,
      label: LONG_TEXT.handle,
      handle: LONG_TEXT.handle,
    })),
    sharedOffice: value.sharedOffice === null ? null : longOffice(value.sharedOffice),
  };
}

function longPerson(who: PersonSummary): PersonSummary {
  return { ...who, name: LONG_TEXT.personName };
}

function longResult(outcome: ResultView): ResultView {
  return {
    ...outcome,
    totalVotes: longFigure(outcome.totalVotes, LONG_NUMBERS.votes),
    winnerVotes: longFigure(outcome.winnerVotes, LONG_NUMBERS.votes),
    marginVotes: longFigure(outcome.marginVotes, LONG_NUMBERS.votes),
  };
}

/** The item with the names in its reason at their longest. */
function withLongReason<T extends FeedItem>(item: T): T {
  const { params } = item.reason;
  return {
    ...item,
    reason: {
      ...item.reason,
      params: {
        ...params,
        name: params.name === null ? null : LONG_TEXT.personName,
        office: params.office === null ? null : LONG_TEXT.officeTitle,
        place: params.place === null ? null : LONG_TEXT.placeName,
      },
    },
  };
}

const LONG_ITEMS: readonly FeedItem[] = [
  postItem(longPost(PHOTO_POST), followsUser(LONG_TEXT.personName)),
  runAgainstItem(longOffice(TREASURER), DISTRICT, longPerson(person(1)), longResult(result(1))),
  postItem(longPost(TAGGING_POST), followsUser(LONG_TEXT.personName)),
  deadlineItem(1, longOffice(CLERK), '2026-11-24'),
  issueSpotlightItem('property-taxes', [COMMISSION, ASSESSOR, WATER, SCHOOL].map(longOffice)),
  sleeperWinItem(
    longOffice(SHERIFF),
    longResult(
      result(2, { totalVotes: 3900, winnerVotes: 3900, marginVotes: null, contested: false }),
    ),
  ),
  repostItem(1, longPost(REPOSTED_POST), [EVANS, FORD, GRAY].map(longUser)),
  officeShareItem(longPost(SHARE_POST)),
  newFilingItem(1, longOffice(SOIL), longPerson(person(3))),
].map(withLongReason);

export const homeLongText = ready({
  ...dataOf(LONG_ITEMS),
  unreadMessages: LONG_NUMBERS.count,
  aside: {
    ...ASIDE,
    deadlines: DEADLINE_OFFICES.map((each) => ({
      office: longOffice(each),
      href: `/office/${each.slug}`,
    })),
    suggestions: suggestionEntriesFor(
      [
        userSuggestion(longUser(BELL), 'co_follow'),
        userSuggestion(longUser(EVANS), 'posts_in_district'),
        personSuggestion(longPerson(person(2)), 'candidate_in_district'),
      ],
      NO_BLOCKS,
      BINDERS,
      null,
    ),
  },
}) satisfies HomeViewModel;

export const homeWhyOpen = feedWith({
  why: {
    itemId: itemIdAt(1),
    reason: DISTRICT,
    personalizeHref: '/settings/privacy',
    onHide: noop,
  },
}) satisfies HomeViewModel;

export const homeMenuOpen = feedWith({ openMenuItemId: itemIdAt(2) }) satisfies HomeViewModel;

// A feed with no poster: the right column leads with its featured card.
export const homeExpandedAside = feedWith({
  items: FEED_DATA.items.filter(
    ({ item }) => item.type !== 'sleeper_win' && item.type !== 'results',
  ),
}) satisfies HomeViewModel;

export const homeExpandedAsideLoading = feedWith({
  aside: { deadlines: 'loading', suggestions: 'loading', showGetAppCard: false },
}) satisfies HomeViewModel;

export const homeItemVideo = kindFirst(
  postItem(VIDEO_POST, followsUser('Ford Fixture')),
) satisfies HomeViewModel;

export const homeItemRepost = kindFirst(
  repostItem(2, REPOSTED_POST_2, [AMES, BELL, DIAZ]),
) satisfies HomeViewModel;

export const homeItemOfficeShare = kindFirst(officeShareItem(SHARE_POST_2)) satisfies HomeViewModel;

export const homeItemRunAgainst = kindFirst(
  runAgainstItem(
    COMMISSION_4,
    DISTRICT,
    person(5),
    result(3, { totalVotes: 8800, winnerVotes: 4610, marginVotes: 420 }),
  ),
) satisfies HomeViewModel;

export const homeItemSleeperWin = kindFirst(
  sleeperWinItem(
    SHERIFF_2,
    result(4, { totalVotes: 2700, winnerVotes: 2700, marginVotes: null, contested: false }),
  ),
) satisfies HomeViewModel;

export const homeItemResults = kindFirst(
  resultsItem(
    CLERK_2,
    result(5, {
      electionDate: '2026-11-03',
      turnoutClass: 'midterm_general',
      totalVotes: 4150,
      winnerVotes: 2210,
      marginVotes: 270,
      candidates: [
        { name: 'Fixture Person 6', party: null, votes: 2210, winner: true },
        { name: 'Fixture Person 7', party: null, votes: 1940, winner: false },
      ],
    }),
  ),
) satisfies HomeViewModel;

export const homeItemDeadline = kindFirst(
  deadlineItem(2, ASSESSOR_2, '2026-11-20'),
) satisfies HomeViewModel;

const NEW_FILING = newFilingItem(2, SCHOOL_2, person(8));

export const homeItemNewFiling = kindFirst(NEW_FILING) satisfies HomeViewModel;

/** homeItemNewFiling's data with some members changed. */
function newFilingWith(changes: Partial<HomeData>): Ready {
  return ready({ ...homeItemNewFiling.data, ...changes });
}

// The new filing's menu: Share, Why, Not interested and Report.
export const homeNewFilingMenu = newFilingWith({
  openMenuItemId: itemIdAt(0),
}) satisfies HomeViewModel;

// The report sheet open on the new filing's candidacy.
export const homeNewFilingReport = newFilingWith({
  openMenuItemId: null,
  report: fixtureReportFlow({
    target: { type: 'candidacy', id: NEW_FILING.candidacy.id },
    status: 'idle',
  }),
}) satisfies HomeViewModel;

export const homeItemIssueSpotlight = kindFirst(
  issueSpotlightItem('schools', [SCHOOL, SCHOOL_2, COLLEGE, COUNCIL]),
) satisfies HomeViewModel;

export const homeItemPaidOffices = kindFirst(
  paidOfficesItem('districts', [TREASURER, UTILITY, SHERIFF, COUNCIL]),
) satisfies HomeViewModel;

export const homeItemNationwideStory = kindFirst(
  nationwideStoryItem([SCHOOL, SCHOOL_2, COLLEGE]),
) satisfies HomeViewModel;

export const homeItemSuggestions = kindFirst(
  suggestedFollowsItem([
    userSuggestion(GRAY, 'co_follow'),
    personSuggestion(person(9), 'candidate_in_district'),
    personSuggestion(person(10, { rosterOnly: true }), 'candidate_on_issue'),
  ]),
) satisfies HomeViewModel;

// Suggested candidates, followed from the module and the right column.

/** A filed candidate the server suggests, named and linked by kebab-case slug. */
function candidate(number: number, name: string, overrides: Partial<PersonSummary> = {}) {
  return person(number, { name, slug: name.toLowerCase().replaceAll(' ', '-'), ...overrides });
}

const CANDIDATE_PHOTO: NonNullable<PersonSummary['photo']> = {
  kind: 'image',
  key: 'fixtures/fixture-candidate-lee.jpg',
  url: '/dev-fixtures/photo-1x1.jpg',
  width: 1080,
  height: 1080,
  blurhash: null,
  thumb: null,
  poster: null,
  durationMs: null,
};

const CANDIDATE_SUGGESTIONS: readonly SuggestionView[] = [
  personSuggestion(
    candidate(21, 'Fixture Candidate Lee', { photo: CANDIDATE_PHOTO }),
    'candidate_in_district',
  ),
  personSuggestion(
    candidate(22, 'Fixture Candidate Ortiz', { viewer: { following: true } }),
    'candidate_on_issue',
  ),
  personSuggestion(candidate(23, 'Fixture Candidate Park'), 'candidate_in_district'),
];

export const homeSuggestionsPerson = ready({
  ...dataOf([suggestedFollowsItem([...CANDIDATE_SUGGESTIONS]), ...FEED_ITEMS]),
  aside: {
    ...ASIDE,
    suggestions: suggestionEntriesFor(CANDIDATE_SUGGESTIONS, NO_BLOCKS, BINDERS, null),
  },
}) satisfies HomeViewModel;

// Suggested offices, like the ones the viewer follows or bookmarks: each of its own type, with the
// base office's Ease and Impact, in invented places.

/** A suggested office numbered `number`, titled `title`, in the invented place `place`. */
function suggestedOffice(
  number: number,
  title: string,
  officeTypeId: string,
  place: { id: string; name: string },
  following: boolean,
): OfficeSummary {
  return {
    ...TREASURER,
    id: fid(number),
    slug: `zz-${place.name.toLowerCase().replaceAll(' ', '-')}-${title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/-$/, '')}`,
    title,
    officeTypeId,
    jurisdiction: { ...TREASURER.jurisdiction, id: place.id, name: place.name },
    district: { ...TREASURER.district, name: place.name },
    viewer: { ...TREASURER.viewer, following },
  };
}

const SECOND_COUNTY = { id: fid(51), name: 'Fixture Second County' };
const FAR_COUNTY = { id: fid(52), name: 'Fixture Far County' };
const FIXTURE_COUNTY = { id: TREASURER.jurisdiction.id, name: TREASURER.jurisdiction.name };

const SUGGESTED_OFFICE_A = suggestedOffice(
  41,
  'Fixture Town Council',
  'city-council',
  SECOND_COUNTY,
  false,
);
const SUGGESTED_OFFICE_LONG = suggestedOffice(
  42,
  'Fixture Soil and Water Conservation District Supervisor',
  'soil-water-conservation-board',
  FAR_COUNTY,
  false,
);
const SUGGESTED_OFFICE_FOLLOWED = suggestedOffice(
  43,
  'Fixture Board of Education',
  'school-board',
  FIXTURE_COUNTY,
  true,
);

export const homeFeedOfficeSuggestion = kindFirst(
  suggestedFollowsItem([
    officeSuggestionView(SUGGESTED_OFFICE_A),
    userSuggestion(DIAZ, 'co_follow'),
    personSuggestion(person(11), 'candidate_in_district'),
  ]),
) satisfies HomeViewModel;

export const homeExpandedAsideOffice = feedWith({
  aside: {
    deadlines: ASIDE.deadlines,
    suggestions: suggestionEntriesFor(
      [
        officeSuggestionView(SUGGESTED_OFFICE_LONG),
        officeSuggestionView(SUGGESTED_OFFICE_FOLLOWED),
        userSuggestion(FORD, 'co_follow'),
      ],
      NO_BLOCKS,
      BINDERS,
      null,
    ),
    showGetAppCard: false,
  },
}) satisfies HomeViewModel;

export const homeNewPosts = feedWith({ staleSnapshot: true }) satisfies HomeViewModel;

export const homeDeleteConfirm = ready({
  ...dataOf([postItem(OWN_FIRST_POST, POPULAR), ...FEED_ITEMS.slice(1)]),
  deletePost: { postId: OWN_FIRST_POST.id, status: 'idle', errorCode: null },
}) satisfies HomeViewModel;

export const homePromptLocating = ready({
  ...dataOf(NO_LOCATION_ITEMS, bindersFor({ supported: true, status: 'locating', failure: null })),
  aside: { ...ASIDE, deadlines: [] },
}) satisfies HomeViewModel;

export const homeToastHidden = feedWith({
  toast: { seq: 1, kind: 'hidden' },
}) satisfies HomeViewModel;

// The upload row and the viewer's new post, over homeFeed.

export const uploadPreparing = withUpload({
  status: 'preparing',
  fraction: 0.4,
  onDiscard: noop,
}) satisfies HomeViewModel;

// 2 of 3 files, 60% of the bytes.
export const uploadProgress = withUpload({
  status: 'uploading',
  current: 2,
  total: 3,
  sentBytes: 1_800_000,
  totalBytes: 3_000_000,
  onDiscard: noop,
}) satisfies HomeViewModel;

export const uploadFinishing = withUpload({
  status: 'finishing',
  onDiscard: noop,
}) satisfies HomeViewModel;

export const uploadFailed = withUpload({
  status: 'failed',
  failure: 'upload_failed',
  onRetry: noop,
  onEdit: null,
  onDiscard: noop,
}) satisfies HomeViewModel;

export const uploadRefused = withUpload({
  status: 'failed',
  failure: 'daily_limit_reached',
  onRetry: null,
  onEdit: noop,
  onDiscard: noop,
}) satisfies HomeViewModel;

export const postProcessing = withOwnPost('processing') satisfies HomeViewModel;

export const postHeld = withOwnPost('held') satisfies HomeViewModel;

export const postFailed = withOwnPost('failed') satisfies HomeViewModel;

// Reposts, office shares and the Messages badge.

export const homeMessagesUnread = feedWith({ unreadMessages: 3 }) satisfies HomeViewModel;

export const homeMessagesUnreadCapped = feedWith({ unreadMessages: 100 }) satisfies HomeViewModel;

export const homeRepostedByViewer = ready(
  dataOf([
    postItem(
      {
        ...PHOTO_POST,
        viewer: { ...PHOTO_POST.viewer, reposted: true },
        counts: { ...PHOTO_POST.counts, reposts: 12 },
      },
      followsUser('Ames Fixture'),
    ),
    // homeFeed's first item is this post.
    ...FEED_ITEMS.slice(1),
  ]),
) satisfies HomeViewModel;

export const homeRepostDialog = feedWith({
  repostFlow: { ...REPOST_CLOSED, target: { kind: 'post', postId: PHOTO_POST.id } },
}) satisfies HomeViewModel;

export const homeRepostDialogSending = feedWith({
  repostFlow: {
    ...REPOST_CLOSED,
    target: { kind: 'post', postId: PHOTO_POST.id },
    status: 'sending',
  },
}) satisfies HomeViewModel;

export const homeRepostDialogError = feedWith({
  repostFlow: {
    ...REPOST_CLOSED,
    target: { kind: 'post', postId: PHOTO_POST.id },
    status: 'error',
    errorCode: 'links_not_allowed',
  },
}) satisfies HomeViewModel;

export const homeOfficeShareDialog = feedWith({
  repostFlow: { ...REPOST_CLOSED, target: { kind: 'office', officeId: RUN_AGAINST.office.id } },
}) satisfies HomeViewModel;

export const homeShareMenuPost = feedWith({
  shareItemId: itemIdAt(0),
  shareMenu: openShareMenu(['shareLink'], ['repost', 'sendInMessage']),
}) satisfies HomeViewModel;

export const homeShareMenuOffice = feedWith({
  shareItemId: itemIdAt(1),
  shareMenu: openShareMenu(['shareImage', 'shareLink'], ['shareToFollowers', 'sendInMessage']),
}) satisfies HomeViewModel;
