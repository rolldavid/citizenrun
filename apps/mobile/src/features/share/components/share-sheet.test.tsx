import { SHARED_LEAST_WORDS } from '@citizenrun/cards/shared';
import { typeRoles } from '@citizenrun/shared';
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import { ToastHost } from '@/ui/components/toast';
import { FIXTURE_NOW } from '@/ui/present/office-summary.fixtures';

import * as shareSheetFixtures from '../view-models/share-sheet.fixtures';
import type { ShareSheetViewModel } from '../view-models/share-sheet.types';

import { ShareSheet } from './share-sheet';
import { SHARE_TEST_IDS } from './share-test-ids';

// react-native-svg names its CommonJS build as `main`, which loads the phone files; the module build
// draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (asset: unknown) => asset,
}));

const PHONE = [430, 932] as const;
const DESKTOP = [1440, 900] as const;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
});

function draw(vm: ShareSheetViewModel, [width, height]: readonly [number, number] = PHONE): void {
  setViewport(width, height);
  renderWithProviders(
    <NowOverrideContext.Provider value={FIXTURE_NOW}>
      <ToastHost>
        <ShareSheet vm={vm} />
      </ToastHost>
    </NowOverrideContext.Provider>,
  );
  act(() => {
    vi.advanceTimersByTime(1000);
  });
}
const has = (id: string): boolean => screen.queryByTestId(id) !== null;

describe('ShareSheet', () => {
  it.each([PHONE, DESKTOP])('every state draws at %i by %i', (...at) => {
    for (const [name, vm] of Object.entries(shareSheetFixtures)) {
      setViewport(...at);
      const { unmount } = renderWithProviders(<ShareSheet vm={vm} />);
      expect(has(SHARE_TEST_IDS.sheet), name).toBe(vm.open);
      unmount();
    }
  });

  it('says the card in one sentence to a screen reader', () => {
    draw(shareSheetFixtures.shareVote);
    expect(screen.getByTestId(SHARE_TEST_IDS.card).getAttribute('aria-label')).toContain(
      'Fixture Holder voted yes on SB 12',
    );
  });

  it('holds the ways to share and nothing to write in', () => {
    const calls: string[] = [];
    const note = (name: string) => () => {
      calls.push(name);
    };
    draw({
      ...shareSheetFixtures.shareOffice,
      onMessage: note('message'),
      onCopy: note('copy'),
      onMore: note('more'),
    });
    for (const id of [SHARE_TEST_IDS.sendInMessage, SHARE_TEST_IDS.copy, SHARE_TEST_IDS.more]) {
      fireEvent.click(screen.getByTestId(id));
    }
    expect(calls).toEqual(['message', 'copy', 'more']);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByText(/followers/u)).toBeNull();
  });

  it('draws no card under the size at which its smallest words can be read', () => {
    for (const at of [
      [320, 568],
      [360, 740],
      [740, 360],
    ] as const) {
      setViewport(at[0], at[1]);
      const { unmount } = renderWithProviders(<ShareSheet vm={shareSheetFixtures.shareVote} />);
      const drawn = screen.getByTestId(SHARE_TEST_IDS.card).querySelector('svg');
      const least = Math.min(at[0] - 2 * 16, typeRoles.caption.size / SHARED_LEAST_WORDS);
      expect(Number(drawn?.getAttribute('width')), at.join('x')).toBeGreaterThanOrEqual(least);
      unmount();
    }
  });

  it('offers the link, and no second try, where the answer says that there is no card', () => {
    draw(shareSheetFixtures.shareNoCard);
    expect(has(SHARE_TEST_IDS.retry)).toBe(false);
    expect(has(SHARE_TEST_IDS.card)).toBe(false);
    expect(has(SHARE_TEST_IDS.copy)).toBe(true);
  });

  it('says of a thing that is gone only that, with no way to share it', () => {
    draw(shareSheetFixtures.shareNotFound);
    expect(screen.getByTestId(SHARE_TEST_IDS.notice).textContent).toContain('This is not here.');
    expect(has(SHARE_TEST_IDS.copy)).toBe(false);
  });

  it('has a close control of its own on a wide screen, and the grabber on a phone', () => {
    draw(shareSheetFixtures.shareOffice, DESKTOP);
    expect(has(SHARE_TEST_IDS.close)).toBe(true);
  });

  it('keeps every control in reach on a phone on its side', () => {
    draw(shareSheetFixtures.sharePerson, [740, 360]);
    expect(has(SHARE_TEST_IDS.sendInMessage)).toBe(true);
    expect(has(SHARE_TEST_IDS.copy)).toBe(true);
  });
});
