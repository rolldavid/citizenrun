import type { PostView, ProfileRunningEntry, UserProfile } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { noop } from '@/lib/view-models/__fixtures__/common';
import { fixtureSharePost, sharedVote } from '@/ui/present/shared-thing.fixtures';
import {
  fixtureBlockFlow,
  fixturePost,
  fixtureReportFlow,
  fixtureShareMenu,
  fixtureUserProfile,
} from '@/lib/view-models/__fixtures__/social';
import type { BlockFlow, ReportFlow } from '@/lib/view-models/common.types';

import { buildUserProfile, postCells, redirectFor, userFollowEvent } from './user-profile.build';
import type { UserProfileHandlers } from './user-profile.build';

const VIEWER_ID = '01890000-0000-7000-8000-000000000001';
const PROFILE: UserProfile = fixtureUserProfile();

function handlers(overrides: Partial<UserProfileHandlers> = {}): UserProfileHandlers {
  return {
    toggleFollow: noop,
    askToFollow: noop,
    askToMessage: noop,
    onUnblock: noop,
    share: noop,
    shareMenu: fixtureShareMenu(),
    report: fixtureReportFlow(),
    block: fixtureBlockFlow(),
    followList: null,
    onOpenFollowers: noop,
    onOpenFollowing: noop,
    onRefresh: noop,
    ...overrides,
  };
}

function build(input: {
  profile?: UserProfile;
  posts?: readonly PostView[];
  viewerId?: string | null;
  messageHref?: string | null;
  handlers?: UserProfileHandlers;
}) {
  return buildUserProfile({
    profile: input.profile ?? PROFILE,
    posts: input.posts ?? [],
    postsPaging: { status: 'end', onEndReached: noop, onRetryMore: noop },
    viewerId: input.viewerId === undefined ? VIEWER_ID : input.viewerId,
    blockedByViewer: false,
    messageHref: input.messageHref ?? null,
    help: null,
    publicPage: null,
    handlers: input.handlers ?? handlers(),
  });
}

describe('buildUserProfile', () => {
  it('the grid holds posts with media only', () => {
    const live = fixturePost({ id: '01890000-0000-7000-8000-000000009101' });
    const processing = fixturePost({
      id: '01890000-0000-7000-8000-000000009102',
      status: 'processing',
      media: [],
      mediaCount: 1,
    });
    const data = build({ posts: [live, processing] });
    expect(data.posts.items).toEqual([
      { post: live, href: '/p/01890000-0000-7000-8000-000000009101' },
    ]);
    expect(data.posts.status).toBe('end');
  });

  it('the grid holds shares, which have no media of their own', () => {
    const share = fixtureSharePost(fixturePost().id, sharedVote);
    expect(postCells([share, fixturePost({ media: [], mediaCount: 0 })])).toEqual([
      { post: share, href: `/p/${share.id}` },
    ]);
  });

  it('Running links to each office', () => {
    const running: ProfileRunningEntry[] = [
      {
        declarationId: '01890000-0000-7000-8000-000000009111',
        office: fixtureOfficeSummary({ slug: 'zz-fixture-school-board' }),
        filed: false,
      },
      {
        declarationId: '01890000-0000-7000-8000-000000009112',
        office: fixtureOfficeSummary({ slug: 'zz-fixture-city-council' }),
        filed: true,
      },
    ];
    const data = build({ profile: { ...PROFILE, running } });
    expect(data.running).toEqual([
      { entry: running[0], officeHref: '/office/zz-fixture-school-board' },
      { entry: running[1], officeHref: '/office/zz-fixture-city-council' },
    ]);
  });

  it('the menu offers report and block to another signed-in viewer', () => {
    const reportOpen = vi.fn<ReportFlow['onOpen']>();
    const blockOpen = vi.fn<BlockFlow['onOpen']>();
    const share = vi.fn();
    const data = build({
      handlers: handlers({
        share,
        report: fixtureReportFlow({ onOpen: reportOpen }),
        block: fixtureBlockFlow({ onOpen: blockOpen }),
      }),
    });
    expect(data.menu.onShare).toBe(share);
    expect(data.menu.onWhy).toBeNull();
    expect(data.menu.onHide).toBeNull();
    expect(data.menu.onRemoveTag).toBeNull();
    expect(data.menu.onDelete).toBeNull();
    data.menu.onReport?.();
    data.menu.onBlock?.();
    expect(reportOpen.mock.calls).toEqual([[{ type: 'user', id: PROFILE.id }]]);
    expect(blockOpen.mock.calls).toEqual([[{ userId: PROFILE.id, handle: 'test_ames' }]]);
    expect(data.onToggleFollow).not.toBeNull();
  });

  it('only share to a visitor, and Follow and Message ask for an account', () => {
    const askToFollow = vi.fn();
    const askToMessage = vi.fn();
    const toggleFollow = vi.fn<UserProfileHandlers['toggleFollow']>();
    const data = build({
      viewerId: null,
      handlers: handlers({ askToFollow, askToMessage, toggleFollow }),
    });
    expect(data.menu.onShare).not.toBeNull();
    expect(data.menu.onReport).toBeNull();
    expect(data.menu.onBlock).toBeNull();
    data.onToggleFollow?.();
    expect(askToFollow).toHaveBeenCalledTimes(1);
    data.onAskToMessage?.();
    expect(askToMessage).toHaveBeenCalledTimes(1);
    expect(build({ viewerId: VIEWER_ID }).onAskToMessage).toBeNull();
    expect(toggleFollow).not.toHaveBeenCalled();
  });

  it("only share on one's own profile", () => {
    const data = build({ profile: { ...PROFILE, isSelf: true }, viewerId: PROFILE.id });
    expect(data.menu.onShare).not.toBeNull();
    expect(data.menu.onReport).toBeNull();
    expect(data.menu.onBlock).toBeNull();
    expect(data.onToggleFollow).toBeNull();
  });

  it("editing only on one's own profile", () => {
    expect(build({ profile: { ...PROFILE, isSelf: true } }).editHref).toBe('/settings/profile');
    expect(build({}).editHref).toBeNull();
    expect(build({ viewerId: null }).editHref).toBeNull();
  });

  it('follow toggles the profile shown', () => {
    const toggleFollow = vi.fn<UserProfileHandlers['toggleFollow']>();
    build({ handlers: handlers({ toggleFollow }) }).onToggleFollow?.();
    expect(toggleFollow.mock.calls).toEqual([[PROFILE]]);
  });
});

describe('userFollowEvent', () => {
  it('another user not followed reports follow', () => {
    expect(
      userFollowEvent({
        ...PROFILE,
        isSelf: false,
        viewer: { ...PROFILE.viewer, following: false },
      }),
    ).toBe('follow');
  });

  it('a followed user reports nothing', () => {
    expect(
      userFollowEvent({
        ...PROFILE,
        isSelf: false,
        viewer: { ...PROFILE.viewer, following: true },
      }),
    ).toBeNull();
  });

  it("one's own profile reports nothing", () => {
    expect(
      userFollowEvent({
        ...PROFILE,
        isSelf: true,
        viewer: { ...PROFILE.viewer, following: false },
      }),
    ).toBeNull();
  });

  it('passes the Message link through as given', () => {
    expect(build({}).messageHref).toBeNull();
    expect(build({ messageHref: '/chats/dm/c1' }).messageHref).toBe('/chats/dm/c1');
  });
});

describe('redirectFor', () => {
  it('redirectFor returns the person page of a claimed user', () => {
    expect(
      redirectFor({
        ...PROFILE,
        claimedPerson: { id: '01890000-0000-7000-8000-0000000000f1', slug: 'dana-okafor' },
      }),
    ).toBe('/c/dana-okafor');
  });

  it('redirectFor returns null for an unclaimed user', () => {
    expect(redirectFor({ ...PROFILE, claimedPerson: null })).toBeNull();
  });
});
