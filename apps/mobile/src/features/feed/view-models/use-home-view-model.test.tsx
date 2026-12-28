import type { FeedPage } from '@citizenrun/shared';
import { getGetPostQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { postUpload } from '@/features/post';
import { writeMeToCache } from '@/features/system';
import type * as SystemModuleNs from '@/features/system';
import { markNavigationReady, peekFeedOrigin, resetNavigationState } from '@/lib/navigation';
import { feedQueryKey } from '@/lib/optimistic-feed';
import {
  deadlineItem,
  fixtureFeedOffice,
  fixtureFeedData,
  fixtureFeedPage,
  fixtureFeedPerson,
  fixtureFeedPost,
  fixtureFeedUuid,
  issueSpotlightItem,
  newFilingItem,
  officeSuggestion,
  personSuggestion,
  postItem,
  runAgainstItem,
  setLocationItem,
  suggestedFollowsItem,
} from '@/lib/optimistic-feed.fixtures';
import { runMoment } from '@/lib/run-request';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { resetNudgeVisitForTests } from '@/test/nudges';
import { linksFake } from '@/test/platform/links';
import { locationFake } from '@/test/platform/location';
import { storageFake } from '@/test/platform/storage';
import { queryClientFake } from '@/test/platform/query-client';
import { setViewport } from '@/test/render';
import { renderHookWithClient } from '@/test/render-hook';
import { sayYesWithoutWaiting } from '@/test/run';
import { openSharing, takeShared } from '@/test/shares';
import { resetRouterMock, routerCalls } from '@/test/router-mock';
import type * as BreakpointModuleNs from '@/ui/shells/use-breakpoint';

import type { HomeViewModel } from './home.types';
import { useHomeViewModel } from './use-home-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
const splash = vi.hoisted(() => ({ hideAsync: vi.fn(() => Promise.resolve()) }));
vi.mock('expo-splash-screen', () => splash);
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('no assets expected');
  },
}));

const tracker = vi.hoisted(() => ({ record: vi.fn(), visibleChanged: vi.fn() }));
vi.mock('../data/feed-events', () => ({ useFeedEventTracker: () => tracker }));
// The right column shows at expanded only; a test widens the layout by this switch.
type SystemModule = typeof SystemModuleNs;
const openCreate = vi.hoisted(() => vi.fn());
vi.mock('@/features/system', async (importOriginal) => ({
  ...(await importOriginal<SystemModule>()),
  openCreate,
}));

const layout = vi.hoisted(() => ({ wide: false }));
type BreakpointModule = typeof BreakpointModuleNs;
vi.mock('@/ui/shells/use-breakpoint', async (importOriginal) => {
  const real = await importOriginal<BreakpointModule>();
  return {
    ...real,
    useBreakpoint: () => {
      const actual = real.useBreakpoint();
      return layout.wide ? { ...actual, showsRightColumn: true, showsFeedAside: true } : actual;
    },
  };
});
const post = fixtureFeedPost(2);
const page = fixtureFeedPage([
  postItem(0, post),
  deadlineItem(1, fixtureFeedOffice(3)),
  setLocationItem(2),
]);
let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  writeMeToCache(queryClient.get(), fixtureMe());
});
beforeEach(() => {
  setViewport(1024, 768);
});
afterEach(() => {
  layout.wide = false;
  setViewport(1024, 768);
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
});
function ready(vm: HomeViewModel) {
  if (vm.status !== 'ready') throw new Error(vm.status);
  return vm.data;
}
function mount(initial: FeedPage = page) {
  queryClient.get().setQueryData(feedQueryKey(), fixtureFeedData([initial]));
  const hook = renderHookWithClient(() => useHomeViewModel());
  return { ...hook, data: () => ready(hook.result.current) };
}
const reads = () => stub.requests.filter((r) => r.path === '/v1/feed');

const candidate = fixtureFeedPerson(80);
const followPath = `/v1/people/${candidate.id}/follow`;

/** The person entry of the feed's suggestions module. */
function moduleEntry(data: ReturnType<ReturnType<typeof mount>['data']>) {
  const row = data.items.find((item) => item.kind === 'suggestions');
  if (row?.kind !== 'suggestions') throw new Error('missing module');
  const entry = row.people.find((each) => each.kind === 'person');
  if (entry?.kind !== 'person') throw new Error('missing person');
  return { row, entry: entry.entry };
}

it('a person follow from the feed module records one event', async () => {
  stub.use([
    { method: 'POST', path: followPath, reply: json(200, {}) },
    { method: 'DELETE', path: followPath, reply: json(200, {}) },
  ]);
  const hook = mount(fixtureFeedPage([suggestedFollowsItem(0, [personSuggestion(candidate)])]));
  const { row, entry } = moduleEntry(hook.data());
  act(() => {
    entry.onToggleFollow?.();
  });
  expect(tracker.record).toHaveBeenCalledExactlyOnceWith({
    snapshotId: row.item.snapshotId,
    position: row.item.position,
    itemKey: row.item.key,
    event: 'follow',
    value: null,
  });
  await waitFor(() => {
    expect(stub.requests.filter((r) => r.path === followPath).map((r) => r.method)).toEqual([
      'POST',
    ]);
  });
  await waitFor(() => {
    expect(hook.client.isMutating()).toBe(0);
  });

  // Now followed: the press unfollows and reports nothing.
  tracker.record.mockClear();
  const followed = moduleEntry(hook.data()).entry;
  expect(followed.person.viewer.following).toBe(true);
  act(() => {
    followed.onToggleFollow?.();
  });
  expect(tracker.record).not.toHaveBeenCalled();
  await waitFor(() => {
    expect(stub.requests.filter((r) => r.path === followPath).map((r) => r.method)).toEqual([
      'POST',
      'DELETE',
    ]);
  });
});

it('a person follow from the right column records nothing', async () => {
  layout.wide = true;
  stub.use([
    {
      method: 'GET',
      path: '/v1/suggestions',
      reply: json(200, { items: [personSuggestion(candidate)], nextCursor: null }),
    },
    { method: 'GET', path: '/v1/offices', reply: json(200, { items: [], nextCursor: null }) },
    { method: 'POST', path: followPath, reply: json(200, {}) },
  ]);
  const hook = mount();
  await waitFor(() => {
    expect(Array.isArray(hook.data().aside?.suggestions)).toBe(true);
  });
  const suggestions = hook.data().aside?.suggestions;
  const entry = Array.isArray(suggestions) ? suggestions[0] : undefined;
  if (entry?.kind !== 'person') throw new Error('missing person');
  act(() => {
    entry.entry.onToggleFollow?.();
  });
  await waitFor(() => {
    expect(stub.requests.filter((r) => r.path === followPath)).toHaveLength(1);
  });
  expect(tracker.record).not.toHaveBeenCalled();
});

const suggestedOffice = fixtureFeedOffice(81);
const officeFollowPath = `/v1/offices/${suggestedOffice.id}/follow`;
const officeFollowCalls = () =>
  stub.requests.filter((r) => r.path === officeFollowPath).map((r) => r.method);

/** The office entry of the feed's suggestions module. */
function moduleOffice(data: ReturnType<ReturnType<typeof mount>['data']>) {
  const row = data.items.find((item) => item.kind === 'suggestions');
  if (row?.kind !== 'suggestions') throw new Error('missing module');
  const entry = row.people.find((each) => each.kind === 'office');
  if (entry?.kind !== 'office') throw new Error('missing office');
  return { row, entry: entry.entry };
}

it('an office suggestion in the feed reports one follow', async () => {
  stub.use([
    { method: 'POST', path: officeFollowPath, reply: json(200, { following: true }) },
    { method: 'DELETE', path: officeFollowPath, reply: json(200, { following: false }) },
  ]);
  const hook = mount(
    fixtureFeedPage([
      suggestedFollowsItem(0, [personSuggestion(candidate), officeSuggestion(suggestedOffice)]),
    ]),
  );
  const { row, entry } = moduleOffice(hook.data());
  expect(entry.actions.following).toBe(false);
  act(() => {
    entry.actions.onToggleFollow();
  });
  expect(tracker.record).toHaveBeenCalledExactlyOnceWith({
    snapshotId: row.item.snapshotId,
    position: row.item.position,
    itemKey: 'suggestions',
    event: 'follow',
    value: null,
  });
  // The module shows the follow from the patched feed.
  await waitFor(() => {
    expect(moduleOffice(hook.data()).entry.actions.following).toBe(true);
  });
  await waitFor(() => {
    expect(officeFollowCalls()).toEqual(['POST']);
  });
  await waitFor(() => {
    expect(hook.client.isMutating()).toBe(0);
  });

  // Now followed: the press unfollows and reports nothing.
  tracker.record.mockClear();
  const followed = moduleOffice(hook.data()).entry;
  expect(followed.actions.following).toBe(true);
  act(() => {
    followed.actions.onToggleFollow();
  });
  expect(tracker.record).not.toHaveBeenCalled();
  await waitFor(() => {
    expect(officeFollowCalls()).toEqual(['POST', 'DELETE']);
  });
});

it('an office suggestion in the right column reports nothing', async () => {
  layout.wide = true;
  stub.use([
    {
      method: 'GET',
      path: '/v1/suggestions',
      reply: json(200, { items: [officeSuggestion(suggestedOffice)], nextCursor: null }),
    },
    { method: 'GET', path: '/v1/offices', reply: json(200, { items: [], nextCursor: null }) },
    { method: 'POST', path: officeFollowPath, reply: json(200, { following: true }) },
  ]);
  const hook = mount();
  await waitFor(() => {
    expect(Array.isArray(hook.data().aside?.suggestions)).toBe(true);
  });
  const suggestions = hook.data().aside?.suggestions;
  const entry = Array.isArray(suggestions) ? suggestions[0] : undefined;
  if (entry?.kind !== 'office') throw new Error('missing office');
  expect(entry.reason).toBe('similar_office');
  act(() => {
    entry.entry.actions.onToggleFollow();
  });
  await waitFor(() => {
    expect(officeFollowCalls()).toEqual(['POST']);
  });
  expect(tracker.record).not.toHaveBeenCalled();
});

it("a new filing's Report opens the candidacy", () => {
  const filing = newFilingItem(0, fixtureFeedOffice(81), candidate);
  const hook = mount(fixtureFeedPage([filing, runAgainstItem(1, fixtureFeedOffice(82))]));
  const rows = hook.data().items;
  const filingRow = rows.find((row) => row.item.type === 'new_filing');
  const officeRow = rows.find((row) => row.item.type === 'run_against');
  if (filingRow?.kind !== 'office' || officeRow?.kind !== 'office') throw new Error('missing');
  expect(officeRow.menu.onReport).toBeNull();
  expect(hook.data().report.target).toBeNull();
  act(() => {
    filingRow.menu.onReport?.();
  });
  expect(hook.data().report.target).toEqual({ type: 'candidacy', id: filing.candidacy.id });
});

it('ignores a successful run from a previous session', async () => {
  setSessionPresence('present');
  const hook = mount();
  const row = hook.data().items.find((item) => item.kind === 'office');
  if (!row) throw new Error('missing office');
  const path = `/v1/offices/${row.office.office.id}/run`;
  stub.use([{ method: 'POST', path, reply: json(200, {}) }]);
  const send = globalThis.fetch;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    const response = await send(...args);
    await gate;
    return response;
  });
  act(row.office.actions.onRun);
  // The press asks, and only the yes sends.
  expect(stub.requests.some((request) => request.path === path)).toBe(false);
  const answered = sayYesWithoutWaiting();
  await waitFor(() => {
    expect(stub.requests.some((request) => request.path === path)).toBe(true);
  });
  hook.unmount();
  hook.client.clear();
  const replacement = fixtureFeedData([page]);
  hook.client.setQueryData(feedQueryKey(), replacement);
  release();
  await act(async () => {
    await answered;
  });
  expect(runMoment()).toBeNull();
  expect(hook.client.getQueryData(feedQueryKey())).toBe(replacement);
  expect(routerCalls).toEqual([]);
});

it('keeps an empty snapshot identity and requests an ordinary first page on reload', async () => {
  const empty = fixtureFeedPage([]);
  stub.use([{ method: 'GET', path: '/v1/feed', reply: json(200, page) }]);
  const hook = mount(empty);
  expect(hook.data().snapshotId).toBe(empty.snapshotId);
  expect(hook.data().items).toEqual([]);
  expect(reads()).toHaveLength(0);
  act(() => {
    hook.data().onLoadNewer();
  });
  await waitFor(() => {
    expect(hook.data().items).toHaveLength(3);
  });
  expect(reads().map((r) => r.query)).toEqual([{}]);
});

it('sends no feed request on focus or reconnect and retries the first uncached page normally', async () => {
  stub.use([{ method: 'GET', path: '/v1/feed', reply: apiError(500, 'internal') }]);
  const hook = renderHookWithClient(() => useHomeViewModel());
  await waitFor(() => {
    expect(hook.result.current.status).toBe('error');
  });
  const vm = hook.result.current;
  if (vm.status !== 'error') throw new Error('missing retry');
  stub.use([{ method: 'GET', path: '/v1/feed', reply: json(200, page) }]);
  act(vm.onRetry);
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  act(() => {
    queryClientFake.setOnline(false);
    queryClientFake.setFocused(false);
  });
  expect(hook.result.current).toMatchObject({ status: 'ready', stale: true });
  act(() => {
    queryClientFake.setOnline(true);
    queryClientFake.setFocused(true);
  });
  expect(reads().map((r) => r.query)).toEqual([{}, {}]);
});

it('attributes a profile follow and a comments visit to their actual routes with one open each', () => {
  const hook = mount();
  const row = hook.data().items[0];
  if (row?.kind !== 'post') throw new Error('missing post');
  const origin = { itemKey: row.item.key, snapshotId: page.snapshotId, position: 0 };
  hook.data().onOpenItem(row.item.id, null, row.post.authorHref);
  expect(peekFeedOrigin(row.post.authorHref, Date.now())).toEqual(origin);
  expect(peekFeedOrigin(row.post.href, Date.now())).toBeNull();
  expect(tracker.record).toHaveBeenCalledExactlyOnceWith({ ...origin, event: 'open', value: null });
  hook.data().onOpenItem(row.item.id, null);
  expect(peekFeedOrigin(row.post.href, Date.now())).toEqual(origin);
  expect(tracker.record).toHaveBeenCalledTimes(2);
  hook.data().onVisibleChange([row.item.id, 'unknown']);
  expect(tracker.visibleChanged).toHaveBeenCalledWith([{ id: row.item.id, ...origin }]);
});

it.each(['post', 'office'] as const)(
  'retains the %s share origin while the action menu closes',
  async (kind) => {
    const hook = mount();
    const row = hook.data().items.find((r) => r.kind === kind);
    if (row?.kind !== 'post' && row?.kind !== 'office') throw new Error('no row');
    if (row.kind === 'office')
      act(() => {
        hook.data().onOpenMenu(row.item.id);
      });
    act(() => {
      if (row.kind === 'office') row.menu.onShare?.();
      else row.post.onShare?.();
    });
    expect(hook.data().openMenuItemId).toBeNull();
    expect(hook.data().shareItemId).toBe(row.item.id);
    await waitFor(() => {
      expect(hook.data().shareMenu.open).toBe(true);
    });
  },
);

it('"Edit" on a refused post asks for it back and opens Create in the form of the window', () => {
  const onEdit = vi.fn();
  vi.spyOn(postUpload, 'getState').mockReturnValue({
    status: 'failed',
    failure: 'links_not_allowed',
    onRetry: null,
    onEdit,
    onDiscard: () => undefined,
  });
  const edit = (hook: ReturnType<typeof mount>): void => {
    const { upload } = hook.data();
    if (upload?.status !== 'failed') throw new Error('missing the refused post');
    act(() => upload.onEdit?.());
  };
  setViewport(430, 932);
  const phone = mount();
  edit(phone);
  expect(onEdit).toHaveBeenCalledTimes(1);
  expect(openCreate).toHaveBeenLastCalledWith('compact');
  phone.unmount();

  setViewport(1440, 900);
  edit(mount());
  expect(onEdit).toHaveBeenCalledTimes(2);
  expect(openCreate).toHaveBeenLastCalledWith('expanded');
});

it('lets a viewer cancel after going offline and never replays delete, hide or location', async () => {
  const mine = { ...post, viewer: { ...post.viewer, isAuthor: true } };
  const hook = mount(fixtureFeedPage([postItem(0, mine), setLocationItem(1)]));
  const [row, prompt] = hook.data().items;
  if (row?.kind !== 'post' || prompt?.kind !== 'prompt') throw new Error('missing rows');
  act(() => row.post.menu.onDelete?.());
  const confirm = hook.data().onConfirmDelete;
  act(() => {
    queryClientFake.setOnline(false);
  });
  act(() => {
    confirm();
    row.post.menu.onHide?.();
    prompt.onUseDevice();
  });
  expect(hook.data().deletePost?.status).toBe('idle');
  act(hook.data().onCancelDelete);
  expect(hook.data().deletePost).toBeNull();
  act(() => {
    queryClientFake.setOnline(true);
  });
  await waitFor(() => {
    expect(hook.result.current).toMatchObject({ status: 'ready', stale: false });
  });
  expect(locationFake.calls).toHaveLength(0);
  expect(hook.client.getMutationCache().getAll()).toHaveLength(0);
  expect(stub.requests.filter((r) => r.method !== 'GET')).toEqual([]);
});

it.each(['live', 'held', 'failed'] as const)(
  'pull refreshes the feed and a processing post that became %s',
  async (status) => {
    const pending = fixtureFeedPost(88, { status: 'processing' });
    const ids = [pending.id];
    vi.spyOn(postUpload, 'recentPostIds').mockReturnValue(ids);
    queryClient
      .get()
      .setQueryData(getGetPostQueryKey(pending.id), pending, { updatedAt: Date.now() + 1000 });
    const path = '/v1/posts/' + pending.id;
    stub.use([
      { method: 'GET', path, reply: json(200, { ...pending, status }) },
      { method: 'GET', path: '/v1/feed', reply: json(200, page) },
    ]);
    const hook = mount();
    // It is in the row at the top, and not in the feed, until the server has finished it.
    expect(hook.data().ownNewPosts).toEqual([]);
    expect(hook.data().upload).toMatchObject({ status: 'finishing' });
    act(hook.data().onRefresh);
    await waitFor(() => {
      expect(hook.data().ownNewPosts[0]?.post.status).toBe(status);
    });
    expect(hook.data().upload).toBeNull();
    expect(stub.requests.filter((r) => r.path === path)).toHaveLength(1);
    expect(reads().map((r) => r.query)).toEqual([{ refresh: '1' }]);
  },
);

it('a post that is being finished can be discarded, which asks first', () => {
  const pending = fixtureFeedPost(88, { status: 'processing' });
  vi.spyOn(postUpload, 'recentPostIds').mockReturnValue([pending.id]);
  queryClient
    .get()
    .setQueryData(getGetPostQueryKey(pending.id), pending, { updatedAt: Date.now() + 1000 });
  stub.use([
    { method: 'GET', path: '/v1/posts/' + pending.id, reply: json(200, pending) },
    { method: 'GET', path: '/v1/feed', reply: json(200, page) },
  ]);
  const hook = mount();
  const row = hook.data().upload;
  if (row?.status !== 'finishing') throw new Error('expected the row of a post being finished');
  act(row.onDiscard);
  expect(hook.data().deletePost).toMatchObject({ postId: pending.id, status: 'idle' });
});

it('keeps every post of this session on top, newest first', async () => {
  const [second, first] = [fixtureFeedPost(89), fixtureFeedPost(88)];
  const ids = [second.id, first.id];
  vi.spyOn(postUpload, 'recentPostIds').mockReturnValue(ids);
  for (const post of [first, second]) {
    queryClient
      .get()
      .setQueryData(getGetPostQueryKey(post.id), post, { updatedAt: Date.now() + 1000 });
  }
  stub.use([{ method: 'GET', path: '/v1/feed', reply: json(200, page) }]);
  const hook = mount();
  await waitFor(() => {
    expect(hook.data().ownNewPosts.map((own) => own.post.id)).toEqual(ids);
  });
});

it('refreshes the snapshot after saving location without refetching own post sources', async () => {
  const pending = fixtureFeedPost(88, { status: 'processing' });
  vi.spyOn(postUpload, 'recentPostIds').mockReturnValue([pending.id]);
  queryClient
    .get()
    .setQueryData(getGetPostQueryKey(pending.id), pending, { updatedAt: Date.now() + 1000 });
  stub.use([
    {
      method: 'PUT',
      path: '/v1/me/location',
      reply: json(200, {
        outcome: 'matched',
        territory: null,
        me: fixtureMe(),
        districts: [],
        officeCount: 0,
        exactDistrictCount: 0,
      }),
    },
    { method: 'GET', path: '/v1/feed', reply: json(200, page) },
  ]);
  const hook = mount();
  const prompt = hook.data().items.find((r) => r.kind === 'prompt');
  if (!prompt) throw new Error('missing prompt');
  act(prompt.onUseDevice);
  await waitFor(() => {
    expect(reads()).toHaveLength(1);
  });
  expect(reads().map((r) => r.query)).toEqual([{ refresh: '1' }]);
  expect(stub.requests.filter((r) => r.path === '/v1/posts/' + pending.id)).toHaveLength(0);
});

it('reports one open per carousel office page and none again when the page is pressed', () => {
  const first = fixtureFeedOffice(11);
  const second = fixtureFeedOffice(12);
  const third = fixtureFeedOffice(13);
  const carousel = fixtureFeedPage([issueSpotlightItem(0, [first, second, third])]);
  const hook = mount(carousel);
  const row = hook.data().items[0];
  if (row?.kind !== 'carousel') throw new Error('missing carousel');
  const at = (officeId: string) => ({
    snapshotId: carousel.snapshotId,
    position: 0,
    itemKey: `office:${officeId}`,
  });
  act(() => {
    // Page 0 is the title page; then each office page as it comes into view.
    row.onPageChange(0);
    row.onPageChange(1);
    row.onPageChange(2);
  });
  expect(tracker.record.mock.calls).toEqual([
    [{ ...at(first.id), event: 'open', value: null }],
    [{ ...at(second.id), event: 'open', value: null }],
  ]);
  const href = row.offices[1]?.href;
  if (href === undefined) throw new Error('missing page');
  hook.data().onOpenItem(row.item.id, second.id, href);
  expect(tracker.record).toHaveBeenCalledTimes(2);
  expect(peekFeedOrigin(href, Date.now())).toEqual(at(second.id));
});

it("drops a blocked author's items from the feed even when the server sends them again", async () => {
  const author = { ...post.author, id: fixtureFeedUuid(71), handle: 'fixture_blocked' };
  const blocked = fixtureFeedPost(72, { author });
  const mixed = fixtureFeedPage([postItem(0, blocked), postItem(1, post)]);
  stub.use([
    { method: 'POST', path: `/v1/users/${author.id}/block`, reply: json(200, { blocked: true }) },
    { method: 'GET', path: '/v1/feed', reply: json(200, mixed) },
  ]);
  const hook = mount(mixed);
  const row = hook.data().items[0];
  if (row?.kind !== 'post') throw new Error('missing post');
  act(() => row.post.menu.onBlock?.());
  expect(hook.data().block.target).toMatchObject({ userId: author.id });
  act(() => {
    hook.data().block.onConfirm();
  });
  await waitFor(() => {
    expect(hook.data().items.map((item) => item.item.id)).toEqual([mixed.items[1]?.id]);
  });
  await waitFor(() => {
    expect(reads().length).toBeGreaterThan(0);
  });
  expect(hook.data().items.map((item) => item.item.id)).toEqual([mixed.items[1]?.id]);
});

it('releases the splash once, when Home first leaves loading', async () => {
  stub.use([{ method: 'GET', path: '/v1/feed', reply: json(200, page) }]);
  const hook = renderHookWithClient(() => useHomeViewModel());
  expect(hook.result.current.status).toBe('loading');
  expect(splash.hideAsync).not.toHaveBeenCalled();
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  expect(splash.hideAsync).toHaveBeenCalledTimes(1);
  act(() => {
    ready(hook.result.current).onLoadNewer();
  });
  await waitFor(() => {
    expect(reads()).toHaveLength(2);
  });
  hook.rerender();
  expect(splash.hideAsync).toHaveBeenCalledTimes(1);
});

it('attributes a card replaced at a visible place to its own snapshot and key', async () => {
  const hook = mount();
  const shown = hook.data().items[0];
  if (shown === undefined) throw new Error('missing item');
  hook.data().onVisibleChange([shown.item.id]);
  expect(tracker.visibleChanged).toHaveBeenLastCalledWith([
    { id: shown.item.id, snapshotId: page.snapshotId, position: 0, itemKey: shown.item.key },
  ]);
  // A refresh puts another card at the same place, from a new snapshot.
  const snapshotId = fixtureFeedUuid(900);
  const other = fixtureFeedPost(901);
  const replacement = { ...postItem(0, other), id: `${snapshotId}:0`, snapshotId };
  act(() => {
    hook.client.setQueryData(
      feedQueryKey(),
      fixtureFeedData([fixtureFeedPage([replacement], null, snapshotId)]),
    );
  });
  await waitFor(() => {
    expect(hook.data().items[0]?.item.id).toBe(replacement.id);
  });
  hook.data().onVisibleChange([shown.item.id, replacement.id]);
  expect(tracker.visibleChanged).toHaveBeenLastCalledWith([
    { id: replacement.id, snapshotId, position: 0, itemKey: replacement.key },
  ]);
});

it('the card follows the registry', async () => {
  resetNudgeVisitForTests();
  linksFake.appPromotionSupported = true;
  stub.use([
    {
      method: 'GET',
      path: '/v1/suggestions',
      reply: json(200, { items: [], nextCursor: null }),
    },
    { method: 'GET', path: '/v1/offices', reply: json(200, { items: [], nextCursor: null }) },
  ]);
  const closedAt = new Date().toISOString();

  // Expanded, the bar closed and no inline nudge showing: the card stands in the right column.
  layout.wide = true;
  storageFake.seed({ 'appBar.closedAt': closedAt });
  const closed = mount();
  await waitFor(() => {
    expect(closed.data().aside?.showGetAppCard).toBe(true);
  });
  closed.unmount();

  // The bar showing: no card (rule 4).
  storageFake.reset();
  const showing = mount();
  expect(showing.data().aside).not.toBeNull();
  expect(showing.data().aside?.showGetAppCard).toBe(false);
  showing.unmount();

  // Not expanded: no right column, whatever the registry answers.
  layout.wide = false;
  storageFake.seed({ 'appBar.closedAt': closedAt });
  const narrow = mount();
  expect(narrow.data().aside).toBeNull();
});

// The landing page's Home stays mounted under the sign-in flow and turns into this Home once the
// visitor signs in; E-FEED-01 refuses an account mid-onboarding, and sign-up ends by returning to it.
it('asks for no feed while sign-up is unfinished, and for the first page once it ends', async () => {
  writeMeToCache(queryClient.get(), fixtureMe({ onboardingStep: 'location' }));
  stub.use([{ method: 'GET', path: '/v1/feed', reply: json(200, page) }]);
  const hook = renderHookWithClient(() => useHomeViewModel());
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(reads()).toHaveLength(0);
  act(() => {
    writeMeToCache(hook.client, fixtureMe({ onboardingStep: 'done' }));
  });
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  expect(reads().map((r) => r.query)).toEqual([{}]);
});

it('while sharing is open, an office and a share open the window with the origin of their item', () => {
  openSharing();
  const hook = mount();
  const office = hook.data().items.find((row) => row.kind === 'office');
  if (office?.kind !== 'office') throw new Error('no office');
  act(() => {
    office.menu.onShare?.();
  });
  expect(takeShared()).toMatchObject({
    type: 'office',
    key: office.office.office.id,
    feedOrigin: { itemKey: office.item.key },
  });
  expect(hook.data().shareItemId).toBeNull();
});

it('a post of photos keeps the menu while sharing is open', async () => {
  openSharing();
  const hook = mount();
  const post = hook.data().items.find((row) => row.kind === 'post');
  if (post?.kind !== 'post') throw new Error('no post');
  act(() => {
    post.post.onShare?.();
  });
  expect(takeShared()).toBeNull();
  await waitFor(() => {
    expect(hook.data().shareMenu.open).toBe(true);
  });
});
