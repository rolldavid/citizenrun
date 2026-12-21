import type { HelpOfferViewPage } from '@citizenrun/shared/api';
import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetSessionPresence } from '@/lib/session-state';
import { recipientFor, resetShareHandoff } from '@/lib/share-handoff';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock } from '@/test/router-mock';

import { ownProfileSupporters } from './own-profile.fixtures';
import { useOwnProfileViewModel } from './use-own-profile-view-model';

// E-HELP-03 answers the three offers of the Supporters fixture; everything else of the page is real.
const reads: { page: unknown } = vi.hoisted(() => ({ page: undefined }));
vi.mock('../data/use-supporters', () => ({
  useSupportersPage: () => ({
    data: reads.page,
    status: 'success',
    fetchStatus: 'idle',
    error: null,
    refetch: () => Promise.resolve(),
  }),
}));
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

function offersOfFixture(): HelpOfferViewPage {
  const rows = ownProfileSupporters.data.supporters ?? [];
  return { items: rows.map((row) => row.offer), nextCursor: null };
}

beforeEach(() => {
  installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  writeMeToCache(
    queryClient.get(),
    fixtureMe({ flags: { ...fixtureMe().flags, dmsOpen: { enabled: true, message: null } } }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  resetShareHandoff();
});

describe('the Supporters list', () => {
  it('a supporter with no conversation is remembered as a recipient', async () => {
    const page = offersOfFixture();
    reads.page = page;
    renderHookWithClient(() => useOwnProfileViewModel());
    const newPairs = page.items.filter((offer) => offer.conversationId === null);
    const withThread = page.items.filter((offer) => offer.conversationId !== null);
    expect(newPairs).toHaveLength(2);
    expect(withThread).toHaveLength(1);
    await waitFor(() => {
      for (const offer of newPairs) expect(recipientFor(offer.user.id)).toEqual(offer.user);
    });
    for (const offer of withThread) expect(recipientFor(offer.user.id)).toBeNull();
  });
});
