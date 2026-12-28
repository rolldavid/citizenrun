import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { RefObject } from 'react';
import type { ViewInstance } from 'react-native';
import { expect, it, vi } from 'vitest';
import { renderWithProviders, setViewport } from '@/test/render';
import { writeMeToCache } from '@/features/system';
import { NowOverrideContext } from '@/lib/now';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { feedQueryKey } from '@/lib/optimistic-feed';
import {
  fixtureFeedData,
  fixtureFeedPage,
  fixtureFeedPost,
  postItem,
} from '@/lib/optimistic-feed.fixtures';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { queryClient } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';
import type * as SafetyModule from '@/features/safety';
import type * as ListModule from '@/ui/components/list';
import { useScreenTop } from '@/ui/components/screen';
import { emitReselect } from '@/ui/shells/reselect';
import { size, space } from '@/ui/tokens';
import type { Row } from '../components/feed-items';
import {
  homeExpandedAside,
  homeFeed,
  homeItemDeadline,
  homeItemResults,
  homeMenuOpen,
  homeWhyOpen,
  uploadFailed,
} from '../view-models/home.fixtures';
import type { HomeData } from '../view-models/home.types';
import { useHomeViewModel } from '../view-models/use-home-view-model';
import { HomeScreenView } from './home-feed-screen';

// The setup's expo-router, with the pathname the view-model's get-app card reads.
vi.mock('expo-router', async () => {
  const { TestLink, useTestIsFocused, useTestNavigation } = await import('@/test/router');
  const { routerModule } = await import('@/test/router-mock');
  return {
    Link: TestLink,
    useRouter: () => routerModule.router,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
    useFocusEffect: (effect: Parameters<typeof routerModule.useFocusEffect>[0]): void => {
      routerModule.useFocusEffect(effect);
    },
    usePathname: (): string => routerModule.usePathname(),
  };
});
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('no assets expected');
  },
}));

let top: ListModule.ListProps<Row>['onAtTopChange'];
let anchor: RefObject<ViewInstance | null>;
vi.mock('@/ui/components/list', async (original) => {
  const actual = await original<typeof ListModule>();
  return {
    ...actual,
    List: (props: ListModule.ListProps<Row>) => {
      top = props.onAtTopChange;
      const first = props.items[0];
      const screenTop = useScreenTop();
      // Only a populated list needs help laying out its first cell in jsdom.
      if (!first) return <actual.List {...props} />;
      return (
        <>
          {screenTop}
          {props.renderItem(first, 0)}
        </>
      );
    },
  };
});
vi.mock('@/features/safety', async (original) => ({
  ...(await original<typeof SafetyModule>()),
  ShareMenu: (props: { anchor: RefObject<ViewInstance | null> }) => {
    anchor = props.anchor;
    return null;
  },
}));

function draw(data: Partial<HomeData>, stale = false) {
  const vm = { ...homeFeed, stale, data: { ...homeFeed.data, ...data } };
  return <HomeScreenView vm={vm} />;
}

it('draws the aside in the one right column the screen gives it', () => {
  setViewport(1440, 900);
  const aside = homeExpandedAside.data.aside;
  if (!aside) throw new Error('missing aside');
  const view = renderWithProviders(draw({ items: [], aside }));
  const modules = screen.getByTestId('feed.right-column');
  // A column stands a column gap from the feed, less the room it holds for a shadow. A second one
  // inside it would start further right and be cut by the first.
  const columns: HTMLElement[] = [];
  for (let at = modules.parentElement; at !== null; at = at.parentElement) {
    if (at.style.marginLeft === `${String(size.columnGap - space.x6)}px`) columns.push(at);
  }
  expect(columns).toHaveLength(1);
  expect(columns[0]?.style.width).toBe(`${String(size.rightColumn + 2 * space.x6)}px`);
  view.unmount();
});

it('keeps today in the ledger and drops expired and closed deadlines on a cached page', () => {
  setViewport(1440, 900);
  const aside = homeExpandedAside.data.aside;
  if (!aside || typeof aside.deadlines === 'string') throw new Error('missing deadlines');
  const deadlines = aside.deadlines.map((entry, index) =>
    index === 2
      ? { ...entry, office: { ...entry.office, filingStatus: 'closed' as const } }
      : entry,
  );
  const show = (time: string) => (
    <NowOverrideContext.Provider value={new Date(time)}>
      {draw({ items: [], aside: { ...aside, deadlines } })}
    </NowOverrideContext.Provider>
  );
  const view = renderWithProviders(show('2026-11-25T04:59:00Z'));
  const ledger = screen.getByTestId('feed.aside-deadlines-live');
  const links = within(ledger).getAllByRole('link');
  const today = deadlines[1];
  if (!today) throw new Error('missing office closing today');
  expect(links).toHaveLength(3);
  // The office closing today leads the module as its featured card.
  const card = within(ledger).getByTestId('feed.aside-deadlines-live-lead');
  expect(card.textContent).toContain('closes Tue, Nov 24');
  expect(card.textContent).toContain('Closes today');
  expect(card.contains(links[0] ?? null)).toBe(true);
  expect(links[0]?.getAttribute('data-testid')).toBe(
    `feed.aside-deadlines-live-${today.office.id}`,
  );
  expect(ledger.textContent).toContain('Confirm with your election office.');
  view.rerender(show('2026-11-25T05:00:00Z'));
  expect(within(ledger).getAllByRole('link')).toHaveLength(2);
  expect(ledger.contains(links[0] ?? null)).toBe(false);
  view.rerender(show('2026-12-19T20:00:00Z'));
  expect(screen.queryByTestId('feed.aside-deadlines-live')).toBeNull();
  expect(screen.getByTestId('feed.aside-people')).toBeTruthy();
});

it('leads the right column with a featured card, and with none where the feed holds a poster', () => {
  setViewport(1440, 900);
  const { aside } = homeExpandedAside.data;
  const [reminder] = homeItemDeadline.data.items;
  const [poster] = homeItemResults.data.items;
  if (!reminder || !poster) throw new Error('missing items');
  const show = (items: HomeData['items']) => (
    <NowOverrideContext.Provider value={new Date('2026-11-15T17:00:00Z')}>
      {draw({ items, aside })}
    </NowOverrideContext.Provider>
  );
  const view = renderWithProviders(show([reminder]));
  const lead = 'feed.aside-deadlines-live-lead';
  const count = within(screen.getByTestId('feed.aside-deadlines-live')).getAllByRole('link').length;
  expect(screen.getByTestId(lead)).toBeTruthy();
  view.rerender(show([reminder, poster]));
  expect(screen.queryByTestId(lead)).toBeNull();
  expect(within(screen.getByTestId('feed.aside-deadlines-live')).getAllByRole('link')).toHaveLength(
    count,
  );
});

it('removes a cached deadline at the stated closing time in the jurisdiction', () => {
  setViewport(1440, 900);
  const aside = homeExpandedAside.data.aside;
  if (!aside || typeof aside.deadlines === 'string') throw new Error('missing deadlines');
  const entry = aside.deadlines[0];
  if (!entry) throw new Error('missing deadline');
  const office = {
    ...entry.office,
    jurisdiction: { ...entry.office.jurisdiction, timezone: 'America/New_York' },
    filingDeadline: { date: '2026-11-20', time: '17:00', timezone: null },
  };
  const show = (time: string) => (
    <NowOverrideContext.Provider value={new Date(time)}>
      {draw({ items: [], aside: { ...aside, deadlines: [{ ...entry, office }] } })}
    </NowOverrideContext.Provider>
  );
  const view = renderWithProviders(show('2026-11-20T21:59:00Z'));
  expect(screen.getByTestId('feed.aside-deadlines-live')).toBeTruthy();
  view.rerender(show('2026-11-20T22:00:00Z'));
  expect(screen.queryByTestId('feed.aside-deadlines-live')).toBeNull();
});

it('closes a cached filing reminder, its explanation and Run at the sourced minute', () => {
  setViewport(360, 740);
  const row = homeItemDeadline.data.items[0];
  if (row?.kind !== 'office' || row.item.type !== 'deadline') throw new Error('missing deadline');
  const { filingDeadline } = row.office.office;
  const item = { ...row.item, election: { ...row.item.election, filingDeadline } };
  const onRun = vi.fn();
  const office = { ...row.office, actions: { ...row.office.actions, onRun } };
  const items = [{ ...row, item, office }];
  const why = {
    itemId: item.id,
    reason: item.reason,
    personalizeHref: '/settings/privacy',
    onHide: vi.fn(),
  };
  const show = (time: string, explain = false) => (
    <NowOverrideContext.Provider value={new Date(time)}>
      {draw({ items, why: explain ? why : null })}
    </NowOverrideContext.Provider>
  );
  const view = renderWithProviders(show('2026-11-20T21:59:59Z'));
  const box = () => screen.getByTestId('feed.item-box');
  const run = () => screen.getByTestId('feed.item-run');
  expect(box().getAttribute('aria-label')).toContain('at 5:00 pm Eastern');
  expect(screen.getByText(/is coming up/)).toBeTruthy();
  expect(run().getAttribute('aria-disabled')).not.toBe('true');
  fireEvent.click(run());
  expect(onRun).toHaveBeenCalledTimes(1);

  const cutoff = '2026-11-20T22:00:00Z';
  view.rerender(show(cutoff));
  expect(box().getAttribute('aria-label')).toContain('Filing is closed.');
  expect(box().getAttribute('href')).toBe(row.boxHref);
  expect(screen.getByTestId('feed.item-closing').textContent).toBe('Filing closed Fri, Nov 20.');
  expect(screen.queryByText(/is coming up/)).toBeNull();
  expect(run().getAttribute('aria-disabled')).toBe('true');
  expect(run().getAttribute('aria-label')).toContain('Filing closed');
  fireEvent.click(run());
  expect(onRun).toHaveBeenCalledTimes(1);
  view.rerender(show(cutoff, true));
  const sheet = within(screen.getByTestId('feed.why-sheet'));
  expect(sheet.queryByText(/is coming up/)).toBeNull();
  expect(sheet.getByText('Filing closed Fri, Nov 20.')).toBeTruthy();
});

it('closes the reminder, its explanation, the ledger and Run at the sourced minute while mounted', () => {
  vi.useFakeTimers();
  try {
    // 16:59:59 in Chicago; the screen keeps focus and nothing supplies a new time.
    vi.setSystemTime(new Date('2026-11-20T22:59:59Z'));
    setViewport(1440, 900);
    const row = homeItemDeadline.data.items[0];
    if (row?.kind !== 'office' || row.item.type !== 'deadline') throw new Error('missing deadline');
    const aside = homeExpandedAside.data.aside;
    const listed = aside && typeof aside.deadlines !== 'string' ? aside.deadlines[0] : undefined;
    if (!aside || !listed) throw new Error('missing deadlines');
    const filingDeadline = { date: '2026-11-20', time: '17:00', timezone: 'America/Chicago' };
    const summary = { ...row.office.office, filingDeadline };
    const item = {
      ...row.item,
      office: { ...row.item.office, filingDeadline },
      election: { ...row.item.election, filingDeadline },
    };
    const onRun = vi.fn();
    const office = { ...row.office, office: summary, actions: { ...row.office.actions, onRun } };
    const why = {
      itemId: item.id,
      reason: item.reason,
      personalizeHref: '/settings/privacy',
      onHide: vi.fn(),
    };
    renderWithProviders(
      draw({
        items: [{ ...row, item, office }],
        why,
        aside: { ...aside, deadlines: [{ ...listed, office: summary }] },
      }),
    );
    const run = () => screen.getByTestId('feed.item-run');
    const sheet = () => within(screen.getByTestId('feed.why-sheet'));
    expect(run().getAttribute('aria-disabled')).not.toBe('true');
    expect(sheet().queryByText('Filing closed Fri, Nov 20.')).toBeNull();
    expect(screen.getByTestId('feed.aside-deadlines-live')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(screen.getByTestId('feed.item-box').getAttribute('aria-label')).toContain(
      'Filing is closed.',
    );
    expect(screen.getByTestId('feed.item-closing').textContent).toBe('Filing closed Fri, Nov 20.');
    expect(run().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(run());
    expect(onRun).not.toHaveBeenCalled();
    expect(sheet().getByText('Filing closed Fri, Nov 20.')).toBeTruthy();
    expect(screen.queryByTestId('feed.aside-deadlines-live')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('keeps Run available through an untimed final day and a running plan reachable afterwards', () => {
  const row = homeFeed.data.items.find((entry) => entry.item.type === 'deadline');
  if (row?.kind !== 'office') throw new Error('missing deadline');
  const onRun = vi.fn();
  const show = (time: string, runState: 'idle' | 'running') => {
    const office = {
      ...row.office,
      actions: { ...row.office.actions, runState, onRun },
    };
    return (
      <NowOverrideContext.Provider value={new Date(time)}>
        {draw({ items: [{ ...row, office }] })}
      </NowOverrideContext.Provider>
    );
  };
  const view = renderWithProviders(show('2026-11-25T04:59:59Z', 'idle'));
  const run = () => screen.getByTestId('feed.item-run');
  expect(run().getAttribute('aria-label')).toBe('Run for this office');
  expect(screen.getByText(/is coming up/)).toBeTruthy();
  const midnight = '2026-11-25T05:00:00Z';
  view.rerender(show(midnight, 'idle'));
  expect(run().getAttribute('aria-disabled')).toBe('true');
  expect(screen.queryByText(/is coming up/)).toBeNull();
  view.rerender(show(midnight, 'running'));
  expect(screen.getByTestId('feed.item-box').getAttribute('aria-label')).toContain(
    'Filing is closed.',
  );
  expect(run().getAttribute('aria-label')).toContain('Running');
  fireEvent.click(run());
  expect(onRun).toHaveBeenCalledTimes(1);
});

it.each([360, 1440])(
  'returns focus to the item button after Escape and the Why sheet at %i',
  (width) => {
    vi.useFakeTimers();
    try {
      setViewport(width, 900);
      const row = homeFeed.data.items.find(
        (item) => item.item.id === homeMenuOpen.data.openMenuItemId,
      );
      if (!row) throw new Error('missing menu item');
      const items = [row];
      const onOpenMenu = vi.fn();
      const view = renderWithProviders(draw({ items, onOpenMenu }));
      const opener = screen.getByRole('button', { name: 'More actions' });
      expect(opener.getAttribute('data-testid')).toBe('feed.item-menu');
      const onCloseMenu = vi.fn();
      const settle = () => {
        act(() => {
          vi.advanceTimersByTime(500);
        });
      };
      const open = () => {
        fireEvent.click(opener);
        expect(onOpenMenu).toHaveBeenLastCalledWith(row.item.id);
        view.rerender(draw({ items, openMenuItemId: row.item.id, onCloseMenu }));
        settle();
      };
      open();
      fireEvent.keyDown(document, { key: 'Escape' });
      fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
      expect(onCloseMenu).toHaveBeenCalledTimes(1);
      view.rerender(draw({ items, onOpenMenu }));
      settle();
      expect(document.activeElement).toBe(opener);
      open();
      expect(onOpenMenu).toHaveBeenCalledTimes(2);
      const why = screen.getByRole('menuitem', { name: 'Why am I seeing this?' });
      expect(why.getAttribute('data-testid')).toBe('feed.item-why');
      act(() => {
        why.focus();
      });
      fireEvent.click(why);
      view.rerender(draw({ items, why: homeWhyOpen.data.why }));
      settle();
      const sheet = screen.getByTestId('feed.why-sheet');
      expect(sheet.contains(document.activeElement)).toBe(true);
      view.rerender(draw({ items }));
      settle();
      expect(screen.queryByTestId('feed.why-sheet')).toBeNull();
      expect(document.activeElement).toBe(opener);
    } finally {
      vi.useRealTimers();
    }
  },
);

it('follows successive empty cursors through the feed query and renders the next post', async () => {
  setViewport(360, 740);
  const client = queryClient.get();
  writeMeToCache(client, fixtureMe());
  const snapshotCreatedAt = new Date().toISOString();
  const first = { ...fixtureFeedPage([], 'page-2'), snapshotCreatedAt };
  const next = { ...fixtureFeedPage([], 'page-3'), snapshotCreatedAt };
  const post = fixtureFeedPost(2);
  if (!post.caption) throw new Error('missing post caption');
  const last = { ...fixtureFeedPage([postItem(0, post)]), snapshotCreatedAt };
  client.setQueryData(feedQueryKey(), fixtureFeedData([first]));
  const stub = installApiStub([
    {
      method: 'GET',
      path: '/v1/feed',
      reply: ({ query }) => json(200, query['cursor'] === 'page-2' ? next : last),
    },
  ]);
  try {
    configureTestApiClient();
    const { result } = renderHookWithClient(useHomeViewModel);
    const initial = result.current;
    const view = renderWithProviders(<HomeScreenView vm={initial} />);
    await waitFor(() => {
      expect(client.getQueryData(feedQueryKey())).toMatchObject({ pages: [first, next] });
      expect(result.current).not.toBe(initial);
      expect(result.current).toMatchObject({ data: { listStatus: 'ready', items: [] } });
    });
    view.rerender(<HomeScreenView vm={result.current} />);
    await waitFor(() => {
      expect(result.current).toMatchObject({ data: { items: [{ kind: 'post' }] } });
    });
    view.rerender(<HomeScreenView vm={result.current} />);
    const caption = screen.getByTestId('feed.item-caption');
    expect(caption.textContent).toBe(`@${post.author.handle} ${post.caption}`);
    expect(screen.getByTestId('feed.item-menu')).toBeTruthy();
    expect(stub.requests.filter((r) => r.path === '/v1/feed').map((r) => r.query)).toEqual([
      { cursor: 'page-2' },
      { cursor: 'page-3' },
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('continues past fully filtered pages until an item is visible without refreshing', () => {
  const onEndReached = vi.fn();
  const onRefresh = vi.fn();
  const data = { items: [], onEndReached, onRefresh };
  const view = renderWithProviders(draw(data));
  expect(onEndReached).toHaveBeenCalledTimes(1);
  view.rerender(draw(data));
  expect(onEndReached).toHaveBeenCalledTimes(1);
  view.rerender(draw({ ...data, listStatus: 'loadingMore' }));
  expect(screen.getAllByRole('progressbar')).toHaveLength(2);
  view.rerender(draw(data));
  expect(onEndReached).toHaveBeenCalledTimes(2);
  view.rerender(draw({ ...data, items: homeFeed.data.items }));
  expect(screen.getByTestId('feed.item-menu')).toBeTruthy();
  expect(onEndReached).toHaveBeenCalledTimes(2);
  expect(onRefresh).not.toHaveBeenCalled();
});

it('continues after a fast empty page even when there was no loading render', () => {
  const onEndReached = vi.fn();
  const view = renderWithProviders(draw({ onEndReached }));
  expect(onEndReached).not.toHaveBeenCalled();
  view.rerender(draw({ items: [], onEndReached }));
  expect(onEndReached).toHaveBeenCalledTimes(1);
  view.rerender(draw({ items: [], onEndReached }));
  expect(onEndReached).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('You are caught up')).toBeNull();
});

it('keeps failed upload actions reachable on an empty offline page and pages on reconnect', () => {
  const onEndReached = vi.fn();
  const data = { items: [], upload: uploadFailed.data.upload, onEndReached };
  const view = renderWithProviders(draw(data, true));
  const upload = within(screen.getByTestId('feed.upload'));
  expect(upload.getByRole('button', { name: 'Try again' }).getAttribute('data-testid')).toBe(
    'feed.upload-retry',
  );
  expect(upload.getByRole('button', { name: 'Discard post' }).getAttribute('data-testid')).toBe(
    'feed.upload-discard',
  );
  expect(onEndReached).not.toHaveBeenCalled();
  view.rerender(draw(data));
  expect(onEndReached).toHaveBeenCalledTimes(1);
});

it('keeps an empty continuation failure retryable and stops at the explicit end', () => {
  const onEndReached = vi.fn();
  const onRetryMore = vi.fn();
  const data = { items: [], onEndReached, onRetryMore };
  const view = renderWithProviders(draw({ ...data, listStatus: 'moreFailed' }));
  const retry = screen.getByRole('button', { name: 'Try again' });
  expect(retry.getAttribute('data-testid')).toBe('feed.list-retry-more');
  fireEvent.click(retry);
  expect(onRetryMore).toHaveBeenCalledTimes(1);
  view.rerender(draw({ ...data, listStatus: 'end', endOfFeed: true }));
  expect(screen.getByText('You are caught up')).toBeTruthy();
  expect(onEndReached).not.toHaveBeenCalled();
});

it('waits for connectivity and the end of a refresh before reloading a stale snapshot', () => {
  const onLoadNewer = vi.fn();
  const onEndReached = vi.fn();
  const data = { items: [], staleSnapshot: true, onLoadNewer, onEndReached };
  const view = renderWithProviders(draw(data, true));
  view.rerender(
    <HomeScreenView vm={{ ...homeFeed, data: { ...homeFeed.data, ...data }, refreshing: true }} />,
  );
  expect(onLoadNewer).not.toHaveBeenCalled();
  view.rerender(draw(data));
  expect(onLoadNewer).toHaveBeenCalledTimes(1);
  expect(onEndReached).not.toHaveBeenCalled();
});

it.each(['offline', 'refreshing'])(
  'keeps a New posts request made while %s until the stale feed can reload',
  (state) => {
    const onLoadNewer = vi.fn();
    const view = renderWithProviders(draw({ onLoadNewer }));
    act(() => top?.(false));
    const data = { ...homeFeed.data, staleSnapshot: true, onLoadNewer };
    const paused = {
      ...homeFeed,
      data,
      stale: state === 'offline',
      refreshing: state === 'refreshing',
    };
    view.rerender(<HomeScreenView vm={paused} />);
    fireEvent.click(screen.getByTestId('feed.new-posts'));
    act(() => top?.(true));
    expect(screen.queryByTestId('feed.new-posts')).toBeNull();
    expect(onLoadNewer).not.toHaveBeenCalled();
    view.rerender(draw(data));
    view.rerender(draw(data));
    expect(onLoadNewer).toHaveBeenCalledTimes(1);
  },
);

it('loads an empty stale page once per snapshot, including another empty page', () => {
  const onLoadNewer = vi.fn();
  const onEndReached = vi.fn();
  const data = { items: [], staleSnapshot: true, onLoadNewer, onEndReached };
  const view = renderWithProviders(draw(data));
  expect(onLoadNewer).toHaveBeenCalledTimes(1);
  view.rerender(draw(data));
  expect(onLoadNewer).toHaveBeenCalledTimes(1);
  view.rerender(draw({ ...data, snapshotId: 'next' }));
  expect(onLoadNewer).toHaveBeenCalledTimes(2);
  expect(onEndReached).not.toHaveBeenCalled();
});

it('reselection scrolls a stale list without loading a page, and the pill loads normally', () => {
  const onLoadNewer = vi.fn();
  const data = { items: [], onLoadNewer };
  const view = renderWithProviders(draw(data));
  act(() => top?.(false));
  view.rerender(draw({ ...data, staleSnapshot: true }));
  act(() => {
    emitReselect('home');
    top?.(true);
  });
  expect(onLoadNewer).not.toHaveBeenCalled();
  act(() => top?.(false));
  fireEvent.click(screen.getByTestId('feed.new-posts'));
  act(() => top?.(true));
  expect(onLoadNewer).toHaveBeenCalledTimes(1);
});

it('routes offline retry to an ordinary reload and leaves delete cancellable', () => {
  const onLoadNewer = vi.fn(),
    onRefresh = vi.fn(),
    onCancelDelete = vi.fn();
  const data = { items: [], onLoadNewer, onRefresh, onCancelDelete };
  const view = renderWithProviders(draw(data, true));
  fireEvent.click(screen.getByTestId('feed.screen-offline-retry'));
  expect(onLoadNewer).toHaveBeenCalledTimes(1);
  expect(onRefresh).not.toHaveBeenCalled();
  view.rerender(
    draw({ ...data, deletePost: { postId: 'fixture', status: 'idle', errorCode: null } }, true),
  );
  expect(screen.getByTestId('feed.delete-confirm').getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(screen.getByTestId('feed.delete-cancel'));
  expect(onCancelDelete).toHaveBeenCalledTimes(1);
});

it.each([820, 1440])(
  'anchors sharing to an existing row and a mounted fallback at width %i',
  (width) => {
    setViewport(width, 900);
    for (const kind of ['post', 'office']) {
      const row = homeFeed.data.items.find((item) => item.kind === kind);
      if (!row) throw new Error('no fixture');
      const data = { items: [row], shareItemId: row.item.id, openMenuItemId: null };
      const view = renderWithProviders(draw(data));
      const origin = anchor.current;
      expect(origin).not.toBeNull();
      view.rerender(draw({ ...data, items: [] }));
      expect(anchor.current).not.toBeNull();
      expect(anchor.current).not.toBe(origin);
      view.unmount();
    }
  },
);
