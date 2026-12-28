import { localDateTimeIn } from '@citizenrun/shared';
import type { DeclarationView, Me, OfficeSummary } from '@citizenrun/shared';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureAvatar, fixtureMe, noop } from '@/lib/view-models/__fixtures__/common';
import type { OfficeActions, OfficeEntry, Paged } from '@/lib/view-models/common.types';
import { runStateFor } from '@/lib/view-models/run-state';

import { buildFollowerEntries } from './follow-list.build';
import { OWN_PROFILE_TABS, bookmarkEntry, runningEntry, supportersFor } from './own-profile.build';
import type { OwnProfileTab, OwnProfileViewModel, RunningEntry } from './own-profile.types';
import {
  FOLLOWER_USERS,
  gridCells,
  ownProfileOf,
  pagedOf,
  summaryOf,
} from './__fixtures__/profile-parts';

// Invented values for the own profile: offices titled Fixture in the state ZZ and an invented
// viewer. Every date is relative to the day the module loads in the fixtures' zone, so a deadline
// is never in the past by accident.

const ZONE = 'America/New_York';
const DAY_MS = 86_400_000;

/** The local date `dayOffset` days from today in the fixtures' zone, as YYYY-MM-DD. */
function fixtureDate(dayOffset: number): string {
  const [year, month, day] = localDateTimeIn(ZONE, new Date()).date.split('-').map(Number);
  const midnight = Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1);
  return new Date(midnight + dayOffset * DAY_MS).toISOString().slice(0, 10);
}

/** An instant at 15:00 UTC on the fixture day `dayOffset`; nothing reads its hour. */
function fixtureCreatedAt(dayOffset: number): string {
  return `${fixtureDate(dayOffset)}T15:00:00.000Z`;
}

function fixtureId(n: number): string {
  return `01890000-0000-7000-8000-${String(2100 + n).padStart(12, '0')}`;
}

type ReadyData = Extract<OwnProfileViewModel, { status: 'ready' }>['data'];

const VIEWER: Me = fixtureMe({
  handle: 'test_fixture',
  name: 'Fixture Person',
  bio: 'Night shift, day questions.',
  link: null,
});

function office(n: number, title: string, overrides: Partial<OfficeSummary> = {}): OfficeSummary {
  const slug = `zz-${title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')}`.slice(0, 80);
  return fixtureOfficeSummary({
    id: fixtureId(n),
    slug: `${slug}-${String(n)}`,
    title,
    ...overrides,
  });
}

function deadline(dayOffset: number): OfficeSummary['filingDeadline'] {
  return { date: fixtureDate(dayOffset), time: null, timezone: ZONE };
}

type DeclarationShape = Pick<DeclarationView, 'isPublic' | 'publicListed' | 'candidacyId'>;

function declaration(n: number, of: OfficeSummary, shape: DeclarationShape): DeclarationView {
  const id = fixtureId(40 + n);
  const isFiled = shape.candidacyId !== null;
  return {
    id,
    office: { ...of, viewer: { ...of.viewer, running: true, declarationId: id } },
    electionId: of.nextElection?.id ?? null,
    electionDate: of.nextElection?.electionDate ?? null,
    ballotLine: null,
    isPublic: shape.isPublic,
    nameInAlerts: false,
    announcedAt: shape.isPublic ? fixtureCreatedAt(-10) : null,
    hiddenAt: null,
    endedAt: null,
    candidacyId: shape.candidacyId,
    createdAt: fixtureCreatedAt(-12),
    stepsDone: isFiled ? 5 : 2,
    petition: null,
    filed: isFiled,
    publicListed: shape.publicListed,
  };
}

const PRIVATE_DECLARATION = declaration(
  1,
  office(1, 'Fixture County Treasurer', { filingStatus: 'open', filingDeadline: deadline(20) }),
  { isPublic: false, publicListed: false, candidacyId: null },
);
const PUBLIC_LISTED_DECLARATION = declaration(
  2,
  office(2, 'Fixture School Board Member', { filingStatus: 'open', filingDeadline: deadline(5) }),
  { isPublic: true, publicListed: true, candidacyId: null },
);
const PUBLIC_UNLISTED_DECLARATION = declaration(
  3,
  office(3, 'Fixture Water Board Director', {
    filingStatus: 'closed',
    filingDeadline: deadline(-20),
  }),
  { isPublic: true, publicListed: false, candidacyId: null },
);
const FILED_DECLARATION = declaration(
  4,
  office(4, 'Fixture City Council Member', { filingStatus: 'open', filingDeadline: deadline(40) }),
  { isPublic: true, publicListed: false, candidacyId: fixtureId(80) },
);

function paged<T>(items: readonly T[]): Paged<T> {
  return { items, status: 'end', onEndReached: noop, onRetryMore: noop };
}

function fixtureActions(of: OfficeSummary): OfficeActions {
  return {
    ...runStateFor(of, true),
    following: of.viewer.following,
    bookmarked: of.viewer.bookmarked,
    onRun: noop,
    onToggleFollow: noop,
    onToggleBookmark: noop,
  };
}

function bookmarked(of: OfficeSummary): OfficeEntry {
  const saved = { ...of, viewer: { ...of.viewer, bookmarked: true } };
  return bookmarkEntry(saved, fixtureActions(saved));
}

const BOOKMARKS: readonly OfficeEntry[] = [
  bookmarked(
    office(11, 'Fixture Library Trustee', { filingStatus: 'open', filingDeadline: deadline(3) }),
  ),
  bookmarked(
    office(12, 'Fixture Parks Commissioner', {
      filingStatus: 'not_open_yet',
      filingDeadline: deadline(60),
    }),
  ),
  bookmarked(
    office(13, 'Fixture Township Clerk', {
      filingStatus: 'dates_not_known',
      filingDeadline: null,
      nextElection: null,
    }),
  ),
  bookmarked(
    office(14, 'Fixture Drainage District Trustee', {
      filingStatus: 'closed',
      filingDeadline: deadline(-30),
      retiredAt: `${fixtureDate(-5)}T12:00:00.000Z`,
    }),
  ),
  bookmarked(
    office(15, 'Fixture Soil Conservation Supervisor', {
      filingStatus: 'open',
      filingDeadline: deadline(14),
    }),
  ),
  bookmarked(
    office(16, 'Fixture County Coroner', { filingStatus: 'open', filingDeadline: deadline(25) }),
  ),
  bookmarked(
    office(17, 'Fixture Fire District Commissioner', {
      filingStatus: 'open',
      filingDeadline: deadline(45),
    }),
  ),
];

const RUNNING: readonly RunningEntry[] = [
  PRIVATE_DECLARATION,
  PUBLIC_LISTED_DECLARATION,
  PUBLIC_UNLISTED_DECLARATION,
  FILED_DECLARATION,
].map(runningEntry);

/** The counts of the viewer's public profile in every fixture but the empty grid's. */
const COUNTS = { posts: 12, followers: 48, following: 31 };

function readyData(overrides: Partial<ReadyData> & { tab: OwnProfileTab }): ReadyData {
  const me = overrides.me ?? VIEWER;
  return {
    me,
    profile: ownProfileOf(me, COUNTS),
    tabs: OWN_PROFILE_TABS,
    posts: null,
    running: paged(RUNNING),
    supporters: null,
    claimed: null,
    bookmarks: paged(BOOKMARKS.slice(0, 2)),
    followList: null,
    editHref: '/settings/profile',
    settingsHref: '/settings',
    exploreHref: '/explore',
    createHref: '/create',
    onTabChange: noop,
    onOpenFollowers: noop,
    onOpenFollowing: noop,
    onRefresh: noop,
    ...overrides,
  };
}

function ready(data: ReadyData) {
  return { status: 'ready', data, refreshing: false, stale: false } as const;
}

export const ownProfileLoading = { status: 'loading' } as const satisfies OwnProfileViewModel;

export const ownProfileError = {
  status: 'error',
  code: 'unavailable',
  onRetry: noop,
} as const satisfies OwnProfileViewModel;

export const ownProfileOffline = {
  status: 'offline',
  onRetry: noop,
} as const satisfies OwnProfileViewModel;

export const ownProfileRunning = ready(readyData({ tab: 'running' })) satisfies OwnProfileViewModel;

export const ownProfileStale = {
  ...ownProfileRunning,
  stale: true,
} as const satisfies OwnProfileViewModel;

export const ownProfileRunningEmpty = ready(
  readyData({ tab: 'running', running: paged([]) }),
) satisfies OwnProfileViewModel;

// The same shape as ownProfileBookmarksGrid: C-MediaGrid chooses the form from its width (D-521).
export const ownProfileBookmarksRows = ready(
  readyData({ tab: 'bookmarks', bookmarks: paged(BOOKMARKS.slice(0, 2)) }),
) satisfies OwnProfileViewModel;

export const ownProfileBookmarksGrid = ready(
  readyData({ tab: 'bookmarks', bookmarks: paged(BOOKMARKS) }),
) satisfies OwnProfileViewModel;

export const ownProfileBookmarksEmpty = ready(
  readyData({ tab: 'bookmarks', bookmarks: paged([]) }),
) satisfies OwnProfileViewModel;

export const ownProfileNoPhotoNoName = ready(
  readyData({ tab: 'running', me: { ...VIEWER, name: null, avatar: null, bio: null } }),
) satisfies OwnProfileViewModel;

export const ownProfileAvatarPending = ready(
  readyData({ tab: 'running', me: { ...VIEWER, avatar: fixtureAvatar(), avatarPending: true } }),
) satisfies OwnProfileViewModel;

/** An office's facts when no source gives any of them. */
const UNKNOWN_FACTS = {
  completeness: null,
  partisan: null,
  payAnnualCents: null,
  payKind: null,
  payAmountCents: null,
  payPeriod: null,
  paySort: { cents: null, basis: null },
  hoursPerWeek: null,
  fitsDayJob: null,
  fullTime: null,
  filingFeeCents: null,
  ease: null,
  easeConfidence: null,
  impact: null,
  opportunity: null,
  overall: null,
  nextElection: null,
  filingDeadline: null,
  filingStatus: 'dates_not_known',
  headlineIssueId: null,
  issues: [],
  lastResult: null,
  fieldMeta: {},
} satisfies Partial<OfficeSummary>;

// Offices nobody has any fact of: the bookmarks open, and the running rows behind them.
export const ownProfileAllUnknown = ready(
  readyData({
    tab: 'bookmarks',
    running: paged(
      [
        declaration(7, office(7, 'Fixture County Surveyor', UNKNOWN_FACTS), {
          isPublic: false,
          publicListed: false,
          candidacyId: null,
        }),
      ].map(runningEntry),
    ),
    bookmarks: paged([
      bookmarked(office(18, 'Fixture Cemetery Trustee', UNKNOWN_FACTS)),
      bookmarked(office(19, 'Fixture Constable', UNKNOWN_FACTS)),
    ]),
  }),
) satisfies OwnProfileViewModel;

// 50, 160 and 120 characters; the link is the host and 60 characters.
const LONG_NAME = 'Fixture Persona With A Very Long Name For Wrapping';
const LONG_BIO =
  'Night shift nurse, day questions. Twelve years on this block, two kids at the corner school, and a running list of what the county board won’t answer in public.';
const LONG_LINK = `https://example.test/${'a-long-path-segment-'.repeat(3)}`;
const LONG_TITLE_A =
  'Fixture Regional Water Quality Control and Groundwater Management District Board of Directors, Seat Four, Lower Basin II';
const LONG_TITLE_B =
  'Fixture Consolidated Metropolitan Transit and Parking Authority Board Member, At-Large Seat B, Northern Service Area Two';

export const ownProfileLongText = ready(
  readyData({
    tab: 'running',
    me: { ...VIEWER, name: LONG_NAME, bio: LONG_BIO, link: LONG_LINK },
    running: paged(
      [
        declaration(
          5,
          office(5, LONG_TITLE_A, { filingStatus: 'open', filingDeadline: deadline(20) }),
          { isPublic: false, publicListed: false, candidacyId: null },
        ),
        declaration(
          6,
          office(6, LONG_TITLE_B, { filingStatus: 'open', filingDeadline: deadline(5) }),
          { isPublic: true, publicListed: true, candidacyId: null },
        ),
      ].map(runningEntry),
    ),
  }),
) satisfies OwnProfileViewModel;

export const ownProfilePosts = ready(
  readyData({ tab: 'posts', posts: pagedOf(gridCells(summaryOf(VIEWER), 12, { idBase: 200 })) }),
) satisfies OwnProfileViewModel;

export const ownProfilePostsEmpty = ready(
  readyData({
    tab: 'posts',
    profile: ownProfileOf(VIEWER, { ...COUNTS, posts: 0 }),
    posts: pagedOf([]),
    running: paged([]),
  }),
) satisfies OwnProfileViewModel;

export const ownProfileBioHeld = ready(
  readyData({ tab: 'running', me: { ...VIEWER, bioHeld: true } }),
) satisfies OwnProfileViewModel;

export const ownProfileFollowers = ready(
  readyData({
    tab: 'running',
    followList: {
      which: 'followers',
      list: pagedOf(
        buildFollowerEntries(FOLLOWER_USERS, { viewerId: VIEWER.id, onToggleFollow: noop }),
      ),
      capped: false,
      onClose: noop,
    },
  }),
) satisfies OwnProfileViewModel;

// The viewer owns the person Dana Okafor: the status tag and the link to the public page.
const CLAIMED_VIEWER: Me = { ...VIEWER, handle: 'test_dana', name: 'Dana Okafor' };

export const ownProfileClaimed = ready(
  readyData({
    tab: 'running',
    me: CLAIMED_VIEWER,
    profile: {
      ...ownProfileOf(CLAIMED_VIEWER, COUNTS),
      claimedPerson: { id: fixtureId(90), slug: 'dana-okafor' },
    },
    running: paged([runningEntry(FILED_DECLARATION)]),
    claimed: { href: '/c/dana-okafor', currentStatus: 'qualified' },
  }),
) satisfies OwnProfileViewModel;

// Three offers of help: one with its conversation, one a new pair, one from a claimed candidate.
const [AMES, CRUZ, DIAZ] = FOLLOWER_USERS;

export const ownProfileSupporters = ready(
  readyData({
    tab: 'running',
    supporters:
      AMES === undefined || CRUZ === undefined || DIAZ === undefined
        ? null
        : supportersFor(
            {
              items: [
                {
                  user: AMES,
                  offeredAt: '2027-04-12T15:00:00.000Z',
                  conversationId: fixtureId(91),
                },
                { user: DIAZ, offeredAt: '2027-04-11T15:00:00.000Z', conversationId: null },
                { user: CRUZ, offeredAt: '2027-04-10T15:00:00.000Z', conversationId: null },
              ],
              nextCursor: null,
            },
            true,
          ),
  }),
) satisfies OwnProfileViewModel;
