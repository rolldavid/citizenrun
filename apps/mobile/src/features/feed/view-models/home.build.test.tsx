import type { OfficeListPage, OfficeSummary } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import {
  FIXTURE_AMES_ID,
  fixturePost,
  fixtureShareMenu,
} from '@/lib/view-models/__fixtures__/social';

import {
  buildHomeOffices,
  homeScopeOf,
  officeEntryOf,
  ownPostEntries,
  pagedStatusOf,
} from './home.build';
import type { HomeSocial } from './home.build';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The post feature's index, which the builder reads, also exports its screens, so this file runs
// where React Native's web build loads. react-native-safe-area-context 5.11.1 and react-native-svg
// 15.16.0 name their CommonJS builds as `main`, which load the phone files; the module builds are
// the ones that run on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides on the web; no
// builder of these tests draws.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a builder test loads no asset');
  },
}));

const NO_SOCIAL: HomeSocial = {
  upload: null,
  ownPosts: [],
  postedSeq: 0,
  shareMenu: fixtureShareMenu(),
  confirmDelete: null,
  notice: null,
  onRetryMedia: () => undefined,
};

const SET_LOCATION = {
  isSet: true,
  precision: 'exact',
  districtCount: 4,
  bbox: null,
  placeName: 'Fixture City',
  officeCount: 3,
  needsConfirmation: false,
} as const;

function office(n: number, viewer: Partial<OfficeSummary['viewer']> = {}): OfficeSummary {
  const base = fixtureOfficeSummary();
  return {
    ...base,
    id: `01890000-0000-7000-8000-${String(400 + n).padStart(12, '0')}`,
    slug: `zz-fixture-office-${String(n)}`,
    viewer: { ...base.viewer, ...viewer },
  };
}

function page(items: OfficeSummary[], nextCursor: string | null = null): OfficeListPage {
  return { items, nextCursor, total: null };
}

function toggles() {
  return { setFollowing: vi.fn(), setBookmarked: vi.fn() };
}

function build(pages: OfficeListPage[], me = fixtureMe({ location: SET_LOCATION })) {
  const t = toggles();
  const data = buildHomeOffices({
    me,
    pages,
    status: 'end',
    toggles: t,
    run: vi.fn(),
    onEndReached: () => undefined,
    onRetryMore: () => undefined,
    onRefresh: () => undefined,
  });
  return { data: { ...data, ...NO_SOCIAL }, toggles: t };
}

describe('the Home builder', () => {
  it("chooses the scope from the viewer's location", () => {
    expect(homeScopeOf(fixtureMe({ location: SET_LOCATION }))).toBe('mine');
    expect(homeScopeOf(fixtureMe())).toBe('nation');
    expect(build([page([])]).data.scope).toBe('mine');
    expect(build([page([])], fixtureMe()).data.scope).toBe('nation');
  });

  it('maps the list status', () => {
    const none = {
      hasPages: true,
      isFetchingNextPage: false,
      nextPageFailed: false,
      hasNextPage: false,
    };
    expect(pagedStatusOf({ ...none, hasPages: false, isFetchingNextPage: true })).toBe('loading');
    expect(pagedStatusOf({ ...none, isFetchingNextPage: true, nextPageFailed: true })).toBe(
      'loadingMore',
    );
    expect(pagedStatusOf({ ...none, nextPageFailed: true, hasNextPage: true })).toBe('moreFailed');
    expect(pagedStatusOf({ ...none, hasNextPage: true })).toBe('ready');
    expect(pagedStatusOf(none)).toBe('end');
  });

  it('builds an office entry', () => {
    const followed = office(1, { following: true, bookmarked: true });
    const entry = officeEntryOf(followed, toggles(), vi.fn());
    expect(entry.office).toBe(followed);
    expect(entry.href).toBe('/office/zz-fixture-office-1');
    expect(entry.itemKey).toBe(`office:${followed.id}`);
    expect(entry.actions).toMatchObject({
      runState: 'idle',
      runUnavailable: null,
      following: true,
      bookmarked: true,
    });
  });

  it('Home offices can be run', () => {
    const open = office(2);
    const run = vi.fn();
    const t = toggles();
    const entry = officeEntryOf(open, t, run);
    expect(entry.actions.runState).toBe('idle');
    entry.actions.onRun();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(open, { openPlan: true });
    expect(t.setFollowing).not.toHaveBeenCalled();
    // A closed office says why it cannot be run.
    const closed = officeEntryOf({ ...open, filingStatus: 'closed' }, t, run);
    expect(closed.actions).toMatchObject({ runState: 'unavailable', runUnavailable: 'closed' });
  });

  it('keeps the first of a repeated office', () => {
    const first = office(1);
    const repeated = { ...office(1), title: 'Fixture repeat' };
    const { data } = build([page([first, office(2)], 'next'), page([repeated, office(3)])]);
    expect(data.offices.items.map((item) => item.office.id)).toEqual([
      office(1).id,
      office(2).id,
      office(3).id,
    ]);
    expect(data.offices.items[0]?.office).toBe(first);
  });

  it("passes the viewer's issues", () => {
    const me = fixtureMe({
      location: SET_LOCATION,
      issues: [
        { issueId: 'schools', starred: false },
        { issueId: 'property-taxes', starred: true },
        { issueId: 'transit', starred: false },
      ],
    });
    const { data } = build([page([])], me);
    expect(data.viewerIssueIds).toEqual(['schools', 'property-taxes', 'transit']);
    expect(data.setLocationHref).toBe('/settings/location');
    expect(data.kind).toBe('offices');
  });

  it('wires the toggles to the office', () => {
    const second = office(2);
    const bookmarked = office(3, { bookmarked: true });
    const { data, toggles: t } = build([page([office(1), second, bookmarked])]);

    data.offices.items[1]?.actions.onToggleFollow();
    expect(t.setFollowing).toHaveBeenCalledTimes(1);
    expect(t.setFollowing).toHaveBeenCalledWith(second.id, true);

    data.offices.items[2]?.actions.onToggleBookmark();
    expect(t.setBookmarked).toHaveBeenCalledTimes(1);
    expect(t.setBookmarked).toHaveBeenCalledWith(bookmarked.id, false);
    expect(t.setFollowing).toHaveBeenCalledTimes(1);
  });

  it('carries the upload row and the new posts', () => {
    const own = ownPostEntries([fixturePost()], {
      viewerId: FIXTURE_AMES_ID,
      onToggleLike: vi.fn(),
      onOpenComments: vi.fn(),
      onShare: vi.fn(),
      onDelete: vi.fn(),
    });
    const social: HomeSocial = {
      ...NO_SOCIAL,
      upload: { status: 'preparing', fraction: 0.4 },
      ownPosts: own,
      postedSeq: 2,
    };
    const base = buildHomeOffices({
      me: fixtureMe(),
      pages: [page([office(1)])],
      status: 'end',
      toggles: toggles(),
      run: vi.fn(),
      onEndReached: () => undefined,
      onRetryMore: () => undefined,
      onRefresh: () => undefined,
    });
    const data = { ...base, ...social };
    expect(data.offices).toBe(base.offices);
    expect(data.upload).toEqual({ status: 'preparing', fraction: 0.4 });
    expect(data.ownPosts).toBe(own);
    expect(data.postedSeq).toBe(2);
    expect(data.offices.items).toHaveLength(1);
  });

  it("gives the author's new post Share while live, and Delete", () => {
    const ctx = {
      viewerId: FIXTURE_AMES_ID,
      onToggleLike: vi.fn(),
      onOpenComments: vi.fn(),
      onShare: vi.fn(),
      onDelete: vi.fn(),
    };
    const live = fixturePost();
    const processing = fixturePost({
      id: '01890000-0000-7000-8000-000000000712',
      status: 'processing',
    });
    const [liveEntry, processingEntry] = ownPostEntries([live, processing], ctx);
    expect(liveEntry?.href).toBe(`/p/${live.id}`);
    expect(liveEntry?.menu.onReport).toBeNull();
    expect(liveEntry?.menu.onBlock).toBeNull();
    liveEntry?.menu.onShare?.();
    expect(ctx.onShare).toHaveBeenCalledWith(live);
    liveEntry?.menu.onDelete?.();
    expect(ctx.onDelete).toHaveBeenCalledWith(live);
    expect(processingEntry?.menu.onShare).toBeNull();
    expect(processingEntry?.menu.onDelete).not.toBeNull();
    processingEntry?.onOpenComments();
    expect(ctx.onOpenComments).toHaveBeenCalledWith(processing.id);
  });
});
