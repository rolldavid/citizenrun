import type {
  CandidacyView,
  ElectionView,
  FeedItem,
  FeedPage,
  OfficeSummary,
  PersonSummary,
  PostView,
  ResultView,
  SuggestionView,
  UserSummary,
} from '@citizenrun/shared';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixturePost, fixtureUser } from '@/lib/view-models/__fixtures__/social';

import type { FeedInfiniteData } from './optimistic-feed';

// Feed items for the data hooks' tests: invented offices of Fixture County, ZZ, invented people
// and test_ users. Nothing here is a real place, office or person.

type Common = Pick<FeedItem, 'id' | 'key' | 'position' | 'snapshotId' | 'reason' | 'explore'>;
type Variant<T extends FeedItem['type']> = Extract<FeedItem, { type: T }>;

/** The snapshot every fixture page belongs to unless a test names another. */
export const FIXTURE_SNAPSHOT_ID = '00000000-0000-4000-8000-0000000000f0';

/** An invented id in the form the feed's ids take. */
export function fixtureFeedUuid(number: number): string {
  return `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
}

function common(position: number, key: string, snapshotId = FIXTURE_SNAPSHOT_ID): Common {
  return {
    id: `${snapshotId}:${String(position)}`,
    key,
    position,
    snapshotId,
    reason: {
      code: 'district',
      labelKey: 'feed:why.district',
      params: { name: null, office: null, place: 'Fixture County', state: null, issue: null },
    },
    explore: false,
  };
}

/** The fixture office numbered `number`, with its own id and slug. */
export function fixtureFeedOffice(
  number: number,
  overrides: Partial<OfficeSummary> = {},
): OfficeSummary {
  return fixtureOfficeSummary({
    id: fixtureFeedUuid(number),
    slug: `zz-fixture-county-office-${String(number)}`,
    lastResult: null,
    ...overrides,
  });
}

/** An invented person who is not followed. */
export function fixtureFeedPerson(number: number): PersonSummary {
  return {
    id: fixtureFeedUuid(number),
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
  };
}

/** A test_ user who is not followed. */
export function fixtureFeedUser(number: number): UserSummary {
  return fixtureUser({ id: fixtureFeedUuid(number), handle: `test_feed_${String(number)}` });
}

/** The fixture post with its own id: not liked, 12 likes. */
export function fixtureFeedPost(number: number, overrides: Partial<PostView> = {}): PostView {
  return fixturePost({ id: fixtureFeedUuid(number), ...overrides });
}

const RESULT: ResultView = {
  id: fixtureFeedUuid(401),
  electionDate: '2026-11-03',
  kind: 'general',
  party: null,
  seat: null,
  noVote: null,
  turnoutClass: 'midterm_general',
  totalVotes: 3900,
  turnoutPct: null,
  winnerVotes: 3900,
  marginVotes: null,
  contested: false,
  candidates: null,
  certified: true,
  sourceUrl: 'https://example.test/fixture-county/results',
  checkedAt: '2026-11-09T15:00:00.000Z',
  retention: null,
};

function electionOf(office: OfficeSummary): ElectionView {
  return {
    id: fixtureFeedUuid(801),
    officeId: office.id,
    electionDate: '2027-04-06',
    electionDateMeta: null,
    kind: 'general',
    party: null,
    turnoutClass: 'spring_local',
    filingOpens: '2026-10-01',
    filingDeadline: { date: '2027-03-05', time: null, timezone: 'America/New_York' },
    petitionDue: null,
    deadlineBasis: 'scraped',
    deadlineConflict: null,
    filingStatus: 'open',
    tracks: [],
    candidatesCount: 0,
  };
}

function candidacyOf(office: OfficeSummary, person: PersonSummary): CandidacyView {
  return {
    id: fixtureFeedUuid(601),
    person,
    office: {
      id: office.id,
      slug: office.slug,
      title: office.title,
      state: office.state,
      jurisdictionName: office.jurisdiction.name,
      retiredAt: null,
    },
    electionId: fixtureFeedUuid(801),
    electionDate: '2027-04-06',
    electionKind: 'general',
    electionParty: null,
    party: null,
    partyLabel: person.partyLabel,
    status: 'filed',
    statusHistory: [
      {
        status: 'filed',
        on: '2026-11-12',
        dayKnown: true,
        sourceUrl: 'https://example.test/filings',
      },
    ],
    filedOn: '2026-11-12',
    sourceUrl: 'https://example.test/filings',
    campaignLinks: [],
  };
}

export function runAgainstItem(
  position: number,
  office: OfficeSummary,
  featuredPerson: PersonSummary | null = null,
): Variant<'run_against'> {
  return {
    ...common(position, `office:${office.id}`),
    type: 'run_against',
    office,
    featuredPerson,
    lastResult: null,
  };
}

export function sleeperWinItem(position: number, office: OfficeSummary): Variant<'sleeper_win'> {
  return {
    ...common(position, `sleeper:${office.id}`),
    type: 'sleeper_win',
    office,
    sleeper: 'uncontested',
    result: RESULT,
  };
}

export function resultsItem(position: number, office: OfficeSummary): Variant<'results'> {
  return { ...common(position, `result:${office.id}`), type: 'results', office, result: RESULT };
}

export function deadlineItem(position: number, office: OfficeSummary): Variant<'deadline'> {
  return {
    ...common(position, `deadline:${office.id}`),
    type: 'deadline',
    office,
    election: electionOf(office),
    trigger: 'closing',
    pinned: false,
  };
}

export function newFilingItem(
  position: number,
  office: OfficeSummary,
  person: PersonSummary,
): Variant<'new_filing'> {
  return {
    ...common(position, `candidacy:${fixtureFeedUuid(601)}`),
    type: 'new_filing',
    office,
    candidacy: candidacyOf(office, person),
    filedCount: null,
  };
}

export function issueSpotlightItem(
  position: number,
  offices: OfficeSummary[],
): Variant<'issue_spotlight'> {
  return {
    ...common(position, `spotlight:property-taxes`),
    type: 'issue_spotlight',
    issueId: 'property-taxes',
    scope: 'districts',
    offices,
  };
}

export function paidOfficesItem(
  position: number,
  offices: OfficeSummary[],
): Variant<'paid_offices'> {
  return {
    ...common(position, `paid:districts`),
    type: 'paid_offices',
    scope: 'districts',
    thresholdCents: 1000000,
    offices,
  };
}

export function nationwideStoryItem(
  position: number,
  offices: OfficeSummary[],
): Variant<'nationwide_story'> {
  return {
    ...common(position, `story:county-treasurer:2027`),
    type: 'nationwide_story',
    officeType: {
      id: 'county-treasurer',
      name: 'County Treasurer',
      level: 'county',
      illustration: 'county-treasurer',
      electorate: 'public',
    },
    electionYear: 2027,
    states: ['ZZ'],
    offices,
    seatsUp: null,
    unfiledSeats: null,
  };
}

export function postItem(position: number, post: PostView): Variant<'post'> {
  return { ...common(position, `post:${post.id}`), type: 'post', post };
}

export function officeShareItem(position: number, post: PostView): Variant<'office_share'> {
  return { ...common(position, `post:${post.id}`), type: 'office_share', post };
}

export function repostItem(
  position: number,
  original: PostView,
  reposters: readonly UserSummary[],
): Variant<'repost'> {
  return {
    ...common(position, `repost:${original.id}`),
    type: 'repost',
    original,
    reposts: reposters.map((author, index) => ({
      id: fixtureFeedUuid(900 + index),
      author,
      note: null,
      createdAt: '2026-11-10T12:00:00.000Z',
    })),
    repostCount: reposters.length,
  };
}

export function suggestedFollowsItem(
  position: number,
  suggestions: SuggestionView[],
): Variant<'suggested_follows'> {
  return { ...common(position, 'suggestions'), type: 'suggested_follows', suggestions };
}

export function setLocationItem(position: number, snapshotId?: string): Variant<'set_location'> {
  return { ...common(position, 'prompt:set_location', snapshotId), type: 'set_location' };
}

export function userSuggestion(user: UserSummary): SuggestionView {
  return {
    targetType: 'user',
    reason: 'co_follow',
    reasonLabelKey: 'feed:suggest.co_follow',
    user,
  };
}

export function personSuggestion(person: PersonSummary): SuggestionView {
  return {
    targetType: 'person',
    reason: 'candidate_in_district',
    reasonLabelKey: 'feed:suggest.candidate_in_district',
    person,
  };
}

export function officeSuggestion(office: OfficeSummary): SuggestionView {
  return {
    targetType: 'office',
    reason: 'similar_office',
    reasonLabelKey: 'feed:suggest.similar_office',
    office,
  };
}

/** A page of the fixture snapshot holding `items`. */
export function fixtureFeedPage(
  items: FeedItem[],
  nextCursor: string | null = null,
  snapshotId = FIXTURE_SNAPSHOT_ID,
): FeedPage {
  return {
    items,
    nextCursor,
    snapshotId,
    snapshotCreatedAt: '2026-11-10T12:00:00.000Z',
    endOfFeed: false,
  };
}

/** The cached feed holding `pages`, each asked for by the cursor of the page before it. */
export function fixtureFeedData(pages: FeedPage[]): FeedInfiniteData {
  return {
    pages,
    pageParams: pages.map((_page, index) =>
      index === 0 ? undefined : (pages[index - 1]?.nextCursor ?? undefined),
    ),
  };
}
