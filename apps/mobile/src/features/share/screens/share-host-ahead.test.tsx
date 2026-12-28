import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { setSessionPresence } from '@/lib/session-state';
import { showSharesOpen } from '@/lib/shares-open';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { askedCodeSettles, forgetLoadedCode } from '@/test/on-demand';
import { renderWithProviders, setViewport } from '@/test/render';
import { WithTestClient } from '@/test/render-hook';
import { ToastHost } from '@/ui/components/toast';
import { sharedOffice } from '@/ui/present/shared-thing.fixtures';

import { ShareButton } from '../components/share-button';
import { SHARE_TEST_IDS } from '../components/share-test-ids';
import { keepWords, resetShareStore, waitForAccount } from '../view-models/share-store';

import { ShareHost } from './share-host';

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

/** The words of the window, each time the host asks for its code. */
const words = vi.hoisted(() => ({ load: vi.fn<() => Promise<void>>() }));
vi.mock('@citizenrun/shared', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadShareCatalogs: words.load,
}));

const TARGET = { type: 'office', key: sharedOffice.key } as const;

beforeEach(() => {
  forgetLoadedCode();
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
  words.load.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  act(resetShareStore);
  showSharesOpen(null);
});

function draw(icon: boolean): void {
  renderWithProviders(
    <WithTestClient>
      <ToastHost>
        {icon ? <ShareButton target={TARGET} testID="icon" /> : null}
        <ShareHost />
      </ToastHost>
    </WithTestClient>,
  );
}

/** Lets what was asked for arrive, or fail. */
async function settle(): Promise<void> {
  await act(askedCodeSettles);
}

it('a page that shares nothing asks for none of the code of the window', () => {
  draw(false);
  act(() => {
    linksFake.beQuiet();
  });
  expect(words.load).not.toHaveBeenCalled();
});

it('a quiet page with a share icon asks ahead of the press, and says nothing of a failure', async () => {
  words.load.mockRejectedValue(new Error('the code did not arrive'));
  draw(true);
  expect(words.load).not.toHaveBeenCalled();
  act(() => {
    linksFake.beQuiet();
  });
  await settle();
  expect(words.load).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('share.failed')).toBeNull();
});

it('a waiting share whose code fails says nothing, and the next press asks again', async () => {
  waitForAccount(TARGET);
  words.load.mockRejectedValueOnce(new Error('the code did not arrive'));
  draw(true);
  await settle();
  expect(words.load).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('share.failed')).toBeNull();
  fireEvent.click(screen.getByTestId('icon'));
  await settle();
  expect(await screen.findByTestId(SHARE_TEST_IDS.sheet)).toBeTruthy();
  expect(screen.queryByTestId('share.failed')).toBeNull();
});

it('a share that waits as the page is loaded opens again with its words', async () => {
  keepWords(TARGET, 'Worth a look.');
  waitForAccount(TARGET);
  draw(false);
  await settle();
  expect(words.load).toHaveBeenCalledTimes(1);
  expect(await screen.findByTestId(SHARE_TEST_IDS.sheet)).toBeTruthy();
  expect(await screen.findByDisplayValue('Worth a look.')).toBeTruthy();
});
