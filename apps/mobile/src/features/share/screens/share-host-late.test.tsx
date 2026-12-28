import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { setSessionPresence } from '@/lib/session-state';
import { shareWindow, showSharesOpen } from '@/lib/shares-open';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { askedCodeSettles, forgetLoadedCode } from '@/test/on-demand';
import { renderWithProviders, setViewport } from '@/test/render';
import { WithTestClient } from '@/test/render-hook';
import { routerModule } from '@/test/router-mock';
import { ToastHost } from '@/ui/components/toast';
import { sharedOffice } from '@/ui/present/shared-thing.fixtures';

import { ShareButton } from '../components/share-button';
import { SHARE_TEST_IDS } from '../components/share-test-ids';
import { closeShare, resetShareStore } from '../view-models/share-store';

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

const TARGET = { type: 'office', key: sharedOffice.key } as const;

beforeEach(() => {
  forgetLoadedCode();
  code.leave();
  close.one.mockClear();
  close.two.mockClear();
  setViewport(430, 932);
  routerModule.router.push('/');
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

/** What a sheet that holds the control does once the window stands: it closes. */
const close = { one: vi.fn<() => void>(), two: vi.fn<() => void>() };

function Page(): JSX.Element {
  return (
    <WithTestClient>
      <ToastHost>
        <ShareButton target={TARGET} name="one" onStands={close.one} testID="one" />
        <ShareButton target={TARGET} name="two" onStands={close.two} testID="two" />
        <ShareHost />
      </ToastHost>
    </WithTestClient>
  );
}

it('the pressed icon says that it waits, and the press goes with its page', async () => {
  renderWithProviders(<Page />);
  expect(screen.getByTestId('one').getAttribute('aria-busy')).not.toBe('true');
  fireEvent.click(screen.getByTestId('one'));
  expect(screen.getByTestId('one').getAttribute('aria-busy')).toBe('true');
  expect(screen.getByTestId('two').getAttribute('aria-busy')).not.toBe('true');

  act(() => {
    routerModule.router.push('/explore');
  });
  expect(shareWindow().open).toBe(false);
  expect(screen.getByTestId('one').getAttribute('aria-busy')).not.toBe('true');

  // On the page that stays the press is answered as the code comes, and the wait is over.
  fireEvent.click(screen.getByTestId('two'));
  expect(screen.getByTestId('two').getAttribute('aria-busy')).toBe('true');
  expect(close.two).not.toHaveBeenCalled();
  await arrive();
  expect(await screen.findByTestId(SHARE_TEST_IDS.sheet)).toBeTruthy();
  await waitFor(() => {
    expect(screen.getByTestId('two').getAttribute('aria-busy')).not.toBe('true');
  });
  expect(close.two).toHaveBeenCalledTimes(1);
  // The press that went with its page closed nothing.
  expect(close.one).not.toHaveBeenCalled();
});

it('a sheet that holds the control closes at once where the window is here already', async () => {
  renderWithProviders(<Page />);
  // An earlier press on the same page brought the window, and it was closed again.
  fireEvent.click(screen.getByTestId('one'));
  await arrive();
  expect(await screen.findByTestId(SHARE_TEST_IDS.sheet)).toBeTruthy();
  act(closeShare);
  expect(close.two).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('two'));
  expect(close.two).toHaveBeenCalledTimes(1);
  expect(await screen.findByTestId(SHARE_TEST_IDS.sheet)).toBeTruthy();
  expect(close.two).toHaveBeenCalledTimes(1);
});
