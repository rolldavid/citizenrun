import { act, fireEvent, screen } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { HostInstance } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ShareMenuViewModel } from '@/lib/view-models/common.types';
import { renderWithProviders, setViewport } from '@/test/render';
import { ToastHost } from '@/ui/components/toast';
import { motion } from '@/ui/motion';
import { size } from '@/ui/tokens';

import * as fixtures from '../view-models/safety.fixtures';

import { ShareMenu } from './share-menu';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const COMPACT = [430, 932] as const;
const EXPANDED = [1440, 900] as const;
const MENU = 'safety.share-menu';

/** The menu and the control it stands by, under the app's toast host. */
function Anchored({ vm }: { vm: ShareMenuViewModel }): JSX.Element {
  const anchor = useRef<HostInstance>(null);
  return (
    <ToastHost>
      <View ref={anchor} testID="probe.anchor" />
      <ShareMenu vm={vm} anchor={anchor} />
    </ToastHost>
  );
}

/** Renders the menu and lets an open one arrive over its short fade. */
function draw(vm: ShareMenuViewModel, at: readonly [number, number] = COMPACT): RenderResult {
  setViewport(...at);
  const view = renderWithProviders(<Anchored vm={vm} />);
  settle();
  return view;
}

function settle(): void {
  act(() => {
    vi.advanceTimersByTime(500);
  });
}

function rows(): HTMLElement[] {
  return screen.queryAllByRole('menuitem');
}

function drawn(): (readonly [string | null, string | null])[] {
  return rows().map((row) => [row.getAttribute('data-testid'), row.textContent] as const);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ShareMenu', () => {
  it('items follow the view-model', () => {
    // A phone's own share sheet copies too: one item.
    const phone = draw(fixtures.shareOpenPhone);
    expect(screen.getByRole('menu').getAttribute('aria-label')).toBe('Share');
    expect(drawn()).toEqual([[`${MENU}-share-link`, 'Share link']]);
    phone.unmount();
    // A browser that can do both: Share link first.
    const web = draw(fixtures.shareOpenWeb);
    expect(drawn()).toEqual([
      [`${MENU}-share-link`, 'Share link'],
      [`${MENU}-copy-link`, 'Copy link'],
    ]);
    // Each row keeps a finger's height, and carries its icon.
    for (const row of rows()) {
      const box = row.querySelector<HTMLElement>('[style*="min-height"]');
      expect(Number.parseFloat(box?.style.minHeight ?? '0')).toBeGreaterThanOrEqual(size.target);
      expect(row.querySelector('svg')).not.toBeNull();
    }
    web.unmount();
    const copyOnly = draw(fixtures.shareOpenCopyOnly);
    expect(drawn()).toEqual([[`${MENU}-copy-link`, 'Copy link']]);
    copyOnly.unmount();
    // Closed, nothing is offered.
    draw(fixtures.shareClosed);
    expect(rows()).toEqual([]);
    // No row names a platform.
    expect(JSON.stringify([fixtures.shareOpenWeb.items])).not.toMatch(/ios|android|web/iu);
  });

  it('the menu stands by its control on a wider screen', () => {
    draw(fixtures.shareOpenWeb, EXPANDED);
    expect(drawn()).toEqual([
      [`${MENU}-share-link`, 'Share link'],
      [`${MENU}-copy-link`, 'Copy link'],
    ]);
    expect(screen.getByRole('menu').getAttribute('aria-label')).toBe('Share');
  });

  it('selecting calls the view-model at once', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    draw({ ...fixtures.shareOpenWeb, onSelect, onClose });
    // The share starts inside the press itself: no timer and no effect stands between.
    fireEvent.click(screen.getByTestId(`${MENU}-copy-link`));
    expect(onSelect.mock.calls).toEqual([['copyLink']]);
    fireEvent.click(screen.getByTestId(`${MENU}-share-link`));
    expect(onSelect.mock.calls).toEqual([['copyLink'], ['shareLink']]);
    // Choosing an item does not close the menu: closing would give up the prepared share, and the
    // view-model closes the menu when the share ends.
    settle();
    expect(onClose).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(2);
  });

  it('dismissing the menu closes it through the view-model', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    draw({ ...fixtures.shareOpenWeb, onSelect, onClose });
    fireEvent.click(screen.getByTestId(`${MENU}-scrim`));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
    // An item chosen after a dismissal still closes nothing by itself.
    fireEvent.click(screen.getByTestId(`${MENU}-share-link`));
    settle();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls).toEqual([['shareLink']]);
  });

  it('copied and failed show their toasts once per notice', () => {
    const past = motion.duration.toastHold + motion.duration.fade * 2;
    const view = draw(fixtures.shareOpenWeb);
    expect(screen.queryByTestId('toast')).toBeNull();
    // The link was copied: the menu closes and a quiet confirmation says so.
    view.rerender(<Anchored vm={fixtures.shareCopied} />);
    const copied = screen.getByTestId('toast');
    expect(copied.textContent).toBe('Link copied');
    expect(copied.getAttribute('role')).toBe('status');
    act(() => {
      vi.advanceTimersByTime(past);
    });
    expect(screen.queryByTestId('toast')).toBeNull();
    // The same notice drawn again is not said again.
    view.rerender(<Anchored vm={{ ...fixtures.shareCopied }} />);
    expect(screen.queryByTestId('toast')).toBeNull();
    // A share that failed interrupts, and the menu keeps its items.
    view.rerender(
      <Anchored vm={{ ...fixtures.shareFailed, notice: { seq: 2, kind: 'failed' } }} />,
    );
    const failed = screen.getByTestId('toast');
    expect(failed.textContent).toBe("Couldn't share. Try another way.");
    expect(failed.getAttribute('role')).toBe('alert');
    expect(screen.getAllByText("Couldn't share. Try another way.")).toHaveLength(1);
    settle();
    expect(rows()).toHaveLength(2);
    act(() => {
      vi.advanceTimersByTime(past);
    });
    // A second failure is a new notice.
    view.rerender(
      <Anchored vm={{ ...fixtures.shareFailed, notice: { seq: 3, kind: 'failed' } }} />,
    );
    expect(screen.getByTestId('toast').textContent).toBe("Couldn't share. Try another way.");
    act(() => {
      vi.advanceTimersByTime(past);
    });
    view.unmount();
    // A menu first drawn beside an old notice says nothing.
    draw(fixtures.shareCopied);
    expect(screen.queryByTestId('toast')).toBeNull();
  });
});
