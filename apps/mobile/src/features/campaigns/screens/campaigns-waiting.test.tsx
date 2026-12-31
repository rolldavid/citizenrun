import { CAMPAIGNS_CONTROLS } from '@citizenrun/shared';
import { fireEvent, screen } from '@testing-library/react';
import { cloneElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';

import { CampaignsWaiting } from '../components/campaigns-waiting';
import { campaignsFixtures } from '../fixtures';

import { CampaignsScreenView } from './campaigns-screen';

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

afterEach(() => {
  setViewport(430, 932);
});

describe('Campaigns before what draws its list is here', () => {
  it('shows the title and blocks in place of the rows, and then the list', async () => {
    renderWithProviders(<CampaignsScreenView vm={campaignsFixtures.campaignsReady} />);
    expect(screen.getAllByTestId('campaigns.waiting')).toHaveLength(4);
    expect(screen.queryByTestId('campaigns.search')).toBeNull();
    // Its code is read from the disk here, which takes a busy machine longer than a second.
    expect(
      await screen.findByTestId('campaigns.list', undefined, { timeout: 10_000 }),
    ).toBeTruthy();
    expect(screen.queryByTestId('campaigns.waiting')).toBeNull();
    // What was pressed on the server's first view is carried out on these.
    for (const control of Object.values(CAMPAIGNS_CONTROLS)) {
      expect(screen.getAllByTestId(control), control).toHaveLength(1);
    }
  });

  it('offers to try again when its code could not be fetched', () => {
    const onRetry = vi.fn();
    renderWithProviders(<CampaignsWaiting exploreHref="/explore" onRetry={onRetry} />);
    expect(screen.queryByTestId('campaigns.waiting')).toBeNull();
    fireEvent.click(screen.getByTestId('campaigns.retry'));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('has one heading and the way to the map on a wide window', () => {
    setViewport(1440, 900);
    renderWithProviders(<CampaignsWaiting exploreHref="/explore" onRetry={null} />);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByTestId('campaigns.explore-map')).toBeTruthy();
  });
});
