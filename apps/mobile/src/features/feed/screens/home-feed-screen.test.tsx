import { act, fireEvent, screen } from '@testing-library/react';
import type { RefObject } from 'react';
import type { ViewInstance } from 'react-native';
import { expect, it, vi } from 'vitest';
import { renderWithProviders, setViewport } from '@/test/render';
import type * as SafetyModule from '@/features/safety';
import type * as ListModule from '@/ui/components/list';
import { useScreenTop } from '@/ui/components/screen';
import { emitReselect } from '@/ui/shells/reselect';
import type { Row } from '../components/feed-items';
import { homeFeed } from '../view-models/home.fixtures';
import type { HomeData } from '../view-models/home.types';
import { HomeScreenView } from './home-feed-screen';

vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('no assets expected');
  },
}));

let top: ListModule.ListProps<Row>['onAtTopChange'];
let anchor: RefObject<ViewInstance | null>;
vi.mock('@/ui/components/list', async (original) => ({
  ...(await original<typeof ListModule>()),
  List: (props: ListModule.ListProps<Row>) => {
    top = props.onAtTopChange;
    const first = props.items[0];
    return (
      <>
        {useScreenTop()}
        {first ? props.renderItem(first, 0) : null}
      </>
    );
  },
}));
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

it('loads an empty stale page once per snapshot, including another empty page', () => {
  const onLoadNewer = vi.fn();
  const data = { items: [], staleSnapshot: true, onLoadNewer };
  const view = renderWithProviders(draw(data));
  expect(onLoadNewer).toHaveBeenCalledTimes(1);
  view.rerender(draw(data));
  expect(onLoadNewer).toHaveBeenCalledTimes(1);
  view.rerender(draw({ ...data, snapshotId: 'next' }));
  expect(onLoadNewer).toHaveBeenCalledTimes(2);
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
