import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement, useEffect, useImperativeHandle } from 'react';
import type { JSX, ReactElement, ReactNode, Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { requestNudge } from '@/features/nudges';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { NowOverrideContext } from '@/lib/now';
import { setViewerPresence } from '@/lib/viewer';
import { configureTestApiClient, installApiStub } from '@/test/api-stub';
import { resetNudgeVisitForTests } from '@/test/nudges';
import { linksFake } from '@/test/platform/links';
import { storageFake } from '@/test/platform/storage';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, routerCalls, setRoute, setScreenFocused } from '@/test/router-mock';
import { useActiveShortcuts } from '@/ui/shortcuts';
import { gesture } from '@/ui/tokens';

import { homeExpandedAside, homeFeed, uploadProgress } from '../view-models/home.fixtures';
import type { HomeData, HomeItem, HomeViewModel } from '../view-models/home.types';

import { HomeScreenView } from './home-feed-screen';

/** The methods of the library's list that the screen's list calls. */
type Handle = {
  scrollToOffset: () => void;
  scrollToEnd: () => void;
  scrollToIndex: () => void;
  getScrollableNode: () => null;
};

/** What the screen's list hands the list library, as far as the stand-in reads it. */
type Handed = {
  ref?: Ref<Handle>;
  data?: readonly unknown[] | null;
  renderItem?:
    ((info: { item: unknown; index: number; target: 'Cell' }) => ReactElement | null) | null;
  keyExtractor?: (item: unknown, index: number) => string;
  ListHeaderComponent?: ReactNode;
  ListFooterComponent?: ReactNode;
};

// jsdom lays nothing out, so the library draws a header and a footer and no item there. A stand-in
// that draws the header and every item takes its place: the screen's own list, its cells and its
// keys are the real ones.
vi.mock('@shopify/flash-list', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  function StandIn(props: Handed): ReactElement {
    const { ref, data, renderItem, keyExtractor, ListHeaderComponent: header } = props;
    // The stand-in draws no scroll element, so there is nothing to scroll and no node to give.
    useImperativeHandle(
      ref,
      () => ({
        scrollToOffset: () => undefined,
        scrollToEnd: () => undefined,
        scrollToIndex: () => undefined,
        getScrollableNode: () => null,
      }),
      [],
    );
    const items = data ?? [];
    return createElement(
      'div',
      { 'data-stand-in': 'list' },
      createElement('div', { 'data-part': 'header' }, header),
      items.map((item, index) =>
        createElement(
          'div',
          { key: keyExtractor?.(item, index) ?? String(index), 'data-cell': index },
          renderItem?.({ item, index, target: 'Cell' }),
        ),
      ),
    );
  }
  return { ...actual, FlashList: StandIn };
});

// The router as the nudges read it, with the pathname and the screen's focus; links are anchors.
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { TestLink, useTestIsFocused, useTestNavigation } = await import('@/test/router');
  return {
    ...routerModule,
    useRouter: () => routerModule.router,
    Link: TestLink,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
  };
});
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
vi.mock('expo-image', () => {
  const Image = (): null => null;
  Image.prefetch = (): Promise<boolean> => Promise.resolve(true);
  return { Image };
});
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('no assets expected');
  },
}));

type Ready = Extract<HomeViewModel, { status: 'ready' }>;

const PHONE = [430, 932] as const;
const DESKTOP = [1440, 900] as const;
/** A day on which the fixtures' filing windows are open, so the ledger is drawn. */
const NOW = new Date('2026-10-02T00:00:00Z');
const CELL = 'feed.list-cell';

/** The keys that are live, as the shortcut list would name them. */
const live = { keys: [] as string[] };

function LiveKeys(): null {
  const list = useActiveShortcuts();
  useEffect(() => {
    live.keys = list.map((entry) => entry.key);
  }, [list]);
  return null;
}

function Page({ vm }: { vm: HomeViewModel }): JSX.Element {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <HomeScreenView vm={vm} />
      <LiveKeys />
    </NowOverrideContext.Provider>
  );
}

/** Renders Home from one view-model, in place of whatever was drawn before. */
function draw(vm: HomeViewModel, viewport: readonly [number, number] = PHONE): void {
  cleanup();
  live.keys = [];
  setViewport(viewport[0], viewport[1]);
  renderWithProviders(<Page vm={vm} />);
}

/** A feed fixture with its first items only, and some of its data replaced. */
function feed(base: Ready, count: number, data: Partial<HomeData> = {}): Ready {
  return { ...base, data: { ...base.data, items: base.data.items.slice(0, count), ...data } };
}

function pressKey(key: string): void {
  act(() => {
    linksFake.emitKey({
      key,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      inTextField: false,
      preventDefault: () => undefined,
    });
  });
}

/** The posts and cards Home draws, by their own test id. */
function items(): HTMLElement[] {
  return screen.getAllByTestId('feed.item');
}

function cells(): HTMLElement[] {
  return screen.getAllByTestId(CELL);
}

function focusCell(index: number): HTMLElement {
  const cell = cells()[index];
  if (cell === undefined) throw new Error(`no cell ${String(index)}`);
  act(() => {
    cell.focus();
  });
  return cell;
}

/** True when `first` stands before `second` in the page. */
function before(first: Element, second: Element): boolean {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

beforeEach(() => {
  resetNudgeVisitForTests();
  linksFake.appPromotionSupported = true;
  setViewerPresence('signedIn');
  // The bar was closed now, so it holds no nudge and no card back.
  storageFake.seed({ 'appBar.closedAt': new Date().toISOString() });
  installApiStub([
    { method: 'POST', path: '/v1/me/events', reply: { kind: 'empty', status: 204 } },
  ]);
  configureTestApiClient();
  setRoute('/');
  markNavigationReady();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetNudgeVisitForTests();
  resetRouterMock();
  resetNavigationState();
  setViewerPresence('unknown');
});

describe('Home, the nudge and the card', () => {
  it("the post nudge takes the upload row's place", () => {
    requestNudge('after_post', '/create');
    // While the post is on its way the row stands there, and the nudge waits.
    draw(feed(uploadProgress, 1));
    expect(screen.getByTestId('feed.upload')).toBeTruthy();
    expect(screen.queryByTestId('nudge.after_post')).toBeNull();

    // The post is published: the row has left and the nudge stands in its place, under the app
    // bar and above the first item.
    draw(feed(homeFeed, 1));
    expect(screen.queryByTestId('feed.upload')).toBeNull();
    const nudge = screen.getByTestId('nudge.after_post');
    const first = screen.getAllByTestId('feed.item')[0];
    if (first === undefined) throw new Error('no feed item');
    expect(before(nudge, first)).toBe(true);
    expect(before(screen.getByTestId('feed.messages-button'), nudge)).toBe(true);
    // One thing at a time in that place, and nothing round it but the list's own header.
    const header = nudge.closest('[data-part="header"]');
    expect(header).not.toBeNull();
    expect(header?.contains(first)).toBe(false);
  });

  it('nothing stands there until a post asks', () => {
    draw(feed(homeFeed, 1));
    expect(screen.queryByTestId('nudge.after_post')).toBeNull();
    expect(screen.queryByTestId('feed.upload')).toBeNull();
    expect(cells()).toHaveLength(1);
    // The list's header holds nothing then, and keeps no room.
    expect(document.querySelector('[data-part="header"]')?.textContent).toBe('');
  });

  it("the card is the right column's last module", () => {
    const aside = homeExpandedAside.data.aside;
    if (aside === null) throw new Error('the fixture has no right column');
    draw(feed(homeExpandedAside, 1, { aside: { ...aside, showGetAppCard: true } }), DESKTOP);
    const column = screen.getByTestId('feed.right-column');
    const card = screen.getByTestId('nudge.right_rail');
    expect(column.lastElementChild?.contains(card)).toBe(true);
    // After the ledger and the suggested follows, in the order the column reads.
    const ledger = within(column).getByTestId('feed.aside-deadlines-live');
    const people = within(column).getByTestId('feed.aside-people');
    expect(before(ledger, people)).toBe(true);
    expect(before(people, card)).toBe(true);
    expect(column.children).toHaveLength(3);

    // Without the flag nothing of the card is drawn, and nothing takes its place.
    draw(feed(homeExpandedAside, 1, { aside: { ...aside, showGetAppCard: false } }), DESKTOP);
    expect(screen.queryByTestId('nudge.right_rail')).toBeNull();
    expect(screen.getByTestId('feed.right-column').children).toHaveLength(2);
  });
});

describe('Home, the keyboard', () => {
  it('a phone has no box round each item, and so no stop "Item 1" before a post', () => {
    draw(feed(homeFeed, 2));
    expect(cells().map((cell) => cell.getAttribute('aria-label'))).toEqual(['Item 1', 'Item 2']);
    expect(cells().every((cell) => cell.getAttribute('role') === 'group')).toBe(true);
    const drawn = items().length;

    linksFake.setKeysSupported(false);
    draw(feed(homeFeed, 2));
    expect(screen.queryAllByTestId(CELL)).toEqual([]);
    expect(screen.queryByLabelText('Item 1')).toBeNull();
    expect(items()).toHaveLength(drawn);
  });

  it('a covered Home registers no keys', () => {
    setScreenFocused(false);
    draw(feed(homeFeed, 2));
    // Focus on a post's cell changes nothing while another screen is in front.
    focusCell(0);
    for (const key of ['j', 'k', 'l', 'b', 'Enter']) {
      expect(live.keys, key).not.toContain(key);
    }
    act(() => {
      setScreenFocused(true);
    });
    expect(live.keys).toContain('j');
    expect(live.keys).toContain('k');
    // The focused post answers its own keys again.
    expect(live.keys).toContain('Enter');
    expect(live.keys).toContain('l');
    act(() => {
      setScreenFocused(false);
    });
    for (const key of ['j', 'k', 'l', 'b', 'Enter']) {
      expect(live.keys, key).not.toContain(key);
    }
  });

  it('Enter opens like a press on the box', () => {
    const first = homeFeed.data.items[0];
    if (first?.kind !== 'post') throw new Error('the first item is not a post');
    const viaKey = vi.fn();
    draw(feed(homeFeed, 1, { onOpenItem: viaKey }));
    focusCell(0);
    pressKey('Enter');
    expect(viaKey).toHaveBeenCalledTimes(1);
    const keyCalls = [...routerCalls];
    expect(keyCalls).toEqual([{ op: 'push', path: first.post.href }]);

    // A fresh Home, and a press on the same item's box.
    resetRouterMock();
    setRoute('/');
    vi.useFakeTimers();
    const viaPress = vi.fn();
    draw(feed(homeFeed, 1, { onOpenItem: viaPress }));
    // The post's box is the press target over its media.
    const box = within(cells()[0] ?? document.body)
      .getAllByRole('link')
      .find((link) => link.getAttribute('data-testid') === 'feed.item-media');
    if (box === undefined) throw new Error('the post has no box to press');
    fireEvent.click(box);
    // The box waits out the window of a second tap before it opens.
    act(() => {
      vi.advanceTimersByTime(gesture.doubleTapMs);
    });
    expect(viaPress).toHaveBeenCalledTimes(1);
    expect(viaPress.mock.calls).toEqual(viaKey.mock.calls);
    expect(viaKey.mock.calls).toEqual([[first.item.id, null]]);
    expect([...routerCalls]).toEqual(keyCalls);
  });

  it('B bookmarks the focused office card, and L likes the focused post', () => {
    const toggles = new Map<string, ReturnType<typeof vi.fn>>();
    const likes = new Map<string, ReturnType<typeof vi.fn>>();
    const items = homeFeed.data.items.slice(0, 4).map((item): HomeItem => {
      if (item.kind === 'office') {
        const onToggleBookmark = vi.fn();
        toggles.set(item.item.id, onToggleBookmark);
        return {
          ...item,
          office: { ...item.office, actions: { ...item.office.actions, onToggleBookmark } },
        };
      }
      if (item.kind === 'post') {
        const onToggleLike = vi.fn();
        likes.set(item.item.id, onToggleLike);
        return { ...item, post: { ...item.post, onToggleLike } };
      }
      return item;
    });
    const at = items.findIndex((item) => item.kind === 'office');
    const office = items[at];
    const post = items[0];
    if (office === undefined || post?.kind !== 'post') throw new Error('the fixture changed');
    expect(toggles.size).toBeGreaterThan(1);
    draw({ ...homeFeed, data: { ...homeFeed.data, items } });

    focusCell(at);
    pressKey('b');
    for (const [id, toggle] of toggles) {
      expect(toggle, id).toHaveBeenCalledTimes(id === office.item.id ? 1 : 0);
    }
    // An office has nothing to like.
    pressKey('l');
    for (const like of likes.values()) {
      expect(like).not.toHaveBeenCalled();
    }

    focusCell(0);
    pressKey('l');
    for (const [id, like] of likes) {
      expect(like, id).toHaveBeenCalledTimes(id === post.item.id ? 1 : 0);
    }
    // A post has nothing to bookmark.
    pressKey('b');
    expect(toggles.get(office.item.id)).toHaveBeenCalledTimes(1);
  });

  it('shown from the device with no connection, the toggles have no key', () => {
    draw({ ...feed(homeFeed, 2), stale: true });
    focusCell(0);
    expect(live.keys).toContain('Enter');
    expect(live.keys).not.toContain('l');
    focusCell(1);
    expect(live.keys).toContain('Enter');
    expect(live.keys).not.toContain('b');
  });
});
