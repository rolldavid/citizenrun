import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import { renderWithProviders, setViewport } from '@/test/render';
import { FontsProvider } from '@/ui/fonts';
import { pressOrder } from '@/ui/components/__fixtures__/following-link';
import { homeFeed, homeNoLocation } from '../view-models/home.fixtures';
import { FeedItemView, useFeedCanvases } from './feed-items';
import type { Row } from './feed-items';
import { menuFor } from './home-overlays';
import { presentReasonLabel } from './present-home';
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { useTestIsFocused, useTestNavigation } = await import('@/test/router');
  const { FollowingLink } = await import('@/ui/components/__fixtures__/following-link');
  return {
    ...routerModule,
    Link: FollowingLink,
    useRouter: () => ({ push: () => undefined }),
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
  };
});
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const i18n = createI18n();
const t = i18n.t.bind(i18n) as unknown as TFunction;
const ctx = { locale: 'en', now: new Date('2026-10-02T00:00:00Z') };
const data = homeFeed.data;
function Item({
  row,
  onOpenItem = data.onOpenItem,
}: {
  row: Row;
  onOpenItem?: typeof data.onOpenItem;
}) {
  const canvases = useFeedCanvases(data.items, t, ctx);
  return (
    <FeedItemView
      offline={false}
      row={row}
      data={{ ...data, onOpenItem }}
      t={t}
      ctx={ctx}
      canPlay={false}
      canvases={canvases}
      onSources={vi.fn()}
    />
  );
}
it('keeps the office link and its alt text while the canvas waits for fonts', () => {
  const row = data.items.find((item) => item.kind === 'office');
  if (!row) throw new Error('missing office');
  const draw = (ready: boolean) => (
    <FontsProvider ready={ready}>
      <Item row={row} />
    </FontsProvider>
  );
  const view = renderWithProviders(draw(false));
  const box = screen.getByTestId('feed.item-box');
  const alt = box.getAttribute('aria-label');
  expect(alt).toContain(row.office.office.title);
  expect(box.getAttribute('href')).toBe(row.boxHref);
  expect(screen.queryByTestId('feed.canvas-live')).toBeNull();
  expect(view.container.querySelector('[role="progressbar"]')).toBeTruthy();
  view.rerender(draw(true));
  expect(view.container.querySelector('[role="progressbar"]')).toBeNull();
  expect(screen.getByTestId('feed.canvas-live').querySelector('svg')).toBeTruthy();
  expect(screen.getByTestId('feed.item-box').getAttribute('aria-label')).toBe(alt);
});

it('opens comments once with the feed item before following the post link', () => {
  const row = data.items.find((item) => item.kind === 'post');
  if (!row) throw new Error('missing post');
  pressOrder.length = 0;
  const open = vi.fn(() => pressOrder.push('open'));
  renderWithProviders(<Item row={row} onOpenItem={open} />);
  const comments = screen.getByTestId('feed.item-comments');
  expect(comments.getAttribute('href')).toBe(row.post.href);
  fireEvent.click(comments);
  expect(open).toHaveBeenCalledExactlyOnceWith(row.item.id, null);
  expect(pressOrder).toEqual(['open', `follow ${row.post.href}`]);
});

it('uses the office destination for the filing header and the candidate for the box', () => {
  const row = data.items.find((item) => item.item.type === 'new_filing');
  if (row?.kind !== 'office') throw new Error('missing filing');
  const open = vi.fn();
  renderWithProviders(<Item row={row} onOpenItem={open} />);
  const header = screen.getByTestId('feed.item-header');
  const box = screen.getByTestId('feed.item-box');
  expect(header.getAttribute('href')).toBe(row.office.href);
  expect(box.getAttribute('href')).toBe(row.boxHref);
  expect(row.boxHref).not.toBe(row.office.href);
  fireEvent.click(header);
  fireEvent.click(box);
  expect(open.mock.calls).toEqual([
    [row.item.id, null, row.office.href],
    [row.item.id, null],
  ]);
});

it('draws each populated feed row and device prompt without leaking interpolation markers', () => {
  setViewport(360, 740);
  for (const row of [...data.items, ...homeNoLocation.data.items.slice(0, 1)]) {
    cleanup();
    const { container } = renderWithProviders(<Item row={row} />);
    expect(container.textContent).not.toContain('{{');
    if (row.kind === 'prompt') expect(screen.getByTestId('feed.set-location-device')).toBeTruthy();
    else if (row.kind !== 'suggestions')
      expect(screen.getAllByTestId('feed.item').length).toBeGreaterThan(0);
  }
});
it('exposes the visibility controls in order and closes the menu before acting', () => {
  const row = data.items.find((item) => item.kind === 'office');
  if (!row) throw new Error('Missing office fixture');
  const calls: string[] = [];
  const items = menuFor(
    {
      ...row,
      menu: { ...row.menu, onWhy: () => calls.push('why'), onHide: () => calls.push('hide') },
    },
    t,
    () => calls.push('close'),
  );
  expect(items.map((item) => item.id).filter((id) => id === 'why' || id === 'hide')).toEqual([
    'why',
    'hide',
  ]);
  items.find((item) => item.id === 'why')?.onSelect();
  expect(calls).toEqual(['close', 'why']);
  expect(presentReasonLabel({ ...row.item.reason, labelKey: 'future' }, t)).toBe(
    t('feed:why.popular'),
  );
});

it('disables write actions offline without disabling the explanation or share action', () => {
  const row = data.items.find((item) => item.kind === 'post');
  if (!row) throw new Error('missing post');
  const close = vi.fn();
  const menu = menuFor(row, t, close, true);
  expect(menu.find((item) => item.id === 'hide')?.disabled).toBe(true);
  expect(menu.find((item) => item.id === 'why')?.disabled).toBe(false);
  expect(menu.find((item) => item.id === 'share')?.disabled).toBe(false);
  for (const item of menu) if (item.disabled) item.onSelect();
  expect(close).not.toHaveBeenCalled();
});
