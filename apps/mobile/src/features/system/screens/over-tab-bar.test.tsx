import { act, cleanup, screen } from '@testing-library/react';
import { useEffect } from 'react';
import type { JSX } from 'react';
import { Keyboard } from 'react-native';
import type { KeyboardEvent } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/system/view-models/root.fixtures';
import type { RootViewModel } from '@/features/system/view-models/root.types';
import { renderWithProviders, setViewport } from '@/test/render';
import { useWindowBottomInset } from '@/ui/shells/bottom-inset';

import { OverTabBar } from './over-tab-bar';
import { RootLayoutScreenView } from './root-layout-screen';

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
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const onMount = vi.fn();

/** The page over the bar: the bottom inset it reads, and the window's own for what covers it all. */
function Page(): JSX.Element {
  const { bottom } = useSafeAreaInsets();
  const windowBottom = useWindowBottomInset();
  useEffect(() => {
    onMount();
  }, []);
  return <p data-testid="page">{`${String(bottom)} ${String(windowBottom)}`}</p>;
}

function draw(vm: RootViewModel): void {
  renderWithProviders(
    <SafeAreaInsetsContext.Provider value={{ top: 0, right: 0, bottom: 34, left: 0 }}>
      <RootLayoutScreenView vm={vm} systemScreen={null} overlay={null}>
        <OverTabBar>
          <Page />
        </OverTabBar>
      </RootLayoutScreenView>
    </SafeAreaInsetsContext.Provider>,
  );
}

function page(): string | null {
  return screen.getByTestId('page').textContent;
}

afterEach(() => {
  cleanup();
  onMount.mockClear();
  vi.restoreAllMocks();
  setViewport(390, 844);
});

describe('OverTabBar', () => {
  it('on a phone the bar keeps the room at the edge, once', () => {
    setViewport(390, 844);
    draw(fixtures.rootSignedIn);
    expect(screen.getByTestId('shell.tab-chats')).toBeTruthy();
    expect(page()).toBe('0 34');
  });

  it('without a bar the page keeps that room itself', () => {
    setViewport(820, 1180);
    draw(fixtures.rootSignedIn);
    expect(screen.queryByTestId('shell.tab-chats')).toBeNull();
    expect(page()).toBe('34 34');
  });

  it('the keyboard takes the bar away and leaves the page as it was', () => {
    const heard = new Map<string, ((event: KeyboardEvent) => void)[]>();
    vi.spyOn(Keyboard, 'addListener').mockImplementation((name, listener) => {
      heard.set(name, [...(heard.get(name) ?? []), listener]);
      return { remove: () => undefined };
    });
    const send = (name: string): void => {
      act(() => {
        for (const listener of heard.get(name) ?? []) {
          listener({
            duration: 0,
            easing: 'keyboard',
            endCoordinates: { screenX: 0, screenY: 500, width: 390, height: 344 },
          });
        }
      });
    };
    setViewport(390, 844);
    draw(fixtures.rootSignedIn);
    send('keyboardDidShow');
    expect(screen.queryByTestId('shell.tab-chats')).toBeNull();
    // The keyboard covers the edge: no room of it is kept over the keys.
    expect(page()).toBe('0 34');
    send('keyboardWillHide');
    expect(screen.getByTestId('shell.tab-chats')).toBeTruthy();
    expect(onMount).toHaveBeenCalledTimes(1);
  });
});
