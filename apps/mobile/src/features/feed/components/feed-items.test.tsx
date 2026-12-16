import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { cleanup, screen } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import { renderWithProviders, setViewport } from '@/test/render';
import { homeFeed, homeNoLocation } from '../view-models/home.fixtures';
import { FeedItemView, useFeedCanvases } from './feed-items';
import type { Row } from './feed-items';
import { menuFor } from './home-overlays';
import { presentReasonLabel } from './present-home';
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { TestLink, useTestIsFocused, useTestNavigation } = await import('@/test/router');
  return {
    ...routerModule,
    Link: TestLink,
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
function Item({ row }: { row: Row }) {
  const canvases = useFeedCanvases(data.items, t, ctx);
  return (
    <FeedItemView
      offline={false}
      row={row}
      data={data}
      t={t}
      ctx={ctx}
      canPlay={false}
      canvases={canvases}
      onSources={vi.fn()}
    />
  );
}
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
