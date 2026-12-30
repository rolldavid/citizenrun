import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import type { GetAppBarViewModel } from '../view-models/get-app-bar.types';

import * as fixtures from './__fixtures__/nudges.fixtures';
import { GetAppBarSlot } from './get-app-bar-slot';

// The same module builds the host test loads on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing here loads an asset');
  },
}));

const current: { vm: GetAppBarViewModel | null } = { vm: null };
function currentBar(): GetAppBarViewModel {
  if (current.vm === null) {
    throw new Error('no bar state set');
  }
  return current.vm;
}
// The slot asks only for the bar's place; the drawing it loads asks for the bar.
vi.mock('../view-models/use-app-bar-place', () => ({ useAppBarPlace: currentBar }));
vi.mock('../view-models/use-get-app-bar', () => ({ useGetAppBar: currentBar }));

function bar(): GetAppBarViewModel {
  const vm = fixtures.getAppBarShowing.bar;
  if (vm === null) {
    throw new Error('the fixture holds no bar');
  }
  return vm;
}

/** Draws the slot and waits for its drawing's module: the first case to ask for it loads it cold. */
async function renderSlot(): Promise<void> {
  renderWithProviders(<GetAppBarSlot />);
  await import('./get-app-bar-host');
}

describe('GetAppBarSlot', () => {
  it('draws the bar once its drawing has loaded', async () => {
    cleanup();
    current.vm = bar();
    await renderSlot();
    expect(await screen.findByTestId('appbar.bar')).toBeDefined();
  });

  it('draws the reserved band for a closed bar that holds its place', async () => {
    cleanup();
    current.vm = { ...bar(), showing: false, reserveSlot: true };
    await renderSlot();
    expect(await screen.findByTestId('appbar.reserved')).toBeDefined();
    expect(screen.queryByTestId('appbar.bar')).toBeNull();
  });

  it('draws nothing and loads nothing when the bar neither shows nor holds its place', () => {
    cleanup();
    current.vm = { ...bar(), showing: false, reserveSlot: false };
    const empty = renderWithProviders(<></>).container.innerHTML;
    cleanup();
    const { container } = renderWithProviders(<GetAppBarSlot />);
    expect(container.innerHTML).toBe(empty);
  });
});
