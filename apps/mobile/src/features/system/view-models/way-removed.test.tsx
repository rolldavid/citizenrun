import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { setSessionPresence } from '@/lib/session-state';
import { renderWithProviders } from '@/test/render';
import { resetRouterMock } from '@/test/router-mock';
import { ToastHost, hideToast } from '@/ui/components/toast';

import { handleUnauthorized } from '../data/session-events';
import { isWayRemoved, resetSystemState } from '../data/system-state';
import { WayRemovedNotice } from '../screens/way-removed-notice';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const said = (): string | null => screen.queryByTestId('way-removed')?.textContent ?? null;

afterEach(() => {
  act(() => {
    hideToast('way-removed');
  });
  resetRouterMock();
  resetSystemState();
});

describe('WayRemovedNotice', () => {
  it('says once why the device was logged out, and only then', async () => {
    renderWithProviders(
      <ToastHost>
        <WayRemovedNotice />
      </ToastHost>,
    );
    setSessionPresence('present');
    await act(() => handleUnauthorized('session_closed'));
    expect(said()).toBeNull();
    setSessionPresence('present');
    await act(() => handleUnauthorized('session_closed_way_removed'));
    expect(said()).toContain('You were logged out because a way to sign in was removed.');
    expect(isWayRemoved()).toBe(false);
  });
});
