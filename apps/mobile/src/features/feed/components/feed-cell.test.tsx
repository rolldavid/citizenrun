import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { act, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { linksFake } from '@/test/platform/links';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, routerCalls } from '@/test/router-mock';
import { ListCell, ListKeyboardScope } from '@/ui/components/list';

import {
  homeFeed,
  homeItemSuggestions,
  homeNoLocation,
  postFailed,
  postProcessing,
} from '../view-models/home.fixtures';
import type { HomeData, HomeItem } from '../view-models/home.types';

import { FeedCell, feedItemKeys } from './feed-cell';
import { rowKey, useFeedCanvases } from './feed-items';
import type { Row } from './feed-items';

vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { TestLink, useTestIsFocused, useTestNavigation } = await import('@/test/router');
  return {
    ...routerModule,
    Link: TestLink,
    useRouter: () => routerModule.router,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
  };
});
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

type Kind = HomeItem['kind'];

const i18n = createI18n();
const t = i18n.t.bind(i18n) as unknown as TFunction;
const ctx = { locale: 'en', now: new Date('2026-10-02T00:00:00Z') };
const CELL = 'feed.list-cell';

function itemOf<K extends Kind>(data: HomeData, kind: K): Extract<HomeItem, { kind: K }> {
  const found = data.items.find(
    (item): item is Extract<HomeItem, { kind: K }> => item.kind === kind,
  );
  if (found === undefined) throw new Error(`the fixture has no ${kind} item`);
  return found;
}

/** The feed's data with a recording `onOpenItem`. */
function recording(): { data: HomeData; opened: ReturnType<typeof vi.fn> } {
  const opened = vi.fn();
  return { data: { ...homeFeed.data, onOpenItem: opened }, opened };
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

/** One item in a cell of a list with keyboard items, as Home draws it. */
function Cell({ row, data }: { row: Row; data: HomeData }): JSX.Element {
  const canvases = useFeedCanvases(data.items, t, ctx);
  return (
    <ListKeyboardScope active={true}>
      <ListCell itemKey={rowKey(row)} position={1} testID={CELL}>
        <FeedCell
          row={row}
          data={data}
          offline={false}
          screenFocused={true}
          canPlay={false}
          t={t}
          ctx={ctx}
          canvases={canvases}
          onSources={vi.fn()}
        />
      </ListCell>
    </ListKeyboardScope>
  );
}

beforeEach(() => {
  markNavigationReady();
});

afterEach(() => {
  resetRouterMock();
  resetNavigationState();
});

describe('feedItemKeys', () => {
  it('a post opens its page after telling the feed, and likes', () => {
    const { data, opened } = recording();
    const row = itemOf(data, 'post');
    const keys = feedItemKeys(row, 0, data);
    expect(keys?.like).toBe(row.post.onToggleLike);
    expect(keys?.bookmark).toBeNull();
    // The feed is told before the page opens, as a press on the box tells it.
    opened.mockImplementation(() => {
      expect(routerCalls).toHaveLength(0);
    });
    keys?.open?.();
    expect(opened.mock.calls).toEqual([[row.item.id, null]]);
    expect(routerCalls).toEqual([{ op: 'push', path: row.post.href }]);
  });

  it('an office card opens where its box leads, and bookmarks', () => {
    const { data, opened } = recording();
    const filing = data.items.find((item) => item.item.type === 'new_filing');
    if (filing?.kind !== 'office') throw new Error('the fixture has no new filing');
    // The box of a new filing leads to the candidate, not to the office.
    expect(filing.boxHref).not.toBe(filing.office.href);
    const keys = feedItemKeys(filing, 0, data);
    expect(keys?.like).toBeNull();
    expect(keys?.bookmark).toBe(filing.office.actions.onToggleBookmark);
    keys?.open?.();
    expect(opened.mock.calls).toEqual([[filing.item.id, null]]);
    expect(routerCalls).toEqual([{ op: 'push', path: filing.boxHref }]);
  });

  it('a carousel answers for the office of the page it shows, and for none on its title page', () => {
    const { data, opened } = recording();
    const row = itemOf(data, 'carousel');
    expect(feedItemKeys(row, 0, data)).toEqual({ open: null, like: null, bookmark: null });
    const second = row.offices[1];
    if (second === undefined) throw new Error('the set has fewer than two offices');
    const keys = feedItemKeys(row, 2, data);
    expect(keys?.like).toBeNull();
    expect(keys?.bookmark).toBe(second.actions.onToggleBookmark);
    keys?.open?.();
    expect(opened.mock.calls).toEqual([[row.item.id, second.office.id]]);
    expect(routerCalls).toEqual([{ op: 'push', path: second.href }]);
    // A page past the set's last office answers no key.
    expect(feedItemKeys(row, row.offices.length + 1, data)).toEqual({
      open: null,
      like: null,
      bookmark: null,
    });
  });

  it("the viewer's new post opens without a report, and has no like while it is prepared", () => {
    const { data, opened } = recording();
    const processing = postProcessing.data.ownNewPosts[0];
    const failed = postFailed.data.ownNewPosts[0];
    if (processing === undefined || failed === undefined)
      throw new Error('the fixture has no new post');
    const keys = feedItemKeys({ kind: 'own', post: processing }, 0, data);
    expect(keys?.like).toBeNull();
    expect(keys?.bookmark).toBeNull();
    keys?.open?.();
    expect(opened).not.toHaveBeenCalled();
    expect(routerCalls).toEqual([{ op: 'push', path: processing.href }]);
    // Any other state draws the action row, and its like has its key.
    expect(feedItemKeys({ kind: 'own', post: failed }, 0, data)?.like).toBe(failed.onToggleLike);
  });

  it('a module and a prompt have no keys', () => {
    const { data } = recording();
    expect(feedItemKeys(itemOf(homeItemSuggestions.data, 'suggestions'), 0, data)).toBeNull();
    expect(feedItemKeys(itemOf(homeNoLocation.data, 'prompt'), 0, data)).toBeNull();
  });
});

describe('FeedCell', () => {
  it("a focused carousel's keys follow the page it shows", () => {
    setViewport(430, 932);
    const { data, opened } = recording();
    const base = itemOf(data, 'carousel');
    const onPageChange = vi.fn();
    const bookmarks = base.offices.map(() => vi.fn());
    const row: Row = {
      ...base,
      onPageChange,
      offices: base.offices.map((office, at) => ({
        ...office,
        actions: { ...office.actions, onToggleBookmark: bookmarks[at] ?? vi.fn() },
      })),
    };
    // Under reduced motion a page is in view at once, with no scroll to wait for.
    const view = renderWithProviders(<Cell row={row} data={data} />, { reducedMotion: true });
    act(() => {
      screen.getByTestId(CELL).focus();
    });
    // The title page: its box only pages, and no office is in view.
    pressKey('Enter');
    pressKey('b');
    expect(opened).not.toHaveBeenCalled();
    expect(routerCalls).toEqual([]);
    for (const bookmark of bookmarks) {
      expect(bookmark).not.toHaveBeenCalled();
    }

    pressKey('ArrowRight');
    // The feed hears of the page as before.
    expect(onPageChange.mock.calls).toEqual([[1]]);
    pressKey('b');
    expect(bookmarks.map((bookmark) => bookmark.mock.calls.length)).toEqual([1, 0, 0, 0]);
    pressKey('ArrowRight');
    pressKey('b');
    expect(bookmarks.map((bookmark) => bookmark.mock.calls.length)).toEqual([1, 1, 0, 0]);

    const second = row.offices[1];
    if (second === undefined) throw new Error('the set has fewer than two offices');
    pressKey('Enter');
    expect(opened.mock.calls).toEqual([[base.item.id, second.office.id]]);
    expect(routerCalls).toEqual([{ op: 'push', path: second.href }]);

    // The cell is given another set, as a recycled cell is: it starts on its title page, where no
    // office is in view, whatever page the set before it showed.
    const next: Row = {
      ...row,
      item: { ...row.item, id: `${row.item.id}-next`, key: `${row.item.key}-next` },
    };
    view.rerender(<Cell row={next} data={data} />);
    act(() => {
      screen.getByTestId(CELL).blur();
    });
    act(() => {
      screen.getByTestId(CELL).focus();
    });
    opened.mockClear();
    pressKey('b');
    pressKey('Enter');
    expect(bookmarks.map((bookmark) => bookmark.mock.calls.length)).toEqual([1, 1, 0, 0]);
    expect(opened).not.toHaveBeenCalled();
    // Paged once, it answers for its first office.
    pressKey('ArrowRight');
    pressKey('b');
    expect(bookmarks.map((bookmark) => bookmark.mock.calls.length)).toEqual([2, 1, 0, 0]);
  });
});
