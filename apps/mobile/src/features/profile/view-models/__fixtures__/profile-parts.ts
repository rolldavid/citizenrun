import type {
  FollowListItem,
  Me,
  OfficeSummary,
  PersonSummary,
  PostView,
  UserProfile,
  UserSummary,
} from '@citizenrun/shared';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { noop } from '@/lib/view-models/__fixtures__/common';
import {
  FIXTURE_AMES_ID,
  FIXTURE_CRUZ_PERSON_ID,
  FIXTURE_DIAZ_ID,
  fixturePhotoMedia,
  fixturePost,
  fixtureUser,
  fixtureVideoMedia,
} from '@/lib/view-models/__fixtures__/social';
import type { OfficeActions, OfficeEntry, Paged } from '@/lib/view-models/common.types';
import { runStateFor } from '@/lib/view-models/run-state';

import { bookmarkEntry } from '../own-profile.build';
import { postCells } from '../user-profile.build';
import type { PostCell } from '../user-profile.types';

// Parts the profile screens' fixtures share. Every account, person and office here is invented:
// test_ handles with Fixture names, offices titled Fixture in the state ZZ.

const DAY_MS = 86_400_000;

/** An instant `dayOffset` days from today (negative: before) at `hhmm` UTC, made when the module loads. */
export function fixtureInstant(dayOffset: number, hhmm: string): string {
  const [hours = 0, minutes = 0] = hhmm.split(':').map(Number);
  const day = new Date(Date.now() + dayOffset * DAY_MS);
  day.setUTCHours(hours, minutes, 0, 0);
  return day.toISOString();
}

/** A fixture id in a block of its own, so no two fixture files share one. */
export function profileFixtureId(n: number): string {
  return `01890000-0000-7000-8000-${String(9000 + n).padStart(12, '0')}`;
}

export function pagedOf<T>(items: readonly T[], status: Paged<T>['status'] = 'end'): Paged<T> {
  return { items, status, onEndReached: noop, onRetryMore: noop };
}

/**
 * `count` posts by `author`, newest first, each with one photo cycling through the test patterns;
 * with `video`, the fourth is the test clip.
 */
export function gridCells(
  author: UserSummary,
  count: number,
  options: { video?: boolean; idBase?: number } = {},
): PostCell[] {
  const posts: PostView[] = Array.from({ length: count }, (_, index) => {
    const media =
      options.video === true && index === 3 ? fixtureVideoMedia() : fixturePhotoMedia(index);
    return fixturePost({
      id: profileFixtureId((options.idBase ?? 100) + index),
      author,
      caption: null,
      media: [media],
      mediaCount: 1,
      createdAt: fixtureInstant(-index, '15:20'),
    });
  });
  return postCells(posts);
}

/** The user summary of the signed-in viewer `me`, as the API sends it about them. */
export function summaryOf(me: Me): UserSummary {
  return {
    id: me.id,
    handle: me.handle ?? '', // every fixture viewer has a handle
    name: me.name,
    avatar: me.avatar,
    claimedPerson: null,
    viewer: { following: false },
  };
}

/** The viewer's own public profile (E-USR-01 with isSelf), with the given counts. */
export function ownProfileOf(me: Me, counts: UserProfile['counts']): UserProfile {
  return {
    ...summaryOf(me),
    bio: me.bio,
    link: me.link,
    linkDomain: me.link === null ? null : new URL(me.link).host,
    counts,
    running: [],
    isSelf: true,
    canMessage: false,
    help: null,
  };
}

/** Eight invented accounts that follow someone; test_cruz owns the person Cruz Fixture (R-158). */
export const FOLLOWER_USERS: readonly UserSummary[] = [
  fixtureUser({ id: FIXTURE_AMES_ID, viewer: { following: true } }),
  fixtureUser({
    id: profileFixtureId(1),
    handle: 'test_cruz',
    name: 'Cruz Fixture',
    avatar: null,
    claimedPerson: { id: FIXTURE_CRUZ_PERSON_ID, slug: 'cruz-fixture' },
  }),
  fixtureUser({ id: FIXTURE_DIAZ_ID, handle: 'test_diaz', name: 'Diaz Fixture', avatar: null }),
  fixtureUser({ id: profileFixtureId(2), handle: 'test_ellis', name: 'Ellis Fixture' }),
  fixtureUser({ id: profileFixtureId(3), handle: 'test_ford', name: null, avatar: null }),
  fixtureUser({
    id: profileFixtureId(4),
    handle: 'test_gale',
    name: 'Gale Fixture',
    viewer: { following: true },
  }),
  fixtureUser({ id: profileFixtureId(5), handle: 'test_hart', name: 'Hart Fixture', avatar: null }),
  fixtureUser({ id: profileFixtureId(6), handle: 'test_ives', name: 'Ives Fixture' }),
];

/** An invented person, unclaimed unless overridden. */
export function fixturePersonSummary(overrides: Partial<PersonSummary> = {}): PersonSummary {
  return {
    id: profileFixtureId(20),
    slug: 'lane-fixture',
    name: 'Lane Fixture',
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
    viewer: { following: true },
    ...overrides,
  };
}

/** Cruz Fixture's person, claimed by test_cruz: the one kind of person every viewer may see listed. */
export const CLAIMED_PERSON: PersonSummary = fixturePersonSummary({
  id: FIXTURE_CRUZ_PERSON_ID,
  slug: 'cruz-fixture',
  name: 'Cruz Fixture',
  claimed: true,
});

/** Two followed offices, the first one also bookmarked. */
export const FOLLOWED_OFFICES: readonly OfficeSummary[] = [
  fixtureOfficeSummary({
    id: profileFixtureId(30),
    slug: 'zz-fixture-county-county-treasurer',
    viewer: { following: true, bookmarked: true, running: false, declarationId: null },
  }),
  fixtureOfficeSummary({
    id: profileFixtureId(31),
    slug: 'zz-fixture-county-library-trustee',
    title: 'Fixture Library Trustee',
    viewer: { following: true, bookmarked: false, running: false, declarationId: null },
  }),
];

/** The followed-at instants of a list, newest first. */
export function followedAt(index: number): string {
  return fixtureInstant(-(index + 1), '12:00');
}

/** A following list's entries as E-USR-04 sends them. */
export function followingItems(input: {
  users: readonly UserSummary[];
  people: readonly PersonSummary[];
  offices: readonly OfficeSummary[];
}): FollowListItem[] {
  const items: FollowListItem[] = [
    ...input.users.map((user): FollowListItem => ({ targetType: 'user', followedAt: '', user })),
    ...input.people.map((person): FollowListItem => ({
      targetType: 'person',
      followedAt: '',
      person,
    })),
    ...input.offices.map((office): FollowListItem => ({
      targetType: 'office',
      followedAt: '',
      office,
    })),
  ];
  return items.map((item, index) => ({ ...item, followedAt: followedAt(index) }));
}

/** An office row with callbacks that do nothing. */
export function fixtureOfficeEntry(office: OfficeSummary): OfficeEntry {
  const actions: OfficeActions = {
    ...runStateFor(office, true),
    following: office.viewer.following,
    bookmarked: office.viewer.bookmarked,
    onRun: noop,
    onToggleFollow: noop,
    onToggleBookmark: noop,
  };
  return bookmarkEntry(office, actions);
}
