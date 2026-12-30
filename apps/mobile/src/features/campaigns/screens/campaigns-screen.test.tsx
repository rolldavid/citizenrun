import { fireEvent, screen, within } from '@testing-library/react';
import { cloneElement, createElement, useImperativeHandle } from 'react';
import type { ReactElement, ReactNode, Ref } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock } from '@/test/router-mock';

import { loadCampaignsList } from '../components/campaigns-list-loader';
import { campaignsFixtures } from '../fixtures';
import { fixtureCampaigns, fixtureCampaignsReady } from '../view-models/campaigns-makers.fixtures';
import type { CampaignsViewModel } from '../view-models/campaigns.types';

import { CampaignsScreenView } from './campaigns-screen';

type Handed = {
  ref?: Ref<{ scrollToOffset: () => void; getScrollableNode: () => null }>;
  data?: readonly unknown[] | null;
  renderItem?:
    ((info: { item: unknown; index: number; target: 'Cell' }) => ReactElement | null) | null;
  keyExtractor?: (item: unknown, index: number) => string;
  ListHeaderComponent?: ReactNode;
  ListFooterComponent?: ReactNode;
};

// jsdom lays nothing out, so the library draws no item there. A stand-in draws every one.
vi.mock('@shopify/flash-list', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  function StandIn(props: Handed): ReactElement {
    useImperativeHandle(
      props.ref,
      () => ({ scrollToOffset: () => undefined, getScrollableNode: () => null }),
      [],
    );
    return createElement(
      'div',
      null,
      props.ListHeaderComponent,
      (props.data ?? []).map((item, index) =>
        createElement(
          'div',
          { key: props.keyExtractor?.(item, index) ?? index },
          props.renderItem?.({ item, index, target: 'Cell' }),
        ),
      ),
      props.ListFooterComponent,
    );
  }
  return { ...actual, FlashList: StandIn };
});
// The router's link hands its one child the address and the link role; this stand-in does the same.
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { useTestIsFocused, useTestNavigation } = await import('@/test/router');
  return {
    ...routerModule,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
    Link: (props: { href: string; children: ReactElement }): ReactElement =>
      cloneElement(props.children, { href: props.href, role: 'link' } as Record<string, unknown>),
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

const SIZES = [
  [360, 740],
  [430, 932],
  [820, 1180],
  [1440, 900],
] as const;

const STATES = Object.entries(campaignsFixtures);

function draw(vm: CampaignsViewModel) {
  return renderWithProviders(<CampaignsScreenView vm={vm} />);
}

// What draws the list arrives on demand; the page before it has its own test.
beforeAll(async () => {
  await loadCampaignsList();
});

afterEach(() => {
  resetRouterMock();
});

describe('CampaignsScreenView', () => {
  for (const [width, height] of SIZES) {
    it(`draws every state at ${String(width)} by ${String(height)}`, () => {
      setViewport(width, height);
      for (const [name, vm] of STATES) {
        for (const theme of ['light', 'dark'] as const) {
          const { container, unmount } = renderWithProviders(<CampaignsScreenView vm={vm} />, {
            theme,
          });
          expect(container.textContent, name).not.toMatch(/\{\{|campaigns:/);
          expect(screen.getAllByTestId('campaigns.search'), name).not.toHaveLength(0);
          unmount();
        }
      }
    });
  }

  it('a row is one link to the page Explore opens, and Discuss beside it', () => {
    draw(campaignsFixtures.campaignsReady);
    const [row] = screen.getAllByTestId('campaigns.row');
    if (row === undefined) throw new Error('no row');
    const links = within(row).getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe('/office/fixture-office-1');
    expect(links[0]?.getAttribute('aria-label')).toBe(
      'View School Board, District 3. Office · Cedar Bend. Current holder · Lee Park',
    );
    expect(within(row).getAllByRole('button')).toHaveLength(1);
    expect(
      within(row).getByRole('button', { name: 'Discuss School Board, District 3' }),
    ).toBeTruthy();
    // A person leads to the public person page.
    expect(screen.getByRole('link', { name: /^View Ari Lane/ }).getAttribute('href')).toBe(
      '/c/fixture-person-3',
    );
  });

  it('Discuss hands over its own subject', () => {
    const onDiscuss = vi.fn();
    draw(fixtureCampaigns({ onDiscuss }));
    fireEvent.click(screen.getByRole('button', { name: 'Discuss Ari Lane' }));
    expect(onDiscuss).toHaveBeenCalledTimes(1);
    expect(onDiscuss.mock.calls[0]?.[0]).toMatchObject({ kind: 'person', name: 'Ari Lane' });
  });

  it('nothing followed leads to the map, and no search is said to have failed', () => {
    draw(campaignsFixtures.campaignsNothingFollowed);
    expect(screen.getByText('Follow a race to see it here.')).toBeTruthy();
    const way = screen.getByRole('link', { name: 'Explore the map' });
    expect(way.getAttribute('href')).toBe('/explore?view=map');
    expect(screen.queryByText('No followed campaigns match that search.')).toBeNull();
  });

  it('no match offers to clear the search and to reset the filter', () => {
    const onClear = vi.fn();
    const onReset = vi.fn();
    draw({
      ...campaignsFixtures.campaignsNoMatch,
      search: { ...campaignsFixtures.campaignsNoMatch.search, onClear },
      onReset,
    });
    fireEvent.click(screen.getByTestId('campaigns.clear-search'));
    fireEvent.click(screen.getByTestId('campaigns.reset'));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('keeps the search field when the answer changes', () => {
    const { rerender } = draw(campaignsFixtures.campaignsReady);
    const field = screen.getByRole('textbox', { name: 'Search your campaigns' });
    for (const [, vm] of STATES) {
      rerender(<CampaignsScreenView vm={vm} />);
      expect(screen.getByRole('textbox', { name: 'Search your campaigns' })).toBe(field);
    }
  });

  it('explains neither itself nor its kinds', () => {
    for (const [name, vm] of STATES) {
      const { container, unmount } = draw(vm);
      expect(container.textContent, name).not.toMatch(
        /people you follow|candidates you follow|Only you can see/,
      );
      unmount();
    }
  });

  it('counts what is gone without naming it, and removes it on request', () => {
    const onRemove = vi.fn();
    draw(
      fixtureCampaigns({
        answer: {
          status: 'ready',
          refreshing: false,
          stale: false,
          data: fixtureCampaignsReady([], { unavailable: { count: 2, status: 'idle', onRemove } }),
        },
      }),
    );
    expect(screen.getByText('2 pages you followed are no longer available.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove from my list' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});
