import type { SharePreview } from '@citizenrun/shared';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import type { JSX } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { openShare } from '@/lib/shares-open';
import { setSessionPresence } from '@/lib/session-state';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { renderWithProviders, setViewport } from '@/test/render';
import { openSharing } from '@/test/shares';
import { WithTestClient } from '@/test/render-hook';
import { Pressable } from '@/ui/components/pressable';
import { Sheet } from '@/ui/components/sheet';
import { sharedOffice } from '@/ui/present/shared-thing.fixtures';

import { SHARE_TEST_IDS } from '../components/share-test-ids';

import { ShareHost } from './share-host';

vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (asset: unknown) => asset,
}));
vi.mock('@/features/system', () => ({ useMe: () => ({ me: null }) }));

const PREVIEW: SharePreview = { shared: sharedOffice, refusal: null, earlier: null, open: true };
const TARGET = { type: 'office', key: sharedOffice.key, known: sharedOffice } as const;

/** A row that opens a sheet, whose button opens the share window as the sheet goes. */
function Page(): JSX.Element {
  const [open, setOpen] = useState(false);
  const close = (): void => {
    setOpen(false);
  };
  return (
    <>
      <Pressable
        role="button"
        label="Row"
        onPress={() => {
          setOpen(true);
        }}
        testID="row"
      />
      <Sheet open={open} onClose={close} label="Detail" testID="detail">
        <Pressable
          role="button"
          label="Share"
          onPress={() => {
            if (openShare(TARGET)) close();
          }}
          testID="detail.share"
        />
      </Sheet>
      <ShareHost />
    </>
  );
}

/** A press of Enter: the control has the focus. */
function press(testID: string): void {
  const control = screen.getByTestId(testID);
  act(() => {
    control.focus();
  });
  fireEvent.click(control);
}

// The code of the window is fetched before the first test, however long a slow machine takes for it.
beforeAll(async () => {
  await Promise.all([import('./share-window-loader'), import('./share-window')]);
});
beforeEach(() => {
  openSharing();
  configureTestApiClient();
  setSessionPresence('present');
  installApiStub([{ method: 'GET', path: '/v1/shares/preview', reply: json(200, PREVIEW) }]);
});
afterEach(() => {
  setViewport(430, 932);
});

it.each([
  ['a phone', 430, 932],
  ['a desktop', 1440, 900],
] as const)(
  'on %s the window gives the focus back to the row whose sheet it was opened from',
  async (_, width, height) => {
    setViewport(width, height);
    renderWithProviders(
      <WithTestClient>
        <Page />
      </WithTestClient>,
    );
    press('row');
    await screen.findByTestId('detail.share');
    press('detail.share');
    const window = await screen.findByTestId(SHARE_TEST_IDS.sheet);
    await waitFor(() => {
      expect(screen.queryByTestId('detail')).toBeNull();
    });
    await waitFor(() => {
      expect(window.contains(document.activeElement)).toBe(true);
    });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByTestId(SHARE_TEST_IDS.sheet)).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId('row'));
    });
  },
);
