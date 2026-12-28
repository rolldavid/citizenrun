import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { setSessionPresence } from '@/lib/session-state';
import { openShare, showSharesOpen } from '@/lib/shares-open';
import { sharedOffice } from '@/ui/present/shared-thing.fixtures';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { askedCodeSettles, forgetLoadedCode } from '@/test/on-demand';
import { renderWithProviders, setViewport } from '@/test/render';
import { WithTestClient } from '@/test/render-hook';
import { ToastHost } from '@/ui/components/toast';

import { SHARE_TEST_IDS } from '../components/share-test-ids';
import { resetShareStore } from '../view-models/share-store';

import { ShareHost } from './share-host';

vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (asset: unknown) => asset,
}));
vi.mock('@/lib/on-demand', async (importOriginal) =>
  (await import('@/test/on-demand')).onDemandAnew(await importOriginal()),
);
vi.mock('@/features/system', () => ({ useMe: () => ({ me: null }) }));

/** The words of the window, which arrive when the test says so. */
const words = vi.hoisted(() => {
  const held = {
    arrive: (): void => undefined,
    arrival: Promise.resolve(),
    /** Before each test: the words are on the way again. */
    leave: (): void => {
      held.arrival = new Promise<void>((resolve) => {
        held.arrive = resolve;
      });
    },
  };
  return held;
});
vi.mock('@citizenrun/shared', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadShareCatalogs: () => words.arrival,
}));

beforeEach(() => {
  forgetLoadedCode();
  words.leave();
});
afterEach(() => {
  showSharesOpen(null);
  act(resetShareStore);
});

it('the window waits for its words, so it never shows a key in their place', async () => {
  setViewport(430, 932);
  configureTestApiClient();
  setSessionPresence('present');
  installApiStub([
    {
      method: 'GET',
      path: '/v1/shares/preview',
      reply: json(200, { shared: sharedOffice, refusal: null, earlier: null, open: true }),
    },
  ]);
  renderWithProviders(
    <WithTestClient>
      <ToastHost>
        <ShareHost />
      </ToastHost>
    </WithTestClient>,
  );
  act(() => {
    showSharesOpen(true);
    openShare({ type: 'office', key: sharedOffice.key, known: sharedOffice });
  });
  // The code of the window has had its time to arrive.
  await Promise.all([import('./share-window-loader'), import('./share-window')]);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(screen.queryByTestId(SHARE_TEST_IDS.sheet)).toBeNull();
  await act(async () => {
    words.arrive();
    await askedCodeSettles();
  });
  expect(await screen.findByTestId(SHARE_TEST_IDS.sheet)).toBeTruthy();
  expect(screen.getByTestId(SHARE_TEST_IDS.main).textContent).toBe('Share to your followers');
});
