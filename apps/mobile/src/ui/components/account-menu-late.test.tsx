import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import type * as OnDemand from '@/lib/on-demand';
import { renderWithProviders, setViewport } from '@/test/render';

import { AccountMenu } from './account-menu';
import { STATES } from './account-menu.fixtures';
import type * as MenuModule from './menu';
import { ToastHost } from './toast';

const code = vi.hoisted(() => ({ asked: 0, fails: 0, gate: Promise.resolve() }));

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));
// The menu's file as the network gives it: late, or not at all.
vi.mock('./account-menu-loader', async () => {
  const { onDemand } = await vi.importActual<typeof OnDemand>('@/lib/on-demand');
  const menu = await vi.importActual<typeof MenuModule>('./menu');
  const loaded = onDemand(async () => {
    code.asked += 1;
    await code.gate;
    if (code.fails > 0) {
      code.fails -= 1;
      throw new Error('Loading module failed.');
    }
    return menu;
  });
  return { menuCode: { ...loaded, useAhead: () => undefined } };
});

beforeEach(() => {
  setViewport(1440, 900);
});

function press(): HTMLElement {
  renderWithProviders(
    <ToastHost>
      <AccountMenu {...STATES.labeled} />
    </ToastHost>,
  );
  const button = screen.getByTestId(STATES.labeled.testID);
  fireEvent.click(button);
  return button;
}

it('a press before the code is here opens the menu as it arrives, and one that never comes is offered again', async () => {
  code.fails = 1;
  const button = press();
  const retry = await screen.findByTestId(`${STATES.labeled.testID}-retry`);
  expect(screen.queryByRole('menu')).toBeNull();
  expect(button.getAttribute('aria-expanded')).toBe('false');

  let arrive = (): void => undefined;
  code.gate = new Promise((resolve) => {
    arrive = resolve;
  });
  fireEvent.click(retry);
  await waitFor(() => {
    expect(code.asked).toBe(2);
  });
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(screen.queryByRole('menu')).toBeNull();
  arrive();
  expect(await screen.findByRole('menu')).toBeTruthy();
  expect(screen.getAllByRole('menuitem')).toHaveLength(4);
});
