import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { fireEvent, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import type { JSX } from 'react';
import type { ViewInstance } from 'react-native';
import { expect, it, vi } from 'vitest';
import { renderWithProviders, setViewport } from '@/test/render';
import { size } from '@/ui/tokens';
import { homeItemRunAgainst, homeNewFilingMenu } from '../view-models/home.fixtures';
import type { HomeData } from '../view-models/home.types';
import type { Row } from './feed-items';
import { HomeOverlays } from './home-overlays';

vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const i18n = createI18n();
const t = i18n.t.bind(i18n) as unknown as TFunction;
const NOW = new Date('2026-10-02T00:00:00Z');

function Overlays({ data, row }: { data: HomeData; row: Row }): JSX.Element {
  return (
    <HomeOverlays
      data={data}
      row={row}
      anchor={createRef<ViewInstance>()}
      shareAnchor={createRef<ViewInstance>()}
      offline={false}
      now={NOW}
      t={t}
    />
  );
}

/** What the open menu offers, in order: each row's id and words. */
function offered(): (string | null)[][] {
  const menu = screen.getByRole('menu', { name: 'Item actions' });
  return within(menu)
    .getAllByRole('menuitem')
    .map((item) => [item.getAttribute('data-testid'), item.textContent]);
}

it.each([
  [360, 740],
  [1440, 900],
])('offers Report after the visibility controls on a new filing at %i', (width, height) => {
  setViewport(width, height);
  const { data } = homeNewFilingMenu;
  const row = data.items.find((item) => item.item.id === data.openMenuItemId);
  if (row?.kind !== 'office' || row.item.type !== 'new_filing') throw new Error('missing filing');
  const calls: string[] = [];
  const view = renderWithProviders(
    <Overlays
      data={{ ...data, onCloseMenu: () => calls.push('close') }}
      row={{ ...row, menu: { ...row.menu, onReport: () => calls.push('report') } }}
    />,
  );
  expect(offered()).toEqual([
    ['feed.item-share', 'Share'],
    ['feed.item-why', 'Why am I seeing this?'],
    ['feed.item-hide', 'Not interested'],
    ['feed.item-report', 'Report'],
  ]);
  if (width === 1440) {
    // The words of its longest row stand on one line beside the room of an icon.
    const popover = screen.getByTestId('feed.item');
    expect(popover.style.width).toBe(`${String(size.accountMenu)}px`);
  }
  // A filing has no account to block.
  expect(screen.queryByTestId('feed.item-block')).toBeNull();
  fireEvent.click(screen.getByTestId('feed.item-report'));
  expect(calls[0]).toBe('close');
  expect(calls.at(-1)).toBe('report');
  expect(calls.filter((call) => call === 'report')).toHaveLength(1);
  view.unmount();
});

it('keeps Share, Why and Not interested only on a card about the office holder', () => {
  setViewport(360, 740);
  const { data } = homeItemRunAgainst;
  const row = data.items[0];
  if (row?.kind !== 'office' || row.item.type !== 'run_against') throw new Error('missing card');
  renderWithProviders(<Overlays data={{ ...data, openMenuItemId: row.item.id }} row={row} />);
  expect(offered()).toEqual([
    ['feed.item-share', 'Share'],
    ['feed.item-why', 'Why am I seeing this?'],
    ['feed.item-hide', 'Not interested'],
  ]);
  expect(screen.queryByTestId('feed.item-report')).toBeNull();
});
