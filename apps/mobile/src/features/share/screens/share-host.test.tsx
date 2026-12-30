import type { SharePreview } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { setSessionCheckFailed, setSessionPresence } from '@/lib/session-state';
import { hideShareWindow, openShare, sharesOpen, showSharesOpen } from '@/lib/shares-open';
import { sharedOffice } from '@/ui/present/shared-thing.fixtures';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { shareFake } from '@/test/platform/share';
import { renderWithProviders, setViewport } from '@/test/render';
import { WithTestClient } from '@/test/render-hook';
import { ToastHost } from '@/ui/components/toast';

import { SHARE_TEST_IDS } from '../components/share-test-ids';

import { ShareHost } from './share-host';

// react-native-svg names its CommonJS build as `main`, which loads the phone files; the module build
// draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (asset: unknown) => asset,
}));
const account = vi.hoisted(() => ({ me: null as object | null, unanswered: false }));
vi.mock('@/features/system', () => ({ useMe: () => ({ ...account }) }));

const PREVIEW: SharePreview = { shared: sharedOffice, refusal: null, earlier: null, open: true };

// The code of the window is fetched before the first test, however long a slow machine takes for it.
beforeAll(async () => {
  await Promise.all([import('./share-window-loader'), import('./share-window')]);
});
beforeEach(() => {
  setViewport(430, 932);
  showSharesOpen(true);
  configureTestApiClient();
  setSessionPresence('present');
  shareFake.setCapabilities({ nativeSheetSupported: true, copySupported: true });
  installApiStub([{ method: 'GET', path: '/v1/shares/preview', reply: json(200, PREVIEW) }]);
  renderWithProviders(
    <WithTestClient>
      <ToastHost>
        <ShareHost />
      </ToastHost>
    </WithTestClient>,
  );
});
afterEach(() => {
  act(() => {
    hideShareWindow({ forget: true });
  });
  showSharesOpen(null);
});

async function open(): Promise<void> {
  act(() => {
    openShare({ type: 'office', key: sharedOffice.key, known: sharedOffice });
  });
  await screen.findByTestId(SHARE_TEST_IDS.sheet);
}

describe('ShareHost', () => {
  it('draws nothing until something is shared', () => {
    expect(screen.queryByTestId(SHARE_TEST_IDS.sheet)).toBeNull();
  });

  it('says that the link was copied', async () => {
    await open();
    fireEvent.click(await screen.findByTestId(SHARE_TEST_IDS.copy));
    await waitFor(() => {
      expect(screen.getByText('Link copied')).toBeTruthy();
    });
  });
});

describe('whether sharing is open', () => {
  it('is open to anybody with an account, and closed without one', () => {
    showSharesOpen(null);
    expect(sharesOpen()).toBe(false);
    cleanup();
    account.me = { onboardingStep: 'done', flags: { sharesOpen: { enabled: false } } };
    const drawn = renderWithProviders(
      <WithTestClient>
        <ShareHost />
      </WithTestClient>,
    );
    expect(sharesOpen()).toBe(true);
    account.me = null;
    drawn.rerender(
      <WithTestClient>
        <ShareHost />
      </WithTestClient>,
    );
    expect(sharesOpen()).toBe(false);
  });
});

describe('a press while the page still asks who is here', () => {
  it("goes a visitor's way once that question gets no answer", () => {
    act(() => {
      showSharesOpen(null);
      setSessionPresence('unknown');
    });
    const otherwise = vi.fn();
    openShare({ type: 'office', key: sharedOffice.key }, otherwise);
    expect(otherwise).not.toHaveBeenCalled();
    act(() => {
      setSessionCheckFailed(true);
    });
    expect(otherwise).toHaveBeenCalledTimes(1);
    act(() => {
      setSessionCheckFailed(false);
    });
  });

  it("goes a visitor's way on a phone that is signed in, once its account does not answer", () => {
    act(() => {
      showSharesOpen(null);
    });
    cleanup();
    const drawn = renderWithProviders(
      <WithTestClient>
        <ShareHost />
      </WithTestClient>,
    );
    const otherwise = vi.fn();
    openShare({ type: 'office', key: sharedOffice.key }, otherwise);
    expect(otherwise).not.toHaveBeenCalled();
    account.unanswered = true;
    drawn.rerender(
      <WithTestClient>
        <ShareHost />
      </WithTestClient>,
    );
    account.unanswered = false;
    expect(otherwise).toHaveBeenCalledTimes(1);
  });
});
