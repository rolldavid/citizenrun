import type { SharePreview } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { navigateTo } from '@/lib/navigation';
import { setSessionPresence } from '@/lib/session-state';
import { openShare, sharesOpen, showSharesOpen } from '@/lib/shares-open';
import { sharedOffice } from '@/ui/present/shared-thing.fixtures';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { shareFake } from '@/test/platform/share';
import { renderWithProviders, setViewport } from '@/test/render';
import { WithTestClient } from '@/test/render-hook';
import { ToastHost } from '@/ui/components/toast';

import { SHARE_TEST_IDS } from '../components/share-test-ids';
import { resetShareStore } from '../view-models/share-store';

import { ShareHost } from './share-host';

// react-native-svg names its CommonJS build as `main`, which loads the phone files; the module build
// draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (asset: unknown) => asset,
}));
vi.mock('@/lib/navigation', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  navigateTo: vi.fn(),
}));
const account = vi.hoisted(() => ({ me: null as object | null }));
vi.mock('@/features/system', () => ({ useMe: () => ({ me: account.me }) }));

const PREVIEW: SharePreview = { shared: sharedOffice, refusal: null, earlier: null, open: true };
const POST = fixturePost();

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
  installApiStub([
    { method: 'GET', path: '/v1/shares/preview', reply: json(200, PREVIEW) },
    {
      method: 'POST',
      path: '/v1/shares',
      reply: json(200, { outcome: 'created', post: POST, replaceable: false }),
    },
  ]);
  renderWithProviders(
    <WithTestClient>
      <ToastHost>
        <ShareHost />
      </ToastHost>
    </WithTestClient>,
  );
});
afterEach(() => {
  act(resetShareStore);
  showSharesOpen(null);
  vi.mocked(navigateTo).mockClear();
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

  it('says that the share stands and leads to it', async () => {
    await open();
    fireEvent.click(screen.getByTestId(SHARE_TEST_IDS.main));
    const toast = await screen.findByTestId(SHARE_TEST_IDS.done);
    expect(toast.textContent).toContain('Shared with your followers');
    fireEvent.click(screen.getByTestId(SHARE_TEST_IDS.see));
    expect(navigateTo).toHaveBeenCalledWith(`/p/${POST.id}`);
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
  it('is what the account says, and closed without one', () => {
    showSharesOpen(null);
    expect(sharesOpen()).toBe(false);
    cleanup();
    account.me = { onboardingStep: 'done', flags: { sharesOpen: { enabled: true } } };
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
