import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';

import { AccountMenu } from './account-menu';
import { menuCode } from './account-menu-loader';
import type { AccountMenuProps } from './account-menu';
import { STATES } from './account-menu.fixtures';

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

// As in the app, where the menu's code is here before the first press.
beforeAll(async () => {
  await menuCode.load();
});

beforeEach(() => {
  vi.useFakeTimers();
  setViewport(1440, 900);
});

afterEach(() => {
  vi.useRealTimers();
});

function draw(props: AccountMenuProps): HTMLElement {
  cleanup();
  renderWithProviders(<AccountMenu {...props} />);
  return screen.getByTestId(props.testID ?? 'shell.account');
}

function settle(): void {
  act(() => {
    vi.advanceTimersByTime(500);
  });
}

function open(button: HTMLElement): void {
  fireEvent.click(button);
  settle();
}

describe('AccountMenu', () => {
  it('renders every state in both themes', () => {
    const errors = vi.spyOn(console, 'error');
    for (const theme of ['light', 'dark'] as const) {
      for (const props of Object.values(STATES)) {
        cleanup();
        renderWithProviders(<AccountMenu {...props} />, { theme });
        expect(screen.getByTestId(props.testID)).toBeDefined();
      }
    }
    expect(errors).not.toHaveBeenCalled();
  });

  it('shows the name and the handle, and names the button by the person', () => {
    const button = draw(STATES.labeled);
    // The initials lie over the button and never in it: its name holds every word in it.
    expect(button.textContent).toBe('Carol Wynn @carol_wynn');
    expect(button.getAttribute('aria-label')).toBe('Carol Wynn @carol_wynn, account menu');
    expect(screen.getByText('CW')).toBeTruthy();
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  it('draws the initials alone over the button in a narrow rail', () => {
    expect(draw(STATES.icon).textContent).toBe('');
    expect(screen.getByText('CW')).toBeTruthy();
  });

  it('shows the handle once where there is no name', () => {
    expect(draw(STATES.handleOnly).textContent).toBe('@dana_okafor');
    expect(draw(STATES.noHandle).textContent).toBe('Dana Okafor');
  });

  it('opens four rows, the theme in use at the end of Appearance', () => {
    const button = draw({ ...STATES.labeled, themeChoice: 'dark' });
    open(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getAllByRole('menuitem').map((row) => row.getAttribute('aria-label'))).toEqual([
      'Profile',
      'Settings',
      'Appearance, Dark',
      'Log out',
    ]);
  });

  it('each row runs its own handler and closes the menu', () => {
    const handlers = {
      onProfile: vi.fn(),
      onSettings: vi.fn(),
      onAppearance: vi.fn(),
      onLogOut: vi.fn(),
    };
    const order = [
      handlers.onProfile,
      handlers.onSettings,
      handlers.onAppearance,
      handlers.onLogOut,
    ];
    for (const [at, handler] of order.entries()) {
      open(draw({ ...STATES.labeled, ...handlers }));
      const row = screen.getAllByRole('menuitem')[at];
      if (row === undefined) throw new Error('the menu has no such row');
      fireEvent.click(row);
      settle();
      expect(handler).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('menu')).toBeNull();
    }
  });

  it('Escape closes it', () => {
    open(draw(STATES.icon));
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    settle();
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
