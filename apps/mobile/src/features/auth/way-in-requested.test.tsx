import type { Me } from '@citizenrun/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { storage } from '@/platform/storage';
import { configureTestApiClient, installApiStub } from '@/test/api-stub';
import { renderWithProviders } from '@/test/render';

import { loadAuthSheets } from './components/late-sheets';

import { WayInRequestedSlot } from './screens/way-in-requested-slot';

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

const STARTS_AT = '2027-01-22T12:00:00.000Z';
const WAITING = { kind: 'email', startsAt: STARTS_AT, askedHere: false } as const;
const DIALOG = 'auth.way-in-requested';

async function show(waitingWayIn: Me['waitingWayIn']): Promise<void> {
  const me = fixtureMe({ email: null, signInMethods: [], passkeyCount: 1, waitingWayIn });
  writeMeToCache(queryClient.get(), me);
  renderWithProviders(
    <QueryClientProvider client={queryClient.get()}>
      <WayInRequestedSlot />
    </QueryClientProvider>,
  );
  await act(() => Promise.all([loadAuthSheets(), import('./screens/way-in-requested')]));
}

beforeEach(() => {
  installApiStub([]);
  configureTestApiClient();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WayInRequestedSlot', () => {
  it('tells another device once', async () => {
    await show(WAITING);
    const dialog = await screen.findByTestId(DIALOG);
    expect(dialog.textContent).toContain('A new way to sign in was requested.');
    expect(dialog.textContent).toContain('Not you? Sign in with your passkey.');
    fireEvent.click(screen.getByTestId('auth.way-in-requested-close'));
    expect(storage.get('wayIn.told')).toBe(STARTS_AT);
  });

  it('says nothing again, and speaks of a later one', async () => {
    storage.set('wayIn.told', STARTS_AT);
    await show(WAITING);
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    await show({ ...WAITING, startsAt: '2027-02-22T12:00:00.000Z' });
    expect(await screen.findByTestId(DIALOG)).toBeTruthy();
  });

  it('leads to the sign-in', async () => {
    await show(WAITING);
    await screen.findByTestId(DIALOG);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByTestId('auth.reauth-sheet')).toBeTruthy();
    expect(screen.queryByTestId('auth.reauth-lost')).toBeNull();
  });

  it.each([null, { ...WAITING, askedHere: true }])('is silent with %j', async (waiting) => {
    await show(waiting);
    expect(screen.queryByTestId(DIALOG)).toBeNull();
  });
});
