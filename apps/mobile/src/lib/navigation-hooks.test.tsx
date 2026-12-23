import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { linksFake } from '@/test/platform/links';
import { storageFake } from '@/test/platform/storage';
import { renderWithProviders } from '@/test/render';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, setScreenFocused } from '@/test/router-mock';

import { SearchShortcutDefault, ShortcutListSlot } from '../../app/_layout';

import {
  resetNavigationState,
  setRevealShowing,
  takeSearchFocusRequest,
  useRevealShowing,
  useScreenFocused,
} from './navigation';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
// The root layout reaches the router's route files through the bundler, which is not here.
vi.mock('expo-router/_ctx', () => ({ ctx: (): undefined => undefined }));
vi.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: () => Promise.resolve(),
  hideAsync: () => Promise.resolve(),
}));
// The root layout imports the system feature, whose index also exports its screens.
// react-native-svg 15.16.0 names its CommonJS build as `main`, which loads the phone files; the module
// build is the one that runs on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/package.json
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides on the web; no
// test here draws one.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('these tests load no asset');
  },
}));

beforeEach(() => {
  resetRouterMock();
});

afterEach(() => {
  resetNavigationState();
});

describe('useScreenFocused', () => {
  it('reports focus and blur', () => {
    const hook = renderHookWithClient(() => useScreenFocused());
    expect(hook.result.current).toBe(true);

    act(() => {
      setScreenFocused(false);
    });
    expect(hook.result.current).toBe(false);

    act(() => {
      setScreenFocused(true);
    });
    expect(hook.result.current).toBe(true);
  });

  it('is not focused when it mounts under a covered screen', () => {
    setScreenFocused(false);
    const hook = renderHookWithClient(() => useScreenFocused());
    expect(hook.result.current).toBe(false);
  });
});

describe('useRevealShowing', () => {
  it('the reveal flag is memory only', () => {
    const hook = renderHookWithClient(() => useRevealShowing());
    expect(hook.result.current).toBe(false);
    act(() => {
      setRevealShowing(true);
    });
    expect(hook.result.current).toBe(true);
    act(() => {
      setRevealShowing(false);
    });
    expect(hook.result.current).toBe(false);
    expect(storageFake.calls.filter((call) => call.op === 'set')).toEqual([]);
  });
});

function press(key: string): void {
  act(() => {
    linksFake.emitKey({
      key,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      inTextField: false,
      preventDefault: () => undefined,
    });
  });
}

describe('SearchShortcutDefault', () => {
  it('the slash default does nothing in the bare shell', () => {
    const onNavigate = vi.fn<(item: 'explore') => void>();
    renderWithProviders(<SearchShortcutDefault onNavigate={onNavigate} enabled={false} />);
    press('/');
    expect(onNavigate).not.toHaveBeenCalled();
    expect(takeSearchFocusRequest()).toBe(false);
  });

  it('the slash default opens Explore in the app shell', () => {
    const onNavigate = vi.fn<(item: 'explore') => void>();
    renderWithProviders(<SearchShortcutDefault onNavigate={onNavigate} enabled />);
    press('/');
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith('explore');
    expect(takeSearchFocusRequest()).toBe(true);
  });
});

describe('ShortcutListSlot', () => {
  it('the first ? opens the list, focus on its close button, and closing gives focus back', async () => {
    renderWithProviders(
      <>
        <button type="button">Before</button>
        <ShortcutListSlot />
      </>,
    );
    const before = screen.getByRole('button', { name: 'Before' });
    before.focus();
    expect(screen.queryByTestId('shortcuts.dialog')).toBeNull();
    press('?');
    expect(await screen.findByTestId('shortcuts.dialog')).toBeTruthy();
    const close = screen.getByTestId('shortcuts.dialog-close');
    expect(document.activeElement).toBe(close);
    fireEvent.click(close);
    expect(screen.queryByTestId('shortcuts.dialog')).toBeNull();
    expect(document.activeElement).toBe(before);
  });
});
