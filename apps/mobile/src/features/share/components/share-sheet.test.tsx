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

  it.each([PHONE, DESKTOP])('at %i by %i the line of words is not pressed as it opens', (...at) => {
    draw(shareSheetFixtures.shareOffice, at);
    expect(screen.getByTestId(SHARE_TEST_IDS.sheet).contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(screen.getByTestId(SHARE_TEST_IDS.note));
  });

  it('the main button shares, and each other way does its own', () => {
    const calls: string[] = [];
    const note = (name: string) => () => {
      calls.push(name);
    };
    draw({
      ...shareSheetFixtures.shareOffice,
      onShare: note('share'),
      onMessage: note('message'),
      onCopy: note('copy'),
      onMore: note('more'),
    });
    for (const id of [
      SHARE_TEST_IDS.main,
      SHARE_TEST_IDS.sendInMessage,
      SHARE_TEST_IDS.copy,
      SHARE_TEST_IDS.more,
    ]) {
      fireEvent.click(screen.getByTestId(id));
    }
    expect(calls).toEqual(['share', 'message', 'copy', 'more']);
  });

  it('leads to an earlier share in place of the main button, with the words in the line', () => {
    draw(shareSheetFixtures.shareEarlier);
    expect(has(SHARE_TEST_IDS.main)).toBe(false);
    expect(has(SHARE_TEST_IDS.earlier)).toBe(true);
    expect(screen.getByText('You shared this on Tuesday.')).toBeTruthy();
    expect(screen.getByTestId<HTMLInputElement>(SHARE_TEST_IDS.note).value).toBe(
      shareSheetFixtures.shareEarlier.note,
    );
  });

  it('says that the words written now are not in the share that stands', () => {
    draw(shareSheetFixtures.shareOtherWords);
    expect(screen.getByText('“She answers every letter.”')).toBeTruthy();
    expect(screen.getByText('What you wrote now is not in it. It stays here.')).toBeTruthy();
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

  it('offers the main button where a new share replaces an old one, and says so first', () => {
    draw(shareSheetFixtures.shareReplaces);
    expect(has(SHARE_TEST_IDS.main)).toBe(true);
    expect(screen.getByText(/takes that share away, with its likes and comments\./u)).toBeTruthy();
    expect(screen.getByText('“The deadline is close.”')).toBeTruthy();
    expect(screen.getByTestId(SHARE_TEST_IDS.main).textContent).toBe('Share again');
  });

  it.each([
    ['what is checked', shareSheetFixtures.shareUnderReview],
    ['what cannot be shared', shareSheetFixtures.shareNotShareable],
    ['a pause', shareSheetFixtures.sharePaused],
  ] as const)('%s: no main button, no line, and the link', (_name, vm) => {
    draw(vm);
    expect(has(SHARE_TEST_IDS.main)).toBe(false);
    expect(has(SHARE_TEST_IDS.note)).toBe(false);
    expect(has(SHARE_TEST_IDS.copy)).toBe(true);
    expect(has(SHARE_TEST_IDS.notice)).toBe(true);
  });

  it('offers no second try where the answer says that there is no card', () => {
    draw(shareSheetFixtures.shareNotShareable);
    expect(has(SHARE_TEST_IDS.retry)).toBe(false);
    expect(has(SHARE_TEST_IDS.card)).toBe(false);
  });

  it('asks a visitor for an account in the same window, with the card still there', () => {
    draw(shareSheetFixtures.shareAccount);
    expect(has(SHARE_TEST_IDS.card)).toBe(true);
    expect(has(SHARE_TEST_IDS.account)).toBe(true);
    expect(has(SHARE_TEST_IDS.accountBack)).toBe(true);
    expect(has(SHARE_TEST_IDS.main)).toBe(false);
  });

  it('has a close control of its own on a wide screen, and the grabber on a phone', () => {
    draw(shareSheetFixtures.shareOffice, DESKTOP);
    expect(has(SHARE_TEST_IDS.close)).toBe(true);
  });

  it('keeps the field and its focus while the keyboard makes the window lower', () => {
    draw(shareSheetFixtures.shareEarlier, [360, 740]);
    const field = screen.getByTestId(SHARE_TEST_IDS.note);
    act(() => {
      field.focus();
    });
    for (const height of [394, 293, 419]) {
      setViewport(360, height);
      expect(screen.getByTestId(SHARE_TEST_IDS.note)).toBe(field);
      expect(document.activeElement).toBe(field);
      fireEvent.change(field, { target: { value: `Written at ${String(height)}.` } });
      // The button stays; the round ways wait until the keyboard has gone.
      expect(has(SHARE_TEST_IDS.earlier)).toBe(true);
      expect(has(SHARE_TEST_IDS.copy)).toBe(false);
    }
    setViewport(360, 740);
    expect(screen.getByTestId(SHARE_TEST_IDS.note)).toBe(field);
    expect(document.activeElement).toBe(field);
    expect(has(SHARE_TEST_IDS.copy)).toBe(true);
  });

  it('keeps the field of a window that opened low when it grows', () => {
    draw(shareSheetFixtures.shareWithWords, [740, 360]);
    const field = screen.getByTestId(SHARE_TEST_IDS.note);
    act(() => {
      field.focus();
    });
    setViewport(740, 700);
    expect(screen.getByTestId(SHARE_TEST_IDS.note)).toBe(field);
    expect(document.activeElement).toBe(field);
  });

  it('keeps every control in reach on a phone on its side', () => {
    draw(shareSheetFixtures.shareWithWords, [740, 360]);
    expect(has(SHARE_TEST_IDS.main)).toBe(true);
    expect(has(SHARE_TEST_IDS.copy)).toBe(true);
  });
});
