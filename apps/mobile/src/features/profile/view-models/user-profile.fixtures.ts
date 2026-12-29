import type { OfficeSummary, ProfileRunningEntry, UserProfile } from '@citizenrun/shared';

import {
  fixtureSharePost,
  sharedHeld,
  sharedMoney,
  sharedOffice,
  sharedPerson,
  sharedVote,
} from '@/ui/present/shared-thing.fixtures';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { FIXTURE_USER_ID, noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_NUMBERS, LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';
import {
  FIXTURE_BELL_ID,
  fixtureBlockFlow,
  fixtureItemMenu,
  fixtureReportFlow,
  fixtureShareMenu,
  fixtureUser,
} from '@/lib/view-models/__fixtures__/social';
import type { ReportTarget } from '@/lib/view-models/common.types';

import type { PublicPageChrome } from '@/features/nudges';

import { buildFollowerEntries, buildFollowingEntries } from './follow-list.build';
import {
  CLAIMED_PERSON,
  FOLLOWED_OFFICES,
  FOLLOWER_USERS,
  fixtureOfficeEntry,
  fixturePersonSummary,
  followingItems,
  gridCells,
  pagedOf,
  profileFixtureId,
} from './__fixtures__/profile-parts';
import type { FollowListViewModel, UserProfileViewModel } from './user-profile.types';

// SCR-u-handle's states. Bell Fixture (test_bell) is seen by another signed-in account unless a
// fixture says otherwise; every account and office is invented.

type ReadyData = Extract<UserProfileViewModel, { status: 'ready' }>['data'];

const BELL_SUMMARY = fixtureUser({
  id: FIXTURE_BELL_ID,
  handle: 'test_bell',
  name: 'Bell Fixture',
});

// 140 characters, with one link.
const BELL_BIO =
  'Fixture account for the profile screens. Notes on the county board, the schools and the parks, posted each week at https://example.test/bell';

const BELL: UserProfile = {
  ...BELL_SUMMARY,
  bio: BELL_BIO,
  link: 'https://example.test/bell',
  linkDomain: 'example.test',
  counts: { posts: 18, followers: 1204, following: 87 },
  running: [],
  isSelf: false,
  canMessage: false,
  help: null,
};

// Nine photos and one clip, newest first; eight more posts are on the next page.
const GRID = gridCells(BELL_SUMMARY, 10, { video: true });

/** Shares between the photos: one of each kind, and one whose vote is being checked. */
const SHARES_GRID = [sharedVote, sharedMoney, sharedPerson, sharedOffice, sharedHeld].flatMap(
  (shared, index) => {
    const id = `01890000-0000-7000-8000-000000000${String(480 + index)}`;
    const post = fixtureSharePost(id, shared, { author: BELL_SUMMARY });
    return [{ post, href: `/p/${id}` }, ...GRID.slice(index, index + 1)];
  },
);

const USER_TARGET: ReportTarget = { type: 'user', id: FIXTURE_BELL_ID };
const BLOCK_TARGET = { userId: FIXTURE_BELL_ID, handle: 'test_bell' };

/** Every menu item a signed-in viewer gets on another account's profile. */
const OTHER_MENU = fixtureItemMenu({ onShare: noop, onReport: noop, onBlock: noop });
const SHARE_ONLY_MENU = fixtureItemMenu({ onShare: noop });

function readyData(overrides: Partial<ReadyData> = {}): ReadyData {
  return {
    profile: BELL,
    onToggleFollow: noop,
    messageHref: null,
    onAskToMessage: null,
    help: null,
    running: [],
    posts: pagedOf(GRID, 'ready'),
    blockedByViewer: false,
    onUnblock: noop,
    followList: null,
    onOpenFollowers: noop,
    onOpenFollowing: noop,
    editHref: null,
    share: noop,
    shareMenu: fixtureShareMenu(),
    menu: OTHER_MENU,
    report: fixtureReportFlow(),
    block: fixtureBlockFlow(),
    publicPage: null,
    onRefresh: noop,
    ...overrides,
  };
}

function ready(data: ReadyData, stale = false) {
  return { status: 'ready', data, refreshing: false, stale } as const;
}

function openList(
  which: FollowListViewModel['which'],
  entries: FollowListViewModel['list']['items'],
  capped = false,
): FollowListViewModel {
  return { which, list: pagedOf(entries), capped, onClose: noop };
}

const ROW_CONTEXT = { viewerId: FIXTURE_USER_ID, onToggleFollow: noop };

function runningEntry(n: number, title: string, filed: boolean): ProfileRunningEntry {
  const office = fixtureOfficeSummary({
    id: profileFixtureId(40 + n),
    slug: `zz-fixture-county-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    title,
  });
  return { declarationId: profileFixtureId(50 + n), office, filed };
}

const RUNNING: ProfileRunningEntry[] = [
  runningEntry(1, 'Fixture School Board Member', false),
  runningEntry(2, 'Fixture City Council Member', true),
];

const OWN: Partial<ReadyData> = {
  profile: { ...BELL, isSelf: true },
  onToggleFollow: null,
  editHref: '/settings/profile',
  menu: SHARE_ONLY_MENU,
};

export const userLoading = { status: 'loading' } as const satisfies UserProfileViewModel;

export const userDefault = ready(readyData()) satisfies UserProfileViewModel;

export const userRunning = ready(
  readyData({
    profile: { ...BELL, running: RUNNING },
    running: RUNNING.map((entry) => ({ entry, officeHref: `/office/${entry.office.slug}` })),
  }),
) satisfies UserProfileViewModel;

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

const RUNNING_UNKNOWN: ProfileRunningEntry[] = RUNNING.map((entry) => ({
  ...entry,
  office: { ...entry.office, ...UNKNOWN_FACTS },
}));

// Two public declarations on offices nobody has any fact of.
export const userAllUnknown = ready(
  readyData({
    profile: { ...BELL, running: RUNNING_UNKNOWN },
    running: RUNNING_UNKNOWN.map((entry) => ({
      entry,
      officeHref: `/office/${entry.office.slug}`,
    })),
  }),
) satisfies UserProfileViewModel;

export const userOwn = ready(readyData(OWN)) satisfies UserProfileViewModel;

export const userBlocked = ready(
  readyData({ blockedByViewer: true }),
) satisfies UserProfileViewModel;

export const userNoPosts = ready(
  readyData({ profile: { ...BELL, counts: { ...BELL.counts, posts: 0 } }, posts: pagedOf([]) }),
) satisfies UserProfileViewModel;

export const userNotFound = {
  status: 'error',
  code: 'not_found',
  onRetry: noop,
} as const satisfies UserProfileViewModel;

export const userFollowers = ready(
  readyData({
    followList: openList('followers', buildFollowerEntries(FOLLOWER_USERS, ROW_CONTEXT)),
  }),
) satisfies UserProfileViewModel;

export const userFollowersCapped = ready(
  readyData({
    followList: openList('followers', buildFollowerEntries(FOLLOWER_USERS, ROW_CONTEXT), true),
  }),
) satisfies UserProfileViewModel;

export const userFollowersEmpty = ready(
  readyData({ followList: openList('followers', []) }),
) satisfies UserProfileViewModel;

// Another viewer's view: accounts and a claimed person only.
export const userFollowing = ready(
  readyData({
    followList: openList(
      'following',
      buildFollowingEntries(
        followingItems({
          users: FOLLOWER_USERS.slice(0, 4),
          people: [CLAIMED_PERSON],
          offices: [],
        }),
        { ...ROW_CONTEXT, officeEntry: fixtureOfficeEntry },
      ),
    ),
  }),
) satisfies UserProfileViewModel;

// The owner's view: accounts, an unclaimed person and two offices.
export const userFollowingOwner = ready(
  readyData({
    ...OWN,
    followList: openList(
      'following',
      buildFollowingEntries(
        followingItems({
          users: FOLLOWER_USERS.slice(0, 3),
          people: [fixturePersonSummary()],
          offices: FOLLOWED_OFFICES,
        }),
        { viewerId: FIXTURE_BELL_ID, onToggleFollow: noop, officeEntry: fixtureOfficeEntry },
      ),
    ),
  }),
) satisfies UserProfileViewModel;

export const userSignedOut = ready(
  readyData({
    onToggleFollow: null,
    onOpenFollowers: null,
    onOpenFollowing: null,
    menu: SHARE_ONLY_MENU,
  }),
) satisfies UserProfileViewModel;

/** The public footer of a web visitor with no session; the store records are not known yet. */
const loggedOutChrome = (path: string): PublicPageChrome => ({
  signUpHref: '/sign-in?next=' + encodeURIComponent(path),
  onOpenInApp: () => {},
  qr: {
    open: false,
    matrix: null,
    appStoreUrl: null,
    playStoreUrl: null,
    onOpenStore: () => {},
    onClose: () => {},
  },
  onReady: () => {},
});

// Web, no session: Follow leads to sign-in, the counts are text, only Share, the public footer.
export const userLoggedOut = ready(
  readyData({
    onToggleFollow: noop,
    onOpenFollowers: null,
    onOpenFollowing: null,
    followList: null,
    messageHref: null,
    help: null,
    editHref: null,
    menu: SHARE_ONLY_MENU,
    publicPage: loggedOutChrome(`/u/${BELL.handle}`),
  }),
) satisfies UserProfileViewModel;

export const userReportOpen = ready(
  readyData({ report: fixtureReportFlow({ target: USER_TARGET }) }),
) satisfies UserProfileViewModel;

export const userReportSending = ready(
  readyData({ report: fixtureReportFlow({ target: USER_TARGET, status: 'sending' }) }),
) satisfies UserProfileViewModel;

export const userReportSent = ready(
  readyData({ report: fixtureReportFlow({ target: USER_TARGET, status: 'sent' }) }),
) satisfies UserProfileViewModel;

export const userReportRateLimited = ready(
  readyData({
    report: fixtureReportFlow({
      target: USER_TARGET,
      status: 'error',
      errorCode: 'rate_limited',
    }),
  }),
) satisfies UserProfileViewModel;

export const userBlockOpen = ready(
  readyData({ block: fixtureBlockFlow({ target: BLOCK_TARGET }) }),
) satisfies UserProfileViewModel;

export const userBlockSending = ready(
  readyData({ block: fixtureBlockFlow({ target: BLOCK_TARGET, status: 'sending' }) }),
) satisfies UserProfileViewModel;

export const userBlockError = ready(
  readyData({ block: fixtureBlockFlow({ target: BLOCK_TARGET, status: 'error' }) }),
) satisfies UserProfileViewModel;

// The viewer may message this account and has no conversation with it yet: the new-pair route.
const CAN_MESSAGE: Partial<ReadyData> = {
  profile: { ...BELL, canMessage: true },
  messageHref: `/chats/dm/to-${FIXTURE_BELL_ID}`,
};

export const userCanMessage = ready(readyData(CAN_MESSAGE)) satisfies UserProfileViewModel;

// The phone's link items, then "Send in a message" (a signed-in viewer).
export const userShareMenu = ready(
  readyData({
    ...CAN_MESSAGE,
    shareMenu: fixtureShareMenu({
      open: true,
      items: ['shareLink', 'copyLink'],
      extraItems: [{ id: 'sendInMessage', onSelect: noop }],
    }),
  }),
) satisfies UserProfileViewModel;

export const userError = {
  status: 'error',
  code: 'unavailable',
  onRetry: noop,
} as const satisfies UserProfileViewModel;

export const userOffline = {
  status: 'offline',
  onRetry: noop,
} as const satisfies UserProfileViewModel;

export const userStale = ready(readyData(), true) satisfies UserProfileViewModel;

// The name, handle and bio at their limits, a long link domain (the part of a link the header draws)
// and counts in the millions.
const LONG_DOMAIN = 'a-very-long-subdomain-for-wrapping-checks.fixture-county-notes.example.test';

export const userShares = ready(
  readyData({ posts: pagedOf(SHARES_GRID) }),
) satisfies UserProfileViewModel;

export const userLongText = ready(
  readyData({
    profile: {
      ...BELL,
      name: LONG_TEXT.personName,
      handle: LONG_TEXT.handle,
      bio: LONG_TEXT.bio,
      link: `https://${LONG_DOMAIN}/notes`,
      linkDomain: LONG_DOMAIN,
      counts: {
        posts: LONG_NUMBERS.count,
        followers: LONG_NUMBERS.count,
        following: LONG_NUMBERS.count,
      },
    },
  }),
) satisfies UserProfileViewModel;

// "I'll help": Bell has one public declaration and accepts offers.
const HELP_RUNNING = RUNNING.slice(0, 1);

function helpData(help: NonNullable<ReadyData['help']>): ReadyData {
  return readyData({
    profile: { ...BELL, running: HELP_RUNNING, help: { available: true, offered: help.offered } },
    running: HELP_RUNNING.map((entry) => ({ entry, officeHref: `/office/${entry.office.slug}` })),
    help,
  });
}

export const userHelp = ready(
  helpData({ offered: false, sending: false, errorCode: null, onToggle: noop }),
) satisfies UserProfileViewModel;

export const userHelpOffered = ready(
  helpData({ offered: true, sending: false, errorCode: null, onToggle: noop }),
) satisfies UserProfileViewModel;

export const userHelpError = ready(
  helpData({ offered: false, sending: false, errorCode: 'help_not_available', onToggle: noop }),
) satisfies UserProfileViewModel;
