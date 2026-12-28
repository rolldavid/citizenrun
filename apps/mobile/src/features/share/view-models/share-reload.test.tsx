import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { setSessionPresence } from '@/lib/session-state';
import { showSharesOpen } from '@/lib/shares-open';
import { storage } from '@/platform/storage';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { askedCodeSettles, forgetLoadedCode } from '@/test/on-demand';
import { renderWithProviders, setViewport } from '@/test/render';
import { WithTestClient } from '@/test/render-hook';
import { ToastHost } from '@/ui/components/toast';
import { sharedOffice } from '@/ui/present/shared-thing.fixtures';

import { ShareButton } from '../components/share-button';
import { SHARE_TEST_IDS } from '../components/share-test-ids';
import { closeShare, resetShareStore } from './share-store';

import { ShareHost } from '../screens/share-host';

vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (asset: unknown) => asset,
}));
vi.mock('@/lib/on-demand', async (importOriginal) =>
  (await import('@/test/on-demand')).onDemandAnew(await importOriginal()),
);
vi.mock('@/features/system', () => ({
  useMe: () => ({
    me: { onboardingStep: 'done', flags: { sharesOpen: { enabled: true } } },
  }),
}));

/** The words of the window, which arrive when the test says so, and with them its code. */
const code = vi.hoisted(() => {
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
  loadShareCatalogs: () => code.arrival,
}));

const WAITS = { type: 'office', key: sharedOffice.key } as const;
const OTHER = { type: 'person', key: 'another' } as const;

beforeEach(() => {
  forgetLoadedCode();
  code.leave();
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
});
afterEach(() => {
  act(resetShareStore);
  showSharesOpen(null);
});

async function arrive(): Promise<void> {
  await act(async () => {
    code.arrive();
    await askedCodeSettles();
  });
}

it('a press before the code of the window came finds the words that a reload kept', async () => {
  // What a share without an answer leaves behind when the page is loaded anew.
  storage.set('share.waiting', {
    ...WAITS,
    path: null,
    note: 'Worth a look.',
    savedAt: new Date().toISOString(),
  });
  renderWithProviders(
    <WithTestClient>
      <ToastHost>
        <ShareButton target={OTHER} name="other" testID="other" />
        <ShareButton target={WAITS} name="same" testID="same" />
        <ShareHost />
      </ToastHost>
    </WithTestClient>,
  );
  fireEvent.click(screen.getByTestId('other'));
  await arrive();
  expect(await screen.findByTestId(SHARE_TEST_IDS.sheet)).toBeTruthy();
  expect(screen.queryByDisplayValue('Worth a look.')).toBeNull();
  // Closing the window of another thing takes none of them.
  act(closeShare);
  fireEvent.click(screen.getByTestId('same'));
  expect(await screen.findByDisplayValue('Worth a look.')).toBeTruthy();
});
